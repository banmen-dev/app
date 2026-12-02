// スプリントを始める（sprint-start）、スプリントの画面の読み取り（sprint-board）、カードの列の移動と並べ替え（task-column-move）。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる。ここでは要の場面だけを重ねて見る
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test } from 'vitest';
import { setFixedNow } from '../src/shared/clock.ts';
import { sprintBoard, sprintStart, sprintTaskAdd, taskColumnMove } from '../src/shared/operations/sprint/index.ts';
import { inboxToBacklog, taskComplete } from '../src/shared/operations/task/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb, verifyWorkspace } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { taskColumnMoveOperation } from '../src/server/operations/sprint-board.ts';
import {
  createBoardColumn,
  createCategory,
  createEpic,
  createRepository,
  createSprint,
  createSprintEntry,
  createStory,
  createTask,
} from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

afterEach(() => {
  setFixedNow(undefined);
});

// 開発用の時計（DEV_NOW）が使える、ループバックの公開 URL の環境。始める操作は最終日を今日と比べるので、時計を止めて呼ぶ。
// 2026-10-26 10:00（日本時間）の今日は 2026-10-26
const DEV_NOW = '2026-10-26T10:00:00+09:00';
function clockEnv(devNow: string): Env {
  return Object.assign({}, testEnv, { PUBLIC_ORIGIN: 'http://localhost:8787', DEV_NOW: devNow });
}

function call(
  target: Target,
  definition: Parameters<typeof post>[1],
  body: Record<string, unknown>,
  person: Person = target.member,
  devNow: string = DEV_NOW,
) {
  return post(app, definition, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, ...body },
    env: clockEnv(devNow),
  });
}

async function setTimezone(target: Target, timezone: string) {
  const db = orgDb(env, target.organization.verified);
  await db.run(
    db.statement((q) =>
      q
        .updateTable('workspaces')
        .set({ timezone })
        .where('id', '=', target.workspace.id)
        .where('organization_id', '=', target.organization.id),
    ),
  );
}

// 処理を直に呼び、db の method の nth 回目の呼び出しが返った直後に、1回だけ race を走らせる（読んでから書くまでの割り込み）
async function handleWithRace(
  target: Target,
  operation: { handler: (context: never) => Promise<unknown> },
  input: Record<string, unknown>,
  race: { method: 'batch' | 'first'; nth: number; run: () => Promise<void> },
  person: Person,
) {
  const db = orgDb(env, target.organization.verified);
  const actor = { accountId: person.accountId, userId: person.userId, isAdmin: false, invitedOnly: false };
  const workspace = await verifyWorkspace(db, actor, target.workspace.id);
  let calls = 0;
  const racing = new Proxy(db, {
    get(base, key) {
      const value = Reflect.get(base, key, base);
      if (typeof value !== 'function') return value;
      if (key !== race.method) return value.bind(base);
      return async (...args: unknown[]) => {
        const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(base, args);
        if (++calls === race.nth) await race.run();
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
  return operation.handler(context);
}

async function reasonOf(res: Response): Promise<unknown> {
  const body = (await res.json()) as { error?: { details?: { reason?: unknown } } };
  return body.error?.details?.reason;
}

// ワークスペースの作成と同じ形の列（完了でない列を2つと完了の列）
async function createBoard(target: Target) {
  const done = await createBoardColumn(target.organization, target.workspace.id, {
    name: null,
    is_done: 1,
    position: 'Zz',
  });
  const second = await createBoardColumn(target.organization, target.workspace.id, { name: '遂行中', position: 'a1' });
  const first = await createBoardColumn(target.organization, target.workspace.id, { name: '出発前', position: 'a0' });
  return { first, second, done };
}

async function setup() {
  const target = await createTarget();
  const board = await createBoard(target);
  return { target, board };
}

async function activeSprintWith(target: Target, overrides = {}) {
  return createSprint(target.organization, target.workspace.id, { status: 'active', ...overrides });
}

async function card(target: Target, sprintId: string, columnId: string, position: string, overrides = {}) {
  const task = await createTask(target.organization, target.workspace.id, target.member.userId!, {
    sprint_id: sprintId,
    column_id: columnId,
    column_position: position,
    ...overrides,
  });
  await createSprintEntry(target.organization, target.workspace.id, sprintId, task.id, target.member.userId!);
  return task;
}

async function sprintRow(target: Target, sprintId: string) {
  const db = orgDb(env, target.organization.verified);
  return db.first(db.statement((q) => q.selectFrom('sprints').selectAll().where('id', '=', sprintId)));
}

async function activeCount(target: Target): Promise<number> {
  const db = orgDb(env, target.organization.verified);
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select('id')
        .where('workspace_id', '=', target.workspace.id)
        .where('status', '=', 'active'),
    ),
  );
  return rows.length;
}

async function logsOf(target: Target, entityId: string) {
  const db = orgDb(env, target.organization.verified);
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .selectAll()
        .where('entity_id', '=', entityId)
        .where('organization_id', '=', target.organization.id)
        .orderBy('created_at')
        .orderBy('id'),
    ),
  );
}

async function positionsIn(target: Target, sprintId: string, columnId: string): Promise<string[]> {
  const db = orgDb(env, target.organization.verified);
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select(['id', 'title'])
        .where('workspace_id', '=', target.workspace.id)
        .where('sprint_id', '=', sprintId)
        .where('column_id', '=', columnId)
        .orderBy('column_position')
        .orderBy('id'),
    ),
  );
  return rows.map((row) => row.title);
}

