// アーカイブの一覧（archive-list）、アーカイブする操作（task-archive）、受信箱へ戻す操作（archive-to-inbox）の振る舞い。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { archiveList, archiveToInbox, inboxList, taskArchive } from '../src/shared/operations/task/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  createBoardColumn,
  createConnection,
  createSprint,
  createSprintEntry,
  createStory,
  createTask,
  createTaskSource,
  createWorkspace,
} from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

function list(target: Target) {
  return post(app, archiveList, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id },
  });
}

function archive(target: Target, taskIds: string[]) {
  return post(app, taskArchive, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, task_ids: taskIds },
  });
}

function restore(target: Target, taskIds: string[]) {
  return post(app, archiveToInbox, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, task_ids: taskIds },
  });
}

async function imported(
  target: Target,
  connectionId: string,
  overrides: Parameters<typeof createTask>[3] = {},
  key = 'aoba/shop#1',
) {
  const task = await createTask(target.organization, target.workspace.id, target.admin.userId!, {
    is_imported: 1,
    tray: 'backlog',
    ...overrides,
  });
  await createTaskSource(target.organization, target.workspace.id, task.id, connectionId, {
    source_key: key,
    source_id: `node-${key}`,
  });
  return task;
}

async function rowOf(target: Target, taskId: string) {
  const db = orgDb(env, target.organization.verified);
  return db.first(db.statement((q) => q.selectFrom('tasks').selectAll().where('id', '=', taskId)));
}

async function logsOf(target: Target, taskId: string) {
  const db = orgDb(env, target.organization.verified);
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .selectAll()
        .where('entity_type', '=', 'task')
        .where('entity_id', '=', taskId)
        .orderBy('created_at')
        .orderBy('id'),
    ),
  );
}

async function reasonOf(res: Response): Promise<unknown> {
  const body = (await res.json()) as { error?: { details?: { reason?: unknown } } };
  return body.error?.details?.reason;
}

async function connect(target: Target) {
  return createConnection(target.organization, target.workspace.id, target.admin.userId!);
}

describe('task-archive', () => {
  test('受信箱とバックログの取り込んだタスクをまとめてアーカイブし、履歴を残す', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const fromInbox = await imported(target, connection.id, { tray: 'inbox', points: 3 }, 'aoba/shop#1');
    const fromBacklog = await imported(target, connection.id, { tray: 'backlog', due_on: '2026-12-01' }, 'aoba/shop#2');
    const res = await archive(target, [fromInbox.id, fromBacklog.id]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archived: 2 });
    expect(await rowOf(target, fromInbox.id)).toMatchObject({ tray: 'archive', points: 3, story_id: null });
    expect(await rowOf(target, fromBacklog.id)).toMatchObject({ tray: 'archive', due_on: '2026-12-01' });
    const [log] = await logsOf(target, fromInbox.id);
    expect(log).toMatchObject({ action: 'update', actor_user_id: target.member.userId });
    expect(JSON.parse(log!.changes_json)).toEqual({ tray: ['inbox', 'archive'] });
  });

  test('スプリント、列、親から外し、スプリントの行を removed で閉じる。ポイントと詳細は残す', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const story = await createStory(target.organization, target.workspace.id, target.admin.userId!);
    const sprint = await createSprint(target.organization, target.workspace.id, { name: '第3スプリント' });
    const column = await createBoardColumn(target.organization, target.workspace.id);
    const task = await imported(target, connection.id, {
      story_id: story.id,
      sprint_id: sprint.id,
      column_id: column.id,
      column_position: 'a0',
      points: 5,
      body_md: '詳細',
    });
    await createSprintEntry(target.organization, target.workspace.id, sprint.id, task.id, target.admin.userId!);
    expect((await archive(target, [task.id])).status).toBe(200);
    expect(await rowOf(target, task.id)).toMatchObject({
      tray: 'archive',
      story_id: null,
      sprint_id: null,
      column_id: null,
      column_position: null,
      points: 5,
      body_md: '詳細',
    });
    const db = orgDb(env, target.organization.verified);
    const entry = await db.first(
      db.statement((q) => q.selectFrom('sprint_entries').selectAll().where('task_id', '=', task.id)),
    );
    expect(entry).toMatchObject({ outcome: 'removed' });
    expect(entry?.ended_at).not.toBeNull();
    const [log] = await logsOf(target, task.id);
    expect(JSON.parse(log!.changes_json)).toEqual({
      story: [{ id: story.id, title: story.title }, null],
      sprint: [{ id: sprint.id, name: '第3スプリント' }, null],
      tray: ['backlog', 'archive'],
    });
  });

  test('手で作ったタスクが混じれば、何も書かず 409 の not_imported', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id);
    const manual = await createTask(target.organization, target.workspace.id, target.admin.userId!);
    const res = await archive(target, [task.id, manual.id]);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('not_imported');
    expect((await rowOf(target, task.id))!.tray).toBe('backlog');
    expect((await rowOf(target, manual.id))!.tray).toBe('backlog');
  });

  test('アーカイブ済みが混じれば、何も書かず 409 の already_archived', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id);
    const done = await imported(target, connection.id, { tray: 'archive' }, 'aoba/shop#2');
    const res = await archive(target, [task.id, done.id]);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('already_archived');
    expect((await rowOf(target, task.id))!.tray).toBe('backlog');
  });

  test('完了したタスクが混じれば、何も書かず 409 の completed', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const open = await imported(target, connection.id);
    const done = await imported(target, connection.id, { completed_at: '2026-10-20T00:00:00.000Z' }, 'aoba/shop#2');
    const res = await archive(target, [open.id, done.id]);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('completed');
    expect((await rowOf(target, open.id))!.tray).toBe('backlog');
  });

  test('ほかのワークスペースのタスクは 404 で、動かさない', async () => {
    const target = await createTarget();
    const other = await createWorkspace(target.organization, target.admin.userId!);
    const connection = await createConnection(target.organization, other.id, target.admin.userId!);
    const foreign = await createTask(target.organization, other.id, target.admin.userId!, {
      is_imported: 1,
      tray: 'backlog',
    });
    await createTaskSource(target.organization, other.id, foreign.id, connection.id);
    expect((await archive(target, [foreign.id])).status).toBe(404);
    expect((await rowOf(target, foreign.id))!.tray).toBe('backlog');
  });

  test('別のワークスペースと削除済みのタスクは 404、重複は 400', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const gone = await imported(target, connection.id, { deleted_at: '2026-10-20T00:00:00.000Z' });
    expect((await archive(target, [gone.id])).status).toBe(404);
    const task = await imported(target, connection.id, {}, 'aoba/shop#2');
    expect((await archive(target, [task.id, task.id])).status).toBe(400);
  });

  test('閉じたワークスペースは 409 の workspace_closed で、何も移さない', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id);
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ closed_at: '2026-10-21T00:00:00.000Z' })
          .where('id', '=', target.workspace.id),
      ),
    );
    const res = await archive(target, [task.id]);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('workspace_closed');
    expect((await rowOf(target, task.id))!.tray).toBe('backlog');
  });
});

