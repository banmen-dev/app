// e2e が手元の D1 に直に SQL を流す。テストが変えた seed の行のうち、API に戻す操作の無いもの（ログアウトで消したセッション、
// 承諾や取り消しで閉じた招待）を seed の状態へ戻すときと、ログイン直後・再認証の場面を用意するときに使う。
// 繰り返し（--repeat-each）と並べて走るほかのテストに、変更した状態を残さない。
// 画面と API の振る舞いは本物の操作で確かめ、ここでは確かめない。
// localhost の wrangler dev（e2e の Worker）にしか送らない（本番の D1 には届かない。scripts/db-seed.ts の --local と同じ）。
// wrangler d1 execute --local は別プロセスで同じ SQLite のファイルを開き、Worker と取り合って双方に SQLITE_BUSY が出るので使わない（#501）。
// wrangler dev の手元のエクスプローラーなら、同じ workerd の中で Worker と同じ D1 のオブジェクトが文を順に流す
import { devPorts } from '../scripts/dev-ports.ts';
import { sessionInserts, tokenHash } from '../scripts/seed.ts';
import { SEED_PASSWORD_LOGINS } from '../seed/passwords.ts';
import { SEED_SESSIONS } from '../seed/sessions.ts';

const EXPLORER_D1_URL = `http://localhost:${devPorts(process.env).api}/cdn-cgi/local/explorer/api/d1/database`;
const D1_BINDING = 'DB';
// 固まったときにテストの上限まで待たないよう、20 秒で打ち切る（1回は手元で数十ミリ秒）
const REQUEST_TIMEOUT_MS = 20_000;
const EXPLORER_HINT =
  '404 ならエクスプローラーが無効か口が変わった。X_LOCAL_EXPLORER と miniflare の版を見る（docs/development.md の「e2e の書き方」）';

type ExplorerBody = { success?: boolean; errors?: { message?: string }[]; result?: unknown };

// 応答の全文は貼らない。HTTP ステータスと success の両方を見て、エラーは message だけを出す
async function callExplorer(url: string, init: RequestInit, what: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    throw new Error(`${what}: エクスプローラーにつながらなかった（${url}）。e2e のサーバーが立っているかを見る`, {
      cause: err,
    });
  }
  const body = (await response.json().catch(() => undefined)) as ExplorerBody | undefined;
  // SQL のエラーは HTTP 500 と success: false で返る（miniflare 5.20261019.2-beta）ので、どちらでも message を添える
  const messages = (body?.errors ?? []).map((e) => e.message ?? '(message なし)').join(' / ');
  const detail = messages === '' ? '' : `: ${messages}`;
  if (!response.ok) {
    throw new Error(`${what}: HTTP ${response.status}${detail}。${response.status === 404 ? EXPLORER_HINT : ''}`);
  }
  if (body?.success !== true) {
    throw new Error(`${what}: success が true でない${detail}`);
  }
  return body.result;
}

// binding DB の database_id。無い ID を渡すとエクスプローラーは空の D1 を新しく作って成功を返すので、決め打ちせず一覧から引く。
// 引けなかったときは Promise を捨て、次の呼び出しで引き直す
let databaseId: Promise<string> | undefined;

function findDatabaseId(): Promise<string> {
  databaseId ??= (async () => {
    const result = await callExplorer(EXPLORER_D1_URL, {}, '手元の D1 の一覧を引けなかった');
    const found = (Array.isArray(result) ? (result as { name?: string; uuid?: string }[]) : []).find(
      (database) => database.name === D1_BINDING,
    );
    if (found?.uuid === undefined) {
      throw new Error(`手元の D1 の一覧に binding ${D1_BINDING} が無い`);
    }
    return found.uuid;
  })().catch((err: unknown) => {
    databaseId = undefined;
    throw err;
  });
  return databaseId;
}

// 文を1つの batch（1つのトランザクション）で流す。値は seed の値とテストが生成した値だけを埋める（外から来た文字は埋めない）。
export async function executeLocalD1(statements: string[]): Promise<void> {
  const id = await findDatabaseId();
  await callExplorer(
    `${EXPLORER_D1_URL}/${id}/raw`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ batch: statements.map((sql) => ({ sql })) }),
    },
    `手元の D1 に SQL を流せなかった（${statements.join(' ').slice(0, 80)}…）`,
  );
}

