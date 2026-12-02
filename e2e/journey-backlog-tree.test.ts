import { expect, test } from './fixtures.ts';
import { addEpicRow, addStoryRow, addTaskRow, chooseRowAction, waitForResponses } from './helpers.ts';
import { journeyTitle, openMemberBacklog } from './task-journey-fixture.ts';

test('エピック・ストーリー・タスクを起票し、並べ替えと親の移動が読み直しても残る', async ({ page, baseURL }) => {
  await openMemberBacklog(page, baseURL, '起票と並べ替え');
  const epic = journeyTitle('会員向けの案内を出す');
  const story = journeyTitle('会員が利用手順を読める');
  const draft = journeyTitle('案内の原稿を書く');
  const review = journeyTitle('案内の原稿を確認する');
  const publish = journeyTitle('案内を公開する');

  await addEpicRow(page, epic);
  await addStoryRow(page, story, epic);
  await addTaskRow(page, draft, story);
  await addTaskRow(page, review, story);
  await addTaskRow(page, publish);

  const epicGroup = page.locator('.tree > .tree-group', {
    has: page.getByRole('link', { name: epic, exact: true }),
  });
  const storyGroup = epicGroup.locator('.tree-group', {
    has: page.getByRole('link', { name: story, exact: true }),
  });
  const children = storyGroup.locator('.entry-title');
  const rootTasks = page.locator('.tree > div:not(.tree-group) .entry-title');
  await expect(children).toHaveText([draft, review]);
  await expect(rootTasks).toHaveText([publish]);

  const reordered = waitForResponses(page, '/task-move');
  await chooseRowAction(page, draft, '下へ');
  expect((await reordered).ok()).toBe(true);
  await expect(children).toHaveText([review, draft]);

  await chooseRowAction(page, publish, '親を移す');
  const dialog = page.getByRole('dialog', { name: `「${publish}」の親を移す` });
  await dialog.getByLabel('移す先').selectOption({ label: story });
  const moved = waitForResponses(page, '/task-move');
  await dialog.getByRole('button', { name: '移す', exact: true }).click();
  expect((await moved).ok()).toBe(true);
  await expect(children).toHaveText([review, draft, publish]);

  await page.reload();
  await expect(children).toHaveText([review, draft, publish]);
  await expect(rootTasks).toHaveCount(0);
});
