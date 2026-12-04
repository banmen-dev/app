// 操作の一覧を Hono のルートに登録する1つの関数。順に行うこと（docs/development.md の「操作の定義」）:
// 認証（Authorization: Bearer があれば API トークンの読み取り、無ければ Origin の検査とセッションの読み取り）→
// 同意の検査（今の版に同意していなければ 403 の terms_required。skipsConsent の操作は飛ばす）→
// 組織の確かめと権限の検査 → API トークンの範囲の検査 → 回数の上限 →
// 入力の検証 → ワークスペースの確かめと権限の検査 → 処理 → 出力の検証。
// 入力に workspace_id がある操作では、ワークスペースの確かめは入力の検証の後になる。
// 処理に渡す道具は、運用者の操作には運用者を確かめた後の運用者の道具、組織の中の操作には組織に入れた後の、その組織に結んだ組織の道具
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  assertOperationDefinition,
  isOutsideOperation,
  isWorkspaceOperation,
  type AnyOperationDefinition,
  type Permission,
} from '../../shared/operations/define.ts';
import { feedbackSubmit } from '../../shared/operations/feedback.ts';
import { readApiToken, type ApiToken } from '../auth/api-token.ts';
import { PASSWORD_LOGIN_ENABLED } from '../../shared/password-login-enabled.ts';
import { sessionCookieClearOptions, sessionCookieName, sessionCookieOptions } from '../../shared/session-cookie.ts';
import type { AppEnv } from '../app-env.ts';
import type { InviteeResolver } from '../auth/login-method.ts';
import { githubMethod } from '../auth/login-routes.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import { readSession } from '../auth/session.ts';
import {
  assertVerifiedWorkspace,
  commonDb,
  enterOrganization,
  isSuspendedOrganization,
  verifyWorkspace,
  type OrganizationActor,
  type VerifiedWorkspace,
} from '../db/index.ts';
import { ApiError, knownError } from '../errors.ts';
import { executionContextOf } from '../execution-context.ts';
import { outsideAccount } from './account.ts';
import { isCurrentConsent, latestConsentOf } from './consent.ts';
import { checkFeedbackGlobalLimit, createFeedbackToolsFactory } from './feedback.ts';
import {
  readBinaryBody,
  readDownloadInput,
  readInput,
  readMultipartInput,
  requireDownloadOrigin,
  requireOrigin,
} from './guards.ts';
import type { CurrentSession, Defer, ImplementedOperation, MultipartBody } from './implement.ts';
import { operatorTools, type OperatorTools } from './operator-tools.ts';
import { organizationTools } from './organization-tools.ts';
import { logOperation } from './operation-log.ts';
import { checkAttachmentAvailability, isPreviewWithoutAttachments } from './preview-attachments.ts';
import { tokenAllows } from './token-scope.ts';

// ログに残す、リクエストの途中で分かった値
type Trace = { organizationId: string | null; userId: string | null; accountId: string | null };

// Authorization: Bearer <値> の値。Bearer の語（大文字小文字を区別する）で始まるヘッダーがあれば API トークンの呼び出しで、
// 値が空でも Bearer の呼び出し（401）。ヘッダーが無いか、ほかの書き方なら undefined（Cookie の呼び出し）
function bearerOf(c: Context<AppEnv>): string | undefined {
  const header = c.req.header('Authorization');
  if (header === undefined) return undefined;
  if (header === 'Bearer') return '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
}

// API トークンの呼び出しにセッションは無い。セッションを使う操作には cookieOnly を付けて、ここへ来る前に 403 にする。
// 付け忘れた操作が使ったら、別の行を指さずに 500 で落とす
function tokenCall(): CurrentSession {
  const unavailable = (): never => {
    throw new Error('API トークンの呼び出しにセッションは無い（cookieOnly が要る）');
  };
  return {
    get tokenHash(): string {
      return unavailable();
    },
    get createdAt(): string {
      return unavailable();
    },
    clearCookie: unavailable,
  };
}

