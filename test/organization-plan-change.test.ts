// 組織の管理者による契約の変更（organization-plan-change）の結合テスト。
// 契約を書く規則は運用者の organization-plan-update と共通（organization-plan-write.ts）で、その細かい振る舞い（同時の変更、
// 消す予定日、上限の通知）は test/operator-plan.test.ts が確かめる。組織の分離と権限の一覧は test/operation-registry.test.ts が回す。
// ここでは、管理者だけが変えられること、定額プランだけを選べること、自分用と個別を断ること、上限とお試し、追加容量の口数、
// expected の照合、変えた管理者の操作として履歴に残ることを確かめる
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { commonDb, orgDb } from '../src/server/db/index.ts';
import { envWithD1Hooks, verifiedOrganizationForTest } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import type { InputOf } from '../src/shared/operations/define.ts';
import { organizationPlanChange } from '../src/shared/operations/organization/index.ts';
import { organizationHistory } from '../src/shared/operations/organization/organization-history.ts';
import { PLAN_LIMITS } from '../src/shared/organization-plan.ts';
import { createOrganization, createPersonalOrganizationRow, createWorkspace } from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createPerson, suspendAfterEntering, testEnv } from './operations/world.ts';

const app = createApp(implementedOperations);
const GIB = 1024 ** 3;
const AT = '2026-10-20T00:00:00.000Z';

afterEach(() => {
  vi.restoreAllMocks();
});

type Body = InputOf<typeof organizationPlanChange>;

const contractOf = (
  plan: 'team' | 'business' | 'custom' | 'personal',
  billing_interval: 'monthly' | 'yearly',
  extra: { extra_10gb_units?: number; extra_50gb_units?: number; custom_member_limit?: number | null } = {},
) => ({
  plan,
  billing_interval,
  extra_10gb_units: extra.extra_10gb_units ?? 0,
  extra_50gb_units: extra.extra_50gb_units ?? 0,
  custom_member_limit: extra.custom_member_limit ?? null,
  custom_attachment_quota_bytes: null as number | null,
});

async function insertContract(organizationId: string, contract: ReturnType<typeof contractOf>) {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q
        .insertInto('organization_contracts')
        .values({ organization_id: organizationId, created_at: AT, updated_at: AT, ...contract }),
    ),
  ]);
}

async function organizationRow(id: string) {
  const db = commonDb(env);
  return db.first(db.statement((q) => q.selectFrom('organizations').selectAll().where('id', '=', id)));
}

async function contractRow(organizationId: string) {
  const db = commonDb(env);
  return db.first(
    db.statement((q) =>
      q.selectFrom('organization_contracts').selectAll().where('organization_id', '=', organizationId),
    ),
  );
}

async function organizationLogs(organizationId: string) {
  const db = orgDb(env, verifiedOrganizationForTest(organizationId));
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .selectAll()
        .where('organization_id', '=', organizationId)
        .where('entity_type', '=', 'organization')
        .orderBy('created_at'),
    ),
  );
}

const change = (slug: string, token: string, body: Body) => post(app, organizationPlanChange, { slug, token, body });

