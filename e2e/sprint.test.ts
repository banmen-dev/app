// スプリントを始めて、スプリントの画面でカードを動かす流れ。
// リーダーは計画の画面から、ゴールの欄のあるダイアログでスプリントを始める。進行中は同時に1つで、2つ目は理由が出て始められない。
// スプリントの画面には列とカードが並び、カードは題から詳細の引き出しを開け、ボタンと Alt と矢印のキーで隣の列へ移し、列の中で並べ替えられる。
// 動かした位置は読み上げられ、読み直しても、別の画面でも同じで、列の移動は変更の履歴に残る。
// 最後の完了でない列から次の列へ送ると完了になり、完了の列のカードは「戻す」で完了の前の列へ戻る。完了の列には完成の定義が出る。
// 自分のワークスペースを作って動かす（ほかのファイルと並べて走るため、seed の行は書き換えない）。
// 空の状態は seed のあおば開発（進行中のスプリントが無い）を開くだけ。
// 終える流れは、リーダーが終了のダイアログで持ち越し先（次のスプリントかバックログ）とゴールの達成を選んで終え、計画の画面とバックログで移ったのを見る。
// 最終日を過ぎた知らせは、sprint-board と sprint-list の応答を差し替えて確かめる（開始は最終日が今日以降のスプリントにしか出来ないため）
import type { Page } from '@playwright/test';
import { sprintBoard, sprintClose, sprintList, taskColumnMove } from '../src/shared/operations/sprint/index.ts';
import { taskComplete, taskReopen } from '../src/shared/operations/task/index.ts';
import { workspaceInfo } from '../src/shared/operations/workspace/workspace.ts';
import { expect, test } from './fixtures.ts';
import {
  addTaskRow,
  chooseRowAction,
  createWorkspace,
  dragTo,
  rowMenuItem,
  rowMenuToggle,
  signIn,
  waitForResponses,
  waitForSettled,
  watchViolations,
  expectBoardHeading,
  openSprintPopover,
  sprintButton,
} from './helpers.ts';
import { failOperation, mockOperation, rewriteOperation, routeOperation } from './operations.ts';
import { OVERDUE_BOARD, OVERDUE_PLAN, SAMPLE_BOARD } from './sprint-fixture.ts';

test.use({ timezoneId: 'Asia/Tokyo' });

const AOBA_TEAM = '/aoba/w/019a0000-0000-7000-8000-000000000401';
const GOAL = '先方の運用担当が、付与の履歴を自分で追えるようにする';

