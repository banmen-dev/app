import { expect, test } from './fixtures.ts';
import { signIn, waitForResponses } from './helpers.ts';
import { AOBA_CLIENT_WORKSPACE_ID, executeLocalD1 } from './local-d1.ts';

test.afterEach(async () => {
  // 既読を戻す API が無いため、次の実行に向けてこの seed の1行だけを戻す。
  await executeLocalD1(["UPDATE notifications SET read_at = NULL WHERE id = '019a0000-0000-7000-8000-000000007581'"]);
});

test('通知を開いて既読にし、受信箱でタスクの取り込み元へのリンクを確認する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'lookAdmin');
  await page.goto('/kumo');
  await page.getByRole('link', { name: '通知（未読 1 件）', exact: true }).click();
  await expect(page.getByRole('heading', { name: '通知', level: 1 })).toBeVisible();
  const warning = page.getByRole('listitem').filter({ hasText: '上限の80%を超えました' });
  const markRead = warning.getByRole('button', { name: '既読にする', exact: true });
  await expect(markRead).toBeVisible();
  const saved = waitForResponses(page, '/notification-read-all');
  await page.getByRole('button', { name: 'すべて既読にする', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole('link', { name: '通知（未読 0 件）', exact: true })).toBeVisible();

  await page.reload();
  await expect(warning).toBeVisible();
  await expect(markRead).toHaveCount(0);

  await signIn(context, baseURL, 'otherOrg');
  await page.goto('/hibari/notifications');
  const title = '有給の残日数を一覧に出す';
  const issueNotification = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title }) });
  const issueIcon = issueNotification.getByRole('img', { name: 'サブタスク', exact: true });
  await expect(issueIcon).toBeVisible();
  await expect(issueIcon.locator('use')).toHaveAttribute('href', '#i-corner-down-right');
  const issueKey = issueNotification.locator('[data-issue-key^="SCRUM-"]');
  await expect(issueKey).toBeVisible();
  await expect(issueNotification.getByText('担当に設定されました', { exact: true })).toBeVisible();
  const key = await issueKey.getAttribute('data-issue-key');
  const issueLink = issueNotification.getByRole('link', { name: title });
  await expect(issueLink).toHaveAccessibleDescription(`サブタスク 課題 ID ${key}`);
  await issueLink.click();
  await expect(page.getByRole('dialog', { name: title }).locator(`[data-issue-key="${key}"]`)).toBeVisible();

  await signIn(context, baseURL, 'member');
  await page.goto(`/aoba/w/${AOBA_CLIENT_WORKSPACE_ID}/inbox`);
  const task = page
    .getByRole('list', { name: '受信箱のサブタスク' })
    .getByRole('listitem')
    .filter({ hasText: '決済の確認画面で金額が欠ける' });
  const source = task.getByRole('link', { name: 'aoba/point-api#41', exact: true });
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('href', 'https://github.com/aoba/point-api/issues/41');
});
