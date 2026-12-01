import type { Locator, Page } from '@playwright/test';
import { addDays } from '../src/shared/due.ts';
import { epicCreate } from '../src/shared/operations/epic/epic-create.ts';
import { sprintCreate } from '../src/shared/operations/sprint/sprint-create.ts';
import { sprintTaskAdd } from '../src/shared/operations/sprint/sprint-task-add.ts';
import { storyCreate } from '../src/shared/operations/story/story-create.ts';
import { ganttView } from '../src/shared/operations/task/gantt-view.ts';
import { taskComplete } from '../src/shared/operations/task/task-complete.ts';
import { taskCreate } from '../src/shared/operations/task/task-create.ts';
import { taskDelete } from '../src/shared/operations/task/task-delete.ts';
import { taskDependencyAdd } from '../src/shared/operations/task/task-dependency.ts';
import { taskHistory } from '../src/shared/operations/task/task-history.ts';
import { taskUpdate } from '../src/shared/operations/task/task-update.ts';
import { workspaceClose } from '../src/shared/operations/workspace/workspace-close.ts';
import { workspaceCreate } from '../src/shared/operations/workspace/workspace-create.ts';
import { expect, test } from './fixtures.ts';
import { signIn } from './helpers.ts';
import { routeOperation } from './operations.ts';

test.use({ viewport: { width: 1280, height: 900 } });

const start = '2026-11-10';
const end = addDays(start, 4);
const barFor = (page: Page, id: string) => page.locator(`[data-gantt-bar="${id}"]`);

async function setup(page: Page, baseURL: string | undefined, name: string) {
  if (!baseURL) throw new Error('baseURL が無い');
  await signIn(page.context(), baseURL, 'admin');
  const headers = { Origin: new URL(baseURL).origin };
  const request = (op: string, data: object) => page.request.post(`/api/aoba/${op}`, { headers, data });
  const created = await request(workspaceCreate.name, {
    name,
    timezone: 'Asia/Tokyo',
    leader_user_id: '019a0000-0000-7000-8000-000000000301',
  });
  expect(created.status()).toBe(200);
  const { workspace_id } = workspaceCreate.output.parse(await created.json());
  async function post(name: string, data: object) {
    const response = await request(name, { workspace_id, ...data });
    expect(response.status(), name).toBe(200);
    return response.json();
  }
  const href = `/aoba/w/${workspace_id}/gantt?week=${start}`;
  return { href, post };
}

async function grab(page: Page, bar: Locator, days: number, edge?: 'start' | 'end') {
  const handle = edge ? bar.locator(`[data-gantt-edge="${edge}"]`) : bar;
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  if (!box) throw new Error('バーが見つからない');
  const dayWidth = await bar.evaluate((element) => {
    const gantt = element.closest<HTMLElement>('.gantt')!;
    return (
      gantt.querySelector('.gantt-time')!.getBoundingClientRect().width /
      Number(gantt.style.getPropertyValue('--gantt-days'))
    );
  });
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + days * dayWidth, y, { steps: 4 });
}

