// Stripe Checkout を作る操作（organization-checkout-start、billing-checkout-start。Issue #1902）と、
// 請求のフラグがオンのときの契約の直接の変更（organization-plan-change、billing-plan-change）と、画面の呼び分けの値（checkout_enabled）。
// Stripe は createApp の fetcher を差し替えて受け、送った form と Idempotency-Key を読む。本物の fetch は呼ばせない
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { commonDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  billingCheckoutStart,
  billingOrganizationSummary,
  billingPlanChange,
} from '../src/shared/operations/billing.ts';
import type { AnyOperationDefinition } from '../src/shared/operations/define.ts';
import { organizationPlanUpdate } from '../src/shared/operations/operator/index.ts';
import { organizationInfo, organizationPlanChange } from '../src/shared/operations/organization/index.ts';
import { organizationCheckoutStart } from '../src/shared/operations/organization/organization-checkout-start.ts';
import { PLAN_LIMITS } from '../src/shared/organization-plan.ts';
import {
  AT,
  createOrganization,
  createPersonalOrganizationRow,
  uuidv7,
  type OrganizationFixture,
} from './factories.ts';
import { bearerFor } from './operations/api-token.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import {
  createPerson,
  createPersonalTarget,
  createTarget,
  getOperator,
  testEnv,
  withNewSession,
  type Person,
} from './operations/world.ts';
import { FAKE_STRIPE_PRICES, FAKE_STRIPE_SECRET_KEY, stripeEnv } from './stripe-helpers.ts';

const GIB = 1024 ** 3;
// 時計を止める時刻。Idempotency-Key は UTC の分まで（秒とミリ秒は落とす）
const NOW = new Date('2026-12-04T10:15:42.123Z');
const MINUTE = '2026-12-04T10:15';
// Checkout の期限（UNIX 秒）。分の頭から 1 時間
const expiresAt = (minute: string) => String(Date.parse(`${minute}:00.000Z`) / 1000 + 60 * 60);
const ORIGIN = testEnv.PUBLIC_ORIGIN;
const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_FAKE1902';
// Stripe の応答に混ぜ、ログに出ないことを確かめる値（架空）
const CUSTOMER_EMAIL = 'aoba-checkout@example.test';

type Sent = { url: string; method: string; headers: Headers; form: URLSearchParams };

// Stripe の偽物。送られた要求を記録し、respond が返す応答（省略は Checkout の URL を持つ成功）を返す
function fakeStripe(respond?: (request: Request) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    const body = request.method === 'POST' ? await request.text() : '';
    sent.push({ url: request.url, method: request.method, headers: request.headers, form: new URLSearchParams(body) });
    if (respond !== undefined) return respond(request);
    return Response.json({
      id: 'cs_test_FAKE1902',
      object: 'checkout.session',
      url: CHECKOUT_URL,
      customer_email: CUSTOMER_EMAIL,
    });
  });
  return { fetcher, sent, app: createApp(implementedOperations, { fetcher }) };
}

let logSpies: MockInstance[];
let globalFetch: MockInstance<typeof fetch>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  globalFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('本物の fetch を呼んだ'));
});

afterEach(() => {
  // ログに Stripe のキー、Stripe が返した顧客のメールを出さない（どの場合も）
  const lines = logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
  for (const line of lines) {
    expect(line).not.toContain(FAKE_STRIPE_SECRET_KEY);
    expect(line).not.toContain(CUSTOMER_EMAIL);
  }
  expect(globalFetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function contractRow(organizationId: string) {
  const db = commonDb(env);
  return db.first(
    db.statement((q) =>
      q.selectFrom('organization_contracts').selectAll().where('organization_id', '=', organizationId),
    ),
  );
}

async function organizationRow(id: string) {
  const db = commonDb(env);
  return db.first(db.statement((q) => q.selectFrom('organizations').selectAll().where('id', '=', id)));
}

const contractOf = (plan: 'team' | 'business' | 'custom', billing_interval: 'monthly' | 'yearly') => ({
  plan,
  billing_interval,
  extra_10gb_units: 0,
  extra_50gb_units: 0,
  custom_member_limit: plan === 'custom' ? 80 : null,
  custom_attachment_quota_bytes: null as number | null,
});

async function insertContract(organization: { id: string }, contract: ReturnType<typeof contractOf>) {
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q
        .insertInto('organization_contracts')
        .values({ organization_id: organization.id, created_at: AT, updated_at: AT, ...contract }),
    ),
  ]);
}

