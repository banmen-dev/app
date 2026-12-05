// スプリントに入れる単位をストーリーと親のないサブタスクにした振る舞い（#1932）。ストーリーのスプリントは stories.sprint_id に持ち、
// 配下のサブタスクの tasks.sprint_id はその写し。sprint_entries はストーリーか親のないサブタスクだけが持つ。
// どのテストの後でも、次の不変条件を確かめる（afterEach）。
// 1. 配下のサブタスク（削除していない、バックログの）のスプリントと、親のストーリー（削除していない）のスプリントが食い違う行が0件
// 2. 入る単位（削除していないストーリーと、バックログの親のないサブタスク）が始まっていないか進行中のスプリントに入っていれば、
//    そのスプリントの開いた行がちょうど1つあり、入っていなければ開いた行が無い。配下のサブタスクは開いた行を持たない
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test } from 'vitest';
import {
  sprintBoard,
  sprintClose,
  sprintDelete,
  sprintTaskAdd,
  sprintTaskRemove,
} from '../src/shared/operations/sprint/index.ts';
import { storyComplete, storyConvert, storyDelete, storyReopen } from '../src/shared/operations/story/index.ts';
import {
  taskComplete,
  taskCreate,
  taskDelete,
  taskMove,
  taskReopen,
  taskRestore,
} from '../src/shared/operations/task/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { createBoardColumn, createSprint, createSprintEntry, createStory, createTask } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

type Board = { first: string; second: string; done: string };

// 不変条件を確かめるワークスペース。テストごとに足し、afterEach で確かめて空にする
const checked: Target[] = [];

afterEach(async () => {
  const targets = checked.splice(0);
  for (const target of targets) await expectInvariants(target);
});

async function expectInvariants(target: Target) {
  const db = orgDb(env, target.organization.verified);
  const workspaceId = target.workspace.id;
  const [tasksResult, storiesResult, entriesResult, sprintsResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select(['tasks.id', 'tasks.story_id', 'tasks.sprint_id', 'tasks.column_id', 'tasks.tray'])
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.deleted_at', 'is', null),
    ),
    db.statement((q) =>
      q
        .selectFrom('stories')
        .select(['stories.id', 'stories.sprint_id', 'stories.deleted_at'])
        .where('stories.workspace_id', '=', workspaceId),
    ),
    db.statement((q) =>
      q
        .selectFrom('sprint_entries')
        .select(['sprint_entries.task_id', 'sprint_entries.story_id', 'sprint_entries.sprint_id'])
        .where('sprint_entries.workspace_id', '=', workspaceId)
        .where('sprint_entries.ended_at', 'is', null),
    ),
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select(['sprints.id', 'sprints.status', 'sprints.deleted_at'])
        .where('sprints.workspace_id', '=', workspaceId),
    ),
  ] as const);
  const stories = new Map(storiesResult.rows.map((row) => [row.id, row]));
  const openSprints = new Set(
    sprintsResult.rows
      .filter((row) => row.deleted_at === null && (row.status === 'planned' || row.status === 'active'))
      .map((row) => row.id),
  );
  const openEntries = (key: 'task_id' | 'story_id', id: string) =>
    entriesResult.rows.filter((row) => row[key] === id).map((row) => row.sprint_id);

  // 1. 配下のサブタスクのスプリントは親の写し
  const mismatched = tasksResult.rows.filter((task) => {
    if (task.story_id === null || task.tray !== 'backlog') return false;
    const parent = stories.get(task.story_id);
    return parent !== undefined && parent.deleted_at === null && parent.sprint_id !== task.sprint_id;
  });
  expect(mismatched).toEqual([]);
  // スプリントに入っているタスクは列を持つ（CHECK もあるが、写しの書き漏れを見つけやすくする）
  expect(tasksResult.rows.filter((task) => (task.sprint_id === null) !== (task.column_id === null))).toEqual([]);

  // 2. 入る単位と開いた行
  const units = [
    ...storiesResult.rows
      .filter((story) => story.deleted_at === null)
      .map((story) => ({ id: story.id, sprintId: story.sprint_id, entries: openEntries('story_id', story.id) })),
    ...tasksResult.rows
      .filter((task) => task.story_id === null && task.tray === 'backlog')
      .map((task) => ({ id: task.id, sprintId: task.sprint_id, entries: openEntries('task_id', task.id) })),
  ];
  const broken = units.filter((unit) =>
    unit.sprintId !== null && openSprints.has(unit.sprintId)
      ? unit.entries.length !== 1 || unit.entries[0] !== unit.sprintId
      : unit.entries.length !== 0,
  );
  expect(broken).toEqual([]);
  const childEntries = tasksResult.rows.filter(
    (task) => task.story_id !== null && openEntries('task_id', task.id).length > 0,
  );
  expect(childEntries).toEqual([]);
}

