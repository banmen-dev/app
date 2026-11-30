// 開始日（start_on）の作成、変更、履歴、種類の変更での引き継ぎ（#1741）。エピック、ストーリー、タスクで同じ決まり。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { epicConvert, epicCreate, epicGet, epicUpdate } from '../src/shared/operations/epic/index.ts';
import { storyConvert, storyCreate, storyGet, storyUpdate } from '../src/shared/operations/story/index.ts';
import { taskConvert, taskCreate, taskDetail, taskUpdate } from '../src/shared/operations/task/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb, verifyWorkspace } from '../src/server/db/index.ts';
import { epicUpdateOperation } from '../src/server/operations/epic.ts';
import { storyUpdateOperation } from '../src/server/operations/story.ts';
import { taskUpdateOperation } from '../src/server/operations/task-edit.ts';
import { backlogTree } from '../src/shared/operations/task/index.ts';
import { epicDetail } from '../src/shared/operations/epic/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { createEpic, createStory, createTask } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

const OPERATIONS = {
  task: { create: taskCreate, update: taskUpdate, id: 'task_id', table: 'tasks', entity: 'task' },
  story: { create: storyCreate, update: storyUpdate, id: 'story_id', table: 'stories', entity: 'story' },
  epic: { create: epicCreate, update: epicUpdate, id: 'epic_id', table: 'epics', entity: 'epic' },
} as const;
type Kind = keyof typeof OPERATIONS;

function create(target: Target, kind: Kind, body: Record<string, unknown>) {
  return post(app, OPERATIONS[kind].create, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, title: '開始日の確認', ...body },
  });
}

function update(target: Target, kind: Kind, id: string, body: Record<string, unknown>) {
  return post(app, OPERATIONS[kind].update, {
    slug: target.slug,
    token: target.member.token,
    body: { workspace_id: target.workspace.id, [OPERATIONS[kind].id]: id, ...body },
  });
}

async function rowOf(target: Target, kind: Kind, id: string) {
  const db = orgDb(env, target.organization.verified);
  const table = OPERATIONS[kind].table;
  return db.first(
    db.statement((q) =>
      q
        .selectFrom(table)
        .select(['start_on', 'due_on'])
        .where('id', '=', id)
        .where('workspace_id', '=', target.workspace.id),
    ),
  );
}

async function logsOf(target: Target, kind: Kind, id: string) {
  const db = orgDb(env, target.organization.verified);
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .select(['action', 'changes_json'])
        .where('entity_type', '=', OPERATIONS[kind].entity)
        .where('entity_id', '=', id)
        .where('organization_id', '=', target.organization.id)
        .orderBy('created_at')
        .orderBy('id'),
    ),
  );
  return rows.map((row) => ({ action: row.action, changes: JSON.parse(row.changes_json) as Record<string, unknown> }));
}

async function seed(target: Target, kind: Kind, overrides: { start_on?: string | null; due_on?: string | null }) {
  const creator = target.admin.userId!;
  if (kind === 'task') return createTask(target.organization, target.workspace.id, creator, overrides);
  if (kind === 'story') return createStory(target.organization, target.workspace.id, creator, overrides);
  return createEpic(target.organization, target.workspace.id, creator, overrides);
}

const KINDS: Kind[] = ['task', 'story', 'epic'];

