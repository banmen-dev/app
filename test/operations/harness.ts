// 操作の一覧を回して、組織の分離と権限を確かめる仕組み。新しい操作を一覧に足しても、テストを書き足す必要はない。
// 足すのは、組織の中の操作ごとのテスト用の関数（Pointer）だけで、足し忘れるとテストが落ちる
import { beforeAll, describe, expect, test } from 'vitest';
import {
  isOutsideOperation,
  isWorkspaceOperation,
  operationPath,
  operationMethod,
  type AnyOperationDefinition,
} from '../../src/shared/operations/define.ts';
import { sessionCookieName } from '../../src/shared/session-cookie.ts';
import { createApp } from '../../src/server/app.ts';
import type { ImplementedOperation } from '../../src/server/operations/implement.ts';
import { pngImage } from '../avatar-images.ts';
import { bearerFor, type TokenScope } from './api-token.ts';
import {
  admitElsewhere,
  createPerson,
  createTarget,
  getOperator,
  testEnv,
  withNewSession,
  type Person,
  type Target,
} from './world.ts';

// 対象の組織の行を指す、成功する入力を作る。別の組織の対象を渡すと、同じ入力が 404 になる。
// 入力が組織の中の行を指さない操作は、成功する入力を noReference に書く（分離の検査はスラッグだけになる）。
// 入力に `_id` で終わる項目がある操作には書けない（行を指しているので、関数で作る）
// caller は、その入力で呼ぶ人。届いた招待の承諾と辞退のように、呼んだ人に宛てた行を指す操作が使う（省略は対象の組織の管理者）
export type Pointer =
  | ((target: Target, caller: Person) => Promise<unknown>)
  | { noReference: unknown; prepare?: (target: Target) => Promise<void> };
export type Pointers = Readonly<Record<string, Pointer>>;

type App = ReturnType<typeof createApp>;

// 入力のスキーマの項目名。オブジェクト以外のスキーマは調べられないので、noReference を認めない
function inputKeys(definition: AnyOperationDefinition): string[] | undefined {
  const shape = (definition.input as { shape?: Record<string, unknown> }).shape;
  return shape === undefined ? undefined : Object.keys(shape);
}

// テスト用の関数の無い組織の中の操作と、操作の無い関数があれば落とす。
// noReference を付けた操作の入力に `_id` で終わる項目があっても落とす（行を指す入力を、分離の検査から外さないため）
export function assertPointersCover(operations: readonly ImplementedOperation[], pointers: Pointers): void {
  const names = operations.map((operation) => operation.definition.name);
  const missing = operations
    .filter((operation) => !isOutsideOperation(operation.definition))
    .map((operation) => operation.definition.name)
    .filter((name) => !(name in pointers));
  if (missing.length > 0) {
    throw new Error(
      `組織の分離のテスト用の関数が無い操作: ${missing.join(', ')}（test/operations/pointers.ts に足す）`,
    );
  }
  const stale = Object.keys(pointers).filter((name) => !names.includes(name));
  if (stale.length > 0) throw new Error(`一覧に無い操作のテスト用の関数: ${stale.join(', ')}`);

  for (const { definition } of operations) {
    const pointer = pointers[definition.name];
    if (pointer === undefined || typeof pointer === 'function') continue;
    const keys = inputKeys(definition);
    if (keys === undefined) {
      throw new Error(
        `${definition.name}: 入力のスキーマが項目を持つオブジェクトでないので、noReference を認められない`,
      );
    }
    const idKeys = keys.filter((key) => key.endsWith('_id'));
    if (idKeys.length > 0) {
      throw new Error(
        `${definition.name}: 入力に ${idKeys.join(', ')} があるので、noReference ではなく関数で行を指す入力を作る`,
      );
    }
  }
}