// seed/data.sql の行の ID
const HIBARI_ORGANIZATION_ID = '019a0000-0000-7000-8000-000000000202';
const HIBARI_TOOLS_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000402';
const HIBARI_DESIGN_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000404';
// 社内ツールへの kaede--seed の招待（e2e/members.test.ts が取り消す）
const KAEDE_INVITATION_ID = '019a0000-0000-7000-8000-000000000a02';
// デザイン相談室へのヒナタの招待（e2e/invitations.test.ts が承諾する）
const HINATA_INVITATION_ID = '019a0000-0000-7000-8000-000000000a03';

// 取り消した seed の kaede--seed への招待を、承諾待ちに戻す。取り消しが書いた変更の履歴は残す（追記だけの記録で、数えるテストは無い）
export async function restoreKaedeInvitation(): Promise<void> {
  await executeLocalD1([
    `UPDATE invitations SET status = 'pending', responded_at = NULL ` +
      `WHERE id = '${KAEDE_INVITATION_ID}' AND workspace_id = '${HIBARI_TOOLS_WORKSPACE_ID}';`,
  ]);
}

// e2e/members.test.ts が社内ツールに Google で招待するメールアドレス（架空）
export const E2E_GOOGLE_INVITE_EMAIL = 'nagisa.e2e@example.com';

// 社内ツールへの、E2E_GOOGLE_INVITE_EMAIL への Google の招待（承諾待ちも取り消し済みも）と、その変更の履歴を消す。
// 招待は人数と承諾待ちの一覧に出るので、繰り返しとほかのテストのために seed の状態（この招待が無い）へ戻す。
// 外部キーの向きに合わせ、変更の履歴を先に消す
export async function removeE2eGoogleInvitations(): Promise<void> {
  const invitations =
    `SELECT id FROM invitations WHERE workspace_id = '${HIBARI_TOOLS_WORKSPACE_ID}' ` +
    `AND login_provider = 'google' AND login_email = '${E2E_GOOGLE_INVITE_EMAIL}'`;
  await executeLocalD1([
    `DELETE FROM change_logs WHERE organization_id = '${HIBARI_ORGANIZATION_ID}' ` +
      `AND entity_type = 'invitation' AND entity_id IN (${invitations});`,
    `DELETE FROM invitations WHERE id IN (${invitations});`,
  ]);
}

// ヒナタ（seed/sessions.ts の invitee）の承諾を無かったことにし、seed の状態（ひばり工房に users の行を持たず、
// デザイン相談室への承諾待ちの招待だけがある）へ戻す。承諾が書いた行（users、memberships、change_logs の2行）を消し、招待を承諾待ちに戻す。
// どの文もひばり工房で絞る。外部キーの向きに合わせ、変更の履歴と所属を先に消す
export async function restoreHinataInvitation(): Promise<void> {
  const hinata =
    `SELECT id FROM users WHERE organization_id = '${HIBARI_ORGANIZATION_ID}' ` +
    `AND account_id = '${SEED_SESSIONS.invitee.accountId}'`;
  await executeLocalD1([
    `DELETE FROM change_logs WHERE organization_id = '${HIBARI_ORGANIZATION_ID}' AND actor_user_id IN (${hinata});`,
    `DELETE FROM memberships WHERE workspace_id = '${HIBARI_DESIGN_WORKSPACE_ID}' AND user_id IN (${hinata});`,
    `DELETE FROM users WHERE organization_id = '${HIBARI_ORGANIZATION_ID}' AND account_id = '${SEED_SESSIONS.invitee.accountId}';`,
    `UPDATE invitations SET status = 'pending', responded_at = NULL ` +
      `WHERE id = '${HINATA_INVITATION_ID}' AND workspace_id = '${HIBARI_DESIGN_WORKSPACE_ID}';`,
  ]);
}

// あおば開発の一般のユーザー（ハルカ、seed/sessions.ts の member）の users.theme を seed の状態（選んでいない = NULL）へ戻す。
// マイプロフィールのテーマの節（e2e/me-settings.test.ts）が本物の API で書いた値を、繰り返しとほかのテストのために残さない。
// me-theme-update は NULL を取らないので、選んでいない状態へは D1 に直に戻す
export async function resetAobaMemberTheme(): Promise<void> {
  await executeLocalD1([
    `UPDATE users SET theme = NULL WHERE organization_id = '${AOBA_ORGANIZATION_ID}' ` +
      `AND account_id = '${SEED_SESSIONS.member.accountId}';`,
  ]);
}

