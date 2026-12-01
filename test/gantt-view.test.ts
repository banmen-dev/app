import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { GANTT_UNDATED_LIMIT, ganttView, type GanttView } from '../src/shared/operations/task/gantt-view.ts';
import { taskDependencyAdd } from '../src/shared/operations/task/task-dependency.ts';
import {
  createBoardColumn,
  createCategory,
  createConnection,
  createEpic,
  createSprint,
  createStory,
  createTask,
  createTaskSource,
  uuidv7,
} from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv, type Target } from './operations/world.ts';

const app = createApp();
const at = '2026-11-10T00:00:00.000Z';
const devEnv: Env = Object.assign({}, testEnv, {
  PUBLIC_ORIGIN: 'http://localhost:8787',
  DEV_NOW: '2026-11-10T11:00:00Z',
});

function read(target: Target, from: string, to: string, include_undated?: boolean) {
  return post(app, ganttView, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, from, to, include_undated },
    env: devEnv,
  });
}

test('組織の休日を表示期間の両端を含めて返し、別組織の休日を含めない', async () => {
  const target = await createTarget();
  const other = await createTarget();
  for (const { organization, member } of [target, other]) {
    const db = orgDb(testEnv, organization.verified);
    const holidays =
      organization === target.organization
        ? [
            { holiday_on: '2026-11-08', name: '期間前' },
            { holiday_on: '2026-11-09', name: '振替休業日' },
            { holiday_on: '2026-11-11', name: null },
            { holiday_on: '2026-11-12', name: '期間後' },
          ]
        : [{ holiday_on: '2026-11-10', name: '別組織の休業日' }];
    await db.batch([
      db.statement((q) =>
        q.insertInto('organization_holidays').values(
          holidays.map((holiday) => ({
            ...holiday,
            organization_id: organization.id,
            created_by: member.userId!,
            created_at: at,
          })),
        ),
      ),
    ]);
  }
  const result = await read(target, '2026-11-09', '2026-11-11');
  expect(result.status).toBe(200);
  expect(ganttView.output.parse(await result.json()).holidays).toEqual([
    { holiday_on: '2026-11-09', name: '振替休業日' },
    { holiday_on: '2026-11-11', name: null },
  ]);
});

test('前後関係は応答の木に両端があるものを返す', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const story = await createStory(organization, workspace.id, member.userId!);
  const create = (position: string, due_on: string | null, story_id: string | null = null) =>
    createTask(organization, workspace.id, member.userId!, { position, due_on, story_id });
  const first = await create('a0', '2026-11-10', story.id);
  const waiting = await create('a1', '2026-11-11');
  const later = await create('a2', '2026-11-30');
  const undated = await create('a3', null);
  const earlier = await create('a4', '2026-11-08');

  for (const [prerequisite_task_id, task_id] of [
    [first.id, waiting.id],
    [first.id, later.id],
    [first.id, undated.id],
    [earlier.id, first.id],
  ] as const) {
    const result = await post(app, taskDependencyAdd, {
      slug: target.slug,
      token: member.token,
      body: { workspace_id: workspace.id, prerequisite_task_id, task_id },
      env: devEnv,
    });
    expect(result.status).toBe(200);
  }

  const dated = await read(target, '2026-11-09', '2026-11-13');
  expect(dated.status).toBe(200);
  expect(ganttView.output.parse(await dated.json()).dependencies).toEqual([
    { prerequisite_task_id: first.id, task_id: waiting.id },
  ]);

  const withUndated = await read(target, '2026-11-09', '2026-11-13', true);
  expect(withUndated.status).toBe(200);
  expect(ganttView.output.parse(await withUndated.json()).dependencies).toEqual(
    expect.arrayContaining([
      { prerequisite_task_id: first.id, task_id: waiting.id },
      { prerequisite_task_id: first.id, task_id: undated.id },
    ]),
  );
  expect(ganttView.output.parse(await (await read(target, '2026-11-30', '2026-11-30')).json()).dependencies).toEqual(
    [],
  );
});

