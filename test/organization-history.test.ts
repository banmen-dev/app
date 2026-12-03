// 組織の変更の履歴（organization-history）の振る舞い。
// 組織の分離と権限の種類ごとの許可と拒否は、一覧を回す test/operation-registry.test.ts が確かめる
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import { WAITING_USER_NAME_IN_LOG } from '../src/shared/claim-token.ts';
import type { OutputOf } from '../src/shared/operations/define.ts';
import {
  ORGANIZATION_HISTORY_PAGE_SIZE,
  organizationHistory,
} from '../src/shared/operations/organization/organization-history.ts';
import { workspaceClose, workspaceCreate, workspaceReopen } from '../src/shared/operations/workspace/index.ts';
import { createApp } from '../src/server/app.ts';
import { orgDb } from '../src/server/db/index.ts';
import { queryPlanForTest } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { organizationHistoryStatement } from '../src/server/operations/organization-history.ts';
import { designateAdmin } from '../src/server/organizations/designate-admin.ts';
import {
  createAccount,
  createChangeLog,
  createUser,
  createWorkspace,
  uuidv7,
  type OrganizationFixture,
} from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createTarget, OPERATOR_LOGIN_ID, type Target } from './operations/world.ts';

const app = createApp(implementedOperations);

type History = OutputOf<typeof organizationHistory>;
type Cursor = NonNullable<History['next']>;

function call(target: Target, body: unknown = {}, token: string = target.admin.token) {
  return post(app, organizationHistory, { slug: target.slug, token, body });
}

async function read(target: Target, before?: Cursor): Promise<History> {
  const res = await call(target, before === undefined ? {} : { before });
  expect(res.status).toBe(200);
  return (await res.json()) as History;
}

// 2030-01-01T00:00:00.000Z から minutes 分後
function minutesLater(minutes: number): string {
  return new Date(Date.UTC(2030, 0, 1) + minutes * 60_000).toISOString();
}

function log(organization: OrganizationFixture, overrides: Parameters<typeof createChangeLog>[1]) {
  return createChangeLog(organization, overrides);
}