// パスワードでのログインのレート制限の行（`password:<IP>`、`password48:<…>`、`password-email:<ハッシュ>`）を消す。
// パスワードのログインの e2e（e2e/password-login.test.ts）が、繰り返し（--repeat-each）で同じメールアドレスと IP の枠
// （10分に10回、30回）を使い切らないよう、場面ごとに消す。ほかの e2e はパスワードのログインを使わない
export async function resetPasswordLoginRateLimits(): Promise<void> {
  await executeLocalD1([`DELETE FROM rate_limits WHERE key LIKE 'password%';`]);
}

// API トークンの画面テストが共有の admin で発行・取消を繰り返しても、10分30回の枠を使い切らないよう場面ごとに戻す。
// 上限そのものは Workers の API テストで確かめ、ここでは本物の発行・取消の操作を使う。
export async function resetApiTokenRateLimits(): Promise<void> {
  const keys = ['token-create', 'token-revoke']
    .map((name) => `'operation:${name}:${SEED_SESSIONS.admin.accountId}'`)
    .join(', ');
  await executeLocalD1([`DELETE FROM rate_limits WHERE key IN (${keys});`]);
}

// Wikiの画面テストが共有seedで繰り返す作成・編集・検索の枠を場面ごとに戻す。
// 作成は10分30回なので、wikiとwiki-moveを合わせて繰り返すと枠を使い切る。
// 上限そのものはAPIの検査で確かめ、画面では毎回本物の操作を呼ぶ。
export async function resetWikiRateLimits(): Promise<void> {
  const names = [
    'org-wiki-create',
    'org-wiki-update',
    'org-wiki-search',
    'workspace-wiki-create',
    'workspace-wiki-update',
    'workspace-wiki-search',
    'org-wiki-upload',
    'workspace-wiki-upload',
  ];
  const keys = names.map((name) => `'operation:${name}:${SEED_SESSIONS.admin.accountId}'`).join(', ');
  const requests = ['org-wiki-upload', 'workspace-wiki-upload']
    .map((name) => `'request:${name}:${SEED_SESSIONS.admin.accountId}'`)
    .join(', ');
  await executeLocalD1([`DELETE FROM rate_limits WHERE key IN (${keys}, ${requests});`]);
}

// seed のセッションの行を、無ければ入れ直す（あればそのまま）。ログアウトの e2e が消す専用の行を、消す前に戻すのに使う
export async function restoreSeedSession(who: keyof typeof SEED_SESSIONS): Promise<void> {
  // 列と期限は seed（scripts/seed.ts の sessionInserts）と同じ文を使い、あれば残すよう INSERT OR IGNORE にだけ替える
  const insert = sessionInserts([SEED_SESSIONS[who]], new Date());
  if (!insert.startsWith('INSERT INTO sessions ')) throw new Error('sessionInserts の文の形が変わった');
  await executeLocalD1([insert.replace(/^INSERT INTO /, 'INSERT OR IGNORE INTO ')]);
}

// 設定の全失効の e2e（e2e/credentials-revoke-all.test.ts）が、同じアカウントの「ほかの端末」として使う2本目のセッション。
// 全失効は、実行したセッションと同時刻以前の、そのアカウントのほかのセッションを消す。共有の seed のセッション（admin など）が
// あるアカウントで実行すると、並べて走るほかのテストのセッションが消えるので、ほかのテストがほとんど使わないアカウント（コハル）で行い、
// 実行するのは seed のセッション、消えるのはこの行だけにする。トークンの形は seed のセッションと同じ（base64url の43文字）
export const OTHER_DEVICE_SESSION: { token: string; accountId: string; description: string } = {
  token: 'dev-e2e-other-device-0000000000000000000000',
  accountId: SEED_SESSIONS.lookThemed.accountId,
  description: 'lookThemed と同じアカウントの「ほかの端末」（e2e の全失効が消す）',
};

