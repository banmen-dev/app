import { expect, test } from 'vitest';
import { monthIn } from '../src/shared/clock.ts';
import { COMPLETION_PAGE_SIZE, completionList } from '../src/shared/operations/task/completion-list.ts';
import { createApp } from '../src/server/app.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  AT,
  createCategory,
  createCompletion,
  createMembership,
  createSprint,
  createTask,
  createUser,
} from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);
const read = (target: Target, input: Record<string, unknown> = {}) =>
  post(app, completionList, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, ...input },
  });

async function readList(target: Target, input: Record<string, unknown> = {}) {
  const response = await read(target, input);
  expect(response.status).toBe(200);
  return completionList.output.parse(await response.json());
}

test('完了日時はワークスペースの月境界で絞り、削除済みの区分も記録から集計する', async () => {
  const target = await createTarget();
  const { organization, workspace } = target;
  const actor = target.member.userId!;
  const former = await createUser(organization, { name: 'ナツメ', disabled_at: AT });
  await createMembership(organization, workspace.id, former.id, { left_at: AT, left_on: '2026-10-20' });
  const oldCategory = await createCategory(organization, workspace.id, { name: '旧保守', deleted_at: AT });
  const category = await createCategory(organization, workspace.id);
  const sprint = await createSprint(organization, workspace.id, { name: null });
  const task = await createTask(organization, workspace.id, actor, { points: 13, deleted_at: AT });
  const placed = await createCompletion(organization, workspace.id, task.id, actor, {
    completed_at: '2026-09-30T15:00:00.000Z',
    billing_month: '2026-11',
    category_id: oldCategory.id,
    sprint_id: sprint.id,
    assignee_user_id: former.id,
    points: 5,
  });
  const unestimated = await createCompletion(organization, workspace.id, task.id, actor, {
    completed_at: '2026-10-31T14:59:59.999Z',
  });
  const earlier = await createCompletion(organization, workspace.id, task.id, actor, {
    completed_at: '2026-09-30T14:59:59.999Z',
  });
  await createCompletion(organization, workspace.id, task.id, actor, {
    completed_at: '2026-10-31T15:00:00.000Z',
    category_id: category.id,
    points: 8,
  });

  const october = await readList(target, { month: '2026-10' });
  expect(october.records.map(({ id }) => id)).toEqual([unestimated.id, placed.id]);
  expect(october.records[1]).toMatchObject({
    task_title: task.title,
    points: 5,
    assignee_name: former.name,
    assignee_left: true,
    completed_by_left: false,
    category_id: oldCategory.id,
    sprint: { name: null, start_on: sprint.start_on, end_on: sprint.end_on },
  });
  expect(october.totals).toEqual({ count: 2, points: 5 });
  expect(october.by_category).toEqual([
    { category_id: null, count: 1, points: 0 },
    { category_id: oldCategory.id, count: 1, points: 5 },
  ]);
  expect(october.categories).toContainEqual({ id: oldCategory.id, name: oldCategory.name, deleted_at: AT });
  expect((await readList(target, { month: '2026-09' })).records.map(({ id }) => id)).toEqual([earlier.id]);
  expect((await readList(target, { month: '2026-10', category_id: null })).records.map(({ id }) => id)).toEqual([
    unestimated.id,
  ]);
  expect((await readList(target, { month: '2026-10', category_id: oldCategory.id })).totals).toEqual({
    count: 1,
    points: 5,
  });

  const billed = await readList(target, { month: '2026-11', month_kind: 'billing' });
  expect(billed.records.map(({ id }) => id)).toEqual([placed.id]);
  expect(billed.totals).toEqual({ count: 1, points: 5 });
  expect(billed.by_category).toEqual([{ category_id: oldCategory.id, count: 1, points: 5 }]);
  const empty = await readList(target, { month: '2026-10', month_kind: 'billing' });
  expect(empty).toMatchObject({ records: [], by_category: [], totals: { count: 0, points: 0 } });
  expect((await readList(target)).month).toBe(monthIn('Asia/Tokyo'));
  for (const month of ['2026-1', '2026-00', '2026-13']) expect((await read(target, { month })).status).toBe(400);
});

test('別のワークスペースと別の組織の記録と区分を返さず、区分の ID を指しても 404', async () => {
  const target = await createTarget();
  const foreign = await createTarget();
  for (const [source, workspace] of [
    [target, target.otherWorkspace],
    [foreign, foreign.workspace],
  ] as const) {
    const actor = source.admin.userId!;
    const category = await createCategory(source.organization, workspace.id);
    const task = await createTask(source.organization, workspace.id, actor);
    await createCompletion(source.organization, workspace.id, task.id, actor, {
      completed_at: '2026-10-15T00:00:00.000Z',
      category_id: category.id,
      points: 8,
    });
    expect((await read(target, { month: '2026-10', category_id: category.id })).status).toBe(404);
  }
  expect(await readList(target, { month: '2026-10' })).toEqual({
    month: '2026-10',
    categories: [],
    records: [],
    by_category: [],
    totals: { count: 0, points: 0 },
  });
  expect((await read(target, { workspace_id: foreign.workspace.id })).status).toBe(404);
});

test('同時刻の記録を安定した順に100件ずつ読み、全ページの合計を返す', async () => {
  const target = await createTarget();
  const { organization, workspace } = target;
  const actor = target.member.userId!;
  const task = await createTask(organization, workspace.id, actor);
  const ids = [];
  for (let index = 0; index <= COMPLETION_PAGE_SIZE; index += 1) {
    const completion = await createCompletion(organization, workspace.id, task.id, actor, {
      completed_at: '2026-10-15T00:00:00.000Z',
      points: 2,
    });
    ids.push(completion.id);
  }
  ids.sort().reverse();
  const first = await readList(target, { month: '2026-10' });
  const second = await readList(target, { month: '2026-10', page: 2 });
  expect(first.records.map(({ id }) => id)).toEqual(ids.slice(0, COMPLETION_PAGE_SIZE));
  expect(second.records.map(({ id }) => id)).toEqual(ids.slice(COMPLETION_PAGE_SIZE));
  expect(first.totals).toEqual({ count: ids.length, points: ids.length * 2 });
  expect(second.totals).toEqual(first.totals);
  expect(second.by_category).toEqual(first.by_category);
});