describe.each(KINDS)('%s の開始日', (kind) => {
  test('作るときに開始日を入れられ、履歴の作成に残り、入れなければ空', async () => {
    const target = await createTarget();
    const res = await create(target, kind, { start_on: '2026-11-02', due_on: '2026-11-20' });
    expect(res.status).toBe(200);
    const made = ((await res.json()) as Record<string, { id: string; start_on: string | null }>)[kind]!;
    expect(made.start_on).toBe('2026-11-02');
    expect(await rowOf(target, kind, made.id)).toMatchObject({ start_on: '2026-11-02', due_on: '2026-11-20' });
    expect((await logsOf(target, kind, made.id))[0]).toMatchObject({
      action: 'create',
      changes: { start_on: [null, '2026-11-02'] },
    });

    const none = await create(target, kind, {});
    const noneMade = ((await none.json()) as Record<string, { id: string; start_on: string | null }>)[kind]!;
    expect(noneMade.start_on).toBeNull();
    expect((await logsOf(target, kind, noneMade.id))[0]!.changes).not.toHaveProperty('start_on');
  });

  test('開始日と期日が同じ日でもよく、開始日だけでもよい', async () => {
    const target = await createTarget();
    expect((await create(target, kind, { start_on: '2026-11-20', due_on: '2026-11-20' })).status).toBe(200);
    expect((await create(target, kind, { start_on: '2026-11-20' })).status).toBe(200);
  });

  test('作るときに期日より後の開始日は 400 の invalid_input で、何も作らない', async () => {
    const target = await createTarget();
    const res = await create(target, kind, { start_on: '2026-11-21', due_on: '2026-11-20' });
    expect(res.status).toBe(400);
    const details = ((await res.clone().json()) as { error: { details: { path: string; code: string }[] } }).error
      .details;
    expect(await errorCodeOf(res)).toBe('invalid_input');
    expect(details[0]).toMatchObject({ path: 'start_on', code: 'start_after_due' });
    const db = orgDb(env, target.organization.verified);
    expect(
      await db.rows(
        db.statement((q) =>
          q.selectFrom(OPERATIONS[kind].table).select('id').where('workspace_id', '=', target.workspace.id),
        ),
      ),
    ).toHaveLength(0);
  });

  test('暦に無い開始日は 400 の invalid_input', async () => {
    const target = await createTarget();
    const res = await create(target, kind, { start_on: '2026-02-30' });
    expect(res.status).toBe(400);
    expect(await errorCodeOf(res)).toBe('invalid_input');
  });

  test('変更で開始日を入れ、前と後を履歴に残し、空に戻せる', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { due_on: '2026-11-20' });
    const set = await update(target, kind, row.id, { start_on: '2026-11-05' });
    expect(set.status).toBe(200);
    expect(((await set.clone().json()) as Record<string, { start_on: string | null }>)[kind]!.start_on).toBe(
      '2026-11-05',
    );
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-05', due_on: '2026-11-20' });

    const cleared = await update(target, kind, row.id, { start_on: null });
    expect(cleared.status).toBe(200);
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: null, due_on: '2026-11-20' });

    // 入れてから空に戻す変更は、元の値へ戻す変更なのでまとめず、2行になる（前、後の順）
    const logs = await logsOf(target, kind, row.id);
    expect(logs.map((log) => log.changes)).toEqual([
      { start_on: [null, '2026-11-05'] },
      { start_on: ['2026-11-05', null] },
    ]);
  });

  test('変更の履歴は、前の値と後の値を残す', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-02', due_on: '2026-11-20' });
    const res = await update(target, kind, row.id, { start_on: '2026-11-09' });
    expect(res.status).toBe(200);
    const logs = await logsOf(target, kind, row.id);
    expect(logs.at(-1)!.changes).toEqual({ start_on: ['2026-11-02', '2026-11-09'] });
  });

  test('期日より後の開始日は 400 の invalid_input で、何も書かず履歴も残さない', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-02', due_on: '2026-11-20' });
    const res = await update(target, kind, row.id, { start_on: '2026-11-21' });
    expect(res.status).toBe(400);
    const details = ((await res.clone().json()) as { error: { details: { path: string }[] } }).error.details;
    expect(await errorCodeOf(res)).toBe('invalid_input');
    expect(details[0]!.path).toBe('start_on');
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-02', due_on: '2026-11-20' });
    expect(await logsOf(target, kind, row.id)).toHaveLength(0);
  });

  test('開始日より前の期日も 400 の invalid_input で断る。同時に両方を直して整えば通る', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-10', due_on: '2026-11-20' });
    const early = await update(target, kind, row.id, { due_on: '2026-11-09' });
    expect(early.status).toBe(400);
    expect(await errorCodeOf(early)).toBe('invalid_input');
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-10', due_on: '2026-11-20' });

    const both = await update(target, kind, row.id, { start_on: '2026-11-01', due_on: '2026-11-09' });
    expect(both.status).toBe(200);
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-01', due_on: '2026-11-09' });

    // 期日を空にすれば、比べるものが無いので通る
    const noDue = await update(target, kind, row.id, { due_on: null });
    expect(noDue.status).toBe(200);
  });

  test('期日の無い行には、どの日の開始日も入れられる', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, {});
    expect((await update(target, kind, row.id, { start_on: '2099-12-31' })).status).toBe(200);
  });

  test('書き始める前の値（expected）が違えば 409 の conflict（stale）で、何も書かない', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-02' });
    const res = await update(target, kind, row.id, {
      start_on: '2026-11-03',
      expected: { start_on: '2026-11-01' },
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { details: { reason: string; current: Record<string, unknown> } } };
    expect(body.error.details).toMatchObject({ reason: 'stale', current: { start_on: '2026-11-02' } });
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-02' });
  });

  test('同じ値を送ると何も書かず、履歴も残さない', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-02' });
    expect((await update(target, kind, row.id, { start_on: '2026-11-02' })).status).toBe(200);
    expect(await logsOf(target, kind, row.id)).toHaveLength(0);
  });

  test('終了したワークスペースでは 409 の workspace_closed で、開始日を変えられない', async () => {
    const target = await createTarget({ closed: true });
    const row = await seed(target, kind, { start_on: '2026-11-02' });
    const res = await update(target, kind, row.id, { start_on: '2026-11-03' });
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('workspace_closed');
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-02' });
  });
});

