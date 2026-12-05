import { addDays } from '../src/shared/due.ts';
import { storyComplete } from '../src/shared/operations/story/story-complete.ts';
import { ganttView } from '../src/shared/operations/task/gantt-view.ts';
import { taskUpdate } from '../src/shared/operations/task/task-update.ts';
import { taskDetail } from '../src/shared/operations/task/task-detail.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { storyCreate } from '../src/shared/operations/story/story-create.ts';
import { workspaceClose } from '../src/shared/operations/workspace/workspace-close.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { dragTo, rowMenuItem, rowMenuToggle, signIn, waitForResponses } from './helpers.ts';
import { failOperation, routeOperation } from './operations.ts';

test.use({ viewport: { width: 1280, height: 900 } });

test('ガントの左表で起票、担当の変更、並べ替えと親の移動をする', async ({ page, context, baseURL }) => {
  if (!baseURL) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  async function post(name: string, data: object): Promise<unknown> {
    const response = await page.request.post(`/api/aoba/${name}`, { headers, data });
    expect(response.status(), name).toBe(200);
    return response.json();
  }

  const { workspace_id } = workspaceCreate.output.parse(
    await post(workspaceCreate.name, {
      name: 'ガントの左表を確かめる',
      timezone: 'Asia/Tokyo',
      leader_user_id: '019a0000-0000-7000-8000-000000000301',
    }),
  );
  const workspace = `/aoba/w/${workspace_id}`;
  await page.goto(`${workspace}/gantt`);
  await page.getByRole('radio', { name: '月', exact: true }).check();
  await expect(page.locator('.gantt')).toHaveAttribute('data-scale', 'month');
  const table = page.getByRole('table', { name: 'ガントチャート' });
  const link = (title: string) => table.getByRole('link', { name: title, exact: true });
  const row = (title: string) =>
    table.getByRole('row').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  const root = page.locator('.gantt-root-draft');

  const createTrigger = root.getByRole('button', { name: '末尾に課題を作成', exact: true });
  const rootInput = root.getByRole('textbox', { name: '末尾に課題を追加' });
  const kindSelect = root.getByRole('combobox', { name: '足す種類' });
  const { today } = ganttView.output.parse(
    await post(ganttView.name, { workspace_id, from: '2026-11-30', to: '2026-11-30' }),
  );
  const due = addDays(today, 1);
  await expect(table.locator('tbody [data-row-id]')).toHaveCount(0);
  await expect(rootInput).toHaveCount(0);
  await createTrigger.press('Enter');
  await expect(rootInput).toBeFocused();
  await expect(kindSelect.locator('option')).toHaveText(['エピック', 'ストーリー', 'バグ', 'タスク', 'サブタスク']);

  async function addRoot(kind: string, title: string) {
    await kindSelect.selectOption(kind);
    if (kind === 'story') await expect(rootInput).toHaveAccessibleDescription(/ユーザーの視点から書けます/);
    await root.getByRole('button', { name: '期日: 未設定' }).press('Enter');
    const date = root.locator('input[type="date"]');
    await date.fill(due);
    await date.press('Enter');
    await rootInput.fill(title);
    await rootInput.press('Enter');
    await expect(link(title)).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: `「${title}」を作りました` })).toBeVisible();
    await expect(rootInput).toHaveValue('');
    await expect(rootInput).toBeFocused();
  }

  const first = '受付の画面を直す';
  const second = '確認メールを送る';
  const parent = '申し込み時の表示を直す';
  const epic = '申し込みを改善する';
  const story = '申し込みを受けられる';
  const bug = '申し込み後の表示を直す';
  const task = '申し込み手順を整える';
  const olderTask = '過去の受付手順を確認する';
  const olderDue = addDays(today, -200);
  await addRoot('epic', '申し込みの手順を決める');
  await addRoot('epic', epic);
  const { story: closed } = storyCreate.output.parse(
    await post(storyCreate.name, { workspace_id, title: '受け付けを終える' }),
  );
  await post(storyComplete.name, { workspace_id, story_id: closed.id });

  await post(storyCreate.name, { workspace_id, title: parent, issue_type: 'bug', due_on: due });
  await post(taskCreate.name, { workspace_id, title: olderTask, due_on: olderDue });
  await addRoot('story', story);
  await addRoot('bug', bug);
  await addRoot('issueTask', task);
  await addRoot('task', first);
  const created = ganttView.output.parse(await post(ganttView.name, { workspace_id, from: olderDue, to: due }));
  expect(created.epics.at(-1)).toMatchObject({ title: epic, due_on: due });
  expect(created.stories.slice(-3)).toMatchObject([
    { title: story, issue_type: 'story', due_on: due },
    { title: bug, issue_type: 'bug', due_on: due },
    { title: task, issue_type: 'task', due_on: due },
  ]);
  expect(created.tasks).toMatchObject([
    { title: olderTask, due_on: olderDue },
    { title: first, due_on: due },
  ]);
  await rootInput.press('Escape');
  await expect(createTrigger).toBeFocused();
  await expect(rootInput).toHaveCount(0);

  const gapPending = Promise.withResolvers<void>();
  const releaseGap = await routeOperation(page, storyCreate, { slug: 'aoba' }, async (call) => {
    await gapPending.promise;
    await call.fail(503, 'unavailable');
  });
  const gap = table.getByRole('textbox', { name: '行の間に課題を追加' });
  try {
    await rowMenuToggle(table, story).press('Enter');
    await rowMenuItem(table, story, '上に追加').press('Enter');
    await table.locator('tbody .gantt-insert-draft').getByRole('combobox', { name: '足す種類' }).selectOption('story');
    await gap.fill('公開前に確認する');
    await gap.press('Enter');
    await expect(createTrigger).toHaveAttribute('aria-disabled', 'true');
    await expect(createTrigger).toHaveAccessibleDescription('作っています');
    await createTrigger.focus();
    await page.keyboard.press('Enter');
    await expect(rootInput).toHaveCount(0);
  } finally {
    gapPending.resolve();
  }
  await expect(createTrigger).toBeEnabled();
  await releaseGap();
  await gap.press('Escape');

  await expect(table.locator('tbody .gantt-draft')).toHaveCount(0);
  await expect(row(parent).locator('.tree-caret')).toHaveCount(0);
  await link(parent).click();
  const parentDrawer = page.getByRole('dialog', { name: parent, exact: true });
  const childDraft = parentDrawer.getByRole('textbox', { name: 'サブタスクを足す', exact: true });
  await childDraft.fill(second);
  await childDraft.press('Enter');
  await expect(parentDrawer.getByRole('link', { name: second, exact: true })).toBeVisible();
  await expect(childDraft).toHaveValue('');
  await parentDrawer.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(parentDrawer).toBeHidden();
  await expect(link(second)).toBeVisible();
  await expect(table.locator('tbody .gantt-draft')).toHaveCount(0);
  await row(parent)
    .getByRole('button', { name: `${parent}の配下を閉じる` })
    .click();
  await expect(link(second)).toHaveCount(0);
  await row(parent)
    .getByRole('button', { name: `${parent}の配下を開く` })
    .click();
  await expect(link(second)).toBeVisible();

  // 担当はアイコン（アバター）だけのボタン。未担当は空のアバターで、名前は読み上げの名前で伝える
  await expect(row(first).locator('.attr-icon-btn .avatar.is-none')).toHaveCount(1);
  await row(first).getByRole('button', { name: '担当: 未設定' }).click();
  // 一覧は担当なし、自分（「<名前>（自分）」）、ほかの人の順
  const assigneeItems = page.getByRole('menu', { name: '担当を選ぶ' }).getByRole('menuitemradio');
  // 行の頭のアバター（頭文字と「?」）は読み上げから外すので、項目の名前で比べる
  await expect(assigneeItems.nth(0)).toHaveAccessibleName('担当なし');
  await expect(assigneeItems.nth(1)).toHaveAccessibleName('ミナト（自分）');
  const assigned = waitForResponses(page, '/task-assign');
  await assigneeItems.nth(1).click();
  expect((await assigned).ok()).toBe(true);
  // 選んだ直後は、読んだ候補から名前を引いてアバターと title を出す（読み直した後は行の担当から引く）。
  // アバターは title を持たず、ボタンの title が名前を伝える
  const assigneeIcon = row(first).locator('.attr-icon-btn');
  await expect(assigneeIcon).toHaveAttribute('title', 'ミナト');
  await expect(assigneeIcon.locator('.avatar:not(.is-none)')).toHaveText('ミ');
  await page.reload();
  await expect(row(first).getByRole('button', { name: '担当: ミナト' })).toBeVisible();
  await expect(assigneeIcon).toHaveAttribute('title', 'ミナト');
  await expect(assigneeIcon.locator('.avatar:not(.is-none)')).toHaveText('ミ');

  const tasks = table.locator('[data-task-id]');
  await expect(tasks).toHaveText([second, first]);
  await rowMenuToggle(table, first).press('Enter');
  await rowMenuItem(table, first, '親を移す').press('Enter');
  const firstMove = page.getByRole('combobox', { name: '移す先' });
  const parentId = await link(parent).getAttribute('data-story-id');
  expect(parentId).not.toBeNull();
  await expect(firstMove).toHaveValue(parentId!);
  await firstMove.press('Escape');

  await rowMenuToggle(table, parent).press('Enter');
  await expect(rowMenuItem(table, parent, 'このバグを削除する')).toBeVisible();
  await page.keyboard.press('Escape');

  const grip = row(first).locator('.grip');
  await dragTo(page, grip, row(closed.title), 'middle');
  await expect(page.getByRole('status').filter({ hasText: '完了した課題の下へは移せません。' })).toBeVisible();
  await expect(tasks).toHaveText([second, first]);
  await dragTo(page, grip, row(parent), 'middle', async () => {
    await expect(row(parent)).toHaveAttribute('data-drop', 'into');
  });
  await expect(row(first).locator('.gantt-title-in')).toHaveCSS('padding-inline-start', '16px');

  async function keyAction(title: string, action: string) {
    await rowMenuToggle(table, title).press('Enter');
    const item = rowMenuItem(table, title, action);
    await expect(item).toBeEnabled();
    await item.press('Enter');
  }

  await keyAction(first, '上へ');
  await expect(tasks).toHaveText([first, second]);
  await keyAction(first, '下へ');
  await expect(tasks).toHaveText([second, first]);
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await dragTo(page, grip, row(second), 'top', async () => {
    await expect(row(second)).toHaveAttribute('data-drop', 'before');
  });
  await expect(tasks).toHaveText([first, second]);

  const nav = page.getByRole('navigation', { name: 'ワークスペースの画面' });
  const tree = page.locator('.tree');
  await nav.getByRole('link', { name: 'バックログ', exact: true }).click();
  await expect(tree.locator('[data-task-id]')).toHaveText([first, second, olderTask]);
  await expect(tree.getByRole('button', { name: '担当: ミナト' })).toBeVisible();
  await nav.getByRole('link', { name: 'ガント', exact: true }).click();

  const secondId = await link(second).getAttribute('data-task-id');
  await keyAction(second, '親を移す');
  const dialog = page.getByRole('dialog', { name: `「${second}」の親を移す` });
  await expect(dialog.getByRole('option', { name: closed.title })).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: '移す先' })).toHaveAccessibleDescription(
    /完了した課題の下へは移せません/,
  );
  const moved = waitForResponses(page, '/task-move');
  await dialog.getByRole('button', { name: '移す', exact: true }).press('Enter');
  expect((await moved).ok()).toBe(true);
  const details = taskDetail.output.parse(await post(taskDetail.name, { workspace_id, task_id: secondId }));
  expect(details.story).toBeNull();
  await expect(row(second).locator('.gantt-title-in')).toHaveCSS('padding-inline-start', '0px');

  await dragTo(page, grip, root, 'middle', async () => {
    await expect(root).toHaveAttribute('data-drop', 'into');
  });
  await expect(row(first).locator('.gantt-title-in')).toHaveCSS('padding-inline-start', '0px');
  await dragTo(page, grip, row(parent), 'middle');
  await expect(row(first).locator('.gantt-title-in')).toHaveCSS('padding-inline-start', '16px');

  const firstId = await link(first).getAttribute('data-task-id');
  await post(taskUpdate.name, { workspace_id, task_id: firstId, due_on: addDays(today, -1) });
  await page.reload();
  await page.setViewportSize({ width: 800, height: 844 });
  await expect.poll(async () => (await page.locator('.gantt-scroll').boundingBox())?.width ?? 0).toBeGreaterThan(100);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await createTrigger.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await createTrigger.press('Enter');
  await expect(rootInput).toBeFocused();
  await kindSelect.selectOption('story');
  await expect(rootInput).toHaveAttribute('placeholder', '題を入力');
  await expect(rootInput).toHaveAccessibleDescription(/〇〇として、△△のために、□□したい/);
  await kindSelect.selectOption('task');
  const compactAssignee = row(first).getByRole('button', { name: '担当: ミナト' });
  await expect(row(first).locator('.gantt-compact-state').getByText('期日切れ')).toBeVisible();
  // 期日切れの札は担当のアイコンの隣で切れない（toBeVisible は overflow で切れた分を見ないので、左表の右端と比べる）
  await expect
    .poll(() =>
      row(first)
        .locator('.gantt-compact-state')
        .evaluate((state) => {
          const cell = state.closest('th');
          return (
            state.children.length > 0 &&
            [...state.children].every(
              (chip) => cell !== null && chip.getBoundingClientRect().right <= cell.getBoundingClientRect().right + 0.5,
            )
          );
        }),
    )
    .toBe(true);
  await expect(compactAssignee).toBeVisible();
  await expect.poll(async () => (await compactAssignee.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => (await compactAssignee.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await compactAssignee.click();
  await expect(page.getByRole('menu', { name: '担当を選ぶ' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(grip).toBeHidden();
  await rootInput.fill('あ'.repeat(201));
  await rootInput.press('Enter');
  await expect(root.getByRole('alert')).toContainText('200');
  await expect
    .poll(() =>
      table.evaluate((node) => {
        const chart = node.closest('.gantt');
        const rows = Array.from(node.querySelectorAll('tbody tr, tfoot tr'));
        const lanes = Array.from(chart?.querySelectorAll('.gantt-lane') ?? []);
        return (
          rows.length === lanes.length &&
          rows.every(
            (row, index) => Math.abs(row.getBoundingClientRect().top - lanes[index]!.getBoundingClientRect().top) < 1,
          )
        );
      }),
    )
    .toBe(true);

  // 書き込みと再取得の結果を別々に扱い、書き直して二重に作ることを防ぐ。
  const restoreGanttView = await failOperation(page, ganttView, { slug: 'aoba' }, 503, 'unavailable');
  const afterRetry = '帳票を照合する';
  await rootInput.fill(afterRetry);
  await rootInput.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: '作成しました。ガントチャートを読み直すと' })).toBeVisible();
  await expect(rootInput).toHaveAttribute('readonly', '');
  await rootInput.press('Escape');
  await expect(createTrigger).toHaveAttribute('aria-disabled', 'true');
  await expect(createTrigger).toHaveAccessibleDescription(/ガントチャートを読み直せませんでした/);
  await expect(createTrigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rootInput).toHaveCount(0);
  await restoreGanttView();
  await page.getByRole('button', { name: 'もう一度試す', exact: true }).press('Enter');
  await expect(link(afterRetry)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ガントチャート', level: 1 })).toBeFocused();

  await post(workspaceClose.name, { workspace_id });
  await page.goto(`${workspace}/gantt`);
  await expect(link(first)).toBeVisible();
  await expect(page.locator('[data-draft-row]')).toHaveCount(0);
  await expect(rowMenuToggle(table, first)).toHaveCount(0);
  await expect(row(first).getByRole('button', { name: /^担当/ })).toHaveCount(0);
  await expect(grip).toHaveCount(0);
});
