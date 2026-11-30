import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { ganttView, type GanttView } from '../src/shared/operations/task/index.ts';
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
    epics: [{ id: epic.id, stories: [{ id: story.id, tasks: [{ id: sourceTask.id, period }] }] }],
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
