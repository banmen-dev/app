import type { Locator } from '@playwright/test';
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

test('編集できるガントの見本: 詳細から足したサブタスクが配下に出る', async ({ page }) => {
  const errors = await openCatalog(page, 'gantt.html?view=editing');
  const table = page.locator('.gantt-table');
  await expect(table.locator('tbody .gantt-draft')).toHaveCount(0);
  const parent = table.locator('a[data-story="s4"]');
  await parent.click();
  const drawer = page.locator('#drawer');
  const input = drawer.locator('input[data-draft="drawer-story:s4"]');
  await input.fill('案内を見直す');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await drawer.locator('[data-close-drawer]').click();
  const child = table.getByRole('link', { name: '案内を見直す', exact: true });
  await expect(child).toBeVisible();
  await table.locator('[data-gantt-fold="s4"]').click();
  await expect(child).toHaveCount(0);
  expect(errors).toEqual([]);
});

async function expectOverdueChipFits(stateCell: Locator): Promise<void> {
  const chip = stateCell.locator('.chip.is-danger');
  await expect(chip).toHaveText('期日切れ');
  await expect(chip).toBeVisible();
  const { chipRight, contentRight } = await stateCell.evaluate((cell) => {
    const style = getComputedStyle(cell);
    return {
      chipRight: cell.querySelector('.chip.is-danger')!.getBoundingClientRect().right,
      contentRight:
        cell.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth),
    };
  });
  expect(chipRight).toBeLessThanOrEqual(contentRight);
}

for (const theme of CATALOG_THEMES) {
  test.describe(`ガントチャートの札（${theme}）`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript((theme) => localStorage.setItem('sq-design-theme', theme), theme);
    });

    test('ガントの見本で期日切れの札が状態列に収まる', async ({ page }) => {
      const errors = await openCatalog(page, 'gantt.html');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const row = page.getByRole('row').filter({
        has: page.getByRole('link', { name: '障害時の連絡手順を書く', exact: true }),
      });
      await expectOverdueChipFits(row.locator('.gantt-state'));
      expect(errors).toEqual([]);
    });

    test('カタログで期日切れと移動中の期間の札が収まる', async ({ page }) => {
      const errors = await openCatalog(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const example = page.locator('#gantt .gantt').filter({ has: page.locator('.gantt-bar.is-dragging') });
      const overdueCells = example.locator('.gantt-state').filter({ hasText: '期日切れ' });
      await expect(overdueCells).toHaveCount(2);
      for (const cell of await overdueCells.all()) {
        await expectOverdueChipFits(cell);
      }

      const timeline = example.locator('.gantt-scroll');
      const draggingLane = timeline.locator('.gantt-lane').filter({ has: page.locator('.gantt-bar.is-dragging') });
      const period = draggingLane.locator('.gantt-tip');
      await timeline.scrollIntoViewIfNeeded();
      await expect(period).toHaveText('開始日 2026-10-21 ／ 期日 2026-10-26');
      await expect(period).toBeInViewport({ ratio: 1 });

      await page.setViewportSize({ width: 760, height: 900 });
      await expect(example.getByRole('columnheader')).toHaveText(['題']);
      await timeline.scrollIntoViewIfNeeded();
      await expect(period).toBeInViewport({ ratio: 1 });
      await timeline.press('ArrowRight');
      await expect.poll(() => timeline.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    });
  });
}