describe('sprint-start', () => {
  test('先のスプリントを進行中にして、ゴールと始めた人と日時を残し、変更の履歴を書く', async () => {
    const { target } = await setup();
    const sprint = await createSprint(target.organization, target.workspace.id, { name: '第15回' });

    const res = await call(
      target,
      sprintStart,
      { sprint_id: sprint.id, goal: '  新しい依頼を3件受ける\n' },
      target.leader,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      sprint: { id: sprint.id, status: 'active', goal: '新しい依頼を3件受ける', name: '第15回' },
    });

    const row = await sprintRow(target, sprint.id);
    expect(row).toMatchObject({ status: 'active', goal: '新しい依頼を3件受ける', started_by: target.leader.userId });
    expect(row?.started_at).not.toBeNull();
    const logs = await logsOf(target, sprint.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ entity_type: 'sprint', action: 'update' });
    expect(JSON.parse(logs[0]!.changes_json)).toEqual({
      status: ['planned', 'active'],
      goal: [null, '新しい依頼を3件受ける'],
    });
  });

  test('ゴールを書かずに始められ、変更の履歴にゴールを入れない', async () => {
    const { target } = await setup();
    const withoutGoal = await createSprint(target.organization, target.workspace.id);
    const res = await call(target, sprintStart, { sprint_id: withoutGoal.id }, target.leader);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sprint: { status: 'active', goal: null } });
    expect(JSON.parse((await logsOf(target, withoutGoal.id))[0]!.changes_json)).toEqual({
      status: ['planned', 'active'],
    });
  });

  test('空白だけのゴールは空と同じ', async () => {
    const { target } = await setup();
    const blank = await createSprint(target.organization, target.workspace.id);
    const res = await call(target, sprintStart, { sprint_id: blank.id, goal: '   ' }, target.leader);
    expect(res.status).toBe(200);
    expect((await sprintRow(target, blank.id))?.goal).toBeNull();
  });

  test('ちょうど 200 字のゴールで始められ、200 字のまま保存される', async () => {
    const { target } = await setup();
    const sprint = await createSprint(target.organization, target.workspace.id);
    const goal = 'あ'.repeat(200);
    const res = await call(target, sprintStart, { sprint_id: sprint.id, goal }, target.leader);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sprint: { status: 'active', goal } });
    expect([...((await sprintRow(target, sprint.id))?.goal ?? '')]).toHaveLength(200);
  });

  test('長すぎるゴールと見えない文字を含むゴールは 400', async () => {
    const { target } = await setup();
    const sprint = await createSprint(target.organization, target.workspace.id);
    const tooLong = await call(target, sprintStart, { sprint_id: sprint.id, goal: 'あ'.repeat(201) }, target.leader);
    expect(tooLong.status).toBe(400);
    const hidden = await call(target, sprintStart, { sprint_id: sprint.id, goal: '依頼​' }, target.leader);
    expect(hidden.status).toBe(400);
    expect((await sprintRow(target, sprint.id))?.status).toBe('planned');
  });

  test('進行中が既にあれば 409 の active_exists で、進行中は2つにならない', async () => {
    const { target } = await setup();
    await activeSprintWith(target);
    const next = await createSprint(target.organization, target.workspace.id, {
      start_on: '2026-12-01',
      end_on: '2026-12-14',
    });

    const res = await call(target, sprintStart, { sprint_id: next.id, goal: 'ゴール' }, target.leader);
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res.clone())).toBe('conflict');
    expect(await reasonOf(res)).toBe('active_exists');
    expect(await activeCount(target)).toBe(1);
    expect(await sprintRow(target, next.id)).toMatchObject({ status: 'planned', goal: null });
    expect(await logsOf(target, next.id)).toHaveLength(0);
  });

  test('同時に2つのスプリントを始めても、片方だけが通る', async () => {
    const { target } = await setup();
    const a = await createSprint(target.organization, target.workspace.id);
    const b = await createSprint(target.organization, target.workspace.id, {
      start_on: '2026-12-01',
      end_on: '2026-12-14',
    });

    const [first, second] = await Promise.all([
      call(target, sprintStart, { sprint_id: a.id }, target.leader),
      call(target, sprintStart, { sprint_id: b.id }, target.leader),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    expect(await reasonOf(loser)).toBe('active_exists');
    expect(await activeCount(target)).toBe(1);
  });

  test('同じスプリントを同時に2回始めると、片方は 409 の started', async () => {
    const { target } = await setup();
    const sprint = await createSprint(target.organization, target.workspace.id);
    const [first, second] = await Promise.all([
      call(target, sprintStart, { sprint_id: sprint.id }, target.leader),
      call(target, sprintStart, { sprint_id: sprint.id }, target.leader),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    expect(await reasonOf(loser)).toBe('started');
    expect(await logsOf(target, sprint.id)).toHaveLength(1);
  });

  test('始まっているスプリントと終了したスプリントは 409 の started', async () => {
    const { target } = await setup();
    const closed = await createSprint(target.organization, target.workspace.id, { status: 'closed' });
    const res = await call(target, sprintStart, { sprint_id: closed.id }, target.leader);
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('started');
    expect((await sprintRow(target, closed.id))?.status).toBe('closed');
  });

  test('最終日がワークスペースの今日より前なら 409 の ended で、何も変わらない。今日が最終日なら始められる', async () => {
    const { target } = await setup();
    // 今日は 2026-10-26（日本時間）。最終日が昨日
    const past = await createSprint(target.organization, target.workspace.id, {
      start_on: '2026-10-12',
      end_on: '2026-10-25',
    });
    const refused = await call(target, sprintStart, { sprint_id: past.id, goal: 'ゴール' }, target.leader);
    expect(refused.status).toBe(409);
    expect(await errorCodeOf(refused.clone())).toBe('conflict');
    expect(await reasonOf(refused)).toBe('ended');
    expect(await sprintRow(target, past.id)).toMatchObject({ status: 'planned', goal: null });
    expect(await logsOf(target, past.id)).toHaveLength(0);
    expect(await activeCount(target)).toBe(0);

    // 最終日が今日
    const lastDay = await createSprint(target.organization, target.workspace.id, {
      start_on: '2026-10-13',
      end_on: '2026-10-26',
    });
    expect((await call(target, sprintStart, { sprint_id: lastDay.id }, target.leader)).status).toBe(200);
    expect((await sprintRow(target, lastDay.id))?.status).toBe('active');
  });

  test('開始日が明日でも、開始日より前に始められる', async () => {
    const { target } = await setup();
    const future = await createSprint(target.organization, target.workspace.id, {
      start_on: '2026-10-27',
      end_on: '2026-11-09',
    });
    const res = await call(target, sprintStart, { sprint_id: future.id }, target.leader);
    expect(res.status).toBe(200);
    expect(await sprintRow(target, future.id)).toMatchObject({ status: 'active', start_on: '2026-10-27' });
  });

  test('今日はワークスペースのタイムゾーンで数える（UTC の日付とずれる時刻）', async () => {
    // 2026-10-26 20:00 UTC は、日本では 10-27 05:00（今日は 10-27）。最終日が 10-26 のスプリントは、UTC の日付なら通るが断る
    const tokyo = await setup();
    await setTimezone(tokyo.target, 'Asia/Tokyo');
    const endedInTokyo = await createSprint(tokyo.target.organization, tokyo.target.workspace.id, {
      start_on: '2026-10-13',
      end_on: '2026-10-26',
    });
    const refused = await call(
      tokyo.target,
      sprintStart,
      { sprint_id: endedInTokyo.id },
      tokyo.target.leader,
      '2026-10-26T20:00:00Z',
    );
    expect(refused.status).toBe(409);
    expect(await reasonOf(refused)).toBe('ended');

    // 2026-10-27 03:00 UTC は、ロサンゼルスでは 10-26 20:00（今日は 10-26）。最終日が 10-26 のスプリントは、UTC の日付なら断るが通る
    const la = await setup();
    await setTimezone(la.target, 'America/Los_Angeles');
    const lastDayInLa = await createSprint(la.target.organization, la.target.workspace.id, {
      start_on: '2026-10-13',
      end_on: '2026-10-26',
    });
    const started = await call(
      la.target,
      sprintStart,
      { sprint_id: lastDayInLa.id },
      la.target.leader,
      '2026-10-27T03:00:00Z',
    );
    expect(started.status).toBe(200);
  });

  test('別の組織のスプリントを、自分のワークスペースの ID と組み合わせても 404 で、何も書かない', async () => {
    const { target } = await setup();
    const stranger = await setup();
    const foreign = await createSprint(stranger.target.organization, stranger.target.workspace.id);
    const res = await call(target, sprintStart, { sprint_id: foreign.id, goal: 'ゴール' }, target.leader);
    expect(res.status).toBe(404);
    expect(await sprintRow(stranger.target, foreign.id)).toMatchObject({ status: 'planned', goal: null });
    expect(await logsOf(stranger.target, foreign.id)).toHaveLength(0);
    expect(await activeCount(target)).toBe(0);

    // 同じ組織の別のワークスペースのスプリントも同じ
    const sibling = await createSprint(target.organization, target.otherWorkspace.id);
    expect((await call(target, sprintStart, { sprint_id: sibling.id }, target.leader)).status).toBe(404);
    expect((await sprintRow(target, sibling.id))?.status).toBe('planned');
  });

  test('削除したスプリントと無い ID は 404、メンバーは 403、閉じたワークスペースは 409', async () => {
    const { target } = await setup();
    const deleted = await createSprint(target.organization, target.workspace.id, {
      deleted_at: '2026-10-21T00:00:00.000Z',
    });
    expect((await call(target, sprintStart, { sprint_id: deleted.id }, target.leader)).status).toBe(404);
    expect(
      (await call(target, sprintStart, { sprint_id: '019a0000-0000-7000-8000-00000000ffff' }, target.leader)).status,
    ).toBe(404);

    const planned = await createSprint(target.organization, target.workspace.id, {
      start_on: '2026-12-01',
      end_on: '2026-12-14',
    });
    expect((await call(target, sprintStart, { sprint_id: planned.id }, target.member)).status).toBe(403);
    expect((await sprintRow(target, planned.id))?.status).toBe('planned');

    const closedTarget = await createTarget({ closed: true });
    const closedSprint = await createSprint(closedTarget.organization, closedTarget.workspace.id);
    const closedRes = await call(closedTarget, sprintStart, { sprint_id: closedSprint.id }, closedTarget.leader);
    expect(closedRes.status).toBe(409);
    expect(await errorCodeOf(closedRes)).toBe('workspace_closed');
  });
});

describe('sprint-board', () => {
  test('受信箱のタスクはボードに出ず、バックログへ移してスプリントに入れた後は出る', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const existing = await card(target, sprint.id, board.first.id, 'a0');
    const inbox = await createTask(target.organization, target.workspace.id, target.member.userId!, {
      tray: 'inbox',
      is_imported: 1,
      created_by: null,
    });
    const readCards = async () => {
      const res = await call(target, sprintBoard, {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as { sprint: { id: string }; columns: { tasks: { id: string }[] }[] };
      expect(body.sprint.id).toBe(sprint.id);
      return body.columns.flatMap((column) => column.tasks).map((task) => task.id);
    };

    expect(await readCards()).toEqual([existing.id]);
    const rejected = await call(target, sprintTaskAdd, { sprint_id: sprint.id, task_ids: [inbox.id] });
    expect(rejected.status).toBe(404);
    expect(await errorCodeOf(rejected)).toBe('not_found');
    expect(await readCards()).toEqual([existing.id]);

    expect((await call(target, inboxToBacklog, { items: [{ task_id: inbox.id }] })).status).toBe(200);
    expect(await readCards()).toEqual([existing.id]);
    expect((await call(target, sprintTaskAdd, { sprint_id: sprint.id, task_ids: [inbox.id] })).status).toBe(200);
    expect(await readCards()).toEqual([existing.id, inbox.id]);
  });

  test('進行中のスプリントが無ければ sprint は null で列は空', async () => {
    const { target } = await setup();
    await createSprint(target.organization, target.workspace.id);
    const res = await call(target, sprintBoard, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sprint: null, columns: [] });
  });

  test.each(['story', 'bug', 'task'] as const)(
    '%s の題をカードに添え、列を完了の列が最後になる順に並べ、カードを列の中の並びで返し、完了したカードは完了の列に置く',
    async (issue_type) => {
      const { target, board } = await setup();
      const sprint = await activeSprintWith(target, { goal: '依頼を3件受ける' });
      const story = await createStory(target.organization, target.workspace.id, target.member.userId!, {
        title: '見積もりの整理',
        issue_type,
      });
      await card(target, sprint.id, board.first.id, 'a1', { title: '二番目', story_id: story.id, points: 3 });
      await card(target, sprint.id, board.first.id, 'a0', { title: '先頭' });
      await card(target, sprint.id, board.second.id, 'a0', {
        title: '遂行中の札',
        assignee_user_id: target.member.userId,
      });
      await card(target, sprint.id, board.done.id, 'a0', {
        title: '終えた札',
        completed_at: '2026-10-21T00:00:00.000Z',
      });
      // 別のスプリントと削除したタスクは出ない
      const other = await createSprint(target.organization, target.workspace.id, {
        start_on: '2026-12-01',
        end_on: '2026-12-14',
      });
      await card(target, other.id, board.first.id, 'a0', { title: '先のスプリントの札' });
      await card(target, sprint.id, board.first.id, 'a2', {
        title: '消した札',
        deleted_at: '2026-10-21T00:00:00.000Z',
      });

      const res = await call(target, sprintBoard, {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        sprint: { id: string; goal: string };
        columns: {
          name: string | null;
          is_done: boolean;
          tasks: { title: string; story: unknown; assignee: unknown }[];
        }[];
      };
      expect(body.sprint).toMatchObject({ id: sprint.id, goal: '依頼を3件受ける', status: 'active' });
      expect(body.columns.map((column) => [column.name, column.is_done])).toEqual([
        ['出発前', false],
        ['遂行中', false],
        [null, true],
      ]);
      expect(body.columns.map((column) => column.tasks.map((task) => task.title))).toEqual([
        ['先頭', '二番目'],
        ['遂行中の札'],
        ['終えた札'],
      ]);
      expect(body.columns[0]!.tasks[1]!.story).toEqual({ id: story.id, title: '見積もりの整理', issue_type });
      expect(body.columns[1]!.tasks[0]!.assignee).toMatchObject({ id: target.member.userId });
    },
  );

  test('カードに期日とリポジトリの名前を添え、削除したリポジトリは添えない。週の始まりも返す', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const repository = await createRepository(target.organization, target.workspace.id, { name: 'point-api' });
    const deleted = await createRepository(target.organization, target.workspace.id, {
      name: '消したリポジトリ',
      position: 'a1',
      deleted_at: '2026-10-21T00:00:00.000Z',
    });
    await card(target, sprint.id, board.first.id, 'a0', {
      title: '期日つき',
      due_on: '2026-10-30',
      repository_id: repository.id,
    });
    await card(target, sprint.id, board.first.id, 'a1', { title: '消したリポジトリ', repository_id: deleted.id });

    const body = (await (await call(target, sprintBoard, {})).json()) as {
      week_start: number;
      columns: { tasks: { title: string; due_on: string | null; repository: { name: string } | null }[] }[];
    };
    expect(body.week_start).toBe(1);
    expect(body.columns[0]!.tasks).toMatchObject([
      { title: '期日つき', due_on: '2026-10-30', repository: { name: 'point-api' } },
      { title: '消したリポジトリ', due_on: null, repository: null },
    ]);
  });

  test('カードに親のエピックと、引き継ぎを解いた区分（エピック、ストーリー、タスク自身の順）を添え、削除したものは添えない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const userId = target.member.userId!;
    const ws = target.workspace.id;
    const maintenance = await createCategory(target.organization, ws, { name: '保守' });
    const build = await createCategory(target.organization, ws, { name: '開発', position: 'a1' });
    const removed = await createCategory(target.organization, ws, {
      name: '消した区分',
      position: 'a2',
      deleted_at: '2026-10-21T00:00:00.000Z',
    });
    const epic = await createEpic(target.organization, ws, userId, {
      title: '会員の窓口',
      category_id: maintenance.id,
    });
    const deletedEpic = await createEpic(target.organization, ws, userId, {
      title: '消したエピック',
      // 削除したエピックの区分は引き継がない（task-detail と違う。docs/data-model.md の sprint-board）
      category_id: maintenance.id,
      deleted_at: '2026-10-21T00:00:00.000Z',
    });
    const underEpic = await createStory(target.organization, ws, userId, { title: '窓口の話', epic_id: epic.id });
    const rootStory = await createStory(target.organization, ws, userId, {
      title: '親なしの話',
      category_id: build.id,
    });
    const orphan = await createStory(target.organization, ws, userId, {
      title: '消えた親の話',
      epic_id: deletedEpic.id,
    });
    await card(target, sprint.id, board.first.id, 'a0', { title: 'エピックの下', story_id: underEpic.id });
    await card(target, sprint.id, board.first.id, 'a1', { title: '親なしの話の下', story_id: rootStory.id });
    await card(target, sprint.id, board.first.id, 'a2', { title: '消えた親の下', story_id: orphan.id });
    await card(target, sprint.id, board.first.id, 'a3', { title: '自分の区分', category_id: build.id });
    await card(target, sprint.id, board.first.id, 'a4', { title: '消した区分', category_id: removed.id });
    await card(target, sprint.id, board.first.id, 'a5', { title: '区分なし' });

    const body = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { tasks: { title: string; epic: unknown; category: unknown }[] }[];
    };
    expect(body.columns[0]!.tasks.map(({ title, epic, category }) => ({ title, epic, category }))).toEqual([
      {
        title: 'エピックの下',
        epic: { id: epic.id, title: '会員の窓口' },
        category: { id: maintenance.id, name: '保守' },
      },
      { title: '親なしの話の下', epic: null, category: { id: build.id, name: '開発' } },
      { title: '消えた親の下', epic: null, category: null },
      { title: '自分の区分', epic: null, category: { id: build.id, name: '開発' } },
      { title: '消した区分', epic: null, category: null },
      { title: '区分なし', epic: null, category: null },
    ]);
  });

  test('区分はエピック、ストーリー、タスク自身の順に引き継ぎ、親のあるカードは自身の区分を使わない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const userId = target.member.userId!;
    const ws = target.workspace.id;
    const [a, b, c] = [
      await createCategory(target.organization, ws, { name: '甲', position: 'a0' }),
      await createCategory(target.organization, ws, { name: '乙', position: 'a1' }),
      await createCategory(target.organization, ws, { name: '丙', position: 'a2' }),
    ];
    const epic = await createEpic(target.organization, ws, userId, { category_id: a.id });
    // 製品の道ではエピックの下のストーリーは区分を持たないが、持っていてもエピックの区分が先に来る
    const underEpic = await createStory(target.organization, ws, userId, { epic_id: epic.id, category_id: b.id });
    const rootStory = await createStory(target.organization, ws, userId, { category_id: b.id });
    const bareStory = await createStory(target.organization, ws, userId);
    await card(target, sprint.id, board.first.id, 'a0', { title: '三段', story_id: underEpic.id, category_id: c.id });
    await card(target, sprint.id, board.first.id, 'a1', { title: '二段', story_id: rootStory.id, category_id: c.id });
    await card(target, sprint.id, board.first.id, 'a2', { title: '親だけ', story_id: bareStory.id, category_id: c.id });

    const body = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { tasks: { title: string; category: { name: string } | null }[] }[];
    };
    expect(body.columns[0]!.tasks.map(({ title, category }) => [title, category?.name ?? null])).toEqual([
      ['三段', '甲'],
      ['二段', '乙'],
      ['親だけ', null],
    ]);
  });

  test('別のワークスペースと別の組織のエピックと区分は、指していてもカードに添えない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const userId = target.member.userId!;
    const ws = target.workspace.id;
    const elsewhere = target.otherWorkspace.id;
    const outsider = await createTarget();
    const otherEpic = await createEpic(target.organization, elsewhere, userId, { title: '隣のエピック' });
    const otherCategory = await createCategory(target.organization, elsewhere, { name: '隣の区分' });
    const foreignEpic = await createEpic(outsider.organization, outsider.workspace.id, outsider.member.userId!, {
      title: '外のエピック',
    });
    const foreignCategory = await createCategory(outsider.organization, outsider.workspace.id, { name: '外の区分' });
    const toNeighbor = await createStory(target.organization, ws, userId, { epic_id: otherEpic.id });
    const toForeign = await createStory(target.organization, ws, userId, { epic_id: foreignEpic.id });
    await card(target, sprint.id, board.first.id, 'a0', { title: '隣', story_id: toNeighbor.id });
    await card(target, sprint.id, board.first.id, 'a1', { title: '外', story_id: toForeign.id });
    await card(target, sprint.id, board.first.id, 'a2', { title: '隣の区分', category_id: otherCategory.id });
    await card(target, sprint.id, board.first.id, 'a3', { title: '外の区分', category_id: foreignCategory.id });

    const body = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { tasks: { title: string; epic: unknown; category: unknown }[] }[];
    };
    expect(body.columns[0]!.tasks.map(({ title, epic, category }) => ({ title, epic, category }))).toEqual([
      { title: '隣', epic: null, category: null },
      { title: '外', epic: null, category: null },
      { title: '隣の区分', epic: null, category: null },
      { title: '外の区分', epic: null, category: null },
    ]);
  });

  test('can_delete は task-detail と同じ判定。作った人とリーダー（管理者を含む）だけが真で、取り込んだカードは偽。完了したカードも同じ', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const mine = await card(target, sprint.id, board.first.id, 'a0', { title: '自分の札' });
    const others = await card(target, sprint.id, board.first.id, 'a1', {
      title: '管理者の札',
      created_by: target.admin.userId!,
    });
    const imported = await card(target, sprint.id, board.first.id, 'a2', { title: '取り込んだ札', is_imported: 1 });
    const done = await card(target, sprint.id, board.first.id, 'a3', {
      title: '終えた札',
      completed_at: '2026-10-20T00:00:00.000Z',
    });

    const canDeleteBy = async (person: Person) => {
      const body = (await (await call(target, sprintBoard, {}, person)).json()) as {
        columns: { tasks: { id: string; can_delete: boolean }[] }[];
      };
      return Object.fromEntries(body.columns.flatMap((column) => column.tasks).map((row) => [row.id, row.can_delete]));
    };
    expect(await canDeleteBy(target.member)).toEqual({
      [mine.id]: true,
      [others.id]: false,
      [imported.id]: false,
      [done.id]: true,
    });
    for (const person of [target.leader, target.admin]) {
      expect(await canDeleteBy(person)).toEqual({
        [mine.id]: true,
        [others.id]: true,
        [imported.id]: false,
        [done.id]: true,
      });
    }
  });

  test('is_imported は取り込んだカードだけが真（カードの題の鉛筆を押せなくする）', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const plain = await card(target, sprint.id, board.first.id, 'a0', { title: '手で作った札' });
    const imported = await card(target, sprint.id, board.first.id, 'a1', { title: '取り込んだ札', is_imported: 1 });

    const body = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { tasks: { id: string; is_imported: boolean }[] }[];
    };
    expect(
      Object.fromEntries(body.columns.flatMap((column) => column.tasks).map((row) => [row.id, row.is_imported])),
    ).toEqual({ [plain.id]: false, [imported.id]: true });
  });

  test('task-complete で完了にしたカードは完了の列に出る', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.first.id, 'a0', { title: '終わらせる札', points: 2 });

    expect((await call(target, taskComplete, { task_id: task.id })).status).toBe(200);
    const body = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { is_done: boolean; tasks: { title: string; completed_at: string | null }[] }[];
    };
    expect(body.columns[0]!.tasks).toEqual([]);
    expect(body.columns[2]!.tasks[0]).toMatchObject({ title: '終わらせる札' });
    expect(body.columns[2]!.tasks[0]!.completed_at).not.toBeNull();
  });
});