test('月表示でバーを移動し、両端を引き、スプリントの補完と取り消しを確認する', async ({ page, baseURL }) => {
  const { href, post } = await setup(page, baseURL, 'バーで日程を直す');
  const { epic } = epicCreate.output.parse(await post(epicCreate.name, { title: '提供の準備' }));
  const { story } = storyCreate.output.parse(await post(storyCreate.name, { title: '配布の準備', epic_id: epic.id }));
  const { task } = taskCreate.output.parse(
    await post(taskCreate.name, { title: '手順を確認する', story_id: story.id }),
  );
  const { sprint } = sprintCreate.output.parse(
    await post(sprintCreate.name, { start_on: start, length: 5, name: '確認する期間' }),
  );
  await post(sprintTaskAdd.name, { sprint_id: sprint.id, task_ids: [task.id] });
  const read = async () => ganttView.output.parse(await post(ganttView.name, { from: start, to: addDays(end, 14) }));
  const taskBar = barFor(page, task.id);
  const undo = page.getByRole('button', { name: '「手順を確認する」の日付の変更を取り消す' });

  await page.goto(`${href}&scale=month`);
  await expect(taskBar).toHaveClass(/is-editable/);
  await expect(taskBar).toHaveClass(/is-start-filled/);
  let updates = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/task-update')) updates++;
  });
  const pending = Promise.withResolvers<void>();
  const unroute = await routeOperation(page, taskUpdate, { slug: 'aoba' }, async (call) => {
    await pending.promise;
    await call.passThrough();
  });
  try {
    await grab(page, taskBar, 2);
    await expect(page.locator('.gantt-drag-tip')).toHaveText(`開始日 ${addDays(start, 2)} ／ 期日 ${addDays(end, 2)}`);
    expect(updates).toBe(0);
    const previewOffset = await taskBar.evaluate((bar) => bar.style.getPropertyValue('--from'));
    await page.mouse.up();
    await expect(taskBar).toHaveClass(/is-saving/);
    await expect(page.locator('.gantt-drag-tip')).toHaveText('日付を保存しています');
    expect(await taskBar.evaluate((bar) => bar.style.getPropertyValue('--from'))).toBe(previewOffset);
  } finally {
    pending.resolve();
  }
  await expect(taskBar).toHaveAttribute('title', `${addDays(start, 2)}から${addDays(end, 2)}`);
  expect(updates).toBe(1);
  await unroute();
  const { entries } = taskHistory.output.parse(await post(taskHistory.name, { task_id: task.id }));
  expect(entries[0]?.changes).toEqual(
    expect.arrayContaining([
      { field: 'start_on', before: null, after: addDays(start, 2) },
      { field: 'due_on', before: null, after: addDays(end, 2) },
    ]),
  );
  expect((await read()).epics[0]?.stories[0]?.tasks[0]?.sprint_id).toBe(sprint.id);
  await undo.click();
  await expect(taskBar).toHaveClass(/is-start-filled/);
  await expect(taskBar).toHaveClass(/is-end-filled/);

  await grab(page, taskBar, 1, 'start');
  await page.mouse.up();
  await expect(taskBar).toHaveAttribute('title', `${addDays(start, 1)}から${end}（スプリントから補完）`);
  await grab(page, taskBar, -12, 'end');
  await page.mouse.up();
  const oneDay = addDays(start, 1);
  await expect(taskBar).toHaveAttribute('title', `${oneDay}から${oneDay}`);

  for (const [id, movedEnd] of [
    [story.id, addDays(oneDay, 3)],
    [epic.id, addDays(oneDay, 6)],
  ] as const) {
    const bar = barFor(page, id);
    await expect(bar).toHaveClass(/is-editable/);
    await grab(page, bar, 3);
    await page.mouse.up();
    await expect(bar).toHaveAttribute('title', `${addDays(oneDay, 3)}から${movedEnd}`);
  }
  await page.reload();
  await expect(taskBar).toHaveAttribute('title', `${oneDay}から${oneDay}`);
});

