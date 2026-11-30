import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { epicUpdate } from '../src/shared/operations/epic/epic-update.ts';
import { storyUpdate } from '../src/shared/operations/story/story-update.ts';
import { ganttView, taskUpdate, type GanttView } from '../src/shared/operations/task/index.ts';
import {
  createBoardColumn,
  createConnection,
  createEpic,
  createSprint,
  createStory,
  createTask,
  createTaskSource,
} from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv, type Target } from './operations/world.ts';

const app = createApp();
const at = '2026-11-10T00:00:00.000Z';
const devEnv: Env = Object.assign({}, testEnv, {
  PUBLIC_ORIGIN: 'http://localhost:8787',
  DEV_NOW: '2026-11-10T11:00:00Z',
});

function read(target: Target, from: string, to: string) {
  return post(app, ganttView, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, from, to },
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

  const response = await read(target, '2026-11-09', '2026-11-09');
  expect(response.status).toBe(200);
  const view = (await response.json()) as GanttView;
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
  expect(await response.json()).toMatchObject({
    epics: [{ id: epic.id, stories: [{ id: story.id, tasks: [{ id: sourceTask.id, period, own_due_on: null }] }] }],
    tasks: [{ id: ownTask.id, period }],
    undated_count: 0,
  });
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

  const response = await read(target, due_on, due_on);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    epics: [],
    stories: [],
    tasks: [{ id: own.id, assignee: null, period: { start: { on: due_on, source: 'own' }, end: null } }],
    sprints: [],
    undated_count: 0,
  });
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

test('バーの更新は全階層で未完了と日付を照合し、既存の日付に戻せる', async () => {
  const target = await createTarget();
  const { workspace, organization, member, slug } = target;
  const userId = member.userId!;
  const original = { start_on: '2026-11-10', due_on: '2026-11-14' };
  const moved = { start_on: '2026-11-11', due_on: '2026-11-15' };
  const epic = await createEpic(organization, workspace.id, userId, original);
  const story = await createStory(organization, workspace.id, userId, original);
  const task = await createTask(organization, workspace.id, userId, original);
  const options = { slug, token: member.token };
  for (const [operation, entity, table] of [
    [epicUpdate, { epic_id: epic.id }, 'epics'],
    [storyUpdate, { story_id: story.id }, 'stories'],
    [taskUpdate, { task_id: task.id }, 'tasks'],
  ] as const) {
    const update = (dates: typeof original, expected: typeof original) =>
      post(app, operation, {
        ...options,
        body: { workspace_id: workspace.id, ...entity, ...dates, expected: { ...expected, completed_at: null } },
      });
    expect((await update(moved, original)).status, operation.name).toBe(200);
    const same = await update(moved, original);
    expect(same.status, operation.name).toBe(409);
    expect(await same.json()).toMatchObject({
      error: { code: 'conflict', details: { reason: 'stale', current: moved } },
    });
    expect((await update(original, moved)).status, operation.name).toBe(200);

    const db = orgDb(testEnv, organization.verified);
    await db.batch([
      db.statement((q) => q.updateTable(table).set({ completed_at: at }).where('workspace_id', '=', workspace.id)),
    ]);
    const completed = await update(moved, original);
    expect(completed.status, operation.name).toBe(409);
    expect(await completed.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'completed' } } });
  }
});