test('別のワークスペースと別の組織の前後関係を返さない', async () => {
  const target = await createTarget();
  const other = await createTarget();
  let expected;
  for (const [owner, workspaceId] of [
    [target, target.otherWorkspace.id],
    [other, other.workspace.id],
    [target, target.workspace.id],
  ] as const) {
    const create = (position: string) =>
      createTask(owner.organization, workspaceId, owner.admin.userId!, { position, due_on: '2026-11-10' });
    const first = await create('a0');
    const waiting = await create('a1');
    const result = await post(app, taskDependencyAdd, {
      slug: owner.slug,
      token: owner.admin.token,
      body: { workspace_id: workspaceId, prerequisite_task_id: first.id, task_id: waiting.id },
      env: devEnv,
    });
    expect(result.status).toBe(200);
    if (workspaceId === target.workspace.id) expected = { prerequisite_task_id: first.id, task_id: waiting.id };
  }
  const result = await read(target, '2026-11-10', '2026-11-10');
  expect(result.status).toBe(200);
  expect(ganttView.output.parse(await result.json()).dependencies).toEqual([expected]);
});

test('閉じたワークスペースから、完了分も含めて日付と木を返す', async () => {
  const target = await createTarget({ closed: true });
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const db = orgDb(testEnv, organization.verified);
  await db.batch([
    db.statement((q) =>
      q
        .updateTable('workspaces')
        .set({ timezone: 'Pacific/Kiritimati', week_start: 0 })
        .where('id', '=', workspace.id)
        .where('organization_id', '=', organization.id),
    ),
  ]);
  const epic = await createEpic(organization, workspace.id, userId);
  const story = await createStory(organization, workspace.id, userId, {
    epic_id: epic.id,
    completed_at: at,
    completed_by: userId,
  });
  const sprint = await createSprint(organization, workspace.id, { status: 'closed', closed_at: at, closed_by: userId });
  const done = await createBoardColumn(organization, workspace.id, { is_done: 1, name: null });
  const task = await createTask(organization, workspace.id, userId, {
    story_id: story.id,
    sprint_id: sprint.id,
    column_id: done.id,
    column_position: 'a0',
    completed_at: at,
    completed_by: userId,
    assignee_user_id: userId,
    position: 'a1',
  });
  const other = await createTask(organization, workspace.id, userId, {
    story_id: story.id,
    due_on: '2026-11-09',
    completed_at: at,
    completed_by: userId,
  });
  await createTask(organization, workspace.id, userId, {
    story_id: story.id,
    start_on: '2026-10-28',
    completed_at: at,
    completed_by: userId,
    position: 'a2',
  });
  await createSprint(organization, workspace.id, {
    start_on: '2026-11-16',
    end_on: '2026-11-29',
  });

  const response = await read(target, '2026-11-09', '2026-11-09', true);
  expect(response.status).toBe(200);
  const view = (await response.json()) as GanttView;
  expect(view.parent_choices).toBeUndefined();
  expect(view.epics[0]?.previous_id).toBeUndefined();
  expect(view.epics[0]?.can_delete).toBeUndefined();
  const parentPeriod = {
    start: { on: '2026-10-28', source: 'descendants' },
    end: { on: '2026-11-15', source: 'descendants' },
  };
  expect(view).toMatchObject({
    today: '2026-11-11',
    week_start: 0,
    undated_count: 0,
    epics: [
      {
        id: epic.id,
        period: parentPeriod,
        stories: [
          {
            id: story.id,
            completed_at: at,
            period: parentPeriod,
            tasks: [
              { id: other.id, period: { start: null, end: { on: '2026-11-09', source: 'own' } } },
              {
                id: task.id,
                sprint_id: sprint.id,
                completed_at: at,
                assignee: { id: userId },
                period: {
                  start: { on: sprint.start_on, source: 'sprint' },
                  end: { on: sprint.end_on, source: 'sprint' },
                },
              },
            ],
          },
        ],
      },
    ],
    stories: [],
    tasks: [],
    sprints: [{ id: sprint.id, status: 'closed' }],
  });
});

test('空の行だけを数え、削除済みの行・受信箱・アーカイブは数えない', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const deletedSprint = await createSprint(organization, workspace.id, { deleted_at: at });
  const column = await createBoardColumn(organization, workspace.id);
  await createTask(organization, workspace.id, userId, {
    sprint_id: deletedSprint.id,
    column_id: column.id,
    column_position: 'a0',
  });
  await createStory(organization, workspace.id, userId);
  await createEpic(organization, workspace.id, userId);
  await createTask(organization, workspace.id, userId, { tray: 'inbox', is_imported: 1 });
  await createTask(organization, workspace.id, userId, { tray: 'archive', is_imported: 1 });
  await createTask(organization, workspace.id, userId, { deleted_at: at });
  await createTask(organization, workspace.id, userId, { start_on: '2026-10-01' });

  const response = await read(target, '2026-11-01', '2026-11-30');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    epics: [],
    stories: [],
    tasks: [],
    sprints: [],
    undated_count: 3,
  });
});