async function createBoard(target: Target): Promise<Board> {
  const done = await createBoardColumn(target.organization, target.workspace.id, {
    name: null,
    is_done: 1,
    position: 'Zz',
  });
  const second = await createBoardColumn(target.organization, target.workspace.id, { name: '遂行中', position: 'a1' });
  const first = await createBoardColumn(target.organization, target.workspace.id, { name: '出発前', position: 'a0' });
  return { first: first.id, second: second.id, done: done.id };
}

// 進行中のスプリントと、その後に始まる先のスプリント。最終日は遠い先にして、持ち越し先の「今日以降」を満たす
async function setup() {
  const target = await createTarget();
  checked.push(target);
  const board = await createBoard(target);
  const active = await createSprint(target.organization, target.workspace.id, {
    name: '第20回',
    start_on: '2099-01-05',
    end_on: '2099-01-18',
    status: 'active',
  });
  const next = await createSprint(target.organization, target.workspace.id, {
    name: '第21回',
    start_on: '2099-01-19',
    end_on: '2099-02-01',
  });
  return { target, board, active, next };
}

function call(
  target: Target,
  definition: Parameters<typeof post>[1],
  body: Record<string, unknown>,
  person: Person = target.member,
) {
  return post(app, definition, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, ...body },
  });
}

function story(target: Target, overrides: Parameters<typeof createStory>[3] = {}) {
  return createStory(target.organization, target.workspace.id, target.member.userId!, {
    title: '会員登録',
    ...overrides,
  });
}

function task(target: Target, overrides: Parameters<typeof createTask>[3] = {}) {
  return createTask(target.organization, target.workspace.id, target.member.userId!, overrides);
}