async function createSprint(page: Page, startOn: string, name: string): Promise<void> {
  await page.getByRole('button', { name: 'スプリントを作る' }).click();
  const dialog = page.getByRole('dialog', { name: 'スプリントを作る' });
  await dialog.getByLabel('開始日').fill(startOn);
  await dialog.getByLabel('長さ（日）').fill('14');
  await dialog.getByLabel('名前（任意）').fill(name);
  await dialog.getByRole('button', { name: '作る' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lane-title', { hasText: name })).toBeVisible();
}

// 列の中のカードの題を、上から順に
const titlesIn = (page: Page, column: string) =>
  page.getByRole('region', { name: column, exact: true }).locator('.card-title');

test('リーダーはゴールを書いてスプリントを始め、2つ目は始められず、カードをボタンとキーで動かし、読み直しても同じ', async ({
  page,
  context,
  baseURL,
  browser,
}) => {
  // タスクを作ってから動かすまでを1本で確かめる長い流れ。ほかのファイルと並べて走ると既定の 30 秒を超えうる
  test.setTimeout(90_000);
  await signIn(context, baseURL, 'admin');
  const collect = await watchViolations(page);
  await createWorkspace(page, '出発の見張り番');

  // タスクを3件作る
  for (const title of ['A札', 'B札', 'C札']) await addTaskRow(page, title);

  // スプリントを2つ作り、先のスプリントに3件入れる
  await page.getByRole('link', { name: '計画' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '計画' })).toBeVisible();
  // 最終日が今日より前のスプリントは始められないので、遠い先の期間にする
  await createSprint(page, '2099-03-01', '第1回');
  await createSprint(page, '2099-03-15', '第2回');
  await page.getByRole('button', { name: 'バックログから入れる: スプリント「第1回」' }).click();
  const picker = page.getByRole('dialog', { name: 'スプリント「第1回」に入れる' });
  const list = picker.getByRole('group', { name: '入れるサブタスク' });
  for (const title of ['A札', 'B札', 'C札'])
    await list.getByRole('checkbox', { name: new RegExp(`^${title}`) }).check();
  await picker.getByRole('button', { name: '3 件入れる' }).click();
  await expect(picker).toBeHidden();
  await expect(page.locator('.lane').first().locator('.lane-row a')).toHaveText(['A札', 'B札', 'C札']);

  // 2つ目のスプリントの「始める」を開いておき、その間に別の画面で1つ目を始める
  await page.getByRole('button', { name: '始める: スプリント「第2回」' }).click();
  const secondDialog = page.getByRole('dialog', { name: 'スプリントを始める' });
  await expect(secondDialog).toContainText(
    'スプリント「第2回（3/15〜3/28）」を始めます。入っているサブタスクは 0 件、0 pt です。',
  );
  await expect(secondDialog.getByRole('alert')).toHaveCount(0);

  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByRole('button', { name: '始める: スプリント「第1回」' }).click();
  const firstDialog = other.getByRole('dialog', { name: 'スプリントを始める' });
  // 入っているタスクは3件、ポイントは未見積もり。始めることはできる
  await expect(firstDialog).toContainText(
    'スプリント「第1回（3/1〜3/14）」を始めます。入っているサブタスクは 3 件、0 pt です。',
  );
  await expect(firstDialog.locator('.callout.is-warn')).toHaveText('未見積もりが 3 件あります。始めることはできます。');
  // ゴールの欄は任意だが、長すぎれば断られる
  await firstDialog.getByLabel('スプリントゴール').fill('あ'.repeat(201));
  await firstDialog.getByRole('button', { name: '始める' }).click();
  await expect(firstDialog.getByRole('alert')).toHaveText('スプリントゴールは 200 字までです');
  await firstDialog.getByLabel('スプリントゴール').fill(GOAL);
  await firstDialog.getByRole('button', { name: '始める' }).click();
  await expect(firstDialog).toBeHidden();
  await expect(other.getByRole('status').filter({ hasText: 'スプリントを始めました' })).toBeVisible();
  // 計画の画面には、進行中の印とゴールが出て、「始める」は消える
  const firstLane = other.locator('.lane', { hasText: '第1回' });
  await expect(firstLane.locator('.chip.is-ok')).toHaveText('進行中');
  await expect(firstLane.locator('.lane-goal')).toContainText(GOAL);
  await expect(other.getByRole('button', { name: '始める: スプリント「第1回」' })).toHaveCount(0);
  // 押した「始める」は消えるので、フォーカスは始めたスプリントの見出しへ移る
  await expect(firstLane.locator('.lane-title')).toBeFocused();
  await other.close();

  // 開いておいたダイアログから始めようとすると、サーバーが進行中が既にあることを断り、理由がダイアログの中に出る
  await secondDialog.getByRole('button', { name: '始める' }).click();
  await expect(secondDialog.getByRole('alert')).toHaveText(
    '進行中のスプリントがあるので、始められません。終えてから始めてください',
  );
  await expect(secondDialog).toBeVisible();
  await expect(secondDialog.getByRole('button', { name: '始める' })).toHaveAttribute('aria-disabled', 'true');
  await secondDialog.getByRole('button', { name: 'やめる' }).click();
  await expect(secondDialog).toBeHidden();

  // 読み直した画面では、押す前から理由が出る
  await page.reload();
  await page.getByRole('button', { name: '始める: スプリント「第2回」' }).click();
  await expect(secondDialog.getByRole('alert')).toHaveText(
    '進行中のスプリントがあるので、始められません。終えてから始めてください',
  );
  await expect(secondDialog.getByRole('button', { name: '始める' })).toHaveAttribute('aria-disabled', 'true');
  await secondDialog.getByRole('button', { name: 'やめる' }).click();
  await expect(secondDialog).toBeHidden();
  await expect(page.locator('.lane', { hasText: '第1回' }).locator('.lane-goal')).toContainText(GOAL);

  // 左のメニューの「ボード」から、スプリントの画面を開く。帯のボタンはスプリントの名前、ゴールはボタンの小窓、列は列の順で完了が最後
  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  await expectBoardHeading(page, '第1回');
  await expect(page).toHaveTitle('ボード・第1回・出発の見張り番 - Banmen');
  await expect((await openSprintPopover(page)).locator('.popover-text')).toHaveText(GOAL);
  await page.keyboard.press('Escape');
  await expect(sprintButton(page)).toBeFocused();
  await expect(page.locator('.board-col-name')).toHaveText(['未着手', '作業中', 'レビュー', '完了']);
  await expect(titlesIn(page, '未着手')).toHaveText(['A札', 'B札', 'C札']);
  const card = (title: string) => page.getByRole('article', { name: title, exact: true });
  const status = (text: string | RegExp) => page.getByRole('status').filter({ hasText: text });
  // 送る移動は、A を右、B を次の列へ、B を上、B を下、B を上、C を右に2回の7件（端で押したものは送らない）
  const moved = waitForResponses(page, '/task-column-move', 7);

  // カードを選んで Alt と → で隣の列へ移す。移した先の位置が読み上げられ、フォーカスは同じカードに残る
  await card('A札').press('Alt+ArrowRight');
  await expect(status('「A札」を作業中の 1 番目に移しました（1 件中）')).toBeVisible();
  await expect(titlesIn(page, '作業中')).toHaveText(['A札']);
  await expect(titlesIn(page, '未着手')).toHaveText(['B札', 'C札']);
  await expect(card('A札')).toBeFocused();

  // 移す操作は「⋯」だけで、下の矢印の帯は無い。ほかのボタンは、カードの上で直す鉛筆とポイント・担当のチップ（#1499）。
  // 「⋯」のメニューでも同じ。移した先の末尾に入る
  await expect(page.locator('.card-moves')).toHaveCount(0);
  await expect(page.locator('.card .done-btn')).toHaveCount(0);
  await expect(card('B札').getByRole('button')).toHaveCount(4);
  for (const name of ['タイトルを直す: B札', 'ポイント: 未設定', '担当: 未設定', '操作: B札']) {
    await expect(card('B札').getByRole('button', { name, exact: true })).toHaveCount(1);
  }
  await chooseRowAction(page, 'B札', '次の列へ');
  await expect(status('「B札」を作業中の 2 番目に移しました（2 件中）')).toBeVisible();
  // 列をまたいでカードが作り直されても、フォーカスは同じカードの「⋯」に残る
  await expect(rowMenuToggle(page, 'B札')).toBeFocused();
  await expect(titlesIn(page, '作業中')).toHaveText(['A札', 'B札']);

  // 列の中の並べ替え。Alt と ↑ で1つ上、端では動かさず、端であることを読み上げる
  await card('B札').press('Alt+ArrowUp');
  await expect(status('「B札」を作業中の 1 番目に移しました（2 件中）')).toBeVisible();
  await expect(titlesIn(page, '作業中')).toHaveText(['B札', 'A札']);
  await card('B札').press('Alt+ArrowUp');
  await expect(status('いちばん上です')).toBeVisible();
  await card('A札').press('Alt+ArrowDown');
  await expect(status('いちばん下です')).toBeVisible();
  await chooseRowAction(page, 'B札', '下へ');
  await expect(titlesIn(page, '作業中')).toHaveText(['A札', 'B札']);
  // 動かした後も、フォーカスは同じカードの「⋯」に残る
  await expect(rowMenuToggle(page, 'B札')).toBeFocused();
  await chooseRowAction(page, 'B札', '上へ');
  await expect(titlesIn(page, '作業中')).toHaveText(['B札', 'A札']);

  // 最後の完了でない列から先（完了の列）へ Alt と → で送ると、完了にする（task-column-move では移さない）
  await card('C札').press('Alt+ArrowRight');
  await card('C札').press('Alt+ArrowRight');
  await expect(titlesIn(page, 'レビュー')).toHaveText(['C札']);
  // その列の「次の列へ」は完了にするので、メニューの項目の名前もそう言う。動かし方の案内にも添える
  const completeNext = rowMenuItem(page, 'C札', '完了の列へ（完了にする）');
  await expect(completeNext).toHaveAttribute('aria-disabled', 'false');
  await expect(rowMenuItem(page, 'C札', '次の列へ')).toHaveCount(0);
  await expect(page.locator('#sprint-board-key-hint')).toContainText(
    '完了の列の手前の列から次へ送ると、完了になります。',
  );
  await expect(rowMenuItem(page, 'B札', '前の列へ')).toHaveAttribute('aria-disabled', 'false');
  await expect(rowMenuItem(page, 'A札', '前の列へ')).toHaveAttribute('aria-disabled', 'false');
  // 先頭の列のカードは、前の列へは動かせない
  await expect(rowMenuItem(page, 'B札', '上へ')).toHaveAttribute('aria-disabled', 'true');
  await moved;
  await card('C札').press('Alt+ArrowRight');
  await expect(status('サブタスクを完了にしました')).toBeVisible();
  await expect(titlesIn(page, '完了')).toHaveText(['C札']);
  await expect(titlesIn(page, 'レビュー')).toHaveText([]);
  await expect(titlesIn(page, '完了').filter({ hasText: 'C札' })).toBeFocused();
  // 完了の列のカードは、Alt と ← で戻せる。戻すと完了の前の列（レビュー）へ戻り、フォーカスはそのカードへ移る
  await card('C札').focus();
  await page.keyboard.down('Alt');
  await page.keyboard.down('ArrowLeft');
  await expect(status('「C札」の完了を戻し、レビューへ移しました')).toBeVisible();
  await expect(titlesIn(page, 'レビュー')).toHaveText(['C札']);
  await expect(titlesIn(page, '完了')).toHaveText([]);
  await expect(card('C札')).toBeFocused();
  // 完了カードから始めた左キーを保持したまま、戻った未完了カードへ反復が届いても列を送らない
  await card('C札').dispatchEvent('keydown', { key: 'ArrowLeft', altKey: true, repeat: true, bubbles: true });
  await expect(titlesIn(page, 'レビュー')).toHaveText(['C札']);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('Alt');
  await expect(page.getByRole('button', { name: '完了を戻す: C札' })).toHaveCount(0);

  // 読み直しても、別の画面でも、同じ列と順
  await page.reload();
  await expect(titlesIn(page, '未着手')).toHaveText([]);
  await expect(titlesIn(page, '作業中')).toHaveText(['B札', 'A札']);
  await expect(titlesIn(page, 'レビュー')).toHaveText(['C札']);
  const elsewhere = await browser.newContext({ baseURL });
  await signIn(elsewhere, baseURL, 'admin');
  const otherPage = await elsewhere.newPage();
  await otherPage.goto(page.url());
  await expect(otherPage.locator('.board-col-name')).toHaveText(['未着手', '作業中', 'レビュー', '完了']);
  await expect(titlesIn(otherPage, '作業中')).toHaveText(['B札', 'A札']);
  await expect(titlesIn(otherPage, 'レビュー')).toHaveText(['C札']);
  await elsewhere.close();

  // カードの題から詳細の引き出しが開き、列の移動が変更の履歴に残る（並べ替えは残らない）。閉じると題のリンクへフォーカスが戻る
  await titlesIn(page, '作業中').filter({ hasText: 'A札' }).click();
  const drawer = page.getByRole('dialog', { name: 'A札' });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/\/board\?task=/);
  await drawer.getByRole('tab', { name: '変更の履歴' }).click();
  const history = drawer.getByRole('tabpanel', { name: '変更の履歴' });
  await expect(history.getByText('未着手 → 作業中')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(titlesIn(page, '作業中').filter({ hasText: 'A札' })).toBeFocused();

  // カードのメニューからの完了は task-complete を呼ぶだけ。完了の列のカードは完了の印と「⋯」を持ち、戻す文字のボタンを持たない
  await chooseRowAction(page, 'C札', '完了の列へ（完了にする）');
  await expect(status('サブタスクを完了にしました')).toBeVisible();
  await expect(titlesIn(page, '完了')).toHaveText(['C札']);
  await expect(titlesIn(page, 'レビュー')).toHaveText([]);
  await expect(titlesIn(page, '完了').filter({ hasText: 'C札' })).toBeFocused();
  await expect(
    page.getByRole('region', { name: '完了', exact: true }).getByRole('img', { name: 'C札: 完了' }),
  ).toBeVisible();
  await expect(card('C札').locator('.link-btn')).toHaveCount(0);
  await expect(rowMenuToggle(page, 'C札')).toBeAttached();
  await expect(page.getByRole('article', { name: 'C札' })).toHaveCount(1);
  // 完了と戻しは、詳細の引き出しの変更の履歴に残る
  await titlesIn(page, '完了').filter({ hasText: 'C札' }).click();
  const doneDrawer = page.getByRole('dialog', { name: 'C札' });
  await doneDrawer.getByRole('tab', { name: '変更の履歴' }).click();
  const doneHistory = doneDrawer.getByRole('tabpanel', { name: '変更の履歴' });
  await expect(doneHistory.getByText('完了を戻した')).toHaveCount(1);
  await expect(doneHistory.getByText('完了 → レビュー')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(doneDrawer).toBeHidden();

  const problems = await collect();
  // 進行中が既にある開始の断り（409）は、ブラウザがコンソールに出す。それ以外の違反とエラーは無い
  expect(problems.filter((problem) => !problem.includes('status of 409'))).toEqual([]);
});

test('動かすのが断られたら理由を知らせて読み直し、カードは元の列に戻る', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '断られる見張り番');
  await addTaskRow(page, 'D札');
  await page.getByRole('link', { name: '計画' }).click();
  await createSprint(page, '2099-04-05', '第1回');
  await page.getByRole('button', { name: 'バックログから入れる: スプリント「第1回」' }).click();
  const picker = page.getByRole('dialog', { name: 'スプリント「第1回」に入れる' });
  await picker.getByRole('group', { name: '入れるサブタスク' }).getByRole('checkbox', { name: /^D札/ }).check();
  await picker.getByRole('button', { name: '1 件入れる' }).click();
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: '始める: スプリント「第1回」' }).click();
  const dialog = page.getByRole('dialog', { name: 'スプリントを始める' });
  // ゴールを書かずに始められる。ゴールの貼り紙は出ない
  await dialog.getByRole('button', { name: '始める' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lane-goal')).toHaveCount(0);

  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  await expectBoardHeading(page, '第1回');
  await expect((await openSprintPopover(page)).locator('.popover-label')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // サーバーが「もう進行中ではない」と断った。トーストで理由を知らせ、読み直して元の列に戻る
  const unroute = await failOperation(page, taskColumnMove, { slug: 'aoba' }, 409, 'conflict', {
    details: { reason: 'not_active' },
  });
  await page.getByRole('article', { name: 'D札', exact: true }).press('Alt+ArrowRight');
  await expect(
    page.getByRole('status').filter({ hasText: 'このスプリントはもう進行中ではありません。一覧を読み直します' }),
  ).toBeVisible();
  await expect(titlesIn(page, '未着手')).toHaveText(['D札']);
  await expect(titlesIn(page, '作業中')).toHaveText([]);
  await unroute();
});

test('最終日がワークスペースの今日より前のスプリントは始められず、理由がダイアログに出る', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  const collect = await watchViolations(page);
  await createWorkspace(page, '過ぎた見張り番');
  await page.getByRole('link', { name: '計画' }).click();
  await createSprint(page, '2020-01-06', '過去の回');
  await page.getByRole('button', { name: '始める: スプリント「過去の回」' }).click();
  const dialog = page.getByRole('dialog', { name: 'スプリントを始める' });
  await dialog.getByRole('button', { name: '始める' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'このスプリントは最終日を過ぎているので、始められません。期間を直すか、削除して作り直してください',
  );
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'やめる' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lane .chip.is-ok')).toHaveCount(0);
  const problems = await collect();
  expect(problems.filter((problem) => !problem.includes('status of 409'))).toEqual([]);
});

test('進行中のスプリントが無いときの空の状態は、リーダーと一般のメンバーで文が違う', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'member');
  await page.goto(`${AOBA_TEAM}/board`);
  await expect(page.getByRole('heading', { level: 1, name: 'ボード' })).toBeVisible();
  await expect(page.getByText('進行中のスプリントはありません')).toBeVisible();
  await expect(page.getByText('スプリントを作って始めるのは', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'バックログを開く' })).toBeVisible();
  await expect(page.getByRole('link', { name: '計画を開く' })).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, baseURL, 'admin');
  await page.goto(`${AOBA_TEAM}/board`);
  await expect(page.getByText('進行中のスプリントはありません')).toBeVisible();
  await expect(page.getByText('計画の画面でスプリントを作り', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: '計画を開く' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '計画' })).toBeVisible();
});

