// ワークスペースの設定の画面（区分とリポジトリ）と、木の行のチップと引き出しでの使い方。
// seed のセッション（seed/sessions.ts）の Cookie で開く。行を足すテストは、自分で作ったワークスペースで行う（seed の行は他の e2e も読むため）
import type { Page } from '@playwright/test';
import { categoryRepositoryList } from '../src/shared/operations/definition/index.ts';
import { workspacePointRateList, workspacePointRateSet } from '../src/shared/operations/workspace/index.ts';
import { expect, test } from './fixtures.ts';
import { failOperation, routeOperation } from './operations.ts';
import {
  addStoryRow,
  addTaskRow,
  createWorkspace,
  dragTo,
  signIn,
  waitForResponses,
  watchViolations,
} from './helpers.ts';

const SEED_CLIENT_WORKSPACE = '/aoba/w/019a0000-0000-7000-8000-000000000401';

async function openSettings(page: Page): Promise<void> {
  // 「マイプロフィール」の項目にも当たらないよう、全体が「設定」の項目だけを選ぶ
  await page.locator('.route-tab', { hasText: /^\s*設定\s*$/ }).click();
  await expect(page).toHaveURL(/\/aoba\/w\/[0-9a-f-]{36}\/settings$/);
  await expect(page.getByRole('heading', { level: 1, name: '設定' })).toBeVisible();
}

async function addDefinition(page: Page, kind: '区分' | 'リポジトリ', name: string): Promise<void> {
  await page.getByLabel(`新しい${kind}の名前`).fill(name);
  await page.getByRole('button', { name: `${kind}を足す` }).click();
  await expect(page.getByRole('list', { name: `${kind}の一覧` }).getByText(name, { exact: true })).toBeVisible();
}

