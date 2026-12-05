// ポイントをストーリーと親のないサブタスクに付け、ストーリーの完了を完了の記録に残す振る舞い（#1933）。
// ストーリーのポイント（story-update）、配下のサブタスクへのポイントの拒否（task-update、task-create）、ストーリーの下へ移したときの
// ポイントの片付け（task-move）、ストーリーの完了の記録（story-complete、story-reopen）、それを読む完了の記録の一覧（completion-list）、
// ベロシティ（plan-summary）、スプリントの一覧のストーリー（sprint-list）を確かめる。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { planSummary, sprintClose, sprintList, sprintTaskAdd } from '../src/shared/operations/sprint/index.ts';
import { storyComplete, storyReopen, storyUpdate } from '../src/shared/operations/story/index.ts';
import { completionList, taskComplete, taskCreate, taskMove, taskUpdate } from '../src/shared/operations/task/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { createBoardColumn, createCategory, createEpic, createSprint, createStory, createTask } from './factories.ts';
import { post } from './operations/harness.ts';
import { createTarget, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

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

// 409 の details.reason
async function reasonOf(res: Response): Promise<unknown> {
  const body = (await res.json()) as { error?: { code?: string; details?: { reason?: unknown } } };
  return body.error?.details?.reason;
}

function story(target: Target, overrides: Parameters<typeof createStory>[3] = {}) {
  return createStory(target.organization, target.workspace.id, target.member.userId!, overrides);
}

function task(target: Target, overrides: Parameters<typeof createTask>[3] = {}) {
  return createTask(target.organization, target.workspace.id, target.member.userId!, overrides);
}

async function completionsOf(target: Target) {
  const db = orgDb(env, target.organization.verified);
  return db.rows(
    db.statement((q) =>
      q.selectFrom('completions').selectAll().where('workspace_id', '=', target.workspace.id).orderBy('id'),
    ),
  );
}

async function logsOf(target: Target, entityId: string) {
  const db = orgDb(env, target.organization.verified);
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .select(['action', 'changes_json'])
        .where('workspace_id', '=', target.workspace.id)
        .where('entity_id', '=', entityId)
        .orderBy('created_at')
        .orderBy('id'),
    ),
  );
  return rows.map((row) => ({ action: row.action, changes: JSON.parse(row.changes_json) as unknown }));
}

async function readRow(target: Target, table: 'stories' | 'tasks', id: string) {
  const db = orgDb(env, target.organization.verified);
  return db.first(
    db.statement((q) =>
      q.selectFrom(table).selectAll().where('id', '=', id).where('workspace_id', '=', target.workspace.id),
    ),
  );
}

// 進行中のスプリントと、先のスプリント、ボードの列（先頭の列と完了の列）
async function sprints(target: Target) {
  await createBoardColumn(target.organization, target.workspace.id, { name: null, is_done: 1, position: 'Zz' });
  await createBoardColumn(target.organization, target.workspace.id, { name: '未着手', position: 'a0' });
  const active = await createSprint(target.organization, target.workspace.id, {
    start_on: '2099-01-05',
    end_on: '2099-01-18',
    status: 'active',
  });
  const planned = await createSprint(target.organization, target.workspace.id, {
    start_on: '2099-01-19',
    end_on: '2099-02-01',
  });
  return { active, planned };
}

describe('ストーリーのポイント（story-update）', () => {
  test('ポイントを付け、直し、空にでき、変更の履歴に残る。決まった値でなければ 400', async () => {
    const target = await createTarget();
    const parent = await story(target);
    const set = await call(target, storyUpdate, { story_id: parent.id, points: 5 });
    expect(set.status).toBe(200);
    expect(((await set.json()) as { story: { points: number | null } }).story.points).toBe(5);
    expect((await readRow(target, 'stories', parent.id))?.points).toBe(5);
    expect((await call(target, storyUpdate, { story_id: parent.id, points: null })).status).toBe(200);
    expect((await readRow(target, 'stories', parent.id))?.points).toBeNull();
    expect((await logsOf(target, parent.id)).map((log) => log.changes)).toEqual([
      { points: [null, 5] },
      { points: [5, null] },
    ]);
    expect((await call(target, storyUpdate, { story_id: parent.id, points: 4 })).status).toBe(400);
  });

  test('完了したストーリーのポイントは 409 の conflict（completed）で断る。同じ値を送るだけなら断らない', async () => {
    const target = await createTarget();
    const done = await story(target, {
      points: 3,
      completed_at: '2026-10-21T00:00:00.000Z',
      completed_by: target.member.userId,
    });
    const res = await call(target, storyUpdate, { story_id: done.id, points: 5 });
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('completed');
    expect((await readRow(target, 'stories', done.id))?.points).toBe(3);
    expect((await call(target, storyUpdate, { story_id: done.id, points: 3 })).status).toBe(200);
  });
});

