import { expect, test } from './fixtures.ts';
import { addTaskRow, waitForResponses } from './helpers.ts';
import { journeyTitle, openMemberBacklog } from './task-journey-fixture.ts';

test('引き出しで直したタスクの題・担当・ポイントが読み直しても残る', async ({ page, baseURL }) => {
  await openMemberBacklog(page, baseURL, 'サブタスクの編集');
  const title = journeyTitle('見積もりを用意する');
  const edited = journeyTitle('見積もりを送る');
  await addTaskRow(page, title);
  await page.getByRole('link', { name: title, exact: true }).click();

  const drawer = page.getByRole('dialog', { name: title, exact: true });
  const assignee = drawer.getByRole('combobox', { name: '担当', exact: true });
  const assigned = waitForResponses(page, '/task-assign');
  await assignee.selectOption({ label: 'ハルカ' });
  expect((await assigned).ok()).toBe(true);

  const pointsSaved = waitForResponses(page, '/task-update');
  await drawer.getByRole('radio', { name: '5', exact: true }).check();
  expect((await pointsSaved).ok()).toBe(true);

  await drawer.getByRole('heading', { level: 2 }).getByRole('button', { name: title }).click();
  const input = drawer.getByRole('textbox', { name: 'タイトル' });
  const marker = drawer.getByRole('group', { name: 'タイトル', exact: true }).getByRole('img', { name: 'サブタスク' });
  await marker.click();
  await expect(input).toBeFocused();
  const renamed = waitForResponses(page, '/task-update');
  await input.fill(edited);
  await input.press('Enter');
  expect((await renamed).ok()).toBe(true);

  await page.reload();
  const reloaded = page.getByRole('dialog', { name: edited, exact: true });
  await expect(reloaded).toBeVisible();
  await expect(reloaded.getByRole('combobox', { name: '担当', exact: true }).locator('option:checked')).toHaveText(
    'ハルカ',
  );
  await expect(reloaded.getByRole('radio', { name: '5', exact: true })).toBeChecked();
});
