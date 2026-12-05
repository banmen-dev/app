import { addDays } from '../src/shared/due.ts';
import { categoryCreate } from '../src/shared/operations/definition/category.ts';
import { epicCreate } from '../src/shared/operations/epic/epic-create.ts';
import { storyCreate } from '../src/shared/operations/story/story-create.ts';
import { ganttView } from '../src/shared/operations/task/gantt-view.ts';
import { taskComplete } from '../src/shared/operations/task/task-complete.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { taskUpdate } from '../src/shared/operations/task/task-update.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

test('ガントを絞ってまとめ、共有 URL で復元し、日付なしの行に期日を入れる', async ({ page, context, baseURL }) => {
  if (!baseURL) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  async function post(name: string, data: object): Promise<unknown> {
    const response = await page.request.post(`/api/aoba/${name}`, { headers, data });
    expect(response.status(), name).toBe(200);
    return response.json();
  }
  const owner = '019a0000-0000-7000-8000-000000000301';
  const { workspace_id } = workspaceCreate.output.parse(
    await post(workspaceCreate.name, {
      name: 'ガントの表示条件を確かめる',
      timezone: 'Asia/Tokyo',
      leader_user_id: owner,
    }),
  );
  const probe = '2026-11-30';
  const { today } = ganttView.output.parse(await post(ganttView.name, { workspace_id, from: probe, to: probe }));
  const { category } = categoryCreate.output.parse(await post(categoryCreate.name, { workspace_id, name: '提供準備' }));
  const { epic } = epicCreate.output.parse(
    await post(epicCreate.name, { workspace_id, title: '新機能を提供する', category_id: category.id }),
  );
  const { story } = storyCreate.output.parse(
    await post(storyCreate.name, { workspace_id, title: '提供の準備をする', epic_id: epic.id }),
  );
  const target = '案内を準備する';
  const done = '案内を確認する';
  const undated = '日付を決める';
  await post(taskCreate.name, {
    workspace_id,
    story_id: story.id,
    title: target,
    assignee_user_id: owner,
    due_on: today,
  });
  const { task } = taskCreate.output.parse(await post(taskCreate.name, { workspace_id, title: done, due_on: today }));
  await post(taskComplete.name, { workspace_id, task_id: task.id });
  await post(taskCreate.name, { workspace_id, title: undated });

  await page.goto(`/aoba/w/${workspace_id}/gantt`);
  const table = page.getByRole('table', { name: 'ガントチャート' });
  const link = (name: string) => table.getByRole('link', { name, exact: true });
  const search = page.getByRole('searchbox', { name: 'ガントチャートを検索' });
  await expect(link(done)).toBeVisible();
  await search.fill('案内');
  await search.press('Enter');
  await expect(link(undated)).toHaveCount(0);
  await expect(link(epic.title)).toBeVisible();
  await expect(link(story.title)).toBeVisible();
  const create = table.locator('tfoot').getByRole('button', { name: '末尾に課題を作成', exact: true });
  await create.press('Enter');
  const draft = table.getByRole('textbox', { name: '末尾に課題を追加' });
  await expect(draft).toBeFocused();
  const hiddenTitle = '画面を整える';
  await table.locator('tfoot').getByRole('button', { name: '期日: 未設定' }).press('Enter');
  const createDue = table.locator('tfoot input[type="date"]');
  await createDue.fill(today);
  await createDue.press('Enter');
  await draft.fill(hiddenTitle);
  await draft.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: `「${hiddenTitle}」を作りました` })).toBeVisible();
  await expect(link(hiddenTitle)).toHaveCount(0);
  await expect(draft).toHaveValue('');
  await draft.press('Escape');
  await expect(create).toBeFocused();

  await page.getByRole('checkbox', { name: '完了を隠す' }).check();
  await expect(link(done)).toHaveCount(0);
  const toolbar = page.getByRole('search', { name: 'ガントチャートの絞り込み' });
  await toolbar.getByRole('button', { name: 'ミナト', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('assignee')).toBe(owner);
  await toolbar.getByRole('button', { name: 'フィルター（1 件選択中）' }).click();
  await page
    .getByRole('dialog', { name: 'ガントチャートのフィルター' })
    .getByRole('checkbox', { name: /提供準備/ })
    .check();
  await expect.poll(() => new URL(page.url()).searchParams.get('category')).toBe(category.id);
  await page.keyboard.press('Escape');
  // グループは絞り込みの外（帯の右端）にある
  const grouping = page.locator('.board-toolbar').getByRole('combobox', { name: 'グループ' });
  await grouping.selectOption('category');
  await expect(table.getByRole('rowgroup', { name: '提供準備' }).getByRole('link', { name: target })).toBeVisible();
  await expect(link(epic.title)).toHaveCount(0);
  await expect(table.locator('tfoot')).toHaveCount(0);

  const shared = await context.newPage();
  await shared.goto(page.url());
  await expect(shared.getByRole('rowgroup', { name: '提供準備' }).getByRole('link', { name: target })).toBeVisible();
  await expect(shared.getByRole('checkbox', { name: '完了を隠す' })).toBeChecked();
  await shared.close();

  await toolbar.getByRole('button', { name: 'すべてクリア' }).click();
  await expect(table.getByRole('rowgroup', { name: '区分なし' }).getByRole('link', { name: undated })).toBeVisible();
  await grouping.selectOption('assignee');
  await expect(table.getByRole('rowgroup', { name: '担当なし' }).getByRole('link', { name: undated })).toBeVisible();
  await expect(table.getByRole('rowgroup', { name: 'ミナト' }).getByRole('link', { name: target })).toBeVisible();
  await expect
    .poll(() =>
      page.locator('.gantt').evaluate((chart) => {
        const left = [...chart.querySelectorAll('tbody tr')];
        const right = [...chart.querySelectorAll('.gantt-lane')];
        return (
          left.length === right.length &&
          left.every(
            (row, index) => Math.abs(row.getBoundingClientRect().top - right[index]!.getBoundingClientRect().top) < 1,
          )
        );
      }),
    )
    .toBe(true);

  await search.fill('該当なし');
  await search.press('Enter');
  await expect(page.getByText('表示条件に合う行はありません')).toBeVisible();
  await page.getByRole('button', { name: '絞り込みを外す' }).click();
  await expect(search).toBeFocused();
  const details = page.locator('details').filter({ has: page.locator('summary', { hasText: /^日付なし/ }) });
  await expect(details.locator('summary')).toHaveText('日付なし 1 件');
  await details.locator('summary').press('Enter');
  const undatedLink = details.getByRole('link', { name: undated });
  await undatedLink.press('Enter');
  const drawer = page.getByRole('dialog', { name: undated });
  const due = drawer.getByLabel('期日', { exact: true });
  const date = addDays(today, 2);
  const saved = page.waitForResponse((response) => response.url().endsWith(`/${taskUpdate.name}`) && response.ok());
  await due.fill(date);
  await due.press('Enter');
  await saved;
  await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(link(undated)).toHaveAccessibleDescription(`サブタスク、終了日 ${date}`);
  await expect(page.locator(`.gantt-mark[title="終了日 ${date}"]`)).toHaveCount(1);
  await expect(undatedLink).toHaveCount(0);
  await expect(details.locator('summary')).toHaveText('日付なし 0 件');

  const absent = new URL(page.url());
  absent.searchParams.set('assignee', '019a0000-0000-7000-8000-000000000999');
  await page.goto(absent.href);
  await expect(page.getByText('表示条件に合う行はありません')).toBeVisible();
  await toolbar.getByRole('button', { name: 'フィルター（1 件選択中）' }).click();
  const filterDialog = page.getByRole('dialog', { name: 'ガントチャートのフィルター' });
  const unavailable = filterDialog.getByRole('checkbox', { name: /この期間に該当なし/ });
  await expect(unavailable).toBeChecked();
  await unavailable.press('Space');
  await expect(link(target)).toBeVisible();
  await expect(filterDialog).toBeFocused();
});
