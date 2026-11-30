import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { epicUpdate } from '../src/shared/operations/epic/epic-update.ts';
import { storyUpdate } from '../src/shared/operations/story/story-update.ts';
import { taskUpdate } from '../src/shared/operations/task/task-update.ts';
import { createEpic, createStory, createTask } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv } from './operations/world.ts';

const app = createApp();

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
      db.statement((q) =>
        q.updateTable(table).set({ completed_at: '2026-11-10T00:00:00.000Z' }).where('workspace_id', '=', workspace.id),
      ),
    ]);
    const completed = await update(moved, original);
    expect(completed.status, operation.name).toBe(409);
    expect(await completed.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'completed' } } });
  }
});
