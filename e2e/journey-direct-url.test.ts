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

test('マイプロフィールを直接開くと、本人の稼働の基準を読み込む', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'member');
  const document = await page.goto('/aoba/me');
  expect(document?.status()).toBe(200);
  expect(document?.headers()['content-type']).toContain('text/html');
  await expect(page.getByRole('heading', { level: 1, name: 'マイプロフィール' })).toBeVisible();

  const daily = page.getByRole('region', { name: '1日の基準' });
  await expect(daily.getByLabel('1日の時間')).toHaveValue('8');
  await expect(daily.getByLabel('適用を始める月（UTC）')).toHaveValue(/^[0-9]{4}-[0-9]{2}$/);
  await expect(page.getByRole('region', { name: '稼働期間' })).toBeVisible();
  await expect(page.getByRole('region', { name: '月の基準の上書き' })).toBeVisible();
});
