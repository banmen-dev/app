import { expect, test } from './fixtures.ts';
import { addTaskRow, waitForResponses } from './helpers.ts';
import { journeyTitle, openMemberBacklog } from './task-journey-fixture.ts';

test('バックログから消したタスクが取り消しで戻り、読み直しても残る', async ({ page, baseURL }) => {
  await openMemberBacklog(page, baseURL, '削除と取り消し');
  const title = journeyTitle('公開日の候補をまとめる');
  await addTaskRow(page, title);
  const task = page.getByRole('link', { name: title, exact: true });
  const href = await task.getAttribute('href');
  await task.click();

  const drawer = page.getByRole('dialog', { name: title, exact: true });
  const deleted = waitForResponses(page, '/task-delete');
  await drawer.getByRole('button', { name: 'このサブタスクを削除する', exact: true }).click();
  expect((await deleted).ok()).toBe(true);
  await expect(task).toHaveCount(0);

  const restored = waitForResponses(page, '/task-restore');
  await page.getByRole('button', { name: `取り消す: ${title}`, exact: true }).click();
  expect((await restored).ok()).toBe(true);
  await expect(task).toBeVisible();

  await page.reload();
  await expect(task).toBeVisible();
  expect(await task.getAttribute('href')).toBe(href);
});
