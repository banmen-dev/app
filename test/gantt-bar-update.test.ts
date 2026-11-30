import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import type { GanttDates } from '../src/shared/gantt.ts';
import { orgDb } from '../src/server/db/index.ts';
import { epicUpdate } from '../src/shared/operations/epic/epic-update.ts';
import { storyUpdate } from '../src/shared/operations/story/story-update.ts';
import { taskUpdate } from '../src/shared/operations/task/task-update.ts';
import { afterFirstQuery } from './auth/helpers.ts';
import { createEpic, createStory, createTask } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv } from './operations/world.ts';

const app = createApp();

test('バーの更新は全階層で未完了と日付を照合し、既存の日付に戻せる', async () => {
  const target = await createTarget();
  const { workspace, organization, member, slug } = target;
  const userId = member.userId!;
  const original: GanttDates = { start_on: null, due_on: null };
  const moved: GanttDates = { start_on: '2026-11-11', due_on: '2026-11-15' };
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
    const restored = await update(original, moved);
    expect(restored.status, operation.name).toBe(200);
    expect(await restored.json()).toMatchObject({ [operation.name.split('-')[0]!]: original });

    const db = orgDb(testEnv, organization.verified);
    await db.batch([
      db.statement((q) =>
        q.updateTable(table).set({ completed_at: '2026-11-10T00:00:00.000Z' }).where('workspace_id', '=', workspace.id),
      ),
    ]);
    const completed = await update(moved, original);
    expect(completed.status, operation.name).toBe(409);
    expect(await completed.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'completed' } } });
  }
});

test('バーの更新でも閉じたワークスペースと他のワークスペースを区別する', async () => {
  const current = await createTarget();
  const closed = await createTarget({ closed: true });
  const foreign = await createTarget();
  const taskOf = (target: typeof current, workspaceId: string) =>
    createTask(target.organization, workspaceId, target.admin.userId!);
  const closedTask = await taskOf(closed, closed.workspace.id);
  const otherTask = await taskOf(current, current.otherWorkspace.id);
  const foreignTask = await taskOf(foreign, foreign.workspace.id);
  const update = (target: typeof current, taskId: string) =>
    post(app, taskUpdate, {
      slug: target.slug,
      token: target.admin.token,
      body: {
        workspace_id: target.workspace.id,
        task_id: taskId,
        start_on: '2026-11-10',
        expected: { start_on: null, completed_at: null },
      },
    });
  const response = await update(closed, closedTask.id);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: 'workspace_closed' } });
  expect((await update(current, otherTask.id)).status).toBe(404);
  expect((await update(current, foreignTask.id)).status).toBe(404);
});

test('読んだ後に期日が変わると、日付と一緒に送った題も保存しない', async () => {
  const { workspace, organization, member, slug } = await createTarget();
  const task = await createTask(organization, workspace.id, member.userId!, { title: '最初の題' });
  const date = '2026-11-14';
  const db = orgDb(testEnv, organization.verified);
  let changed = false;
  const racing = afterFirstQuery(
    testEnv,
    (sql) => sql.startsWith('select') && sql.includes('from "tasks"') && sql.includes('"tasks"."due_on"'),
    async () => {
      changed = true;
      await db.run(db.statement((q) => q.updateTable('tasks').set({ due_on: date }).where('id', '=', task.id)));
    },
  );
  const response = await post(app, taskUpdate, {
    slug,
    token: member.token,
    env: racing,
    body: {
      workspace_id: workspace.id,
      task_id: task.id,
      title: '新しい題',
      due_on: null,
      expected: { due_on: null, completed_at: null },
    },
  });
  expect(changed).toBe(true);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { details: { reason: 'stale', current: { due_on: date } } } });
  const latest = await db.first(db.statement((q) => q.selectFrom('tasks').select('title').where('id', '=', task.id)));
  expect(latest?.title).toBe('最初の題');
});
