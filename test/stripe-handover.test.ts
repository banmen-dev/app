// 請求管理者の交代と退会で、Stripe の顧客と契約を組織に残す（Issue #1904）。
// 顧客と契約は組織に結ぶので、担当者を足して外しても変わらず、新しい担当者がそのままポータルを開ける。
// Stripe の顧客が結ばれた組織では、契約の行が無くても最後の承諾済みの担当者を外せない（支払い方法と請求書を扱う人を0人にしない）。
// 退会（#1790、未実装）は、lastBillingAdministrations が返す組織があるうちは断る（同じ条件を使う）。
// 通知先のメールは、新しい担当者が Stripe のポータルで自分で変える（人の決定、2026-12-04）。アプリは Stripe の顧客を書き換えない
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { commonDb, lastBillingAdministrations } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  billingAdminInvite,
  billingAdminList,
  billingAdminRemove,
  billingInvitationRespond,
  billingOrganizationSummary,
  billingPortalStart,
  operatorBillingAdminInvite,
} from '../src/shared/operations/billing.ts';
import type { AnyOperationDefinition, OutputOf } from '../src/shared/operations/define.ts';
import { AT, createOrganization, type OrganizationFixture } from './factories.ts';
import { post } from './operations/harness.ts';
import { createPerson, getOperator, testEnv, type Person } from './operations/world.ts';
import { stripeEnv } from './stripe-helpers.ts';

const ORIGIN = new URL(testEnv.PUBLIC_ORIGIN).origin;
const PORTAL_URL = 'https://billing.stripe.com/p/session/test_FAKE1904handover';

type Sent = { url: string; method: string; form: URLSearchParams };

function fakeStripe() {
  const sent: Sent[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    const body = request.method === 'POST' ? await request.text() : '';
    sent.push({ url: request.url, method: request.method, form: new URLSearchParams(body) });
    return Response.json({ id: 'bps_FAKE1904', object: 'billing_portal.session', url: PORTAL_URL });
  });
  return { fetcher, sent, app: createApp(implementedOperations, { fetcher }) };
}

let globalFetch: MockInstance<typeof fetch>;

beforeEach(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
  globalFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('本物の fetch を呼んだ'));
});

afterEach(() => {
  expect(globalFetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

async function ok<D extends AnyOperationDefinition>(
  app: ReturnType<typeof createApp>,
  person: Person,
  definition: D,
  body: unknown = {},
  envOverride?: Env,
): Promise<OutputOf<D>> {
  const response = await post(app, definition, {
    token: person.token,
    body,
    ...(envOverride === undefined ? {} : { env: envOverride, origin: ORIGIN }),
  });
  expect(response.status, `${definition.name}: ${await response.clone().text()}`).toBe(200);
  return response.json();
}

async function insertContract(organization: { id: string }) {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q.insertInto('organization_contracts').values({
        organization_id: organization.id,
        plan: 'team',
        billing_interval: 'monthly',
        extra_10gb_units: 0,
        extra_50gb_units: 0,
        created_at: AT,
        updated_at: AT,
      }),
    ),
  ]);
}

async function linkCustomer(organization: { id: string }, customerId: string, subscriptionId: string | null) {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q.insertInto('stripe_customers').values({
        organization_id: organization.id,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscriptionId,
        created_at: AT,
        updated_at: AT,
      }),
    ),
  ]);
}

async function customerRow(organizationId: string) {
  const db = commonDb(env);
  return db.first(
    db.statement((q) => q.selectFrom('stripe_customers').selectAll().where('organization_id', '=', organizationId)),
  );
}

async function contractRow(organizationId: string) {
  const db = commonDb(env);
  return db.first(
    db.statement((q) =>
      q.selectFrom('organization_contracts').selectAll().where('organization_id', '=', organizationId),
    ),
  );
}

// 運用者が最初の担当者を指名し、本人が承諾する
async function firstAdministrator(app: ReturnType<typeof createApp>, organization: OrganizationFixture) {
  const person = await createPerson();
  const invitation = await ok(app, await getOperator(), operatorBillingAdminInvite, {
    slug: organization.slug,
    account_id: person.accountId,
  });
  await ok(app, person, billingInvitationRespond, { invitation_id: invitation.id, accept: true });
  return { person, id: invitation.id };
}

// 今の担当者が後任を指名し、後任が承諾する
async function successor(app: ReturnType<typeof createApp>, organization: OrganizationFixture, current: Person) {
  const person = await createPerson();
  const invitation = await ok(app, current, billingAdminInvite, {
    slug: organization.slug,
    account_id: person.accountId,
  });
  await ok(app, person, billingInvitationRespond, { invitation_id: invitation.id, accept: true });
  return { person, id: invitation.id };
}

