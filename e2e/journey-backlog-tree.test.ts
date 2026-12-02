import { backlogTree } from '../src/shared/operations/task/index.ts';
import { expect, test } from './fixtures.ts';
import { addEpicRow, addStoryRow, addTaskRow, chooseRowAction, chooseTreeKind, waitForResponses } from './helpers.ts';
import { rewriteOperation } from './operations.ts';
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

test('バグとタスクを起票し、種類で絞り込む', async ({ page, baseURL }) => {
  await openMemberBacklog(page, baseURL, '課題の種類');
  const epic = journeyTitle('注文の検索');
  const story = journeyTitle('注文を検索できる');
  await addEpicRow(page, epic);
  await addStoryRow(page, story, epic);

  for (const [kind, rootTitle, nestedTitle] of [
    ['バグ', '注文の件数を直す', '注文日の表示を直す'],
    ['タスク', '依存ライブラリを更新する', '開発環境を整える'],
  ] as const) {
    const root = await chooseTreeKind(page, kind);
    await root.fill(journeyTitle(rootTitle));
    await root.press('Enter');
    await expect(page.getByRole('link', { name: journeyTitle(rootTitle), exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: `「${epic}」に足す課題の種類` }).selectOption({ label: kind });
    const nested = page.getByRole('textbox', { name: `${kind}を足す: ${epic}`, exact: true });
    await nested.fill(journeyTitle(nestedTitle));
    await nested.press('Enter');
    const row = page.locator('.tree-row.is-story', {
      has: page.getByRole('link', { name: journeyTitle(nestedTitle), exact: true }),
    });
    await expect(row.getByText(kind, { exact: true })).toBeVisible();
  }

  const filter = page.getByRole('combobox', { name: '課題の種類', exact: true });
  if (!(await filter.isVisible())) await page.getByRole('button', { name: '絞り込み', exact: true }).click();
  await filter.selectOption('bug');
  await expect(page.getByRole('link', { name: epic, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: story, exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: journeyTitle('注文の件数を直す'), exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: journeyTitle('開発環境を整える'), exact: true })).toHaveCount(0);
  const status = page.getByRole('status').filter({ hasText: '件に絞りました' });
  await expect(status).toHaveText('2 件に絞りました');
  const search = page.getByRole('searchbox', { name: 'タイトルで探す' });
  await search.fill('注文日の表示');
  await search.press('Enter');
  await expect(status).toHaveText('1 件に絞りました');
  await expect(page.getByRole('link', { name: epic, exact: true })).toBeVisible();
});

test('旧版でバグの下に入ったサブタスクを木で開ける', async ({ page, baseURL }) => {
  await openMemberBacklog(page, baseURL, '旧版の親を表示する');
  const parent = journeyTitle('日付の表示を直す');
  const child = journeyTitle('年月日の表示を確認する');
  await addStoryRow(page, parent);
  await addTaskRow(page, child, parent);

  // 旧版では種類の列を参照せずに親を選べた。子が残ったまま新版で読む応答を再現する。
  await rewriteOperation(page, backlogTree, { slug: 'aoba' }, (output) => ({
    ...output,
    stories: output.stories.map((story) => (story.title === parent ? { ...story, issue_type: 'bug' as const } : story)),
  }));
  await page.reload();

  const group = page.locator('.tree > .tree-group', {
    has: page.getByRole('link', { name: parent, exact: true }),
  });
  const subtask = group.getByRole('link', { name: child, exact: true });
  await expect(group.getByText('バグ', { exact: true })).toBeVisible();
  await expect(subtask).toBeVisible();
  await group.getByRole('button', { name: `${parent}を閉じる` }).click();
  await expect(subtask).toBeHidden();
  await group.getByRole('button', { name: `${parent}を開く` }).click();
  await expect(subtask).toBeVisible();
});
