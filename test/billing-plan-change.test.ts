// 請求管理者による担当組織の契約の変更（billing-plan-change）の結合テスト。
// 契約を書く規則は組織の管理者の organization-plan-change と共通（organization-plan-write.ts）で、その細かい振る舞いは
// test/organization-plan-change.test.ts と test/operator-plan.test.ts が確かめる。権限の一覧は test/operation-registry.test.ts が回す。
// ここでは、承諾済みの担当者だけが変えられること（担当外、承諾待ち、解除後は 404）、停止中と自分用と個別の契約を断ること、
// 書く直前に解除されたら書かないこと、請求管理者の操作として組織の変更の履歴に残ることを確かめる
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { commonDb, orgDb } from '../src/server/db/index.ts';
import { outsideAccount } from '../src/server/operations/account.ts';
import { envWithD1Hooks, verifiedOrganizationForTest } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { billingPlanChange } from '../src/shared/operations/billing.ts';
import type { InputOf } from '../src/shared/operations/define.ts';
import { organizationHistory } from '../src/shared/operations/organization/organization-history.ts';
import { PLAN_LIMITS } from '../src/shared/organization-plan.ts';
import {
  AT,
  createOrganization,
  createPersonalOrganizationRow,
  uuidv7,
  type OrganizationFixture,
} from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createPerson, testEnv, type Person } from './operations/world.ts';

const app = createApp(implementedOperations);
const GIB = 1024 ** 3;

afterEach(() => {
  vi.restoreAllMocks();
});

type Body = InputOf<typeof billingPlanChange>;

const contractOf = (plan: 'team' | 'business' | 'custom', billing_interval: 'monthly' | 'yearly') => ({
  plan,
  billing_interval,
  extra_10gb_units: 0,
  extra_50gb_units: 0,
  custom_member_limit: plan === 'custom' ? 80 : null,
  custom_attachment_quota_bytes: null as number | null,
});

async function insertContract(organization: OrganizationFixture, contract: ReturnType<typeof contractOf>) {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q
        .insertInto('organization_contracts')
        .values({ organization_id: organization.id, created_at: AT, updated_at: AT, ...contract }),
    ),
  ]);
}