test.describe('リーダー（あおば開発のミナト）', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'admin');
  });

  test('月替わりの拒否と、保存後の読み直しの失敗から再試行できる', async ({ page }) => {
    const scope = { slug: 'aoba' };
    const current = { effective_month: '2026-10', hours_per_point: 4 };
    const scheduled = { effective_month: '2026-12', hours_per_point: 6 };
    let state: 'initial' | 'month-started' | 'failed' | 'ready' = 'initial';
    await routeOperation(page, workspacePointRateList, scope, (call) =>
      state === 'failed'
        ? call.fail(500, 'internal')
        : call.fulfill({
            current_month: state === 'initial' ? '2026-10' : '2026-11',
            next_month: state === 'initial' ? '2026-11' : '2026-12',
            current,
            history: state === 'ready' ? [scheduled, current] : [current],
          }),
    );
    await routeOperation(page, workspacePointRateSet, scope, (call) => {
      if (state === 'initial') {
        expect(call.input.effective_month).toBe('2026-11');
        state = 'month-started';
        return call.fail(409, 'conflict', { details: { reason: 'point_rate_month_started' } });
      }
      expect(call.input).toMatchObject(scheduled);
      state = 'failed';
      return call.fulfill(scheduled);
    });
    await page.goto(SEED_CLIENT_WORKSPACE + '/settings');
    const section = page.getByRole('region', { name: 'ポイントの換算' });
    const month = section.getByLabel('適用を始める月', { exact: true });
    const hours = section.getByLabel('1 ポイントあたり（時間）');
    const save = section.getByRole('button', { name: '換算比率を保存する' });
    await expect(month).toHaveValue('2026-11');
    await hours.fill('6');
    await save.click();
    await expect(section.getByRole('alert')).toContainText('2026-12 以降');
    await expect(month).toHaveValue('2026-11');
    await expect(month).toBeFocused();

    await month.fill(scheduled.effective_month);
    await save.click();
    await expect(section.getByRole('alert')).toHaveText('換算比率を読み込めませんでした。');
    await expect(section.getByText('前回の確認時は 1 ポイントあたり 4 時間でした。')).toBeVisible();
    await expect(section.getByRole('row', { name: /2026-12/ })).toContainText('6 時間');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    const retry = section.getByRole('button', { name: 'もう一度試す' });
    await expect(retry).toBeFocused();
    await retry.click();
    await expect(section.getByText('まだ読み込めませんでした')).toBeVisible();

    state = 'ready';
    await retry.click();
    await expect(section.getByText('現在は 1 ポイントあたり 4 時間です。')).toBeFocused();
    await expect(section.getByText('換算比率を保存しました。')).toBeVisible();
    await hours.fill('8');
    await hours.clear();
    await expect(section.getByText('換算比率を保存しました。')).not.toBeVisible();
    await page.locator('.route-tab', { hasText: /^\s*バックログ\s*$/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  });

  test('区分とリポジトリを足す → 行のチップでリポジトリと区分を選ぶ → 木に区分とリポジトリが出る → 区分を消すと行から外れる', async ({
    page,
  }) => {
    const collect = await watchViolations(page);
    await createWorkspace(page, '設定ワークスペース');
    await openSettings(page);
    await expect(page).toHaveTitle('設定・設定ワークスペース - Banmen');
    await expect(page.locator('.route-tab[aria-current="page"]')).toHaveText('設定');

    // 空のうちは案内を出す
    await expect(page.getByText('まだ区分がありません')).toBeVisible();
    await expect(page.getByText('まだリポジトリがありません')).toBeVisible();

    await addDefinition(page, '区分', '保守');
    await addDefinition(page, '区分', '追加案件');
    await addDefinition(page, 'リポジトリ', 'point-api');
    await addDefinition(page, 'リポジトリ', 'admin-web');

    // 月ごとに計上するを切り替える
    const billed = page.getByRole('checkbox', { name: '月ごとに計上する: 保守' });
    await billed.check();
    await expect(page.getByRole('status').filter({ hasText: '保存しました' }).first()).toBeVisible();
    await page.reload();
    await expect(billed).toBeChecked();

    // 名前を直す
    const categories = page.getByRole('list', { name: '区分の一覧' });
    // 名前そのものが押せるボタン（ほかの「上へ: 追加案件」などと分けるため、名前で始まるものを押す）
    await categories.getByRole('button', { name: /^追加案件/ }).click();
    const nameInput = categories.getByLabel('区分の名前');
    await nameInput.fill('改修');
    await nameInput.press('Enter');
    await expect(categories.locator('li')).toHaveText([/保守/, /改修/]);

    // 並べ替える。先頭の「上へ」は押せない
    await expect(categories.getByRole('button', { name: '上へ: 保守' })).toHaveAttribute('aria-disabled', 'true');
    await categories.getByRole('button', { name: '上へ: 改修' }).click();
    await expect(categories.locator('li')).toHaveText([/改修/, /保守/]);
    await expect(categories.getByRole('button', { name: '上へ: 改修' })).toBeFocused();

    // バックログで空の行からタスクを作る。リポジトリと区分は、作った後に行のチップで選ぶ（区分は親なしのときだけ選べる）
    await page.locator('.route-tab', { hasText: 'バックログ' }).click();
    await addTaskRow(page, 'ポイントの失効を直す');
    const row = page.locator('.entry', { hasText: 'ポイントの失効を直す' });
    await row.getByRole('button', { name: 'リポジトリ: 未設定' }).click();
    const repositories = page.getByRole('menu', { name: 'リポジトリを選ぶ' });
    // 2つあるので、既定は「なし」
    await expect(repositories.getByRole('menuitemradio', { name: 'なし', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await repositories.getByRole('menuitemradio', { name: 'point-api', exact: true }).click();
    await expect(row.getByRole('button', { name: 'リポジトリ: point-api' })).toBeVisible();
    await row.getByRole('button', { name: '区分: 未設定' }).click();
    await page
      .getByRole('menu', { name: '区分を選ぶ' })
      .getByRole('menuitemradio', { name: '保守', exact: true })
      .click();
    await expect(row.getByRole('button', { name: '区分: 保守' })).toBeVisible();

    // 新しいワークスペースには決まった欄が1つあり、書かれていないが「詳細 未記入」の印は出さない（#1263）。リポジトリと区分は右端のチップに出る
    await expect(row.locator('.entry-meta .chip')).toHaveCount(0);
    // 読み直しても、右端のチップは出て、印は出ない
    await page.reload();
    await expect(row.getByRole('button', { name: 'リポジトリ: point-api' })).toBeVisible();
    await expect(row.getByRole('button', { name: '区分: 保守' })).toBeVisible();
    await expect(row.locator('.entry-meta .chip')).toHaveCount(0);

    // 引き出しでリポジトリを直す
    await row.getByRole('link', { name: 'ポイントの失効を直す' }).click();
    const drawer = page.getByRole('dialog', { name: 'ポイントの失効を直す' });
    await drawer.getByRole('radiogroup', { name: 'リポジトリ' }).getByRole('radio', { name: 'admin-web' }).check();
    await expect(row.getByRole('button', { name: 'リポジトリ: admin-web' })).toBeVisible();
    await expect(row.getByRole('button', { name: '区分: 保守' })).toBeVisible();
    await drawer.getByRole('button', { name: '閉じる' }).click();
    await expect(drawer).toBeHidden();

    // 区分を削除すると、確かめた後に消え、振っていたタスクは区分なしに戻る
    await openSettings(page);
    await page.getByRole('button', { name: '削除: 保守' }).click();
    const confirm = page.getByRole('dialog', { name: '「保守」を削除する' });
    await expect(confirm).toContainText('完了の記録は元の区分のまま残ります');
    await confirm.getByRole('button', { name: '削除する' }).click();
    await expect(page.getByRole('list', { name: '区分の一覧' }).locator('li')).toHaveText([/改修/]);
    await page.locator('.route-tab', { hasText: 'バックログ' }).click();
    await expect(row.getByRole('button', { name: 'リポジトリ: admin-web' })).toBeVisible();
    await expect(row.getByRole('button', { name: '区分: 未設定' })).toBeVisible();
    expect(await collect()).toEqual([]);
  });

  test('区分の一覧の行を、先頭のつまみのドラッグで並べ替えられ、読み直しても同じ順になる。狭い幅ではつまみを出さない', async ({
    page,
  }) => {
    const collect = await watchViolations(page);
    await createWorkspace(page, 'つまみの設定ワークスペース');
    await openSettings(page);
    for (const name of ['保守', '追加案件', '改修']) await addDefinition(page, '区分', name);
    const categories = page.getByRole('list', { name: '区分の一覧' });
    const row = (name: string) => categories.locator('li', { hasText: name });

    // 3番目を先頭の行の上半分へ。離す前に、その行の上に線が出る
    await expect(row('改修').locator('.grip')).toHaveAttribute('aria-hidden', 'true');
    await dragTo(page, row('改修').locator('.grip'), row('保守'), 'top', async () => {
      await expect(row('保守')).toHaveAttribute('data-drop', 'before');
      await expect(row('改修')).toHaveClass(/is-dragging/);
    });
    await expect(categories.locator('li')).toHaveText([/改修/, /保守/, /追加案件/]);
    await expect(row('改修')).toHaveClass(/is-dropped/);
    await expect(page.getByRole('status').filter({ hasText: '「改修」を 1 番目に移しました' })).toBeAttached();

    // 先頭の行を、最後の行の下半分へ。この一覧は応答を受けて読み直してから並びを変えるので、下の toHaveText の時点で
    // 書き終わっている。画面を先に変える作りに変わっても読み直しの前に書き終わるよう、決まりにそろえて応答を待つ
    const moved = waitForResponses(page, '/category-move');
    await dragTo(page, row('改修').locator('.grip'), row('追加案件'), 'bottom', async () => {
      await expect(row('追加案件')).toHaveAttribute('data-drop', 'after');
    });
    await expect(categories.locator('li')).toHaveText([/保守/, /追加案件/, /改修/]);

    await moved;
    await page.reload();
    await expect(categories.locator('li')).toHaveText([/保守/, /追加案件/, /改修/]);

    // 狭い幅では、つまみを出さず、「上へ」「下へ」で並べ替える
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(row('保守').locator('.grip')).toBeHidden();
    await categories.getByRole('button', { name: '下へ: 保守' }).click();
    await expect(categories.locator('li')).toHaveText([/追加案件/, /保守/, /改修/]);
    expect(await collect()).toEqual([]);
  });

  test('ストーリーの下のタスクには区分を振れず、親の区分を引き継いで出る', async ({ page }) => {
    await createWorkspace(page, '引き継ぎワークスペース');
    await openSettings(page);
    await addDefinition(page, '区分', '保守');
    await addDefinition(page, 'リポジトリ', 'point-api');
    // 同じ名前は断り、欄の下に理由を出す
    await page.getByLabel('新しい区分の名前').fill('保守');
    await page.getByRole('button', { name: '区分を足す' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '同じ名前の区分があります' })).toBeVisible();
    await expect(page.getByLabel('新しい区分の名前')).toBeFocused();

    // 書いた後の読み直しが失敗しても、前の一覧を残し、更新できなかったことと「もう一度試す」を出す
    const unrouteCategoryRepositoryList = await failOperation(
      page,
      categoryRepositoryList,
      { slug: 'aoba' },
      503,
      'unavailable',
    );
    await page.getByLabel('新しい区分の名前').fill('追加案件');
    await page.getByRole('button', { name: '区分を足す' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '一覧を更新できませんでした' })).toBeVisible();
    await expect(page.getByRole('list', { name: '区分の一覧' }).getByText('保守', { exact: true })).toBeVisible();
    await unrouteCategoryRepositoryList();
    await page.getByRole('button', { name: 'もう一度試す' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '一覧を更新できませんでした' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: '区分の一覧' }).getByText('追加案件', { exact: true })).toBeVisible();
    // 押したボタンが消えるので、先頭の節の見出しへフォーカスを移し、読み直せたことを常に置いた領域で伝える
    await expect(page.locator('.settings .setting-title').first()).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: '一覧を更新しました' })).toHaveCount(1);
    await page.locator('.route-tab', { hasText: 'バックログ' }).click();

    // 親のないストーリーに区分を振る
    await addStoryRow(page, 'ポイントを使える');
    await page.getByRole('link', { name: 'ポイントを使える', exact: true }).click();
    const storyDrawer = page.getByRole('dialog', { name: 'ポイントを使える', exact: true });
    const categorySaved = waitForResponses(page, '/story-update');
    await storyDrawer.getByLabel('区分', { exact: true }).selectOption({ label: '保守' });
    await storyDrawer.getByLabel('区分', { exact: true }).blur();
    expect((await categorySaved).status()).toBe(200);
    const story = page.locator('.tree-group', { hasText: 'ポイントを使える' });
    // 保存の応答だけでなく、木への反映も確かめてから引き出しを閉じる
    await expect(story.locator('.tree-row .chip')).toHaveText('区分：保守');
    await page.keyboard.press('Escape');
    await expect(storyDrawer).toBeHidden();
    await expect(story.locator('.tree-row .chip')).toHaveText('区分：保守');

    // ストーリーの配下に作ったタスクは、リポジトリを行のチップで選ぶ。区分は親から引き継ぎ、チップは押せない
    await addTaskRow(page, '残高の画面を作る', 'ポイントを使える');
    const task = story.locator('.entry', { hasText: '残高の画面を作る' });
    await task.getByRole('button', { name: 'リポジトリ: 未設定' }).click();
    await page
      .getByRole('menu', { name: 'リポジトリを選ぶ' })
      .getByRole('menuitemradio', { name: 'point-api', exact: true })
      .click();
    await expect(task.getByRole('button', { name: 'リポジトリ: point-api' })).toBeVisible();
    await expect(task.getByRole('button', { name: '区分: 保守' })).toHaveAttribute('aria-disabled', 'true');
    await expect(task.locator('.entry-meta .chip')).toHaveCount(0);

    // 引き出しでは、引き継いだ区分を読み取り専用で出す
    await task.getByRole('link', { name: '残高の画面を作る' }).click();
    const drawer = page.getByRole('dialog', { name: '残高の画面を作る' });
    await expect(drawer.getByText('親から引き継ぎ')).toBeVisible();
    await expect(drawer.getByLabel('区分')).toHaveCount(0);
  });
});