test('同時編集と完了後の書き込みが断られ、狭い幅と終了後はバーをつかめない', async ({ page, baseURL }) => {
  const { href, post } = await setup(page, baseURL, 'バーの日程の競合を確認する');
  const { task } = taskCreate.output.parse(
    await post(taskCreate.name, { title: '日程を決める', start_on: start, due_on: end }),
  );
  const { task: open } = taskCreate.output.parse(
    await post(taskCreate.name, { title: '相談する', start_on: start, due_on: end }),
  );
  const savedStart = addDays(start, 1);
  const savedEnd = addDays(end, 1);
  const bar = barFor(page, task.id);
  await page.goto(href);
  await expect(bar).toHaveClass(/is-editable/);
  await grab(page, bar, 1);
  // 別の画面から同じ日付を先に保存する。同じ結果であっても古い方に取り消しは出さない。
  await post(taskUpdate.name, { task_id: task.id, start_on: savedStart, due_on: savedEnd });
  const refused = page.waitForResponse(
    (response) => response.url().endsWith('/task-update') && response.status() === 409,
  );
  await page.mouse.up();
  await refused;
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: '日付を変えられませんでした。ほかの画面で変更されたため、最新の日付を表示します。' }),
  ).toBeVisible();
  await expect(bar).toHaveAttribute('title', `${savedStart}から${savedEnd}`);
  await expect(page.getByRole('button', { name: '「日程を決める」の日付の変更を取り消す' })).toHaveCount(0);

  await grab(page, bar, 1);
  await post(taskComplete.name, { task_id: task.id });
  const completed = page.waitForResponse(
    (response) => response.url().endsWith('/task-update') && response.status() === 409,
  );
  await page.mouse.up();
  await completed;
  await expect(bar).toHaveClass(/is-done/);
  await expect(bar).not.toHaveClass(/is-editable/);
  await expect(bar).toHaveAttribute('title', `${savedStart}から${savedEnd}`);

  await page.setViewportSize({ width: 761, height: 900 });
  const openBar = barFor(page, open.id);
  await expect(openBar).toHaveClass(/is-editable/);
  await grab(page, openBar, 1);
  const tip = page.locator('.gantt-drag-tip');
  await expect(tip).toHaveText(`開始日 ${savedStart} ／ 期日 ${savedEnd}`);
  await expect(tip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await page.mouse.up();

  await page.setViewportSize({ width: 760, height: 900 });
  await expect(openBar.locator('[data-gantt-edge="start"]')).toBeHidden();
  await grab(page, openBar, 1);
  await expect(page.locator('.gantt-drag-tip')).toHaveCount(0);
  await page.mouse.up();
  await expect(openBar).toHaveAttribute('title', `${start}から${end}`);

  await post(workspaceClose.name, {});
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await expect(openBar).not.toHaveClass(/is-editable/);
  await expect(openBar).toHaveAttribute('title', `${start}から${end}`);
});

async function connect(page: Page, from: Locator, to: Locator) {
  const grip = from.locator('[data-gantt-connect]');
  await grip.scrollIntoViewIfNeeded();
  await to.scrollIntoViewIfNeeded();
  const a = await grip.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('関係を結ぶバーが見つからない');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await expect(page.locator('.gantt-dependency-preview')).toBeVisible();
  await page.mouse.up();
}

test('バーを結び、循環の拒否を読み、線を選んで外す', async ({ page, baseURL }) => {
  const { href, post } = await setup(page, baseURL, 'ガントで前後関係を編集する');
  const create = async (title: string, start_on: string, due_on: string) =>
    taskCreate.output.parse(await post(taskCreate.name, { title, start_on, due_on })).task;
  const first = await create('素材を確認する', start, end);
  const waiting = await create('案をまとめる', addDays(start, 1), addDays(end, 2));
  const line = page.getByRole('button', { name: /素材を確認する.*案をまとめる.*終了日より前/ });
  await page.goto(href);
  await connect(page, barFor(page, first.id), barFor(page, waiting.id));
  await expect(line).toBeVisible();
  await expect(page.locator('.gantt-dependency-warning')).toBeVisible();
  await page.reload();
  await expect(line).toBeVisible();

  await connect(page, barFor(page, waiting.id), barFor(page, first.id));
  await expect(
    page.getByRole('status').filter({ hasText: /この関係を付けると、タスクが互いの完了を待つため/ }),
  ).toBeVisible();
  await expect(page.locator('.gantt-dependency-line')).toHaveCount(1);

  const click = await line.locator('.gantt-dependency-hit').evaluate((path: SVGPathElement) => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    return point.matrixTransform(path.getScreenCTM()!).toJSON() as { x: number; y: number };
  });
  await page.mouse.click(click.x, click.y);
  const dialog = page.getByRole('dialog', { name: 'タスクの前後関係' });
  await expect(dialog.getByText(/開始日が.*終了日より前/)).toBeVisible();
  await dialog.getByRole('button', { name: '関係を外す' }).click();
  await expect(line).toHaveCount(0);
  await expect(dialog).toBeHidden();
  const axis = page.getByRole('group', { name: /期間の時間軸/ });
  await expect(axis).toBeFocused();
  await page.reload();
  await expect(page.locator('.gantt-dependency-line')).toHaveCount(0);

  await post(taskDependencyAdd.name, { prerequisite_task_id: first.id, task_id: waiting.id });
  await page.reload();
  await line.press('Enter');
  await expect(dialog).toBeVisible();
  await post(taskDelete.name, { task_id: first.id });
  await dialog.getByRole('button', { name: '関係を外す' }).click();
  await expect(dialog).toBeHidden();
  await expect(axis).toBeFocused();
  await expect(line).toHaveCount(0);
});

