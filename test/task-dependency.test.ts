import { expect, test } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { uuidv7 } from '../src/server/uuid.ts';
import {
  archiveToInbox,
  inboxToBacklog,
  taskArchive,
  taskConvert,
  taskDelete,
  taskDetail,
  taskHistory,
  taskRestore,
} from '../src/shared/operations/task/index.ts';
import {
  TASK_DEPENDENCY_CANDIDATE_PAGE_SIZE,
  TASK_DEPENDENCY_LIMIT,
  taskDependencyAdd,
  taskDependencyCandidates,
  taskDependencyRemove,
} from '../src/shared/operations/task/task-dependency.ts';
import { storyDelete } from '../src/shared/operations/story/story-delete.ts';
import { workspaceClose } from '../src/shared/operations/workspace/workspace-close.ts';
import { createStory, createTask } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, testEnv, type Target } from './operations/world.ts';

const app = createApp();

function call(target: Target, operation: Parameters<typeof post>[1], body: Record<string, unknown>) {
  return post(app, operation, {
    slug: target.slug,
    token: target.admin.token,
    body: { workspace_id: target.workspace.id, ...body },
    env: testEnv,
  });
}

function create(target: Target, overrides?: Parameters<typeof createTask>[3]) {
  return createTask(target.organization, target.workspace.id, target.admin.userId!, overrides);
}

function edge(taskId: string, prerequisiteId: string) {
  return { task_id: taskId, prerequisite_task_id: prerequisiteId };
}

async function expectOk(response: Response) {
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json();
}

async function detail(target: Target, taskId: string, includeHidden?: boolean) {
  return taskDetail.output.parse(
    await expectOk(await call(target, taskDetail, { task_id: taskId, include_hidden_dependencies: includeHidden })),
  ).dependencies;
}

async function expectConflict(response: Response, reason: string) {
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: 'conflict', details: { reason } } });
}

test('双方向の表示、完了状態、候補の検索と両側の変更履歴。再送しても履歴は増えない', async () => {
  const target = await createTarget();
  const task = await create(target, { title: '管理画面' });
  const prior = await create(target, {
    title: '履歴 API',
    completed_at: '2026-10-16T06:20:00.000Z',
    completed_by: target.admin.userId!,
  });
  const pair = edge(task.id, prior.id);

  const search = { task_id: task.id, query: 'api' };
  expect(await expectOk(await call(target, taskDependencyCandidates, search))).toEqual({
    next: null,
    tasks: [{ id: prior.id, title: prior.title, completed_at: prior.completed_at }],
  });
  await expectOk(await call(target, taskDependencyAdd, pair));
  await expectOk(await call(target, taskDependencyAdd, pair));
  expect(await expectOk(await call(target, taskDependencyCandidates, search))).toMatchObject({ tasks: [] });
  expect(await detail(target, task.id)).toEqual({
    prerequisites: [{ id: prior.id, title: prior.title, completed_at: prior.completed_at }],
    dependents: [],
  });
  expect(await detail(target, prior.id)).toEqual({
    prerequisites: [],
    dependents: [{ id: task.id, title: task.title, completed_at: null }],
  });
  await expectOk(await call(target, taskDependencyRemove, pair));
  await expectOk(await call(target, taskDependencyRemove, pair));
  expect(await detail(target, task.id)).toEqual({ prerequisites: [], dependents: [] });

  for (const [item, other, field] of [
    [task, prior, 'prerequisite_task'],
    [prior, task, 'dependent_task'],
  ] as const) {
    const history = taskHistory.output.parse(await expectOk(await call(target, taskHistory, { task_id: item.id })));
    const ref = { id: other.id, name: other.title };
    expect(history.entries.flatMap((entry) => entry.changes)).toEqual([
      { field, before: ref, after: null },
      { field, before: null, after: ref },
    ]);
  }
});

test('自分自身、間接の輪、同時に逆向きに付ける要求を断る', async () => {
  const target = await createTarget();
  const a = await create(target);
  const b = await create(target);
  const c = await create(target);
  await expectConflict(await call(target, taskDependencyAdd, edge(a.id, a.id)), 'self');
  await expectOk(await call(target, taskDependencyAdd, edge(a.id, b.id)));
  await expectOk(await call(target, taskDependencyAdd, edge(b.id, c.id)));
  await expectConflict(await call(target, taskDependencyAdd, edge(c.id, a.id)), 'cycle');

  const d = await create(target);
  const results = await Promise.all([
    call(target, taskDependencyAdd, edge(c.id, d.id)),
    call(target, taskDependencyAdd, edge(d.id, c.id)),
  ]);
  expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
  await expectConflict(
    results.find((response) => response.status === 409)!,
    'cycle',
  );
});

test('別組織、同じ組織の別ワークスペース、存在しない相手には同じ404を返す', async () => {
  const target = await createTarget();
  const other = await createTarget();
  const task = await create(target);
  const sameOrg = await createTask(target.organization, target.otherWorkspace.id, target.admin.userId!);
  const foreign = await create(other);
  const match = await create(target, { title: sameOrg.title });
  const candidates = await expectOk(
    await call(target, taskDependencyCandidates, { task_id: task.id, query: sameOrg.title }),
  );
  expect(candidates).toEqual({ tasks: [{ id: match.id, title: match.title, completed_at: null }], next: null });
  const missing = uuidv7();
  for (const op of [taskDependencyAdd, taskDependencyRemove]) {
    const expected = await call(target, op, edge(task.id, missing));
    expect(expected.status).toBe(404);
    const error = await expected.json();
    for (const id of [sameOrg.id, foreign.id]) {
      for (const body of [edge(task.id, id), edge(id, task.id)]) {
        const response = await call(target, op, body);
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual(error);
      }
    }
  }
});

