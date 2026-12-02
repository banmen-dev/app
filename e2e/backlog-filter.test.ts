// バックログの絞り込みと検索: 帯の選択欄と検索で絞り、URL に残り（再読み込み、リンク）、当たるものが無いときは外す操作と一緒に出す。
// 絞っている間は「上へ」「下へ」とドラッグのつまみを出さずに案内を替え、「親を移す」は残す。絞っているときに作ったものが当たらなければ、
// 外す操作つきのトーストで知らせる。seed のセッション（seed/sessions.ts）の Cookie で開く。あおば開発の管理者はミナト。CSP の違反も確かめる
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { taskMove } from '../src/shared/operations/task/task-move.ts';
import {
  addEpicRow,
  addStoryRow,
  addTaskRow,
  chooseRowAction,
  chooseTreeKind,
  createWorkspace,
  rowMenuItem,
  signIn,
  waitForResponses,
  watchViolations,
} from './helpers.ts';
import { routeOperation } from './operations.ts';

test.use({ timezoneId: 'Asia/Tokyo' });

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
});

// 木の空の行で作る。担当は、作った後に行の担当のチップで選ぶ（空の行は題だけを送る）。parent があれば、その題のストーリーの配下に作る
async function addTask(page: Page, title: string, options: { assignee?: string; parent?: string } = {}) {
  await addTaskRow(page, title, options.parent);
  if (options.assignee === undefined) return;
  const row = page.locator('.entry', { hasText: title });
  await row.getByRole('button', { name: '担当: 未設定' }).click();
  const assigned = waitForResponses(page, '/task-assign');
  await page.getByRole('menu', { name: '担当を選ぶ' }).getByRole('menuitemradio', { name: options.assignee }).click();
  await assigned;
  await expect(row.getByRole('button', { name: `担当: ${options.assignee}` })).toBeVisible();
}

// 木の空の行で作る（作った行は読み直さずに木へ入る）。label は「エピックを作る」か「ストーリーを作る」で、どちらの行かを選ぶ
async function create(page: Page, label: string, title: string): Promise<void> {
  if (label === 'エピックを作る') await addEpicRow(page, title);
  else await addStoryRow(page, title);
}

// 木に出ているタスクの題（木の順）
function taskTitles(page: Page) {
  return page.locator('.tree .entry-title');
}

function filterBar(page: Page) {
  return page.getByRole('search', { name: 'バックログの絞り込み' });
}