// 「ほかの端末」のセッションの行を、無ければ入れる。全失効が消した後の繰り返し（--repeat-each）の前に戻すのに使う（restoreSeedSession と同じ文）
export async function insertOtherDeviceSession(): Promise<void> {
  // 直後の signIn と同じミリ秒にならないよう、盗難側を明確に古いログインにする。
  const insert = sessionInserts([OTHER_DEVICE_SESSION], new Date(Date.now() - 1000));
  if (!insert.startsWith('INSERT INTO sessions ')) throw new Error('sessionInserts の文の形が変わった');
  await executeLocalD1([insert.replace(/^INSERT INTO /, 'INSERT OR IGNORE INTO ')]);
}

// seed を流してから10分以上たっても、signIn はログイン直後の場面から始める。期限や利用日時は変えない。
export async function refreshSeedSessionCreatedAt(who: keyof typeof SEED_SESSIONS): Promise<void> {
  await executeLocalD1([
    `UPDATE sessions SET created_at = '${new Date().toISOString()}' WHERE token_hash = '${tokenHash(SEED_SESSIONS[who].token)}';`,
  ]);
}

// seed のパスワードの人（seed/passwords.ts）の同意の行だけを消す。seed のパスワードの人は
// 初めてのログインでアカウントができ、同意の行を持たない。同意まで通した後の繰り返し（--repeat-each）でも、
// ログインの直後に同意の画面へ移る状態から始めるため、パスワードのログインの e2e（e2e/password-login.test.ts）が場面ごとに使う
export async function resetPasswordAccountConsents(): Promise<void> {
  const subjects = Object.values(SEED_PASSWORD_LOGINS)
    .map(({ loginSubject }) => `'${loginSubject}'`)
    .join(', ');
  await executeLocalD1([
    `DELETE FROM account_consents WHERE account_id IN (
      SELECT account_id FROM account_logins WHERE login_provider = 'password' AND login_subject IN (${subjects})
    );`,
  ]);
}

// あおば開発の受託開発チーム（seed/data.sql）
const AOBA_ORGANIZATION_ID = '019a0000-0000-7000-8000-000000000201';
export const AOBA_CLIENT_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000401';

// マイプロフィールの e2e が本物の API で書いた稼働の基準を、次の繰り返しのために消す。
export async function resetAobaMemberCapacity(): Promise<void> {
  const member = `organization_id = '${AOBA_ORGANIZATION_ID}' AND account_id = '${SEED_SESSIONS.member.accountId}'`;
  await executeLocalD1([
    `DELETE FROM user_capacity_settings WHERE user_id IN (SELECT id FROM users WHERE ${member});`,
    `DELETE FROM user_monthly_overrides WHERE user_id IN (SELECT id FROM users WHERE ${member});`,
    `UPDATE users SET work_start_on = NULL, work_end_on = NULL WHERE ${member};`,
  ]);
}
// 受託開発チームにテストが作ったタスクの題の頭。seed のタスクの題はこれで始まらない
export const E2E_SEED_TASK_PREFIX = 'e2e の親なしタスク';

export const E2E_FAVORITE_TASK_PREFIX = 'e2e のお気に入り確認';

// API の応答が壊れていても、作成前に決めた UUID でテスト自身のタスクだけを片付ける。
export async function removeFavoriteTestTask(marker: string): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(marker))
    throw new Error('お気に入りテストの識別子は UUID で渡す');
  const task = `SELECT id FROM tasks WHERE workspace_id = '${AOBA_CLIENT_WORKSPACE_ID}' AND title = '${E2E_FAVORITE_TASK_PREFIX} ${marker}'`;
  await executeLocalD1([
    `DELETE FROM favorites WHERE task_id IN (${task});`,
    `DELETE FROM change_logs WHERE workspace_id = '${AOBA_CLIENT_WORKSPACE_ID}' AND entity_type = 'task' AND entity_id IN (${task});`,
    `DELETE FROM tasks WHERE id IN (${task});`,
  ]);
}

