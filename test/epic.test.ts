// エピックの作成、読み取り、変更の振る舞い。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { setFixedNow } from '../src/shared/clock.ts';
import { epicCreate, epicGet, epicUpdate } from '../src/shared/operations/epic/index.ts';
import { backlogTree } from '../src/shared/operations/task/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb, verifyWorkspace } from '../src/server/db/index.ts';
import { envWithD1Hooks } from '../src/server/db/testing.ts';
import { epicUpdateOperation } from '../src/server/operations/epic.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { MAX_TIES } from '../src/server/operations/move-position.ts';
import { createCategory, createEpic } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, testEnv, type Person, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

type EpicBody = {
  epic: { id: string; title: string; body_md: string | null; due_on: string | null; link_url: string | null };
};

function create(
  target: Target,
  body: Record<string, unknown>,
  person: Person = target.member,
  requestEnv: Env = testEnv,
) {
  return post(app, epicCreate, {
    slug: target.slug,
    token: person.token,
    env: requestEnv,
    body: { workspace_id: target.workspace.id, ...body },
  });
}

function update(
  target: Target,
  epicId: string,
  body: Record<string, unknown>,
  person: Person = target.member,
  requestEnv?: Env,
) {
  return post(app, epicUpdate, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, epic_id: epicId, ...body },
    ...(requestEnv === undefined ? {} : { env: requestEnv }),
  });
}

// 開発用の時計（DEV_NOW）を置いた環境（ループバックの公開 URL のときだけ使える。src/server/dev-clock.ts）
const FROZEN_ISO = '2026-10-26T01:00:00.000Z';
function frozenEnv(devNow: string): Env {
  return Object.assign({}, testEnv, { PUBLIC_ORIGIN: 'http://localhost:8787', DEV_NOW: devNow });
}

function get(target: Target, epicId: string, person: Person = target.member) {
  return post(app, epicGet, {
    slug: target.slug,
    token: person.token,
    body: { workspace_id: target.workspace.id, epic_id: epicId },
  });
}

async function rowOf(target: Target, epicId: string) {
  const db = orgDb(env, target.organization.verified);
  return db.first(
    db.statement((q) =>
      q.selectFrom('epics').selectAll().where('id', '=', epicId).where('workspace_id', '=', target.workspace.id),
    ),
  );
}

async function logsOf(target: Target, epicId: string) {
  const db = orgDb(env, target.organization.verified);
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .selectAll()
        .where('entity_type', '=', 'epic')
        .where('entity_id', '=', epicId)
        .where('organization_id', '=', target.organization.id)
        .orderBy('created_at'),
    ),
  );
}

function seeded(target: Target) {
  return createEpic(target.organization, target.workspace.id, target.admin.userId!, {
    title: '元のタイトル',
    body_md: '元の本文',
    due_on: '2026-10-30',
    link_url: 'https://example.com/old',
  });
}