async function rowsOf(target: Target) {
  const db = orgDb(env, target.organization.verified);
  const [tasks, stories, entries, logs] = await db.batch([
    db.statement((q) =>
      q.selectFrom('tasks').selectAll().where('workspace_id', '=', target.workspace.id).orderBy('id'),
    ),
    db.statement((q) =>
      q.selectFrom('stories').selectAll().where('workspace_id', '=', target.workspace.id).orderBy('id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('sprint_entries')
        .selectAll()
        .where('workspace_id', '=', target.workspace.id)
        .orderBy('added_at')
        .orderBy('id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .selectAll()
        .where('workspace_id', '=', target.workspace.id)
        .orderBy('created_at')
        .orderBy('id'),
    ),
  ] as const);
  const taskOf = (id: string) => tasks.rows.find((row) => row.id === id)!;
  const storyOf = (id: string) => stories.rows.find((row) => row.id === id)!;
  return { tasks: tasks.rows, stories: stories.rows, entries: entries.rows, logs: logs.rows, taskOf, storyOf };
}

// 409 の details.reason
async function reasonOf(res: Response): Promise<unknown> {
  const body = (await res.json()) as { error?: { details?: { reason?: unknown } } };
  return body.error?.details?.reason;
}

describe('sprint-task-add と sprint-task-remove のストーリー', () => {
  test('ストーリーを入れると配下がすべてそのスプリントに入り、外すと配下も外れる', async () => {
    const { target, board, active } = await setup();
    const parent = await story(target);
    const open = await task(target, { story_id: parent.id, title: '画面を作る' });
    const done = await task(target, {
      story_id: parent.id,
      title: '項目を決める',
      completed_at: '2099-01-02T00:00:00.000Z',
      completed_by: target.member.userId,
    });

    const res = await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 1, skipped: { completed: 0, unavailable: 0, already: 0 } });
    let rows = await rowsOf(target);
    expect(rows.storyOf(parent.id).sprint_id).toBe(active.id);
    // 未完了の配下は先頭の列、完了した配下は完了の列に置く
    expect(rows.taskOf(open.id)).toMatchObject({ sprint_id: active.id, column_id: board.first });
    expect(rows.taskOf(done.id)).toMatchObject({ sprint_id: active.id, column_id: board.done });
    // 行はストーリーの1つだけ。履歴はストーリーと配下の両方に残す
    expect(rows.entries).toHaveLength(1);
    expect(rows.entries[0]).toMatchObject({ story_id: parent.id, task_id: null, sprint_id: active.id, ended_at: null });
    expect(rows.logs.filter((log) => log.entity_type === 'story' && log.entity_id === parent.id)).toHaveLength(1);
    expect(rows.logs.filter((log) => log.entity_type === 'task')).toHaveLength(2);

    // ボードに配下のカードとストーリーが出る
    const board1 = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { tasks: { id: string }[] }[];
      stories: { id: string }[];
    };
    expect(board1.columns.flatMap((column) => column.tasks.map((card) => card.id)).sort()).toEqual(
      [open.id, done.id].sort(),
    );
    expect(board1.stories.map((row) => row.id)).toEqual([parent.id]);

    const removed = await call(target, sprintTaskRemove, { sprint_id: active.id, story_id: parent.id });
    expect(removed.status).toBe(200);
    rows = await rowsOf(target);
    expect(rows.storyOf(parent.id).sprint_id).toBeNull();
    expect(rows.taskOf(open.id)).toMatchObject({ sprint_id: null, column_id: null, column_position: null });
    expect(rows.taskOf(done.id)).toMatchObject({ sprint_id: null, column_id: null });
    expect(rows.entries[0]).toMatchObject({ outcome: 'removed' });
    const board2 = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { tasks: unknown[] }[];
      stories: unknown[];
    };
    expect(board2.columns.flatMap((column) => column.tasks)).toEqual([]);
    expect(board2.stories).toEqual([]);
  });

  test('配下が0件のストーリーも入り、ボードの読み込みに出る', async () => {
    const { target, active } = await setup();
    const parent = await story(target, { title: '配下なし' });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    const board = (await (await call(target, sprintBoard, {})).json()) as { stories: { id: string; title: string }[] };
    expect(board.stories).toMatchObject([{ id: parent.id, title: '配下なし' }]);
  });

  test('ストーリーを別のスプリントから移すと、前の行を閉じて配下ごと移る', async () => {
    const { target, active, next } = await setup();
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: next.id, story_ids: [parent.id] })).status).toBe(200);
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    const rows = await rowsOf(target);
    expect(rows.taskOf(child.id).sprint_id).toBe(active.id);
    expect(rows.entries.map((entry) => [entry.sprint_id, entry.outcome])).toEqual([
      [next.id, 'removed'],
      [active.id, null],
    ]);
  });

  test('配下のサブタスクを1つだけ入れる、外す操作は理由つきで断る', async () => {
    const { target, board, active } = await setup();
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id });
    const loose = await task(target, { title: '親なし' });

    const addRes = await call(target, sprintTaskAdd, { sprint_id: active.id, task_ids: [loose.id, child.id] });
    expect(addRes.status).toBe(409);
    expect(await reasonOf(addRes)).toBe('in_story');
    // ほかのタスクも入れない
    expect((await rowsOf(target)).taskOf(loose.id).sprint_id).toBeNull();

    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    const removeRes = await call(target, sprintTaskRemove, { sprint_id: active.id, task_id: child.id });
    expect(removeRes.status).toBe(409);
    expect(await reasonOf(removeRes)).toBe('in_story');
    expect((await rowsOf(target)).taskOf(child.id)).toMatchObject({ sprint_id: active.id, column_id: board.first });
  });

  test('親のないサブタスクは今と同じく1つずつ入れて外せる', async () => {
    const { target, board, active } = await setup();
    const loose = await task(target);
    const res = await call(target, sprintTaskAdd, { sprint_id: active.id, task_ids: [loose.id] });
    expect(await res.json()).toMatchObject({ added: 1 });
    expect((await rowsOf(target)).taskOf(loose.id)).toMatchObject({ sprint_id: active.id, column_id: board.first });
    expect((await call(target, sprintTaskRemove, { sprint_id: active.id, task_id: loose.id })).status).toBe(200);
    expect((await rowsOf(target)).taskOf(loose.id).sprint_id).toBeNull();
  });

  test('完了したストーリーは入れず、どちらも送らない要求は 400', async () => {
    const { target, active } = await setup();
    const finished = await story(target, {
      completed_at: '2099-01-02T00:00:00.000Z',
      completed_by: target.member.userId,
    });
    const res = await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [finished.id] });
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('completed');
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id })).status).toBe(400);
    expect((await call(target, sprintTaskRemove, { sprint_id: active.id })).status).toBe(400);
  });
});