describe('配下のサブタスクのポイント', () => {
  test('task-update は配下のサブタスクに空でないポイントを付けるのを points_in_story で断り、空にするのは通す', async () => {
    const target = await createTarget();
    const parent = await story(target);
    // #1933 の前に付いたポイントが残った配下のサブタスク
    const child = await task(target, { story_id: parent.id, points: 3 });
    const refused = await call(target, taskUpdate, { task_id: child.id, points: 5 });
    expect(refused.status).toBe(409);
    expect(await reasonOf(refused)).toBe('points_in_story');
    expect((await readRow(target, 'tasks', child.id))?.points).toBe(3);
    expect((await call(target, taskUpdate, { task_id: child.id, points: null })).status).toBe(200);
    expect((await readRow(target, 'tasks', child.id))?.points).toBeNull();
    // 親のないサブタスクには付けられる
    const root = await task(target);
    expect((await call(target, taskUpdate, { task_id: root.id, points: 8 })).status).toBe(200);
  });

  test('task-create は親と一緒に空でないポイントを送ると points_in_story で断り、タスクを作らない', async () => {
    const target = await createTarget();
    const parent = await story(target);
    const refused = await call(target, taskCreate, { title: '画面を作る', story_id: parent.id, points: 2 });
    expect(refused.status).toBe(409);
    expect(await reasonOf(refused)).toBe('points_in_story');
    expect(await call(target, taskCreate, { title: '画面を作る', story_id: parent.id, points: null })).toHaveProperty(
      'status',
      200,
    );
    const db = orgDb(env, target.organization.verified);
    const children = await db.rows(
      db.statement((q) =>
        q
          .selectFrom('tasks')
          .select('id')
          .where('story_id', '=', parent.id)
          .where('workspace_id', '=', target.workspace.id),
      ),
    );
    expect(children).toHaveLength(1);
  });

  test('task-move で親のないサブタスクをストーリーの下へ移すと、ポイントを空にして前の値を履歴に残す', async () => {
    const target = await createTarget();
    const parent = await story(target);
    const root = await task(target, { points: 5 });
    expect((await call(target, taskMove, { task_id: root.id, story_id: parent.id })).status).toBe(200);
    expect((await readRow(target, 'tasks', root.id))?.points).toBeNull();
    expect((await logsOf(target, root.id)).at(-1)?.changes).toMatchObject({ points: [5, null] });
    // 親のないタスクへ戻しても、ポイントは戻らない（付け直す）
    expect((await call(target, taskMove, { task_id: root.id, story_id: null })).status).toBe(200);
    expect((await readRow(target, 'tasks', root.id))?.points).toBeNull();
  });

  test('配下のサブタスクの完了の記録はポイントを持たない。親のないサブタスクの記録は持つ', async () => {
    const target = await createTarget();
    const parent = await story(target);
    const child = await task(target, { story_id: parent.id, points: 3 });
    const root = await task(target, { points: 2 });
    expect((await call(target, taskComplete, { task_id: child.id })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: root.id })).status).toBe(200);
    const records = await completionsOf(target);
    expect(records.find((row) => row.task_id === child.id)?.points).toBeNull();
    expect(records.find((row) => row.task_id === root.id)?.points).toBe(2);
  });
});