test('日付なしを含めると、期間外の親の下でも日付なしの行と道筋を返す', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const outside = { due_on: '2026-10-10' };
  const epic = await createEpic(organization, workspace.id, userId, outside);
  const story = await createStory(organization, workspace.id, userId, { ...outside, epic_id: epic.id });
  const child = await createTask(organization, workspace.id, userId, { story_id: story.id });
  const rootTask = await createTask(organization, workspace.id, userId);
  const rootStory = await createStory(organization, workspace.id, userId);
  const rootEpic = await createEpic(organization, workspace.id, userId);
  const earlier = await createTask(organization, workspace.id, userId, { ...outside, position: 'Zz' });
  const laterParent = await createStory(organization, workspace.id, target.leader.userId!, outside);

  const response = await read(target, '2026-11-01', '2026-11-30', true);
  expect(response.status).toBe(200);
  const result: GanttView = await response.json();
  expect(result.epics.map(({ id }) => id)).toEqual(expect.arrayContaining([epic.id, rootEpic.id]));
  expect(result.epics).toHaveLength(2);
  expect(result.epics.find(({ id }) => id === epic.id)?.stories).toMatchObject([
    { id: story.id, tasks: [{ id: child.id, period: null }] },
  ]);
  expect(result.stories).toMatchObject([{ id: rootStory.id, period: null }]);
  expect(result.tasks).toMatchObject([{ id: rootTask.id, period: null, previous_id: earlier.id, can_delete: true }]);
  expect(result.parent_choices?.stories).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: laterParent.id, completed: false, epic_id: null })]),
  );
  expect(result.stories.some(({ id }) => id === laterParent.id)).toBe(false);
  expect(result.undated_count).toBe(4);
});

test('日付なしの上限に達した後も、同じ時刻の順、最近の起票と親、全件数を保つ', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const first = await createTask(organization, workspace.id, userId, { id: uuidv7(1), created_at: at });
  const db = orgDb(testEnv, organization.verified);
  const batchSize = 50;
  for (let i = 0; i < GANTT_UNDATED_LIMIT - 1; i += batchSize) {
    const batch = Array.from({ length: Math.min(batchSize, GANTT_UNDATED_LIMIT - 1 - i) }, () => {
      const id = uuidv7();
      return db.statement((q) => q.insertInto('tasks').values({ ...first, id }));
    });
    await db.batch(batch);
  }
  async function current(): Promise<GanttView> {
    const response = await read(target, '2026-11-01', '2026-11-30', true);
    expect(response.status).toBe(200);
    return response.json();
  }

  const atLimit = await current();
  expect(atLimit.undated_count).toBe(GANTT_UNDATED_LIMIT);
  expect(atLimit.tasks).toHaveLength(GANTT_UNDATED_LIMIT);
  expect(atLimit.tasks.some(({ id }) => id === first.id)).toBe(true);

  await createTask(organization, workspace.id, userId, { created_at: at });
  const aboveLimit = await current();
  expect(aboveLimit.undated_count).toBe(GANTT_UNDATED_LIMIT + 1);
  expect(aboveLimit.tasks).toHaveLength(GANTT_UNDATED_LIMIT);
  expect(aboveLimit.tasks.some(({ id }) => id === first.id)).toBe(false);

  const older = { created_at: '2026-11-01T00:00:00.000Z' };
  const epic = await createEpic(organization, workspace.id, userId, older);
  const parent = await createStory(organization, workspace.id, userId, { ...older, epic_id: epic.id });
  const newest = await createTask(organization, workspace.id, userId, {
    story_id: parent.id,
    created_at: '2026-11-11T00:00:00.000Z',
  });
  await createEpic(organization, workspace.id, userId, older);
  const result = await current();
  expect(result.undated_count).toBe(GANTT_UNDATED_LIMIT + 5);
  expect(result.tasks).toHaveLength(GANTT_UNDATED_LIMIT - 1);
  expect(result.epics).toMatchObject([
    { id: epic.id, period: null, stories: [{ id: parent.id, period: null, tasks: [{ id: newest.id, period: null }] }] },
  ]);
});

