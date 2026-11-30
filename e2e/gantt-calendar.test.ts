import { addDays } from '../src/shared/due.ts';
import { organizationHolidayList } from '../src/shared/operations/organization/organization-holiday.ts';
import { sprintCreate } from '../src/shared/operations/sprint/sprint-create.ts';
import { sprintStart } from '../src/shared/operations/sprint/sprint-start.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { applyTheme, LAYOUT_THEMES, signIn } from './helpers.ts';

test('目盛りを URL に保ち、休日とスプリントを広い画面と狭い画面で読む', async ({ page, context, baseURL }) => {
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
      name: 'ガントの目盛りを確かめる',
      timezone: 'Asia/Tokyo',
      leader_user_id: '019a0000-0000-7000-8000-000000000301',
    }),
  );
  const { holidays } = organizationHolidayList.output.parse(await post(organizationHolidayList.name, {}));
  const holiday = holidays.find(({ name }) => name === '文化の日')!.holiday_on;
  const start = addDays(holiday, -2);
  const end = addDays(start, 13);
  const gantt = `/aoba/w/${workspace_id}/gantt`;
  const chart = page.locator('.gantt');
  const holidaySelector = `.gantt-col.is-holiday[data-date="${holiday}"]`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${gantt}?week=${start}&scale=month`);
  await expect(chart.locator(holidaySelector)).toBeVisible();
  await expect(chart.locator(holidaySelector)).toHaveCSS('border-top-style', 'solid');
  await expect(chart.locator(`${holidaySelector} .gantt-holiday-mark`)).toBeVisible();
  await expect(chart.locator('.gantt-col.is-weekend:not(.is-holiday)').first()).toHaveCSS('border-top-style', 'dashed');
  await expect(chart.locator('.gantt-table tbody tr')).toHaveCount(0);
  await expect(chart.locator('.gantt-root-draft')).toBeVisible();
  await expect(chart.locator('.gantt-lane')).toHaveCount(1);

  const { sprint } = sprintCreate.output.parse(
    await post(sprintCreate.name, { workspace_id, start_on: start, length: 14, name: '公開準備' }),
  );
  await post(sprintStart.name, { workspace_id, sprint_id: sprint.id });
  await post(taskCreate.name, {
    workspace_id,
    title: '確認表を用意する',
    start_on: holiday,
    due_on: addDays(holiday, 2),
  });

  await page.goto(`${gantt}?week=${start}`);
  const bar = chart.locator('.gantt-bar.is-task');
  const band = chart.locator('.gantt-band.is-active');
  await expect(page.getByRole('radio', { name: '週', exact: true })).toBeChecked();
  await expect(chart.locator('.gantt-col.is-weekend')).toHaveCount(12);
  await expect(chart.locator(holidaySelector)).toBeVisible();
  await expect(band).toContainText('進行中 公開準備');
  await expect(band).toHaveAttribute('title', `進行中 公開準備 ${start}から${end}`);

  for (const { label, scale, tickCount } of [
    { label: '日', scale: 'day', tickCount: 42 },
    { label: '月', scale: 'month', tickCount: 18 },
  ]) {
    await page.getByRole('radio', { name: label, exact: true }).check();
    await expect(page).toHaveURL(`${gantt}?week=${start}&scale=${scale}`);
    await expect(chart).toHaveAttribute('data-scale', scale);
    await expect(chart.locator('.gantt-axis-row').last().locator('.gantt-cell')).toHaveCount(tickCount);
    await expect
      .poll(() =>
        bar.evaluate((element, selector) => {
          const timeline = element.closest('.gantt-time')!;
          const column = timeline.querySelector(selector)!;
          const dayWidth = column.getBoundingClientRect().width;
          const barRect = element.getBoundingClientRect();
          return (
            Math.abs(barRect.left - column.getBoundingClientRect().left) < 1 &&
            Math.abs(barRect.width - 3 * dayWidth) < 1
          );
        }, holidaySelector),
      )
      .toBe(true);
  }

  await page.reload();
  await expect(page.getByRole('radio', { name: '月', exact: true })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of LAYOUT_THEMES) {
    await applyTheme(page, theme);
    await expect
      .poll(() =>
        chart.evaluate((element) => {
          const row = element.querySelector('tbody tr')!.getBoundingClientRect();
          const lane = element.querySelector('.gantt-lane')!.getBoundingClientRect();
          return Math.abs(row.top - lane.top) < 1 && document.documentElement.scrollWidth === window.innerWidth;
        }),
      )
      .toBe(true);
  }
  await page.locator('summary').filter({ hasText: '休日とスプリントの詳細' }).press('Enter');
  await expect(page.getByText(`${holiday} 文化の日`, { exact: true })).toBeVisible();
  await expect(page.getByText(`進行中 公開準備 ${start}から${end}`, { exact: true })).toBeVisible();

  await page.goto(`${gantt}?week=2035-12-08&scale=month`);
  await page.getByRole('link', { name: '次の月へ' }).click();
  await expect(page).toHaveURL(`${gantt}?week=2036-01-08&scale=month`);
  await expect(chart).toHaveAttribute('data-scale', 'month');
  await page.getByRole('button', { name: '今日', exact: true }).click();
  await expect(page).toHaveURL(`${gantt}?scale=month`);
  await expect(chart.locator('.gantt-today-label')).toBeInViewport();
});