test('担当、エピック、検索で絞り、URL に残る。絞っている間は並べ替えを出さない。当たるものが無ければ外す操作と一緒に出す', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '絞り込みワークスペース');
  // 何も無いときの最初の一歩には、帯を出さない
  await expect(page.getByText('まだサブタスクがありません')).toBeVisible();
  await expect(filterBar(page)).toHaveCount(0);
  // 空の一覧には線画が出る。読み上げから外れ、文とボタンを押し出さない大きさに収まる
  const emptyArt = page.locator('.empty', { hasText: 'まだサブタスクがありません' }).locator('svg.art');
  await expect(emptyArt).toBeVisible();
  await expect(emptyArt).toHaveAttribute('aria-hidden', 'true');
  await expect(emptyArt.locator('use')).toHaveAttribute('href', '#a-notice');
  // 参照先のスプライトが DOM に在る（無いと、箱だけが見えて何も描かれない）
  await expect(page.locator('symbol#a-notice path').first()).toBeAttached();
  const box = await emptyArt.boundingBox();
  expect(box?.width).toBeGreaterThan(48);
  expect(box?.width).toBeLessThanOrEqual(64);

  await create(page, 'エピックを作る', '会員ポイント制度を公開する');
  await create(page, 'ストーリーを作る', '見積もりを整える');
  await addTask(page, 'ポイント表示の API を作る', { assignee: 'ミナト' });
  await addTask(page, '請求書を出す');
  await addTask(page, '議事録をまとめる');
  await addTask(page, '見積もりを送る', { parent: '見積もりを整える' });
  await page.reload();
  const bar = filterBar(page);
  await expect(bar).toBeVisible();
  await expect(taskTitles(page)).toHaveText([
    '見積もりを送る',
    'ポイント表示の API を作る',
    '請求書を出す',
    '議事録をまとめる',
  ]);
  await expect(bar.getByRole('button', { name: '絞り込みを外す' })).toHaveCount(0);
  await expect(rowMenuItem(page, '請求書を出す', '上へ')).toHaveCount(1);
  await expect(page.locator('.entry .grip').first()).toBeVisible();
  await expect(page.locator('.drag-note')).toBeVisible();

  // 担当の「自分」で絞る。すぐ読み直し、URL に残る。当たるタスクの無いストーリーとエピックは出さない
  const assignee = bar.getByRole('combobox', { name: '担当' });
  await expect(assignee.getByRole('option')).toHaveText(['担当: すべて', '自分', 'ミナト', '担当なし']);
  await assignee.selectOption({ label: '自分' });
  await expect(page).toHaveURL(/\?assignee=me$/);
  await expect(taskTitles(page)).toHaveText(['ポイント表示の API を作る']);
  await expect(page.getByRole('link', { name: '見積もりを整える', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '会員ポイント制度を公開する', exact: true })).toHaveCount(0);
  // 親のない完了の折りたたみは出さない。並べ替えは出さず、外すと並べ替えられると案内する。親を移すは残す
  await expect(page.getByText('上にあるものほど優先します。絞り込みを外すと並べ替えられます。')).toBeVisible();
  await expect(rowMenuItem(page, 'ポイント表示の API を作る', '上へ')).toHaveCount(0);
  await expect(rowMenuItem(page, 'ポイント表示の API を作る', '下へ')).toHaveCount(0);
  await expect(rowMenuItem(page, 'ポイント表示の API を作る', '親を移す')).toHaveCount(1);
  // ドラッグも隣を使う並べ替えなので、つまみとその案内も出さない
  await expect(page.locator('.grip')).toHaveCount(0);
  await expect(page.locator('.drag-note')).toHaveCount(0);
  // 結果を読み上げ、ポイントと件数が絞る前の値であることを添える
  await expect(page.getByRole('status').filter({ hasText: '1 件に絞りました' })).toBeAttached();
  await expect(page.getByText('ポイントと件数は、絞る前の全体の値です')).toBeVisible();

  // 再読み込みしても、同じ絞り込みで出る
  await page.reload();
  await expect(assignee).toHaveValue('me');
  await expect(taskTitles(page)).toHaveText(['ポイント表示の API を作る']);

  // 帯の「絞り込みを外す」で全部を外し、検索の欄へフォーカスを移す
  await bar.getByRole('button', { name: '絞り込みを外す' }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
  await expect(taskTitles(page)).toHaveCount(4);
  await expect(bar.getByRole('searchbox', { name: 'タイトル・課題 ID で探す' })).toBeFocused();
  await expect(rowMenuItem(page, '請求書を出す', '上へ')).toHaveCount(1);

  // 検索は入力が止まってから読み直す。英字の大文字と小文字は区別しない
  const search = bar.getByRole('searchbox', { name: 'タイトル・課題 ID で探す' });
  await search.fill('api');
  await expect(page).toHaveURL(/\?q=api$/);
  await expect(taskTitles(page)).toHaveText(['ポイント表示の API を作る']);
  // ストーリーの題に当たれば、配下のタスクも出す
  await search.fill('を整える');
  await expect(taskTitles(page)).toHaveText(['見積もりを送る']);
  await expect(page.getByRole('link', { name: '見積もりを整える', exact: true })).toBeVisible();

  // 担当なしと検索を組み合わせる（「かつ」）
  await assignee.selectOption({ label: '担当なし' });
  await search.fill('請求');
  await expect(page).toHaveURL(/assignee=none/);
  await expect(page).toHaveURL(/q=%E8%AB%8B%E6%B1%82/);
  await expect(taskTitles(page)).toHaveText(['請求書を出す']);

  // リンクを開いても、同じ絞り込みで出る
  const link = page.url();
  const other = await page.context().newPage();
  // 新しいタブの load イベントは、SPA が木を読み終えたことを保証しない。初回の応答を待ってから表示を確かめる。
  const openedTree = waitForResponses(other, '/backlog-tree');
  await other.goto(link);
  expect((await openedTree).ok()).toBe(true);
  await expect(other.locator('.tree .entry-title')).toHaveText(['請求書を出す']);
  await expect(other.getByRole('combobox', { name: '担当' })).toHaveValue('none');
  await expect(other.getByRole('searchbox', { name: 'タイトル・課題 ID で探す' })).toHaveValue('請求');
  await other.close();

  // 上限を超えた検索の文字は送らず、理由を出す。ほかの欄を変えて木を読み直しても、欄の文字は巻き戻さない
  await search.fill('a b c d e f');
  await expect(bar.getByRole('alert')).toHaveText('検索の語は 5 つまでです');
  await assignee.selectOption({ label: '担当: すべて' });
  await expect(page).toHaveURL(/\?q=%E8%AB%8B%E6%B1%82$/);
  await expect(taskTitles(page)).toHaveText(['請求書を出す']);
  await expect(search).toHaveValue('a b c d e f');
  await expect(bar.getByRole('alert')).toBeVisible();

  // 当たるものが無いときは、木の代わりに無いことと、外す操作を出す
  await search.fill('存在しない言葉');
  await expect(page.getByText('絞り込みに当たるものはありません')).toBeVisible();
  await expect(page.locator('.tree')).toHaveCount(0);
  await page.locator('.empty').getByRole('button', { name: '絞り込みを外す' }).click();
  await expect(taskTitles(page)).toHaveCount(4);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');

  // エピックで絞ると、そのエピックだけを出す（配下が無くても出す）。親のないタスクは出さない
  await bar.getByRole('combobox', { name: 'エピック' }).selectOption({ label: '会員ポイント制度を公開する' });
  await expect(page.getByRole('link', { name: '会員ポイント制度を公開する', exact: true })).toBeVisible();
  await expect(page.getByText('ストーリーはまだありません')).toBeVisible();
  await expect(taskTitles(page)).toHaveCount(0);

  // 行のリンクは絞り込みを残して引き出しを開く
  await bar.getByRole('combobox', { name: 'エピック' }).selectOption({ label: 'エピックなし' });
  await expect(taskTitles(page)).toHaveCount(4);
  await page.getByRole('link', { name: '請求書を出す' }).click();
  await expect(page).toHaveURL(/\?epic=none&task=[0-9a-f-]{36}$/);
  await expect(page.getByRole('dialog', { name: '請求書を出す' })).toBeVisible();
  expect(await collect()).toEqual([]);
});

