// スマホの枠（#1102）。E2E は CI で実行する。
import { favoriteList } from '../src/shared/operations/favorite.ts';
import { organizationInfo } from '../src/shared/operations/organization/index.ts';
import { expect, test } from './fixtures.ts';
import { applyTheme, LAYOUT_THEMES, NARROW_VIEWPORT, signIn } from './helpers.ts';
import { rewriteOperation } from './operations.ts';

const WORKSPACE = '/aoba/w/019a0000-0000-7000-8000-000000000401';

test.beforeEach(async ({ context, baseURL, page }) => {
  await signIn(context, baseURL, 'admin');
  await page.setViewportSize(NARROW_VIEWPORT);
  // 並列テストが足した所属先を自動選択させず、この検査では seed の行き先を固定する。
  await rewriteOperation(page, organizationInfo, { slug: 'aoba' }, (output) => ({
    ...output,
    workspaces: output.workspaces.filter((workspace) => workspace.id === WORKSPACE.split('/').at(-1)),
  }));
});

for (const theme of LAYOUT_THEMES) {
  test(`${theme}: 下のタブで移り、現在地と44px以上の押せる範囲を示す`, async ({ page }) => {
    await page.goto('/aoba');
    await applyTheme(page, theme);
    const tabs = page.getByRole('navigation', { name: 'よく使う画面' });
    await expect(page.locator('.binding')).toHaveCount(0);
    await expect(page.locator('.topbar')).toHaveCount(0);
    await expect(page.locator('.mobile-page-tools')).toHaveCount(1);
    await expect(tabs.getByRole('link')).toHaveCount(3);
    for (const item of await tabs.locator('a, button').all()) {
      const box = await item.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(tabs.getByRole('link', { name: '今日やること', exact: true })).toHaveAttribute('aria-current', 'page');
    const mark = await tabs.locator('[aria-current="page"]').evaluate((element) => {
      const marker = getComputedStyle(element, '::after');
      const luminance = (color: string) =>
        color
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number)
          .reduce((sum, value, index) => {
            const channel = value / 255;
            return (
              sum +
              (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) *
                [0.2126, 0.7152, 0.0722][index]
            );
          }, 0);
      const fg = luminance(marker.backgroundColor);
      const bg = luminance(getComputedStyle(element).backgroundColor);
      return {
        content: marker.content,
        width: parseFloat(marker.width),
        contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
      };
    });
    expect(mark.content).not.toBe('none');
    expect(mark.width).toBeGreaterThan(0);
    expect(mark.contrast).toBeGreaterThanOrEqual(3);
    await tabs.getByRole('link', { name: 'お気に入り', exact: true }).click();
    await expect(page).toHaveURL(/\/aoba\/favorites$/);
    await expect(tabs.getByRole('link', { name: 'お気に入り', exact: true })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'バックログ', exact: true }).click();
    await expect(page).toHaveURL(WORKSPACE);
    await expect(tabs.getByRole('link', { name: 'バックログ', exact: true })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: '今日やること', exact: true }).click();
    await expect(page).toHaveURL(/\/aoba$/);
    // 最後に本文の末尾を画面内へ送り、固定タブの上に余白が残ることを測る。
    // ホームの本文の高さは、最近の更新の面が自分の読み込みを終えてから決まる（骨組みが行に替わって、面が伸びる）。
    // 測る前に、面の読み込みが終わった状態（aria-busy が外れ、行か空の案内が出ている）を待つ。待たないと、末尾へ送った後に面が伸び、
    // 足した行が下へ押し出されて隙間が負になる
    const activity = page
      .locator('.pane')
      .filter({ has: page.getByRole('heading', { level: 2, name: '最近の更新', exact: true }) });
    await expect(activity).toBeVisible();
    await expect(activity.locator('.pane-body')).not.toHaveAttribute('aria-busy', 'true');
    await expect(activity.locator('.skeleton')).toHaveCount(0);
    await page.locator('#content').evaluate((content) => {
      const last = document.createElement('p');
      last.textContent = '本文の最後の行';
      content.append(last);
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const gap = await page.evaluate(() => {
      const content = document.getElementById('content')!;
      const last = content.lastElementChild!.getBoundingClientRect();
      const tabs = document.querySelector('.mobile-tabs')!.getBoundingClientRect();
      return tabs.top - last.bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('浮きメニューに全項目と切り替えがあり、Esc・外・リンクで閉じる', async ({ page }) => {
  await rewriteOperation(page, favoriteList, { slug: 'aoba' }, () => ({
    marks: [],
    favorites: [
      {
        id: 'mobile-favorite',
        target_type: 'task' as const,
        target_id: '019a0000-0000-7000-8000-000000000701',
        workspace_id: '019a0000-0000-7000-8000-000000000401',
        title: '浮きメニューのお気に入り',
        created_at: '2026-11-10T00:00:00.000Z',
      },
    ],
  }));
  await page.goto('/aoba');
  const trigger = page.locator('.mobile-tabs button');
  const dialog = page.getByRole('dialog', { name: 'すべてのメニュー', exact: true });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('button', { name: /組織を切り替える/ })).toBeVisible();
  for (const name of ['今日やること', 'あおば開発の Wiki']) {
    await expect(dialog.getByRole('link', { name, exact: true })).toBeVisible();
  }
  // ワークスペースの機能の項目は、画面の上のタブで移るので浮きメニューには出さない（#1516）
  for (const name of ['受信箱', 'ボード', '計画', 'Wiki', '接続', 'メンバー', '設定']) {
    await expect(dialog.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
  await expect(dialog.getByRole('link', { name: '浮きメニューのお気に入り', exact: true })).toHaveAttribute(
    'href',
    `${WORKSPACE}/tasks/019a0000-0000-7000-8000-000000000701`,
  );
  // ネイティブのモーダルなので、本文へ focus() しても背景にフォーカスが出ない。
  await page.locator('h1').evaluate((el) => {
    el.setAttribute('tabindex', '-1');
    el.focus();
  });
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  // ワークスペースの一覧は浮きメニューの中に出る。見出しのボタンで畳んでも、メニューは閉じない
  const toggle = dialog.locator('.nav-group-toggle');
  const list = dialog.getByRole('list', { name: 'ワークスペースの一覧' });
  await expect(list).toBeVisible();
  await toggle.click();
  await expect(list).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.mouse.click(2, 2);
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog
    .getByRole('list', { name: 'ワークスペースの一覧' })
    .getByRole('link', { name: '受託開発チーム' })
    .click();
  await expect(page).toHaveURL(WORKSPACE);
  await expect(dialog).toBeHidden();
});

test('所属先が無い人にはバックログのタブとワークスペースの項目を出さない', async ({ page }) => {
  await rewriteOperation(page, organizationInfo, { slug: 'aoba' }, (output) => ({ ...output, workspaces: [] }));
  await page.goto('/aoba');
  const tabs = page.getByRole('navigation', { name: 'よく使う画面' });
  await expect(tabs.getByRole('link', { name: 'バックログ', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'すべてのメニュー', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'すべてのメニュー', exact: true });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: 'ワークスペースの一覧を開閉' })).toHaveCount(0);
  // お気に入りはワークスペースの一覧とは別に表示する。
  await expect(menu.locator('#app-nav a[href*="/w/"]:not(.nav-favorites a)')).toHaveCount(0);
});

test('760pxまでタブを出し、761px以上では既存の枠・検索・表示名を出す', async ({ page }) => {
  await page.goto(WORKSPACE);
  await page.getByRole('button', { name: 'すべてのメニュー', exact: true }).click();
  for (const width of [760, 761, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    if (width <= 760) {
      await expect(page.locator('.mobile-tabs')).toBeVisible();
      await expect(page.locator('.binding')).toHaveCount(0);
    } else {
      await expect(page.locator('.mobile-tabs')).toHaveCount(0);
      await expect(page.locator('.mobile-menu')).toHaveCount(0);
      await expect(page.locator('.binding')).toBeVisible();
      await expect(page.locator('.topbar-start .brand')).toBeVisible();
      await expect(page.locator('.nav-toggle')).toBeVisible();
      await expect(page.getByRole('combobox', { name: '画面とサブタスクを探す' })).toBeVisible();
      await expect(page.locator('.account-menu-button .me-detail')).toBeVisible();
    }
  }
});

test('浮きメニューを開く間は背景を送らず、本番の組織作成を操作できる', async ({ page }) => {
  await page.goto('/aoba');
  await page.locator('#content').evaluate((element) => {
    element.style.minHeight = '200vh';
  });
  await page.getByRole('button', { name: 'すべてのメニュー', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('overflow-y', 'hidden');
  const position = await page.evaluate(() => scrollY);
  await page.mouse.move(2, 2);
  await page.mouse.wheel(0, 400);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => scrollY)).toBe(position);
  const menu = page.getByRole('dialog', { name: 'すべてのメニュー', exact: true });
  await menu.locator('.org-menu-button').click();
  await menu.getByRole('button', { name: '組織を作る', exact: true }).click();
  const create = page.getByRole('dialog', { name: '自分の組織を作る', exact: true });
  await create.getByLabel('組織の名前', { exact: true }).fill('こもれび工房');
  await expect(create.getByLabel('組織の名前', { exact: true })).toHaveValue('こもれび工房');
  await create.getByRole('button', { name: 'やめる', exact: true }).click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.locator('html')).not.toHaveCSS('overflow-y', 'hidden');
});
