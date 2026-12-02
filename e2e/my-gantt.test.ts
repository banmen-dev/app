import { todayIn } from '../src/shared/clock.ts';
import { addDays } from '../src/shared/due.ts';
import { myGantt } from '../src/shared/operations/organization/my-gantt.ts';
import { organizationHolidayList } from '../src/shared/operations/organization/organization-holiday.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { failOperation, mockOperation } from './operations.ts';

const timezoneId = 'Pacific/Kiritimati';
test.use({ timezoneId });

test('左のメニューから自分のガントを開き、所属先を1枚の時間軸で読み、引き出しを開く', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  const me = '019a0000-0000-7000-8000-000000000301';
  const today = todayIn(timezoneId);
  async function post(name: string, data: object): Promise<unknown> {
    const result = await page.request.post(`/api/aoba/${name}`, { data, headers });
    expect(result.status(), name).toBe(200);
    return result.json();
  }

  const suffix = crypto.randomUUID().slice(0, 8);
  const groups = ['自分のガントの設計', '自分のガントの検証'].map((name) => `${name} ${suffix}`);
  const title = (index: number) => `担当の予定 ${index} ${suffix}`;
  const taskIds: string[] = [];
  for (const [index, name] of groups.entries()) {
    const { workspace_id } = workspaceCreate.output.parse(
      await post(workspaceCreate.name, { name, timezone: 'Pacific/Honolulu', leader_user_id: me }),
    );
    const { task } = taskCreate.output.parse(
      await post(taskCreate.name, {
        workspace_id,
        title: title(index),
        assignee_user_id: me,
        start_on: today,
        due_on: addDays(today, 2),
      }),
    );
    taskIds.push(task.id);
    await post(taskCreate.name, { workspace_id, title: '担当なしの予定', start_on: today });
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/aoba');
  await page.locator('#app-nav').getByRole('link', { name: '自分のガント', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: '自分のガント' })).toBeVisible();
  const chart = page.locator('.gantt');
  await expect(chart.locator('.gantt-axis')).toHaveCount(1);
  await expect(chart.locator('.gantt-today-label')).toHaveAttribute('title', today);
  await expect(chart.locator('.gantt-col.is-weekend').first()).toBeVisible();
  await expect(chart.locator('.gantt-band')).toHaveCount(0);
  for (const [index, name] of groups.entries()) {
    const group = chart.getByRole('rowgroup', { name });
    await expect(group.getByRole('link', { name: title(index) })).toBeVisible();
    await expect(group.getByRole('link', { name: '担当なしの予定' })).toHaveCount(0);
    await expect(chart.locator(`[data-task-lane="${taskIds[index]}"] .gantt-bar`)).toBeVisible();
  }

  for (const [label, scale] of [
    ['日', 'day'],
    ['月', 'month'],
  ] as const) {
    await page.getByRole('radio', { name: label, exact: true }).check();
    await expect(chart).toHaveAttribute('data-scale', scale);
  }
  const task = chart.getByRole('link', { name: title(0) });
  await task.press('Enter');
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText(title(0));
  await drawer.getByRole('button', { name: '真ん中', exact: true }).click();
  await expect(drawer.getByRole('button', { name: '真ん中', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(task).toBeFocused();

  await task.press('Enter');
  const start = drawer.getByLabel('開始日', { exact: true });
  await expect(start).toHaveValue(today);
  const restore = await failOperation(page, myGantt, { slug: 'aoba' }, 500, 'internal');
  const failedRead = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/aoba/my-gantt' && response.status() === 500,
  );
  await start.fill(addDays(today, 1));
  await start.press('Enter');
  await failedRead;
  await expect(start).toHaveValue(addDays(today, 1));
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('前に読み込んだ内容を表示しています');
  await expect(task).toBeVisible();
  await restore();
  await page.getByRole('button', { name: 'もう一度試す', exact: true }).click();
  await expect(page.getByText(/前に読み込んだ内容を表示しています/)).toHaveCount(0);

  const { holidays } = organizationHolidayList.output.parse(await post(organizationHolidayList.name, {}));
  const holiday = holidays.find(({ name }) => name === '文化の日')!;
  await page.goto(`/aoba/gantt?week=${holiday.holiday_on}`);
  await expect(chart.locator(`.gantt-col.is-holiday[data-date="${holiday.holiday_on}"]`)).toBeVisible();
  await page.goto('/hibari/gantt');
  await expect(page.getByRole('heading', { level: 1, name: '自分のガント' })).toBeVisible();
  await expect(page.getByText(groups[0]!, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: title(0) })).toHaveCount(0);
});

test('担当タスクがないときは空の状態を表示する', async ({ page, context, baseURL }) => {
  await signIn(context, baseURL, 'admin');
  await mockOperation(
    page,
    myGantt,
    { slug: 'aoba' },
    {
      workspaces: [],
      holidays: [],
      undated_count: 0,
      has_tasks: false,
    },
  );
  await page.goto('/aoba/gantt');
  await expect(page.getByText('自分が担当するサブタスクはありません')).toBeVisible();
  await expect(page.getByRole('link', { name: 'バックログを開く', exact: true })).toBeVisible();
  await expect(page.locator('.gantt')).toHaveCount(0);
});
