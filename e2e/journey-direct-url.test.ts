import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

test('組織の URL を直接開くと、配信された HTML から今日やることを表示する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  const document = await page.goto('/aoba');
  expect(document?.status()).toBe(200);
  expect(document?.headers()['content-type']).toContain('text/html');
  await expect(page).toHaveURL('/aoba');
  await expect(page.getByRole('heading', { level: 1, name: '今日やること' })).toBeVisible();
});

test('未ログインで組織の URL を直接開くと、元の URL を保持してログインへ移る', async ({ page }) => {
  const destination = '/aoba?tab=1';
  await page.goto(destination);
  await expect(page).toHaveURL(`/login?return_to=${encodeURIComponent(destination)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'ログイン' })).toBeVisible();
});