test('日付が期間外の親も、当たった子の道筋として残す。期日は取り込み元より自分で振った値を優先する', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const epic = await createEpic(organization, workspace.id, userId, { due_on: '2026-11-01', start_on: '2026-11-01' });
  const story = await createStory(organization, workspace.id, userId, {
    epic_id: epic.id,
    due_on: '2026-11-02',
    start_on: '2026-11-02',
  });
  const sourceTask = await createTask(organization, workspace.id, userId, { story_id: story.id, is_imported: 1 });
  const ownTask = await createTask(organization, workspace.id, userId, {
    is_imported: 1,
    due_on: '2026-11-10',
  });
  const connection = await createConnection(organization, workspace.id, userId);
  await createTaskSource(organization, workspace.id, sourceTask.id, connection.id, { source_due_on: '2026-11-10' });
  await createTaskSource(organization, workspace.id, ownTask.id, connection.id, { source_due_on: '2026-12-01' });

  const response = await read(target, '2026-11-10', '2026-11-10');
  expect(response.status).toBe(200);
  const period = { start: null, end: { on: '2026-11-10', source: 'own' } };
  const data = ganttView.output.parse(await response.json());
  expect(data).toMatchObject({
    epics: [{ id: epic.id, stories: [{ id: story.id, tasks: [{ id: sourceTask.id, period, own_due_on: null }] }] }],
    tasks: [{ id: ownTask.id, period }],
    undated_count: 0,
  });
  expect(data.tasks[0]).not.toHaveProperty('own_due_on');
});

test('表示期間は暦の両端を含めて 1〜366 日に限る', async () => {
  const target = await createTarget();
  expect((await read(target, '2024-01-01', '2024-12-31')).status).toBe(200);
  for (const [from, to] of [
    ['2024-01-01', '2025-01-01'],
    ['2024-01-02', '2024-01-01'],
    ['2026-02-29', '2026-03-01'],
  ] as const) {
    const response = await read(target, from, to);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_input' } });
  }
});

test('別ワークスペースの行と、削除された親の配下を木や件数に混ぜない', async () => {
  const target = await createTarget();
  const foreign = await createTarget();
  const { organization, workspace, member } = target;
  const due_on = '2026-11-10';

  for (const [otherOrganization, otherWorkspaceId, otherUserId] of [
    [organization, target.otherWorkspace.id, target.bystander.userId!],
    [foreign.organization, foreign.workspace.id, foreign.member.userId!],
  ] as const) {
    await createEpic(otherOrganization, otherWorkspaceId, otherUserId, { due_on });
    await createStory(otherOrganization, otherWorkspaceId, otherUserId, { due_on });
    await createTask(otherOrganization, otherWorkspaceId, otherUserId, { due_on });
    await createTask(otherOrganization, otherWorkspaceId, otherUserId);
    await createSprint(otherOrganization, otherWorkspaceId);
  }

  const userId = member.userId!;
  const deletedEpic = await createEpic(organization, workspace.id, userId, { deleted_at: at });
  await createStory(organization, workspace.id, userId, { epic_id: deletedEpic.id, due_on });
  const deletedStory = await createStory(organization, workspace.id, userId, { deleted_at: at });
  await createTask(organization, workspace.id, userId, { story_id: deletedStory.id, due_on });
  await createTask(organization, workspace.id, userId, { story_id: deletedStory.id });

  const own = await createTask(organization, workspace.id, userId, {
    start_on: due_on,
    is_imported: 1,
    assignee_user_id: foreign.member.userId,
  });
  // 別組織の取り込み元の行が、呼び出し元のタスクを誤って指していても読まない。
  const connection = await createConnection(foreign.organization, foreign.workspace.id, foreign.member.userId!);
  await createTaskSource(foreign.organization, foreign.workspace.id, own.id, connection.id, { source_due_on: due_on });

  const response = await read(target, due_on, due_on, true);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    epics: [],
    stories: [],
    tasks: [{ id: own.id, assignee: null, period: { start: { on: due_on, source: 'own' }, end: null } }],
    sprints: [],
    undated_count: 0,
  });
});

