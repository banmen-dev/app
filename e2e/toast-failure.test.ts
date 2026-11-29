// 失敗のトースト（左の縦線、成功より長く出る）と、URL を直接開いて15秒描けないときの失敗の表示（#boot-loading）を確かめる（#1004）。
// 失敗は今日やることの印の付け外しを 404 で断られて作る。seed のセッション（seed/sessions.ts）の Cookie で開く。
// 一般のユーザーはハルカ（あおば開発の受託開発チーム）、管理者はミナト。応答を差し替えるだけで、seed の行は書き換えない
import { today } from '../src/shared/operations/organization/index.ts';
import type { TodayTask } from '../src/shared/operations/organization/today.ts';
import { backlogTree, taskTodayMark } from '../src/shared/operations/task/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { routeOperation } from './operations.ts';

const WORKSPACE = '/aoba/w/019a0000-0000-7000-8000-000000000401';

const row: TodayTask = {
  id: '消えた行',
  title: '消えた行',
  points: null,
  due_on: '2026-11-06',
  today_on: null,
  completed_at: null,
  workspace_id: '019a0000-0000-7000-8000-000000000401',
  workspace_name: '受託開発チーム',
  today: '2026-11-04',
  week_start: 1,
  position: 'a0',
  carry_days: 0,
  sprint_active: false,
  is_today_completed: false,
  reopenable: false,
  assignee: null,
  delegatee: null,
  repository: null,
  sprint: null,
};

test('失敗のトーストは左に縦線が付き、成功の倍の 8 秒ほど出て、消えるときは抜ける動きが再生される', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'member');
  await page.clock.install();
  // Svelte の out は Element.animate で動く。{#each} の項目の削除でも再生される（out:…|global）ことを、呼び出しの記録で確かめる
  await page.addInitScript(() => {
    const played: { opacity: unknown }[] = [];
    (window as unknown as { __played: typeof played }).__played = played;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this.classList.contains('toast-leaving') && Array.isArray(keyframes)) {
        for (const frame of keyframes) played.push({ opacity: (frame as Keyframe).opacity });
      }
      return animate.call(this, keyframes, options);
    };
  });
  await routeOperation(page, today, { slug: 'aoba' }, (call) =>
    call.fulfill({ tasks: [{ ...row }], sprint_goals: [] }),
  );
  await routeOperation(page, taskTodayMark, { slug: 'aoba' }, (call) => call.fail(404, 'not_found'));
  await page.goto('/aoba');

  await page.getByRole('button', { name: '今日やる: 消えた行' }).click();
  const toast = page.getByRole('status').filter({ hasText: 'このタスクは見つかりません' });
  await expect(toast).toBeVisible();
  await expect(toast).toHaveClass(/is-failure/);
  // 左の縦線は 4px の実線。成功のトーストには付かない
  await expect(toast).toHaveCSS('border-inline-start-width', '4px');

  // 4 秒（成功の長さ）では消えない。8 秒で消える
  await page.clock.runFor(4_500);
  await expect(toast).toBeVisible();
  await page.clock.runFor(3_700);
  await expect(toast).toHaveCount(0);
  // 退場の再生は、消す時間切れの直後の描画の中で始まる。記録が付くのを待つ
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __played: unknown[] }).__played.length))
    .toBeGreaterThan(0);
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`URL を直接開いて15 秒たっても描けないときは、失敗の文と再読み込みのリンクを出す（それまでは何も出さない）（${reducedMotion}）`, async ({
    page,
    context,
    baseURL,
  }) => {
    // CSS の animation-delay は page.clock では進まないので、実時間で 15 秒待つ
    test.setTimeout(60_000);
    await page.emulateMedia({ reducedMotion });
    await signIn(context, baseURL, 'admin');
    // 画面の JS が届かない（描けない）まま 15 秒たたせる。API の読み取りを止めると、10 秒で打ち切られて
    // 読み込みの失敗の画面が描かれ、#boot-loading が消える（src/lib/api.ts の READ_TIMEOUT_MS）。
    // 止めるのは JS だけにする。/_app/immutable/ の CSS まで止めると、#boot-loading が DOM に現れない（pnpm preview で確かめた）
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    // eslint-disable-next-line no-restricted-syntax -- 操作でない直書きのルート（画面の JS ファイルの取得を止める（操作ではない））
    await page.route('**/_app/immutable/**/*.js', async (route) => {
      await gate;
      await route.continue().catch(() => {});
    });
    await page.goto(WORKSPACE, { waitUntil: 'commit' });

    const boot = page.locator('#boot-loading');
    // 描けるまでの間は骨組みも文も出さない。15秒たったときだけ失敗の文が出る。
    await expect(boot).toBeHidden();
    await expect(boot.getByText('読み込めませんでした')).toBeHidden();
    // 15秒より前には出ない（10秒たっても隠れたまま）
    await page.waitForTimeout(10_000);
    await expect(boot.getByText('読み込めませんでした')).toBeHidden();
    await expect(boot.getByText('読み込めませんでした')).toBeVisible({ timeout: 20_000 });
    await expect(boot.getByRole('link', { name: 'もう一度試す' })).toBeVisible();
    // 15秒を過ぎてから描けたら、失敗の表示を取り除いて画面を出す
    release();
    await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
    await expect(boot).toHaveCount(0);
  });
}

test('390px の失敗トーストは下のタブバーを覆わない（#1102）', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  await page.setViewportSize({ width: 390, height: 844 });
  await routeOperation(page, today, { slug: 'aoba' }, (call) =>
    call.fulfill({ tasks: [{ ...row }], sprint_goals: [] }),
  );
  await routeOperation(page, taskTodayMark, { slug: 'aoba' }, (call) => call.fail(404, 'not_found'));
  await page.goto('/aoba');
  await page.getByRole('button', { name: '今日やる: 消えた行' }).click();
  const toast = page.getByRole('status').filter({ hasText: 'このタスクは見つかりません' });
  await expect(toast).toBeVisible();
  const toastBox = await toast.boundingBox();
  const tabsBox = await page.locator('.mobile-tabs').boundingBox();
  expect(toastBox!.y + toastBox!.height).toBeLessThanOrEqual(tabsBox!.y);
});

test('組織の枠の中で別の画面へ移る間、本文は薄くならず、骨組みも出ず、元の画面のまま待つ（#1694）', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context, baseURL, 'admin');
  await page.goto(`${WORKSPACE}/board`);
  await expect(page.getByRole('heading', { level: 1, name: 'ボード' })).toBeVisible();
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await routeOperation(page, backlogTree, { slug: 'aoba' }, async (call) => {
    await gate;
    await call.passThrough();
  });
  try {
    await page.locator(`a[href="${WORKSPACE}"]`).first().click();
    // 旧しきい値（300ms）を越えるまで待っても、本文は busy にならず薄くならない
    await page.waitForTimeout(600);
    await expect(page.getByRole('heading', { level: 1, name: 'ボード' })).toBeVisible();
    await expect(page.locator('main.content')).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('main.content')).toHaveCSS('opacity', '1');
    await expect(page.locator('.skeleton-frame, .loading-overlay')).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'バックログ' })).toBeVisible();
});