describe('開始日を読む操作', () => {
  test('task-detail、story-get、epic-get が start_on を返す', async () => {
    const target = await createTarget();
    const task = await seed(target, 'task', { start_on: '2026-11-02', due_on: '2026-11-20' });
    const story = await seed(target, 'story', { start_on: '2026-11-03' });
    const epic = await seed(target, 'epic', { start_on: '2026-11-04' });
    const common = { slug: target.slug, token: target.member.token };
    const taskRes = await post(app, taskDetail, {
      ...common,
      body: { workspace_id: target.workspace.id, task_id: task.id },
    });
    expect(((await taskRes.json()) as { task: { start_on: string | null } }).task.start_on).toBe('2026-11-02');
    const storyRes = await post(app, storyGet, {
      ...common,
      body: { workspace_id: target.workspace.id, story_id: story.id },
    });
    expect(((await storyRes.json()) as { story: { start_on: string | null } }).story.start_on).toBe('2026-11-03');
    const epicRes = await post(app, epicGet, {
      ...common,
      body: { workspace_id: target.workspace.id, epic_id: epic.id },
    });
    expect(((await epicRes.json()) as { epic: { start_on: string | null } }).epic.start_on).toBe('2026-11-04');
  });
});

describe('種類の変更で開始日を引き継ぐ', () => {
  async function converted(target: Target, kind: Kind, to: string, id: string) {
    // 種類の変えられるのは、作った人かリーダー（管理者）
    const common = { slug: target.slug, token: target.admin.token };
    const operation = kind === 'task' ? taskConvert : kind === 'story' ? storyConvert : epicConvert;
    const res = await post(app, operation, {
      ...common,
      body: { workspace_id: target.workspace.id, [OPERATIONS[kind].id]: id, kind: to },
    } as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; kind: Kind };
    expect(body.kind).toBe(to);
    return body.id;
  }

  test.each([
    ['task', 'story'],
    ['task', 'epic'],
    ['story', 'task'],
    ['story', 'epic'],
    ['epic', 'story'],
    ['epic', 'task'],
  ] as const)('%s を %s に変えると、開始日と期日が先の行に残る', async (from, to) => {
    const target = await createTarget();
    const row = await seed(target, from, { start_on: '2026-11-02', due_on: '2026-11-20' });
    const newId = await converted(target, from, to, row.id);
    expect(await rowOf(target, to, newId)).toMatchObject({ start_on: '2026-11-02', due_on: '2026-11-20' });
    expect(((await logsOf(target, to, newId))[0]!.changes as Record<string, unknown>).start_on).toEqual([
      null,
      '2026-11-02',
    ]);
  });
});

describe('終了したワークスペースでは、前後の食い違いより 409 の workspace_closed が先', () => {
  test.each(KINDS)('%s を作る', async (kind) => {
    const target = await createTarget({ closed: true });
    const res = await post(app, OPERATIONS[kind].create, {
      slug: target.slug,
      token: target.admin.token,
      body: { workspace_id: target.workspace.id, title: 'x', start_on: '2026-11-21', due_on: '2026-11-20' },
    });
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('workspace_closed');
  });
});

// 読んだ後、書く前に、別の要求がもう一方の欄を動かす。書く文が、開始日と期日の両方を読んだ値のままであることを条件にしていれば、
// 通らずに読み直して、前後が逆になる書き込みは 400 で断られる
const UPDATE_OPERATIONS = {
  task: taskUpdateOperation,
  story: storyUpdateOperation,
  epic: epicUpdateOperation,
} as const;