// 処理に渡す文脈の型は implement() が定義から決めている。ここでは型を消して呼ぶ
type Handler = (context: unknown) => Promise<unknown>;

function unreachable(value: never): never {
  throw new Error(`扱っていない権限: ${String(value)}`);
}

// 定義が型の検査を抜けていても、登録のときに落とす。権限の分岐に知らない値が来たまま動かさない
export type OperationsAppOptions = {
  // GitHub のユーザー名の解決とフィードバックの起票に使う。テストが差し替える
  fetcher: typeof fetch;
  passwordLogin?: boolean;
};

type OperationServices = OperationsAppOptions & { feedbackFor: ReturnType<typeof createFeedbackToolsFactory> };

// 運用者の道具と組織の道具に渡す、招待する人の解決器。持つのは GitHub だけ。
// ログインの手段のほかの口（認可の URL、code の確かめ）を処理に渡さないよう、resolveInvitee だけを持つ入れ物に包む
function inviteeResolverOf(
  c: Context<AppEnv>,
  options: OperationsAppOptions,
): (provider: string) => InviteeResolver | undefined {
  return (provider) => {
    if (provider !== 'github') return undefined;
    const method = githubMethod(c, options.fetcher);
    if (method === undefined) return undefined;
    return { resolveInvitee: (reference) => method.resolveInvitee(reference) };
  };
}

export function operationsApp(
  operations: readonly ImplementedOperation[],
  options: OperationsAppOptions,
): Hono<AppEnv> {
  const services = { ...options, feedbackFor: createFeedbackToolsFactory(options.fetcher) };
  const names = new Set<string>();
  const app = new Hono<AppEnv>();
  for (const operation of operations) {
    assertOperationDefinition(operation.definition);
    if (typeof operation.handler !== 'function') throw new Error(`操作 ${operation.definition.name} に処理が無い`);
    const { name } = operation.definition;
    if (names.has(name)) throw new Error(`操作の名前が重なっている（${name}）`);
    names.add(name);
    const path = isOutsideOperation(operation.definition) ? `/${name}` : `/:slug/${name}`;
    if (operation.definition.response === 'binary') {
      app.get(`${path}/:id`, (c) => handleOperation(c, operation, services));
    } else {
      app.post(path, (c) => handleOperation(c, operation, services));
    }
  }
  return app;
}

// このリクエストの応答に付けるセッションの Cookie の状態。付けるのは応答を作る直前の1回で、期限を延ばす（extend）か、
// 消す（clear）かの片方だけ。両方を付けると、同じ名前の Set-Cookie が2本並び（Max-Age 30日と Max-Age=0）、
// 受け取る側の処理の順に頼ることになるので、消すときは延ばす Cookie を付けない
type SessionCookie = { applied: boolean; extend: boolean; clear: boolean };

function applySessionCookie(c: Context<AppEnv>, cookie: SessionCookie): void {
  if (cookie.applied) return;
  cookie.applied = true;
  const name = sessionCookieName(c.env.PUBLIC_ORIGIN);
  if (cookie.clear) {
    deleteCookie(c, name, sessionCookieClearOptions(c.env.PUBLIC_ORIGIN));
    return;
  }
  const token = cookie.extend ? getCookie(c, name) : undefined;
  if (token !== undefined) setCookie(c, name, token, sessionCookieOptions(c.env.PUBLIC_ORIGIN));
}