describe('epic-create', () => {
  test('読んだ同位置の並びが別の作成で変わったら 409 を返す', async () => {
    const target = await createTarget();
    const seed = (position: string) =>
      createEpic(target.organization, target.workspace.id, target.admin.userId!, { position });
    const [a, b, c] = [(await seed('a0')).id, (await seed('a0')).id, (await seed('a0')).id].sort();
    const tail = await seed('a1');
    let insertedId: string | undefined;
    const requestEnv = envWithD1Hooks(testEnv, {
      afterBatch: async (sqls) => {
        if (!sqls[0]?.startsWith('select "epics"."id", "epics"."position" from "epics"')) return;
        const result = await create(target, { title: '先に書く行', after_epic_id: b });
        expect(result.status).toBe(200);
        insertedId = epicCreate.output.parse(await result.json()).epic.id;
      },
    });

    const result = await create(target, { title: '後から書く行', after_epic_id: a }, target.member, requestEnv);
    expect(insertedId).toBeDefined();
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'changed' } } });
    const response = await post(app, backlogTree, {
      slug: target.slug,
      token: target.member.token,
      body: { workspace_id: target.workspace.id },
    });
    const tree = backlogTree.output.parse(await response.json());
    expect(tree.epics.map((row) => row.id)).toEqual([a, b, insertedId, c, tail.id]);
  });

  test('先頭、同じ位置が続く行の直後、末尾へ作る', async () => {
    const target = await createTarget();
    const seed = (position: string) =>
      createEpic(target.organization, target.workspace.id, target.admin.userId!, { position });
    const ties = [(await seed('a0')).id, (await seed('a0')).id].sort();
    const tail = await seed('a1');

    const ids: string[] = [];
    for (const after_epic_id of [null, ties[0], undefined]) {
      const result = await create(target, { title: '追加するエピック', after_epic_id });
      expect(result.status).toBe(200);
      ids.push(epicCreate.output.parse(await result.json()).epic.id);
    }
    const response = await post(app, backlogTree, {
      slug: target.slug,
      token: target.member.token,
      body: { workspace_id: target.workspace.id },
    });
    expect(response.status).toBe(200);
    const { epics } = backlogTree.output.parse(await response.json());
    expect(epics.map((row) => row.id)).toEqual([ids[0], ties[0], ids[1], ties[1], tail.id, ids[2]]);
  });

  test('並びの外や削除済みの行を指すと 404 で課題も履歴も増えない', async () => {
    const target = await createTarget();
    const foreign = await createTarget();
    const seed = (overrides: Parameters<typeof createEpic>[3]) =>
      createEpic(target.organization, target.workspace.id, target.admin.userId!, overrides);
    const deleted = await seed({ deleted_at: FROZEN_ISO });
    const otherWorkspace = await createEpic(target.organization, target.otherWorkspace.id, target.admin.userId!);
    const otherOrganization = await createEpic(foreign.organization, foreign.workspace.id, foreign.admin.userId!);
    for (const id of [deleted.id, otherWorkspace.id, otherOrganization.id]) {
      const result = await create(target, { title: '追加', after_epic_id: id });
      expect(result.status).toBe(404);
      expect(await errorCodeOf(result)).toBe('not_found');
    }

    const db = orgDb(env, target.organization.verified);
    const [rows, logs] = await db.batch([
      db.statement((q) =>
        q.selectFrom('epics').select(['id', 'position']).where('workspace_id', '=', target.workspace.id),
      ),
      db.statement((q) =>
        q
          .selectFrom('change_logs')
          .select('id')
          .where('workspace_id', '=', target.workspace.id)
          .where('organization_id', '=', target.organization.id)
          .where('entity_type', '=', 'epic'),
      ),
    ]);
    expect(rows.rows.map((row) => row.id).sort()).toEqual([deleted.id]);
    expect(logs.rows).toEqual([]);
  });

  test.each([
    ['位置を変える', { position: 'a2' }, 409, 'conflict'],
    ['削除する', { deleted_at: FROZEN_ISO }, 404, 'not_found'],
  ])('直前の行を読んだ後で別の要求が%sと、作成・履歴・振り直しを書かない', async (_name, change, status, code) => {
    const target = await createTarget();
    const seed = () => createEpic(target.organization, target.workspace.id, target.admin.userId!);
    const [after, tied] = [await seed(), await seed()].sort((a, b) => a.id.localeCompare(b.id));
    const db = orgDb(env, target.organization.verified);
    let raced = false;
    const requestEnv = envWithD1Hooks(testEnv, {
      afterQuery: async (sql) => {
        if (
          raced ||
          !sql.startsWith('select "epics"."id", "epics"."position" from "epics"') ||
          sql.includes('order by')
        )
          return;
        raced = true;
        await db.run(
          db.statement((q) =>
            q
              .updateTable('epics')
              .set(change)
              .where('id', '=', after!.id)
              .where('workspace_id', '=', target.workspace.id),
          ),
        );
      },
    });
    const result = await create(target, { title: '追加', after_epic_id: after!.id }, target.member, requestEnv);
    expect(raced).toBe(true);
    expect(result.status).toBe(status);
    expect(await result.json()).toMatchObject({
      error: status === 409 ? { code, details: { reason: 'changed' } } : { code },
    });

    const [rows, logs] = await db.batch([
      db.statement((q) =>
        q.selectFrom('epics').select(['id', 'position']).where('workspace_id', '=', target.workspace.id),
      ),
      db.statement((q) =>
        q
          .selectFrom('change_logs')
          .select('id')
          .where('workspace_id', '=', target.workspace.id)
          .where('organization_id', '=', target.organization.id)
          .where('entity_type', '=', 'epic'),
      ),
    ]);
    expect(rows.rows.map((row) => row.id).sort()).toEqual([after!.id, tied!.id].sort());
    expect(rows.rows.find((row) => row.id === tied!.id)?.position).toBe('a0');
    expect(logs.rows).toEqual([]);
  });

  test('直前の行を指しても、閉じたワークスペースには作れない', async () => {
    const target = await createTarget({ closed: true });
    const after = await createEpic(target.organization, target.workspace.id, target.admin.userId!);
    for (const after_epic_id of [after.id, null]) {
      const result = await create(target, { title: '追加', after_epic_id }, target.admin);
      expect(result.status).toBe(409);
      expect(await errorCodeOf(result)).toBe('workspace_closed');
    }
  });

  test('同じ位置が上限を超えると 409 の ties を返す', async () => {
    const target = await createTarget();
    const ids: string[] = [];
    for (let index = 0; index < MAX_TIES + 2; index++) {
      ids.push((await createEpic(target.organization, target.workspace.id, target.admin.userId!)).id);
    }
    const result = await create(target, { title: '追加', after_epic_id: ids.sort()[0] });
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'ties' } } });
  });

  test('エピックの末尾に、依頼主は作った人、クリア報酬は中で書き、変更の履歴を残す', async () => {
    const target = await createTarget();
    const first = await create(target, {
      title: '  会員ランクを公開する  ',
      body_md: '\n\n  本文  \n',
      due_on: '2026-11-30',
      link_url: ' HTTPS://Example.com/rank ',
    });
    expect(first.status).toBe(200);
    const { epic } = (await first.json()) as EpicBody;
    expect(epic).toMatchObject({
      title: '会員ランクを公開する',
      body_md: '  本文',
      due_on: '2026-11-30',
      link_url: 'https://example.com/rank',
    });

    const second = await create(target, { title: '二つ目' });
    const secondEpic = ((await second.json()) as EpicBody).epic;
    expect(secondEpic).toMatchObject({ body_md: null, due_on: null, link_url: null });

    const one = (await rowOf(target, epic.id))!;
    const two = (await rowOf(target, secondEpic.id))!;
    expect(one).toMatchObject({
      workspace_id: target.workspace.id,
      requester_user_id: target.member.userId,
      created_by: target.member.userId,
      category_id: null,
      completed_at: null,
      deleted_at: null,
    });
    expect(two.position > one.position).toBe(true);

    const logs = await logsOf(target, epic.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actor_user_id: target.member.userId, action: 'create' });
    expect(JSON.parse(logs[0]!.changes_json)).toEqual({
      title: [null, '会員ランクを公開する'],
      body_md: [null, '  本文'],
      due_on: [null, '2026-11-30'],
      link_url: [null, 'https://example.com/rank'],
    });
  });

  test.each([
    ['タイトルが空', { title: '   ' }],
    ['タイトルが201字', { title: 'あ'.repeat(201) }],
    ['本文が1万字を超える', { title: 'x', body_md: 'あ'.repeat(10_001) }],
    ['期日が暦に無い', { title: 'x', due_on: '2026-02-30' }],
    ['リンクが javascript', { title: 'x', link_url: 'javascript:alert(1)' }],
  ])('%s は 400', async (_name, body) => {
    const target = await createTarget();
    const res = await create(target, body);
    expect(res.status).toBe(400);
    expect(await errorCodeOf(res)).toBe('invalid_input');
  });

  test('閉じたワークスペースでは 409 の workspace_closed で、何も書かない', async () => {
    const target = await createTarget({ closed: true });
    const res = await create(target, { title: 'x' }, target.admin);
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('workspace_closed');
    const db = orgDb(env, target.organization.verified);
    expect(
      await db.rows(
        db.statement((q) => q.selectFrom('epics').select('id').where('workspace_id', '=', target.workspace.id)),
      ),
    ).toEqual([]);
  });
});