test('折りたたみと絞り込みで隠れた相手を読み、グループの線をスクロールしても保つ', async ({ page, baseURL }) => {
  const { href, post } = await setup(page, baseURL, 'ガントで見えない関係を読む');
  const { story } = storyCreate.output.parse(await post(storyCreate.name, { title: '公開の準備' }));
  const { task: first } = taskCreate.output.parse(
    await post(taskCreate.name, { title: '稿を確認する', start_on: start, due_on: end, story_id: story.id }),
  );
  for (let row = 0; row < 12; row++) {
    await post(taskCreate.name, { title: `見直し ${row}`, start_on: start, due_on: end });
  }
  const { task: waiting } = taskCreate.output.parse(
    await post(taskCreate.name, {
      title: '稿を公開する',
      start_on: addDays(end, 1),
      due_on: addDays(end, 2),
      assignee_user_id: '019a0000-0000-7000-8000-000000000301',
    }),
  );
  await post(taskDependencyAdd.name, { prerequisite_task_id: first.id, task_id: waiting.id });

  const line = page.getByRole('button', { name: '「稿を確認する」を先に終え、「稿を公開する」が待つ' });
  const hidden = page.getByRole('button', { name: '「稿を公開する」と表示されていないタスクの関係を読む' });
  await page.goto(href);
  await expect(line).toHaveCount(1);
  await page.getByRole('button', { name: '公開の準備の配下を閉じる' }).click();
  await expect(line).toHaveCount(0);
  await hidden.click();
  const dialog = page.getByRole('dialog', { name: '稿を公開する' });
  await expect(dialog.getByText(/稿を確認する/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hidden).toBeFocused();

  await page.goto(`${href}&q=${encodeURIComponent('稿を公開する')}`);
  await expect(line).toHaveCount(0);
  await hidden.press('Enter');
  await expect(dialog.getByText(/稿を確認する/)).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto(`${href}&group=assignee`);
  await expect(page.locator('.gantt-table .gantt-group')).toHaveCount(2);
  await expect(line).toHaveCount(1);
  const clearance = () =>
    page.locator('.gantt').evaluate(
      (gantt, ids) => {
        const path = gantt.querySelector<SVGPathElement>('.gantt-dependency-stroke')!;
        const screen = path.getScreenCTM()!;
        const points = [path.getPointAtLength(0), path.getPointAtLength(path.getTotalLength())];
        return Math.max(
          ...ids.flatMap((id, index) => {
            const point = points[index]!.matrixTransform(screen);
            const bar = gantt.querySelector(`[data-gantt-bar="${id}"]`)!.getBoundingClientRect();
            return [
              Math.abs((index === 0 ? bar.right : bar.left) - point.x),
              Math.abs((bar.top + bar.bottom) / 2 - point.y),
            ];
          }),
        );
      },
      [first.id, waiting.id],
    );
  await expect.poll(clearance).toBeLessThan(1);
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await line.locator('.gantt-dependency-stroke').evaluate((path) => getComputedStyle(path).stroke);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(line.locator('.gantt-dependency-stroke')).not.toHaveCSS('stroke', light);
  const y = await page.evaluate(() => window.scrollY);
  await page.getByRole('link', { name: '見直し 11' }).scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(y);
  await expect.poll(clearance).toBeLessThan(1);

  await page.setViewportSize({ width: 760, height: 900 });
  await expect(page.locator('.gantt-dependency-grip:visible')).toHaveCount(0);
  await expect(line).toHaveCount(1);
});