async function handleOperation(
  c: Context<AppEnv>,
  operation: ImplementedOperation,
  options: OperationServices,
): Promise<Response> {
  const startedAt = Date.now();
  const trace: Trace = { organizationId: null, userId: null, accountId: null };
  let status = 200;
  let code = 'ok';
  const cookie: SessionCookie = { applied: false, extend: false, clear: false };
  const bearer = bearerOf(c);
  if (operation.definition.response === 'binary') {
    c.set('binaryResponse', true);
    if (operation.definition.cacheControl !== undefined) c.set('binaryCacheControl', operation.definition.cacheControl);
  }
  try {
    const response = await execute(c, operation, trace, cookie, options, bearer);
    status = response.status;
    // バイナリの応答が返す失敗は、不正な Range の 416（JSON の invalid_input）だけ。
    if (status === 416) code = 'invalid_input';
    return response;
  } catch (err) {
    // 失敗の応答にも、期限を延ばす Cookie と、消す Cookie を付ける（1本だけ。applySessionCookie）
    applySessionCookie(c, cookie);
    const known = knownError(err);
    status = known?.status ?? 500;
    code = known?.code ?? 'internal';
    throw err;
  } finally {
    logOperation({
      requestId: c.get('requestId'),
      operation: operation.definition.name,
      ...trace,
      credential: bearer === undefined ? 'cookie' : 'token',
      code,
      status,
      durationMs: Date.now() - startedAt,
    });
  }
}

// 組織に入れた人への、入力の検証より前の検査。承諾待ちの招待だけの人には、招待の操作（invitee）以外を見せない
function checkOrganizationPermission(permission: Permission, actor: OrganizationActor): void {
  if (actor.invitedOnly && permission !== 'invitee') throw new ApiError(404, 'not_found');
  switch (permission) {
    case 'invitee':
    case 'organization':
    case 'member':
    case 'leader':
      return;
    case 'admin':
      if (!actor.isAdmin) throw new ApiError(403, 'forbidden');
      return;
    case 'login':
    case 'operator':
      throw new Error(`組織の外の権限 ${permission} が組織の中の操作に付いている`);
    default:
      return unreachable(permission);
  }
}

// ワークスペースの下の操作の権限。管理者は所属していないワークスペースでも、リーダーと同じ操作ができる
function isAllowedInWorkspace(permission: Permission, actor: OrganizationActor, workspace: VerifiedWorkspace): boolean {
  switch (permission) {
    case 'admin':
      return actor.isAdmin;
    case 'leader':
      return actor.isAdmin || workspace.actorRole === 'leader';
    case 'member':
      return actor.isAdmin || workspace.actorRole !== null;
    case 'login':
    case 'operator':
    case 'invitee':
    case 'organization':
      throw new Error(`権限 ${permission} はワークスペースの下の操作に付けられない`);
    default:
      return unreachable(permission);
  }
}

// API トークンで呼べるかの検査。権限の検査の後、入力を読む前に行う。
// 運用者の操作と cookieOnly の操作は、どのトークンでも 403。write の操作は write のトークンだけ（read のトークンは 403）
function checkTokenScope(definition: AnyOperationDefinition, apiToken: ApiToken | undefined): void {
  if (apiToken === undefined) return;
  if (!tokenAllows(definition, apiToken.scope)) throw new ApiError(403, 'forbidden');
}

// 通常の操作枠と、長文取り込みの要求枠を入力を読む前に数える。
// 検証後のファイル件数とはキーを分ける。
async function enforceRateLimit(
  c: Context<AppEnv>,
  definition: AnyOperationDefinition,
  accountId: string,
): Promise<void> {
  const { rateLimit } = definition;
  const requestLimit = definition.requestRateLimit;
  if (
    requestLimit &&
    !(await consumeRateLimit(
      c.env,
      `request:${definition.name}:${accountId}`,
      { max: requestLimit.max, windowMs: requestLimit.windowSeconds * 1000 },
      new Date(),
    ))
  )
    throw new ApiError(429, 'rate_limited');
  if (rateLimit === undefined) return;
  const allowed = await consumeRateLimit(
    c.env,
    `operation:${definition.name}:${accountId}`,
    { max: rateLimit.max, windowMs: rateLimit.windowSeconds * 1000 },
    new Date(),
  );
  if (!allowed) throw new ApiError(429, 'rate_limited');
}