async function linkCustomer(organization: { id: string }, customerId: string, subscriptionId: string | null = null) {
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

async function billingAdmin(
  organization: { id: string },
  person?: Person,
  status: 'active' | 'pending' | 'revoked' = 'active',
) {
  const admin = person ?? (await createPerson());
  const db = commonDb(env);
  await db.batch([
    db.statement((q) =>
      q.insertInto('billing_administrators').values({
        id: uuidv7(),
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
  return admin;
}

// 組織の管理者がいる、未契約のチーム用の組織（上限はどのプランの値とも違う）
async function teamWithAdmin(overrides: Parameters<typeof createOrganization>[0] = {}) {
  const organization = await createOrganization({ member_limit: 20, attachment_quota_bytes: 40 * GIB, ...overrides });
  const admin = await createPerson({ organization, admin: true });
  return { organization, admin };
}

type CheckoutBody = { plan: 'small' | 'team' | 'business' | 'pro'; billing_interval: 'monthly' | 'yearly' };

const orgCheckout = (
  app: ReturnType<typeof createApp>,
  organization: OrganizationFixture | { slug: string },
  person: Person,
  body: CheckoutBody = { plan: 'team', billing_interval: 'monthly' },
  testEnvOverride: Env = stripeEnv(),
) => post(app, organizationCheckoutStart, { slug: organization.slug, token: person.token, body, env: testEnvOverride });

const billingCheckout = (
  app: ReturnType<typeof createApp>,
  slug: string,
  person: Person,
  body: CheckoutBody = { plan: 'team', billing_interval: 'monthly' },
  testEnvOverride: Env = stripeEnv(),
) => post(app, billingCheckoutStart, { token: person.token, body: { slug, ...body }, env: testEnvOverride });

async function expectError(res: Response, status: number, code: string, reason?: string) {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string; details?: unknown } };
  expect(body.error.code).toBe(code);
  if (reason !== undefined) expect(body.error.details).toEqual({ reason });
}

describe('完了条件: 組織の管理者が Checkout を作る（organization-checkout-start）', () => {
  test('未契約の組織の管理者がチーム・月払いを選ぶと、Stripe に Checkout を作り、その URL を返す。契約はまだ書かない', async () => {
    const { organization, admin } = await teamWithAdmin({ trial_ends_on: '2026-12-31' });
    const stripe = fakeStripe();
    const res = await orgCheckout(stripe.app, organization, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: CHECKOUT_URL });

    expect(stripe.sent).toHaveLength(1);
    const [sent] = stripe.sent;
    expect(sent!.method).toBe('POST');
    expect(sent!.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(sent!.headers.get('Authorization')).toBe(`Bearer ${FAKE_STRIPE_SECRET_KEY}`);
    expect(Object.fromEntries(sent!.form)).toEqual({
      mode: 'subscription',
      'line_items[0][price]': 'price_FAKEteamMonthly',
      'line_items[0][quantity]': '1',
      'allowed_payment_method_types[0]': 'card',
      client_reference_id: organization.id,
      'subscription_data[metadata][organization_id]': organization.id,
      'metadata[organization_id]': organization.id,
      success_url: `${ORIGIN}/${organization.slug}/admin?checkout=success`,
      cancel_url: `${ORIGIN}/${organization.slug}/admin?checkout=cancel`,
      expires_at: expiresAt(MINUTE),
    });
    // 顧客が結ばれていなければ customer を送らない（Checkout が作る）
    expect(sent!.form.has('customer')).toBe(false);
    // Stripe の API の版 2026-09-30.endive 以降は payment_method_types を 400 で断るので、前の名前を送らない
    expect(sent!.form.has('payment_method_types[0]')).toBe(false);
    expect(sent!.headers.get('Idempotency-Key')).toBe(`checkout:${organization.id}:team:monthly:admin:new:${MINUTE}`);

    // 支払いが済むまで契約も上限もお試しも変えない（反映は webhook）
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
      trial_ends_on: '2026-12-31',
    });
  });

  test('ビジネス・年払いは、その Price と、プランと周期を含む Idempotency-Key で送る', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe();
    const res = await orgCheckout(stripe.app, organization, admin, { plan: 'business', billing_interval: 'yearly' });
    expect(res.status).toBe(200);
    expect(stripe.sent[0]!.form.get('line_items[0][price]')).toBe('price_FAKEbusinessYearly');
    expect(stripe.sent[0]!.headers.get('Idempotency-Key')).toBe(
      `checkout:${organization.id}:business:yearly:admin:new:${MINUTE}`,
    );
  });

  test('同じ分に同じ選び方で2回押すと同じ Idempotency-Key、分が変わるか選び方が違えば別の値', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe();
    expect((await orgCheckout(stripe.app, organization, admin)).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-04T10:15:59.999Z'));
    expect((await orgCheckout(stripe.app, organization, admin)).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-04T10:16:00.000Z'));
    expect((await orgCheckout(stripe.app, organization, admin)).status).toBe(200);
    expect(
      (await orgCheckout(stripe.app, organization, admin, { plan: 'team', billing_interval: 'yearly' })).status,
    ).toBe(200);
    const keys = stripe.sent.map((sent) => sent.headers.get('Idempotency-Key'));
    expect(keys).toEqual([
      `checkout:${organization.id}:team:monthly:admin:new:2026-12-04T10:15`,
      `checkout:${organization.id}:team:monthly:admin:new:2026-12-04T10:15`,
      `checkout:${organization.id}:team:monthly:admin:new:2026-12-04T10:16`,
      `checkout:${organization.id}:team:yearly:admin:new:2026-12-04T10:16`,
    ]);
  });

  test('結ばれた顧客があれば customer にその ID を送る', async () => {
    const { organization, admin } = await teamWithAdmin();
    await linkCustomer(organization, 'cus_FAKE1902linked');
    const stripe = fakeStripe();
    expect((await orgCheckout(stripe.app, organization, admin)).status).toBe(200);
    expect(stripe.sent[0]!.form.get('customer')).toBe('cus_FAKE1902linked');
  });

  test('ベータの間に直接変えた契約（サブスクリプションなし）のある組織も、Checkout を作れる', async () => {
    const { organization, admin } = await teamWithAdmin({ ...PLAN_LIMITS.team });
    await insertContract(organization, contractOf('team', 'monthly'));
    const stripe = fakeStripe();
    const res = await orgCheckout(stripe.app, organization, admin, { plan: 'business', billing_interval: 'monthly' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: CHECKOUT_URL });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });
});

describe('完了条件: 請求管理者が Checkout を作る（billing-checkout-start）', () => {
  test('承諾済みの請求管理者は、担当組織の Checkout を作り、戻り先は請求の画面', async () => {
    const organization = await createOrganization({ member_limit: 20 });
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await billingCheckout(stripe.app, organization.slug, admin, {
      plan: 'business',
      billing_interval: 'monthly',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: CHECKOUT_URL });
    expect(stripe.sent).toHaveLength(1);
    expect(stripe.sent[0]!.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(Object.fromEntries(stripe.sent[0]!.form)).toEqual({
      mode: 'subscription',
      'line_items[0][price]': 'price_FAKEbusinessMonthly',
      'line_items[0][quantity]': '1',
      'allowed_payment_method_types[0]': 'card',
      client_reference_id: organization.id,
      'subscription_data[metadata][organization_id]': organization.id,
      'metadata[organization_id]': organization.id,
      success_url: `${ORIGIN}/auth/billing?checkout=success`,
      cancel_url: `${ORIGIN}/auth/billing?checkout=cancel`,
      expires_at: expiresAt(MINUTE),
    });
    // 戻り先が組織の管理者と違うので、同じ分に同じ選び方をしても組織の管理者のキーと重ならない
    expect(stripe.sent[0]!.headers.get('Idempotency-Key')).toBe(
      `checkout:${organization.id}:business:monthly:billing:new:${MINUTE}`,
    );
    expect(await contractRow(organization.id)).toBeUndefined();
  });

  test('結ばれた顧客があれば customer にその ID を送る', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1902billing');
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    expect((await billingCheckout(stripe.app, organization.slug, admin)).status).toBe(200);
    expect(stripe.sent[0]!.form.get('customer')).toBe('cus_FAKE1902billing');
  });
});

describe('権限: 呼べる人と 404', () => {
  test('組織の管理者でないメンバーは Checkout を作れず、Stripe を呼ばない', async () => {
    const target = await createTarget();
    const stripe = fakeStripe();
    for (const person of [target.member, target.leader]) {
      const res = await orgCheckout(stripe.app, target.organization, person);
      expect([403, 404]).toContain(res.status);
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('別の組織の slug は 404 で、Stripe を呼ばない', async () => {
    const { admin } = await teamWithAdmin();
    const other = await createOrganization();
    const stripe = fakeStripe();
    const res = await orgCheckout(stripe.app, other, admin);
    expect(res.status).toBe(404);
    expect(await errorCodeOf(res)).toBe('not_found');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('請求管理者の担当外、承諾待ち、解除済み、組織の管理者（請求管理者でない）、無い組織は 404 で、Stripe を呼ばない', async () => {
    const organization = await createOrganization();
    const outsider = await createPerson();
    const pending = await billingAdmin(organization, undefined, 'pending');
    const revoked = await billingAdmin(organization, undefined, 'revoked');
    const orgAdmin = await createPerson({ organization, admin: true });
    const stripe = fakeStripe();
    for (const person of [outsider, pending, revoked, orgAdmin]) {
      const res = await billingCheckout(stripe.app, organization.slug, person);
      expect(res.status).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    }
    const res = await billingCheckout(stripe.app, 'no-such-organization', outsider);
    expect(res.status).toBe(404);
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('ほかの組織の請求管理者は、その組織の Checkout を作れない（404）', async () => {
    const mine = await createOrganization();
    const other = await createOrganization();
    const admin = await billingAdmin(mine);
    const stripe = fakeStripe();
    const res = await billingCheckout(stripe.app, other.slug, admin);
    expect(res.status).toBe(404);
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('API トークンでは、請求管理者の操作は 403 の forbidden で、Stripe を呼ばない（Cookie のセッションだけ）', async () => {
    const { organization } = await teamWithAdmin();
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const billingRes = await post(stripe.app, billingCheckoutStart, {
      bearer: await bearerFor(billing, 'write'),
      origin: null,
      body: { slug: organization.slug, plan: 'team', billing_interval: 'monthly' },
      env: stripeEnv(),
    });
    expect(billingRes.status).toBe(403);
    expect(await errorCodeOf(billingRes)).toBe('forbidden');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('回数の上限はアカウントごとに 10 分に 10 回', () => {
    for (const definition of [organizationCheckoutStart, billingCheckoutStart] as AnyOperationDefinition[]) {
      expect(definition.rateLimit, definition.name).toEqual({ max: 10, windowSeconds: 600 });
    }
  });

  test('11 回目は 429 の rate_limited で、Stripe を呼ばない', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe();
    for (let i = 0; i < 10; i += 1) expect((await orgCheckout(stripe.app, organization, admin)).status).toBe(200);
    const res = await orgCheckout(stripe.app, organization, admin);
    expect(res.status).toBe(429);
    expect(await errorCodeOf(res)).toBe('rate_limited');
    expect(stripe.fetcher).toHaveBeenCalledTimes(10);
  });
});

describe('完了条件: フラグがオフのときは今の自己変更のまま', () => {
  test('フラグがオフ（既定、"TRUE"、"1"、空）なら、どちらの Checkout の操作も 404 の not_found で、Stripe を呼ばない', async () => {
    const { organization, admin } = await teamWithAdmin();
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const offEnvs = [testEnv, ...['false', 'TRUE', '1', ''].map((flag) => stripeEnv({ STRIPE_BILLING_ENABLED: flag }))];
    for (const off of offEnvs) {
      await expectError(await orgCheckout(stripe.app, organization, admin, undefined, off), 404, 'not_found');
      await expectError(
        await billingCheckout(stripe.app, organization.slug, billing, undefined, off),
        404,
        'not_found',
      );
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('フラグがオフなら、組織の管理者の直接の変更は今まで通り書ける', async () => {
    const { organization, admin } = await teamWithAdmin();
    const app = createApp(implementedOperations);
    const res = await post(app, organizationPlanChange, {
      slug: organization.slug,
      token: admin.token,
      body: { plan: 'team', billing_interval: 'monthly', expected: null },
    });
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });

  test('フラグがオフなら、請求管理者の直接の変更は今まで通り書ける', async () => {
    const organization = await createOrganization({ member_limit: 20 });
    const admin = await billingAdmin(organization);
    const app = createApp(implementedOperations);
    const res = await post(app, billingPlanChange, {
      token: admin.token,
      body: { slug: organization.slug, plan: 'business', billing_interval: 'yearly', expected: null },
    });
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
  });
});

describe('フラグがオンなら、契約の直接の変更は Checkout に回す', () => {
  test('組織の管理者の organization-plan-change は 409 の checkout_required で、契約も上限も変えない', async () => {
    const { organization, admin } = await teamWithAdmin();
    const app = createApp(implementedOperations);
    const res = await post(app, organizationPlanChange, {
      slug: organization.slug,
      token: admin.token,
      body: { plan: 'team', billing_interval: 'monthly', expected: null },
      env: stripeEnv(),
    });
    await expectError(res, 409, 'conflict', 'checkout_required');
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: 20,
      attachment_quota_bytes: 40 * GIB,
    });
  });

  test('請求管理者の billing-plan-change は 409 の checkout_required で、契約も上限も変えない', async () => {
    const organization = await createOrganization({ member_limit: 20 });
    await insertContract(organization, contractOf('team', 'monthly'));
    const admin = await billingAdmin(organization);
    const app = createApp(implementedOperations);
    const res = await post(app, billingPlanChange, {
      token: admin.token,
      body: {
        slug: organization.slug,
        plan: 'business',
        billing_interval: 'yearly',
        expected: contractOf('team', 'monthly'),
      },
      env: stripeEnv(),
    });
    await expectError(res, 409, 'conflict', 'checkout_required');
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20 });
  });

  test('自分用の組織は、フラグがオンでも checkout_required ではなく personal_organization を返す（どちらの操作も）', async () => {
    const personal = await createPersonalTarget();
    const app = createApp(implementedOperations);
    await expectError(
      await post(app, organizationPlanChange, {
        slug: personal.organization.slug,
        token: personal.admin.token,
        body: { plan: 'team', billing_interval: 'monthly', expected: null },
        env: stripeEnv(),
      }),
      409,
      'conflict',
      'personal_organization',
    );
    const owner = await createPerson();
    const organization = await createPersonalOrganizationRow(owner.accountId);
    await billingAdmin(organization, owner);
    await expectError(
      await post(app, billingPlanChange, {
        token: owner.token,
        body: { slug: organization.slug, plan: 'team', billing_interval: 'monthly', expected: null },
        env: stripeEnv(),
      }),
      409,
      'conflict',
      'personal_organization',
    );
  });

  test('運用者の契約の変更（organization-plan-update）はフラグがオンでも書ける（個別の契約のため）', async () => {
    const organization = await createOrganization({ member_limit: 20 });
    const { token } = await withNewSession(await getOperator());
    const app = createApp(implementedOperations);
    const res = await post(app, organizationPlanUpdate, {
      token,
      body: { slug: organization.slug, plan: 'business', billing_interval: 'monthly', expected: null },
      env: stripeEnv(),
    });
    expect(res.status).toBe(200);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'monthly' });
  });
});

describe('断る場合: Checkout を作らない組織', () => {
  test('完了条件: 個別の契約（custom）の組織は 409 の custom_contract で、Stripe を呼ばない（どちらの操作も）', async () => {
    const { organization, admin } = await teamWithAdmin({ member_limit: 80 });
    await insertContract(organization, contractOf('custom', 'yearly'));
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    await expectError(await orgCheckout(stripe.app, organization, admin), 409, 'conflict', 'custom_contract');
    await expectError(
      await billingCheckout(stripe.app, organization.slug, billing),
      409,
      'conflict',
      'custom_contract',
    );
    expect(stripe.fetcher).not.toHaveBeenCalled();
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'custom' });
  });

  test('自分用の組織は 409 の personal_organization で、Stripe を呼ばない（どちらの操作も）', async () => {
    const personal = await createPersonalTarget();
    const stripe = fakeStripe();
    await expectError(
      await orgCheckout(stripe.app, personal.organization, personal.admin),
      409,
      'conflict',
      'personal_organization',
    );

    const owner = await createPerson();
    const organization = await createPersonalOrganizationRow(owner.accountId);
    await billingAdmin(organization, owner);
    await expectError(
      await billingCheckout(stripe.app, organization.slug, owner),
      409,
      'conflict',
      'personal_organization',
    );
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('停止中の組織は 403 の organization_suspended で、Stripe を呼ばない（どちらの操作も）', async () => {
    const suspended = await createTarget({ suspended: true });
    const billing = await billingAdmin(suspended.organization);
    const stripe = fakeStripe();
    await expectError(
      await orgCheckout(stripe.app, suspended.organization, suspended.admin),
      403,
      'organization_suspended',
    );
    await expectError(
      await billingCheckout(stripe.app, suspended.organization.slug, billing),
      403,
      'organization_suspended',
    );
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('サブスクリプションを持つ組織は 409 の subscription_exists で、Stripe を呼ばない（どちらの操作も）', async () => {
    const { organization, admin } = await teamWithAdmin({ ...PLAN_LIMITS.team });
    await insertContract(organization, contractOf('team', 'monthly'));
    await linkCustomer(organization, 'cus_FAKE1902subscribed', 'sub_FAKE1902subscribed');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    await expectError(
      await orgCheckout(stripe.app, organization, admin, { plan: 'business', billing_interval: 'yearly' }),
      409,
      'conflict',
      'subscription_exists',
    );
    await expectError(
      await billingCheckout(stripe.app, organization.slug, billing, { plan: 'business', billing_interval: 'yearly' }),
      409,
      'conflict',
      'subscription_exists',
    );
    expect(stripe.fetcher).not.toHaveBeenCalled();
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });

  test('選んだプランと周期の Price の対応が無ければ 503 の unavailable で、Stripe を呼ばない', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe();
    const withoutTeamMonthly = stripeEnv({
      STRIPE_PRICES: JSON.stringify({ 'team:yearly': 'price_FAKEteamYearly' }),
    });
    await expectError(
      await orgCheckout(stripe.app, organization, admin, undefined, withoutTeamMonthly),
      503,
      'unavailable',
    );
    // スモールとプロも、その Price が無ければ同じ
    const teamOnly = stripeEnv({
      STRIPE_PRICES: JSON.stringify({ 'team:monthly': 'price_FAKEteamMonthly' }),
    });
    for (const plan of ['small', 'pro'] as const) {
      await expectError(
        await orgCheckout(stripe.app, organization, admin, { plan, billing_interval: 'monthly' }, teamOnly),
        503,
        'unavailable',
      );
    }
    for (const prices of [undefined, '', 'not json']) {
      await expectError(
        await orgCheckout(stripe.app, organization, admin, undefined, stripeEnv({ STRIPE_PRICES: prices })),
        503,
        'unavailable',
      );
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('フラグがオンでも Stripe のキーが無ければ 503 の unavailable で、Stripe を呼ばない', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe();
    for (const key of [undefined, '', '  ']) {
      await expectError(
        await orgCheckout(stripe.app, organization, admin, undefined, stripeEnv({ STRIPE_SECRET_KEY: key })),
        503,
        'unavailable',
      );
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });
});

describe('Stripe の失敗', () => {
  test('Stripe がエラーを返したら 503 の unavailable で、ログは組織の ID と status、type、code だけ', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe(() =>
      Response.json(
        {
          error: {
            type: 'invalid_request_error',
            code: 'resource_missing',
            message: `No such customer for ${CUSTOMER_EMAIL}`,
          },
        },
        { status: 400 },
      ),
    );
    await expectError(await orgCheckout(stripe.app, organization, admin), 503, 'unavailable');
    expect(stripe.fetcher).toHaveBeenCalledTimes(1);
    const lines = logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
    const logged = lines.find((line) => line.includes('resource_missing'));
    expect(logged).toBeDefined();
    expect(logged).toContain(organization.id);
    expect(logged).toContain('400');
    expect(logged).toContain('invalid_request_error');
    expect(logged).not.toContain('No such customer');
    expect(await contractRow(organization.id)).toBeUndefined();
  });

  test.each([
    ['payment_method_types', 'payment_method_types'],
    ['customer"} level=info', null],
    ['a'.repeat(101), null],
  ])(
    'Stripe が断った引数名（%s）をログの param に出す。形が合わなければ null。応答は 503 の unavailable のまま',
    async (param, logged) => {
      const { organization, admin } = await teamWithAdmin();
      const stripe = fakeStripe(() =>
        Response.json(
          {
            error: {
              type: 'invalid_request_error',
              param,
              message: `The parameter ${param} cannot be passed for ${CUSTOMER_EMAIL}`,
            },
          },
          { status: 400 },
        ),
      );
      await expectError(await orgCheckout(stripe.app, organization, admin), 503, 'unavailable');
      const lines = logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
      const failures = lines.filter((line) => line.includes('stripe_failed'));
      expect(failures).toHaveLength(1);
      expect(JSON.parse(failures[0]!)).toEqual({
        level: 'error',
        source: 'stripe_checkout',
        organizationId: organization.id,
        result: 'stripe_failed',
        status: 400,
        type: 'invalid_request_error',
        code: null,
        param: logged,
      });
      for (const line of lines) expect(line).not.toContain('cannot be passed');
    },
  );

  test('Stripe への通信が失敗しても、5xx でも、503 の unavailable（請求管理者の操作も）', async () => {
    const organization = await createOrganization();
    const billing = await billingAdmin(organization);
    const failures: Array<() => Response | Promise<Response>> = [
      () => Promise.reject(new TypeError('network down')),
      () => new Response('upstream', { status: 502 }),
      () => Response.json({ error: { type: 'api_error' } }, { status: 500 }),
    ];
    for (const failure of failures) {
      const stripe = fakeStripe(failure);
      await expectError(await billingCheckout(stripe.app, organization.slug, billing), 503, 'unavailable');
    }
  });

  test('Stripe が返した URL が https://checkout.stripe.com/ で始まらなければ返さず 503 の unavailable', async () => {
    const { organization, admin } = await teamWithAdmin();
    const urls: unknown[] = [
      'https://evil.example/c/pay/cs_test_FAKE',
      'http://checkout.stripe.com/c/pay/cs_test_FAKE',
      'https://checkout.stripe.com.evil.example/c/pay/cs_test_FAKE',
      'https://checkout.stripe.com@evil.example/',
      'javascript:alert(1)',
      '',
      null,
      42,
      undefined,
    ];
    for (const url of urls) {
      const stripe = fakeStripe(() => Response.json({ id: 'cs_test_FAKE', object: 'checkout.session', url }));
      const res = await orgCheckout(stripe.app, organization, admin);
      expect(res.status, String(url)).toBe(503);
      const text = await res.text();
      expect(text).toContain('unavailable');
      if (typeof url === 'string' && url !== '') expect(text).not.toContain(url);
    }
  });

  test('Stripe が JSON でない成功を返しても 503 の unavailable', async () => {
    const { organization, admin } = await teamWithAdmin();
    const stripe = fakeStripe(() => new Response('<html>ok</html>', { status: 200 }));
    await expectError(await orgCheckout(stripe.app, organization, admin), 503, 'unavailable');
  });
});

describe('checkout_enabled: 画面がどちらで変えるか', () => {
  const readPlan = async (organization: OrganizationFixture, admin: Person, testEnvOverride: Env) => {
    const res = await post(createApp(implementedOperations), organizationInfo, {
      slug: organization.slug,
      token: admin.token,
      body: { include_plan: true },
      env: testEnvOverride,
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { plan: { checkout_enabled: boolean } | null }).plan;
  };
  const readSummary = async (slug: string, person: Person, testEnvOverride: Env) => {
    const res = await post(createApp(implementedOperations), billingOrganizationSummary, {
      token: person.token,
      body: { slug },
      env: testEnvOverride,
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { checkout_enabled: boolean };
  };

  test('フラグがオンで、キーと署名の鍵があり、Price の対応が8つ（定額プランの月払いと年払い）揃えば true', async () => {
    const { organization, admin } = await teamWithAdmin();
    const billing = await billingAdmin(organization);
    expect((await readPlan(organization, admin, stripeEnv()))?.checkout_enabled).toBe(true);
    expect((await readSummary(organization.slug, billing, stripeEnv())).checkout_enabled).toBe(true);
  });

  test('フラグがオフ、キーか署名の鍵が無い、Price の対応が1つでも欠けると false', async () => {
    const { organization, admin } = await teamWithAdmin();
    const billing = await billingAdmin(organization);
    const prices = JSON.parse(FAKE_STRIPE_PRICES) as Record<string, string>;
    const missingOne = Object.keys(prices).map((key) => {
      const rest = { ...prices };
      delete rest[key];
      return stripeEnv({ STRIPE_PRICES: JSON.stringify(rest) });
    });
    const disabled = [
      testEnv,
      stripeEnv({ STRIPE_BILLING_ENABLED: 'false' }),
      stripeEnv({ STRIPE_SECRET_KEY: undefined }),
      stripeEnv({ STRIPE_SECRET_KEY: '' }),
      // 署名の鍵が無いと、払った結果を受けられない
      stripeEnv({ STRIPE_WEBHOOK_SECRET: undefined }),
      stripeEnv({ STRIPE_PRICES: undefined }),
      stripeEnv({ STRIPE_PRICES: '{}' }),
      ...missingOne,
    ];
    for (const off of disabled) {
      expect((await readPlan(organization, admin, off))?.checkout_enabled).toBe(false);
      expect((await readSummary(organization.slug, billing, off)).checkout_enabled).toBe(false);
    }
  });

  test('include_plan を付けない呼び出しとメンバーには、今まで通り plan を返さない', async () => {
    const target = await createTarget();
    const app = createApp(implementedOperations);
    const res = await post(app, organizationInfo, {
      slug: target.slug,
      token: target.member.token,
      body: { include_plan: true },
      env: stripeEnv(),
    });
    expect(((await res.json()) as { plan: unknown }).plan).toBeNull();
    const plain = await post(app, organizationInfo, {
      slug: target.slug,
      token: target.admin.token,
      body: {},
      env: stripeEnv(),
    });
    expect(((await plain.json()) as { plan: unknown }).plan).toBeNull();
  });
});
