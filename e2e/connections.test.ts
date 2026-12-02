// 接続の画面（#922）。seed の受託開発チームの接続（ミナトの GitHub。読むだけ）が一覧に出ること、
// 形の違う PAT が理由つきで断られること、登録から範囲の選択と保存までの流れ、本人による接続の編集を確かめる。
// 取り込み元に届く操作は応答を差し替える（seed の行を変えず、GitHub にも問い合わせない）
import { expect, test } from './fixtures.ts';
import { createWorkspace, signIn, waitForResponses, watchViolations } from './helpers.ts';
import { seedInboxTasks } from './local-d1.ts';
import { failOperation, mockOperation, routeOperation } from './operations.ts';
import {
  connectionCreate,
  connectionDelete,
  connectionList,
  connectionScopeCandidates,
  connectionScopesSave,
  connectionStop,
  connectionSync,
  connectionUpdate,
  type Connection,
} from '../src/shared/operations/connection/index.ts';

const WORKSPACE_ID = '019a0000-0000-7000-8000-000000000401';
const WORKSPACE = `/aoba/w/${WORKSPACE_ID}`;
const HIBARI_TOOLS = '/hibari/w/019a0000-0000-7000-8000-000000000402';
const MINATO = '019a0000-0000-7000-8000-000000000301';
const ADMIN_USER_ID = MINATO;
const NEW_ID = '019a0000-0000-7000-8000-000000000f99';

test.use({ timezoneId: 'Asia/Tokyo' });
test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

function created(overrides: Partial<Connection> = {}): Connection {
  return {
    id: NEW_ID,
    workspace_id: WORKSPACE_ID,
    provider: 'github',
    name: 'テスト用の GitHub',
    status: 'active',
    stopped_reason: null,
    scope_mode: 'include',
    scopes: [],
    ignore_source_due: false,
    status_mappings: [],
    source_statuses: [],
    credential_last4: 'abcd',
    owner_user_id: MINATO,
    owner_name: 'ミナト',
    last_success_at: null,
    last_error_message: null,
    last_error_at: null,
    consecutive_failures: 0,
    created_at: '2026-11-07T00:00:00.000Z',
    ...overrides,
  };
}

