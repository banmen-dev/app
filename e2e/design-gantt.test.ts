import { expect, test } from './fixtures.ts';
import { CATALOG_THEMES, openCatalog } from './design-samples.ts';

// ガントチャートの見本（design/gantt.html）。バー、題、エピックの題を押しても例外を出さず、
// 目盛りの切り替えと木の開閉で行と時間軸が作り直されることを確かめる
test('ガントチャートの見本: 押しても落ちず、目盛りと開閉が動く', async ({ page }) => {
  const errors = await openCatalog(page, 'gantt.html');
  await expect(page.getByRole('heading', { level: 1, name: 'ガントチャート', exact: true })).toBeVisible();

  const rows = page.locator('.gantt-table tbody tr');
  const total = await rows.count();
  expect(total).toBeGreaterThan(10);
  await expect(page.locator('.gantt[data-scale="week"]')).toBeVisible();
  await page.locator('summary').filter({ hasText: '休日とスプリントの詳細' }).click();
  await expect(page.locator('.gantt-calendar-details').getByText(/進行中/)).toBeVisible();
  await page.locator('summary').filter({ hasText: '休日とスプリントの詳細' }).click();

  // 左の表の行と右の時間軸の行は、全行で高さが同じ
  const heights = async () => ({
    left: await rows.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height))),
    right: await page
      .locator('.gantt-lane')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height))),
  });
  const before = await heights();
  expect(before.left).toEqual(before.right);

  await page.getByRole('radio', { name: '日' }).check({ force: true });
  await expect(page.locator('.gantt[data-scale="day"]')).toBeVisible();
  await expect(rows).toHaveCount(total);

  const fold = page.locator('[data-gantt-fold]').first();
  await fold.click();
  await expect.poll(() => rows.count()).toBeLessThan(total);
  await expect(page.locator('[data-gantt-fold]').first()).toHaveAttribute('aria-expanded', 'false');

  // エピックの題とエピックのバーを押しても、引き出しが落ちない
  const drawer = page.locator('#drawer');
  await page.locator('.gantt-table a[data-epic-id]').first().click();
  await expect(drawer).toBeVisible();
  await drawer.locator('[data-close-drawer]').first().click();
  await expect(drawer).toBeHidden();
  await page.locator('.gantt-bar.is-epic').first().click();
  await expect(drawer).toBeVisible();
  await drawer.locator('[data-close-drawer]').first().click();
  await expect(drawer).toBeHidden();
  // 実物のないタスクの題を押しても何も起きない
  await page.locator('.gantt-table a', { hasText: '請求書の宛名の並びを直す' }).click();

  expect(errors).toEqual([]);
});

for (const theme of CATALOG_THEMES) {
  test(`ガントチャートの見本: 状態と移動中の期間の札が収まる（${theme}）`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((theme) => localStorage.setItem('sq-design-theme', theme), theme);

    const sampleErrors = await openCatalog(page, 'gantt.html');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const sampleRow = page.getByRole('row').filter({
      has: page.getByRole('link', { name: '障害時の連絡手順を書く', exact: true }),
    });
    const sampleState = sampleRow.locator('.gantt-state');
    await expect(sampleState.getByText('期日切れ', { exact: true })).toBeVisible();
    expect(await sampleState.evaluate((cell) => cell.scrollWidth)).toBeLessThanOrEqual(
      await sampleState.evaluate((cell) => cell.clientWidth),
    );

    const catalogErrors = await openCatalog(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const example = page.locator('#gantt .gantt').filter({ has: page.locator('.gantt-bar.is-dragging') });
    const overdueCells = example.locator('.gantt-state').filter({ hasText: '期日切れ' });
    await expect(overdueCells).toHaveCount(2);
    for (const cell of await overdueCells.all()) {
      await expect(cell.getByText('期日切れ', { exact: true })).toBeVisible();
      expect(await cell.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
        await cell.evaluate((element) => element.clientWidth),
      );
    }

    const timeline = example.locator('.gantt-scroll');
    await timeline.scrollIntoViewIfNeeded();
    const draggingLane = timeline.locator('.gantt-lane').filter({ has: page.locator('.gantt-bar.is-dragging') });
    const period = draggingLane.locator('.gantt-tip');
    await expect(period).toHaveText('開始日 2026-10-21 ／ 期日 2026-10-26');
    await expect(period).toBeInViewport({ ratio: 1 });

    expect(sampleErrors).toEqual([]);
    expect(catalogErrors).toEqual([]);
  });
}