const remove = (app: ReturnType<typeof createApp>, person: Person, slug: string, administratorId: string) =>
  post(app, billingAdminRemove, { token: person.token, body: { slug, administrator_id: administratorId } });

describe('担当者の交代で Stripe の顧客と契約が組織に残る', () => {
  test('指名、承諾、元の担当者の解除の後も、顧客、サブスクリプション、契約は変わらず、新しい担当者がポータルを開ける', async () => {
    const { app, sent } = fakeStripe();
    const organization = await createOrganization();
    await insertContract(organization);
    await linkCustomer(organization, 'cus_FAKE1904keep', 'sub_FAKE1904keep');
    const before = { customer: await customerRow(organization.id), contract: await contractRow(organization.id) };
    const first = await firstAdministrator(app, organization);
    const next = await successor(app, organization, first.person);

    expect((await remove(app, next.person, organization.slug, first.id)).status).toBe(200);

    expect(await customerRow(organization.id)).toEqual(before.customer);
    expect(await contractRow(organization.id)).toEqual(before.contract);
    // 交代は Stripe を呼ばない（通知先のメールは本人がポータルで変える）
    expect(sent).toEqual([]);

    const summary = await ok(app, next.person, billingOrganizationSummary, { slug: organization.slug }, stripeEnv());
    expect(summary).toEqual(expect.objectContaining({ portal: true, subscribed: true }));
    const opened = await ok(app, next.person, billingPortalStart, { slug: organization.slug }, stripeEnv());
    expect(opened.url).toBe(PORTAL_URL);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.form.get('customer')).toBe('cus_FAKE1904keep');
  });

  test('外された元の担当者は、ポータルも要約も担当外と同じ 404 になる', async () => {
    const { app, sent } = fakeStripe();
    const organization = await createOrganization();
    await insertContract(organization);
    await linkCustomer(organization, 'cus_FAKE1904gone', 'sub_FAKE1904gone');
    const first = await firstAdministrator(app, organization);
    const next = await successor(app, organization, first.person);
    expect((await remove(app, next.person, organization.slug, first.id)).status).toBe(200);

    for (const definition of [billingPortalStart, billingOrganizationSummary]) {
      const response = await post(app, definition, {
        token: first.person.token,
        body: { slug: organization.slug },
        env: stripeEnv(),
        origin: ORIGIN,
      });
      expect(response.status, definition.name).toBe(404);
    }
    expect(sent).toEqual([]);
  });
});