test.describe('一般のメンバー（あおば開発のハルカ）', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL, 'member');
  });

  test('メンバーにはバックログの定義を表示し、設定は開けない', async ({ page }) => {
    await page.goto(SEED_CLIENT_WORKSPACE);
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'ワークスペースの画面' });
    await expect(tabs.getByRole('link')).toHaveText([
      '受信箱',
      'バックログ',
      'ボード',
      '計画',
      'ガント',
      '完了の記録',
      'Wiki',
      '接続',
      'メンバー',
    ]);
    await expect(tabs.getByRole('link', { name: '設定', exact: true })).toHaveCount(0);
    const epic = page.locator('.tree-group', { hasText: 'ポイントの交換先を増やす' }).first();
    await expect(epic.locator('.tree-row.is-epic .chip', { hasText: '区分：追加案件' })).toBeVisible();
    const task = page.locator('.entry', { hasText: 'ポイント付与のバッチを作る' });
    await expect(task.getByRole('button', { name: 'リポジトリ: point-api' })).toBeVisible();
    await expect(task.getByRole('button', { name: '区分: 保守' })).toBeVisible();
    await page.goto(`${SEED_CLIENT_WORKSPACE}/settings`);
    await expect(page.getByText('この画面には入れません')).toBeVisible();
    await expect(page.getByRole('region', { name: 'ポイントの換算' })).toHaveCount(0);
    await expect(page.getByLabel('新しい区分の名前')).toHaveCount(0);
    // 列の節も出さない
    await expect(page.getByLabel('新しい列の名前')).toHaveCount(0);
    await expect(page.getByRole('list', { name: '列の一覧' })).toHaveCount(0);
    await page.getByRole('link', { name: 'バックログへ戻る' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
  });
});