type PostOptions = {
  slug?: string;
  token?: string;
  // API トークンの生の値。Authorization: Bearer で送る（token の Cookie とは別に付けられる）
  bearer?: string;
  // null は Origin を付けない。省略は公開する URL
  origin?: string | null;
  // 入力。body: 'binary' の操作では、JSON を encodeURIComponent してヘッダー X-Operation-Input で送る
  body?: unknown;
  // 本文をそのまま送る。body: 'binary' の操作ではファイルのバイトで、X-Operation-Input を付けない
  rawBody?: string | Uint8Array | ReadableStream<Uint8Array>;
  // body: 'multipart' の操作で、入力の JSON の部分とは別の部分に並べるファイル
  files?: readonly File[];
  // body: 'binary' の操作で、body の入力と一緒に送るファイルのバイト（省略は SMALL_FILE）
  file?: string | Uint8Array | ReadableStream<Uint8Array>;
  // body: 'binary' の操作の Content-Length。省略は本文の長さ（ReadableStream なら付けない）、null は付けない
  contentLength?: string | null;
  headers?: Record<string, string>;
  env?: Env;
  // 渡すと、本番と同じ waitUntil の経路を通る（省略は ExecutionContext の無い呼び出し）
  executionCtx?: ExecutionContext;
};

// body: 'binary' の操作の一覧の検査で送る小さなファイル。1×1 の PNG（IHDR、IDAT、IEND）で、
// ヘッダーを読んで縦横を確かめる操作（me-avatar-upload）にも通る
export const SMALL_FILE = pngImage(1, 1);

// 入力のヘッダーの値（body: 'binary' の操作）
export function operationInputHeader(input: unknown): string {
  return encodeURIComponent(JSON.stringify(input));
}

function byteLengthOf(body: string | Uint8Array | ReadableStream<Uint8Array>): number | undefined {
  if (typeof body === 'string') return new TextEncoder().encode(body).byteLength;
  if (body instanceof Uint8Array) return body.byteLength;
  return undefined;
}

// body: 'binary' の操作の本文とヘッダー。app.request は文字列やバイトの本文にも Content-Length を付けないので、
// ブラウザが File の本文に付けるのと同じく、ここで付ける（test/attachment-upload-runtime.test.ts が確かめる）
function binaryRequest(options: PostOptions, headers: Headers): string | Uint8Array | ReadableStream<Uint8Array> {
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream');
  let body: string | Uint8Array | ReadableStream<Uint8Array>;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
  } else {
    headers.set('X-Operation-Input', operationInputHeader(options.body ?? {}));
    body = options.file ?? SMALL_FILE;
  }
  const length = options.contentLength === undefined ? byteLengthOf(body)?.toString() : options.contentLength;
  if (length !== null && length !== undefined && !headers.has('Content-Length')) headers.set('Content-Length', length);
  return body;
}

// body: 'multipart' の操作の本文。入力の JSON は `input` の部分（body、rawBody なら壊れた JSON を送れる）、ファイルはほかの部分
function multipartRequest(options: PostOptions): FormData {
  const form = new FormData();
  const text = typeof options.rawBody === 'string' ? options.rawBody : JSON.stringify(options.body ?? {});
  form.append('input', new Blob([text], { type: 'application/json' }));
  for (const file of options.files ?? []) form.append('file', file, file.name);
  return form;
}

async function postOperation(
  app: App,
  definition: AnyOperationDefinition,
  options: PostOptions = {},
): Promise<Response> {
  const env = options.env ?? testEnv;
  const binary = definition.body === 'binary';
  const multipart = definition.body === 'multipart';
  // multipart の Content-Type は境界を含むので、FormData に任せる
  const headers = new Headers(
    binary || multipart ? options.headers : { 'Content-Type': 'application/json', ...options.headers },
  );
  const origin = options.origin === undefined ? env.PUBLIC_ORIGIN : options.origin;
  if (origin !== null) headers.set('Origin', origin);
  if (options.token !== undefined) {
    headers.set('Cookie', `${sessionCookieName(env.PUBLIC_ORIGIN)}=${options.token}`);
  }
  if (options.bearer !== undefined) headers.set('Authorization', `Bearer ${options.bearer}`);
  const download = definition.response === 'binary';
  const body = download
    ? undefined
    : binary
      ? binaryRequest(options, headers)
      : multipart
        ? multipartRequest(options)
        : (options.rawBody ?? JSON.stringify(options.body ?? {}));
  return app.request(
    operationPath(definition, options.slug, download ? (options.body as { id: string }) : undefined),
    // 本文が ReadableStream のときは Content-Length が付かない（chunked と同じ）
    {
      method: operationMethod(definition),
      headers,
      body,
      ...(body === undefined || typeof body === 'string' ? {} : { duplex: 'half' }),
    } as RequestInit,
    env,
    options.executionCtx,
  );
}