test('ガントの左表から削除できる行を区別する', async () => {
  const target = await createTarget();
  const { organization, workspace, member, leader } = target;
  const own = await createTask(organization, workspace.id, member.userId!);
  const imported = await createTask(organization, workspace.id, member.userId!, { is_imported: 1 });
  const done = await createTask(organization, workspace.id, member.userId!, {
    completed_at: at,
    completed_by: member.userId!,
  });
  const other = await createTask(organization, workspace.id, leader.userId!);
  const story = await createStory(organization, workspace.id, leader.userId!);
  const epic = await createEpic(organization, workspace.id, member.userId!);

  const result: GanttView = await (await read(target, '2026-11-01', '2026-11-30', true)).json();
  expect(Object.fromEntries(result.tasks.map(({ id, can_delete }) => [id, can_delete]))).toEqual({
    [own.id]: true,
    [imported.id]: false,
    [done.id]: false,
    [other.id]: false,
  });
  expect(result.stories).toMatchObject([{ id: story.id, can_delete: false }]);
  expect(result.epics).toMatchObject([{ id: epic.id, can_delete: true }]);
});

test('完了した行も、開始と終了が決まらなければ日付なしに数える', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const completed = { completed_at: at, completed_by: userId };
  const epic = await createEpic(organization, workspace.id, userId, completed);
  const story = await createStory(organization, workspace.id, userId, { ...completed, epic_id: epic.id });
  await createTask(organization, workspace.id, userId, { ...completed, story_id: story.id });

  const response = await read(target, '2026-11-01', '2026-11-30');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ epics: [], stories: [], tasks: [], undated_count: 3 });
});

test('エピックの期間はストーリー自身の期間より外にあるタスクまで覆う', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const epic = await createEpic(organization, workspace.id, userId);
  const story = await createStory(organization, workspace.id, userId, {
    epic_id: epic.id,
    start_on: '2026-11-05',
    due_on: '2026-11-06',
  });
  await createTask(organization, workspace.id, userId, {
    story_id: story.id,
    start_on: '2026-11-03',
    due_on: '2026-11-08',
  });

  // ストーリー自身の期間より前の1日を指定しても、エピックは配下全体の期間を返す。
  const response = await read(target, '2026-11-03', '2026-11-03');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    epics: [
      {
        id: epic.id,
        period: {
          start: { on: '2026-11-03', source: 'descendants' },
          end: { on: '2026-11-08', source: 'descendants' },
        },
      },
    ],
  });
});

test('区分はエピックから配下に引き継ぎ、親のない行は自身の有効な区分を使う', async () => {
  const target = await createTarget();
  const { organization, workspace, member } = target;
  const userId = member.userId!;
  const category = await createCategory(organization, workspace.id, { name: '公開準備' });
  const removed = await createCategory(organization, workspace.id, { name: '削除済み', deleted_at: at });
  const epic = await createEpic(organization, workspace.id, userId, { category_id: category.id });
  const story = await createStory(organization, workspace.id, userId, { epic_id: epic.id });
  await createTask(organization, workspace.id, userId, { story_id: story.id, due_on: '2026-11-10' });
  const rootStory = await createStory(organization, workspace.id, userId, {
    category_id: category.id,
    due_on: '2026-11-10',
  });
  await createTask(organization, workspace.id, userId, { story_id: rootStory.id });
  const removedEpic = await createEpic(organization, workspace.id, userId, {
    category_id: removed.id,
    due_on: '2026-11-10',
  });
  const removedStory = await createStory(organization, workspace.id, userId, { epic_id: removedEpic.id });
  await createTask(organization, workspace.id, userId, { story_id: removedStory.id });
  const own = await createTask(organization, workspace.id, userId, { category_id: category.id });
  const missing = await createTask(organization, workspace.id, userId, { category_id: removed.id });

  const response = await read(target, '2026-11-10', '2026-11-10', true);
  expect(response.status).toBe(200);
  const view = ganttView.output.parse(await response.json());
  const ref = { id: category.id, name: category.name };
  expect(view.epics.find(({ id }) => id === epic.id)).toMatchObject({
    category: ref,
    stories: [{ category: ref, tasks: [{ category: ref }] }],
  });
  const withoutCategory = view.epics.find(({ id }) => id === removedEpic.id);
  expect(withoutCategory?.category).toBeUndefined();
  expect(withoutCategory?.stories[0]?.tasks[0]?.category).toBeUndefined();
  expect(view.stories).toMatchObject([{ category: ref, tasks: [{ category: ref }] }]);
  expect(view.tasks.find(({ id }) => id === own.id)?.category).toEqual(ref);
  expect(view.tasks.find(({ id }) => id === missing.id)?.category).toBeUndefined();
});