async function updateWithRace(target: Target, kind: Kind, input: Record<string, unknown>, race: () => Promise<void>) {
  const db = orgDb(env, target.organization.verified);
  const actor = {
    accountId: target.member.accountId,
    userId: target.member.userId,
    isAdmin: false,
    invitedOnly: false,
  };
  const workspace = await verifyWorkspace(db, actor, target.workspace.id);
  let reads = 0;
  const racing = new Proxy(db, {
    get(base, key) {
      const value = Reflect.get(base, key, base);
      if (typeof value !== 'function') return value;
      if (key !== 'first') return value.bind(base);
      return async (...args: unknown[]) => {
        const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(base, args);
        // 対象の行を返した最初の読み取りの直後だけ、競う要求を走らせる
        if ((result as { title?: string } | undefined)?.title !== undefined && ++reads === 1) await race();
        return result;
      };
    },
  });
  const context = {
    db: racing,
    actor,
    workspace,
    input: { workspace_id: target.workspace.id, ...input },
    defer: () => {},
  } as never;
  return (UPDATE_OPERATIONS[kind] as { handler: (context: never) => Promise<unknown> }).handler(context);
}

describe.each(KINDS)('%s の更新が競ったとき、開始日が期日より後になる書き込みは通らない', (kind) => {
  test('開始日を書く最中に、別の要求が期日を前へ動かす', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-01', due_on: '2026-11-20' });
    await expect(
      updateWithRace(target, kind, { [OPERATIONS[kind].id]: row.id, start_on: '2026-11-10' }, async () => {
        expect((await update(target, kind, row.id, { due_on: '2026-11-05' })).status).toBe(200);
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_input' });
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-01', due_on: '2026-11-05' });
  });

  test('期日を書く最中に、別の要求が開始日を後ろへ動かす', async () => {
    const target = await createTarget();
    const row = await seed(target, kind, { start_on: '2026-11-10', due_on: '2026-11-20' });
    await expect(
      updateWithRace(target, kind, { [OPERATIONS[kind].id]: row.id, due_on: '2026-11-12' }, async () => {
        expect((await update(target, kind, row.id, { start_on: '2026-11-18' })).status).toBe(200);
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_input' });
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: '2026-11-18', due_on: '2026-11-20' });
  });
});

describe('開始日を一覧と詳細の読み取りが返す', () => {
  test('backlog-tree のエピック、ストーリー、タスク（親のあるものと親のないもの）と、epic-detail が start_on を返す', async () => {
    const target = await createTarget();
    const creator = target.admin.userId!;
    const epic = await createEpic(target.organization, target.workspace.id, creator, { start_on: '2026-11-04' });
    const story = await createStory(target.organization, target.workspace.id, creator, {
      epic_id: epic.id,
      start_on: '2026-11-05',
    });
    const child = await createTask(target.organization, target.workspace.id, creator, {
      story_id: story.id,
      start_on: '2026-11-06',
    });
    const loose = await createTask(target.organization, target.workspace.id, creator, { start_on: '2026-11-07' });
    const common = { slug: target.slug, token: target.member.token };
    const tree = (await (
      await post(app, backlogTree, { ...common, body: { workspace_id: target.workspace.id } })
    ).json()) as {
      epics: {
        id: string;
        start_on: string | null;
        stories: { id: string; start_on: string | null; tasks: { id: string; start_on: string | null }[] }[];
      }[];
      tasks: { id: string; start_on: string | null }[];
    };
    const treeEpic = tree.epics.find((e) => e.id === epic.id)!;
    expect(treeEpic.start_on).toBe('2026-11-04');
    expect(treeEpic.stories[0]).toMatchObject({ id: story.id, start_on: '2026-11-05' });
    expect(treeEpic.stories[0]!.tasks[0]).toMatchObject({ id: child.id, start_on: '2026-11-06' });
    expect(tree.tasks.find((t) => t.id === loose.id)!.start_on).toBe('2026-11-07');

    const detail = (await (
      await post(app, epicDetail, { ...common, body: { workspace_id: target.workspace.id, epic_id: epic.id } })
    ).json()) as { epic: { start_on: string | null } };
    expect(detail.epic.start_on).toBe('2026-11-04');
  });
});

describe('終了したワークスペースの更新では、前後の食い違いより 409 の workspace_closed が先', () => {
  test.each(KINDS)('%s を変える', async (kind) => {
    const target = await createTarget({ closed: true });
    const row = await seed(target, kind, { due_on: '2026-11-20' });
    const res = await post(app, OPERATIONS[kind].update, {
      slug: target.slug,
      token: target.admin.token,
      body: { workspace_id: target.workspace.id, [OPERATIONS[kind].id]: row.id, start_on: '2026-11-21' },
    });
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('workspace_closed');
    expect(await rowOf(target, kind, row.id)).toMatchObject({ start_on: null, due_on: '2026-11-20' });
  });
});