test('絞っているときに作ったタスクやストーリーが当たらなければ、絞り込みを外す操作つきのトーストで知らせる', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '絞り込みと作成のワークスペース');
  await addTaskRow(page, '自分のサブタスク');
  const bar = filterBar(page);
  // 空の行は題だけを送る（担当は付かない）ので、題の検索で絞る
  await bar.getByRole('searchbox', { name: 'タイトル・課題 ID で探す' }).fill('自分');
  await expect(page).toHaveURL(/\?q=%E8%87%AA%E5%88%86$/);

  // 当たるものは、読み直した木に出し、作ったことだけを知らせる（絞る前に作った知らせを消すため読み直す）
  await page.reload();
  const added = page.getByRole('status').filter({ hasText: 'バックログの末尾に足しました' });
  await expect(added).toHaveCount(0);
  await addTaskRow(page, '自分のもう1つ');
  await expect(taskTitles(page)).toHaveText(['自分のサブタスク', '自分のもう1つ']);
  await expect(added).toBeVisible();
  const notice = page.getByRole('status').filter({ hasText: '作りました。絞り込みに当たらないので表示していません' });
  await expect(notice).toHaveCount(0);

  // 当たらないタスクは出さず、「表示していません」の1つだけで知らせる（作った知らせは重ねない）
  await page.reload();
  const taskInput = await chooseTreeKind(page, 'サブタスク');
  await taskInput.fill('誰かのサブタスク');
  await taskInput.press('Enter');
  await expect(notice).toBeVisible();
  await expect(added).toHaveCount(0);
  await expect(taskTitles(page)).toHaveText(['自分のサブタスク', '自分のもう1つ']);

  // ストーリーも同じ（題に当たらず、配下も無いストーリーは当たらない）。前のトーストを消すため読み直す（絞り込みは残る）
  await page.reload();
  await expect(notice).toHaveCount(0);
  // 絞っている間も、木の末尾の空の行で作れる。当たらないので、木には出さずにトーストで知らせる
  const rootInput = await chooseTreeKind(page, 'ストーリー');
  await rootInput.fill('新しい目標');
  await rootInput.press('Enter');
  await expect(notice).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'ストーリーを作りました' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '新しい目標', exact: true })).toHaveCount(0);

  // トーストの「絞り込みを外す」で外すと、作ったものが出る
  await notice.getByRole('button', { name: '絞り込みを外す' }).click();
  await expect(notice).toHaveCount(0);
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
  await expect(taskTitles(page)).toHaveText(['自分のサブタスク', '自分のもう1つ', '誰かのサブタスク']);
  await expect(page.getByRole('link', { name: '新しい目標', exact: true })).toBeVisible();

  // 絞り込みは戻る操作の履歴を積まない。戻ると、絞り込みの手前（バックログ）ではなく、その前の画面（ワークスペースを作った管理の画面）へ戻る
  await page.goBack();
  await expect(page).toHaveURL(/\/aoba\/admin$/);
  expect(await collect()).toEqual([]);
});