describe('ストーリーの完了の記録（story-complete、story-reopen）', () => {
  test('完了で記録を書き（ポイント、引き継いだ区分と計上月、進行中のスプリント）、取り消しで消す', async () => {
    const target = await createTarget();
    const { active } = await sprints(target);
    const category = await createCategory(target.organization, target.workspace.id, {
      name: '保守',
      is_billed_monthly: 1,
    });
    const epic = await createEpic(target.organization, target.workspace.id, target.member.userId!, {
      category_id: category.id,
    });
    const parent = await story(target, { epic_id: epic.id, points: 5 });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id] })).status).toBe(200);

    const done = await call(target, storyComplete, { story_id: parent.id });
    expect(done.status).toBe(200);
    const { completed_at } = (await done.json()) as { completed_at: string };
    const records = await completionsOf(target);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      story_id: parent.id,
      task_id: null,
      completed_at,
      completed_by: target.member.userId,
      points: 5,
      assignee_user_id: null,
      sprint_id: active.id,
      category_id: category.id,
      previous_column_id: null,
    });
    expect(records[0]!.billing_month).toMatch(/^\d{4}-\d{2}$/);

    expect((await call(target, storyReopen, { story_id: parent.id })).status).toBe(200);
    expect(await completionsOf(target)).toEqual([]);
    // もう一度完了にすると、新しい記録を書く
    expect((await call(target, storyComplete, { story_id: parent.id })).status).toBe(200);
    expect(await completionsOf(target)).toHaveLength(1);
  });

  test('始まっていないスプリントとスプリントの外の完了は、記録のスプリントが空', async () => {
    const target = await createTarget();
    const { planned } = await sprints(target);
    const inPlanned = await story(target, { points: 3 });
    expect((await call(target, sprintTaskAdd, { sprint_id: planned.id, story_ids: [inPlanned.id] })).status).toBe(200);
    const outside = await story(target, { points: 2 });
    expect((await call(target, storyComplete, { story_id: inPlanned.id })).status).toBe(200);
    expect((await call(target, storyComplete, { story_id: outside.id })).status).toBe(200);
    const records = await completionsOf(target);
    expect(records.map((row) => [row.story_id, row.sprint_id, row.points])).toEqual(
      expect.arrayContaining([
        [inPlanned.id, null, 3],
        [outside.id, null, 2],
      ]),
    );
  });

  test('スプリントを終えた後は取り消しを sprint_closed で断り、記録を残す。ベロシティにストーリーのポイントが入る', async () => {
    const target = await createTarget();
    const { active } = await sprints(target);
    const parent = await story(target, { points: 8 });
    const child = await task(target, { story_id: parent.id, points: 3 });
    const root = await task(target, { points: 2 });
    expect(
      (await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [parent.id], task_ids: [root.id] })).status,
    ).toBe(200);
    expect((await call(target, taskComplete, { task_id: child.id })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: root.id })).status).toBe(200);
    expect((await call(target, storyComplete, { story_id: parent.id })).status).toBe(200);
    expect(
      (await call(target, sprintClose, { sprint_id: active.id, carry_sprint_id: null }, target.leader)).status,
    ).toBe(200);

    // 配下のサブタスクの記録（ポイントなし）を足しても二重にならず、ストーリーの 8 と親のないサブタスクの 2
    const summary = await call(target, planSummary, {});
    expect(((await summary.json()) as { velocity: { average: number | null } }).velocity.average).toBe(10);

    const refused = await call(target, storyReopen, { story_id: parent.id });
    expect(refused.status).toBe(409);
    expect(await reasonOf(refused)).toBe('sprint_closed');
    expect((await readRow(target, 'stories', parent.id))?.completed_at).not.toBeNull();
    expect((await completionsOf(target)).filter((row) => row.story_id === parent.id)).toHaveLength(1);
  });
});

describe('完了の記録の一覧（completion-list）', () => {
  test('ストーリーの記録を kind が story の行としてポイント付きで出し、区分ごとの合計に入れる', async () => {
    const target = await createTarget();
    const parent = await story(target, { title: '会員登録を出す', points: 5 });
    const child = await task(target, { story_id: parent.id, title: '画面を作る' });
    const root = await task(target, { title: '問い合わせに答える', points: 1 });
    expect((await call(target, taskComplete, { task_id: child.id })).status).toBe(200);
    expect((await call(target, taskComplete, { task_id: root.id })).status).toBe(200);
    expect((await call(target, storyComplete, { story_id: parent.id })).status).toBe(200);

    const res = await call(target, completionList, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      records: { kind: string; task_title: string; points: number | null }[];
      totals: { count: number; points: number };
    };
    expect(body.records.map((row) => [row.kind, row.task_title, row.points])).toEqual(
      expect.arrayContaining([
        ['story', '会員登録を出す', 5],
        ['task', '画面を作る', null],
        ['task', '問い合わせに答える', 1],
      ]),
    );
    expect(body.totals).toEqual({ count: 3, points: 6 });
  });
});

describe('スプリントの一覧（sprint-list）のストーリー', () => {
  test('入っているストーリーを、配下が0件のものも含めてポイントと完了の日時つきで返す', async () => {
    const target = await createTarget();
    const { active } = await sprints(target);
    const empty = await story(target, { title: '空', points: 3, position: 'a0' });
    const parent = await story(target, { title: '配下あり', position: 'a1' });
    await task(target, { story_id: parent.id });
    expect((await call(target, sprintTaskAdd, { sprint_id: active.id, story_ids: [empty.id, parent.id] })).status).toBe(
      200,
    );
    const res = await call(target, sprintList, {});
    const body = (await res.json()) as {
      sprints: { id: string; stories: { id: string; title: string; points: number | null; completed_at: null }[] }[];
    };
    expect(body.sprints.find((sprint) => sprint.id === active.id)?.stories).toEqual([
      { id: empty.id, title: '空', points: 3, completed_at: null },
      { id: parent.id, title: '配下あり', points: null, completed_at: null },
    ]);
  });
});