describe('Stripe の顧客が結ばれた組織の最後の担当者', () => {
  test('契約の行が無くても、Stripe の顧客が結ばれていれば最後の承諾済みの担当者は外せない', async () => {
    const { app } = fakeStripe();
    const organization = await createOrganization();
    // 支払いが済まずに終わった Checkout などで、顧客だけが結ばれた組織
    await linkCustomer(organization, 'cus_FAKE1904only', null);
    const first = await firstAdministrator(app, organization);

    expect((await remove(app, first.person, organization.slug, first.id)).status).toBe(409);
    const listed = await ok(app, first.person, billingAdminList, { slug: organization.slug });
    expect(listed.administrators.filter((row) => row.status === 'active')).toHaveLength(1);
  });

  test('顧客が結ばれていても、ほかに承諾済みの担当者がいれば外せる', async () => {
    const { app } = fakeStripe();
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1904pair', null);
    const first = await firstAdministrator(app, organization);
    const next = await successor(app, organization, first.person);

    expect((await remove(app, first.person, organization.slug, first.id)).status).toBe(200);
    const listed = await ok(app, next.person, billingAdminList, { slug: organization.slug });
    expect(listed.administrators.filter((row) => row.status === 'active')).toEqual([
      expect.objectContaining({ account_id: next.person.accountId }),
    ]);
  });

  test('顧客も契約も無い組織では、ほかの組織に顧客があっても、今のとおり最後の担当者を外せる', async () => {
    const { app } = fakeStripe();
    const other = await createOrganization();
    await linkCustomer(other, 'cus_FAKE1904other', null);
    await firstAdministrator(app, other);
    const organization = await createOrganization();
    const first = await firstAdministrator(app, organization);
    expect((await remove(app, first.person, organization.slug, first.id)).status).toBe(200);
  });

  test('2人の同時の自己解除でも、顧客が結ばれた組織の担当者は0人にならない', async () => {
    const { app } = fakeStripe();
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1904race', null);
    const first = await firstAdministrator(app, organization);
    const next = await successor(app, organization, first.person);

    const results = await Promise.all([
      remove(app, first.person, organization.slug, first.id),
      remove(app, next.person, organization.slug, next.id),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const survivor = results[0]!.status === 200 ? next.person : first.person;
    const listed = await ok(app, survivor, billingAdminList, { slug: organization.slug });
    expect(listed.administrators.filter((row) => row.status === 'active')).toHaveLength(1);
  });
});

describe('退会の道（#1790 が使う確かめ）', () => {
  test('契約か Stripe の顧客がある組織で、最後の承諾済みの担当者なら、その組織を返す', async () => {
    const { app } = fakeStripe();
    const contracted = await createOrganization();
    await insertContract(contracted);
    const customerOnly = await createOrganization();
    await linkCustomer(customerOnly, 'cus_FAKE1904leave', null);
    const shared = await createOrganization();
    await insertContract(shared);
    const plain = await createOrganization();

    const leaving = await createPerson();
    for (const organization of [contracted, customerOnly, shared, plain]) {
      const invitation = await ok(app, await getOperator(), operatorBillingAdminInvite, {
        slug: organization.slug,
        account_id: leaving.accountId,
      });
      await ok(app, leaving, billingInvitationRespond, { invitation_id: invitation.id, accept: true });
    }
    // 契約のある組織でも、ほかに承諾済みの担当者がいれば返さない
    await successor(app, shared, leaving);

    const held = await lastBillingAdministrations(commonDb(env), leaving.accountId);
    expect(held.map((row) => row.slug).sort()).toEqual([contracted.slug, customerOnly.slug].sort());
  });

  test('承諾待ちの人と担当の無い人は空を返す', async () => {
    const { app } = fakeStripe();
    const organization = await createOrganization();
    await insertContract(organization);
    const first = await firstAdministrator(app, organization);
    const pending = await createPerson();
    await ok(app, first.person, billingAdminInvite, { slug: organization.slug, account_id: pending.accountId });

    expect(await lastBillingAdministrations(commonDb(env), pending.accountId)).toEqual([]);
    expect(await lastBillingAdministrations(commonDb(env), (await createPerson()).accountId)).toEqual([]);
    expect((await lastBillingAdministrations(commonDb(env), first.person.accountId)).map((row) => row.slug)).toEqual([
      organization.slug,
    ]);
  });

  test('解除された担当者と辞退した人は数えず、残った1人の組織を返す', async () => {
    const { app } = fakeStripe();
    const organization = await createOrganization();
    await insertContract(organization);
    const first = await firstAdministrator(app, organization);
    const next = await successor(app, organization, first.person);
    expect((await remove(app, next.person, organization.slug, first.id)).status).toBe(200);
    const declining = await createPerson();
    const invitation = await ok(app, next.person, billingAdminInvite, {
      slug: organization.slug,
      account_id: declining.accountId,
    });
    await ok(app, declining, billingInvitationRespond, { invitation_id: invitation.id, accept: false });

    expect((await lastBillingAdministrations(commonDb(env), next.person.accountId)).map((row) => row.slug)).toEqual([
      organization.slug,
    ]);
    expect(await lastBillingAdministrations(commonDb(env), first.person.accountId)).toEqual([]);
    expect(await lastBillingAdministrations(commonDb(env), declining.accountId)).toEqual([]);
  });

  test('消す予定日を過ぎた組織は返さず、予定日の前の停止中の組織は返す', async () => {
    const { app } = fakeStripe();
    const due = await createOrganization();
    await insertContract(due);
    const pending = await createOrganization();
    await insertContract(pending);
    const leaving = await createPerson();
    for (const organization of [due, pending]) {
      const invitation = await ok(app, await getOperator(), operatorBillingAdminInvite, {
        slug: organization.slug,
        account_id: leaving.accountId,
      });
      await ok(app, leaving, billingInvitationRespond, { invitation_id: invitation.id, accept: true });
    }
    const db = commonDb(env);
    await db.batch([
      db.statement((q) =>
        q
          .updateTable('organizations')
          .set({ suspended_at: '2026-01-01T00:00:00.000Z', purge_on: '2026-01-31' })
          .where('id', '=', due.id),
      ),
      db.statement((q) =>
        q
          .updateTable('organizations')
          .set({ suspended_at: '2026-01-01T00:00:00.000Z', purge_on: '2099-12-31' })
          .where('id', '=', pending.id),
      ),
    ]);

    const held = await lastBillingAdministrations(db, leaving.accountId, new Date('2026-12-04T00:00:00.000Z'));
    expect(held.map((row) => row.slug)).toEqual([pending.slug]);
  });
});