test('スクラムの言葉でも、スプリントを始めて、列とカードを動かし、次の列へで完了にして戻せる。完了の列に完成の定義が出る', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, 'スクラムの見張り番');
  // 完成の定義を書いておく
  await page.getByRole('link', { name: '設定', exact: true }).click();
  await page.getByRole('textbox', { name: 'Markdown' }).fill('- レビューを1人以上が通した');
  await page.getByRole('region', { name: '完成の定義', exact: true }).getByRole('button', { name: '保存する' }).click();
  await expect(page.getByRole('status').filter({ hasText: '完成の定義を保存しました' })).toBeVisible();
  await page.getByRole('link', { name: 'バックログ', exact: true }).click();
  await addTaskRow(page, 'E札');
  await page.getByRole('link', { name: '計画' }).click();
  await page.getByRole('button', { name: 'スプリントを作る' }).click();
  const sprintDialog = page.getByRole('dialog', { name: 'スプリントを作る' });
  await sprintDialog.getByLabel('開始日').fill('2099-05-03');
  await sprintDialog.getByLabel('長さ（日）').fill('7');
  await sprintDialog.getByRole('button', { name: '作る' }).click();
  await expect(sprintDialog).toBeHidden();
  await page.getByRole('button', { name: /^バックログから入れる/ }).click();
  const picker = page.getByRole('dialog', { name: /に入れる$/ });
  await picker.getByRole('group', { name: '入れるサブタスク' }).getByRole('checkbox', { name: /^E札/ }).check();
  await picker.getByRole('button', { name: '1 件入れる' }).click();
  await expect(picker).toBeHidden();

  await page.getByRole('button', { name: /^始める/ }).click();
  const dialog = page.getByRole('dialog', { name: 'スプリントを始める' });
  await dialog.getByLabel('スプリントゴール').fill('ログインを作り直す');
  await dialog.getByRole('button', { name: '始める' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'スプリントを始めました' })).toBeVisible();

  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  await expect(page.locator('.board-col-name')).toHaveText(['未着手', '作業中', 'レビュー', '完了']);
  await page.getByRole('article', { name: 'E札', exact: true }).press('Alt+ArrowRight');
  await expect(
    page.getByRole('status').filter({ hasText: '「E札」を作業中の 1 番目に移しました（1 件中）' }),
  ).toBeVisible();
  await expect(rowMenuItem(page, 'E札', '前の列へ')).toHaveAttribute('aria-disabled', 'false');

  // 完了の列には、完成の定義を畳んで出す。開くまで本文を描かない
  const doneColumn = page.getByRole('region', { name: '完了', exact: true });
  const dod = doneColumn.locator('details.dod');
  await expect(dod.locator('summary')).toHaveText('完成の定義');
  await expect(dod.locator('.doc-box')).toHaveCount(0);
  await dod.locator('summary').click();
  await expect(dod.getByRole('listitem')).toHaveText(['レビューを1人以上が通した']);
  // ほかの列には出さない
  await expect(page.locator('details.dod')).toHaveCount(1);

  // 最後の完了でない列の「次の列へ」は、完了にする
  await chooseRowAction(page, 'E札', '次の列へ');
  await expect(titlesIn(page, 'レビュー')).toHaveText(['E札']);
  await chooseRowAction(page, 'E札', '完了の列へ（完了にする）');
  await expect(page.getByRole('status').filter({ hasText: 'サブタスクを完了にしました' })).toBeVisible();
  await expect(titlesIn(page, '完了')).toHaveText(['E札']);
  // 戻すと、完了の前の列へ戻る
  await chooseRowAction(page, 'E札', '前の列へ（完了を戻す）');
  await expect(page.getByRole('status').filter({ hasText: '「E札」の完了を戻し、レビューへ移しました' })).toBeVisible();
  await expect(titlesIn(page, 'レビュー')).toHaveText(['E札']);
  await expect(titlesIn(page, '完了')).toHaveText([]);
  await expect(page.getByRole('article', { name: 'E札', exact: true })).toBeFocused();

  // Alt + → の押しっぱなしの自動の繰り返しでは、完了にしない。続けて押した移動は送られ、完了は送られていない
  const completes: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('task-complete')) completes.push(request.url());
  });
  await page
    .getByRole('article', { name: 'E札', exact: true })
    .dispatchEvent('keydown', { key: 'ArrowRight', altKey: true, repeat: true, bubbles: true });
  await page.getByRole('article', { name: 'E札', exact: true }).press('Alt+ArrowLeft');
  await expect(
    page.getByRole('status').filter({ hasText: '「E札」を作業中の 1 番目に移しました（1 件中）' }),
  ).toBeVisible();
  await expect(titlesIn(page, '作業中')).toHaveText(['E札']);
  expect(completes).toEqual([]);
});

test('戻すのが断られたら理由を知らせて読み直す', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
  await page.goto(`${AOBA_TEAM}/board`);
  const unroute = await failOperation(page, taskReopen, { slug: 'aoba' }, 409, 'conflict', {
    details: { reason: 'sprint_closed' },
  });
  // 読み込みで行が動いている間に押すと、Playwright が押し直す前にスクロールし、画面の位置が実行ごとに変わる（#354、#491）
  const reopen = rowMenuToggle(page, '付与の履歴を返す API を作る');
  await expect(reopen).toBeVisible();
  await waitForSettled(page);
  await chooseRowAction(page, '付与の履歴を返す API を作る', '前の列へ（完了を戻す）');
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: '終了したスプリントの中で完了したサブタスクは戻せません。一覧を読み直します' }),
  ).toBeVisible();
  // 読み直した画面（差し替えた応答）では、カードは完了の列に残る
  await expect(titlesIn(page, '完了')).toHaveText(['付与の履歴を返す API を作る']);
  await unroute();
});

test('カードの「⋯」の端の項目は選べず、選んでも開いたまま何も送らず、開いたまま Alt と矢印を押してもカードは動かない', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'member');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('task-column-move') || request.url().includes('task-complete')) {
      sent.push(request.url());
    }
  });
  await page.goto(`${AOBA_TEAM}/board`);
  const first = '管理画面にポイント履歴の一覧を出す';
  const last = '障害時の連絡手順を書く';
  const only = 'ポイント付与のバッチを作る';
  await expect(page.getByRole('article', { name: only, exact: true })).toBeVisible();
  await waitForSettled(page);
  const disabled = async (title: string, label: string) =>
    (await rowMenuItem(page, title, label).getAttribute('aria-disabled')) === 'true';
  // 先頭の列の先頭のカードは、前の列と上へ動かせない。末尾のカードは下へ動かせない。1枚だけの列のカードは上下に動かせない
  expect([
    await disabled(first, '前の列へ'),
    await disabled(first, '上へ'),
    await disabled(first, '下へ'),
    await disabled(first, '次の列へ'),
  ]).toEqual([true, true, false, false]);
  expect([await disabled(last, '前の列へ'), await disabled(last, '上へ'), await disabled(last, '下へ')]).toEqual([
    true,
    false,
    true,
  ]);
  expect([await disabled(only, '前の列へ'), await disabled(only, '上へ'), await disabled(only, '下へ')]).toEqual([
    false,
    true,
    true,
  ]);

  // 端の項目を選んでも、何も送らず、メニューは開いたまま
  const toggle = rowMenuToggle(page, first);
  await toggle.click();
  await rowMenuItem(page, first, '上へ').click({ force: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // 開いたまま Alt と矢印を押しても、カードは動かず、ブラウザの既定（Alt と ← → の戻る、進む）も起きない。
  // Svelte のイベントは上位でまとめて受けるので、要素に付けたリスナーは RowMenu の処理より先に走る。
  // キャプチャ段階でイベントそのものを控え、押し終えてから defaultPrevented を読む（Alt だけの keydown は数えない）
  await page.evaluate(() => {
    const seen: KeyboardEvent[] = [];
    (window as unknown as { __keys: KeyboardEvent[] }).__keys = seen;
    addEventListener(
      'keydown',
      (event) => {
        if (event.key.startsWith('Arrow')) seen.push(event);
      },
      true,
    );
  });
  const urlBefore = page.url();
  for (const key of ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+ArrowDown']) await page.keyboard.press(key);
  expect(
    await page.evaluate(() =>
      (window as unknown as { __keys: KeyboardEvent[] }).__keys.map((event) => [event.key, event.defaultPrevented]),
    ),
  ).toEqual([
    ['ArrowLeft', true],
    ['ArrowRight', true],
    ['ArrowDown', true],
  ]);
  expect(page.url()).toBe(urlBefore);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(titlesIn(page, '未着手')).toHaveText([first, last]);
  await expect(titlesIn(page, '作業中')).toHaveText([only]);
  expect(sent).toEqual([]);
});

test('カードの動かし方の案内は「⋯」のメニューを指す', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
  await page.goto(`${AOBA_TEAM}/board`);
  await expect(page.locator('#sprint-board-key-hint')).toContainText('カードの「⋯」のメニューでも同じです。');
  await expect(page.locator('#sprint-board-key-hint')).not.toContainText('カードの下のボタン');
});