describe('organization-plan-change', () => {
  test('未契約の組織の管理者がチーム・月払いにすると、契約の行ができ、上限がチームの値になり、お試しが終わる', async () => {
    const organization = await createOrganization({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
      trial_ends_on: '2026-12-31',
    });
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'team',
      billing_interval: 'monthly',
      expected: null,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ contract: contractOf('team', 'monthly'), ...PLAN_LIMITS.team });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await organizationRow(organization.id)).toMatchObject({ ...PLAN_LIMITS.team, trial_ends_on: null });
  });

  test('契約のある組織をビジネス・年払いに変えると、追加容量の口数は残り、上限に足す', async () => {
    const organization = await createOrganization({ member_limit: 15, attachment_quota_bytes: 40 * GIB });
    await insertContract(organization.id, contractOf('team', 'monthly', { extra_10gb_units: 1 }));
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'business',
      billing_interval: 'yearly',
      expected: contractOf('team', 'monthly', { extra_10gb_units: 1 }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      contract: contractOf('business', 'yearly', { extra_10gb_units: 1 }),
      member_limit: 30,
      attachment_quota_bytes: 110 * GIB,
    });
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: 30,
      attachment_quota_bytes: 110 * GIB,
    });
  });

  test('変更の履歴に、変えた管理者の操作として前後の契約が残り、組織の変更の履歴にプランの変更として出る', async () => {
    const organization = await createOrganization({ member_limit: 15, attachment_quota_bytes: 30 * GIB });
    await insertContract(organization.id, contractOf('team', 'monthly'));
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'pro',
      billing_interval: 'monthly',
      expected: contractOf('team', 'monthly'),
    });
    expect(res.status).toBe(200);
    const logs = await organizationLogs(organization.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actor_user_id: admin.userId,
      operator: null,
      entity_id: organization.id,
      action: 'update',
      workspace_id: null,
    });
    expect(JSON.parse(logs[0]!.changes_json)).toEqual({
      plan: ['team', 'pro'],
      billing_interval: ['monthly', 'monthly'],
      member_limit: [15, 50],
      attachment_quota_bytes: [30 * GIB, 100 * GIB],
    });

    const history = await post(app, organizationHistory, { slug: organization.slug, token: admin.token });
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      entries: [
        {
          actor: { kind: 'user', id: admin.userId },
          event: {
            kind: 'organization_plan_changed',
            from: { plan: 'team', billing_interval: 'monthly' },
            to: { plan: 'pro', billing_interval: 'monthly' },
          },
        },
      ],
    });
  });

  test('同じ契約のまま上限だけが揃うと、履歴に上限の変更として出る', async () => {
    const organization = await createOrganization({ member_limit: 20, attachment_quota_bytes: 30 * GIB });
    await insertContract(organization.id, contractOf('team', 'monthly'));
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'team',
      billing_interval: 'monthly',
      expected: contractOf('team', 'monthly'),
    });
    expect(res.status).toBe(200);
    const history = await post(app, organizationHistory, { slug: organization.slug, token: admin.token });
    expect(await history.json()).toMatchObject({
      entries: [
        {
          actor: { kind: 'user', id: admin.userId },
          event: { kind: 'organization_quota_changed', member_limit: [20, PLAN_LIMITS.team.member_limit] },
        },
      ],
    });
  });

  test('今と同じ契約を送ると何も書かず、今の契約を返す', async () => {
    const organization = await createOrganization({ ...PLAN_LIMITS.team });
    await insertContract(organization.id, contractOf('team', 'monthly'));
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'team',
      billing_interval: 'monthly',
      expected: contractOf('team', 'monthly'),
    });
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ updated_at: AT });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('開いた後に別の人が契約を変えていたら（expected が今と違う）409 で、何も変えない', async () => {
    const organization = await createOrganization({ ...PLAN_LIMITS.business });
    await insertContract(organization.id, contractOf('business', 'yearly'));
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'pro',
      billing_interval: 'yearly',
      expected: contractOf('team', 'monthly'),
    });
    expect(res.status).toBe(409);
    expect(await errorCodeOf(res)).toBe('conflict');
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', updated_at: AT });
    expect(await organizationRow(organization.id)).toMatchObject(PLAN_LIMITS.business);
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('個別の契約の組織は 409 の custom_contract で、契約を変えない', async () => {
    const organization = await createOrganization({ member_limit: 80, attachment_quota_bytes: 200 * GIB });
    const custom = contractOf('custom', 'yearly', { custom_member_limit: 80 });
    await insertContract(organization.id, { ...custom, custom_attachment_quota_bytes: 200 * GIB });
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'pro',
      billing_interval: 'yearly',
      expected: { ...custom, custom_attachment_quota_bytes: 200 * GIB },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'custom_contract' } } });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'custom', updated_at: AT });
  });

  test('自分用の組織は 409 の personal_organization', async () => {
    const owner = await createPerson();
    const organization = await createPersonalOrganizationRow(owner.accountId);
    const admin = await createPerson({ organization, admin: true });
    const res = await change(organization.slug, admin.token, {
      plan: 'small',
      billing_interval: 'monthly',
      expected: null,
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { code: 'conflict', details: { reason: 'personal_organization' } },
    });
    expect(await contractRow(organization.id)).toBeUndefined();
  });

  test('入った後に停止された組織は、管理者は変えられず（403）、運用者の契約の変更とは違い何も書かない', async () => {
    const organization = await createOrganization({ member_limit: 20, attachment_quota_bytes: 40 * GIB });
    const admin = await createPerson({ organization, admin: true });
    const racing = suspendAfterEntering(testEnv, organization.id);
    const res = await post(app, organizationPlanChange, {
      slug: organization.slug,
      token: admin.token,
      body: { plan: 'pro', billing_interval: 'monthly', expected: null },
      env: racing.env,
    });
    expect(racing.suspended()).toBe(true);
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('organization_suspended');
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
    });
  });

  test('契約を読んだ後、書く前に停止されたら、契約も上限もお試しの期限も書かず 403', async () => {
    const organization = await createOrganization({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
      trial_ends_on: '2026-12-31',
    });
    const admin = await createPerson({ organization, admin: true });
    let armed = true;
    const racing = envWithD1Hooks(testEnv, {
      afterQuery: async (sql) => {
        if (!armed || !sql.includes('"due_in_database"')) return;
        armed = false;
        const db = commonDb(env);
        await db.batch([
          db.statement((q) =>
            q.updateTable('organizations').set({ suspended_at: AT }).where('id', '=', organization.id),
          ),
        ]);
      },
    });
    const res = await post(app, organizationPlanChange, {
      slug: organization.slug,
      token: admin.token,
      body: { plan: 'pro', billing_interval: 'monthly', expected: null },
      env: racing,
    });
    expect(armed).toBe(false);
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('organization_suspended');
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
      trial_ends_on: '2026-12-31',
    });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('今の人数を下回るプランにも変えられる（今いる人は残り、招待だけが止まる。段階を下げたときと同じ）', async () => {
    const organization = await createOrganization({ member_limit: 15, attachment_quota_bytes: 30 * GIB });
    const admin = await createPerson({ organization, admin: true });
    const workspace = await createWorkspace(organization, admin.userId!);
    for (let i = 0; i < 4; i++) {
      await createPerson({ organization, membership: { workspaceId: workspace.id, role: 'member' } });
    }
    const res = await change(organization.slug, admin.token, {
      plan: 'small',
      billing_interval: 'monthly',
      expected: null,
    });
    expect(res.status).toBe(200);
    expect(await organizationRow(organization.id)).toMatchObject(PLAN_LIMITS.small);
  });

  test('個別（custom）とパーソナルは選べない（400）', async () => {
    const organization = await createOrganization();
    const admin = await createPerson({ organization, admin: true });
    for (const plan of ['custom', 'personal']) {
      const res = await post(app, organizationPlanChange, {
        slug: organization.slug,
        token: admin.token,
        body: { plan, billing_interval: 'monthly', expected: null } as unknown as Body,
      });
      expect(res.status).toBe(400);
    }
    expect(await contractRow(organization.id)).toBeUndefined();
  });

  test('メンバーは変えられず、契約も上限も変わらない', async () => {
    const organization = await createOrganization({ member_limit: 20, attachment_quota_bytes: 40 * GIB });
    const admin = await createPerson({ organization, admin: true });
    const workspace = await createWorkspace(organization, admin.userId!);
    const member = await createPerson({ organization, membership: { workspaceId: workspace.id, role: 'leader' } });
    const res = await change(organization.slug, member.token, {
      plan: 'pro',
      billing_interval: 'monthly',
      expected: null,
    });
    expect(res.status).toBe(403);
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
    });
  });

  test('別の組織の管理者は、その組織の契約を変えられない（404）', async () => {
    const target = await createOrganization({ member_limit: 20, attachment_quota_bytes: 40 * GIB });
    const other = await createOrganization();
    const admin = await createPerson({ organization: other, admin: true });
    const res = await change(target.slug, admin.token, { plan: 'pro', billing_interval: 'monthly', expected: null });
    expect(res.status).toBe(404);
    expect(await contractRow(target.id)).toBeUndefined();
    expect(await contractRow(other.id)).toBeUndefined();
  });

  test('履歴を書けなくても成功し、ログに組織の ID、前後の値、日時、例外の名前だけを残す', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const organization = await createOrganization({ member_limit: 15, attachment_quota_bytes: 30 * GIB });
    const admin = await createPerson({ organization, admin: true });
    const failing = envWithD1Hooks(testEnv, {
      beforeBatch: (sqls) => {
        if (sqls.some((sql) => sql.startsWith('insert into "change_logs"'))) throw new Error('secret SQL detail');
      },
    });
    const res = await post(app, organizationPlanChange, {
      slug: organization.slug,
      token: admin.token,
      body: { plan: 'team', billing_interval: 'monthly', expected: null },
      env: failing,
    });
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
    const logged = errorLog.mock.calls
      .map(([line]) => String(line))
      .find((line) => line.includes('organization-plan-change'));
    expect(logged).toBeDefined();
    expect(logged).toContain(organization.id);
    expect(logged).not.toContain('secret SQL detail');
  });
});