export { postOperation as post };

// 一覧を回す検査が、人を何で認証して呼ぶか。bearer は、その人の API トークン（Origin も Cookie も付けない呼び出しに使う）
export type Credential = 'cookie' | 'bearer';

export async function credentialOf(
  person: Person,
  credential: Credential,
  scope: TokenScope = 'write',
): Promise<Pick<PostOptions, 'token' | 'bearer'>> {
  return credential === 'cookie' ? { token: person.token } : { bearer: await bearerFor(person, scope) };
}

export async function errorCodeOf(res: Response): Promise<string | undefined> {
  const body: unknown = await res.json();
  return (body as { error?: { code?: string } }).error?.code;
}

export async function inputFor(
  pointers: Pointers,
  definition: AnyOperationDefinition,
  target: Target,
  caller: Person = target.admin,
): Promise<unknown> {
  const pointer = pointers[definition.name];
  if (pointer === undefined) return {};
  if (typeof pointer === 'function') return pointer(target, caller);
  await pointer.prepare?.(target);
  return pointer.noReference;
}

// 自分の組織の行を指す入力は成功し、別の組織の行を指す入力は 404 になる。404 が入力の誤りや権限の不足ではなく、
// 別の組織の行を指したことで返ったと言えるよう、同じ関数が作った入力の2つの結果を対にして見る。
// 組織で絞らない処理を渡すと、ここで落ちる（test/operation-registry.test.ts が確かめる）
export async function checkRowIsolation(
  app: App,
  definition: AnyOperationDefinition,
  pointers: Pointers,
  own: Target,
  other: Target,
  credential: Credential = 'cookie',
  // 操作ごとの env（envFor）。省くと testEnv
  env?: Env,
): Promise<void> {
  const caller = await credentialOf(own.admin, credential);
  const withEnv = env === undefined ? {} : { env };
  const ok = await postOperation(app, definition, {
    slug: own.slug,
    ...caller,
    ...withEnv,
    body: await inputFor(pointers, definition, own, own.admin),
  });
  expect(ok.status, '自分の組織の行を指す入力').toBe(200);
  const pointer = pointers[definition.name];
  if (typeof pointer !== 'function') return;
  const res = await postOperation(app, definition, {
    slug: own.slug,
    ...caller,
    ...withEnv,
    body: await inputFor(pointers, definition, other, own.admin),
  });
  expect(res.status, '別の組織の行を指す入力').toBe(404);
  expect(await errorCodeOf(res)).toBe('not_found');
}