// 受託開発チームに、題が E2E_SEED_TASK_PREFIX で始まるタスク（テストが作った行）と、その変更の履歴を消し、seed の状態へ戻す。
// 親なしのタスクは木の末尾に並ぶので、残ると繰り返しとほかのテストの木に出る。作っただけのタスクが書くのは tasks と
// change_logs だけ（src/server/operations/task.ts の taskCreateOperation）。変更の履歴は消す対象を tasks から引くので、先に消す
export async function removeE2eSeedTasks(): Promise<void> {
  // 頭の一致は instr で見る。LIKE は ASCII の大文字小文字を区別せず、% と _ を特別に扱う
  const inWorkspace = `workspace_id = '${AOBA_CLIENT_WORKSPACE_ID}' AND instr(title, '${E2E_SEED_TASK_PREFIX}') = 1`;
  await executeLocalD1([
    `DELETE FROM change_logs WHERE organization_id = '${AOBA_ORGANIZATION_ID}' ` +
      `AND entity_type = 'task' AND entity_id IN (SELECT id FROM tasks WHERE ${inWorkspace});`,
    `DELETE FROM tasks WHERE ${inWorkspace};`,
  ]);
}

// seed のアカウントが作った組織と、導入時の初期ワークスペース・招待を消す。
// お試しとslugの重複を繰り返しへ持ち越さない。外部キーの子から消し、作成者で絞った組織だけを対象にする。
export async function removeCreatedOrganizations(who: keyof typeof SEED_SESSIONS): Promise<void> {
  const created = `SELECT id FROM organizations WHERE created_by_account_id = '${SEED_SESSIONS[who].accountId}'`;
  const workspaces = `SELECT id FROM workspaces WHERE organization_id IN (${created})`;
  // 繰り返しでも、このテスト用アカウントの作成枠だけを元に戻す。製品の上限はAPIテストで検査する。
  const creationKeys = ['create-my-organization', 'create-personal-organization']
    .map((name) => `'operation:${name}:${SEED_SESSIONS[who].accountId}'`)
    .join(', ');
  await executeLocalD1([
    `DELETE FROM rate_limits WHERE key IN (${creationKeys});`,
    `DELETE FROM change_logs WHERE organization_id IN (${created});`,
    ...['invitations', 'memberships', 'workspace_point_rates', 'board_columns', 'detail_fields'].map(
      (table) => `DELETE FROM ${table} WHERE workspace_id IN (${workspaces});`,
    ),
    `DELETE FROM workspaces WHERE organization_id IN (${created});`,
    `DELETE FROM users WHERE organization_id IN (${created});`,
    `DELETE FROM organizations WHERE created_by_account_id = '${SEED_SESSIONS[who].accountId}';`,
  ]);
}

// seed のセッションのアカウントの同意の行を消し、未同意の状態へ戻す。同意の e2e（e2e/consent.test.ts）が、
// 繰り返し（--repeat-each）で毎回「未同意」から始めるため、テストの前と後に使う。同意の行は追記だけで API に消す操作が無い
export async function resetAccountConsents(who: keyof typeof SEED_SESSIONS): Promise<void> {
  await executeLocalD1([`DELETE FROM account_consents WHERE account_id = '${SEED_SESSIONS[who].accountId}';`]);
}

const CONSENT_VERSION = /^\d{4}-\d{2}-\d{2}$/;
const CONSENT_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// seed のセッションのアカウントに、旧い版の同意の行を1つ入れる（今の版に同意していないが、前の版には同意した人にする）。
// 前の版に同意した人への「改めました」の案内の e2e（e2e/consent.test.ts）が使う。呼ぶ前後に resetAccountConsents で行を消す。
// SQL に埋める値は呼ぶ側の固定の値だけだが、形を確かめて、外から来た文字を埋めない約束を守る
export async function seedOldAccountConsent(
  who: keyof typeof SEED_SESSIONS,
  consent: { termsVersion: string; privacyVersion: string; consentedAt: string },
): Promise<void> {
  const { termsVersion, privacyVersion, consentedAt } = consent;
  if (!CONSENT_VERSION.test(termsVersion) || !CONSENT_VERSION.test(privacyVersion) || !CONSENT_AT.test(consentedAt)) {
    throw new Error('旧い同意の行の版は YYYY-MM-DD、日時は ISO 8601（ミリ秒つきの UTC）で渡す');
  }
  await executeLocalD1([
    `INSERT OR IGNORE INTO account_consents (account_id, terms_version, privacy_version, consented_at) ` +
      `VALUES ('${SEED_SESSIONS[who].accountId}', '${termsVersion}', '${privacyVersion}', '${consentedAt}');`,
  ]);
}

