// 一本道: 管理者がワークスペースを作る → タスクを作る → 完了にする → その行に完了の印 → 読み直すと折りたたみの件数が 1。
// 詳細の引き出しで完了にしたタスクは、完了の帯の「戻す」で戻せる。
// seed のセッション（seed/sessions.ts）の Cookie で開く。あおば開発の管理者はミナト。CSP の違反も確かめる
import type { Page } from '@playwright/test';
import { backlogTree, taskComplete, taskUpdate } from '../src/shared/operations/task/index.ts';
import { expect, test } from './fixtures.ts';
import { failOperation, routeOperation } from './operations.ts';
import { addStoryRow, addTaskRow, createWorkspace, signIn, waitForResponses, watchViolations } from './helpers.ts';

test.use({ timezoneId: 'Asia/Tokyo' });

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

// 担当・ポイントは木を読み直さない。別の欄の保存で、古い木が遅れて届く状況を作る。
async function saveLinkFromDrawer(page: Page, title: string): Promise<void> {
  await page.locator('.entry', { hasText: title }).getByRole('link', { name: title, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: title, exact: true });
  await drawer.getByRole('button', { name: /リンクを足す/ }).click();
  const input = drawer.getByRole('textbox', { name: 'リンク' });
  await input.fill('https://example.com/stale-read');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const unroute = await routeOperation(page, taskUpdate, { slug: 'aoba' }, async (call) => {
    await gate;
    await call.passThrough();
  });
  const saved = waitForResponses(page, '/task-update');
  const sending = page.waitForRequest((request) => request.url().endsWith('/task-update'));
  try {
    await input.press('Enter');
    await sending;
    // task のクエリを外す移動を先に終え、保存後の読み直しが別の読み直しに置き換わらないようにする。
    await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(drawer).toBeHidden();
  } finally {
    release();
  }
  await saved;
  await unroute();
}

test('作ったワークスペース: タスクを作って完了にすると、その行に完了の印が出て、読み直すと折りたたみの件数に入る', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '一本道ワークスペース');

  // タスクが無いうちは、最初の一歩を示す
  await expect(page.getByText('まだサブタスクがありません')).toBeVisible();

  await addTaskRow(page, '見積もりを送る');
  await expect(page.getByRole('status').filter({ hasText: 'バックログの末尾に足しました' })).toBeVisible();

  // 読み直さずに、一覧の末尾に出る。タイトルは `?task=<ID>` へのリンク
  const row = page.locator('.entry', { hasText: '見積もりを送る' });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('link', { name: '見積もりを送る' })).toHaveAttribute('href', /\?task=[0-9a-f-]{36}$/);
  // ポイントは作った後に行のチップで選ぶ
  await row.getByRole('button', { name: 'ポイント: 未設定' }).click();
  await page.getByRole('menuitemradio', { name: '3 pt', exact: true }).click();
  await expect(row.getByRole('button', { name: 'ポイント: 3 pt' })).toBeVisible();
  await expect(page.locator('.tree-folded')).toHaveCount(0);

  // 完了にする。ボタンは完了の印に替わり、フォーカスは印へ移る。行はその場に残る
  await row.getByRole('button', { name: /完了にする/ }).click();
  // 完了の印の名前にはタイトルを添える。ポイントはチップ（完了にした行は押せない）で、名前は「ポイント: 3 pt」
  await expect(row.getByRole('button', { name: 'ポイント: 3 pt' })).toBeVisible();
  const stamp = row.getByRole('img', { name: '見積もりを送る: 完了' });
  await expect(stamp).toBeVisible();
  await expect(stamp).toBeFocused();
  await expect(row.getByRole('button', { name: /完了にする/ })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'サブタスクを完了にしました' })).toBeVisible();
  // 読み直すまで、折りたたみの件数には入らない
  await expect(page.locator('.tree-folded')).toHaveCount(0);

  // 読み直すと、行は一覧から外れ、親のない完了の件数に入る
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  await expect(page.locator('.entry')).toHaveCount(0);
  // 未完了が0件で完了済みがあるときは、折りたたみの行の上に次の一歩を示す
  await expect(page.getByText('未完了のサブタスクはありません')).toBeVisible();
  await expect(page.locator('.tree-folded.is-root')).toHaveText('親のない完了 1 件を折りたたんでいます');
  expect(await collect()).toEqual([]);
});