test('絞っているときに、木に出ていないストーリーへ親を移すと、通った後に木を読み直して移した先の下に出す', async ({
  page,
}) => {
  const collect = await watchViolations(page);
  await createWorkspace(page, '絞り込みと親の移動のワークスペース');
  await create(page, 'ストーリーを作る', '配下の無い目標');
  await addTask(page, '自分のサブタスク', { assignee: 'ミナト' });
  await addTask(page, '自分の2つ目', { assignee: 'ミナト' });
  await filterBar(page).getByRole('combobox', { name: '担当' }).selectOption({ label: '自分' });
  await expect(page).toHaveURL(/\?assignee=me$/);
  // 配下に当たるタスクの無いストーリーは、担当で絞ると出ない
  await expect(page.getByRole('link', { name: '配下の無い目標', exact: true })).toHaveCount(0);

  // 親の候補には、木に出ていないストーリーも出る
  await chooseRowAction(page, '自分のサブタスク', '親を移す');
  const dialog = page.getByRole('dialog', { name: '「自分のサブタスク」の親を移す' });
  await dialog.getByLabel('移す先').selectOption({ label: '配下の無い目標' });
  // 移す要求を止めておき、通った後の読み直し（フォーカスを失っていれば見出しへ移す）より前の状態を確かめる
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await routeOperation(page, taskMove, { slug: 'aoba' }, async (call) => {
    await held;
    await call.passThrough();
  });
  const opener = rowMenuItem(page, '自分のサブタスク', '親を移す');
  await dialog.getByRole('button', { name: '移す' }).click();
  await expect(dialog).toBeHidden();
  // 件数の読み上げも、描かれる行（親なしの1行）と合う。読み直すまで 2 件のままにしない
  await expect(page.getByRole('status').filter({ hasText: '1 件に絞りました' })).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: '2 件に絞りました' })).toHaveCount(0);
  // 移した行は、木に出ていないストーリーの下へ移るので、読み直すまで画面から消え、ダイアログを開いた「親を移す」も無くなる。
  // 閉じたときに戻る先が無いので、Dialog が画面の見出しへフォーカスを移す
  await expect(opener).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeFocused();
  release();
  // 通った後に読み直すので、移した先のストーリーが当たるようになり、その下に出る。もう1つは親なしのまま
  await expect(page.getByRole('link', { name: '配下の無い目標', exact: true })).toBeVisible();
  await expect(taskTitles(page)).toHaveText(['自分のサブタスク', '自分の2つ目']);
  // 再読み込みしても同じ（サーバーに通っている）
  await page.reload();
  await expect(page.getByRole('link', { name: '配下の無い目標', exact: true })).toBeVisible();
  await expect(taskTitles(page)).toHaveText(['自分のサブタスク', '自分の2つ目']);
  expect(await collect()).toEqual([]);
});
