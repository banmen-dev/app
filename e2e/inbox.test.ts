// 受信箱の画面（#926）。seed の受託開発チームの受信箱（読むだけ）と、接続の無い社内ツール（読むだけ）、
// 作ったワークスペースに入れたタスクをバックログへ入れる流れ。入れる操作は戻らないので、seed のタスクには行わない
import { expect, test } from './fixtures.ts';
import { createWorkspace, signIn, waitForResponses, watchViolations } from './helpers.ts';
import { seedImportedBacklogTask, seedInboxMissingSource, seedInboxTasks, seedInboxReviewStates } from './local-d1.ts';

const ADMIN_USER_ID = '019a0000-0000-7000-8000-000000000301';
const WORKSPACE = '/aoba/w/019a0000-0000-7000-8000-000000000401';
const HIBARI_TOOLS = '/hibari/w/019a0000-0000-7000-8000-000000000402';

test.use({ timezoneId: 'Asia/Tokyo' });
test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

test('受信箱に、取り込み元のキーと届いた日時と最後に成功した同期が並び、バックログには出ない', async ({ page }) => {
  const collect = await watchViolations(page);
  await page.goto(`${WORKSPACE}/inbox`);
  await expect(page.getByRole('heading', { level: 1, name: '受信箱' })).toBeVisible();
  const list = page.getByRole('list', { name: '受信箱のサブタスク' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  const row = list.getByRole('listitem').filter({ hasText: '決済の確認画面で金額が欠ける' });
  await expect(row.getByRole('link', { name: 'aoba/point-api#41' })).toHaveAttribute(
    'href',
    'https://github.com/aoba/point-api/issues/41',
  );
  await expect(row).toContainText('届いた 2026-10-19 18:00');
  await expect(row).toContainText('ミナトの GitHub');
  // 作者または担当者が自分の PR も、Issue と同じ受信箱で取り込み元へ開ける。
  const pullRequest = list.getByRole('listitem').filter({ hasText: '管理画面の一覧に並び替えを足す' });
  await expect(pullRequest.getByRole('link', { name: 'aoba/admin-web#17' })).toHaveAttribute(
    'href',
    'https://github.com/aoba/admin-web/pull/17',
  );
  await expect(pullRequest).toContainText('ミナトの GitHub');
  await expect(page.locator('.callout')).toContainText('最後に成功した同期は 2026-10-20 10:30');
  // 受信箱のタスクは、入れるまでバックログに出ない
  const tree = waitForResponses(page, '/backlog-tree');
  await page.goto(WORKSPACE);
  await tree;
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(page.locator('.entry-title').first()).toBeVisible();
  await expect(page.getByText('決済の確認画面で金額が欠ける')).toHaveCount(0);
  expect(await collect()).toEqual([]);
});

test('接続が無いワークスペースでは、接続の登録へ誘う空の表示が出る', async ({ page }) => {
  await page.goto(`${HIBARI_TOOLS}/inbox`);
  await expect(page.getByRole('heading', { level: 1, name: '受信箱' })).toBeVisible();
  await expect(page.getByText('接続がまだありません')).toBeVisible();
  // 見本と同じく、アイコンの代わりに線画の notice を置く
  await expect(page.locator('.empty', { hasText: '接続がまだありません' }).locator('svg.art use')).toHaveAttribute(
    'href',
    '#a-notice',
  );
  await expect(page.getByRole('list', { name: '受信箱のサブタスク' })).toHaveCount(0);
});

test('受信箱から、1件とまとめて選んだタスクをバックログの末尾へ入れる', async ({ page }) => {
  const suffix = `${test.info().repeatEachIndex}-${test.info().retry}`;
  await createWorkspace(page, `受信箱-${suffix}`);
  const workspaceId = /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (workspaceId === undefined) throw new Error('ワークスペースの ID を URL から取れなかった');
  const titles = [`一件目-${suffix}`, `二件目-${suffix}`, `三件目-${suffix}`];
  await seedInboxTasks(workspaceId, ADMIN_USER_ID, titles);

  await page.goto(`/aoba/w/${workspaceId}/inbox`);
  const list = page.getByRole('list', { name: '受信箱のサブタスク' });
  await expect(list.getByRole('listitem')).toHaveCount(3);

  // 行の「バックログへ」で1件
  const first = waitForResponses(page, '/inbox-to-backlog');
  await page.getByRole('button', { name: `「${titles[0]}」をバックログへ入れる` }).click();
  await first;
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(page.locator('.toasts:visible .toast').last()).toHaveText(`「${titles[0]}」をバックログへ入れました`);

  // 選んだものをまとめて
  await page.getByRole('checkbox', { name: `「${titles[1]}」を選ぶ` }).check();
  await page.getByRole('checkbox', { name: `「${titles[2]}」を選ぶ` }).check();
  await expect(page.getByText('2 件を選んでいます')).toBeVisible();
  const rest = waitForResponses(page, '/inbox-to-backlog');
  await page.getByRole('button', { name: '選んだものをバックログへ' }).click();
  await rest;
  await expect(page.getByText('届いたものはありません')).toBeVisible();

  // バックログの末尾に、届いた順に出る
  await page.goto(`/aoba/w/${workspaceId}`);
  const rows = page.locator('.entry-title');
  await expect(rows.filter({ hasText: titles[0]! })).toBeVisible();
  const texts = await rows.allTextContents();
  const order = titles.map((title) => texts.findIndex((text) => text.includes(title)));
  expect(order.every((index) => index >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

test('レビューの完了印と再依頼後の受信箱を表示し、同じタスクをバックログへ戻せる', async ({ page }) => {
  const suffix = `${test.info().repeatEachIndex}-${test.info().retry}`;
  await createWorkspace(page, `レビュー受信箱-${suffix}`);
  const workspaceId = /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (workspaceId === undefined) throw new Error('ワークスペースの ID を URL から取れなかった');
  await seedInboxReviewStates(workspaceId, ADMIN_USER_ID);
  await page.goto(`/aoba/w/${workspaceId}/inbox`);
  const list = page.getByRole('list', { name: '受信箱のサブタスク' });
  const done = list.getByRole('listitem').filter({ hasText: '提出済みのレビュー' });
  const again = list.getByRole('listitem').filter({ hasText: '再依頼されたレビュー' });
  await expect(done.getByText('取り込み元で完了', { exact: true })).toBeVisible();
  await expect(again).toBeVisible();
  await expect(list.getByRole('listitem').first()).toContainText('再依頼されたレビュー');
  await expect(again).toContainText('届いた 2026-11-17 09:00');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(done.getByText('取り込み元で完了', { exact: true })).toBeVisible();
  await expect(again).toBeVisible();

  await expect(again.getByText('取り込み元で完了', { exact: true })).toHaveCount(0);
  const taskId = await again.getAttribute('data-row-id');
  if (!taskId) throw new Error('サブタスク ID が無い');
  const response = waitForResponses(page, '/inbox-to-backlog');
  await again.getByRole('button', { name: '「再依頼されたレビュー」をバックログへ入れる' }).click();
  await response;
  await expect(again).toHaveCount(0);
  await expect(done).toBeVisible();
  await page.goto(`/aoba/w/${workspaceId}`);
  const row = page.locator(`[data-row-id="${taskId}"]`).filter({ hasText: '再依頼されたレビュー' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'ポイント: 未設定' }).click();
  await page.getByRole('menuitemradio', { name: '1 pt', exact: true }).click();
  await expect(row.getByRole('button', { name: 'ポイント: 1 pt' })).toBeVisible();
  const completed = page.waitForResponse(
    (response) => response.url().endsWith('/task-complete') && response.request().method() === 'POST',
  );
  await row.getByRole('button', { name: /完了にする/ }).click();
  expect((await completed).ok()).toBe(true);
  await expect(row.getByRole('img', { name: '再依頼されたレビュー: 完了' })).toBeVisible();
});

test('取り込み元で見つからない項目に、印と最後に確認できた日時が出る', async ({ page }) => {
  const suffix = `${test.info().repeatEachIndex}-${test.info().retry}`;
  await createWorkspace(page, `見つからない受信箱-${suffix}`);
  const workspaceId = /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (workspaceId === undefined) throw new Error('ワークスペースの ID を URL から取れなかった');
  await seedInboxTasks(workspaceId, ADMIN_USER_ID, ['消えた課題', '残っている課題']);
  await seedInboxMissingSource(workspaceId);
  await page.goto(`/aoba/w/${workspaceId}/inbox`);
  const list = page.getByRole('list', { name: '受信箱のサブタスク' });
  const missing = list.getByRole('listitem').filter({ hasText: '消えた課題' });
  const kept = list.getByRole('listitem').filter({ hasText: '残っている課題' });
  await expect(missing.locator('.chip.is-warn')).toHaveText(
    '取り込み元で見つからない（最後に確認できたのは 2026-11-01 12:30）',
  );
  await expect(kept.locator('.chip.is-warn')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(missing.locator('.chip.is-warn')).toBeVisible();
});

test('受信箱から選んだタスクをアーカイブへ移し、アーカイブの画面から受信箱へ戻せる', async ({ page }) => {
  const suffix = `${test.info().repeatEachIndex}-${test.info().retry}`;
  await createWorkspace(page, `アーカイブ-${suffix}`);
  const workspaceId = /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (workspaceId === undefined) throw new Error('ワークスペースの ID を URL から取れなかった');
  const titles = [`扱わない一件目-${suffix}`, `扱わない二件目-${suffix}`, `扱う三件目-${suffix}`];
  await seedInboxTasks(workspaceId, ADMIN_USER_ID, titles);

  await page.goto(`/aoba/w/${workspaceId}/inbox`);
  const list = page.getByRole('list', { name: '受信箱のサブタスク' });
  await expect(list.getByRole('listitem')).toHaveCount(3);

  // 行の「アーカイブへ」で1件
  const one = waitForResponses(page, '/task-archive');
  await page.getByRole('button', { name: `「${titles[0]}」をアーカイブへ移す` }).click();
  await one;
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(page.locator('.toasts:visible .toast').last()).toHaveText(`「${titles[0]}」をアーカイブへ移しました`);

  // 選んだものをまとめて
  await page.getByRole('checkbox', { name: `「${titles[1]}」を選ぶ` }).check();
  const rest = waitForResponses(page, '/task-archive');
  await page.getByRole('button', { name: '選んだものをアーカイブへ' }).click();
  await rest;
  await expect(list.getByRole('listitem')).toHaveCount(1);

  // アーカイブの一覧に出て、バックログには出ない
  await page.getByRole('link', { name: 'アーカイブを見る' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'アーカイブ' })).toBeVisible();
  const archived = page.getByRole('list', { name: 'アーカイブしたサブタスク' });
  await expect(archived.getByRole('listitem')).toHaveCount(2);
  await expect(archived.getByRole('listitem').first()).toContainText(titles[1]!);
  // 木の読み込みが済んでから、出ないことを確かめる（読み込み中の空の画面で早く通らないように）
  const tree = waitForResponses(page, '/backlog-tree');
  await page.goto(`/aoba/w/${workspaceId}`);
  await tree;
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(page.getByText(titles[0]!)).toHaveCount(0);

  // 受信箱へ戻す
  await page.goto(`/aoba/w/${workspaceId}/archive`);
  const back = waitForResponses(page, '/archive-to-inbox');
  await page.getByRole('button', { name: `「${titles[0]}」を受信箱へ戻す` }).click();
  await back;
  await expect(archived.getByRole('listitem')).toHaveCount(1);
  await page.goto(`/aoba/w/${workspaceId}/inbox`);
  await expect(page.getByRole('list', { name: '受信箱のサブタスク' }).getByRole('listitem')).toHaveCount(2);
});

test('引き出しから、取り込んだタスクをアーカイブへ移す。外れたものだけをトーストで伝え、完了済みには出さない', async ({
  page,
}) => {
  const suffix = `${test.info().repeatEachIndex}-${test.info().retry}`;
  await createWorkspace(page, `引き出し-${suffix}`);
  const workspaceId = /\/w\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (workspaceId === undefined) throw new Error('ワークスペースの ID を URL から取れなかった');
  const withParent = `親のある課題-${suffix}`;
  const inSprint = `スプリントに入った課題-${suffix}`;
  const plain = `親もスプリントもない課題-${suffix}`;
  const withParentId = await seedImportedBacklogTask(workspaceId, ADMIN_USER_ID, withParent, {
    parentTitle: `親のストーリー-${suffix}`,
  });
  const inSprintId = await seedImportedBacklogTask(workspaceId, ADMIN_USER_ID, inSprint, {
    sprintName: `アーカイブ確認用-${suffix}`,
  });
  const plainId = await seedImportedBacklogTask(workspaceId, ADMIN_USER_ID, plain);

  for (const [taskId, title, toast] of [
    [withParentId, withParent, `「${withParent}」をアーカイブへ移しました。親から外れています`],
    [inSprintId, inSprint, `「${inSprint}」をアーカイブへ移しました。スプリントから外れています`],
    [plainId, plain, `「${plain}」をアーカイブへ移しました`],
  ] as const) {
    await page.goto(`/aoba/w/${workspaceId}?task=${taskId}`);
    const archiving = waitForResponses(page, '/task-archive');
    await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'アーカイブへ移す' }).click();
    await archiving;
    await expect(page.locator('.toasts:visible .toast').last()).toHaveText(toast);
    await expect(page.getByRole('dialog', { name: title })).toHaveCount(0);
  }

  // 完了済みの取り込んだタスクには、アーカイブへ移すボタンを出さず、理由を伝える
  const doneId = await seedImportedBacklogTask(workspaceId, ADMIN_USER_ID, `完了した課題-${suffix}`, {
    completed: true,
  });
  await page.goto(`/aoba/w/${workspaceId}?task=${doneId}`);
  const doneDrawer = page.getByRole('dialog', { name: `完了した課題-${suffix}` });
  await expect(doneDrawer).toBeVisible();
  await expect(doneDrawer.getByRole('button', { name: 'アーカイブへ移す' })).toHaveCount(0);

  // アーカイブの一覧に、移した 3 件が出る
  await page.goto(`/aoba/w/${workspaceId}/archive`);
  const archived = page.getByRole('list', { name: 'アーカイブしたサブタスク' });
  await expect(archived.getByRole('listitem')).toHaveCount(3);
});
