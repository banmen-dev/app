import { addDays, weekEndOf } from '../src/shared/due.ts';
import { epicCreate } from '../src/shared/operations/epic/epic-create.ts';
import { storyCreate } from '../src/shared/operations/story/story-create.ts';
import { ganttView } from '../src/shared/operations/task/gantt-view.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { taskUpdate } from '../src/shared/operations/task/task-update.ts';
import { workspaceClose } from '../src/shared/operations/workspace/workspace-close.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';

test.use({ viewport: { width: 1280, height: 900 } });

test('タブから計画の木と期間を読み、引き出しで期日を直す', async ({ page, context, baseURL }) => {
  if (baseURL === undefined) throw new Error('baseURL が無い');
  await signIn(context, baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  async function post(name: string, data: object): Promise<unknown> {
    const response = await page.request.post(`/api/aoba/${name}`, { headers, data });
    expect(response.status(), name).toBe(200);
    return response.json();
  }
  const { workspace_id } = workspaceCreate.output.parse(
    await post(workspaceCreate.name, {
      name: 'ガントの画面を確かめる',
      timezone: 'Asia/Tokyo',
      leader_user_id: '019a0000-0000-7000-8000-000000000301',
    }),
  );
  const probe = '2026-11-30';
  const { today, week_start } = ganttView.output.parse(
    await post(ganttView.name, { workspace_id, from: probe, to: probe }),
  );
  const { epic } = epicCreate.output.parse(await post(epicCreate.name, { workspace_id, title: '提供の準備' }));
  const { story } = storyCreate.output.parse(
    await post(storyCreate.name, {
      workspace_id,
      epic_id: epic.id,
      title: '提供日程を整える',
      start_on: addDays(today, 1),
      due_on: addDays(today, 1),
    }),
  );
  const title = '見積もりを送る';
  const dueOn = addDays(today, 2);
  await post(taskCreate.name, { workspace_id, story_id: story.id, title, start_on: today, due_on: dueOn });
  await post(taskCreate.name, { workspace_id, title: '連絡する日', due_on: addDays(today, -1) });
  await post(taskCreate.name, { workspace_id, title: '日付のない行' });
  const rangeEnd = addDays(weekEndOf(today, week_start), 28);
  await post(taskCreate.name, {
    workspace_id,
    title: '告知の仕上げ',
    start_on: addDays(rangeEnd, -1),
    due_on: rangeEnd,
  });
  await post(taskCreate.name, { workspace_id, title: '告知を掲載する日', due_on: rangeEnd });

  const workspace = `/aoba/w/${workspace_id}`;
  await page.goto(workspace);
  await page
    .getByRole('navigation', { name: 'ワークスペースの画面' })
    .getByRole('link', { name: 'ガント', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'ガントチャート' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'パンくず' }).locator('[aria-current="page"]')).toHaveText(
    'ガント',
  );
  const table = page.getByRole('table', { name: 'ガントチャート' });
  const taskLink = table.getByRole('link', { name: title, exact: true });
  const bar = page.locator(`.gantt-bar.is-task:not([title$="${rangeEnd}"])`);
  await expect(table.getByRole('link', { name: '提供の準備', exact: true })).toHaveAccessibleDescription(/^エピック、/);
  await expect(table.getByRole('link', { name: '提供日程を整える', exact: true })).toHaveAccessibleDescription(
    /^ストーリー、/,
  );
  await expect(page.locator('.gantt-short-label:not(.is-before)')).toHaveCount(3);
  await expect(page.locator('.gantt-short-label.is-before')).toHaveCount(1);
  await expect(page.locator('.gantt-mark.is-label-before')).toHaveAttribute('title', `終了日 ${rangeEnd}`);
  await expect(taskLink).toHaveAccessibleDescription(`サブタスク、${today}から${dueOn}`);
  await expect(bar).toHaveAttribute('title', `${today}から${dueOn}`);
  await expect(page.locator('.gantt-bar.is-epic.is-start-filled.is-end-filled')).toHaveAttribute(
    'title',
    `${today}（配下から補完）から${dueOn}（配下から補完）`,
  );
  await expect(page.locator('.gantt-bar.is-story')).not.toHaveClass(/is-start-filled|is-end-filled/);
  await expect(page.locator('.gantt-mark.is-end.is-overdue')).toHaveCount(1);
  await expect(page.getByText('日付なし 1 件')).toBeVisible();
  const todayLabel = page.locator('.gantt-today-label');
  await expect(todayLabel).toHaveAttribute('title', today);
  const todayHasOwnRow = () =>
    page.locator('.gantt-time').evaluate((timeline) => {
      const label = timeline.querySelector('.gantt-today-label')?.getBoundingClientRect();
      const body = timeline.querySelector('.gantt-body')?.getBoundingClientRect();
      const headings = Array.from(timeline.querySelectorAll('.gantt-axis-row'), (row) => row.getBoundingClientRect());
      return Boolean(
        label &&
        body &&
        headings.length &&
        headings.every((row) => row.bottom <= label.top) &&
        label.bottom <= body.top,
      );
    });
  await expect.poll(todayHasOwnRow).toBe(true);

  await table.getByRole('button', { name: '提供の準備の配下を閉じる' }).press('Enter');
  await expect(taskLink).toHaveCount(0);
  await table.getByRole('button', { name: '提供の準備の配下を開く' }).press('Enter');
  await taskLink.press('Enter');
  const drawer = page.getByRole('dialog', { name: title });
  const due = drawer.getByLabel('期日', { exact: true });
  const newDue = addDays(today, 4);
  const saved = page.waitForResponse((response) => response.url().endsWith(`/${taskUpdate.name}`) && response.ok());
  await due.fill(newDue);
  await due.press('Enter');
  await saved;
  await drawer.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(taskLink).toBeFocused();
  await expect(bar).toHaveAttribute('title', `${today}から${newDue}`);
  await expect(bar).toHaveCSS('width', '80px');

  await page.getByRole('link', { name: '次の週へ' }).click();
  await expect(page).toHaveURL(`${workspace}/gantt?week=${addDays(today, 7)}`);
  await page.getByRole('button', { name: '今日', exact: true }).click();
  await expect(page).toHaveURL(`${workspace}/gantt`);
  await expect(page.locator('.gantt-today-label')).toBeInViewport();

  await post(workspaceClose.name, { workspace_id });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${workspace}/gantt?week=invalid`);
  await expect(taskLink).toHaveAttribute('href', /\/gantt\?task=/);
  await expect(bar).toHaveAttribute('title', `${today}から${newDue}`);
  await expect(page.locator('.gantt-draft')).toHaveCount(0);
  await expect.poll(todayHasOwnRow).toBe(true);
  const rowsAligned = () =>
    page.locator('.gantt').evaluate((chart) => {
      const rows = Array.from(chart.querySelectorAll('tbody tr'), (row) => row.getBoundingClientRect().top);
      const lanes = Array.from(chart.querySelectorAll('.gantt-lane'), (lane) => lane.getBoundingClientRect().top);
      return (
        rows.length > 0 && rows.length === lanes.length && rows.every((top, index) => Math.abs(top - lanes[index]!) < 1)
      );
    });
  await expect.poll(rowsAligned).toBe(true);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await expect.poll(rowsAligned).toBe(true);
});