// 作ったワークスペース（テストが UI で作ったもの）に、取り込み元の接続1件と、そこから届いた受信箱のタスクを入れる。
// seed の受信箱のタスクはバックログへ入れると戻らないので、入れる操作の確かめは、テストごとに作ったワークスペースで行う。
// ID は呼ぶたびに作り直す（繰り返しで重ならない）。値はテストが作った ID と固定の文字列だけを埋める
export async function seedInboxTasks(workspaceId: string, ownerUserId: string, titles: string[]): Promise<void> {
  const at = '2026-10-20T00:00:00.000Z';
  const connectionId = crypto.randomUUID();
  const statements = [
    `INSERT INTO connections (id, workspace_id, owner_user_id, provider, name, status, last_success_at, created_at, updated_at) ` +
      `VALUES ('${connectionId}', '${workspaceId}', '${ownerUserId}', 'github', 'e2e の GitHub', 'active', '${at}', '${at}', '${at}');`,
  ];
  titles.forEach((title, index) => {
    const taskId = crypto.randomUUID();
    const key = `aoba/e2e#${index + 1}`;
    const arrived = `2026-10-20T00:0${index}:00.000Z`;
    statements.push(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_at, updated_at) ` +
        `VALUES ('${taskId}', '${workspaceId}', 1, 'inbox', '${title}', 'a${index}', '${arrived}', '${arrived}');`,
      `INSERT INTO task_sources (task_id, workspace_id, connection_id, provider, source_kind, source_id, source_key, source_url, ` +
        `source_container_id, source_container_name, source_status, source_updated_at, last_seen_at, created_at, updated_at) ` +
        `VALUES ('${taskId}', '${workspaceId}', '${connectionId}', 'github', 'issue', '${taskId}', '${key}', ` +
        `'https://github.com/aoba/e2e/issues/${index + 1}', '3001', 'aoba/e2e', 'open', '${arrived}', '${arrived}', '${arrived}', '${arrived}');`,
    );
  });
  await executeLocalD1(statements);
}

// 引き出しからのアーカイブ用に、取り込んだタスクをバックログへ置く。指定に応じて親やスプリントを作り、タスクの ID を返す
export async function seedImportedBacklogTask(
  workspaceId: string,
  ownerUserId: string,
  title: string,
  {
    parentTitle,
    sprintName,
    completed = false,
  }: { parentTitle?: string; sprintName?: string; completed?: boolean } = {},
): Promise<string> {
  const at = '2026-10-20T00:00:00.000Z';
  const connectionId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const storyId = crypto.randomUUID();
  const sprintId = sprintName === undefined ? null : crypto.randomUUID();
  const statements = [
    `INSERT INTO connections (id, workspace_id, owner_user_id, provider, name, status, last_success_at, created_at, updated_at) ` +
      `VALUES ('${connectionId}', '${workspaceId}', '${ownerUserId}', 'github', 'e2e の GitHub', 'active', '${at}', '${at}', '${at}');`,
  ];
  if (parentTitle !== undefined) {
    statements.push(
      `INSERT INTO stories (id, workspace_id, title, created_by, position, created_at, updated_at) ` +
        `VALUES ('${storyId}', '${workspaceId}', '${parentTitle}', '${ownerUserId}', 'a0', '${at}', '${at}');`,
    );
  }
  if (sprintId !== null) {
    statements.push(
      `INSERT INTO sprints (id, workspace_id, name, start_on, end_on, status, created_at, updated_at) ` +
        `VALUES ('${sprintId}', '${workspaceId}', '${sprintName}', '2099-03-01', '2099-03-14', 'planned', '${at}', '${at}');`,
    );
  }
  statements.push(
    `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, story_id, completed_at, completed_by, position, created_by, created_at, updated_at) ` +
      `VALUES ('${taskId}', '${workspaceId}', 1, 'backlog', '${title}', ${parentTitle === undefined ? 'NULL' : `'${storyId}'`}, ${completed ? `'${at}', '${ownerUserId}'` : 'NULL, NULL'}, 'a1', '${ownerUserId}', '${at}', '${at}');`,
    `INSERT INTO task_sources (task_id, workspace_id, connection_id, provider, source_kind, source_id, source_key, source_url, ` +
      `source_container_id, source_container_name, source_status, source_updated_at, last_seen_at, created_at, updated_at) ` +
      `VALUES ('${taskId}', '${workspaceId}', '${connectionId}', 'github', 'issue', '${taskId}', 'aoba/e2e#9', ` +
      `'https://github.com/aoba/e2e/issues/9', '3001', 'aoba/e2e', 'open', '${at}', '${at}', '${at}', '${at}');`,
  );
  if (sprintId !== null) {
    statements.push(
      `UPDATE tasks SET sprint_id = '${sprintId}', column_position = 'a0', column_id = (` +
        `SELECT id FROM board_columns WHERE workspace_id = '${workspaceId}' AND deleted_at IS NULL AND is_done = 0 ` +
        `ORDER BY position LIMIT 1) WHERE workspace_id = '${workspaceId}' AND id = '${taskId}';`,
      `INSERT INTO sprint_entries (id, workspace_id, sprint_id, task_id, added_at, added_by) ` +
        `VALUES ('${crypto.randomUUID()}', '${workspaceId}', '${sprintId}', '${taskId}', '${at}', '${ownerUserId}');`,
    );
  }
  await executeLocalD1(statements);
  return taskId;
}

// #914: 取り込み元で見つからない印（missing_since_at）と最後に確認できた日時（last_seen_at）が付いた状態を、受信箱の1件に用意する。
// 照合そのもの（GitHub への問い合わせ）は Workers のテストで確かめ、E2E は保存後の表示を確かめる
export async function seedInboxMissingSource(workspaceId: string): Promise<void> {
  await executeLocalD1([
    `UPDATE task_sources SET missing_since_at = '2026-11-02T00:00:00.000Z', last_seen_at = '2026-11-01T03:30:00.000Z' ` +
      `WHERE workspace_id = '${workspaceId}' AND source_key = 'aoba/e2e#1';`,
  ]);
}

// くもラボの保守（seed/data.sql）と、そこだけに所属する一般のシオン（seed/sessions.ts の avatarLeaver）の所属の行
export const KUMO_WORKSPACE_ID = '019a0000-0000-7000-8000-000000000403';
export const KUMO_AVATAR_LEAVER_USER_ID = '019a0000-0000-7000-8000-000000000317';
const KUMO_AVATAR_LEAVER_MEMBERSHIP_ID = '019a0000-0000-7000-8000-000000000709';

// e2e/profile-avatar.test.ts が保守を抜けさせたシオンの所属を、seed の状態（今の所属）へ戻す。離脱を戻す操作は無いので、手元の D1 に直に書く。
// 離脱が書いた変更の履歴は残す（追記だけの記録で、くもラボの履歴を数えるテストは無い）。消えたプロフィール画像は戻さない（seed は画像を持たない）
export async function restoreKumoAvatarLeaverMembership(): Promise<void> {
  await executeLocalD1([
    `UPDATE memberships SET left_on = NULL, left_at = NULL ` +
      `WHERE id = '${KUMO_AVATAR_LEAVER_MEMBERSHIP_ID}' AND workspace_id = '${KUMO_WORKSPACE_ID}' ` +
      `AND user_id = '${KUMO_AVATAR_LEAVER_USER_ID}';`,
  ]);
}

// #1314 の同期後の保存状態を、独立したワークスペースに用意する。
// 実際の GitHub 通信と再依頼の遷移は Workers テストで確かめ、E2E は保存後の表示・移動を確かめる。
export async function seedInboxReviewStates(workspaceId: string, ownerUserId: string): Promise<void> {
  await seedInboxTasks(workspaceId, ownerUserId, ['提出済みのレビュー', '再依頼されたレビュー']);
  await executeLocalD1([
    `UPDATE task_sources SET source_kind = 'review_request', reviewer_source_id = '42', review_cycle = 'seed-cycle-2', ` +
      `is_source_done = CASE WHEN source_key = 'aoba/e2e#1' THEN 1 ELSE 0 END, ` +
      `last_received_at = CASE WHEN source_key = 'aoba/e2e#2' THEN '2026-11-17T00:00:00.000Z' ELSE NULL END ` +
      `WHERE workspace_id = '${workspaceId}';`,
    `INSERT INTO review_request_cycles (task_id, review_cycle, created_at) ` +
      `SELECT task_id, review_cycle, created_at FROM task_sources WHERE workspace_id = '${workspaceId}';`,
  ]);
}