async function enforceWeightedRateLimit(
  c: Context<AppEnv>,
  definition: AnyOperationDefinition,
  accountId: string,
  input: unknown,
) {
  const limit = definition.weightedRateLimit;
  if (!limit) return;
  if (
    !(await consumeRateLimit(
      c.env,
      `operation:${definition.name}:${accountId}`,
      { max: limit.max, windowMs: limit.windowSeconds * 1000 },
      new Date(),
      limit.weight(input),
    ))
  )
    throw new ApiError(429, 'rate_limited');
}

async function execute(
  c: Context<AppEnv>,
  operation: ImplementedOperation,
  trace: Trace,
  cookie: SessionCookie,
  options: OperationServices,
  bearer: string | undefined,
): Promise<Response> {
  const { definition } = operation;
  const handler = operation.handler as Handler;

  // Bearer があれば API トークンだけで認証する。無効なら Cookie に落とさず 401。
  // Origin の検査も Cookie の読み取りも延長も消去もしない（ブラウザは Authorization を勝手に付けないので CSRF は成り立たない）
  let apiToken: ApiToken | undefined;
  let session: CurrentSession;
  let accountId: string;
  let authenticatedAt: string;
  if (bearer !== undefined) {
    apiToken = await readApiToken(c.env, bearer, new Date());
    if (apiToken === undefined) throw new ApiError(401, 'unauthenticated');
    accountId = apiToken.accountId;
    authenticatedAt = apiToken.authenticatedAt;
    session = tokenCall();
  } else {
    if (definition.response === 'binary') requireDownloadOrigin(c);
    else requireOrigin(c);

    const token = getCookie(c, sessionCookieName(c.env.PUBLIC_ORIGIN));
    const read = await readSession(c.env, token, new Date(), c.get('requestId'));
    if (read === undefined) throw new ApiError(401, 'unauthenticated');
    accountId = read.accountId;
    authenticatedAt = read.createdAt;
    // 使うたびに期限を延ばす。DB の expires_at を書き直したときは Cookie の期限も同じだけ延ばす（付けるのは応答を作る直前）
    cookie.extend = read.refreshed && token !== undefined;
    session = {
      tokenHash: read.tokenHash,
      createdAt: read.createdAt,
      clearCookie: () => {
        cookie.clear = true;
      },
    };
  }
  trace.accountId = accountId;

  // 今の版に同意していない人は、組織に入る前（存在しない slug も入れない組織も同じ）、トークンの範囲の検査より前に断る。
  // 飛ばせるのは skipsConsent を付けた操作だけ（同意の操作、ログアウト、自分の確かめ）
  if (definition.skipsConsent !== true) {
    const latest = await latestConsentOf(commonDb(c.env), accountId);
    if (!isCurrentConsent(latest)) throw new ApiError(403, 'terms_required');
  }

  const deferred = deferrer(c);
  // 運用者の判定と、アカウントに結んだログインの手段と ID の読み取りは account.ts の1か所。
  // ログインの手段と ID は、使われたときに1回だけ引く。設定の誤りは app のミドルウェアが先に 500 にしている
  const account = outsideAccount(c.env, accountId, authenticatedAt, options.fetcher);
  let result: unknown;
  if (isOutsideOperation(definition)) {
    // 組織の外の操作は、アカウントがあれば入れる組織が無くても通す（入れる組織を失った人も、停止した組織にしか入れない人も）
    // トークンでは運用者の操作と cookieOnly の操作を呼べない。運用者かどうかを引く前に 403 にする
    checkTokenScope(definition, apiToken);
    // 運用者の操作には、運用者のログインの ID と運用者の道具を渡す。運用者でなければ 403
    let operator: OperatorTools | undefined;
    if (definition.permission === 'operator') {
      const operatorLoginId = await account.operatorLoginId();
      if (operatorLoginId === undefined) throw new ApiError(403, 'forbidden');
      operator = operatorTools(
        c.env,
        {
          loginId: operatorLoginId,
          requestId: c.get('requestId'),
          passwordLoginEnabled: options.passwordLogin ?? PASSWORD_LOGIN_ENABLED,
        },
        inviteeResolverOf(c, options),
      );
    }
    const isFeedback = definition.name === feedbackSubmit.name;
    // 全体の枠が上限なら、アカウントの枠を数えず本文も読まない。
    if (isFeedback) await checkFeedbackGlobalLimit(c.env);
    await enforceRateLimit(c, definition, accountId);
    // R2 を持たない隔離プレビューでは、R2 に触る本文と応答の操作を本文を読む前に 503 にする（組織の中の操作と同じ）
    checkAttachmentAvailability(isPreviewWithoutAttachments(c.env), definition, undefined);
    // 運用者のファイルを返す操作（GET /api/<name>/:id）は入力がパスの id だけ。multipart は入力の JSON とファイルを1回で読む
    let multipart: MultipartBody | undefined;
    let input: unknown;
    if (definition.response === 'binary') {
      input = readDownloadInput(c, definition.input);
    } else if (definition.body === 'multipart') {
      if (definition.maxBodyBytes === undefined) throw new Error(`操作 ${definition.name} に maxBodyBytes が無い`);
      const read = await readMultipartInput(c, definition.input, definition.maxBodyBytes);
      input = read.input;
      multipart = { files: read.files };
    } else {
      input = await readInput(c, definition.input, undefined, definition.maxBodyBytes);
    }
    await enforceWeightedRateLimit(c, definition, accountId, input);
    const executionCtx = isFeedback ? executionContextOf(c) : undefined;
    result = await handler({
      db: commonDb(c.env),
      accountId,
      account,
      session,
      tokenScope: apiToken?.scope,
      ...(operator === undefined ? {} : { operator }),
      ...(isFeedback ? { feedback: options.feedbackFor(c.env, executionCtx?.waitUntil.bind(executionCtx)) } : {}),
      input,
      ...(multipart === undefined ? {} : { multipart }),
      ...(definition.response === 'binary'
        ? {
            download: {
              bucket: c.env.ATTACHMENTS,
              range: c.req.header('Range'),
              ifRange: c.req.header('If-Range'),
              head: c.req.method === 'HEAD',
            },
          }
        : {}),
    });
  } else {
    // 運用者かどうかは組織に入れるかを変えない。入れる組織が無い運用者は、組織が無いときと同じ 404 になる
    const slug = c.req.param('slug');
    if (slug === undefined) throw new ApiError(404, 'not_found');
    const entry = await enterOrganization(c.env, slug, { accountId, authenticatedAt, loadLogins: account.logins });
    // 停止した組織は、停止していなければ入れた人にだけ伝える。入れない人は下の 404（組織があることを漏らさない）
    if (isSuspendedOrganization(entry)) {
      trace.organizationId = entry.organizationId;
      throw new ApiError(403, 'organization_suspended');
    }
    if (entry === undefined) {
      // 入れないときは、組織が無いときと同じ 404（入れる組織が1つも無い人も同じ）
      throw new ApiError(404, 'not_found');
    }
    const { db, actor, organization } = entry;
    // 入れた組織の入口に結ぶ。どの道具も組織の ID を引数に取らない
    const tools = organizationTools(
      c.env,
      db,
      actor,
      organization.slug,
      inviteeResolverOf(c, options),
      options.fetcher,
      deferred.defer,
    );
    trace.organizationId = db.organizationId;
    trace.userId = actor.userId;
    checkOrganizationPermission(definition.permission, actor);
    checkTokenScope(definition, apiToken);
    await enforceRateLimit(c, definition, accountId);
    const previewWithoutAttachments = isPreviewWithoutAttachments(c.env);

    const input =
      definition.response === 'binary'
        ? readDownloadInput(c, definition.input)
        : await readInput(
            c,
            definition.input,
            definition.body === 'binary' ? 'binary' : undefined,
            definition.maxBodyBytes,
          );
    const binary =
      definition.body === 'binary'
        ? { binary: readBinaryBody(c, definition.maxBodyBytes), requestId: c.get('requestId') }
        : {};
    const storage =
      definition.storage === 'attachments'
        ? {
            attachmentStorage: {
              // 参加解除などは添付なしの D1 でも使える。R2 に消すものは無い。
              delete: async (keys: string | string[]) => {
                if (!previewWithoutAttachments) await c.env.ATTACHMENTS.delete(keys);
              },
            },
          }
        : {};
    const download =
      definition.response === 'binary'
        ? {
            download: {
              bucket: c.env.ATTACHMENTS,
              range: c.req.header('Range'),
              ifRange: c.req.header('If-Range'),
              head: c.req.method === 'HEAD',
            },
          }
        : {};
    if (isWorkspaceOperation(definition)) {
      // 別の組織のワークスペースは、存在しないときと同じ 404
      const workspace = await verifyWorkspace(db, actor, (input as { workspace_id: string }).workspace_id);
      if (workspace === undefined) throw new ApiError(404, 'not_found');
      if (!isAllowedInWorkspace(definition.permission, actor, workspace)) {
        if (definition.hideForbiddenWorkspace === true) throw new ApiError(404, 'not_found');
        throw new ApiError(403, 'forbidden');
      }
      // 閉じたワークスペースは読み取り専用。開き直す操作だけが通る
      if (workspace.closed && definition.mode === 'write' && definition.allowClosed !== true) {
        throw new ApiError(409, 'workspace_closed');
      }
      assertVerifiedWorkspace(workspace);
      await enforceWeightedRateLimit(c, definition, accountId, input);
      checkAttachmentAvailability(previewWithoutAttachments, definition, input);
      result = await handler({
        db,
        actor,
        organization,
        tools,
        input,
        workspace,
        defer: deferred.defer,
        ...binary,
        ...storage,
      });
    } else {
      await enforceWeightedRateLimit(c, definition, accountId, input);
      checkAttachmentAvailability(previewWithoutAttachments, definition, input);
      result = await handler({
        db,
        actor,
        organization,
        tools,
        input,
        defer: deferred.defer,
        ...binary,
        ...download,
        ...storage,
      });
    }
  }

  const output = definition.output.parse(result);
  await deferred.settle();
  // Cookie は応答を作る前に付ける（作った後に c.header で足しても、返す応答には載らない）
  applySessionCookie(c, cookie);
  if (definition.response === 'binary') {
    if (!(output instanceof Response)) throw new Error('バイナリの応答が Response ではない');
    return c.newResponse(output.body, output);
  }
  // 検証した値（スキーマの変換を通した出力）をそのまま送る。画面は同じスキーマで検証し直さない
  return c.json(output);
}

// 応答を待たせずに続ける仕事（定義の副作用の書き込み）。ExecutionContext の waitUntil に渡す。
// ExecutionContext が無い環境（テスト）では、応答の前に待つ。失敗はログに例外の名前だけを残し、応答は変えない
function deferrer(c: Context<AppEnv>): { defer: Defer; settle: () => Promise<unknown> } {
  const executionContext = executionContextOf(c);
  const inline: Promise<void>[] = [];
  const defer: Defer = (task) => {
    const done = (async () => task())().then(
      () => undefined,
      (err: unknown) => {
        console.error(
          JSON.stringify({
            level: 'error',
            code: 'internal',
            requestId: c.get('requestId'),
            reason: '応答の後の書き込みに失敗した',
            error: err instanceof Error ? err.name : typeof err,
          }),
        );
      },
    );
    // waitUntil 自身の失敗は隠さない（ExecutionContext の有無の判定だけを executionContextOf に寄せている）
    if (executionContext === undefined) inline.push(done);
    else executionContext.waitUntil(done);
  };
  return { defer, settle: () => Promise.all(inline) };
}