test('カードが1枚も無いあいだだけ、列とカードの領域そのものに Tab で止まれる', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  const region = page.getByRole('region', { name: 'スプリント「第14回」の列とカード' });
  const emptyBoard = {
    ...SAMPLE_BOARD,
    columns: SAMPLE_BOARD.columns.map((column) => ({ ...column, tasks: [] })),
  };
  const unroute = await mockOperation(page, sprintBoard, { slug: 'aoba' }, emptyBoard);
  await page.goto(`${AOBA_TEAM}/board`);
  await expect(region).toHaveAttribute('tabindex', '0');

  // カードがあれば、カードが止まる先になるので、領域には止まらない
  await unroute();
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
  await page.reload();
  await expect(page.getByRole('article', { name: 'ポイント付与のバッチを作る' })).toBeVisible();
  await expect(region).not.toHaveAttribute('tabindex');
});

test('選んだカードは題を名前に、ポイントと担当と動かし方を説明に読み上げる', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
  await page.goto(`${AOBA_TEAM}/board`);
  const assigned = page.getByRole('article', { name: 'ポイント付与のバッチを作る', exact: true });
  await expect(assigned).toHaveAccessibleDescription(/3.*担当はミナト.*Alt と ← → で隣の列/);
  const unassigned = page.getByRole('article', { name: '障害時の連絡手順を書く', exact: true });
  await expect(unassigned).toHaveAccessibleDescription(/未見積もり.*担当なし/);
});

test('リーダーはスプリントを終え、終わらなかったタスクを次のスプリントへ、次はバックログへ持ち越し、移ったのを見る', async ({
  page,
  context,
  baseURL,
}) => {
  // タスクを作ってから2回終えるまでを1本で確かめる長い流れ
  test.setTimeout(120_000);
  await signIn(context, baseURL, 'admin');
  await createWorkspace(page, '帰還の見張り番');
  for (const title of ['A札', 'B札', 'C札']) await addTaskRow(page, title);

  await page.getByRole('link', { name: '計画' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '計画' })).toBeVisible();
  // 最終日が今日より前のスプリントは始められないので、遠い先の期間にする
  await createSprint(page, '2099-03-01', '第1回');
  await createSprint(page, '2099-03-15', '第2回');
  await page.getByRole('button', { name: 'バックログから入れる: スプリント「第1回」' }).click();
  const picker = page.getByRole('dialog', { name: 'スプリント「第1回」に入れる' });
  const list = picker.getByRole('group', { name: '入れるサブタスク' });
  for (const title of ['A札', 'B札', 'C札'])
    await list.getByRole('checkbox', { name: new RegExp(`^${title}`) }).check();
  await picker.getByRole('button', { name: '3 件入れる' }).click();
  await expect(picker).toBeHidden();

  // 第1回をゴールを書いて始め、スプリントの画面で A札 を完了にする
  await page.getByRole('button', { name: '始める: スプリント「第1回」' }).click();
  const startDialog = page.getByRole('dialog', { name: 'スプリントを始める' });
  await startDialog.getByLabel('スプリントゴール').fill(GOAL);
  await startDialog.getByRole('button', { name: '始める' }).click();
  await expect(startDialog).toBeHidden();
  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  await expectBoardHeading(page, '第1回');
  // 最終日の前なので、期限切れの知らせも、ボタンの警告の印もない
  await expect(page.locator('.callout.is-warn')).toHaveCount(0);
  await expect(sprintButton(page)).not.toHaveClass(/is-warn/);
  await titlesIn(page, '未着手').filter({ hasText: 'A札' }).click();
  const taskDrawer = page.getByRole('dialog', { name: 'A札' });
  await taskDrawer.locator('.done-bar').getByRole('button', { name: '完了にする', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'サブタスクを完了にしました' })).toBeVisible();
  // トーストは詳細の再読込より先に出る。完了処理の終端（印へのフォーカス）を待ってから閉じる
  await expect(taskDrawer.locator('.done-bar').getByRole('img', { name: '完了', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(taskDrawer).toBeHidden();
  await expect(titlesIn(page, '完了')).toHaveText(['A札']);

  // 終える。未完了の2件の行き先は、既定が次のスプリント（第2回）で、バックログへ戻すことも選べる。ゴールがあるので達成を聞く（既定は達成した）
  await (
    await openSprintPopover(page)
  )
    .locator('.popover-actions')
    .getByRole('button', { name: /^終える: / })
    .click();
  const closeDialog = page.getByRole('dialog', { name: 'スプリントを終える' });
  await expect(closeDialog).toContainText(
    'スプリント「第1回（3/1〜3/14）」を終えます。終えたスプリントの期間と中身は、あとから変えられません。',
  );
  const carry = closeDialog.getByRole('radiogroup', { name: '終わらなかったサブタスク 2 件の行き先' });
  await expect(carry.getByRole('radio')).toHaveCount(2);
  await expect(carry.getByRole('radio', { name: /^スプリント「第2回（3\/15〜3\/28）」へ持ち越す/ })).toBeChecked();
  await expect(carry.getByRole('radio', { name: /^バックログへ戻す/ })).not.toBeChecked();
  // 読み込みが終わったら、フォーカスは選ばれている行き先へ移る（開いた直後の主ボタンから）
  await expect(carry.getByRole('radio', { name: /^スプリント「第2回（3\/15〜3\/28）」へ持ち越す/ })).toBeFocused();
  const goal = closeDialog.getByRole('radiogroup', { name: 'スプリントゴールは達成できましたか' });
  await expect(closeDialog.locator('.props-note')).toHaveText(GOAL);
  await expect(goal.getByRole('radio', { name: '達成した' })).toBeChecked();
  await closeDialog.getByRole('button', { name: '終える', exact: true }).click();
  await expect(closeDialog).toBeHidden();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'スプリント「第1回」を終えました。サブタスク 2 件をスプリント「第2回」へ持ち越しました' }),
  ).toBeVisible();
  // 進行中のスプリントが無い表示に戻り、フォーカスは見出しへ移る
  await expect(page.getByRole('heading', { level: 1, name: 'ボード', exact: true })).toBeFocused();
  await expect(page.getByText('進行中のスプリントはありません')).toBeVisible();

  // 計画の画面では、終えた第1回は並ばず、持ち越した2件は第2回に元の順で入っている。完了した A札 は入らない
  await page.getByRole('link', { name: '計画', exact: true }).click();
  await expect(page.locator('.lane-title', { hasText: '第2回' })).toBeVisible();
  await expect(page.locator('.lane')).toHaveCount(1);
  await expect(page.locator('.lane', { hasText: '第2回' }).locator('.lane-row a')).toHaveText(['B札', 'C札']);

  // 第2回をゴールなしで始め、スプリントの画面で終える。持ち越し先のスプリントが無いので、バックログへ戻すだけを出し、達成は聞かない
  await page.getByRole('button', { name: '始める: スプリント「第2回」' }).click();
  await startDialog.getByRole('button', { name: '始める' }).click();
  await expect(startDialog).toBeHidden();
  await page.getByRole('link', { name: 'ボード', exact: true }).click();
  await expectBoardHeading(page, '第2回');
  await expect(titlesIn(page, '未着手')).toHaveText(['B札', 'C札']);
  await (
    await openSprintPopover(page)
  )
    .locator('.popover-actions')
    .getByRole('button', { name: /^終える: / })
    .click();
  await expect(closeDialog).toBeVisible();
  const backlogOnly = closeDialog.getByRole('radiogroup', { name: '終わらなかったサブタスク 2 件の行き先' });
  await expect(backlogOnly.getByRole('radio')).toHaveCount(1);
  await expect(backlogOnly.getByRole('radio', { name: /^バックログへ戻す/ })).toBeChecked();
  await expect(backlogOnly.getByRole('radio', { name: /^バックログへ戻す/ })).toBeFocused();
  await expect(closeDialog).toContainText('持ち越せるスプリントがありません。バックログへ戻します。');
  await expect(closeDialog.getByRole('radiogroup', { name: 'スプリントゴールは達成できましたか' })).toHaveCount(0);
  await closeDialog.getByRole('button', { name: '終える', exact: true }).click();
  await expect(closeDialog).toBeHidden();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'スプリント「第2回」を終えました。サブタスク 2 件をバックログへ戻しました' }),
  ).toBeVisible();

  // 計画の画面には先のスプリントが無くなる（終えたスプリントがあるので、題は「先のスプリントはありません」）。バックログでは2件がどのスプリントにも入っていない
  await page.getByRole('link', { name: '計画', exact: true }).click();
  await expect(page.getByText('先のスプリントはありません')).toBeVisible();
  await page.getByRole('link', { name: 'バックログ', exact: true }).click();
  for (const title of ['B札', 'C札']) {
    const entry = page.locator('.entry', { hasText: title });
    await expect(entry).toBeVisible();
    await expect(entry).not.toContainText('第2回');
  }
});