describe('archive-list', () => {
  test('アーカイブしたタスクを新しい順に、アーカイブした人と日時を添えて返す', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const first = await imported(target, connection.id, {}, 'aoba/shop#1');
    const second = await imported(target, connection.id, {}, 'aoba/shop#2');
    await imported(target, connection.id, {}, 'aoba/shop#3');
    await archive(target, [first.id]);
    await archive(target, [second.id]);
    const body = (await (await list(target)).json()) as {
      tasks: { id: string; source_key: string; archived_by: { id: string } | null; archived_at: string | null }[];
      total: number;
    };
    expect(body.total).toBe(2);
    expect(body.tasks.map((task) => task.id)).toEqual([second.id, first.id]);
    expect(body.tasks[0]).toMatchObject({ source_key: 'aoba/shop#2', archived_by: { id: target.member.userId } });
    expect(body.tasks[0]?.archived_at).not.toBeNull();
  });

  test('アーカイブした取り込んだタスクは、受信箱に出ない', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id, { tray: 'inbox' });
    await archive(target, [task.id]);
    const inbox = (await (
      await post(app, inboxList, {
        slug: target.slug,
        token: target.member.token,
        body: { workspace_id: target.workspace.id },
      })
    ).json()) as { tasks: unknown[] };
    expect(inbox.tasks).toEqual([]);
  });
});

describe('archive-to-inbox', () => {
  test('アーカイブのタスクを受信箱へ戻し、ポイントと期日を残して履歴を書く', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id, { points: 8, due_on: '2026-12-01' });
    await archive(target, [task.id]);
    const res = await restore(target, [task.id]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ restored: 1 });
    expect(await rowOf(target, task.id)).toMatchObject({ tray: 'inbox', points: 8, due_on: '2026-12-01' });
    const logs = await logsOf(target, task.id);
    expect(JSON.parse(logs.at(-1)!.changes_json)).toEqual({ tray: ['archive', 'inbox'] });
    const body = (await (await list(target)).json()) as { total: number };
    expect(body.total).toBe(0);
  });

  test('閉じたワークスペースは 409 の workspace_closed で、何も戻さない', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id, { tray: 'archive' });
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ closed_at: '2026-10-21T00:00:00.000Z' })
          .where('id', '=', target.workspace.id),
      ),
    );
    const res = await restore(target, [task.id]);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('workspace_closed');
    expect((await rowOf(target, task.id))!.tray).toBe('archive');
  });

  test('受信箱が200件を超えていても、戻したタスクは受信箱の先頭に出る。完了と今日やるの印は外す', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    for (let i = 0; i < 200; i++) {
      await imported(
        target,
        connection.id,
        { tray: 'inbox', created_at: '2026-11-01T00:00:00.000Z' },
        `aoba/shop#${i + 10}`,
      );
    }
    const old = await imported(
      target,
      connection.id,
      {
        tray: 'archive',
        created_at: '2026-01-01T00:00:00.000Z',
        completed_at: '2026-10-01T00:00:00.000Z',
        today_on: '2026-10-01',
      },
      'aoba/shop#1',
    );
    expect((await restore(target, [old.id])).status).toBe(200);
    const inbox = (await (
      await post(app, inboxList, {
        slug: target.slug,
        token: target.member.token,
        body: { workspace_id: target.workspace.id },
      })
    ).json()) as { tasks: { id: string }[]; total: number };
    expect(inbox.total).toBe(201);
    expect(inbox.tasks[0]?.id).toBe(old.id);
    expect(await rowOf(target, old.id)).toMatchObject({ completed_at: null, today_on: null });
    // 戻した後は、続けてアーカイブできる
    expect((await archive(target, [old.id])).status).toBe(200);
  });

  test('アーカイブに無いタスクが混じれば、何も戻さず 409 の not_in_archive', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const archived = await imported(target, connection.id, { tray: 'archive' });
    const backlog = await imported(target, connection.id, {}, 'aoba/shop#2');
    const res = await restore(target, [archived.id, backlog.id]);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('not_in_archive');
    expect((await rowOf(target, archived.id))!.tray).toBe('archive');
  });
});