async function billingAdmin(
  organization: { id: string },
  person?: Person,
  status: 'active' | 'pending' | 'revoked' = 'active',
) {
  const admin = person ?? (await createPerson());
  const db = commonDb(env);
  const id = uuidv7();
  await db.batch([
    db.statement((q) =>
      q.insertInto('billing_administrators').values({
        id,
        organization_id: organization.id,
        account_id: admin.accountId,
        status,
        invited_by: admin.accountId,
        is_bootstrap: 0,
        created_at: AT,
        updated_at: AT,
      }),
    ),
  ]);
  return { admin, id };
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

const change = (person: Person, body: Body, testEnv?: Env) =>
  post(app, billingPlanChange, { token: person.token, body, ...(testEnv === undefined ? {} : { env: testEnv }) });

const team = (slug: string, expected: Body['expected'] = null): Body => ({
  slug,
  plan: 'team',
  billing_interval: 'monthly',
  expected,
});

describe('billing-plan-change', () => {
  test('承諾済みの請求管理者が未契約の組織をチーム・月払いにすると、契約ができ、上限がチームの値になり、お試しが終わる', async () => {
    const organization = await createOrganization({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
      trial_ends_on: '2026-12-31',
    });
    const { admin } = await billingAdmin(organization);
    const res = await change(admin, team(organization.slug));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ contract: contractOf('team', 'monthly'), ...PLAN_LIMITS.team });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await organizationRow(organization.id)).toMatchObject({ ...PLAN_LIMITS.team, trial_ends_on: null });
  });

  test('変更は組織の変更の履歴に、請求管理者の操作として残り、アカウントの ID も名前も返さない', async () => {
    const organization = await createOrganization({ member_limit: 15, attachment_quota_bytes: 30 * GIB });
    await insertContract(organization, contractOf('team', 'monthly'));
    const { admin } = await billingAdmin(organization);
    const res = await change(admin, {
      slug: organization.slug,
      plan: 'business',
      billing_interval: 'yearly',
      expected: contractOf('team', 'monthly'),
    });
    expect(res.status).toBe(200);
    const logs = await organizationLogs(organization.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actor_user_id: null,
      operator: null,
      billing_account_id: admin.accountId,
      entity_id: organization.id,
      action: 'update',
      workspace_id: null,
    });
    expect(JSON.parse(logs[0]!.changes_json)).toMatchObject({
      plan: ['team', 'business'],
      billing_interval: ['monthly', 'yearly'],
    });

    const orgAdmin = await createPerson({ organization, admin: true });
    const history = await post(app, organizationHistory, { slug: organization.slug, token: orgAdmin.token });
    expect(history.status).toBe(200);
    const body = await history.json();
    expect(body).toMatchObject({
      entries: [
        {
          actor: { kind: 'billing_admin' },
          event: {
            kind: 'organization_plan_changed',
            from: { plan: 'team', billing_interval: 'monthly' },
            to: { plan: 'business', billing_interval: 'yearly' },
          },
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain(admin.accountId);
  });

  test('同じ契約のまま上限だけが揃うと、履歴に請求管理者の上限の変更として出る', async () => {
    const organization = await createOrganization({ member_limit: 20, attachment_quota_bytes: 30 * GIB });
    await insertContract(organization, contractOf('team', 'monthly'));
    const { admin } = await billingAdmin(organization);
    expect((await change(admin, team(organization.slug, contractOf('team', 'monthly')))).status).toBe(200);
    const orgAdmin = await createPerson({ organization, admin: true });
    const history = await post(app, organizationHistory, { slug: organization.slug, token: orgAdmin.token });
    expect(await history.json()).toMatchObject({
      entries: [
        {
          actor: { kind: 'billing_admin' },
          event: { kind: 'organization_quota_changed', member_limit: [20, PLAN_LIMITS.team.member_limit] },
        },
      ],
    });
  });

  test('担当外、承諾待ち、解除済みの人と、存在しない組織は 404 で、何も変えない', async () => {
    const organization = await createOrganization({ member_limit: 20 });
    const outsider = await createPerson();
    const { admin: pending } = await billingAdmin(organization, undefined, 'pending');
    const { admin: revoked } = await billingAdmin(organization, undefined, 'revoked');
    // 組織の管理者でも、請求管理者でなければ変えられない（組織の管理者は organization-plan-change を使う）
    const orgAdmin = await createPerson({ organization, admin: true });
    for (const person of [outsider, pending, revoked, orgAdmin]) {
      const res = await change(person, team(organization.slug));
      expect(res.status).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    }
    const res = await change(outsider, team('no-such-organization'));
    expect(res.status).toBe(404);
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20 });
  });

  test('ほかの組織の請求管理者は、その組織を変えられない（404）', async () => {
    const mine = await createOrganization();
    const other = await createOrganization({ member_limit: 20 });
    const { admin } = await billingAdmin(mine);
    const res = await change(admin, team(other.slug));
    expect(res.status).toBe(404);
    expect(await contractRow(other.id)).toBeUndefined();
  });

  test('停止中の組織は 403 の organization_suspended で、何も変えない', async () => {
    const organization = await createOrganization({ member_limit: 20, suspended_at: AT });
    const { admin } = await billingAdmin(organization);
    const res = await change(admin, team(organization.slug));
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('organization_suspended');
    expect(await contractRow(organization.id)).toBeUndefined();
  });

  test('個別の契約は 409 の custom_contract、自分用は 409 の personal_organization', async () => {
    const organization = await createOrganization({ member_limit: 80 });
    await insertContract(organization, contractOf('custom', 'yearly'));
    const { admin } = await billingAdmin(organization);
    const custom = await change(admin, team(organization.slug, contractOf('custom', 'yearly')));
    expect(custom.status).toBe(409);
    expect(await custom.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'custom_contract' } } });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'custom' });

    const owner = await createPerson();
    const personal = await createPersonalOrganizationRow(owner.accountId);
    await billingAdmin(personal, owner);
    const res = await change(owner, team(personal.slug));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { code: 'conflict', details: { reason: 'personal_organization' } },
    });
  });

  test('開いた後に別の人が契約を変えていたら（expected が今と違う）409 で、何も変えない', async () => {
    const organization = await createOrganization({ ...PLAN_LIMITS.business });
    await insertContract(organization, contractOf('business', 'yearly'));
    const { admin } = await billingAdmin(organization);
    const res = await change(admin, team(organization.slug, contractOf('team', 'monthly')));
    expect(res.status).toBe(409);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
  });

  test('契約を読んだ後、書く前に担当を解除されたら、契約も上限も書かず 404', async () => {
    const organization = await createOrganization({ member_limit: 20, trial_ends_on: '2026-12-31' });
    const { admin, id } = await billingAdmin(organization);
    let revoked = false;
    const hooked = envWithD1Hooks(testEnv, {
      afterQuery: async (sql) => {
        if (revoked || !sql.includes('"due_in_database"')) return;
        revoked = true;
        const db = commonDb(env);
        await db.batch([
          db.statement((q) =>
            q.updateTable('billing_administrators').set({ status: 'revoked', updated_at: AT }).where('id', '=', id),
          ),
        ]);
      },
    });
    const res = await change(admin, team(organization.slug), hooked);
    expect(revoked).toBe(true);
    expect(res.status).toBe(404);
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20, trial_ends_on: '2026-12-31' });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });
  test('履歴を足す口は、承諾済みの担当でない組織には書かない', async () => {
    const organization = await createOrganization();
    const outsider = await createPerson();
    const { admin: pending } = await billingAdmin(organization, undefined, 'pending');
    for (const person of [outsider, pending]) {
      await expect(
        outsideAccount(env, person.accountId, AT).logBillingPlanChange(
          organization.id,
          { plan: [null, 'team'] },
          new Date(AT),
        ),
      ).rejects.toThrow();
    }
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });
  test('今と同じ契約を送ると何も書かず、履歴も増えない', async () => {
    const organization = await createOrganization({ ...PLAN_LIMITS.team });
    await insertContract(organization, contractOf('team', 'monthly'));
    const { admin } = await billingAdmin(organization);
    const res = await change(admin, team(organization.slug, contractOf('team', 'monthly')));
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ updated_at: AT });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('契約のある組織で、読んだ後に停止されたら 403、解除されたら 404 で、契約を変えない', async () => {
    for (const race of ['suspend', 'revoke'] as const) {
      const organization = await createOrganization({ ...PLAN_LIMITS.team });
      await insertContract(organization, contractOf('team', 'monthly'));
      const { admin, id } = await billingAdmin(organization);
      let armed = true;
      const hooked = envWithD1Hooks(testEnv, {
        afterQuery: async (sql) => {
          if (!armed || !sql.includes('"due_in_database"')) return;
          armed = false;
          const db = commonDb(env);
          await db.batch([
            race === 'suspend'
              ? db.statement((q) =>
                  q.updateTable('organizations').set({ suspended_at: AT }).where('id', '=', organization.id),
                )
              : db.statement((q) =>
                  q
                    .updateTable('billing_administrators')
                    .set({ status: 'revoked', updated_at: AT })
                    .where('id', '=', id),
                ),
          ]);
        },
      });
      const res = await change(
        admin,
        { slug: organization.slug, plan: 'pro', billing_interval: 'monthly', expected: contractOf('team', 'monthly') },
        hooked,
      );
      expect(armed, race).toBe(false);
      expect(res.status, race).toBe(race === 'suspend' ? 403 : 404);
      expect(await contractRow(organization.id), race).toMatchObject({ plan: 'team', updated_at: AT });
      expect(await organizationRow(organization.id), race).toMatchObject({ ...PLAN_LIMITS.team });
    }
  });

  test('履歴を書けなくても成功し、ログに組織の ID、前後の値、日時、例外の名前だけを残す', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const organization = await createOrganization({ member_limit: 15, attachment_quota_bytes: 30 * GIB });
    const { admin } = await billingAdmin(organization);
    const failing = envWithD1Hooks(testEnv, {
      beforeBatch: (sqls) => {
        if (sqls.some((sql) => sql.startsWith('insert into "change_logs"'))) throw new Error('secret SQL detail');
      },
    });
    const res = await change(admin, team(organization.slug), failing);
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
    const logged = errorLog.mock.calls
      .map(([line]) => String(line))
      .find((line) => line.includes('billing-plan-change'));
    expect(logged).toBeDefined();
    expect(logged).toContain(organization.id);
    expect(logged).not.toContain('secret SQL detail');
  });
});