test('最終日を過ぎた進行中のスプリントには終えるのを促す知らせが出て、終えられるのはリーダーだけ', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, OVERDUE_BOARD);
  await mockOperation(page, sprintList, { slug: 'aoba' }, OVERDUE_PLAN);
  const notice = page.locator('.callout.is-warn');
  const text = 'スプリント「第14回」は最終日（10/26）を過ぎています。';

  // ボードの画面。スプリントのボタンに警告の印を付け、小窓の先頭に知らせ、リーダーには「終える」を添える
  await page.goto(`${AOBA_TEAM}/board`);
  await expect(sprintButton(page)).toHaveAccessibleName('スプリントの情報: 第14回 期限切れ（最終日を過ぎています）');
  await expect(sprintButton(page)).toHaveClass(/is-warn/);
  await expect(notice).toHaveCount(0);
  const popover = await openSprintPopover(page);
  await expect(popover.locator('.callout.is-warn')).toContainText(
    `${text}終わらなかったサブタスクの行き先を決めて、終えてください。`,
  );
  // 知らせの「終える」から、小窓の操作と同じダイアログを開く。持ち越し先は最終日より後に始まる第15回
  await popover.locator('.callout.is-warn').getByRole('button', { name: '終える: スプリント「第14回」' }).click();
  await expect(popover).toBeHidden();
  const dialog = page.getByRole('dialog', { name: 'スプリントを終える' });
  const carry = dialog.getByRole('radiogroup', { name: '終わらなかったサブタスク 2 件の行き先' });
  await expect(carry.getByRole('radio', { name: /^スプリント「第15回（10\/27〜11\/9）」へ持ち越す/ })).toBeChecked();
  // 別の画面で先に終えられていたら、理由を知らせてダイアログを閉じ、読み直す
  const unroute = await failOperation(page, sprintClose, { slug: 'aoba' }, 409, 'conflict', {
    details: { reason: 'not_active' },
  });
  await dialog.getByRole('button', { name: '終える', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'このスプリントは進行中ではありません（もう終わっています）。読み直します' }),
  ).toBeVisible();
  await unroute();

  // 計画の画面。進行中のスプリントのレーンに同じ知らせが出る。先のスプリントには出ない
  await page.goto(`${AOBA_TEAM}/plan`);
  const lane = page.locator('.lane.is-active');
  await expect(lane.locator('.callout.is-warn')).toContainText(text);
  await expect(page.locator('.callout.is-warn')).toHaveCount(1);
  await lane.getByRole('button', { name: '終える: スプリント「第14回」' }).click();
  await expect(dialog).toBeVisible();
  await expect(carry).toBeVisible();
  await dialog.getByRole('button', { name: 'やめる' }).click();
  await expect(dialog).toBeHidden();
});

test('終了のダイアログは、読み込めなければ「終える」を押せず、もう一度試すで読み直せる', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, OVERDUE_BOARD);
  const unroute = await failOperation(page, sprintList, { slug: 'aoba' }, 500, 'internal');
  await page.goto(`${AOBA_TEAM}/board`);
  await (
    await openSprintPopover(page)
  )
    .locator('.callout.is-warn')
    .getByRole('button', { name: '終える: スプリント「第14回」' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'スプリントを終える' });
  await expect(dialog.getByRole('alert')).toContainText('スプリントの状態を読み込めませんでした');
  const submit = dialog.getByRole('button', { name: '終える', exact: true });
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  // 押しても送らない
  let closes = 0;
  page.on('request', (request) => {
    if (request.url().includes('sprint-close')) closes++;
  });
  // aria-disabled の要素は、Playwright が押せない状態として待つので、force で押す
  await submit.click({ force: true });
  expect(closes).toBe(0);

  await unroute();
  await mockOperation(page, sprintList, { slug: 'aoba' }, OVERDUE_PLAN);
  await dialog.getByRole('button', { name: 'もう一度試す' }).click();
  const first = dialog.getByRole('radio', { name: /^スプリント「第15回（10\/27〜11\/9）」へ持ち越す/ });
  await expect(first).toBeChecked();
  await expect(first).toBeFocused();
  await expect(submit).toHaveAttribute('aria-disabled', 'false');
});

test('最終日を過ぎた知らせは、リーダーでない人には終える人を伝えるだけで、最終日の前には出ない', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'member');
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, OVERDUE_BOARD);
  await mockOperation(page, sprintList, { slug: 'aoba' }, OVERDUE_PLAN);
  await page.goto(`${AOBA_TEAM}/board`);
  await expect(sprintButton(page)).toHaveClass(/is-warn/);
  await expect((await openSprintPopover(page)).locator('.callout.is-warn')).toContainText(
    'スプリント「第14回」は最終日（10/26）を過ぎています。終えるのはリーダーです。',
  );
  await expect(page.getByRole('button', { name: /^終える/ })).toHaveCount(0);
  await page.goto(`${AOBA_TEAM}/plan`);
  await expect(page.locator('.lane.is-active .callout.is-warn')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^終える/ })).toHaveCount(0);

  // 最終日の前（today が最終日と同じ日）には出ない
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, { ...OVERDUE_BOARD, today: SAMPLE_BOARD.sprint!.end_on });
  await page.goto(`${AOBA_TEAM}/board`);
  await expectBoardHeading(page, '第14回');
  await expect(sprintButton(page)).not.toHaveClass(/is-warn/);
  await expect((await openSprintPopover(page)).locator('.callout.is-warn')).toHaveCount(0);
});