describe('epic-get', () => {
  test('ダイアログに出す欄を全部返す。閉じたワークスペースでも読める', async () => {
    const target = await createTarget();
    const epic = await seeded(target);
    const res = await get(target, epic.id);
    expect(res.status).toBe(200);
    expect(((await res.json()) as EpicBody).epic).toEqual({
      issue_key: null,
      id: epic.id,
      title: '元のタイトル',
      body_md: '元の本文',
      due_on: '2026-10-30',
      start_on: null,
      link_url: 'https://example.com/old',
      category_id: null,
    });

    const closed = await createTarget({ closed: true });
    const closedEpic = await seeded(closed);
    expect((await get(closed, closedEpic.id, closed.admin)).status).toBe(200);
  });

  test('区分の ID と名前を返す。区分が無いか、削除した区分か、別のワークスペースの区分は null。閉じたワークスペースでも返す', async () => {
    const target = await createTarget({ closed: true });
    const workspaceId = target.workspace.id;
    const adminId = target.admin.userId!;
    const extra = await createCategory(target.organization, workspaceId, { name: '追加案件' });
    const gone = await createCategory(target.organization, workspaceId, {
      name: '廃止',
      position: 'a1',
      deleted_at: '2026-10-21T00:00:00.000Z',
    });
    // 書く操作は振らせないが、行が別のワークスペースの区分を指していても名前を出さない
    const elsewhere = await createCategory(target.organization, target.otherWorkspace.id, { name: 'よそ' });
    const cases = [
      { categoryId: extra.id, expected: { id: extra.id, name: '追加案件' } },
      { categoryId: gone.id, expected: null },
      { categoryId: elsewhere.id, expected: null },
      { categoryId: null, expected: null },
    ];
    for (const { categoryId, expected } of cases) {
      const epic = await createEpic(target.organization, workspaceId, adminId, { category_id: categoryId });
      const res = await get(target, epic.id, target.admin);
      expect(res.status, String(categoryId)).toBe(200);
      const body = (await res.json()) as { epic: { category_id: string | null }; category: unknown };
      expect(body.epic.category_id).toBe(categoryId);
      expect(body.category, String(categoryId)).toEqual(expected);
    }
  });

  test('別の組織・別のワークスペース・削除済み・存在しないエピックは 404', async () => {
    const target = await createTarget();
    const foreign = await createTarget();
    const adminId = target.admin.userId!;
    const ids = [
      (await createEpic(foreign.organization, foreign.workspace.id, foreign.admin.userId!)).id,
      (await createEpic(target.organization, target.otherWorkspace.id, adminId)).id,
      (await createEpic(target.organization, target.workspace.id, adminId, { deleted_at: '2026-10-21T00:00:00.000Z' }))
        .id,
      '019a0000-0000-7000-8000-00000000ffff',
    ];
    for (const id of ids) {
      const res = await get(target, id);
      expect(res.status, id).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    }
  });
});