test('スクラムの言葉: 同じ流れで、言葉がスクラムの言葉になる。ポイントを選ばないと未見積もり', async ({ page }) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '一本道チーム');
  await expect(page.getByText('まだサブタスクがありません')).toBeVisible();

  await addTaskRow(page, '請求書を出す');

  const row = page.locator('.entry', { hasText: '請求書を出す' });
  await expect(row.getByRole('button', { name: 'ポイント: 未設定' })).toBeVisible();
  await row.getByRole('button', { name: /完了にする/ }).click();
  await expect(row.getByRole('button', { name: 'ポイント: 未設定' })).toBeVisible();
  await expect(row.getByRole('img', { name: '請求書を出す: 完了' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'サブタスクを完了にしました' })).toBeVisible();

  await page.reload();
  await expect(page.locator('.tree-folded.is-root')).toHaveText('親のない完了 1 件を折りたたんでいます');
  expect(await collect()).toEqual([]);
});

test('完了の操作を送っている間は、押せない印と読み上げを出し、応答が来たら完了の印に替わる', async ({ page }) => {
  await createWorkspace(page, '送信中ワークスペース');
  await addTaskRow(page, '遅い応答を待つ');
  const row = page.locator('.entry', { hasText: '遅い応答を待つ' });

  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let requests = 0;
  await routeOperation(page, taskComplete, { slug: 'aoba' }, async (call) => {
    requests++;
    await gate;
    await call.passThrough();
  });
  const button = row.getByRole('button', { name: /完了にする/ });
  await button.click();
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('status').filter({ hasText: '完了にしています' })).toBeAttached();
  // もう一度押しても、送らない
  await button.click({ force: true });
  release();
  await expect(row.getByRole('img', { name: '遅い応答を待つ: 完了' })).toBeVisible();
  expect(requests).toBe(1);
  await expect(page.getByRole('status').filter({ hasText: '完了にしています' })).toHaveCount(0);
});

test('詳細の引き出しで完了にしたタスクは、完了の帯の「戻す」で戻せ、変更の履歴に残る', async ({ page }) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '戻すワークスペース');
  await addTaskRow(page, '議事録をまとめる');
  await page.locator('.entry', { hasText: '議事録をまとめる' }).getByRole('link', { name: '議事録をまとめる' }).click();
  const drawer = page.getByRole('dialog', { name: '議事録をまとめる' });
  const bar = drawer.locator('.done-bar');
  // 完了していないうちは「戻す」を出さない
  await expect(bar.getByRole('button', { name: /を戻す/ })).toHaveCount(0);
  await bar.getByRole('button', { name: '完了にする', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'サブタスクを完了にしました' })).toBeVisible();
  await expect(bar.getByRole('img', { name: '完了' })).toBeFocused();

  // 戻すと、確かめずに送り、「完了にする」に替わって、そこへフォーカスが移る
  await bar.getByRole('button', { name: '完了を戻す: 議事録をまとめる' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'サブタスクの完了を戻しました' })).toBeVisible();
  const completeButton = bar.getByRole('button', { name: '完了にする', exact: true });
  await expect(completeButton).toBeFocused();
  await expect(bar.getByRole('button', { name: /を戻す/ })).toHaveCount(0);
  await drawer.getByRole('tab', { name: '変更の履歴' }).click();
  await expect(drawer.getByRole('tabpanel', { name: '変更の履歴' }).getByText('完了を戻した')).toHaveCount(1);
  await drawer.getByRole('button', { name: '閉じる' }).click();
  await expect(drawer).toBeHidden();

  // 木の行も、完了していない行に戻る
  const row = page.locator('.entry', { hasText: '議事録をまとめる' });
  await expect(row.getByRole('button', { name: /完了にする/ })).toBeVisible();
  expect(await collect()).toEqual([]);
});

test('完了の操作が 404 か workspace_closed を受けたら、一覧を読み直す', async ({ page }) => {
  await createWorkspace(page, '読み直しワークスペース');
  await addTaskRow(page, '読み直しを促す');
  const row = page.locator('.entry', { hasText: '読み直しを促す' });

  let listRequests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/aoba/backlog-tree')) listRequests++;
  });
  for (const [status, code] of [
    [404, 'not_found'],
    [409, 'workspace_closed'],
  ] as const) {
    const before = listRequests;
    const unrouteTaskComplete = await failOperation(page, taskComplete, { slug: 'aoba' }, status, code);
    await row.getByRole('button', { name: /完了にする/ }).click();
    await expect.poll(() => listRequests).toBeGreaterThan(before);
    // 実際のタスクは完了にしていないので、読み直した一覧に行が残る
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('button', { name: /完了にする/ })).toBeVisible();
    await unrouteTaskComplete();
  }
});