// カードのドラッグ。カード全体をつかむので、押す場所は題のリンク（ボタンの上からは始めない）。
// 4つの列が並ぶ幅を確保する（列の幅は 232px 以上で、足りないと .board-wrap の中で横に送られ、離す場所が画面の外になりうる）
test.describe('カードのドラッグ', () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  // 完了・未完了のカードを、題のリンクから探す
  const cardOf = (page: Page, title: string) =>
    page.locator('.card').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  const grabOf = (page: Page, title: string) => cardOf(page, title).locator('.card-title');
  const columnOf = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
  const headOf = (page: Page, name: string) => columnOf(page, name).locator('.board-col-head');
  const statusOf = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

  test('カードをドラッグして、列の中で並べ替え、隣でない列へ移し、完了の列へ落として完了にし、落とし直して戻す', async ({
    page,
    context,
    baseURL,
  }) => {
    // タスクを作ってから動かすまでを1本で確かめる長い流れ
    test.setTimeout(120_000);
    await signIn(context, baseURL, 'admin');
    const collect = await watchViolations(page);
    await createWorkspace(page, '落とす見張り番');
    for (const title of ['A札', 'B札', 'C札']) await addTaskRow(page, title);
    await page.getByRole('link', { name: '計画' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '計画' })).toBeVisible();
    await createSprint(page, '2099-06-07', '第1回');
    await page.getByRole('button', { name: 'バックログから入れる: スプリント「第1回」' }).click();
    const picker = page.getByRole('dialog', { name: 'スプリント「第1回」に入れる' });
    for (const title of ['A札', 'B札', 'C札'])
      await picker
        .getByRole('group', { name: '入れるサブタスク' })
        .getByRole('checkbox', { name: new RegExp(`^${title}`) })
        .check();
    await picker.getByRole('button', { name: '3 件入れる' }).click();
    await expect(picker).toBeHidden();
    await page.getByRole('button', { name: '始める: スプリント「第1回」' }).click();
    const start = page.getByRole('dialog', { name: 'スプリントを始める' });
    await start.getByRole('button', { name: '始める' }).click();
    await expect(start).toBeHidden();

    await page.getByRole('link', { name: 'ボード', exact: true }).click();
    await expect(page.locator('.board-col-name')).toHaveText(['未着手', '作業中', 'レビュー', '完了']);
    await expect(titlesIn(page, '未着手')).toHaveText(['A札', 'B札', 'C札']);
    // つかめるカードは draggable で、題のリンクはリンクの既定のドラッグを止めてある
    await expect(cardOf(page, 'A札')).toHaveAttribute('draggable', 'true');
    await expect(grabOf(page, 'A札')).toHaveAttribute('draggable', 'false');
    // 送る移動は、A をレビューへ、C を B の前へ、B をレビューの A の後ろへ、完了から戻した C をレビューの A の前への4件。
    // 完了にするのは task-complete
    const moved = waitForResponses(page, '/task-column-move', 4);

    // 隣でない列の頭に離すと、その列の末尾に入る。重ねている間は列を囲み、つかんだカードは元の位置で薄くなる
    await dragTo(page, grabOf(page, 'A札'), headOf(page, 'レビュー'), 'middle', async () => {
      await expect(columnOf(page, 'レビュー')).toHaveAttribute('data-drop', 'into');
      await expect(cardOf(page, 'A札')).toHaveClass(/is-dragging/);
    });
    await expect(titlesIn(page, 'レビュー')).toHaveText(['A札']);
    await expect(titlesIn(page, '未着手')).toHaveText(['B札', 'C札']);
    await expect(statusOf(page, '「A札」をレビューの 1 番目に移しました（1 件中）')).toBeAttached();
    await expect(cardOf(page, 'A札')).toHaveClass(/is-dropped/);
    await expect(page.locator('[data-drop]')).toHaveCount(0);

    // 列の中の並べ替え。カードの上半分に重ねると前の線が出て、そのカードの前に入る
    await dragTo(page, grabOf(page, 'C札'), cardOf(page, 'B札'), 'top', async () => {
      await expect(cardOf(page, 'B札')).toHaveAttribute('data-drop', 'before');
      await expect(page.locator('.board-col[data-drop]')).toHaveCount(0);
    });
    await expect(titlesIn(page, '未着手')).toHaveText(['C札', 'B札']);
    await expect(statusOf(page, '「C札」を未着手の 1 番目に移しました（2 件中）')).toBeAttached();

    // 元と同じ位置には何も示さず、送らない（C の前は、今の位置）
    await dragTo(page, grabOf(page, 'C札'), cardOf(page, 'C札'), 'top', async () => {
      await expect(page.locator('[data-drop]')).toHaveCount(0);
    });
    await expect(titlesIn(page, '未着手')).toHaveText(['C札', 'B札']);

    // 別の列のカードの下半分に重ねると後ろの線が出て、そのカードの後ろに入る
    await dragTo(page, grabOf(page, 'B札'), cardOf(page, 'A札'), 'bottom', async () => {
      await expect(cardOf(page, 'A札')).toHaveAttribute('data-drop', 'after');
    });
    await expect(titlesIn(page, 'レビュー')).toHaveText(['A札', 'B札']);
    await expect(titlesIn(page, '未着手')).toHaveText(['C札']);
    await expect(statusOf(page, '「B札」をレビューの 2 番目に移しました（2 件中）')).toBeAttached();

    // 完了の列は、どこに重ねても列を囲む（位置の線は出さない）。離すと完了になる
    await dragTo(page, grabOf(page, 'C札'), headOf(page, '完了'), 'middle', async () => {
      await expect(columnOf(page, '完了')).toHaveAttribute('data-drop', 'into');
      await expect(page.locator('.card[data-drop]')).toHaveCount(0);
    });
    await expect(statusOf(page, 'サブタスクを完了にしました')).toBeVisible();
    await expect(titlesIn(page, '完了')).toHaveText(['C札']);
    await expect(titlesIn(page, '未着手')).toHaveText([]);
    await expect(cardOf(page, 'C札')).toHaveClass(/is-dropped/);

    // 完了の列の中への落とし直しは、何も示さず、何も起きない
    await dragTo(page, grabOf(page, 'C札'), headOf(page, '完了'), 'middle', async () => {
      await expect(page.locator('[data-drop]')).toHaveCount(0);
    });
    await expect(titlesIn(page, '完了')).toHaveText(['C札']);

    // 完了の列から落とすと、完了を戻してから、落とした列と位置へ移す
    await dragTo(page, grabOf(page, 'C札'), cardOf(page, 'A札'), 'top', async () => {
      await expect(cardOf(page, 'A札')).toHaveAttribute('data-drop', 'before');
    });
    await expect(titlesIn(page, 'レビュー')).toHaveText(['C札', 'A札', 'B札']);
    await expect(titlesIn(page, '完了')).toHaveText([]);
    // 戻した列と落とした列が食い違うので、戻したトーストは出さず、最後の位置の読み上げだけにする
    await expect(statusOf(page, '「C札」をレビューの 1 番目に移しました（3 件中）')).toBeAttached();
    await expect(statusOf(page, '完了を戻し')).toHaveCount(0);
    await moved;

    // 読み直しても同じ並び
    await page.reload();
    await expect(titlesIn(page, '未着手')).toHaveText([]);
    await expect(titlesIn(page, '作業中')).toHaveText([]);
    await expect(titlesIn(page, 'レビュー')).toHaveText(['C札', 'A札', 'B札']);
    await expect(titlesIn(page, '完了')).toHaveText([]);
    await page.mouse.move(0, 0);
    expect(await collect()).toEqual([]);
  });

  test('動かすのが断られたら、理由を知らせて元の位置に戻る', async ({ page, context, baseURL }) => {
    await signIn(context, baseURL, 'member');
    await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
    await page.goto(`${AOBA_TEAM}/board`);
    const title = 'ポイント付与のバッチを作る';
    const unroute = await failOperation(page, taskColumnMove, { slug: 'aoba' }, 409, 'conflict', {
      details: { reason: 'not_active' },
    });
    await expect(grabOf(page, title)).toBeVisible();
    await waitForSettled(page);
    const reloaded = page.waitForResponse((response) => response.url().includes('sprint-board'));
    await dragTo(page, grabOf(page, title), headOf(page, 'レビュー'), 'middle');
    await expect(statusOf(page, 'このスプリントはもう進行中ではありません。一覧を読み直します')).toBeVisible();
    // 読み直し（差し替えた応答）を待ってから確かめる。読み直す前の「元の列」を見て通らないように
    await reloaded;
    await waitForSettled(page);
    // 読み直した画面（差し替えた応答）では、カードは元の列に戻る
    await expect(titlesIn(page, '作業中')).toHaveText([title]);
    await expect(titlesIn(page, 'レビュー')).toHaveText([]);
    await unroute();
    await page.mouse.move(0, 0);
    await expect(page.locator('.toasts:visible .toast')).toHaveCount(0, { timeout: 12_000 });
  });

  for (const failReload of [false, true]) {
    test(`戻せないカードの拒否は送信中の移動を待って読み直す${failReload ? '。読めなければ失敗を画面に残す' : ''}`, async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(context, baseURL, 'member');
      const events: string[] = [];
      const done = SAMPLE_BOARD.columns.find((column) => column.is_done)!.tasks[0]!;
      const moving = SAMPLE_BOARD.columns[0]!.tasks[0]!;
      const lockedBoard = {
        ...SAMPLE_BOARD,
        columns: SAMPLE_BOARD.columns.map((column) =>
          column.is_done ? { ...column, tasks: column.tasks.map((task) => ({ ...task, reopenable: false })) } : column,
        ),
      };
      await routeOperation(page, sprintBoard, { slug: 'aoba' }, async (call) => {
        events.push('board');
        if (failReload && events.length > 1) await call.fail(500, 'internal');
        else await call.fulfill(lockedBoard);
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started!: () => void;
      const sent = new Promise<void>((resolve) => {
        started = resolve;
      });
      await routeOperation(page, taskColumnMove, { slug: 'aoba' }, async (call) => {
        events.push('move-start');
        started();
        await gate;
        events.push('move-released');
        await call.fulfill({ task_id: call.input.task_id, column_id: call.input.column_id });
      });
      await page.goto(`${AOBA_TEAM}/board`);
      await cardOf(page, moving.title).press('Alt+ArrowRight');
      await sent;
      try {
        await cardOf(page, done.title).press('Alt+ArrowLeft');
        await expect(statusOf(page, '完了した課題の下のサブタスクは戻せません。')).toBeVisible();
      } finally {
        release();
      }
      await expect.poll(() => events).toEqual(['board', 'move-start', 'move-released', 'board']);
      if (failReload) await expect(page.locator('[data-task-reload-note]')).toBeVisible();
      else await expect(titlesIn(page, '完了')).toHaveText([done.title]);
    });
  }

  test('完了を戻すのが断られたら、列の移動は送らず、理由を知らせる。戻せないカードも試せ、送らずに理由を知らせる', async ({
    page,
    context,
    baseURL,
  }) => {
    // drag/キー/メニューごとに前の8秒の拒否通知が消えるのを待ち、通知の空振りを防ぐ
    test.setTimeout(90_000);
    await signIn(context, baseURL, 'member');
    const locked = 'ストーリーが完了したカード';
    const done = SAMPLE_BOARD.columns.find((column) => column.is_done)!;
    await mockOperation(
      page,
      sprintBoard,
      { slug: 'aoba' },
      {
        ...SAMPLE_BOARD,
        columns: SAMPLE_BOARD.columns.map((column) =>
          column.is_done
            ? {
                ...column,
                tasks: [
                  ...column.tasks,
                  { ...column.tasks[0]!, id: '019a0000-0000-7000-8000-00000000f205', title: locked, reopenable: false },
                ],
              }
            : column,
        ),
      },
    );
    await page.goto(`${AOBA_TEAM}/board`);
    const title = done.tasks[0]!.title;
    const reviewToggle = page.getByRole('button', { name: 'レビューの開閉', exact: true });
    await reviewToggle.click();
    await expect(reviewToggle).toHaveAttribute('aria-expanded', 'false');
    // 完了したストーリーの下もつかめ、試したときに理由を知らせる
    await expect(cardOf(page, locked)).toHaveCount(1);
    await expect(cardOf(page, locked)).toHaveAttribute('draggable', 'true');
    await expect(cardOf(page, locked)).toHaveCSS('cursor', 'not-allowed');
    await expect(cardOf(page, title)).toHaveAttribute('draggable', 'true');

    const columnMoves: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('task-column-move')) columnMoves.push(request.url());
    });
    const reopenRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('task-reopen')) reopenRequests.push(request.url());
    });
    const blockedReason = statusOf(
      page,
      '完了した課題の下のサブタスクは戻せません。先に課題の完了を取り消してください。一覧を読み直します',
    );
    await dragTo(page, grabOf(page, locked), headOf(page, 'レビュー'), 'middle');
    await expect(blockedReason).toBeVisible();
    await expect(blockedReason).toHaveCount(1);
    await waitForSettled(page);
    await page.mouse.move(0, 0);
    await expect(blockedReason).toHaveCount(0, { timeout: 12_000 });
    await cardOf(page, locked).focus();
    await cardOf(page, locked).dispatchEvent('keydown', {
      key: 'ArrowLeft',
      altKey: true,
      repeat: true,
      bubbles: true,
    });
    await expect(blockedReason).toHaveCount(0);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(blockedReason).toBeVisible();
    await expect(blockedReason).toHaveCount(1);
    await waitForSettled(page);
    await expect(blockedReason).toHaveCount(0, { timeout: 12_000 });
    await chooseRowAction(page, locked, '前の列へ（完了を戻す）');
    await expect(blockedReason).toBeVisible();
    await expect(blockedReason).toHaveCount(1);
    await waitForSettled(page);
    await expect(titlesIn(page, '完了')).toHaveText([title, locked]);
    expect(reopenRequests).toEqual([]);
    await expect(reviewToggle).toHaveAttribute('aria-expanded', 'false');
    expect(columnMoves).toEqual([]);
    const unroute = await failOperation(page, taskReopen, { slug: 'aoba' }, 409, 'conflict', {
      details: { reason: 'sprint_closed' },
    });
    await waitForSettled(page);
    const reloaded = page.waitForResponse((response) => response.url().includes('sprint-board'));
    await dragTo(page, grabOf(page, title), headOf(page, 'レビュー'), 'middle');
    await expect(
      statusOf(page, '終了したスプリントの中で完了したサブタスクは戻せません。一覧を読み直します'),
    ).toBeVisible();
    // 読み直しを待ってから確かめる。読み直す前の画面を見て通らないように
    await reloaded;
    await waitForSettled(page);
    await expect(titlesIn(page, '完了')).toHaveText([title, locked]);
    await expect(titlesIn(page, 'レビュー')).toHaveText([]);
    expect(columnMoves).toEqual([]);
    await unroute();
    await page.mouse.move(0, 0);
    await expect(page.locator('.toasts:visible .toast')).toHaveCount(0, { timeout: 12_000 });
  });

  test('完了の列へ落とした直後に別のカードを落としても、続けて積んだ移動は捨てられずに送られる', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL, 'member');
    await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
    const completing = 'ポイント付与のバッチを作る';
    const moving = '管理画面にポイント履歴の一覧を出す';
    const completingId = SAMPLE_BOARD.columns[1]!.tasks[0]!.id;
    // 完了の応答を遅らせ、返る前に2枚目を落とす。完了が列の途中で読み直すと、続けて積んだ移動は送られずに捨てられていた
    const unrouteComplete = await routeOperation(page, taskComplete, { slug: 'aoba' }, async (call) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await call.fulfill({
        task_id: completingId,
        completed_at: '2026-10-20T00:00:00.000Z',
        left_sprint: false,
      });
    });
    const unrouteMove = await mockOperation(page, taskColumnMove, { slug: 'aoba' }, { task_id: 'x', column_id: 'y' });
    const columnMoves: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('task-column-move')) columnMoves.push(request.url());
    });
    await page.goto(`${AOBA_TEAM}/board`);
    await expect(grabOf(page, completing)).toBeVisible();
    await waitForSettled(page);

    await dragTo(page, grabOf(page, completing), headOf(page, '完了'), 'middle');
    await dragTo(page, grabOf(page, moving), headOf(page, 'レビュー'), 'middle');
    await expect.poll(() => columnMoves.length).toBe(1);
    await expect(statusOf(page, 'サブタスクを完了にしました')).toBeVisible();
    // 捨てたことの知らせは出ない
    await expect(statusOf(page, '動かしている間に一覧が読み直されたため')).toHaveCount(0);
    await unrouteComplete();
    await unrouteMove();
  });

  for (const via of ['キー', 'メニュー'] as const) {
    test(`ドラッグの戻しが送信待ちの同じ完了カードは、${via}で重ねて戻さず理由を知らせる`, async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(context, baseURL, 'member');
      await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
      const done = SAMPLE_BOARD.columns.find((column) => column.is_done)!.tasks[0]!;
      const moving = SAMPLE_BOARD.columns[0]!.tasks[0]!;
      const events: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await routeOperation(page, taskColumnMove, { slug: 'aoba' }, async (call) => {
        if (call.input.task_id === moving.id) {
          events.push('move-start');
          await gate;
          events.push('move-released');
        } else events.push('reopen-move');
        await call.fulfill({ task_id: call.input.task_id, column_id: call.input.column_id });
      });
      await routeOperation(page, taskReopen, { slug: 'aoba' }, async (call) => {
        events.push('reopen');
        await call.fulfill({
          task_id: done.id,
          sprint_id: SAMPLE_BOARD.sprint!.id,
          column_id: SAMPLE_BOARD.columns[2]!.id,
        });
      });
      await page.goto(`${AOBA_TEAM}/board`);
      await waitForSettled(page);
      await cardOf(page, moving.title).press('Alt+ArrowRight');
      await expect.poll(() => events).toEqual(['move-start']);
      try {
        await dragTo(page, grabOf(page, done.title), headOf(page, '作業中'), 'middle');
        // 経路ごとに新しい画面から始める。別経路の通知の残りでは成功しない。
        await expect(
          page.getByText('完了を戻しています。終わってからもう一度試してください。', { exact: true }),
        ).toHaveCount(0);
        if (via === 'キー') await cardOf(page, done.title).press('Alt+ArrowLeft');
        else await chooseRowAction(page, done.title, '前の列へ（完了を戻す）');
        await expect(
          page.getByText('完了を戻しています。終わってからもう一度試してください。', { exact: true }),
        ).toBeAttached();
      } finally {
        release();
      }
      await expect.poll(() => events).toEqual(['move-start', 'move-released', 'reopen', 'reopen-move']);
      await waitForSettled(page);
      expect(events).toEqual(['move-start', 'move-released', 'reopen', 'reopen-move']);
    });
  }

  test('完了から落として戻しが通っても、列の移動が断られたら理由を知らせる。戻したトーストは出さない', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL, 'member');
    await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
    const done = SAMPLE_BOARD.columns.find((column) => column.is_done)!.tasks[0]!;
    const reopenColumn = SAMPLE_BOARD.columns[2]!.id;
    const unrouteReopen = await mockOperation(
      page,
      taskReopen,
      { slug: 'aoba' },
      { task_id: done.id, sprint_id: SAMPLE_BOARD.sprint!.id, column_id: reopenColumn },
    );
    const unrouteMove = await failOperation(page, taskColumnMove, { slug: 'aoba' }, 409, 'conflict', {
      details: { reason: 'changed' },
    });
    await page.goto(`${AOBA_TEAM}/board`);
    await expect(grabOf(page, done.title)).toBeVisible();
    await waitForSettled(page);
    const reloaded = page.waitForResponse((response) => response.url().includes('sprint-board'));
    await dragTo(page, grabOf(page, done.title), headOf(page, '作業中'), 'middle');
    await expect(statusOf(page, 'ほかの画面で変わったため、移せませんでした。一覧を読み直します')).toBeVisible();
    await reloaded;
    await waitForSettled(page);
    await expect(statusOf(page, '完了を戻し')).toHaveCount(0);
    await unrouteReopen();
    await unrouteMove();
    await page.mouse.move(0, 0);
    await expect(page.locator('.toasts:visible .toast')).toHaveCount(0, { timeout: 12_000 });
  });

  test('別の画面で先に完了にされていたとき（409 の conflict）も、落とした完了として扱い、読み直す', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, baseURL, 'member');
    await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
    const title = 'ポイント付与のバッチを作る';
    const unroute = await failOperation(page, taskComplete, { slug: 'aoba' }, 409, 'conflict');
    await page.goto(`${AOBA_TEAM}/board`);
    await expect(grabOf(page, title)).toBeVisible();
    await waitForSettled(page);
    const reloaded = page.waitForResponse((response) => response.url().includes('sprint-board'));
    await dragTo(page, grabOf(page, title), headOf(page, '完了'), 'middle');
    await expect(statusOf(page, 'このサブタスクは、すでに完了です')).toBeVisible();
    // 列が空になった後に読み直す
    await reloaded;
    await waitForSettled(page);
    await unroute();
    await page.mouse.move(0, 0);
    await expect(page.locator('.toasts:visible .toast')).toHaveCount(0, { timeout: 12_000 });
  });
});