describe('epic-update', () => {
  test('送った欄のうち変わるものだけを書き、変えた欄だけ [前, 後] で履歴に残す', async () => {
    const target = await createTarget();
    const epic = await seeded(target);
    const res = await update(target, epic.id, { title: '  新しいタイトル  ', due_on: null, body_md: '元の本文' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as EpicBody).epic).toMatchObject({
      title: '新しいタイトル',
      body_md: '元の本文',
      due_on: null,
      link_url: 'https://example.com/old',
    });
    const logs = await logsOf(target, epic.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'update', actor_user_id: target.member.userId });
    expect(JSON.parse(logs[0]!.changes_json)).toEqual({
      title: ['元のタイトル', '新しいタイトル'],
      due_on: ['2026-10-30', null],
    });
  });

  test('変わる欄が無ければ、何も書かず、履歴も残さない', async () => {
    const target = await createTarget();
    const epic = await seeded(target);
    const res = await update(target, epic.id, { title: '元のタイトル' });
    expect(res.status).toBe(200);
    expect(await rowOf(target, epic.id)).toEqual(epic);
    expect(await logsOf(target, epic.id)).toEqual([]);
  });

  test('同時に別の欄を直しても、両方が残る', async () => {
    const target = await createTarget();
    const epic = await seeded(target);
    const results = await Promise.all([
      update(target, epic.id, { title: 'Aのタイトル' }, target.member),
      update(target, epic.id, { link_url: 'https://example.com/new' }, target.leader),
    ]);
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    expect(await rowOf(target, epic.id)).toMatchObject({ title: 'Aのタイトル', link_url: 'https://example.com/new' });
    expect(await logsOf(target, epic.id)).toHaveLength(2);
  });

  test('別の組織・別のワークスペース・削除済み・存在しないエピックは 404 で、何も書かない', async () => {
    const target = await createTarget();
    const foreign = await createTarget();
    const foreignEpic = await createEpic(foreign.organization, foreign.workspace.id, foreign.admin.userId!);
    const elsewhere = await createEpic(target.organization, target.otherWorkspace.id, target.admin.userId!);
    for (const id of [foreignEpic.id, elsewhere.id, '019a0000-0000-7000-8000-00000000ffff']) {
      const res = await update(target, id, { title: '書き換える' });
      expect(res.status, id).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    }
    expect((await rowOf(foreign, foreignEpic.id))!.title).toBe(foreignEpic.title);
  });

  test('閉じたワークスペースでは 409 の workspace_closed で、何も書かない', async () => {
    const target = await createTarget({ closed: true });
    const epic = await seeded(target);
    const res = await update(target, epic.id, { title: '書き換える' }, target.admin);
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('workspace_closed');
    expect(await rowOf(target, epic.id)).toEqual(epic);
  });

  describe('書き始める前の値（expected）', () => {
    test('書く欄の値がサーバーの今の値と違えば、何も書かず 409 の conflict で今の値を返す', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { body_md: '先に直した本文' }, target.leader)).status).toBe(200);
      const res = await update(
        target,
        epic.id,
        { title: '新しいタイトル', body_md: '自分の本文', expected: { title: '元のタイトル', body_md: '元の本文' } },
        target.member,
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: { code: string; details: unknown } };
      expect(body.error.code).toBe('conflict');
      expect(body.error.details).toEqual({ reason: 'stale', current: { body_md: '先に直した本文' } });
      expect(await rowOf(target, epic.id)).toMatchObject({ title: '元のタイトル', body_md: '先に直した本文' });
      expect(await logsOf(target, epic.id)).toHaveLength(1);
    });

    test('書かない欄の前の値が違っても、断らない', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { due_on: '2026-12-01' }, target.leader)).status).toBe(200);
      const res = await update(target, epic.id, {
        title: '新しいタイトル',
        expected: { title: '元のタイトル', due_on: '2026-10-30' },
      });
      expect(res.status).toBe(200);
      expect(await rowOf(target, epic.id)).toMatchObject({ title: '新しいタイトル', due_on: '2026-12-01' });
    });

    test('添えない保存は、今のまま後の保存が勝つ', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { title: '先に直した' }, target.leader)).status).toBe(200);
      expect((await update(target, epic.id, { title: '後の保存' })).status).toBe(200);
      expect((await rowOf(target, epic.id))!.title).toBe('後の保存');
    });

    test('欄が空だったと思って送っても、先に誰かが書いていれば 409 の stale', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      const res = await update(target, epic.id, { link_url: 'https://example.org/', expected: { link_url: '' } });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: { details: unknown } };
      expect(body.error.details).toEqual({ reason: 'stale', current: { link_url: 'https://example.com/old' } });
    });

    test('閉じたワークスペースでは、前の値が古くても stale より先に workspace_closed で断る', async () => {
      const target = await createTarget({ closed: true });
      const epic = await seeded(target);
      const res = await update(
        target,
        epic.id,
        { title: '新しいタイトル', expected: { title: '別の値' } },
        target.admin,
      );
      expect(res.status).toBe(409);
      expect(await errorCodeOf(res)).toBe('workspace_closed');
    });

    test('別の組織のエピックは、前の値を添えても 404', async () => {
      const target = await createTarget();
      const foreign = await createTarget();
      const foreignEpic = await seeded(foreign);
      const res = await update(target, foreignEpic.id, { title: '書き換える', expected: { title: '元のタイトル' } });
      expect(res.status).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    });
  });

  describe('続けて直した分の履歴のまとめ', () => {
    const at = (minutes: number) => frozenEnv(new Date(Date.parse(FROZEN_ISO) + minutes * 60_000).toISOString());

    test('同じ人が数分以内に同じ欄を続けて直すと、行は1つのままで「前」は最初の値、「後」は最後の値になる', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { body_md: '一回目' }, target.member, at(0))).status).toBe(200);
      expect((await update(target, epic.id, { body_md: '二回目' }, target.member, at(2))).status).toBe(200);
      expect((await update(target, epic.id, { body_md: '三回目' }, target.member, at(5))).status).toBe(200);
      const logs = await logsOf(target, epic.id);
      expect(logs).toHaveLength(1);
      expect(JSON.parse(logs[0]!.changes_json)).toEqual({ body_md: ['元の本文', '三回目'] });
      expect(logs[0]!.created_at).toBe(new Date(Date.parse(FROZEN_ISO) + 5 * 60_000).toISOString());
    });

    test.each([
      ['別の人', { body_md: '別の人が直した' }, 'leader', 1],
      ['間が空いた', { body_md: '間が空いた' }, 'member', 6],
      ['別の欄', { title: '別の欄' }, 'member', 1],
      ['2つの欄', { body_md: '2つ', title: '2つの欄' }, 'member', 1],
    ] as const)('%s なら、新しい行を足す', async (_name, body, who, minutes) => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { body_md: '一回目' }, target.member, at(0))).status).toBe(200);
      expect((await update(target, epic.id, body, target[who], at(minutes))).status).toBe(200);
      const logs = await logsOf(target, epic.id);
      expect(logs).toHaveLength(2);
      expect(JSON.parse(logs[0]!.changes_json)).toEqual({ body_md: ['元の本文', '一回目'] });
    });

    test('間は最初に書いた時刻から数える。まとめるたびに延びない', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      for (const [minutes, value] of [
        [0, '一回目'],
        [4, '二回目'],
        [6, '三回目'],
      ] as const) {
        expect((await update(target, epic.id, { body_md: value }, target.member, at(minutes))).status).toBe(200);
      }
      const logs = (await logsOf(target, epic.id)).map((log) => JSON.parse(log.changes_json));
      expect(logs).toEqual([{ body_md: ['元の本文', '二回目'] }, { body_md: ['二回目', '三回目'] }]);
    });

    test('間に別の人の履歴が挟まっていれば、まとめない', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { body_md: '一回目' }, target.member, at(0))).status).toBe(200);
      expect((await update(target, epic.id, { title: '別の人の題' }, target.leader, at(1))).status).toBe(200);
      expect((await update(target, epic.id, { body_md: '二回目' }, target.member, at(2))).status).toBe(200);
      expect(await logsOf(target, epic.id)).toHaveLength(3);
    });

    test('元の値へ戻す変更は、まとめずに新しい行にする', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { body_md: '一回目' }, target.member, at(0))).status).toBe(200);
      expect((await update(target, epic.id, { body_md: '元の本文' }, target.member, at(1))).status).toBe(200);
      const logs = (await logsOf(target, epic.id)).map((log) => JSON.parse(log.changes_json));
      expect(logs).toEqual([{ body_md: ['元の本文', '一回目'] }, { body_md: ['一回目', '元の本文'] }]);
    });

    test('時計が最初に書いた時刻より戻っていても、まとめない', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      expect((await update(target, epic.id, { body_md: '一回目' }, target.member, at(10))).status).toBe(200);
      expect((await update(target, epic.id, { body_md: '二回目' }, target.member, at(0))).status).toBe(200);
      expect(await logsOf(target, epic.id)).toHaveLength(2);
    });
  });

  describe('同じ欄を同時に変える要求', () => {
    // 処理を直に呼ぶ。エピックを読む文が答えを返した直後に、race を呼ぶ（n は何回目の読み取りか）
    async function updateWithRace(
      target: Target,
      input: Record<string, unknown>,
      race: (n: number, db: ReturnType<typeof orgDb>) => Promise<void>,
    ) {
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
            if ((result as { title?: string } | undefined)?.title !== undefined) await race(++reads, base);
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
      return epicUpdateOperation.handler(context) as Promise<EpicBody>;
    }

    test('先に別の要求が同じ欄を変えたら、読み直してやり直し、履歴が [元, A]、[A, B] と連なる', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      const result = await updateWithRace(target, { epic_id: epic.id, title: 'B' }, async (n) => {
        if (n === 1) expect((await update(target, epic.id, { title: 'A' }, target.leader)).status).toBe(200);
      });
      expect(result.epic.title).toBe('B');
      const titles = (await logsOf(target, epic.id)).map((log) => JSON.parse(log.changes_json).title);
      expect(titles).toContainEqual(['元のタイトル', 'A']);
      expect(titles).toContainEqual(['A', 'B']);
    });

    test('止めた時計で、同じ値を書く2つの更新が競っても、履歴は1行だけ', async () => {
      setFixedNow(new Date(FROZEN_ISO));
      try {
        const target = await createTarget();
        const epic = await seeded(target);
        // 要求 B は「元のタイトル」を読んだ。書く前に、要求 A が同じ時刻に同じ値へ変える。B の更新は通らず、読み直すと変える欄が無い
        await updateWithRace(target, { epic_id: epic.id, title: '新' }, async (n) => {
          if (n === 1)
            expect((await update(target, epic.id, { title: '新' }, target.leader, frozenEnv(FROZEN_ISO))).status).toBe(
              200,
            );
        });
        const logs = await logsOf(target, epic.id);
        expect(logs).toHaveLength(1);
        expect(JSON.parse(logs[0]!.changes_json)).toEqual({ title: ['元のタイトル', '新'] });
      } finally {
        setFixedNow(undefined);
      }
    });

    test('負け続けて3回やり直しても書けなければ、409 の conflict で、履歴は書かない', async () => {
      const target = await createTarget();
      const epic = await seeded(target);
      await expect(
        updateWithRace(target, { epic_id: epic.id, title: 'Z' }, async (n, base) => {
          await base.run(
            base.statement((q) =>
              q
                .updateTable('epics')
                .set({ title: `割り込み ${n}` })
                .where('id', '=', epic.id)
                .where('workspace_id', '=', target.workspace.id),
            ),
          );
        }),
      ).rejects.toMatchObject({ status: 409, code: 'conflict' });
      expect(await logsOf(target, epic.id)).toEqual([]);
    });
  });
});
