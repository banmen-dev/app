import { expect, test } from './fixtures.ts';
import {
  addEpicRow,
  addStoryRow,
  addTaskRow,
  chooseRowAction,
  chooseTreeKind,
  rowMenuItem,
  rowMenuToggle,
  waitForResponses,
} from './helpers.ts';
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
  const subtask = journeyTitle('注文の検索手順を確認する');
  await addTaskRow(page, subtask, story);
  const tree = page.locator('.tree');
  for (const [name, glyph] of [
    ['エピック', 'zap'],
    ['ストーリー', 'bookmark'],
    ['サブタスク', 'corner-down-right'],
  ]) {
    const icon = tree.getByRole('img', { name, exact: true });
    await expect(icon).toBeVisible();
    await expect(icon.locator('use')).toHaveAttribute('href', `#i-${glyph}`);
  }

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
    await expect(nested).not.toHaveAttribute('placeholder', '〇〇として、△△のために、□□したい');
    await expect(nested).toHaveAccessibleDescription('');
    await nested.fill(journeyTitle(nestedTitle));
    await nested.press('Enter');
    const row = page.locator('.tree-row.is-story', {
      has: page.getByRole('link', { name: journeyTitle(nestedTitle), exact: true }),
    });
    const icon = row.getByRole('img', { name: kind, exact: true });
    await expect(icon).toBeVisible();
    await expect(icon.locator('use')).toHaveAttribute('href', kind === 'バグ' ? '#i-bug' : '#i-square-check');
    await expect(row.getByRole('link', { name: journeyTitle(nestedTitle), exact: true })).toHaveAccessibleDescription(
      kind,
    );
  }

  for (const [title, kind] of [
    [epic, 'エピック'],
    [journeyTitle('注文の件数を直す'), 'バグ'],
    [journeyTitle('依存ライブラリを更新する'), 'タスク'],
  ]) {
    await tree.getByRole('link', { name: title, exact: true }).click();
    const drawer = page.getByRole('dialog', { name: title, exact: true });
    await drawer.getByRole('heading', { level: 2 }).getByRole('button', { name: title }).click();
    const field = drawer.getByRole('group', { name: 'タイトル', exact: true });
    await expect(field.getByRole('img', { name: kind, exact: true })).toBeVisible();
    await expect(drawer.getByText('受け入れ条件', { exact: true })).toHaveCount(0);
    await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
  }

  const filter = page.getByRole('combobox', { name: '課題の種類', exact: true });
  if (!(await filter.isVisible())) await page.getByRole('button', { name: '絞り込み', exact: true }).click();
  await filter.focus();
  await filter.selectOption('bug');
  await expect(filter).toBeFocused();
  await expect(page.locator('.issue-type-filter use')).toHaveAttribute('href', '#i-bug');
  await expect(page.getByRole('link', { name: epic, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: story, exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: journeyTitle('注文の件数を直す'), exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: journeyTitle('開発環境を整える'), exact: true })).toHaveCount(0);
  const status = page.getByRole('status').filter({ hasText: '件に絞りました' });
  await expect(status).toHaveText('2 件に絞りました');
  const search = page.getByRole('searchbox', { name: 'タイトル・課題 ID で探す' });
  await search.fill('注文日の表示');
  await search.press('Enter');
  await expect(status).toHaveText('1 件に絞りました');
  await expect(tree.getByRole('img', { name: 'バグ', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: epic, exact: true })).toBeVisible();

  await page.getByRole('button', { name: '絞り込みを外す', exact: true }).click();
  const bug = journeyTitle('注文日の表示を直す');
  const task = journeyTitle('依存ライブラリを更新する');
  const child = journeyTitle('表示の確認手順を書く');
  await addTaskRow(page, child, bug);
  await chooseRowAction(page, child, '親を移す');
  const dialog = page.getByRole('dialog', { name: `「${child}」の親を移す` });
  await dialog.getByLabel('移す先').selectOption({ label: `${task}（タスク）` });
  const moved = waitForResponses(page, '/task-move');
  await dialog.getByRole('button', { name: '移す', exact: true }).click();
  expect((await moved).ok()).toBe(true);
  await page.reload();
  const taskGroup = page.locator('.tree > .tree-group', {
    has: page.getByRole('link', { name: task, exact: true }),
  });
  await expect(taskGroup.getByRole('link', { name: child, exact: true })).toBeVisible();
  await taskGroup.getByRole('link', { name: task, exact: true }).click();
  const drawer = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: `操作: ${task}`, exact: true }) });
  await rowMenuToggle(drawer, task).click();
  await rowMenuItem(drawer, task, 'このタスクを削除する').click();
  const confirm = page.getByRole('dialog', { name: 'タスクを削除する' });
  await expect(confirm.getByRole('radio', { name: /配下を親なしで残す/ })).toBeChecked();
  await expect(confirm.getByText(/区分はタスクの区分を写します/)).toBeVisible();
});