for (const [name, label] of [
  ['スプリント 12', 'スプリント 12'],
  ['新年の仕上げ', '新年の仕上げ'],
  [null, '10/13〜10/26'],
] as const) {
  test(`帯のボタンとタブの題名には名前をそのまま出す: ${name ?? '名前なし'}`, async ({ page, context, baseURL }) => {
    await signIn(context, baseURL, 'admin');
    await mockOperation(
      page,
      sprintBoard,
      { slug: 'aoba' },
      {
        ...SAMPLE_BOARD,
        sprint: { ...SAMPLE_BOARD.sprint!, name },
      },
    );
    await mockOperation(
      page,
      sprintList,
      { slug: 'aoba' },
      {
        ...OVERDUE_PLAN,
        // ボードと一覧へ同じスプリントを明示的に渡す。fixture 同士の ID の一致には頼らない。
        sprints: [{ ...SAMPLE_BOARD.sprint!, name, tasks: [], stories: [] }, ...OVERDUE_PLAN.sprints.slice(1)],
      },
    );
    await page.goto(`${AOBA_TEAM}/board`);
    await expectBoardHeading(page, label, { unnamed: name === null });
    await expect(page).toHaveTitle(`ボード・${label}・受託開発チーム - Banmen`);
    await (await openSprintPopover(page)).getByRole('button', { name: '延長する', exact: true }).click();
    const extend = page.getByRole('dialog', { name: 'スプリントを延ばす' });
    await expect(extend.getByRole('paragraph').first()).toHaveText(name === null ? label : `${label}（10/13〜10/26）`);
  });
}