test('ワークスペースの画面のタブの「接続」から開くと、ワークスペースの接続が状態と登録した人つきで並ぶ', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await page.goto(WORKSPACE);
  const tabs = page.getByRole('navigation', { name: 'ワークスペースの画面' });
  await tabs.getByRole('link', { name: '接続', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${WORKSPACE}/connections$`));
  await expect(page.getByRole('heading', { level: 1, name: '接続' })).toBeVisible();
  await expect(page).toHaveTitle('接続 - 受託開発チーム - Banmen');
  await expect(tabs.locator('[aria-current="page"]')).toHaveText('接続');

  const list = page.getByRole('list', { name: '接続の一覧' });
  const row = list.getByRole('listitem').filter({ hasText: 'ミナトの GitHub' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(row.locator('.state-badge')).toHaveText('有効');
  await expect(row.getByText('登録した人')).toBeVisible();
  await expect(row).toContainText('ミナト');
  await expect(row).toContainText('2026-10-20 10:30');
  await expect(row).toContainText('まだ選んでいません');
  // 公開範囲と組織の承認制の案内
  await expect(page.getByText('private なリポジトリのものも含めて')).toBeVisible();
  await expect(page.getByText('承認制にしていると')).toBeVisible();
  expect(await collect()).toEqual([]);
});

test('接続が無いワークスペースでは、登録へ誘う空の表示が出る', async ({ page }) => {
  await page.goto(`${HIBARI_TOOLS}/connections`);
  await expect(page.getByRole('heading', { level: 1, name: '接続' })).toBeVisible();
  await expect(page.getByText('接続がまだありません')).toBeVisible();
  await expect(
    page.getByText('自分が担当の Issue と、自分が作者か担当の PR が受信箱に届きます。', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('list', { name: '接続の一覧' })).toHaveCount(0);
});

test('形の違うトークンは理由が出て、登録されない', async ({ page }) => {
  // 形の検査の判定はサーバー側のテスト（test/connection.test.ts）が持つ。ここは400の理由が欄の下に出て、欄が空になること。
  // 本物の登録の操作は回数の上限（10分に10回）があるので、繰り返しの実行で消費しないよう差し替える
  const calls: string[] = [];
  await routeOperation(page, connectionCreate, { slug: 'aoba' }, async (call) => {
    calls.push(call.input.credential);
    await call.fail(400, 'invalid_input', {
      details: [{ path: 'credential', code: 'credential_shape', message: 'x' }],
    });
  });
  await page.goto(`${WORKSPACE}/connections`);
  await page.getByLabel('表示名').fill('形の違う接続');
  await page.getByLabel('fine-grained personal access token').fill('not-a-token');
  await page.getByRole('button', { name: '登録する' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'トークンの形が違います' })).toBeVisible();
  expect(calls).toEqual(['not-a-token']);
  // 認証情報の欄は送った直後に空になり、入れ直す欄にフォーカスが戻る
  const credential = page.getByLabel('fine-grained personal access token');
  await expect(credential).toHaveValue('');
  await expect(credential).toBeFocused();
  await expect(page.getByRole('list', { name: '接続の一覧' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '範囲を保存する' })).toHaveCount(0);
});

test('見えない文字だけの表示名は、送らずに理由が出る', async ({ page }) => {
  let called = 0;
  await routeOperation(page, connectionCreate, { slug: 'aoba' }, async (call) => {
    called += 1;
    await call.fail(500, 'internal');
  });
  await page.goto(`${WORKSPACE}/connections`);
  await page.getByLabel('表示名').fill('\u200b');
  await page.getByLabel('fine-grained personal access token').fill('github_pat_' + 'A'.repeat(30));
  await page.getByRole('button', { name: '登録する' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '表示名を入れてください' })).toBeVisible();
  expect(called).toBe(0);
});

test('GitHub に届かないときは、トークンを入れ直す案内が出る', async ({ page }) => {
  await failOperation(page, connectionCreate, { slug: 'aoba' }, 503, 'unavailable');
  await page.goto(`${WORKSPACE}/connections`);
  await page.getByLabel('表示名').fill('届かない接続');
  await page.getByLabel('fine-grained personal access token').fill('github_pat_' + 'A'.repeat(30));
  await page.getByRole('button', { name: '登録する' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'トークンを入れ直して' })).toBeVisible();
  await expect(page.getByLabel('fine-grained personal access token')).toHaveValue('');
});

test('取り込み元が受け付けないトークンは、理由が出て、範囲の選択へ進まない', async ({ page }) => {
  await failOperation(page, connectionCreate, { slug: 'aoba' }, 400, 'invalid_input', {
    details: [{ path: 'credential', code: 'credential_rejected', message: 'x' }],
  });
  await page.goto(`${WORKSPACE}/connections`);
  await page.getByLabel('表示名').fill('受け付けられない接続');
  await page.getByLabel('fine-grained personal access token').fill('github_pat_' + 'A'.repeat(30));
  await page.getByRole('button', { name: '登録する' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'GitHub がこのトークンを受け付けませんでした' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '範囲を保存する' })).toHaveCount(0);
});

test('登録すると同じ画面で範囲の候補が出て、選んで保存できる', async ({ page }) => {
  const connection = created();
  let listed = [created({ id: 'seed', name: 'ミナトの GitHub' })];
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) => call.fulfill({ connections: listed }));
  await routeOperation(page, connectionCreate, { slug: 'aoba' }, async (call) => {
    expect(call.input).toMatchObject({
      provider: 'github',
      name: 'テスト用の GitHub',
      credential: 'github_pat_' + 'A'.repeat(30),
    });
    listed = [...listed, connection];
    await call.fulfill({ connection });
  });
  await routeOperation(page, connectionScopeCandidates, { slug: 'aoba' }, async (call) => {
    expect(call.input.connection_id).toBe(NEW_ID);
    await call.fulfill({
      candidates: [
        { id: '2001', name: 'aoba/point-api' },
        { id: '2002', name: 'aoba/admin-web' },
      ],
    });
  });
  let saved: string[] = [];
  await routeOperation(page, connectionScopesSave, { slug: 'aoba' }, async (call) => {
    expect(call.input.connection_id).toBe(NEW_ID);
    saved = call.input.source_ids;
    const scopes = [{ id: '2002', name: 'aoba/admin-web' }];
    listed = listed.map((item) => (item.id === NEW_ID ? { ...item, scopes } : item));
    await call.fulfill({ connection: { ...connection, scopes } });
  });

  await page.goto(`${WORKSPACE}/connections`);
  await page.getByLabel('表示名').fill('テスト用の GitHub');
  await page.getByLabel('fine-grained personal access token').fill('github_pat_' + 'A'.repeat(30));
  await page.getByRole('button', { name: '登録する' }).click();

  const group = page.getByRole('group', { name: '取り込むリポジトリ' });
  await expect(group.getByLabel('aoba/point-api')).not.toBeChecked();
  await group.getByLabel('aoba/admin-web').check();
  await expect(page.getByText('1 件を選んでいます')).toBeVisible();
  await page.getByRole('button', { name: '範囲を保存する' }).click();

  await expect(page.getByRole('button', { name: '範囲を保存する' })).toHaveCount(0);
  expect(saved).toEqual(['2002']);
  const row = page
    .getByRole('list', { name: '接続の一覧' })
    .getByRole('listitem')
    .filter({ hasText: 'テスト用の GitHub' });
  await expect(row.locator('.tag')).toHaveText('aoba/admin-web');
  await expect(row.locator('dd.mono').last()).toHaveText('••••末尾abcd');
});

const SEED_CONNECTION_ID = '019a0000-0000-7000-8000-000000000f01';

test('登録した本人は、範囲がまだ無い接続の行から範囲を開ける。候補を読めなければ読み直せる', async ({ page }) => {
  let attempts = 0;
  await routeOperation(page, connectionScopeCandidates, { slug: 'aoba' }, async (call) => {
    attempts += 1;
    expect(call.input.connection_id).toBe(SEED_CONNECTION_ID);
    if (attempts === 1) await call.fail(503, 'unavailable');
    else await call.fulfill({ candidates: [{ id: '2001', name: 'aoba/point-api' }] });
  });
  await page.goto(`${WORKSPACE}/connections`);
  await page.getByRole('button', { name: '範囲を選ぶ' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'GitHub に届きませんでした' })).toBeVisible();
  await page.getByRole('button', { name: '候補を読み直す' }).click();
  await expect(page.getByRole('group', { name: '取り込むリポジトリ' }).getByLabel('aoba/point-api')).toBeVisible();
  expect(attempts).toBe(2);
  // あとで選ぶで閉じると、保存せずに段が閉じる
  await page.getByRole('button', { name: 'あとで選ぶ' }).click();
  await expect(page.getByRole('button', { name: '範囲を保存する' })).toHaveCount(0);
});

test('候補を読んでいる間に別の接続を開いても、遅れて届いた候補を別の接続の下に出さない', async ({ page }) => {
  const first = created({ id: 'conn-a', name: '一つ目' });
  const second = created({ id: 'conn-b', name: '二つ目' });
  await mockOperation(page, connectionList, { slug: 'aoba' }, { connections: [first, second] });
  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
  await routeOperation(page, connectionScopeCandidates, { slug: 'aoba' }, async (call) => {
    if (call.input.connection_id === 'conn-a') {
      await firstGate;
      await call.fulfill({ candidates: [{ id: '1', name: 'one/from-a' }] });
    } else await call.fulfill({ candidates: [{ id: '2', name: 'two/from-b' }] });
  });
  await page.goto(`${WORKSPACE}/connections`);
  await page.locator('[data-connection-id="conn-a"]').getByRole('button', { name: '範囲を選ぶ' }).click();
  await page.locator('[data-connection-id="conn-b"]').getByRole('button', { name: '範囲を選ぶ' }).click();
  const group = page.getByRole('group', { name: '取り込むリポジトリ' });
  await expect(group.getByLabel('two/from-b')).toBeVisible();
  // 一つ目の応答がブラウザに届き、画面の処理が済んでから確かめる（届く前に判定すると、捨てる処理が無くても通る）
  const firstResponse = page.waitForResponse(
    (response) =>
      response.url().includes('connection-scope-candidates') &&
      response.request().postDataJSON().connection_id === 'conn-a',
  );
  releaseFirst();
  await firstResponse;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByText('範囲を選ぶ接続: 二つ目')).toBeVisible();
  await expect(group.getByLabel('one/from-a')).toHaveCount(0);
  await expect(group.getByLabel('two/from-b')).toBeVisible();
});

test('止まっている接続は、停止の理由と登録した人に応じて次の手を案内する', async ({ page }) => {
  await mockOperation(
    page,
    connectionList,
    { slug: 'aoba' },
    {
      connections: [
        created({ id: 'stopped-auth', name: '認証が切れた接続', status: 'stopped', stopped_reason: 'auth_failed' }),
        created({ id: 'stopped-other', name: '別の理由の接続', status: 'stopped', stopped_reason: 'leader' }),
        created({
          id: 'stopped-left-theirs',
          name: 'ハルカの抜けた接続',
          status: 'stopped',
          stopped_reason: 'member_left',
          owner_user_id: 'other',
          owner_name: 'ハルカ',
        }),
        created({
          id: 'stopped-closed-theirs',
          name: 'ハルカの終了した接続',
          status: 'stopped',
          stopped_reason: 'workspace_closed',
          owner_user_id: 'other',
          owner_name: 'ハルカ',
        }),
        created({ id: 'stopped-left', name: '抜けて止まった接続', status: 'stopped', stopped_reason: 'member_left' }),
        created({
          id: 'stopped-disabled',
          name: '無効で止まった接続',
          status: 'stopped',
          stopped_reason: 'user_disabled',
        }),
        created({
          id: 'stopped-theirs',
          name: 'ハルカの接続',
          status: 'stopped',
          stopped_reason: 'auth_failed',
          owner_user_id: 'other',
          owner_name: 'ハルカ',
        }),
        created({ id: 'stopped-null', name: '理由の無い停止', status: 'stopped', stopped_reason: null }),
        created({
          id: 'stopped-with-error',
          name: '失敗して止まった接続',
          status: 'stopped',
          stopped_reason: 'auth_failed',
          last_error_message: '認証に失敗しました',
        }),
        created({
          id: 'error-counted',
          name: '続けて失敗している接続',
          status: 'error',
          last_error_message: '応答が遅れています',
          last_error_at: '2026-11-07T01:00:00.000Z',
          consecutive_failures: 3,
        }),
        created({
          id: 'error-theirs',
          name: '不調の接続',
          status: 'error',
          last_error_message: '応答が遅れています',
          owner_user_id: 'other',
          owner_name: 'ハルカ',
        }),
      ],
    },
  );
  await page.goto(`${WORKSPACE}/connections`);
  const auth = page.locator('[data-connection-id="stopped-auth"]');
  await expect(auth.locator('.state-badge')).toHaveText('停止');
  await expect(auth.locator('.callout.is-danger')).toHaveText(
    '認証に失敗したので止めました。編集から新しいトークンを保存すると、次の同期から再開します。',
  );
  const other = page.locator('[data-connection-id="stopped-other"]');
  // リーダーが止めた接続は、理由だけを出す（再開の操作は無いので、次の手は書かない）
  await expect(other.locator('.callout.is-danger')).toHaveText(
    'リーダーが止めました。再開はできません。使うときは新しく登録してください。',
  );
  // 抜けた人と無効にされた人の接続は、所属し直した本人が新しいトークンを保存すると再開する
  await expect(page.locator('[data-connection-id="stopped-left"] .callout.is-danger')).toHaveText(
    'ワークスペースを抜けたので止めました。編集から新しいトークンを保存すると、次の同期から再開します。',
  );
  await expect(page.locator('[data-connection-id="stopped-disabled"] .callout.is-danger')).toHaveText(
    'アカウントが無効になったので止めました。認証情報は消えています。編集から新しいトークンを保存すると、次の同期から再開します。',
  );
  // 抜けた人の接続は、持ち主に伝えても届かないので、伝える相手をリーダーだけにする。終了で止めた接続は持ち主も伝える相手に含める
  await expect(page.locator('[data-connection-id="stopped-left-theirs"] .callout.is-danger')).toHaveText(
    'ワークスペースを抜けたので止めました。リーダーに、止まっていることを伝えてください。',
  );
  await expect(page.locator('[data-connection-id="stopped-closed-theirs"] .callout.is-danger')).toHaveText(
    'ワークスペースを終了したので止めました。登録したハルカかリーダーに、止まっていることを伝えてください。',
  );
  await expect(page.locator('[data-connection-id="stopped-theirs"] .callout.is-danger')).toHaveText(
    '認証に失敗したので止めました。登録したハルカかリーダーに、止まっていることを伝えてください。',
  );
  await expect(page.locator('[data-connection-id="error-theirs"] .callout.is-warn')).toHaveText(
    '応答が遅れています 失敗が続くようなら、登録したハルカかリーダーに伝えてください。',
  );
  // 日時と回数つきの経路（本番のエラーの行はほぼこちら）にも次の手が付く
  await expect(page.locator('[data-connection-id="error-counted"] .callout.is-warn')).toHaveText(
    /^応答が遅れています（\d{4}-\d{2}-\d{2} \d{2}:\d{2}、3 回続けて失敗） 失敗が続くようなら、リーダーに伝えてください。$/,
  );
  await expect(page.locator('[data-connection-id="stopped-null"] .callout.is-danger')).toHaveText(
    '止まっています。リーダーに、止まっていることを伝えてください。',
  );
  // 止まった行では、エラーの警告に「失敗が続くようなら」を足さない
  await expect(page.locator('[data-connection-id="stopped-with-error"] .callout.is-warn')).toHaveText(
    '認証に失敗しました',
  );
  await expect(page.getByRole('button', { name: '再開', exact: true })).toHaveCount(0);
  const tokenField = page.getByRole('form', { name: '接続を編集' }).getByLabel('新しい GitHub の PAT');
  await other.getByRole('button', { name: '編集', exact: true }).click();
  await expect(other.getByRole('form', { name: '接続を編集' })).toBeVisible();
  await expect(tokenField).toHaveAccessibleDescription(/この接続は停止したままです/);
  const resumeHint = /新しいトークンを入れて保存すると、この接続は再開します/;
  await auth.getByRole('button', { name: '編集', exact: true }).click();
  await expect(auth.getByRole('form', { name: '接続を編集' })).toBeVisible();
  await expect(tokenField).toHaveAccessibleDescription(resumeHint);
  for (const id of ['stopped-left', 'stopped-disabled']) {
    const item = page.locator(`[data-connection-id="${id}"]`);
    await item.getByRole('button', { name: '編集', exact: true }).click();
    await expect(item.getByRole('form', { name: '接続を編集' })).toBeVisible();
    await expect(tokenField).toHaveAccessibleDescription(resumeHint);
    await expect(tokenField).not.toHaveAccessibleDescription(/停止したままです/);
  }
});

test('持ち主が去って止めた接続には範囲を選ぶボタンが出ず、選んでいる間に止まったら段を閉じて一覧を読み直す', async ({
  page,
}) => {
  const departed = created({
    id: 'departed',
    name: '抜けた後の接続',
    status: 'stopped',
    stopped_reason: 'member_left',
  });
  const fresh = created({ id: 'fresh', name: '選んでいる接続' });
  let stopped = false;
  let lists = 0;
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) => {
    lists += 1;
    return call.fulfill({
      connections: [departed, stopped ? { ...fresh, status: 'stopped', stopped_reason: 'member_left' } : fresh],
    });
  });
  await routeOperation(page, connectionScopeCandidates, { slug: 'aoba' }, async (call) => {
    expect(call.input.connection_id).toBe('fresh');
    stopped = true;
    await call.fail(409, 'conflict', { details: { reason: 'connection_stopped' } });
  });

  await page.goto(`${WORKSPACE}/connections`);
  const list = page.getByRole('list', { name: '接続の一覧' });
  const departedItem = list.getByRole('listitem').filter({ hasText: '抜けた後の接続' });
  await expect(departedItem).toContainText('ワークスペースを抜けたので止めました。');
  await expect(departedItem.getByRole('button', { name: '範囲を選ぶ' })).toHaveCount(0);

  const freshItem = list.getByRole('listitem').filter({ hasText: '選んでいる接続' });
  const before = lists;
  await freshItem.getByRole('button', { name: '範囲を選ぶ' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'この接続は止まっているため、範囲を選べません' }),
  ).toBeVisible();
  // 読み直しても選べないので、候補を読み直すボタンを出さずに段を閉じ、止まった行に変える
  await expect(page.getByRole('button', { name: '候補を読み直す' })).toHaveCount(0);
  // 押したボタンが消えるので、フォーカスは段のタイトルへ戻る
  await expect(page.locator('#connection-scope')).toBeFocused();
  await expect(page.getByRole('button', { name: 'あとで選ぶ' })).toHaveCount(0);
  await expect(freshItem.locator('.state-badge')).toHaveText('停止');
  await expect(freshItem.getByRole('button', { name: '範囲を選ぶ' })).toHaveCount(0);
  expect(lists).toBeGreaterThan(before);
});

test('他の人の接続には、範囲を選ぶボタンと編集ボタンが出ない', async ({ context, baseURL, page }) => {
  await signIn(context, baseURL, 'member');
  await page.goto(`${WORKSPACE}/connections`);
  await expect(page.getByRole('heading', { level: 1, name: '接続' })).toBeVisible();
  await expect(page.getByRole('list', { name: '接続の一覧' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '範囲を選ぶ' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '編集', exact: true })).toHaveCount(0);
  // 登録の欄は、メンバーなら誰にでも出る
  await expect(page.getByRole('button', { name: '登録する' })).toBeVisible();
});

test('本人が表示名と PAT を更新すると接続が再開し、PAT 欄は応答を待たずに空になる', async ({ page }) => {
  const name = '開発チームの GitHub';
  const token = 'github_pat_' + 'A'.repeat(30) + '5678';
  const scopes = [{ id: '2001', name: 'aoba/point-api' }];
  let connection = created({ scopes, status: 'stopped', stopped_reason: 'auth_failed' });
  const response = Promise.withResolvers<void>();
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) => call.fulfill({ connections: [connection] }));
  await routeOperation(page, connectionUpdate, { slug: 'aoba' }, async (call) => {
    expect(call.input).toMatchObject({ workspace_id: WORKSPACE_ID, connection_id: NEW_ID, name, credential: token });
    await response.promise;
    connection = created({ name, scopes, credential_last4: '5678' });
    await call.fulfill({ connection });
  });

  await page.goto(`${WORKSPACE}/connections`);
  const row = page.getByRole('list', { name: '接続の一覧' }).getByRole('listitem');
  await expect(row.locator('.state-badge')).toHaveText('停止');
  await row.getByRole('button', { name: '編集', exact: true }).click();
  const form = page.getByRole('form', { name: '接続を編集' });
  const nameField = form.getByLabel('表示名');
  const tokenField = form.getByLabel('新しい GitHub の PAT');
  await expect(nameField).toHaveValue(connection.name);
  await expect(tokenField).toHaveValue('');
  await nameField.fill(name);
  await tokenField.fill(token);
  try {
    await form.getByRole('button', { name: '保存する', exact: true }).click();
    await expect(tokenField).toHaveValue('');
    await expect(row.locator('.state-badge')).toHaveText('停止');
  } finally {
    response.resolve();
  }

  await expect(form).toHaveCount(0);
  await expect(row.getByText(name, { exact: true })).toBeVisible();
  await expect(row.locator('dd.mono').last()).toHaveText('••••末尾5678');
  await expect(row.locator('.state-badge')).toHaveText('有効');
  await expect(row.getByRole('button', { name: '今すぐ同期' })).toBeVisible();
});

test('編集で空白だけの PAT を断り、拒否と通信の失敗を区別して入力欄に戻る', async ({ page }) => {
  let attempts = 0;
  await routeOperation(page, connectionUpdate, { slug: 'aoba' }, async (call) => {
    attempts += 1;
    if (attempts === 1) {
      await call.fail(400, 'invalid_input', {
        details: [{ path: 'credential', code: 'credential_rejected', message: '拒否' }],
      });
    } else if (attempts === 2) {
      await call.fail(503, 'unavailable');
    } else {
      await call.abort();
    }
  });

  await page.goto(`${WORKSPACE}/connections`);
  const row = page.getByRole('list', { name: '接続の一覧' }).getByRole('listitem');
  await row.getByRole('button', { name: '編集', exact: true }).click();
  const form = page.getByRole('form', { name: '接続を編集' });
  const tokenField = form.getByLabel('新しい GitHub の PAT');
  const save = form.getByRole('button', { name: '保存する', exact: true });

  await tokenField.fill(' ');
  await save.click();
  await expect(form.getByRole('alert')).toHaveText('トークンを入れてください');
  expect(attempts).toBe(0);

  const token = 'github_pat_' + 'A'.repeat(30) + '1234';
  for (const message of ['GitHub がこのトークンを受け付けませんでした', 'GitHub に届きませんでした']) {
    await tokenField.fill(token);
    await save.click();
    await expect(form.getByRole('alert')).toContainText(message);
    await expect(tokenField).toHaveValue('');
    await expect(tokenField).toBeFocused();
  }
  const listReload = page.waitForResponse((response) => response.url().endsWith('/connection-list'));
  await tokenField.fill(token);
  await save.click();
  await listReload;
  await expect(form.getByRole('alert')).toContainText('通信できませんでした');
  await expect(tokenField).toHaveValue('');
  await expect(tokenField).toBeFocused();
  expect(attempts).toBe(3);
});

test('今すぐ同期は本人の接続にだけ出て、押すと届いた件数がトーストに出る。5分以内の再押しは断りが出る', async ({
  page,
}) => {
  const scopes = [{ id: '2001', name: 'aoba/point-api' }];
  const mine = created({ id: 'mine', name: 'ミナトの GitHub', scopes });
  const others = created({
    id: 'others',
    name: 'ハルカの GitHub',
    scopes,
    owner_user_id: 'other',
    owner_name: 'ハルカ',
  });
  const stopped = created({
    id: 'stopped',
    name: '止まった GitHub',
    scopes,
    status: 'stopped',
    stopped_reason: 'auth_failed',
  });
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) =>
    call.fulfill({ connections: [mine, others, stopped] }),
  );
  let calls = 0;
  await routeOperation(page, connectionSync, { slug: 'aoba' }, async (call) => {
    calls++;
    expect(call.input.connection_id).toBe('mine');
    if (calls === 1) await call.fulfill({ result: 'success', imported: 3, more: false, connection: mine });
    else await call.fail(429, 'rate_limited');
  });

  await page.goto(`${WORKSPACE}/connections`);
  const list = page.getByRole('list', { name: '接続の一覧' });
  await expect(list.getByRole('button', { name: '今すぐ同期' })).toHaveCount(1);
  await expect(list.getByRole('listitem').filter({ hasText: 'ハルカの GitHub' })).not.toContainText('今すぐ同期');
  await expect(list.getByRole('listitem').filter({ hasText: '止まった GitHub' })).not.toContainText('今すぐ同期');
  await expect(list.getByRole('listitem').filter({ hasText: '止まった GitHub' })).toContainText(
    '認証に失敗したので止めました。編集から新しいトークンを保存すると、次の同期から再開します。',
  );

  await list.getByRole('button', { name: '今すぐ同期' }).click();
  await expect(page.getByRole('status').filter({ hasText: '3 件届きました' })).toBeVisible();
  await list.getByRole('button', { name: '今すぐ同期' }).click();
  await expect(page.getByRole('status').filter({ hasText: '5分に1回までです' })).toBeVisible();
  expect(calls).toBe(2);
});

test('鍵の設定不備は登録と範囲の候補で運用者への確認を案内する', async ({ page }) => {
  await failOperation(page, connectionCreate, { slug: 'aoba' }, 503, 'credential_keys_unavailable');
  await failOperation(page, connectionScopeCandidates, { slug: 'aoba' }, 503, 'credential_keys_unavailable');
  await page.goto(`${WORKSPACE}/connections`);
  await page.getByLabel('表示名').fill('設定不備の接続');
  await page.getByLabel('fine-grained personal access token').fill('github_pat_' + 'A'.repeat(30));
  await page.getByRole('button', { name: '登録する' }).click();
  const message =
    'サービスの設定に不備があるため、接続を登録したり範囲を扱ったりできません。管理者か運用者に、サービスの設定を確かめるよう伝えてください。';
  await expect(page.getByRole('alert').filter({ hasText: message })).toHaveCount(1);
  await expect(page.getByLabel('fine-grained personal access token')).toHaveValue('');
  await page.getByRole('button', { name: '範囲を選ぶ' }).click();
  await expect(page.getByRole('alert').filter({ hasText: message })).toHaveCount(2);
});

test('管理者は他のメンバーの接続を止めて消せる。止めた理由が一覧に出て、確認でやめると何も変わらない', async ({
  page,
}) => {
  const scopes = [{ id: '2001', name: 'aoba/point-api' }];
  let rows: Connection[] = [
    created({ id: 'others', name: 'ハルカの GitHub', scopes, owner_user_id: 'other', owner_name: 'ハルカ' }),
  ];
  const calls: string[] = [];
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) => call.fulfill({ connections: rows }));
  await routeOperation(page, connectionStop, { slug: 'aoba' }, async (call) => {
    calls.push(`stop:${call.input.connection_id}`);
    rows = rows.map((row) => ({ ...row, status: 'stopped', stopped_reason: 'leader' }));
    await call.fulfill({ connection: rows[0]! });
  });
  await routeOperation(page, connectionDelete, { slug: 'aoba' }, async (call) => {
    calls.push(`delete:${call.input.connection_id}`);
    rows = [];
    await call.fulfill({ connection_id: call.input.connection_id });
  });

  await page.goto(`${WORKSPACE}/connections`);
  const item = page
    .getByRole('list', { name: '接続の一覧' })
    .getByRole('listitem')
    .filter({ hasText: 'ハルカの GitHub' });
  // 他の人の接続なので、範囲、同期、編集は出ない
  await expect(item.getByRole('button', { name: '今すぐ同期' })).toHaveCount(0);
  await expect(item.getByRole('button', { name: '編集', exact: true })).toHaveCount(0);

  await item.getByRole('button', { name: '止める' }).click();
  const dialog = page.getByRole('dialog', { name: '「ハルカの GitHub」を止めますか' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'やめる' }).click();
  await expect(dialog).toBeHidden();
  expect(calls).toEqual([]);

  await item.getByRole('button', { name: '止める' }).click();
  await dialog.getByRole('button', { name: '止める' }).click();
  await expect(page.getByRole('status').filter({ hasText: '「ハルカの GitHub」を止めました' })).toBeVisible();
  await expect(item).toContainText('リーダーが止めました。再開はできません。');
  // 止めた接続には「止める」が出ず、削除は残る
  await expect(item.getByRole('button', { name: '止める' })).toHaveCount(0);

  await item.getByRole('button', { name: '削除' }).click();
  await page
    .getByRole('dialog', { name: '「ハルカの GitHub」を削除しますか' })
    .getByRole('button', { name: '削除する' })
    .click();
  await expect(page.getByRole('status').filter({ hasText: '「ハルカの GitHub」を削除しました' })).toBeVisible();
  await expect(page.getByRole('list', { name: '接続の一覧' })).toHaveCount(0);
  expect(calls).toEqual(['stop:others', 'delete:others']);
});

test('再開できる理由で止まった接続は、止めるときに再開できなくなると伝え、止めると警告なしの再開しない停止になる', async ({
  page,
}) => {
  let rows: Connection[] = [
    created({
      id: 'resumable',
      name: 'ハルカの GitHub',
      scopes: [{ id: '2001', name: 'aoba/point-api' }],
      owner_user_id: 'other',
      owner_name: 'ハルカ',
      status: 'stopped',
      stopped_reason: 'auth_failed',
      last_error_message: '認証に失敗しました',
    }),
  ];
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) => call.fulfill({ connections: rows }));
  await routeOperation(page, connectionStop, { slug: 'aoba' }, async (call) => {
    rows = rows.map((row) => ({ ...row, status: 'stopped', stopped_reason: 'leader' }));
    await call.fulfill({ connection: rows[0]! });
  });

  await page.goto(`${WORKSPACE}/connections`);
  const item = page
    .getByRole('list', { name: '接続の一覧' })
    .getByRole('listitem')
    .filter({ hasText: 'ハルカの GitHub' });
  await item.getByRole('button', { name: '止める' }).click();
  const dialog = page.getByRole('dialog', { name: '「ハルカの GitHub」を止めますか' });
  await expect(dialog).toContainText('止めると再開できなくなり');
  await dialog.getByRole('button', { name: '止める' }).click();
  await expect(item).toContainText('リーダーが止めました。再開はできません。');
  await expect(item).not.toContainText('認証に失敗しました');
});

test('編集を開いたまま止めると、確認の文が入力の消えることを伝え、続けると編集の段が閉じる。ボタンは接続の名前で説明される', async ({
  page,
}) => {
  let rows: Connection[] = [
    created({ id: 'mine', name: '自分の GitHub', scopes: [{ id: '2001', name: 'aoba/point-api' }] }),
  ];
  await routeOperation(page, connectionList, { slug: 'aoba' }, (call) => call.fulfill({ connections: rows }));
  await routeOperation(page, connectionStop, { slug: 'aoba' }, async (call) => {
    rows = rows.map((row) => ({ ...row, status: 'stopped', stopped_reason: 'owner' }));
    await call.fulfill({ connection: rows[0]! });
  });

  await page.goto(`${WORKSPACE}/connections`);
  const item = page
    .getByRole('list', { name: '接続の一覧' })
    .getByRole('listitem')
    .filter({ hasText: '自分の GitHub' });
  await expect(item.getByRole('button', { name: '止める' })).toHaveAccessibleDescription('自分の GitHub');
  await item.getByRole('button', { name: '編集', exact: true }).click();
  await item.getByRole('button', { name: '止める' }).click();
  const dialog = page.getByRole('dialog', { name: '「自分の GitHub」を止めますか' });
  await expect(dialog).toContainText('入力した内容は消えます');
  await dialog.getByRole('button', { name: '止める' }).click();
  await expect(item).toContainText('登録した人が止めました。再開はできません。');
  await expect(item.getByRole('button', { name: '編集', exact: true })).toHaveAttribute('aria-expanded', 'false');
});

test('リーダーでも管理者でもないメンバーには、他の人の接続の止めるボタンと削除ボタンが出ない', async ({
  context,
  baseURL,
  page,
}) => {
  await signIn(context, baseURL, 'member');
  await page.goto(`${WORKSPACE}/connections`);
  await expect(page.getByRole('heading', { level: 1, name: '接続' })).toBeVisible();
  // seed の接続はミナト（メンバーではない人）のもの
  await expect(page.getByRole('button', { name: '止める' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '削除' })).toHaveCount(0);
});

test('接続の画面で状態に列を対応させると、取り込んだタスクをスプリントに入れたとき、その列に置かれる', async ({
  page,
}) => {
  // 受信箱から入れて、スプリントを作って始めるまでの長い流れ。ほかのファイルと並べて走ると既定の 30 秒を超えうる
  test.setTimeout(90_000);
  const suffix = `${test.info().repeatEachIndex}-${test.info().retry}`;
  const title = `対応の確かめ-${suffix}`;
  const sprint = `対応-${suffix}`;
  await createWorkspace(page, `対応-${suffix}`);
  const workspaceId = /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (workspaceId === undefined) throw new Error('ワークスペースの ID を URL から取れなかった');
  await seedInboxTasks(workspaceId, ADMIN_USER_ID, [title]);

  // 受信箱から、バックログへ入れる
  await page.goto(`/aoba/w/${workspaceId}/inbox`);
  const toBacklog = waitForResponses(page, '/inbox-to-backlog');
  await page.getByRole('button', { name: `「${title}」をバックログへ入れる` }).click();
  await toBacklog;

  // 接続の画面で、状態「open」を「レビュー」に対応させる。完了の列は選択肢に無い
  await page.goto(`/aoba/w/${workspaceId}/connections`);
  const row = page.getByRole('list', { name: '接続の一覧' }).getByRole('listitem');
  await expect(row).toContainText('なし（スプリントに入れるとき、先頭の列に置きます）');
  await row.getByRole('button', { name: '列の対応', exact: true }).click();
  const form = page.getByRole('form', { name: '状態から列への対応' });
  const select = form.getByLabel('open の列');
  await expect(select.locator('option')).toHaveText(['先頭の列（既定）', '未着手', '作業中', 'レビュー']);
  await select.selectOption({ label: 'レビュー' });
  const saved = waitForResponses(page, '/connection-mapping-save');
  await form.getByRole('button', { name: '保存する', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(form).toHaveCount(0);
  await expect(row.locator('.tag', { hasText: 'open → レビュー' })).toBeVisible();

  // スプリントを作って入れ、始めると、カードは「レビュー」の列にある（対応が無い状態なら先頭の「未着手」）
  await page.getByRole('link', { name: '計画' }).click();
  await page.getByRole('button', { name: 'スプリントを作る' }).click();
  const create = page.getByRole('dialog', { name: 'スプリントを作る' });
  await create.getByLabel('開始日').fill('2099-05-03');
  await create.getByLabel('長さ（日）').fill('14');
  await create.getByLabel('名前（任意）').fill(sprint);
  await create.getByRole('button', { name: '作る' }).click();
  await expect(create).toBeHidden();
  await page.getByRole('button', { name: `バックログから入れる: スプリント「${sprint}」` }).click();
  const picker = page.getByRole('dialog', { name: `スプリント「${sprint}」に入れる` });
  await picker
    .getByRole('group', { name: '入れるサブタスク' })
    .getByRole('checkbox', { name: new RegExp(`^${title}`) })
    .check();
  await picker.getByRole('button', { name: '1 件入れる' }).click();
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: `始める: スプリント「${sprint}」` }).click();
  const start = page.getByRole('dialog', { name: 'スプリントを始める' });
  await start.getByRole('button', { name: '始める' }).click();
  await expect(start).toBeHidden();
  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  const titlesIn = (column: string) => page.getByRole('region', { name: column, exact: true }).locator('.card-title');
  await expect(titlesIn('レビュー')).toHaveText([title]);
  await expect(titlesIn('未着手')).toHaveText([]);
});
