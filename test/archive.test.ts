// アーカイブの一覧（archive-list）、アーカイブする操作（task-archive）、受信箱へ戻す操作（archive-to-inbox）の振る舞い。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import {
  ARCHIVE_LIST_LIMIT,
  archiveList,
  archiveToInbox,
  inboxList,
  taskArchive,
} from '../src/shared/operations/task/index.ts';
import { uuidv7 } from '../src/server/uuid.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  createBoardColumn,
  createCompletion,
  createConnection,
  createSprint,
  createSprintEntry,
  createStory,
  createTask,
  createTaskSource,
  createWorkspace,
} from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

function list(target: Target) {
  return post(app, archiveList, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id },
  });
}

function archive(target: Target, taskIds: string[], person: Person = target.member, requestEnv: Env = testEnv) {
  return post(app, taskArchive, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, task_ids: taskIds },
    env: requestEnv,
  });
}

function restore(target: Target, taskIds: string[], person: Person = target.member, requestEnv: Env = testEnv) {
  return post(app, archiveToInbox, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, task_ids: taskIds },
    env: requestEnv,
  });
}

// 読んでから書くまでに別の要求が割り込んだ状況を作る。タスクの読み取りが答えた直後に、一度だけ change を流す
function racing(change: () => Promise<void>): Env {
  let done = false;
  return envWithD1Hooks(testEnv, {
    afterQuery: async (sql) => {
      if (done || !sql.startsWith('select "tasks"."id", "tasks"."tray"')) return;
      done = true;
      await change();
    },
  });
}

async function updateRows(target: Target, table: 'tasks' | 'stories' | 'sprints', id: string, values: object) {
  const db = orgDb(env, target.organization.verified);
  await db.run(
    db.statement((q) =>
      q
        .updateTable(table)
        .set(values as never)
        .where('id', '=', id),
    ),
  );
}