describe('sprint-close のストーリー', () => {
  test('未完了のストーリーは完了した配下を含めて丸ごと次のスプリントへ移り、完了した配下は列と位置をそのまま残す', async () => {
    const { target, board, active, next } = await setup();
    const carried = await story(target, { title: '持ち越す' });
    const open = await task(target, { story_id: carried.id });
    const done = await task(target, { story_id: carried.id });
    const finished = await story(target, { title: '終えた' });
    const finishedChild = await task(target, { story_id: finished.id });
    const loose = await task(target, { title: '親なし' });
    expect(
      (
        await call(target, sprintTaskAdd, {
          sprint_id: active.id,
          story_ids: [carried.id, finished.id],
          task_ids: [loose.id],
        })
      ).status,
    ).toBe(200);
    // 配下を完了にし、終えたストーリーは配下ごと完了にする
    expect((await call(target, taskComplete, { task_id: done.id })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: finishedChild.id })).status).toBe(200);
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('stories')
          .set({ completed_at: '2099-01-10T00:00:00.000Z', completed_by: target.member.userId })
          .where('id', '=', finished.id),
      ),
    );
    const before = (await rowsOf(target)).taskOf(done.id);

    const res = await call(target, sprintClose, { sprint_id: active.id, carry_sprint_id: next.id }, target.leader);
    expect(res.status).toBe(200);
    // 持ち越した単位は、ストーリー1つと親のないタスク1つ
    expect(await res.json()).toMatchObject({ carried_count: 2 });
    const rows = await rowsOf(target);
    expect(rows.storyOf(carried.id).sprint_id).toBe(next.id);
    expect(rows.taskOf(open.id)).toMatchObject({ sprint_id: next.id, column_id: board.first });
    expect(rows.taskOf(done.id)).toMatchObject({
      sprint_id: next.id,
      column_id: before.column_id,
      column_position: before.column_position,
    });
    expect(rows.taskOf(loose.id).sprint_id).toBe(next.id);
    // 完了したストーリーは配下ごと終えたスプリントに残る
    expect(rows.storyOf(finished.id).sprint_id).toBe(active.id);
    expect(rows.taskOf(finishedChild.id).sprint_id).toBe(active.id);
    const closedEntries = rows.entries.filter((entry) => entry.sprint_id === active.id);
    expect(closedEntries.find((entry) => entry.story_id === carried.id)?.outcome).toBe('carried_over');
    expect(closedEntries.find((entry) => entry.story_id === finished.id)?.outcome).toBe('completed');
    const opened = rows.entries.filter((entry) => entry.sprint_id === next.id && entry.ended_at === null);
    expect(opened.map((entry) => entry.story_id ?? entry.task_id).sort()).toEqual([carried.id, loose.id].sort());
  });

  test('バックログへ持ち越すと、ストーリーと配下のスプリントが空になる', async () => {
    const { target, active } = await setup();
    const carried = await story(target);
    const open = await task(target, { story_id: carried.id });
    const done = await task(target, { story_id: carried.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [carried.id] })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: done.id })).status).toBe(200);
    const res = await call(target, sprintClose, { sprint_id: active.id, carry_sprint_id: null }, target.leader);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ carried_count: 1 });
    const rows = await rowsOf(target);
    expect(rows.storyOf(carried.id).sprint_id).toBeNull();
    expect(rows.taskOf(open.id)).toMatchObject({ sprint_id: null, column_id: null });
    expect(rows.taskOf(done.id)).toMatchObject({ sprint_id: null, column_id: null });
  });

  test('持ち越した完了済みの配下は、親が未完了なら先のスプリントで完了を戻せる', async () => {
    const { target, board, active, next } = await setup();
    const carried = await story(target);
    await task(target, { story_id: carried.id });
    const done = await task(target, { story_id: carried.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [carried.id] })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: done.id })).status).toBe(200);
    expect(
      (await call(target, sprintClose, { sprint_id: active.id, carry_sprint_id: next.id }, target.leader)).status,
    ).toBe(200);
    const res = await call(target, taskReopen, { task_id: done.id });
    expect(res.status).toBe(200);
    expect((await rowsOf(target)).taskOf(done.id)).toMatchObject({
      sprint_id: next.id,
      column_id: board.first,
      completed_at: null,
    });
  });
});

