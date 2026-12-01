import type { Page } from '@playwright/test';
import { APP_VERSION_HEADER } from '../src/shared/app-version.ts';
import { myOrganizations, organizationInfo } from '../src/shared/operations/organization/index.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { routeOperation } from './operations.ts';

const wiki = '/aoba/wiki';
const buildVersion = process.env.APP_VERSION || 'dev';

async function expectNoticeClearance(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const main = document.querySelector('main')!;
        const notice = document.querySelector('.app-version-notice')!;
        const clearance = window.innerHeight - notice.getBoundingClientRect().top;
        const padding = Number.parseFloat(getComputedStyle(main).paddingBottom);
        return padding - clearance;
      }),
    )
    .toBeGreaterThanOrEqual(7);
}

test.beforeEach(async ({ context, baseURL }) => {
  await signIn(context, baseURL, 'member');
});

for (const [scenario, version] of [
  ['画面と同じ版', buildVersion],
  ['dev', 'dev'],
]) {
  test(`API が ${scenario} のときは版のずれを案内しない`, async ({ page }) => {
    await routeOperation(page, organizationInfo, { slug: 'aoba' }, async ({ route }) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), [APP_VERSION_HEADER.toLowerCase()]: version },
      });
    });
    await page.goto(wiki);
    await expect(page.getByRole('button', { name: 'ページを足す', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '画面を読み直す', exact: true })).toHaveCount(0);
  });
}

test('版がずれたら案内し、入力を残してやめるか、確認して読み直せる', async ({ page }) => {
  test.skip(buildVersion === 'dev', '画面の版が dev でないビルドで確かめる');
  await page.setViewportSize({ width: 1280, height: 900 });
  const unroute = await routeOperation(page, organizationInfo, { slug: 'aoba' }, async ({ route }) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), [APP_VERSION_HEADER.toLowerCase()]: 'v99.0.0' },
    });
  });
  await page.goto(wiki);

  const notice = page.locator('.app-version-notice');
  const reload = notice.getByRole('button', { name: '画面を読み直す', exact: true });
  await expect(notice.getByRole('alert')).toHaveText('画面とサービスの版が異なります。画面を読み直してください。');
  await expectNoticeClearance(page);

  await page.setViewportSize({ width: 390, height: 700 });
  await expect(page.locator('.mobile-navigation')).toBeVisible();
  await expectNoticeClearance(page);
  await page.getByRole('button', { name: 'ページを足す', exact: true }).click();
  const body = page.getByLabel('本文', { exact: true });
  await body.fill('保存していない本文');

  // 一番下まで送ると、本文末尾を固定の案内より上へ出せる。
  await expect
    .poll(() =>
      page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const contentEnd = Math.max(
          ...Array.from(document.querySelector('main')!.children, (element) => element.getBoundingClientRect().bottom),
        );
        const noticeStart = document.querySelector('.app-version-notice')!.getBoundingClientRect().top;
        return noticeStart - contentEnd;
      }),
    )
    .toBeGreaterThanOrEqual(1);

  await reload.click();
  const confirmation = page.getByRole('dialog', { name: '画面を読み直しますか？' });
  await expect(confirmation).toHaveAccessibleDescription('読み直すと、保存していない入力は失われます。');
  const cancel = confirmation.getByRole('button', { name: 'やめる', exact: true });
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(confirmation).toBeHidden();
  await expect(reload).toBeFocused();
  await expect(body).toHaveValue('保存していない本文');

  await unroute();
  await reload.click();
  // Wiki の離脱保護も働くため、ブラウザーの確認を通してから新しい文書を待つ。
  page.once('dialog', (dialog) => dialog.accept());
  const documentRequest = page.waitForRequest((request) => request.isNavigationRequest());
  const currentUrl = page.url();
  await confirmation.getByRole('button', { name: '画面を読み直す', exact: true }).click();
  expect((await documentRequest).url()).toBe(currentUrl);
  await expect(page.getByRole('button', { name: 'ページを足す', exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('狭い幅の組織の選択で、本文末尾と画面の版を読める', async ({ page }) => {
  test.skip(buildVersion === 'dev', '画面の版が dev でないビルドで確かめる');
  await page.setViewportSize({ width: 390, height: 700 });
  await routeOperation(page, myOrganizations, async ({ route }) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), [APP_VERSION_HEADER.toLowerCase()]: 'v99.0.0' },
    });
  });
  await page.goto('/');
  await expect(page.locator('main.gate')).toBeVisible();
  await expect(page.locator('.app-version-notice')).toBeVisible();
  await expectNoticeClearance(page);
  const gap = await page.evaluate(
    () =>
      document.querySelector('.app-version')!.getBoundingClientRect().top -
      document.querySelector('.app-version-notice')!.getBoundingClientRect().bottom,
  );
  expect(gap).toBeGreaterThanOrEqual(1);
});