// 同じ形のタスク（と取り込み元）を n 件、まとめて書く。1 件ずつ作らないので速い
async function importedMany(target: Target, prototype: Awaited<ReturnType<typeof imported>>, n: number) {
  const db = orgDb(env, target.organization.verified);
  const source = await db.first(
    db.statement((q) => q.selectFrom('task_sources').selectAll().where('task_id', '=', prototype.id)),
  );
  const ids: string[] = [];
  const statements = [];
  for (let i = 0; i < n; i++) {
    const id = uuidv7();
    ids.push(id);
    statements.push(
      db.statement((q) =>
        q
          .insertInto('tasks')
          .values({ ...prototype, id, title: `課題 ${i}`, position: `a${String(i).padStart(4, '0')}` }),
      ),
      db.statement((q) =>
        q
          .insertInto('task_sources')
          .values({ ...source!, task_id: id, source_id: `node-${id}`, source_key: `aoba/shop#${i + 100}` }),
      ),
    );
  }
  for (let i = 0; i < statements.length; i += 100) await db.batch(statements.slice(i, i + 100) as never);
  return ids;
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

  test('履歴の親の題とスプリント名は、読んだ値でなく書く時点の値になる', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const story = await createStory(target.organization, target.workspace.id, target.admin.userId!, {
      title: '読んだ題',
    });
    const sprint = await createSprint(target.organization, target.workspace.id, { name: '読んだ名前' });
    const column = await createBoardColumn(target.organization, target.workspace.id);
    const task = await imported(target, connection.id, {
      story_id: story.id,
      sprint_id: sprint.id,
      column_id: column.id,
      column_position: 'a0',
    });
    await createSprintEntry(target.organization, target.workspace.id, sprint.id, task.id, target.admin.userId!);
    const raced = racing(async () => {
      await updateRows(target, 'stories', story.id, { title: '書く時点の題' });
      await updateRows(target, 'sprints', sprint.id, { name: '書く時点の名前' });
    });
    expect((await archive(target, [task.id], target.member, raced)).status).toBe(200);
    const [log] = await logsOf(target, task.id);
    expect(JSON.parse(log!.changes_json)).toEqual({
      story: [{ id: story.id, title: '書く時点の題' }, null],
      sprint: [{ id: sprint.id, name: '書く時点の名前' }, null],
      tray: ['backlog', 'archive'],
    });
  });

  test('履歴は選んだタスクにだけ書き、同じワークスペースの選ばなかったタスクには書かない', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const chosen = await imported(target, connection.id, {}, 'aoba/shop#1');
    const other = await imported(target, connection.id, {}, 'aoba/shop#2');
    expect((await archive(target, [chosen.id])).status).toBe(200);
    expect(await logsOf(target, chosen.id)).toHaveLength(1);
    expect(await logsOf(target, other.id)).toEqual([]);
  });

  test('親だけのタスクの履歴は、親の鍵だけを持つ', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const story = await createStory(target.organization, target.workspace.id, target.admin.userId!);
    const task = await imported(target, connection.id, { story_id: story.id });
    expect((await archive(target, [task.id])).status).toBe(200);
    expect(JSON.parse((await logsOf(target, task.id))[0]!.changes_json)).toEqual({
      story: [{ id: story.id, title: story.title }, null],
      tray: ['backlog', 'archive'],
    });
  });

  test('スプリントだけ、名前が空のスプリントのタスクの履歴は、スプリントの鍵だけを持ち、期間を名前にする', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const sprint = await createSprint(target.organization, target.workspace.id, { name: null });
    const column = await createBoardColumn(target.organization, target.workspace.id);
    const task = await imported(target, connection.id, {
      sprint_id: sprint.id,
      column_id: column.id,
      column_position: 'a0',
    });
    await createSprintEntry(target.organization, target.workspace.id, sprint.id, task.id, target.admin.userId!);
    expect((await archive(target, [task.id])).status).toBe(200);
    expect(JSON.parse((await logsOf(target, task.id))[0]!.changes_json)).toEqual({
      sprint: [{ id: sprint.id, name: `${sprint.start_on}〜${sprint.end_on}` }, null],
      tray: ['backlog', 'archive'],
    });
  });

  test('読んでから書くまでに別の要求がタスクを動かしたら、何も書かず 409（理由なし）。updated_at の照合が止める', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id);
    // 置き場所は同じまま、updated_at だけを進める（別の要求が題などを直した状況）
    const raced = racing(() => updateRows(target, 'tasks', task.id, { updated_at: '2026-11-01T00:00:00.000Z' }));
    const res = await archive(target, [task.id], target.member, raced);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBeUndefined();
    expect((await rowOf(target, task.id))!.tray).toBe('backlog');
    expect(await logsOf(target, task.id)).toEqual([]);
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
  test('total は 200 件の上限を超えても全件の数で、一覧は上限までに切る', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const prototype = await imported(target, connection.id, { tray: 'archive', position: 'a0000' });
    await importedMany(target, prototype, ARCHIVE_LIST_LIMIT + 1);
    const body = (await (await list(target)).json()) as { tasks: { id: string }[]; total: number };
    expect(body.total).toBe(ARCHIVE_LIST_LIMIT + 2);
    expect(body.tasks).toHaveLength(ARCHIVE_LIST_LIMIT);
  });

  test('戻して再びアーカイブしたら、アーカイブした人と日時は最新の履歴から読む', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id);
    await archive(target, [task.id], target.member);
    await restore(target, [task.id], target.member);
    await archive(target, [task.id], target.admin);
    const body = (await (await list(target)).json()) as { tasks: { archived_by: { id: string } | null }[] };
    expect(body.tasks[0]?.archived_by).toMatchObject({ id: target.admin.userId });
  });

  test('まとめてアーカイブしたタスクは、元の並び（position、id の順）のまま末尾に並び、一覧は新しい順（降順）', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const a = await imported(target, connection.id, { position: 'a2' }, 'aoba/shop#1');
    const b = await imported(target, connection.id, { position: 'a1' }, 'aoba/shop#2');
    const c = await imported(target, connection.id, { position: 'a1' }, 'aoba/shop#3');
    await archive(target, [a.id, b.id, c.id]);
    // 元の並び: b、c（同じ position は id の順）、a。アーカイブの位置も同じ順に増える
    const [first, second] = [b.id, c.id].sort();
    const positions = await Promise.all([first!, second!, a.id].map(async (id) => (await rowOf(target, id))!.position));
    expect([...positions].sort()).toEqual(positions);
    expect(new Set(positions).size).toBe(3);
    const body = (await (await list(target)).json()) as { tasks: { id: string }[] };
    expect(body.tasks.map((task) => task.id)).toEqual([a.id, second, first]);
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
    const prototype = await imported(
      target,
      connection.id,
      { tray: 'inbox', created_at: '2026-11-01T00:00:00.000Z' },
      'aoba/shop#9',
    );
    await importedMany(target, prototype, 199);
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

  test('完了したままアーカイブにあるタスクを戻すと、completed_at と completed_by の変更を履歴に残し、完了の記録は残す', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const completedAt = '2026-10-01T00:00:00.000Z';
    const task = await imported(target, connection.id, {
      tray: 'archive',
      completed_at: completedAt,
      completed_by: target.member.userId,
    });
    const completion = await createCompletion(
      target.organization,
      target.workspace.id,
      task.id,
      target.member.userId!,
      {
        completed_at: completedAt,
      },
    );
    const udb = orgDb(env, target.organization.verified);
    const memberName = (await udb.first(
      udb.statement((q) => q.selectFrom('users').select('name').where('id', '=', target.member.userId!)),
    ))!.name;
    expect(memberName).not.toBe('');
    expect((await restore(target, [task.id])).status).toBe(200);
    expect(await rowOf(target, task.id)).toMatchObject({ tray: 'inbox', completed_at: null, completed_by: null });
    const logs = await logsOf(target, task.id);
    expect(JSON.parse(logs.at(-1)!.changes_json)).toEqual({
      tray: ['archive', 'inbox'],
      completed_at: [completedAt, null],
      completed_by: [{ id: target.member.userId, name: memberName }, null],
    });
    const db = orgDb(env, target.organization.verified);
    const kept = await db.first(
      db.statement((q) => q.selectFrom('completions').select('id').where('id', '=', completion.id)),
    );
    expect(kept).toBeDefined();
  });

  test('手で作ったタスクはアーカイブに入れない（CHECK）ので、戻す対象にならない', async () => {
    const target = await createTarget();
    await expect(
      createTask(target.organization, target.workspace.id, target.admin.userId!, { tray: 'archive' }),
    ).rejects.toThrow(/CHECK constraint failed/);
  });

  test('読んでから書くまでに別の要求がタスクを動かしたら、何も戻さず 409（理由なし）。updated_at の照合が止める', async () => {
    const target = await createTarget();
    const connection = await connect(target);
    const task = await imported(target, connection.id, { tray: 'archive' });
    const raced = racing(() => updateRows(target, 'tasks', task.id, { updated_at: '2026-11-01T00:00:00.000Z' }));
    const res = await restore(target, [task.id], target.member, raced);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBeUndefined();
    expect((await rowOf(target, task.id))!.tray).toBe('archive');
    expect(await logsOf(target, task.id)).toEqual([]);
  });
});
