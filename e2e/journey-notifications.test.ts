import { expect, test } from './fixtures.ts';
import { signIn, waitForResponses } from './helpers.ts';

test('通知を開いて既読にし、受信箱でタスクの取り込み元へのリンクを確認する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  const workspace = '/aoba/w/019a0000-0000-7000-8000-000000000401';
  await page.goto(`${workspace}/inbox`);

  await page.getByRole('link', { name: /^通知（未読 [1-9][0-9]* 件）$/ }).click();
  await expect(page.getByRole('heading', { name: '通知', level: 1 })).toBeVisible();
  const markRead = page.getByRole('button', { name: '既読にする', exact: true });
  const warningText = '上限の80%を超えました';
  // 繰り返しごとに、まだ既読にしていない seed の通知を1件使う。
  const unread = page.getByRole('listitem').filter({ hasText: warningText, has: markRead }).first();
  const text = await unread.getByText(warningText).innerText();
  const saved = waitForResponses(page, '/notification-read');
  await unread.getByRole('button', { name: '既読にする', exact: true }).click();
  expect((await saved).ok()).toBe(true);

  await page.reload();
  const read = page.getByRole('listitem').filter({ has: page.getByText(text, { exact: true }) });
  await expect(read).toBeVisible();
  await expect(read.getByRole('button', { name: '既読にする', exact: true })).toHaveCount(0);

  await page.goto(`${workspace}/inbox`);
  const task = page
    .getByRole('list', { name: '受信箱のタスク' })
    .getByRole('listitem')
    .filter({ hasText: '決済の確認画面で金額が欠ける' });
  const source = task.getByRole('link', { name: 'aoba/point-api#41', exact: true });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('href', 'https://github.com/aoba/point-api/issues/41');
});