test('アーカイブと受信箱では隠れ、バックログへ戻すと見える。削除を取り消しても関係は戻らない', async () => {
  const target = await createTarget();
  const task = await create(target);
  const imported = await create(target, { is_imported: 1 });
  const otherWaiting = await create(target);
  await expectOk(await call(target, taskDependencyAdd, edge(task.id, imported.id)));
  await expectOk(await call(target, taskDependencyAdd, edge(otherWaiting.id, imported.id)));
  await expectConflict(await call(target, taskConvert, { task_id: task.id, kind: 'story' }), 'has_dependencies');

  await expectOk(await call(target, taskArchive, { task_ids: [imported.id] }));
  expect((await detail(target, task.id)).prerequisites).toEqual([]);
  expect((await detail(target, imported.id)).dependents).toEqual([]);
  expect((await detail(target, task.id, true)).prerequisites).toMatchObject([{ id: imported.id }]);
  expect((await detail(target, imported.id, true)).dependents.map((item) => item.id).sort()).toEqual(
    [task.id, otherWaiting.id].sort(),
  );
  await expectOk(await call(target, taskDependencyRemove, edge(otherWaiting.id, imported.id)));
  expect((await call(target, taskDependencyAdd, edge(otherWaiting.id, imported.id))).status).toBe(404);
  await expectConflict(await call(target, taskConvert, { task_id: task.id, kind: 'epic' }), 'has_dependencies');
  await expectOk(await call(target, archiveToInbox, { task_ids: [imported.id] }));
  expect((await detail(target, task.id)).prerequisites).toEqual([]);
  await expectOk(await call(target, inboxToBacklog, { items: [{ task_id: imported.id }] }));
  expect((await detail(target, task.id)).prerequisites).toMatchObject([{ id: imported.id }]);
  expect((await detail(target, otherWaiting.id)).prerequisites).toEqual([]);

  await expectOk(await call(target, taskDelete, { task_id: task.id }));
  expect((await detail(target, imported.id)).dependents).toEqual([]);
  await expectOk(await call(target, taskRestore, { task_id: task.id }));
  expect((await detail(target, task.id)).prerequisites).toEqual([]);
});

test('先に終える側と待つ側を合計して上限を適用する', async () => {
  const target = await createTarget();
  const task = await create(target);
  for (let i = 0; i < TASK_DEPENDENCY_LIMIT; i++) {
    const other = await create(target);
    const pair = i % 2 === 0 ? edge(task.id, other.id) : edge(other.id, task.id);
    await expectOk(await call(target, taskDependencyAdd, pair));
  }
  const extra = await create(target);
  await expectConflict(await call(target, taskDependencyAdd, edge(extra.id, task.id)), 'limit');
  await expectConflict(await call(target, taskDependencyAdd, edge(task.id, extra.id)), 'limit');
});

test('同じ題の候補が30件を超えても、続きに残る候補を読める', async () => {
  const target = await createTarget();
  const task = await create(target);
  const matches = [];
  for (let i = 0; i <= TASK_DEPENDENCY_CANDIDATE_PAGE_SIZE; i++)
    matches.push(await create(target, { title: '定例確認' }));
  const input = { task_id: task.id, query: '定例確認' };
  const first = taskDependencyCandidates.output.parse(
    await expectOk(await call(target, taskDependencyCandidates, input)),
  );
  expect(first.tasks).toHaveLength(TASK_DEPENDENCY_CANDIDATE_PAGE_SIZE);
  const last = taskDependencyCandidates.output.parse(
    await expectOk(await call(target, taskDependencyCandidates, { ...input, before: first.next })),
  );
  expect(last.tasks).toHaveLength(1);
  expect(last.next).toBeNull();
  expect([...first.tasks, ...last.tasks].map((item) => item.id).sort()).toEqual(matches.map((item) => item.id).sort());
  await expectOk(await call(target, taskDelete, { task_id: last.tasks[0]!.id }));
  expect(await expectOk(await call(target, taskDependencyCandidates, input))).toEqual({
    tasks: first.tasks,
    next: null,
  });
});

test('ストーリーの配下をまとめて削除すると、残るタスクからも関係が消える', async () => {
  const target = await createTarget();
  const story = await createStory(target.organization, target.workspace.id, target.admin.userId!);
  const prerequisite = await create(target, { story_id: story.id });
  const waiting = await create(target);
  await expectOk(await call(target, taskDependencyAdd, edge(waiting.id, prerequisite.id)));

  await expectOk(await call(target, storyDelete, { story_id: story.id, children: 'delete' }));
  expect((await detail(target, waiting.id)).prerequisites).toEqual([]);
  await expectOk(await call(target, taskRestore, { task_id: prerequisite.id }));
  expect((await detail(target, waiting.id)).prerequisites).toEqual([]);
});

test('終了したワークスペースでは関係を読めるが、付け外しは断る', async () => {
  const target = await createTarget();
  const waiting = await create(target);
  const prerequisite = await create(target);
  const pair = edge(waiting.id, prerequisite.id);
  await expectOk(await call(target, taskDependencyAdd, pair));
  await expectOk(await call(target, workspaceClose, {}));
  for (const operation of [taskDependencyAdd, taskDependencyRemove]) {
    const response = await call(target, operation, pair);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'workspace_closed' } });
  }
  expect((await detail(target, waiting.id)).prerequisites).toMatchObject([{ id: prerequisite.id }]);
});