describe('task-column-move', () => {
  test('隣の列の末尾へ移し、列の移動を {"column": [前, 後]} で履歴に残す', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const moving = await card(target, sprint.id, board.first.id, 'a0', { title: '動かす' });
    await card(target, sprint.id, board.second.id, 'a0', { title: '先にいる' });

    const res = await call(target, taskColumnMove, { task_id: moving.id, column_id: board.second.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ task_id: moving.id, column_id: board.second.id });
    expect(await positionsIn(target, sprint.id, board.second.id)).toEqual(['先にいる', '動かす']);
    expect(await positionsIn(target, sprint.id, board.first.id)).toEqual([]);

    const logs = await logsOf(target, moving.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ entity_type: 'task', action: 'update', actor_user_id: target.member.userId });
    expect(JSON.parse(logs[0]!.changes_json)).toEqual({
      column: [
        { id: board.first.id, name: '出発前' },
        { id: board.second.id, name: '遂行中' },
      ],
    });
  });

  test('移す先の列の先頭と、指したカードの直後に置ける', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const moving = await card(target, sprint.id, board.first.id, 'a0', { title: '動かす' });
    const one = await card(target, sprint.id, board.second.id, 'a0', { title: '一' });
    await card(target, sprint.id, board.second.id, 'a1', { title: '二' });

    expect(
      (await call(target, taskColumnMove, { task_id: moving.id, column_id: board.second.id, after_task_id: null }))
        .status,
    ).toBe(200);
    expect(await positionsIn(target, sprint.id, board.second.id)).toEqual(['動かす', '一', '二']);

    expect(
      (await call(target, taskColumnMove, { task_id: moving.id, column_id: board.second.id, after_task_id: one.id }))
        .status,
    ).toBe(200);
    expect(await positionsIn(target, sprint.id, board.second.id)).toEqual(['一', '動かす', '二']);
  });

  test('列の中の並べ替えは位置だけを変え、履歴を残さない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const a = await card(target, sprint.id, board.first.id, 'a0', { title: 'A' });
    const b = await card(target, sprint.id, board.first.id, 'a1', { title: 'B' });
    await card(target, sprint.id, board.first.id, 'a2', { title: 'C' });

    expect(
      (await call(target, taskColumnMove, { task_id: a.id, column_id: board.first.id, after_task_id: b.id })).status,
    ).toBe(200);
    expect(await positionsIn(target, sprint.id, board.first.id)).toEqual(['B', 'A', 'C']);
    expect(await logsOf(target, a.id)).toHaveLength(0);

    expect((await call(target, taskColumnMove, { task_id: a.id, column_id: board.first.id })).status).toBe(200);
    expect(await positionsIn(target, sprint.id, board.first.id)).toEqual(['B', 'C', 'A']);
    expect(
      (await call(target, taskColumnMove, { task_id: a.id, column_id: board.first.id, after_task_id: null })).status,
    ).toBe(200);
    expect(await positionsIn(target, sprint.id, board.first.id)).toEqual(['A', 'B', 'C']);
  });

  test('直前のカードと同じ位置のカードがいても、移すカードの直後に並ぶ', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const moving = await card(target, sprint.id, board.first.id, 'a0', { title: '動かす' });
    const tieA = await card(target, sprint.id, board.second.id, 'a0', { title: '同時A' });
    const tieB = await card(target, sprint.id, board.second.id, 'a0', { title: '同時B' });
    await card(target, sprint.id, board.second.id, 'a1', { title: '次' });
    // 同じ位置のカードは id の順に並ぶ。id が小さい方を直前に指す
    const [earlier, later] = tieA.id < tieB.id ? [tieA, tieB] : [tieB, tieA];

    const res = await call(target, taskColumnMove, {
      task_id: moving.id,
      column_id: board.second.id,
      after_task_id: earlier.id,
    });
    expect(res.status).toBe(200);
    expect(await positionsIn(target, sprint.id, board.second.id)).toEqual([earlier.title, '動かす', later.title, '次']);
  });

  test('完了の列へは移せず、409 の done_column で何も変わらない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.first.id, 'a0');

    const res = await call(target, taskColumnMove, { task_id: task.id, column_id: board.done.id });
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res.clone())).toBe('conflict');
    expect(await reasonOf(res)).toBe('done_column');
    const db = orgDb(env, target.organization.verified);
    const row = await db.first(db.statement((q) => q.selectFrom('tasks').selectAll().where('id', '=', task.id)));
    expect(row).toMatchObject({ column_id: board.first.id, column_position: 'a0', completed_at: null });
    expect(await logsOf(target, task.id)).toHaveLength(0);
  });

  test('完了したカードは動かせない（409 の task_completed）', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.done.id, 'a0', { completed_at: '2026-10-21T00:00:00.000Z' });
    const res = await call(target, taskColumnMove, { task_id: task.id, column_id: board.first.id });
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('task_completed');
  });

  test('進行中でないスプリントのカードは 409 の not_active、スプリントに入っていないタスクは 404', async () => {
    const { target, board } = await setup();
    const planned = await createSprint(target.organization, target.workspace.id);
    const inPlanned = await card(target, planned.id, board.first.id, 'a0');
    const res = await call(target, taskColumnMove, { task_id: inPlanned.id, column_id: board.second.id });
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('not_active');

    const loose = await createTask(target.organization, target.workspace.id, target.member.userId!);
    expect((await call(target, taskColumnMove, { task_id: loose.id, column_id: board.second.id })).status).toBe(404);
  });

  test('無い列と削除した列は 404、直前のカードが移す先の列に無いか自分自身なら 404 と 400', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.first.id, 'a0');
    const elsewhere = await card(target, sprint.id, board.first.id, 'a1');
    const gone = await createBoardColumn(target.organization, target.workspace.id, {
      name: '消えた列',
      deleted_at: '2026-10-21T00:00:00.000Z',
    });

    expect((await call(target, taskColumnMove, { task_id: task.id, column_id: gone.id })).status).toBe(404);
    expect(
      (await call(target, taskColumnMove, { task_id: task.id, column_id: '019a0000-0000-7000-8000-00000000ffff' }))
        .status,
    ).toBe(404);
    expect(
      (
        await call(target, taskColumnMove, {
          task_id: task.id,
          column_id: board.second.id,
          after_task_id: elsewhere.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(target, taskColumnMove, { task_id: task.id, column_id: board.second.id, after_task_id: task.id }))
        .status,
    ).toBe(400);
    expect(await positionsIn(target, sprint.id, board.first.id)).toHaveLength(2);
  });

  test('同じ組織の別のワークスペースの列、タスク、直前のカードは指せない（404）', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.first.id, 'a0');
    const other = target.otherWorkspace.id;
    const foreignColumn = await createBoardColumn(target.organization, other, { name: '別の列' });
    const foreignSprint = await createSprint(target.organization, other, { status: 'active' });
    const foreignTask = await createTask(target.organization, other, target.admin.userId!, {
      sprint_id: foreignSprint.id,
      column_id: foreignColumn.id,
      column_position: 'a0',
    });
    // 別のワークスペースの列
    expect((await call(target, taskColumnMove, { task_id: task.id, column_id: foreignColumn.id })).status).toBe(404);
    // 別のワークスペースのタスク（自分のワークスペースの列を指しても動かせない）
    expect((await call(target, taskColumnMove, { task_id: foreignTask.id, column_id: board.second.id })).status).toBe(
      404,
    );
    // 別のワークスペースのタスクを直前のカードに指す
    expect(
      (
        await call(target, taskColumnMove, {
          task_id: task.id,
          column_id: board.second.id,
          after_task_id: foreignTask.id,
        })
      ).status,
    ).toBe(404);
    expect(await positionsIn(target, sprint.id, board.first.id)).toHaveLength(1);
  });

  test('別の組織のタスク、列、直前のカードを、自分のワークスペースの ID と組み合わせても 404 で、何も書かない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.first.id, 'a0');
    const stranger = await setup();
    const strangerSprint = await activeSprintWith(stranger.target);
    const strangerTask = await card(stranger.target, strangerSprint.id, stranger.board.first.id, 'a0');

    const mine = { task_id: task.id, column_id: board.second.id };
    expect((await call(target, taskColumnMove, { ...mine, task_id: strangerTask.id })).status).toBe(404);
    expect((await call(target, taskColumnMove, { ...mine, column_id: stranger.board.second.id })).status).toBe(404);
    expect((await call(target, taskColumnMove, { ...mine, after_task_id: strangerTask.id })).status).toBe(404);
    expect(await positionsIn(target, sprint.id, board.first.id)).toEqual([task.title]);
    expect(await logsOf(target, task.id)).toHaveLength(0);
    expect(await logsOf(stranger.target, strangerTask.id)).toHaveLength(0);
    expect(await positionsIn(stranger.target, strangerSprint.id, stranger.board.first.id)).toHaveLength(1);
  });

  test('削除した列を指すカードは先頭の列に出ていて、その直後へ移せる', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const gone = await createBoardColumn(target.organization, target.workspace.id, {
      name: '消えた列',
      position: 'a5',
      deleted_at: '2026-10-21T00:00:00.000Z',
    });
    const orphan = await card(target, sprint.id, gone.id, 'a0', { title: '取り残し' });
    const first = await card(target, sprint.id, board.first.id, 'a1', { title: '先頭の列の札' });
    const moving = await card(target, sprint.id, board.second.id, 'a0', { title: '動かす' });

    // 画面は取り残されたカードを先頭の列に出す
    const shown = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { id: string; tasks: { title: string }[] }[];
    };
    expect(shown.columns[0]!.tasks.map((task) => task.title)).toEqual(['取り残し', '先頭の列の札']);

    // 取り残されたカードの直後へ動かせる（先頭の列の並びに、取り残されたカードも数える）
    const res = await call(target, taskColumnMove, {
      task_id: moving.id,
      column_id: board.first.id,
      after_task_id: orphan.id,
    });
    expect(res.status).toBe(200);
    const after = (await (await call(target, sprintBoard, {})).json()) as {
      columns: { id: string; tasks: { title: string }[] }[];
    };
    expect(after.columns[0]!.tasks.map((task) => task.title)).toEqual(['取り残し', '動かす', first.title]);
  });

  // 要求 A が読み終えた直後に、要求 B が先に通る。2つの要求の時刻はそろえる（updated_at が同じ値になる）。
  // 処理を直に呼ぶ A の db の first は、移すカード、移す先の列、位置を決める隣のカードの順に3回読む
  async function raceMove(
    target: Target,
    cardId: string,
    mine: { column_id: string; after_task_id?: string | null },
    winnerBody: { column_id: string; after_task_id?: string | null },
  ) {
    setFixedNow(new Date('2026-10-26T01:00:00.000Z'));
    return handleWithRace(
      target,
      taskColumnMoveOperation,
      { task_id: cardId, ...mine },
      {
        method: 'first',
        nth: 3,
        run: async () => {
          const winner = await call(target, taskColumnMove, { task_id: cardId, ...winnerBody }, target.leader);
          expect(winner.status).toBe(200);
        },
      },
      target.member,
    );
  }

  test('同じ移動の要求が同時に2回届くと（二重送信）、2つ目は書かずに成功を返し、履歴は1行だけ', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const moving = await card(target, sprint.id, board.first.id, 'a0', { title: '二重に送る札' });
    await card(target, sprint.id, board.second.id, 'a0', { title: '先にいる札' });

    const second = await raceMove(target, moving.id, { column_id: board.second.id }, { column_id: board.second.id });
    expect(second).toEqual({ task_id: moving.id, column_id: board.second.id });
    expect(await positionsIn(target, sprint.id, board.second.id)).toEqual(['先にいる札', '二重に送る札']);
    const logs = await logsOf(target, moving.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actor_user_id: target.leader.userId });
  });

  test('先の要求が違う先へ移していたら、書く文が負けて 409 の changed で、履歴も振り直しも書かない', async () => {
    const { target, board } = await setup();
    const third = await createBoardColumn(target.organization, target.workspace.id, { name: '査定中', position: 'a2' });
    const sprint = await activeSprintWith(target);
    const moving = await card(target, sprint.id, board.first.id, 'a0', { title: '取り合う札' });
    await card(target, sprint.id, third.id, 'a0', { title: '三列目の札' });

    const loser = raceMove(target, moving.id, { column_id: third.id }, { column_id: board.second.id });
    await expect(loser).rejects.toMatchObject({ status: 409, details: { reason: 'changed' } });
    // カードは先に通った要求の列にいて、三列目の札の位置は変わらず、履歴は先に通った要求の1行だけ
    expect(await positionsIn(target, sprint.id, board.second.id)).toEqual(['取り合う札']);
    expect(await positionsIn(target, sprint.id, third.id)).toEqual(['三列目の札']);
    const logs = await logsOf(target, moving.id);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!.changes_json).column[1]).toMatchObject({ id: board.second.id });
  });

  test('同じ位置のカードが 40 枚を超えると、振り直さず 409 の ties で何も書かない', async () => {
    const { target, board } = await setup();
    const sprint = await activeSprintWith(target);
    const moving = await card(target, sprint.id, board.first.id, 'a0', { title: '動かす札' });
    const ties = [];
    for (let i = 0; i < 42; i++) ties.push(await card(target, sprint.id, board.second.id, 'a0', { title: `同時${i}` }));
    const earliest = ties.map((row) => row.id).sort()[0]!;

    const res = await call(target, taskColumnMove, {
      task_id: moving.id,
      column_id: board.second.id,
      after_task_id: earliest,
    });
    expect(res.status).toBe(409);
    expect(await reasonOf(res)).toBe('ties');
    expect(await positionsIn(target, sprint.id, board.first.id)).toEqual(['動かす札']);
    expect(await logsOf(target, moving.id)).toHaveLength(0);
  });

  test('閉じたワークスペースは 409 の workspace_closed', async () => {
    const target = await createTarget({ closed: true });
    const board = await createBoard(target);
    const sprint = await activeSprintWith(target);
    const task = await card(target, sprint.id, board.first.id, 'a0');
    const res = await call(target, taskColumnMove, { task_id: task.id, column_id: board.second.id });
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('workspace_closed');
  });
});