describe('配下のサブタスクのスプリントを親にそろえる操作', () => {
  test('スプリント中のストーリーに作ると、親のスプリントの先頭の列の末尾に入り、違うスプリントへは作れない', async () => {
    const { target, board, active, next } = await setup();
    const parent = await story(target);
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    const res = await call(target, taskCreate, {
      title: '配下を足す',
      body_md: null,
      points: null,
      due_on: null,
      start_on: null,
      story_id: parent.id,
      category_id: null,
      repository_id: null,
      assignee_user_id: null,
      sprint: null,
    });
    expect(res.status).toBe(200);
    const id = ((await res.json()) as { task: { id: string } }).task.id;
    expect((await rowsOf(target)).taskOf(id)).toMatchObject({ sprint_id: active.id, column_id: board.first });

    const wrong = await call(target, taskCreate, {
      title: '違うスプリント',
      body_md: null,
      points: null,
      due_on: null,
      start_on: null,
      story_id: parent.id,
      category_id: null,
      repository_id: null,
      assignee_user_id: null,
      sprint: { sprint_id: next.id, column_id: board.first },
    });
    expect(wrong.status).toBe(409);
    expect(await reasonOf(wrong)).toBe('in_story');
  });

  test('親のないタスクをスプリント中のストーリーへ移すと親に従い、自分の行を閉じる。スプリントの外のストーリーへ移すと外れる', async () => {
    const { target, board, active } = await setup();
    const inSprint = await story(target, { title: '入っている' });
    const outside = await story(target, { title: '外' });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [inSprint.id] })).status).toBe(200);
    const loose = await task(target);
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, task_ids: [loose.id] })).status).toBe(200);
    // 2列目へ動かしたことにする（同じスプリントへ移すときは列をそのまま）
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) => q.updateTable('tasks').set({ column_id: board.second }).where('id', '=', loose.id)),
    );

    expect((await call(target, taskMove, { task_id: loose.id, story_id: inSprint.id })).status).toBe(200);
    let rows = await rowsOf(target);
    expect(rows.taskOf(loose.id)).toMatchObject({
      story_id: inSprint.id,
      sprint_id: active.id,
      column_id: board.second,
    });
    expect(rows.entries.find((entry) => entry.task_id === loose.id)?.outcome).toBe('removed');

    expect((await call(target, taskMove, { task_id: loose.id, story_id: outside.id })).status).toBe(200);
    rows = await rowsOf(target);
    expect(rows.taskOf(loose.id)).toMatchObject({ story_id: outside.id, sprint_id: null, column_id: null });
  });

  test('配下を親から外すと、いたスプリントに単位として列のまま残る。別のスプリントのストーリーへ移すと新しい親に従う', async () => {
    const { target, board, active, next } = await setup();
    const first = await story(target, { title: 'いまの親' });
    const second = await story(target, { title: '次の親' });
    const child = await task(target, { story_id: first.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [first.id] })).status).toBe(200);
    expect((await call(target, sprintTaskAdd, { sprint_id: next.id, story_ids: [second.id] })).status).toBe(200);

    expect((await call(target, taskMove, { task_id: child.id, story_id: second.id })).status).toBe(200);
    let rows = await rowsOf(target);
    expect(rows.taskOf(child.id)).toMatchObject({ sprint_id: next.id, column_id: board.first });

    expect((await call(target, taskMove, { task_id: child.id, story_id: null })).status).toBe(200);
    rows = await rowsOf(target);
    expect(rows.taskOf(child.id)).toMatchObject({ story_id: null, sprint_id: next.id, column_id: board.first });
    expect(rows.entries.filter((entry) => entry.task_id === child.id && entry.ended_at === null)).toHaveLength(1);
  });

  test('始まっていないスプリントの中の配下は、完了にしてもスプリントに残り、完了を戻せる', async () => {
    const { target, board, next } = await setup();
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: next.id, story_ids: [parent.id] })).status).toBe(200);
    const res = await call(target, taskComplete, { task_id: child.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ left_sprint: false });
    expect((await rowsOf(target)).taskOf(child.id)).toMatchObject({ sprint_id: next.id, column_id: board.done });
    // 完了の記録はスプリントの外の完了（後でそのスプリントが終わっても、始まる前の完了をベロシティに入れない）
    const db = orgDb(env, target.organization.verified);
    const completion = await db.first(
      db.statement((q) => q.selectFrom('completions').select('sprint_id').where('task_id', '=', child.id)),
    );
    expect(completion).toEqual({ sprint_id: null });
    expect((await call(target, taskReopen, { task_id: child.id })).status).toBe(200);
    expect((await rowsOf(target)).taskOf(child.id)).toMatchObject({
      sprint_id: next.id,
      column_id: board.first,
      completed_at: null,
    });
  });

  test('削除した配下を戻すと、親のスプリントに入る', async () => {
    const { target, board, active } = await setup();
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    expect((await call(target, taskDelete, { task_id: child.id })).status).toBe(200);
    expect((await call(target, taskRestore, { task_id: child.id })).status).toBe(200);
    expect((await rowsOf(target)).taskOf(child.id)).toMatchObject({ sprint_id: active.id, column_id: board.first });
  });

  test('未完了のストーリーが終了したスプリントに残っていれば、その下へ移すことと未完了の配下を戻すことは断る', async () => {
    const { target, board, active } = await setup();
    const parent = await story(target);
    const done = await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: done.id })).status).toBe(200);
    expect((await call(target, storyComplete, { story_id: parent.id })).status).toBe(200);
    expect(
      (await call(target, sprintClose, { sprint_id: active.id, carry_sprint_id: null }, target.leader)).status,
    ).toBe(200);
    // 完了したストーリーは終了したスプリントに残る。#1933 から、その完了は取り消せない（sprint_closed）
    expect((await rowsOf(target)).storyOf(parent.id).sprint_id).toBe(active.id);
    const reopen = await call(target, storyReopen, { story_id: parent.id });
    expect(reopen.status).toBe(409);
    expect(await reasonOf(reopen)).toBe('sprint_closed');
    // #1933 より前に取り消した行は、未完了のまま終了したスプリントに残る。その形を直に作る
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q.updateTable('stories').set({ completed_at: null, completed_by: null }).where('id', '=', parent.id),
      ),
    );

    const loose = await task(target);
    const moved = await call(target, taskMove, { task_id: loose.id, story_id: parent.id });
    expect(moved.status).toBe(409);
    expect(await reasonOf(moved)).toBe('sprint_closed');
    expect((await rowsOf(target)).taskOf(loose.id)).toMatchObject({ story_id: null, sprint_id: null });

    // 削除した未完了の配下（終了したスプリントの列にいた）は戻さない。完了した配下は完了の列へ戻せる
    const deleted = await task(target, {
      story_id: parent.id,
      sprint_id: active.id,
      column_id: board.first,
      column_position: 'a5',
      deleted_at: '2026-11-03T00:00:00.000Z',
    });
    const restored = await call(target, taskRestore, { task_id: deleted.id });
    expect(restored.status).toBe(409);
    expect(await reasonOf(restored)).toBe('sprint_closed');
    expect((await call(target, taskDelete, { task_id: done.id })).status).toBe(200);
    expect((await call(target, taskRestore, { task_id: done.id })).status).toBe(200);
    expect((await rowsOf(target)).taskOf(done.id)).toMatchObject({ sprint_id: active.id, column_id: board.done });
  });

  test('スプリントを削除すると、ストーリーのスプリントも空になる', async () => {
    const { target, next } = await setup();
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: next.id, story_ids: [parent.id] })).status).toBe(200);
    expect((await call(target, sprintDelete, { sprint_id: next.id }, target.leader)).status).toBe(200);
    const rows = await rowsOf(target);
    expect(rows.storyOf(parent.id).sprint_id).toBeNull();
    expect(rows.taskOf(child.id).sprint_id).toBeNull();
    expect(rows.logs.filter((log) => log.entity_type === 'story' && log.entity_id === parent.id)).toHaveLength(2);
  });

  test('ストーリーを配下を残して削除すると、配下は親のないタスクとしてスプリントに残る。配下ごと削除すると行を閉じる', async () => {
    const { target, board, active } = await setup();
    const kept = await story(target, { title: '残す' });
    const keptChild = await task(target, { story_id: kept.id });
    const dropped = await story(target, { title: '消す' });
    await task(target, { story_id: dropped.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [kept.id, dropped.id] })).status).toBe(
      200,
    );

    expect((await call(target, storyDelete, { story_id: kept.id, children: 'keep' }, target.leader)).status).toBe(200);
    expect((await call(target, storyDelete, { story_id: dropped.id, children: 'delete' }, target.leader)).status).toBe(
      200,
    );
    const rows = await rowsOf(target);
    expect(rows.taskOf(keptChild.id)).toMatchObject({ story_id: null, sprint_id: active.id, column_id: board.first });
    expect(rows.entries.filter((entry) => entry.story_id !== null).every((entry) => entry.outcome === 'removed')).toBe(
      true,
    );
  });

  test('始まっていないスプリントのストーリーを配下を残して削除すると、完了した配下はスプリントから外れ、未完了の配下は残る', async () => {
    const { target, board, next } = await setup();
    const parent = await story(target);
    const open = await task(target, { story_id: parent.id });
    const done = await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: next.id, story_ids: [parent.id] })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: done.id })).status).toBe(200);
    expect((await call(target, storyDelete, { story_id: parent.id, children: 'keep' }, target.leader)).status).toBe(
      200,
    );
    const rows = await rowsOf(target);
    expect(rows.taskOf(open.id)).toMatchObject({ story_id: null, sprint_id: next.id, column_id: board.first });
    expect(rows.taskOf(done.id)).toMatchObject({ story_id: null, sprint_id: null, column_id: null });
    // 外れた完了した配下には、スプリントを出た履歴が残る
    const left = rows.logs.filter(
      (log) => log.entity_id === done.id && JSON.parse(log.changes_json).sprint?.[1] === null,
    );
    expect(left).toHaveLength(1);
  });

  test('スプリントに入っているストーリーはエピックへ作り直せない（同じ階層の種類の変更はできる）', async () => {
    const { target, active } = await setup();
    const parent = await story(target);
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);
    const res = await call(target, storyConvert, { story_id: parent.id, kind: 'epic' }, target.leader);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('in_sprint');
    expect((await call(target, storyConvert, { story_id: parent.id, kind: 'bug' }, target.leader)).status).toBe(200);
    expect((await rowsOf(target)).storyOf(parent.id)).toMatchObject({ issue_type: 'bug', sprint_id: active.id });
  });
});

// 進行中でないスプリントの、配下のサブタスクの行を直に作った不整合を、不変条件の検査が見つけること（検査そのものの確かめ）
describe('不変条件の検査', () => {
  test('配下の写しの食い違いと、配下の開いた行を見つける', async () => {
    const target = await createTarget();
    const board = await createBoard(target);
    const sprint = await createSprint(target.organization, target.workspace.id);
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id, sprint_id: sprint.id, column_id: board.first });
    await createSprintEntry(target.organization, target.workspace.id, sprint.id, child.id, target.member.userId!);
    await expect(expectInvariants(target)).rejects.toThrow();
  });
});