test('名前なしの開始・削除・終了では、文中に期間を一度だけ出す', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  const plan = { ...OVERDUE_PLAN, sprints: OVERDUE_PLAN.sprints.map((sprint) => ({ ...sprint, name: null })) };
  await mockOperation(page, sprintList, { slug: 'aoba' }, plan);
  await mockOperation(
    page,
    sprintBoard,
    { slug: 'aoba' },
    { ...SAMPLE_BOARD, sprint: { ...SAMPLE_BOARD.sprint!, name: null } },
  );
  await page.goto(`${AOBA_TEAM}/plan`);
  await page.getByRole('button', { name: '始める: スプリント「10/27〜11/9」', exact: true }).click();
  const start = page.getByRole('dialog', { name: 'スプリントを始める' });
  await expect(
    start.getByText('スプリント「10/27〜11/9」を始めます。入っているサブタスクは 0 件、0 pt です。', { exact: true }),
  ).toBeVisible();
  await start.getByRole('button', { name: 'やめる' }).click();
  await page.getByRole('button', { name: '削除する: スプリント「10/27〜11/9」', exact: true }).click();
  const remove = page.getByRole('dialog', { name: 'スプリントを削除する' });
  await expect(
    remove.getByText('スプリント「10/27〜11/9」を削除します。削除したものは画面から消え、この版では戻せません。', {
      exact: true,
    }),
  ).toBeVisible();
  await remove.getByRole('button', { name: 'やめる' }).click();
  await page.goto(`${AOBA_TEAM}/board`);
  await expectBoardHeading(page, '10/13〜10/26', { unnamed: true });
  await (
    await openSprintPopover(page)
  )
    .locator('.popover-actions')
    .getByRole('button', { name: /^終える: / })
    .click();
  const close = page.getByRole('dialog', { name: 'スプリントを終える' });
  await expect(close.getByRole('radio', { name: /^スプリント「10\/27〜11\/9」へ持ち越す/ })).toBeVisible();
  await expect(
    close.getByText('スプリント「10/13〜10/26」を終えます。終えたスプリントの期間と中身は、あとから変えられません。', {
      exact: true,
    }),
  ).toBeVisible();
});

test.describe('390px の指の画面のカード', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const closed of [false, true]) {
    test(`メンバーの${closed ? '読み取り専用' : '書き込める'}カードには完了の丸がなく、操作メニューは${closed ? '出ない' : '使える'}`, async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(context, baseURL, 'member');
      await mockOperation(page, sprintBoard, { slug: 'aoba' }, SAMPLE_BOARD);
      if (closed) {
        await rewriteOperation(page, workspaceInfo, { slug: 'aoba' }, (output) => ({
          ...output,
          closed_at: '2026-10-20T00:00:00.000Z',
        }));
      }
      await page.goto(`${AOBA_TEAM}/board`);
      await expect(page.locator('.card')).toHaveCount(4);
      // 完了カードを含め4枚。書き込める場合はメニューの描画を待ち、初期の読み取り専用状態で不存在を確かめない
      await expect(page.locator('.card .row-menu-btn')).toHaveCount(closed ? 0 : 4);
      const title = SAMPLE_BOARD.columns[0]!.tasks[0]!.title;
      if (!closed) await expect(rowMenuToggle(page, title)).toBeVisible();
      await expect(page.locator('.card .done-btn')).toHaveCount(0);
      await expect(page.locator('.card').getByRole('button', { name: /^完了にする: / })).toHaveCount(0);
      if (!closed) {
        await rowMenuToggle(page, title).tap();
        await expect(page.getByRole('menu', { name: `操作: ${title}`, exact: true })).toBeVisible();
      }
    });
  }

  test('題のタップで詳細が開き、完了の丸はなく、完了印と完了カードの44pxの「⋯」が見える', async ({
    page,
    context,
    baseURL,
  }) => {
    // ワークスペースと実在タスクの準備も行うため、CIの並行実行でも待てる時間を取る
    test.setTimeout(90_000);
    await signIn(context, baseURL, 'admin');
    await createWorkspace(page, '指でカードを選ぶ');
    const task = SAMPLE_BOARD.columns.find((column) => !column.is_done && column.tasks.length > 0)!.tasks[0]!;
    await addTaskRow(page, task.title);
    const workspacePath = new URL(page.url()).pathname;
    const taskId = await page.getByRole('link', { name: task.title, exact: true }).getAttribute('data-task-id');
    expect(taskId).not.toBeNull();
    await mockOperation(
      page,
      sprintBoard,
      { slug: 'aoba' },
      {
        ...SAMPLE_BOARD,
        columns: SAMPLE_BOARD.columns.map((column) => ({
          ...column,
          tasks: column.tasks.map((card) => (card.id === task.id ? { ...card, id: taskId! } : card)),
        })),
      },
    );
    await page.goto(`${workspacePath}/board`);
    await expect(page.locator('.card')).not.toHaveCount(0);
    await expect(page.locator('.card .done-btn')).toHaveCount(0);
    const card = page.getByRole('article', { name: task.title, exact: true });
    const menu = rowMenuToggle(page, task.title);
    await expect(menu).toBeVisible();
    const titleBox = await card.locator('.card-title').boundingBox();
    const menuBox = await menu.boundingBox();
    const cardBox = await card.boundingBox();
    expect(titleBox!.height).toBeGreaterThanOrEqual(44);
    expect(menuBox!.width).toBeGreaterThanOrEqual(44);
    expect(menuBox!.height).toBeGreaterThanOrEqual(44);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
    await menu.tap();
    await expect(page.getByRole('menu', { name: `操作: ${task.title}` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: `操作: ${task.title}`, includeHidden: true })).toBeHidden();
    await card.locator('.card-title').tap();
    const drawer = page.getByRole('dialog', { name: task.title, exact: true });
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`task=${taskId}`));
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    const done = SAMPLE_BOARD.columns.find((column) => column.is_done)!.tasks[0]!;
    const doneMark = page.getByRole('img', { name: `${done.title}: 完了`, exact: true });
    await doneMark.scrollIntoViewIfNeeded();
    await expect(doneMark).toBeVisible();
    const reopen = rowMenuToggle(page, done.title);
    await reopen.scrollIntoViewIfNeeded();
    await expect(reopen).toBeVisible();
    const reopenBox = await reopen.boundingBox();
    expect(reopenBox!.width).toBeGreaterThanOrEqual(44);
    expect(reopenBox!.height).toBeGreaterThanOrEqual(44);
    await reopen.tap();
    await expect(page.getByRole('menuitem', { name: '前の列へ（完了を戻す）', exact: true })).toBeVisible();
  });
});

test('進み具合は完了ポイントと経過日数を1本の棒で示し、完了へのドラッグで更新する', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  const board = structuredClone(SAMPLE_BOARD);
  await routeOperation(page, sprintBoard, { slug: 'aoba' }, async (call) => {
    await call.fulfill(board);
  });
  await routeOperation(page, taskComplete, { slug: 'aoba' }, async (call) => {
    const task = board.columns[0].tasks.shift()!;
    expect(call.input.task_id).toBe(task.id);
    board.columns.at(-1)!.tasks.push({ ...task, completed_at: '2026-10-20T09:00:00.000Z', reopenable: true });
    await call.fulfill({
      task_id: task.id,
      completed_at: '2026-10-20T09:00:00.000Z',
      left_sprint: false,
    });
  });
  await page.goto(`${AOBA_TEAM}/board`);
  // 進み具合は、道具の帯のスプリントのボタンの小窓に出す（#1498）
  await openSprintPopover(page);
  const gauge = page.locator('.progress-bar');
  await expect(page.locator('.progress-num')).toHaveText('完了 2 / 10 pt（20%）');
  await expect(gauge).toHaveAccessibleName('完了 2 / 10 pt（20%）、経過 8 / 14 日（57%）');
  await expect(page.locator('.progress-remaining')).toHaveText('残り 7 日');
  await expect(page.locator('.progress-legend')).toHaveText('経過 8 / 14 日（57%）');
  await expect(page.locator('.progress-fill')).not.toHaveCSS('width', '0px');
  await expect(page.locator('.progress-marker')).toHaveAttribute('style', /left: 57\.142/);
  await page.keyboard.press('Escape');
  await expect(gauge).toHaveCount(0);
  await dragTo(
    page,
    page.getByRole('link', { name: '管理画面にポイント履歴の一覧を出す', exact: true }),
    page.getByRole('region', { name: '完了', exact: true }).locator('.board-col-head'),
    'middle',
  );
  await openSprintPopover(page);
  await expect(page.locator('.progress-num')).toHaveText('完了 7 / 10 pt（70%）');
  await expect(gauge).toHaveAccessibleName('完了 7 / 10 pt（70%）、経過 8 / 14 日（57%）');
  await expect(page.locator('.progress-fill')).toHaveAttribute('style', /width: 70%/);
});

test('0ポイントの進み具合は完了割合を出さず、390pxでも枠内に収まる', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  const board = structuredClone(SAMPLE_BOARD);
  for (const column of board.columns) for (const task of column.tasks) task.points = null;
  await mockOperation(page, sprintBoard, { slug: 'aoba' }, board);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${AOBA_TEAM}/board`);
  await openSprintPopover(page);
  await expect(page.locator('.progress-num')).toHaveText('完了 0 / 0 pt');
  await expect(page.locator('.progress-bar')).toHaveAccessibleName('完了 0 / 0 pt、経過 8 / 14 日（57%）');
  await expect(page.locator('.progress-fill')).toHaveCSS('width', '0px');
  const box = await page.locator('.progress-summary').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  for (const child of await page
    .locator(
      '.progress-summary .progress-num, .progress-summary .progress-legend, .progress-summary .progress-remaining',
    )
    .all()) {
    const childBox = await child.boundingBox();
    expect(childBox).not.toBeNull();
    expect(childBox!.x).toBeGreaterThanOrEqual(box!.x);
    expect(childBox!.x + childBox!.width).toBeLessThanOrEqual(box!.x + box!.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