test('木にもとからあるタスク: 完了の応答より前に始まった読み直しが遅れて届いても、完了の印を付けたまま行が残る', async ({
  page,
}) => {
  await createWorkspace(page, '遅れる読み直し');
  await addTaskRow(page, '木にもとからある行');
  // 読み直して、行を画面で足した行ではなく、読み込んだ木の行にする
  await page.reload();
  const row = page.locator('.entry', { hasText: '木にもとからある行' });
  await expect(row).toHaveCount(1);

  // リンクの保存のあとの読み直し（木を読む要求）を、完了より前に出したまま止める
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await routeOperation(page, backlogTree, { slug: 'aoba' }, async (call) => {
    if (held++ > 0) return call.passThrough();
    // 要求は完了より前に出ているが、サーバーが答えるのは完了の後。木にタスクは無い（完了の応答より前に始まった読み直し）
    await gate;
    await call.fulfill(await call.fetch());
  });
  await saveLinkFromDrawer(page, '木にもとからある行');
  await expect.poll(() => held).toBe(1);

  await row.getByRole('button', { name: /完了にする/ }).click();
  await expect(row.getByRole('img', { name: '木にもとからある行: 完了' })).toBeVisible();

  // 完了を含む木が、完了の応答より前に始まった読み直しとして届いても、印は付いたまま、行は一覧に残る
  const delivered = page.waitForResponse((response) => response.url().endsWith('/api/aoba/backlog-tree'));
  release();
  await delivered;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('img', { name: '木にもとからある行: 完了' })).toBeVisible();
});

test('絞り込み中に木にもとからあるタスクを完了にして、読み直しが遅れて届いても、完了の印を付けたまま行が残る', async ({
  page,
}) => {
  await createWorkspace(page, '絞り込み中の遅れる読み直し');
  await addTaskRow(page, '絞られる行');
  // 木にもとからある行にしてから、題で絞る
  await page.reload();
  await page.goto(`${page.url().split('?')[0]}?q=${encodeURIComponent('絞られる')}`);
  const row = page.locator('.entry', { hasText: '絞られる行' });
  await expect(row).toHaveCount(1);

  // リンクの保存のあとの読み直し（木を読む要求）を、完了より前に出したまま止める
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await routeOperation(page, backlogTree, { slug: 'aoba' }, async (call) => {
    if (held++ > 0) return call.passThrough();
    await gate;
    await call.fulfill(await call.fetch());
  });
  await saveLinkFromDrawer(page, '絞られる行');
  await expect.poll(() => held).toBe(1);

  await row.getByRole('button', { name: /完了にする/ }).click();
  await expect(row.getByRole('img', { name: '絞られる行: 完了' })).toBeVisible();

  // 同じ絞り込みのまま、完了の応答より前に始まった読み直しが遅れて届いても、印は付いたまま、行は一覧に残る
  const delivered = page.waitForResponse((response) => response.url().endsWith('/api/aoba/backlog-tree'));
  release();
  await delivered;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('img', { name: '絞られる行: 完了' })).toBeVisible();
});

test('絞り込み中にストーリーの下のタスクを完了にして、親が木から外れた読み直しが遅れて届いても、行と件数の読み上げが食い違わない', async ({
  page,
}) => {
  await createWorkspace(page, '親ごと外れる遅れる読み直し');
  // ストーリーの題は絞り込みの語を含めない。絞り込みに当たるのはタスクだけ
  await addStoryRow(page, '親の物語');
  await addTaskRow(page, '絞られる子の行', '親の物語');
  await page.reload();
  await page.goto(`${page.url().split('?')[0]}?q=${encodeURIComponent('絞られる')}`);
  const row = page.locator('.entry', { hasText: '絞られる子の行' });
  await expect(row).toHaveCount(1);
  const result = page.getByRole('status').filter({ hasText: '1 件に絞りました' });
  await expect(result).toHaveCount(1);

  // リンクの保存のあとの読み直しを、完了より前に出したまま止める
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await routeOperation(page, backlogTree, { slug: 'aoba' }, async (call) => {
    if (held++ > 0) return call.passThrough();
    // サーバーが答えるのは完了の後。木にタスクは無く、唯一の当たりだった親も外れる
    await gate;
    await call.fulfill(await call.fetch());
  });
  await saveLinkFromDrawer(page, '絞られる子の行');
  await expect.poll(() => held).toBe(1);

  await row.getByRole('button', { name: /完了にする/ }).click();
  await expect(row.getByRole('img', { name: '絞られる子の行: 完了' })).toBeVisible();

  const delivered = page.waitForResponse((response) => response.url().endsWith('/api/aoba/backlog-tree'));
  release();
  await delivered;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // 親が木に無いので、行は消える。件数の読み上げは行の数と合い、「当たるものなし」になる
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('link', { name: '親の物語' })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: '当たるものはありません' })).toHaveCount(1);
});