describe('organization-history', () => {
  test('組織の変更とワークスペースの作成・終了・再開を新しい順に返し、ワークスペースの中の行と別の組織の行は出さない', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const { organization } = target;
    const workspaceId = target.workspace.id;
    const created = await log(organization, {
      operator: OPERATOR_LOGIN_ID,
      action: 'create',
      changes_json: JSON.stringify({ slug: [null, organization.slug], name: [null, '青葉工房'] }),
      created_at: minutesLater(1),
    });
    const workspaceCreated = await log(organization, {
      workspace_id: workspaceId,
      actor_user_id: target.admin.userId,
      entity_type: 'workspace',
      entity_id: workspaceId,
      action: 'create',
      changes_json: JSON.stringify({
        name: [null, '青葉チーム'],
        timezone: [null, 'Asia/Tokyo'],
        vocabulary: [null, 'game'],
      }),
      created_at: minutesLater(2),
    });
    const closed = await log(organization, {
      workspace_id: workspaceId,
      actor_user_id: target.admin.userId,
      entity_type: 'workspace',
      entity_id: workspaceId,
      action: 'close',
      changes_json: JSON.stringify({ closed_at: [null, minutesLater(4)] }),
      created_at: minutesLater(4),
    });
    // ワークスペースの中の行（所属、招待、タスク、ワークスペースの設定の変更）
    for (const [entityType, action] of [
      ['membership', 'create'],
      ['invitation', 'update'],
      ['task', 'create'],
      ['workspace', 'update'],
    ] as const) {
      await log(organization, {
        workspace_id: workspaceId,
        actor_user_id: target.admin.userId,
        entity_type: entityType,
        entity_id: uuidv7(),
        action,
        created_at: minutesLater(3),
      });
    }
    // 別の組織の行
    await log(other.organization, { operator: OPERATOR_LOGIN_ID, action: 'suspend', created_at: minutesLater(5) });

    const history = await read(target);
    expect(history.entries.map((entry) => entry.id)).toEqual([closed.id, workspaceCreated.id, created.id]);
    expect(history.entries.map((entry) => entry.event)).toEqual([
      { kind: 'workspace_closed', workspace_name: '青葉チーム' },
      { kind: 'workspace_created', workspace_name: '青葉チーム' },
      { kind: 'organization_created', name: '青葉工房' },
    ]);
    expect(history.entries[0]!.created_at).toBe(minutesLater(4));
    expect(history.next).toBeNull();
  });

  test('ワークスペースの作成、終了、再開の操作が書いた行を、そのときの名前と今の名前で返す', async () => {
    const target = await createTarget();
    const createRes = await post(app, workspaceCreate, {
      slug: target.slug,
      token: target.admin.token,
      body: { name: '保守チーム', timezone: 'Asia/Tokyo', leader_user_id: target.admin.userId },
    });
    expect(createRes.status).toBe(200);
    const workspaceId = ((await createRes.json()) as { workspace_id: string }).workspace_id;
    const body = { workspace_id: workspaceId };
    expect((await post(app, workspaceClose, { slug: target.slug, token: target.admin.token, body })).status).toBe(200);
    expect((await post(app, workspaceReopen, { slug: target.slug, token: target.admin.token, body })).status).toBe(200);
    // 作った後に名前を変えても、作成の行はそのときの名前、終了と再開は今の名前
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ name: '保守チーム（旧）' })
          .where('id', '=', workspaceId)
          .where('organization_id', '=', target.organization.id),
      ),
    );

    const history = await read(target);
    // 同じミリ秒に書いた行は id の順に並ぶので、ここでは種類の組だけを見る（所属の行は出ない）
    expect(history.entries).toHaveLength(3);
    expect(history.entries.map((entry) => entry.event)).toEqual(
      expect.arrayContaining([
        { kind: 'workspace_created', workspace_name: '保守チーム' },
        { kind: 'workspace_closed', workspace_name: '保守チーム（旧）' },
        { kind: 'workspace_reopened', workspace_name: '保守チーム（旧）' },
      ]),
    );
    for (const entry of history.entries) {
      expect(entry.actor).toEqual({ kind: 'user', id: target.admin.userId, name: '星野 澪' });
    }
  });

  test('消した組織の既定のテーマの変更の操作（organization-settings-update）が書いた過去の行も、組織の設定の変更として返す', async () => {
    const target = await createTarget();
    await log(target.organization, {
      actor_user_id: target.admin.userId,
      entity_type: 'organization',
      entity_id: target.organization.id,
      action: 'update',
      changes_json: JSON.stringify({ theme: ['simple', 'medieval'] }),
      created_at: minutesLater(0),
    });

    const history = await read(target);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]!.event).toEqual({ kind: 'organization_settings_changed' });
    expect(history.entries[0]!.actor).toEqual({ kind: 'user', id: target.admin.userId, name: '星野 澪' });
  });

  test('既存の上限変更のログから、有効な上限の差分だけを返す', async () => {
    const target = await createTarget();
    const cases = [
      {
        changes: {
          member_limit: [15, 50],
          attachment_quota_bytes: [512 * 1024 ** 2, 1024 ** 3],
          attachment_quota_warned_at: [minutesLater(0), null],
        },
        event: {
          kind: 'organization_quota_changed',
          member_limit: [15, 50],
          attachment_quota_bytes: [512 * 1024 ** 2, 1024 ** 3],
        },
      },
      {
        changes: { member_limit: [15, 50], attachment_quota_bytes: [null, '100'] },
        event: { kind: 'organization_quota_changed', member_limit: [15, 50] },
      },
      {
        changes: { member_limit: [50, 50], attachment_quota_bytes: [512 * 1024 ** 2, 1024 ** 3] },
        event: { kind: 'organization_quota_changed', attachment_quota_bytes: [512 * 1024 ** 2, 1024 ** 3] },
      },
      {
        changes: { member_limit: [50, 50], attachment_quota_bytes: [null, '100'] },
        event: { kind: 'other' },
      },
      {
        changes: { attachment_quota_warned_at: [minutesLater(0), null] },
        event: { kind: 'other' },
      },
      {
        changes: { plan: ['unknown', 'business'], billing_interval: ['monthly', 'monthly'], member_limit: [15, 50] },
        event: { kind: 'other' },
      },
    ];
    for (const [index, { changes }] of cases.entries()) {
      await log(target.organization, {
        operator: OPERATOR_LOGIN_ID,
        changes_json: JSON.stringify(changes),
        created_at: minutesLater(-index),
      });
    }
    const { entries } = await read(target);
    expect(entries.map(({ actor, event }) => ({ actor, event }))).toEqual(
      cases.map(({ event }) => ({ actor: { kind: 'operator' }, event })),
    );
  });

  test('運用者か利用者（契約を変えた組織の管理者）のどちらかの操作を示すログだけを上限の変更として返す', async () => {
    const target = await createTarget();
    const user = { kind: 'user', id: target.admin.userId, name: '星野 澪' };
    const quota = {
      kind: 'organization_quota_changed',
      member_limit: [15, 50],
      attachment_quota_bytes: [512 * 1024 ** 2, 1024 ** 3],
    };
    const cases = [
      { operator: null, actor_user_id: null, actor: { kind: 'system' }, event: { kind: 'other' } },
      { operator: null, actor_user_id: target.admin.userId, actor: user, event: quota },
      { operator: OPERATOR_LOGIN_ID, actor_user_id: target.admin.userId, actor: user, event: { kind: 'other' } },
    ];
    for (const [index, { operator, actor_user_id }] of cases.entries()) {
      await log(target.organization, {
        operator,
        actor_user_id,
        changes_json: JSON.stringify({
          member_limit: [15, 50],
          attachment_quota_bytes: [512 * 1024 ** 2, 1024 ** 3],
        }),
        created_at: minutesLater(-index),
      });
    }
    const { entries } = await read(target);
    expect(entries.map(({ actor, event }) => ({ actor, event }))).toEqual(
      cases.map(({ actor, event }) => ({ actor, event })),
    );
  });

  test(`${ORGANIZATION_HISTORY_PAGE_SIZE} 件ずつ返し、カーソルで続きを重なりも抜けも無く読める（同じ日時は id で並ぶ）`, async () => {
    const target = await createTarget();
    const total = ORGANIZATION_HISTORY_PAGE_SIZE * 2 + 7;
    const ids: { id: string; created_at: string }[] = [];
    for (let i = 0; i < total; i++) {
      // 3 行ずつ同じ日時にし、ページの境目が同じ日時の行の途中に来るようにする
      const row = await log(target.organization, { created_at: minutesLater(Math.floor(i / 3)) });
      ids.push({ id: row.id, created_at: row.created_at });
    }
    const expected = ids
      .toSorted((a, b) =>
        a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1,
      )
      .map((row) => row.id);

    const first = await read(target);
    expect(first.entries).toHaveLength(ORGANIZATION_HISTORY_PAGE_SIZE);
    const last = first.entries.at(-1)!;
    expect(first.next).toEqual({ created_at: last.created_at, id: last.id });
    const second = await read(target, first.next!);
    expect(second.entries).toHaveLength(ORGANIZATION_HISTORY_PAGE_SIZE);
    const third = await read(target, second.next!);
    expect(third.entries).toHaveLength(7);
    expect(third.next).toBeNull();

    const seen = [...first.entries, ...second.entries, ...third.entries].map((entry) => entry.id);
    expect(seen).toEqual(expected);
  });

  test('ちょうど1ページ分なら続きのカーソルは null', async () => {
    const target = await createTarget();
    for (let i = 0; i < ORGANIZATION_HISTORY_PAGE_SIZE; i++) {
      await log(target.organization, { created_at: minutesLater(i) });
    }
    const history = await read(target);
    expect(history.entries).toHaveLength(ORGANIZATION_HISTORY_PAGE_SIZE);
    expect(history.next).toBeNull();
  });

  test('した人: users は今の名前、運用者は「運用者」とだけ分かり（ログインの ID は返さない）、どちらも空なら自動の処理', async () => {
    const target = await createTarget();
    const renamed = await createUser(target.organization, { name: '朝霧 ユウ', is_admin: 1 });
    await log(target.organization, { actor_user_id: renamed.id, created_at: minutesLater(3) });
    await log(target.organization, { operator: OPERATOR_LOGIN_ID, created_at: minutesLater(2) });
    await log(target.organization, { created_at: minutesLater(1) });
    const db = orgDb(env, target.organization.verified);
    await db.run(
      db.statement((q) =>
        q
          .updateTable('users')
          .set({ name: '朝霧 ユウキ' })
          .where('id', '=', renamed.id)
          .where('organization_id', '=', target.organization.id),
      ),
    );

    const res = await call(target);
    const text = await res.text();
    expect(text).not.toContain(OPERATOR_LOGIN_ID);
    expect(text).not.toContain(OPERATOR_LOGIN_ID.split(':')[1]);
    const history = JSON.parse(text) as History;
    expect(history.entries.map((entry) => entry.actor)).toEqual([
      { kind: 'user', id: renamed.id, name: '朝霧 ユウキ' },
      { kind: 'operator' },
      { kind: 'system' },
    ]);
  });

  test('管理者の指名（運用者）は、指名したときの名前を返し、ログインの ID とアカウントの ID は返さない', async () => {
    const target = await createTarget();
    const db = orgDb(env, target.organization.verified);
    const accountId = (await createAccount()).id;
    await designateAdmin(db, {
      nominee: { provider: 'github', subject: '9000000000077001', name: 'kaze--test', accountId },
      operatorLoginId: OPERATOR_LOGIN_ID,
      now: new Date(minutesLater(1)),
    });

    const res = await call(target);
    const text = await res.text();
    expect(text).not.toContain('9000000000077001');
    expect(text).not.toContain(accountId);
    expect(text).not.toContain(OPERATOR_LOGIN_ID);
    const history = JSON.parse(text) as History;
    expect(history.entries).toEqual([
      {
        id: expect.any(String),
        created_at: minutesLater(1),
        actor: { kind: 'operator' },
        event: { kind: 'admin_designated', name: 'kaze--test' },
      },
    ]);
  });

  test('Google の招待で待つ指名は、ログインするまで名前を null で返し、メールアドレスを返さない。結んだ後は今の名前', async () => {
    const target = await createTarget();
    const db = orgDb(env, target.organization.verified);
    const email = 'nagi.test@example.com';
    const { userId } = await designateAdmin(db, {
      nominee: {
        provider: 'google',
        waiting: { email, claimTokenHash: 'a'.repeat(64), claimExpiresAt: minutesLater(60 * 24) },
        name: email,
        accountId: null,
      },
      operatorLoginId: OPERATOR_LOGIN_ID,
      now: new Date(minutesLater(1)),
    });

    const waiting = await call(target);
    const waitingText = await waiting.text();
    expect(waitingText).not.toContain(email);
    expect(waitingText).not.toContain(WAITING_USER_NAME_IN_LOG);
    expect((JSON.parse(waitingText) as History).entries.map((entry) => entry.event)).toEqual([
      { kind: 'admin_designated', name: null },
    ]);

    // 本人が初めてログインして結んだ（src/server/db/cross-organization.ts と同じ形の記録）
    await db.run(
      db.statement((q) =>
        q
          .updateTable('users')
          .set({
            login_subject: '424242000001',
            login_email: null,
            claim_token_hash: null,
            claim_expires_at: null,
            name: '凪 サキ',
          })
          .where('id', '=', userId)
          .where('organization_id', '=', target.organization.id),
      ),
    );
    await log(target.organization, {
      actor_user_id: userId,
      entity_type: 'user',
      entity_id: userId,
      action: 'update',
      changes_json: JSON.stringify({
        login_subject: [null, '424242000001'],
        name: [WAITING_USER_NAME_IN_LOG, '凪 サキ'],
      }),
      created_at: minutesLater(2),
    });

    const linked = await call(target);
    const linkedText = await linked.text();
    expect(linkedText).not.toContain('424242000001');
    expect((JSON.parse(linkedText) as History).entries.map((entry) => [entry.actor, entry.event])).toEqual([
      [
        { kind: 'user', id: userId, name: '凪 サキ' },
        { kind: 'admin_login_linked', name: '凪 サキ' },
      ],
      [{ kind: 'operator' }, { kind: 'admin_designated', name: '凪 サキ' }],
    ]);
  });

  test('ログインを待つ行がした人なら、名前（メールアドレス）を返さない', async () => {
    const target = await createTarget();
    const email = 'yoru.test@example.com';
    const waiting = await createUser(target.organization, {
      login_provider: 'google',
      login_subject: null,
      login_email: email,
      claim_token_hash: 'b'.repeat(64),
      claim_expires_at: minutesLater(60 * 24),
      name: email,
      is_admin: 1,
    });
    await log(target.organization, { actor_user_id: waiting.id, entity_type: 'user', entity_id: waiting.id });
    const res = await call(target);
    const text = await res.text();
    expect(text).not.toContain(email);
    expect((JSON.parse(text) as History).entries[0]!.actor).toEqual({ kind: 'user', id: waiting.id, name: null });
  });

  test('種類ごとに、画面の文に要る値だけを取り出す。知らない組は other', async () => {
    const target = await createTarget();
    const { organization } = target;
    const person = await createUser(organization, { name: '汐見 アオイ' });
    const userLog = (changes: unknown, action = 'update') => ({
      actor_user_id: target.admin.userId,
      entity_type: 'user',
      entity_id: person.id,
      action,
      changes_json: JSON.stringify(changes),
    });
    const operatorLog = (action: string, changes: unknown) => ({
      operator: OPERATOR_LOGIN_ID,
      action,
      changes_json: JSON.stringify(changes),
    });
    const cases: [Parameters<typeof createChangeLog>[1], History['entries'][number]['event']][] = [
      [
        operatorLog('suspend', { suspended_at: [null, minutesLater(0)], purge_on: [null, '2030-01-31'] }),
        { kind: 'organization_suspended', purge_on: '2030-01-31' },
      ],
      [
        operatorLog('suspend', { suspended_at: [null, minutesLater(0)], purge_on: [null, null] }),
        { kind: 'organization_suspended', purge_on: null },
      ],
      [
        operatorLog('resume', { suspended_at: [minutesLater(0), null], purge_on: ['2030-01-31', null] }),
        { kind: 'organization_resumed' },
      ],
      [
        operatorLog('update', { purge_on: [null, '2030-02-01'] }),
        { kind: 'organization_suspension_changed', purge_on: '2030-02-01' },
      ],
      [
        operatorLog('update', { purge_on: ['2030-02-01', null] }),
        { kind: 'organization_suspension_changed', purge_on: null },
      ],
      [
        { actor_user_id: target.admin.userId, changes_json: JSON.stringify({ vocabulary: ['game', 'scrum'] }) },
        { kind: 'organization_settings_changed' },
      ],
      // 運用者の契約の変更。プランと支払いの周期は組で残す
      [
        operatorLog('update', {
          plan: [null, 'team'],
          billing_interval: [null, 'monthly'],
          member_limit: [30, 15],
          trial_ends_on: ['2030-01-31', null],
        }),
        { kind: 'organization_plan_changed', from: null, to: { plan: 'team', billing_interval: 'monthly' } },
      ],
      [
        operatorLog('update', { plan: ['team', 'business'], billing_interval: ['monthly', 'yearly'] }),
        {
          kind: 'organization_plan_changed',
          from: { plan: 'team', billing_interval: 'monthly' },
          to: { plan: 'business', billing_interval: 'yearly' },
        },
      ],
      // 組がそろわない、知らない値、前の片方だけが空の行は other
      [operatorLog('update', { plan: ['team', 'business'] }), { kind: 'other' }],
      [operatorLog('update', { plan: [null, 'premium'], billing_interval: [null, 'monthly'] }), { kind: 'other' }],
      [operatorLog('update', { plan: [null, 'team'], billing_interval: ['monthly', 'yearly'] }), { kind: 'other' }],
      [userLog({ is_admin: [0, 1] }), { kind: 'admin_designated', name: '汐見 アオイ' }],
      [userLog({ is_admin: [1, 0] }), { kind: 'admin_revoked', name: '汐見 アオイ' }],
      [userLog({ disabled_at: [null, minutesLater(0)] }), { kind: 'user_disabled', name: '汐見 アオイ' }],
      [userLog({ disabled_at: [minutesLater(0), null] }), { kind: 'user_enabled', name: '汐見 アオイ' }],
      // 管理者の無効化（user-disable）は、同じ文で解除するので両方の列を持つ
      [
        userLog({ disabled_at: [null, minutesLater(0)], is_admin: [1, 0] }),
        { kind: 'user_disabled', name: '汐見 アオイ' },
      ],
      // Google の招待で指名した人が、同じ組織に既にいた（cross-organization.ts の統合の記録。した人は本人）
      [
        { ...userLog({ is_admin: [0, 1], disabled_at: [minutesLater(0), null] }), actor_user_id: person.id },
        { kind: 'admin_designation_merged', name: '汐見 アオイ' },
      ],
      // 別の管理者が有効に戻して管理者にした記録は、統合と見なさない
      [userLog({ is_admin: [0, 1], disabled_at: [minutesLater(0), null] }), { kind: 'other' }],
      // 本人の記録でも、統合の列（is_admin と disabled_at）のほかを含めば統合と見なさない
      [
        {
          ...userLog({ is_admin: [0, 1], disabled_at: [minutesLater(0), null], name: ['汐見', '汐見 アオイ'] }),
          actor_user_id: person.id,
        },
        { kind: 'other' },
      ],
      // ログインの結び付け: 本人が、空の sub を埋めたときだけ。sub の付け替えや、別の人の記録は other
      [
        { ...userLog({ login_subject: ['424242000002', '424242000003'] }), actor_user_id: person.id },
        { kind: 'other' },
      ],
      [userLog({ login_subject: [null, '424242000004'] }), { kind: 'other' }],
      // 名簿の現在の行へ結ばず、記録の名前だけを返す。削除は名前を保存していない。
      [
        {
          entity_type: 'delegatee',
          entity_id: uuidv7(),
          action: 'create',
          changes_json: JSON.stringify({ name: [null, 'アサヒ'] }),
        },
        { kind: 'delegatee_created', name: 'アサヒ' },
      ],
      [
        {
          entity_type: 'delegatee',
          entity_id: uuidv7(),
          action: 'update',
          changes_json: JSON.stringify({ name: ['アサヒ', 'ナツメ'] }),
        },
        { kind: 'delegatee_renamed', name: 'ナツメ' },
      ],
      [
        {
          entity_type: 'delegatee',
          entity_id: uuidv7(),
          action: 'delete',
          changes_json: JSON.stringify({ deleted_at: [null, minutesLater(0)] }),
        },
        { kind: 'delegatee_deleted' },
      ],
      [
        {
          entity_type: 'delegatee',
          entity_id: uuidv7(),
          action: 'create',
          changes_json: JSON.stringify({ name: [null, 42] }),
        },
        { kind: 'delegatee_created', name: null },
      ],
      [
        {
          entity_type: 'delegatee',
          entity_id: uuidv7(),
          action: 'update',
          changes_json: JSON.stringify({ name: ['アサヒ'] }),
        },
        { kind: 'delegatee_renamed', name: null },
      ],
      [{ entity_type: 'delegatee', entity_id: uuidv7(), action: 'archive' }, { kind: 'other' }],
      // 知らない組
      [userLog({ theme: [null, 'simple'] }), { kind: 'other' }],
      [userLog({}, 'delete'), { kind: 'other' }],
      [{ action: 'archive' }, { kind: 'other' }],
      [{ entity_type: 'connection', entity_id: uuidv7(), action: 'update' }, { kind: 'other' }],
      // 列の形でない changes_json も other にして、行は出す
      [{ action: 'update', changes_json: '[1, 2]' }, { kind: 'other' }],
    ];
    for (const [index, [overrides]] of cases.entries()) {
      await log(organization, { ...overrides, created_at: minutesLater(cases.length - index) });
    }
    const history = await read(target);
    expect(history.entries.map((entry) => entry.event)).toEqual(cases.map(([, event]) => event));
    // 名前の無い組（other）にも、値は足さない
    for (const entry of history.entries) {
      expect(Object.keys(entry).toSorted()).toEqual(['actor', 'created_at', 'event', 'id']);
    }
  });

  test('記録の名前がメールアドレスに見える（@ を含む）なら使わず、users の今の名前にする（ログインを待つ行は null）', async () => {
    const target = await createTarget();
    const linked = await createUser(target.organization, { name: '浜辺 ルイ' });
    const waiting = await createUser(target.organization, {
      login_provider: 'google',
      login_subject: null,
      login_email: 'rui.wait@example.com',
      claim_token_hash: 'c'.repeat(64),
      claim_expires_at: minutesLater(60 * 24),
      name: 'rui.wait@example.com',
      is_admin: 1,
    });
    const designation = (entityId: string, name: string, minutes: number) =>
      log(target.organization, {
        operator: OPERATOR_LOGIN_ID,
        entity_type: 'user',
        entity_id: entityId,
        action: 'create',
        changes_json: JSON.stringify({ is_admin: [null, 1], name: [null, name] }),
        created_at: minutesLater(minutes),
      });
    await designation(linked.id, 'rui@example.com', 2);
    await designation(waiting.id, 'rui.wait@example.com', 1);

    const res = await call(target);
    const text = await res.text();
    expect(text).not.toContain('@example.com');
    expect((JSON.parse(text) as History).entries.map((entry) => entry.event)).toEqual([
      { kind: 'admin_designated', name: '浜辺 ルイ' },
      { kind: 'admin_designated', name: null },
    ]);
  });

  test('別の組織の人やワークスペースを指す行は、名前を null にする（結ぶ表も組織で絞る）', async () => {
    const target = await createTarget();
    const other = await createTarget();
    const stranger = await createUser(other.organization, { name: '別組織 タロウ' });
    const strangerWorkspace = await createWorkspace(other.organization, other.admin.userId!, {
      name: '別組織のチーム',
    });
    await log(target.organization, {
      actor_user_id: stranger.id,
      entity_type: 'user',
      entity_id: stranger.id,
      action: 'update',
      changes_json: JSON.stringify({ is_admin: [0, 1] }),
      created_at: minutesLater(2),
    });
    await log(target.organization, {
      workspace_id: target.workspace.id,
      actor_user_id: target.admin.userId,
      entity_type: 'workspace',
      entity_id: strangerWorkspace.id,
      action: 'close',
      changes_json: JSON.stringify({ closed_at: [null, minutesLater(1)] }),
      created_at: minutesLater(1),
    });

    const res = await call(target);
    const text = await res.text();
    expect(text).not.toContain('別組織');
    expect((JSON.parse(text) as History).entries.map((entry) => [entry.actor, entry.event])).toEqual([
      [
        { kind: 'user', id: stranger.id, name: null },
        { kind: 'admin_designated', name: null },
      ],
      [
        { kind: 'user', id: target.admin.userId, name: '星野 澪' },
        { kind: 'workspace_closed', workspace_name: null },
      ],
    ]);
  });

  // 管理者の指名し直し（#217）で、まだログインしていない前の指名を消した記録。行は消えているので、名前は記録の前の値から取る
  test('運用者が前の指名を消した記録（user の delete）は admin_designation_removed で、名前は記録の GitHub のユーザー名。Google の待つ行は null', async () => {
    const target = await createTarget();
    const removed = (changes: unknown, minutes: number) =>
      log(target.organization, {
        operator: OPERATOR_LOGIN_ID,
        entity_type: 'user',
        // 消した行。users にはもう無い
        entity_id: uuidv7(),
        action: 'delete',
        changes_json: JSON.stringify(changes),
        created_at: minutesLater(minutes),
      });
    await removed(
      {
        is_admin: [1, null],
        name: ['sora-dev', null],
        login_provider: ['github', null],
        login_subject: ['9000000000088001', null],
      },
      4,
    );
    await removed({ is_admin: [1, null], name: [WAITING_USER_NAME_IN_LOG, null], login_provider: ['google', null] }, 3);
    // 記録の名前がメールアドレスに見えるなら使わない
    await removed({ is_admin: [1, null], name: ['sora.wait@example.com', null], login_provider: ['google', null] }, 2);
    // 名前の無い記録
    await removed({ is_admin: [1, null] }, 1);

    const res = await call(target);
    const text = await res.text();
    expect(text).not.toContain('9000000000088001');
    expect(text).not.toContain('@example.com');
    expect(text).not.toContain(WAITING_USER_NAME_IN_LOG);
    expect(text).not.toContain(OPERATOR_LOGIN_ID);
    expect((JSON.parse(text) as History).entries.map((entry) => [entry.actor, entry.event])).toEqual([
      [{ kind: 'operator' }, { kind: 'admin_designation_removed', name: 'sora-dev' }],
      [{ kind: 'operator' }, { kind: 'admin_designation_removed', name: null }],
      [{ kind: 'operator' }, { kind: 'admin_designation_removed', name: null }],
      [{ kind: 'operator' }, { kind: 'admin_designation_removed', name: null }],
    ]);
  });

  test('部分索引 change_logs_organization_history で引き、組織の行を全部は読まず、並べ替えも索引で済ませる', async () => {
    const target = await createTarget();
    const db = orgDb(env, target.organization.verified);
    for (const before of [null, { created_at: minutesLater(0), id: uuidv7() }]) {
      const plan = (await queryPlanForTest(env, organizationHistoryStatement(db, before))).join('\n');
      expect(plan, plan).toMatch(/SEARCH cl USING INDEX change_logs_organization_history \(organization_id=\?/);
      expect(plan, plan).not.toMatch(/TEMP B-TREE/);
      expect(plan, plan).not.toMatch(/^SCAN /m);
    }
  });

  test('リーダーと一般のメンバーは 403', async () => {
    const target = await createTarget();
    for (const person of [target.leader, target.member]) {
      const res = await call(target, {}, person.token);
      expect(res.status).toBe(403);
      expect(await errorCodeOf(res)).toBe('forbidden');
    }
  });

  test('形の合わないカーソルは 400', async () => {
    const target = await createTarget();
    const valid = { created_at: minutesLater(0), id: uuidv7() };
    for (const before of [
      { ...valid, created_at: '2030-01-01' },
      { ...valid, created_at: '2030-01-01T00:00:00Z' },
      { ...valid, created_at: '2030-01-01T09:00:00.000+09:00' },
      { created_at: valid.created_at },
      { ...valid, id: '' },
      { ...valid, id: 'x'.repeat(65) },
      'abc',
      123,
    ]) {
      const res = await call(target, { before });
      expect(res.status, JSON.stringify(before)).toBe(400);
      expect(await errorCodeOf(res)).toBe('invalid_input');
    }
    // null は最新から
    expect((await call(target, { before: null })).status).toBe(200);
  });
});