// options.fetcher は、ログインの手段（GitHub）への通信の差し替え。運用者の操作が GitHub に問い合わせるときに渡す
export function defineOperationChecks(
  operations: readonly ImplementedOperation[],
  pointers: Pointers,
  // credential は、人を何で認証して呼ぶか。省略は Cookie。bearer は同じ検査を API トークンで回す
  options: {
    fetcher?: typeof fetch;
    credential?: Credential;
    envFor?: (definition: AnyOperationDefinition) => Promise<Env> | undefined;
  } = {},
): void {
  const credential = options.credential ?? 'cookie';
  const app = createApp(operations, options);
  // API トークンでは呼べない操作（運用者の操作、cookieOnly、ファイルを受ける操作）。どの人が呼んでも 403
  const refusesToken = (definition: AnyOperationDefinition) =>
    credential === 'bearer' &&
    (definition.permission === 'operator' ||
      definition.cookieOnly === true ||
      definition.body !== undefined ||
      definition.response === 'binary');
  const as = (person: Person) => credentialOf(person, credential);

  describe.each(operations.map((operation) => operation.definition))('$name（$permission）', (definition) => {
    let own: Target;
    let other: Target;
    let closed: Target;
    let suspended: Target;
    let operator: Person;
    let env: Env | undefined;
    const post = (app: App, definition: AnyOperationDefinition, options: PostOptions) =>
      postOperation(app, definition, { ...options, env });
    beforeAll(async () => {
      [own, other, closed, suspended, operator] = await Promise.all([
        createTarget(),
        createTarget(),
        createTarget({ closed: true }),
        createTarget({ suspended: true }),
        getOperator().then(withNewSession),
      ]);
      env = await options.envFor?.(definition);
      // 停止した組織にしか入れない人も、403 の organization_suspended を受ける（セッションは消えない）。ほかの組織にも入れる人にして、403 を見る
      await Promise.all(
        [suspended.admin, suspended.leader, suspended.member, suspended.bystander, suspended.invitee].map(
          admitElsewhere,
        ),
      );
    });

    // 成功の応答が定義の出力の形であることまで確かめる
    const expectOk = async (res: Response) => {
      expect(res.status).toBe(200);
      if (definition.response === 'binary') {
        expect(definition.output.safeParse(res).success).toBe(true);
        await res.arrayBuffer();
      } else {
        expect(definition.output.safeParse(await res.json()).success).toBe(true);
      }
    };
    // 組織の外の操作は運用者が呼ぶので、入力が呼ぶ人の行を指す操作（token-revoke）には運用者を渡す
    const input = (target: Target, caller?: Person) =>
      inputFor(pointers, definition, target, caller ?? (isOutsideOperation(definition) ? operator : undefined));

    const caller = () => as(isOutsideOperation(definition) ? operator : own.admin);

    if (credential === 'cookie') {
      test(
        definition.response === 'binary'
          ? 'Origin が公開する URL と違うと 403'
          : 'Origin が公開する URL と違う、または無いと 403',
        async () => {
          const body = await input(own);
          const origins = [
            'https://evil.example',
            `${testEnv.PUBLIC_ORIGIN}.evil.example`,
            ...(definition.response === 'binary' ? [] : [null]),
          ];
          for (const origin of origins) {
            const res = await post(app, definition, { slug: own.slug, ...(await caller()), origin, body });
            expect(res.status, String(origin)).toBe(403);
            expect(await errorCodeOf(res)).toBe('forbidden');
          }
        },
      );
    } else if (refusesToken(definition)) {
      test('API トークンでは、Origin によらず 403', async () => {
        for (const origin of [testEnv.PUBLIC_ORIGIN, 'https://evil.example', null]) {
          const res = await post(app, definition, {
            slug: own.slug,
            ...(await caller()),
            origin,
            body: await input(own),
          });
          expect(res.status, String(origin)).toBe(403);
          expect(await errorCodeOf(res)).toBe('forbidden');
        }
      });
    } else {
      // ブラウザは Authorization を勝手に付けないので、Origin の検査は要らない（CSRF が成り立たない）
      test('Origin が違う、または無くても、API トークンなら成功する', async () => {
        for (const origin of ['https://evil.example', null]) {
          await expectOk(
            await post(app, definition, {
              slug: own.slug,
              ...(await caller()),
              origin,
              body: await input(own),
            }),
          );
        }
      });
    }

    test('ログインしていないと 401 の unauthenticated', async () => {
      const res = await post(app, definition, { slug: own.slug, body: await input(own) });
      expect(res.status).toBe(401);
      expect(await errorCodeOf(res)).toBe('unauthenticated');
    });

    if (credential === 'bearer') {
      test('無効な API トークンは、有効な Cookie があっても 401（Cookie に落とさない）', async () => {
        const session = isOutsideOperation(definition) ? operator : own.admin;
        for (const bearer of [`bnp_${'A'.repeat(43)}`, 'invalid']) {
          const res = await post(app, definition, {
            slug: own.slug,
            token: session.token,
            bearer,
            body: await input(own),
          });
          expect(res.status, bearer).toBe(401);
          expect(await errorCodeOf(res)).toBe('unauthenticated');
        }
      });

      // 範囲の検査は権限の検査の後、入力を読む前。本文が壊れていても、範囲の足りない呼び出しは 400 でなく 403
      test('読み取りのトークンは、書き込みの操作を 403 で断り、読み取りの操作は通す', async () => {
        const person = isOutsideOperation(definition) ? operator : own.admin;
        const readOnly = await credentialOf(person, 'bearer', 'read');
        if (refusesToken(definition)) return;
        if (definition.mode === 'write') {
          const res = await post(app, definition, { slug: own.slug, ...readOnly, rawBody: '{broken' });
          expect(res.status).toBe(403);
          expect(await errorCodeOf(res)).toBe('forbidden');
        } else {
          await expectOk(await post(app, definition, { slug: own.slug, ...readOnly, body: await input(own) }));
        }
      });
    }

    if (isOutsideOperation(definition)) {
      // 標準の運用者は GitHub のアカウント。パスワードのアカウントが成功することは password-change.test.ts で確かめる。
      const passwordChange = definition.name === 'password-change';
      const expected = refusesToken(definition)
        ? 'API トークンでは運用者でも 403'
        : passwordChange
          ? 'GitHub のアカウントでは運用者でも 403'
          : 'ログインしている運用者は成功する';
      test(expected, async () => {
        const res = await post(app, definition, { ...(await as(operator)), body: await input(own) });
        if (refusesToken(definition) || passwordChange) {
          expect(res.status).toBe(403);
          expect(await errorCodeOf(res)).toBe('forbidden');
        } else {
          await expectOk(res);
        }
      });
      if (definition.permission === 'operator') {
        test('運用者でない人は 403', async () => {
          const res = await post(app, definition, { ...(await as(own.admin)), body: await input(own) });
          expect(res.status).toBe(403);
          expect(await errorCodeOf(res)).toBe('forbidden');
        });
      }
      return;
    }

    test('別の組織の人は、その組織の slug で 404', async () => {
      const res = await post(app, definition, {
        slug: own.slug,
        ...(await as(other.admin)),
        body: await input(own),
      });
      expect(res.status).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    });

    test('存在しない slug は 404', async () => {
      const res = await post(app, definition, {
        slug: 'no-such-organization',
        ...(await as(own.admin)),
        body: await input(own),
      });
      expect(res.status).toBe(404);
    });

    test('組織に属さない運用者は組織の中の操作に入れず 404', async () => {
      const res = await post(app, definition, {
        slug: own.slug,
        ...(await as(operator)),
        body: await input(own),
      });
      expect(res.status).toBe(404);
    });

    // トークンで呼べない操作は、組織の確かめの後のトークンの範囲の検査で 403 になる（上の Origin の検査が確かめる）。
    // 成功を前提にする検査（行の分離、役割、閉じたワークスペース）は Cookie の周で確かめる
    if (!refusesToken(definition)) {
      test('自分の組織の行を指す入力は成功し、別の組織の行を指す入力は 404', async () =>
        checkRowIsolation(app, definition, pointers, own, other, credential, await options.envFor?.(definition)));
    }

    // 停止した組織は、停止していなければ入れた人（管理者、所属、承諾待ちの招待）にだけ停止を伝え、入れない人は組織が無いときと同じ 404。
    // 権限の検査より前なので、権限の種類によらず同じ結果になる
    test('停止した組織では、入れたはずの人に 403 の organization_suspended、入れない人に 404', async () => {
      const body = await input(suspended);
      for (const person of [
        suspended.admin,
        suspended.leader,
        suspended.member,
        suspended.bystander,
        suspended.invitee,
      ]) {
        const res = await post(app, definition, { slug: suspended.slug, ...(await as(person)), body });
        expect(res.status).toBe(403);
        expect(await errorCodeOf(res)).toBe('organization_suspended');
      }
      // 入れない人。別の組織の管理者と、この組織で無効にされた管理者（ほかの組織には入れる）。
      // どの組織にも入れない人も、404 を受ける（セッションは消えない）。ここでは、ほかの組織に入れる人で見る
      const disabledAdmin = await admitElsewhere(
        await createPerson({ organization: suspended.organization, admin: true, disabled: true }),
      );
      for (const person of [other.admin, disabledAdmin]) {
        const res = await post(app, definition, { slug: suspended.slug, ...(await as(person)), body });
        expect(res.status).toBe(404);
        expect(await errorCodeOf(res)).toBe('not_found');
      }
    });

    // 承諾待ちの招待だけの人には、招待の操作（invitee）以外を見せない。すべての権限の種類で当てる
    test('承諾待ちの招待だけの人は、invitee の操作だけに通る', async () => {
      const res = await post(app, definition, {
        slug: own.slug,
        ...(await as(own.invitee)),
        body: await input(own, own.invitee),
      });
      if (definition.permission === 'invitee') {
        await expectOk(res);
      } else {
        expect(res.status).toBe(404);
        expect(await errorCodeOf(res)).toBe('not_found');
      }
    });

    if (refusesToken(definition)) return;

    const permission = definition.permission;
    switch (permission) {
      case 'invitee':
      case 'organization':
        // 入力は呼ぶ人ごとに作る（届いた招待の承諾のように、呼んだ人に宛てた行を指す操作のため）
        test('組織に入れる人は、所属がなくても成功する', async () => {
          for (const person of [own.admin, own.leader, own.member, own.bystander]) {
            await expectOk(
              await post(app, definition, {
                slug: own.slug,
                ...(await as(person)),
                body: await input(own, person),
              }),
            );
          }
        });
        break;
      case 'admin':
        test('管理者でなければ 403', async () => {
          const body = await input(own);
          for (const person of [own.leader, own.member, own.bystander]) {
            const res = await post(app, definition, { slug: own.slug, ...(await as(person)), body });
            expect(res.status).toBe(403);
            expect(await errorCodeOf(res)).toBe('forbidden');
          }
        });
        break;
      // 成功する呼び出しごとに入力を作り直す（タスクを完了にする操作のように、同じ入力で続けて呼ぶと 409 になる操作のため）
      case 'leader':
        test('一般のメンバーと所属していない人は 403、リーダーと管理者は成功する', async () => {
          for (const person of [own.member, own.bystander]) {
            const res = await post(app, definition, {
              slug: own.slug,
              ...(await as(person)),
              body: await input(own),
            });
            expect(res.status).toBe(403);
            expect(await errorCodeOf(res)).toBe('forbidden');
          }
          for (const person of [own.leader, own.admin]) {
            await expectOk(
              await post(app, definition, { slug: own.slug, ...(await as(person)), body: await input(own) }),
            );
          }
        });
        break;
      case 'member':
        test('所属していない人は拒否し、メンバーと管理者は成功する', async () => {
          const res = await post(app, definition, {
            slug: own.slug,
            ...(await as(own.bystander)),
            body: await input(own),
          });
          const hidden = definition.workspace === true && definition.hideForbiddenWorkspace === true;
          expect(res.status).toBe(hidden ? 404 : 403);
          expect(await errorCodeOf(res)).toBe(hidden ? 'not_found' : 'forbidden');
          // 入力は呼ぶ人ごとに作る（自分のコメントを直すように、呼んだ人の行を指す操作のため）
          for (const person of [own.member, own.leader, own.admin]) {
            await expectOk(
              await post(app, definition, {
                slug: own.slug,
                ...(await as(person)),
                body: await input(own, person),
              }),
            );
          }
        });
        break;
      default:
        // 組織の中の権限の種類を足したら、型の検査がここで落ちる。許可と拒否の検査を上に足す
        throw new Error(`検査を書いていない権限: ${String(permission satisfies never)}`);
    }

    // 閉じたワークスペースは読み取り専用。開き直す操作（allowClosed）だけが書き込める
    if (isWorkspaceOperation(definition)) {
      test('閉じたワークスペースへの書き込みは 409 の workspace_closed、読み取りと開き直す操作は成功する', async () => {
        const res = await post(app, definition, {
          slug: closed.slug,
          ...(await as(closed.admin)),
          body: await input(closed),
        });
        if (definition.mode === 'write' && definition.allowClosed !== true) {
          expect(res.status).toBe(409);
          expect(await errorCodeOf(res)).toBe('workspace_closed');
        } else {
          await expectOk(res);
        }
      });
    }
  });
}
