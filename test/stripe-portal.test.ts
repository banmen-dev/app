// Stripe のカスタマーポータルを開く操作（billing-portal-start、organization-portal-start。Issue #1903）と、
// 画面の出し分けの値（billing-organization-summary と organization-info の portal、subscribed）。
// Stripe は createApp の fetcher を差し替えて受け、送った form を読む。本物の fetch は呼ばせない
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { stripePortalAdminConfiguration } from '../src/server/billing/stripe-config.ts';
import { createPortalSessionUrl } from '../src/server/billing/stripe-portal.ts';
import { commonDb } from '../src/server/db/index.ts';
import { ApiError } from '../src/server/errors.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { billingOrganizationSummary, billingPortalStart } from '../src/shared/operations/billing.ts';
import type { AnyOperationDefinition } from '../src/shared/operations/define.ts';
import { organizationInfo } from '../src/shared/operations/organization/index.ts';
import { organizationPortalStart } from '../src/shared/operations/organization/organization-portal-start.ts';
import { AT, createOrganization, uuidv7, type OrganizationFixture } from './factories.ts';
import { bearerFor } from './operations/api-token.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import { createPerson, createTarget, testEnv, type Person } from './operations/world.ts';
import {
  FAKE_STRIPE_PORTAL_ADMIN_CONFIGURATION,
  FAKE_STRIPE_PRICES,
  FAKE_STRIPE_SECRET_KEY,
  stripeEnv,
} from './stripe-helpers.ts';

const GIB = 1024 ** 3;
const NOW = new Date('2026-12-04T10:15:42.123Z');
const ORIGIN = new URL(testEnv.PUBLIC_ORIGIN).origin;
const PORTAL_URL = 'https://billing.stripe.com/p/session/test_FAKE1903portal';
const PORTAL_SESSIONS = 'https://api.stripe.com/v1/billing_portal/sessions';
// Stripe の応答に混ぜ、ログに出ないことを確かめる値（架空）
const CUSTOMER_EMAIL = 'aoba-portal@example.test';

type Sent = { url: string; method: string; headers: Headers; form: URLSearchParams };

// Stripe の偽物。送られた要求を記録し、respond が返す応答（省略はポータルの URL を持つ成功）を返す
function fakeStripe(respond?: (request: Request) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    const body = request.method === 'POST' ? await request.text() : '';
    sent.push({ url: request.url, method: request.method, headers: request.headers, form: new URLSearchParams(body) });
    if (respond !== undefined) return respond(request);
    return Response.json({
      id: 'bps_FAKE1903',
      object: 'billing_portal.session',
      url: PORTAL_URL,
      customer_email: CUSTOMER_EMAIL,
    });
  });
  return { fetcher, sent, app: createApp(implementedOperations, { fetcher }) };
}

// 請求をオンにし、組織の管理者用のポータルの設定も置いた env
const portalEnv = (overrides: Parameters<typeof stripeEnv>[0] = {}) =>
  stripeEnv({ STRIPE_PORTAL_ADMIN_CONFIGURATION: FAKE_STRIPE_PORTAL_ADMIN_CONFIGURATION, ...overrides });

let logSpies: MockInstance[];
let globalFetch: MockInstance<typeof fetch>;

const logLines = () => logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  globalFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('本物の fetch を呼んだ'));
});

afterEach(() => {
  // ログに Stripe のキー、Stripe が返した顧客のメール、ポータルの URL を出さない（どの場合も）
  for (const line of logLines()) {
    expect(line).not.toContain(FAKE_STRIPE_SECRET_KEY);
    expect(line).not.toContain(CUSTOMER_EMAIL);
    expect(line).not.toContain(PORTAL_URL);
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

async function customerRow(organizationId: string) {
  const db = commonDb(env);
  return db.first(
    db.statement((q) => q.selectFrom('stripe_customers').selectAll().where('organization_id', '=', organizationId)),
  );
}

async function insertTeamContract(organization: { id: string }) {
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

// 組織の管理者がいるチーム用の組織
async function teamWithAdmin(overrides: Parameters<typeof createOrganization>[0] = {}) {
  const organization = await createOrganization({ member_limit: 20, attachment_quota_bytes: 40 * GIB, ...overrides });
  const admin = await createPerson({ organization, admin: true });
  return { organization, admin };
}

// サブスクリプションの記録まである（Checkout で買った後の）組織と、その組織の管理者
async function subscribedTeam(suffix: string) {
  const team = await teamWithAdmin();
  await insertTeamContract(team.organization);
  await linkCustomer(team.organization, `cus_FAKE1903${suffix}`, `sub_FAKE1903${suffix}`);
  return team;
}

const billingPortal = (
  app: ReturnType<typeof createApp>,
  slug: string,
  person: Person,
  testEnvOverride: Env = portalEnv(),
  body: Record<string, unknown> = {},
) =>
  // Origin は公開する URL の origin（PUBLIC_ORIGIN にパスを付けた env でも、本物のブラウザが送る origin で呼ぶ）
  post(app, billingPortalStart, { token: person.token, body: { slug, ...body }, env: testEnvOverride, origin: ORIGIN });

const orgPortal = (
  app: ReturnType<typeof createApp>,
  organization: OrganizationFixture | { slug: string },
  person: Person,
  testEnvOverride: Env = portalEnv(),
  body: Record<string, unknown> = {},
) =>
  post(app, organizationPortalStart, {
    slug: organization.slug,
    token: person.token,
    body,
    env: testEnvOverride,
    origin: ORIGIN,
  });

async function expectError(res: Response, status: number, code: string, reason?: string) {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string; details?: unknown } };
  expect(body.error.code).toBe(code);
  if (reason !== undefined) expect(body.error.details).toEqual({ reason });
}

describe('完了条件: 請求管理者がポータルを開く（billing-portal-start）', () => {
  test('承諾済みの担当者は、結ばれた顧客のポータルを作り、その URL を返す。戻り先は請求の画面で、configuration は送らない', async () => {
    const { organization } = await subscribedTeam('billing');
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await billingPortal(stripe.app, organization.slug, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: PORTAL_URL });

    expect(stripe.sent).toHaveLength(1);
    const [sent] = stripe.sent;
    expect(sent!.method).toBe('POST');
    expect(sent!.url).toBe(PORTAL_SESSIONS);
    expect(sent!.headers.get('Authorization')).toBe(`Bearer ${FAKE_STRIPE_SECRET_KEY}`);
    // 組織の管理者用の設定が env にあっても、請求管理者にはアカウントの既定の設定（configuration を送らない）を開く
    expect(Object.fromEntries(sent!.form)).toEqual({
      customer: 'cus_FAKE1903billing',
      return_url: `${ORIGIN}/auth/billing`,
    });
    // ポータルを開くだけで、契約も顧客の対応も書かない
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: 'cus_FAKE1903billing',
      stripe_subscription_id: 'sub_FAKE1903billing',
    });
  });

  test('サブスクリプションの記録が無い（顧客だけが結ばれた）組織でも開ける（請求書と支払い方法を見る）', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903customerOnly');
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await billingPortal(stripe.app, organization.slug, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: PORTAL_URL });
    expect(stripe.sent[0]!.form.get('customer')).toBe('cus_FAKE1903customerOnly');
  });

  test('組織の管理者用の設定が無くても、請求管理者は開ける', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903noAdminConfig');
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    for (const config of [undefined, '', 'not-a-config']) {
      const res = await billingPortal(
        stripe.app,
        organization.slug,
        admin,
        stripeEnv({ STRIPE_PORTAL_ADMIN_CONFIGURATION: config }),
      );
      expect(res.status, String(config)).toBe(200);
    }
    for (const sent of stripe.sent) expect(sent.form.has('configuration')).toBe(false);
  });

  test('停止中の組織でも開ける（請求書を見る、解約で止まった後の支払いの確かめ）', async () => {
    const suspended = await createTarget({ suspended: true });
    await linkCustomer(suspended.organization, 'cus_FAKE1903suspended', 'sub_FAKE1903suspended');
    const admin = await billingAdmin(suspended.organization);
    const stripe = fakeStripe();
    const res = await billingPortal(stripe.app, suspended.organization.slug, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: PORTAL_URL });
    expect(stripe.sent[0]!.form.get('customer')).toBe('cus_FAKE1903suspended');
  });
});

describe('完了条件: 組織の管理者が専用の設定でポータルを開く（organization-portal-start）', () => {
  test('サブスクリプションのある組織の管理者は、組織の管理者用の設定でポータルを作り、戻り先は組織の管理の画面', async () => {
    const { organization, admin } = await subscribedTeam('admin');
    const stripe = fakeStripe();
    const res = await orgPortal(stripe.app, organization, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: PORTAL_URL });

    expect(stripe.sent).toHaveLength(1);
    const [sent] = stripe.sent;
    expect(sent!.method).toBe('POST');
    expect(sent!.url).toBe(PORTAL_SESSIONS);
    expect(sent!.headers.get('Authorization')).toBe(`Bearer ${FAKE_STRIPE_SECRET_KEY}`);
    expect(Object.fromEntries(sent!.form)).toEqual({
      customer: 'cus_FAKE1903admin',
      return_url: `${ORIGIN}/${organization.slug}/admin`,
      configuration: FAKE_STRIPE_PORTAL_ADMIN_CONFIGURATION,
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });
});

describe('戻り先は PUBLIC_ORIGIN から固定する', () => {
  test('PUBLIC_ORIGIN にパスやクエリが付いていても、戻り先はその origin の固定のパス', async () => {
    const { organization, admin } = await subscribedTeam('origin');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const withPath = {
      ...portalEnv(),
      PUBLIC_ORIGIN: `${ORIGIN}/ignored/path?next=https://evil.example/#frag`,
    } as unknown as Env;
    expect((await orgPortal(stripe.app, organization, admin, withPath)).status).toBe(200);
    expect((await billingPortal(stripe.app, organization.slug, billing, withPath)).status).toBe(200);
    expect(stripe.sent.map((sent) => sent.form.get('return_url'))).toEqual([
      `${ORIGIN}/${organization.slug}/admin`,
      `${ORIGIN}/auth/billing`,
    ]);
  });

  test('入力に戻り先、設定、顧客を混ぜても Stripe へは送らない（受け取らないか、400 で断る）', async () => {
    const { organization, admin } = await subscribedTeam('inject');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const injected = {
      return_url: 'https://evil.example/return',
      configuration: 'bpc_FAKEevil',
      customer: 'cus_FAKEevil',
    };
    const responses = [
      await orgPortal(stripe.app, organization, admin, portalEnv(), injected),
      await billingPortal(stripe.app, organization.slug, billing, portalEnv(), injected),
    ];
    for (const res of responses) expect([200, 400]).toContain(res.status);
    for (const sent of stripe.sent) {
      const form = sent.form.toString();
      expect(form).not.toContain('evil');
      expect(form).not.toContain('FAKEevil');
    }
  });
});

describe('断る場合: 請求を始めていない、設定が無い', () => {
  test('フラグがオフ（既定、"false"、"TRUE"、"1"、空）なら、どちらの操作も 404 の not_found で、Stripe を呼ばない', async () => {
    const { organization, admin } = await subscribedTeam('flagOff');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const offEnvs = [testEnv, ...['false', 'TRUE', '1', ''].map((flag) => portalEnv({ STRIPE_BILLING_ENABLED: flag }))];
    for (const off of offEnvs) {
      await expectError(await orgPortal(stripe.app, organization, admin, off), 404, 'not_found');
      await expectError(await billingPortal(stripe.app, organization.slug, billing, off), 404, 'not_found');
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('フラグがオンでも、キー、署名の鍵、Price の対応が欠けて Checkout が使えなければ 404 で、Stripe を呼ばない', async () => {
    const { organization, admin } = await subscribedTeam('incomplete');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const prices = JSON.parse(FAKE_STRIPE_PRICES) as Record<string, string>;
    const withoutOne = { ...prices };
    delete withoutOne['pro:yearly'];
    const incomplete = [
      portalEnv({ STRIPE_SECRET_KEY: undefined }),
      portalEnv({ STRIPE_SECRET_KEY: '  ' }),
      portalEnv({ STRIPE_WEBHOOK_SECRET: undefined }),
      portalEnv({ STRIPE_PRICES: undefined }),
      portalEnv({ STRIPE_PRICES: JSON.stringify(withoutOne) }),
    ];
    for (const off of incomplete) {
      await expectError(await orgPortal(stripe.app, organization, admin, off), 404, 'not_found');
      await expectError(await billingPortal(stripe.app, organization.slug, billing, off), 404, 'not_found');
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('組織の管理者用のポータルの設定が無いか形が違えば、organization-portal-start は 404 で、Stripe を呼ばない', async () => {
    const { organization, admin } = await subscribedTeam('noConfig');
    const stripe = fakeStripe();
    const configs = [
      undefined,
      '',
      'bpc_',
      'cus_FAKE1903',
      'BPC_FAKE1903',
      'bpc_FAKE-1903',
      'bpc_FAKE/../x',
      ' bpc_FAKE1903',
      'bpc_FAKE1903\n',
    ];
    for (const config of configs) {
      const res = await orgPortal(
        stripe.app,
        organization,
        admin,
        stripeEnv({ STRIPE_PORTAL_ADMIN_CONFIGURATION: config }),
      );
      expect(res.status, JSON.stringify(config)).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });
});

describe('断る場合: 呼べる人', () => {
  test('請求管理者の担当外、承諾待ち、解除済み、組織の管理者（請求管理者でない）、無い組織は 404 で、Stripe を呼ばない', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903denied', 'sub_FAKE1903denied');
    const outsider = await createPerson();
    const pending = await billingAdmin(organization, undefined, 'pending');
    const revoked = await billingAdmin(organization, undefined, 'revoked');
    const orgAdmin = await createPerson({ organization, admin: true });
    const stripe = fakeStripe();
    for (const person of [outsider, pending, revoked, orgAdmin]) {
      const res = await billingPortal(stripe.app, organization.slug, person);
      expect(res.status).toBe(404);
      expect(await errorCodeOf(res)).toBe('not_found');
    }
    await expectError(await billingPortal(stripe.app, 'no-such-organization', outsider), 404, 'not_found');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('組織の管理者でないメンバーとリーダーは organization-portal-start を呼べず、Stripe を呼ばない', async () => {
    const target = await createTarget();
    await linkCustomer(target.organization, 'cus_FAKE1903member', 'sub_FAKE1903member');
    const stripe = fakeStripe();
    for (const person of [target.member, target.leader]) {
      const res = await orgPortal(stripe.app, target.organization, person);
      expect([403, 404]).toContain(res.status);
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('API トークンでは billing-portal-start は 403 の forbidden で、Stripe を呼ばない（Cookie のセッションだけ）', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903token');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await post(stripe.app, billingPortalStart, {
      bearer: await bearerFor(billing, 'write'),
      origin: null,
      body: { slug: organization.slug },
      env: portalEnv(),
    });
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('forbidden');
    expect(stripe.fetcher).not.toHaveBeenCalled();
    expect((billingPortalStart as { cookieOnly?: true }).cookieOnly).toBe(true);
  });

  test('定義: どちらも書く操作で、回数の上限はアカウントごとに 10 分に 10 回。請求管理者の操作はログインで呼び、組織の操作は管理者だけ', () => {
    for (const definition of [billingPortalStart, organizationPortalStart] as AnyOperationDefinition[]) {
      expect(definition.mode, definition.name).toBe('write');
      expect(definition.rateLimit, definition.name).toEqual({ max: 10, windowSeconds: 600 });
    }
    expect(billingPortalStart.permission).toBe('login');
    expect(organizationPortalStart.permission).toBe('admin');
  });

  test('11 回目は 429 の rate_limited で、Stripe を呼ばない', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903rate');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    for (let i = 0; i < 10; i += 1) {
      expect((await billingPortal(stripe.app, organization.slug, billing)).status).toBe(200);
    }
    await expectError(await billingPortal(stripe.app, organization.slug, billing), 429, 'rate_limited');
    expect(stripe.fetcher).toHaveBeenCalledTimes(10);
  });
});

describe('断る場合: 顧客とサブスクリプションの記録', () => {
  test('Stripe の顧客が結ばれていない組織は、請求管理者に 409 の no_customer で、Stripe を呼ばない', async () => {
    const organization = await createOrganization();
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe();
    await expectError(await billingPortal(stripe.app, organization.slug, billing), 409, 'conflict', 'no_customer');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('組織の管理者は、顧客が無ければ 409 の no_customer、顧客だけで記録が無ければ 409 の no_subscription で、Stripe を呼ばない', async () => {
    const stripe = fakeStripe();
    const none = await teamWithAdmin();
    await expectError(await orgPortal(stripe.app, none.organization, none.admin), 409, 'conflict', 'no_customer');
    const customerOnly = await teamWithAdmin();
    await linkCustomer(customerOnly.organization, 'cus_FAKE1903noSub');
    await expectError(
      await orgPortal(stripe.app, customerOnly.organization, customerOnly.admin),
      409,
      'conflict',
      'no_subscription',
    );
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('断る順: 請求を始めていない・設定が無い（404）、担当外（404）を、顧客が無い（409）より先に返す', async () => {
    const stripe = fakeStripe();
    // 請求管理者: フラグがオフなら、顧客が無くても 404
    const organization = await createOrganization();
    const billing = await billingAdmin(organization);
    await expectError(await billingPortal(stripe.app, organization.slug, billing, testEnv), 404, 'not_found');
    // 担当外は、顧客が無くても 404（顧客の有無を担当外に漏らさない）
    const outsider = await createPerson();
    await expectError(await billingPortal(stripe.app, organization.slug, outsider), 404, 'not_found');
    // 組織の管理者: 設定が無ければ、顧客が無くても 404
    const team = await teamWithAdmin();
    await expectError(await orgPortal(stripe.app, team.organization, team.admin, stripeEnv()), 404, 'not_found');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });
});

describe('組織の分離', () => {
  test('組織の管理者が別の組織の slug を指すと 404 で、Stripe を呼ばない', async () => {
    const { admin } = await subscribedTeam('isoMine');
    const { organization: other } = await subscribedTeam('isoOther');
    const stripe = fakeStripe();
    await expectError(await orgPortal(stripe.app, other, admin), 404, 'not_found');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('ほかの組織の請求管理者は、その組織のポータルを開けない（404）', async () => {
    const mine = await createOrganization();
    const other = await createOrganization();
    await linkCustomer(mine, 'cus_FAKE1903mine');
    await linkCustomer(other, 'cus_FAKE1903other');
    const admin = await billingAdmin(mine);
    const stripe = fakeStripe();
    await expectError(await billingPortal(stripe.app, other.slug, admin), 404, 'not_found');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('2つの組織を担当する請求管理者は、指した組織の顧客だけをポータルに送る', async () => {
    const first = await createOrganization();
    const second = await createOrganization();
    await linkCustomer(first, 'cus_FAKE1903first');
    await linkCustomer(second, 'cus_FAKE1903second');
    const admin = await billingAdmin(first);
    await billingAdmin(second, admin);
    const stripe = fakeStripe();
    expect((await billingPortal(stripe.app, second.slug, admin)).status).toBe(200);
    expect((await billingPortal(stripe.app, first.slug, admin)).status).toBe(200);
    expect(stripe.sent.map((sent) => sent.form.get('customer'))).toEqual(['cus_FAKE1903second', 'cus_FAKE1903first']);
  });

  test('組織の管理者は、入った組織の顧客だけをポータルに送る', async () => {
    const a = await subscribedTeam('isoA');
    await subscribedTeam('isoB');
    const stripe = fakeStripe();
    expect((await orgPortal(stripe.app, a.organization, a.admin)).status).toBe(200);
    expect(stripe.sent.map((sent) => sent.form.get('customer'))).toEqual(['cus_FAKE1903isoA']);
  });
});

describe('Stripe の失敗', () => {
  test('Stripe がエラーを返したら 503 の unavailable で、ログは source、組織の ID と status、type、code だけ', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903error');
    const billing = await billingAdmin(organization);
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
    await expectError(await billingPortal(stripe.app, organization.slug, billing), 503, 'unavailable');
    expect(stripe.fetcher).toHaveBeenCalledTimes(1);
    const logged = logLines().find((line) => line.includes('resource_missing'));
    expect(logged).toBeDefined();
    expect(logged).toContain('stripe_portal');
    expect(logged).toContain(organization.id);
    expect(logged).toContain('400');
    expect(logged).toContain('invalid_request_error');
    expect(logged).not.toContain('No such customer');
  });

  test.each([
    ['configuration', 'configuration'],
    ['customer"} level=info', null],
    ['a'.repeat(101), null],
  ])(
    'Stripe が断った引数名（%s）をログの param に出す。形が合わなければ null。応答は 503 の unavailable のまま',
    async (param, logged) => {
      const organization = await createOrganization();
      // stripe_customers.stripe_customer_id は一意で、test.each の各回は同じ D1 に書くので、回ごとに ID を変える
      await linkCustomer(organization, `cus_FAKE1923param${param.length}`);
      const billing = await billingAdmin(organization);
      const stripe = fakeStripe(() =>
        Response.json(
          {
            error: {
              type: 'invalid_request_error',
              param,
              message: `Invalid ${param} for ${CUSTOMER_EMAIL}`,
            },
          },
          { status: 400 },
        ),
      );
      await expectError(await billingPortal(stripe.app, organization.slug, billing), 503, 'unavailable');
      const failures = logLines().filter((line) => line.includes('stripe_failed'));
      expect(failures).toHaveLength(1);
      expect(JSON.parse(failures[0]!)).toEqual({
        level: 'error',
        source: 'stripe_portal',
        organizationId: organization.id,
        result: 'stripe_failed',
        status: 400,
        type: 'invalid_request_error',
        code: null,
        param: logged,
      });
      for (const line of logLines()) expect(line).not.toContain('Invalid ');
    },
  );

  test('Stripe への通信が失敗しても、5xx でも、503 の unavailable（どちらの操作も）', async () => {
    const { organization, admin } = await subscribedTeam('network');
    const billing = await billingAdmin(organization);
    const failures: Array<() => Response | Promise<Response>> = [
      () => Promise.reject(new TypeError('network down')),
      () => new Response('upstream', { status: 502 }),
      () => Response.json({ error: { type: 'api_error' } }, { status: 500 }),
    ];
    for (const failure of failures) {
      const stripe = fakeStripe(failure);
      await expectError(await billingPortal(stripe.app, organization.slug, billing), 503, 'unavailable');
      await expectError(await orgPortal(stripe.app, organization, admin), 503, 'unavailable');
    }
  });

  test('Stripe が返した URL が https://billing.stripe.com/ で始まらなければ返さず 503 の unavailable', async () => {
    const { organization } = await subscribedTeam('badUrl');
    const urls: unknown[] = [
      'https://evil.example/p/session/test_FAKE',
      'http://billing.stripe.com/p/session/test_FAKE',
      'https://billing.stripe.com.evil.example/p/session/test_FAKE',
      'https://billing.stripe.com@evil.example/',
      'https://checkout.stripe.com/c/pay/cs_test_FAKE',
      'javascript:alert(1)',
      '/p/session/test_FAKE',
      '',
      null,
      42,
      undefined,
    ];
    for (const url of urls) {
      // 1人で 11 回呼ぶと、回数の上限（10 分に 10 回）に当たるので、周ごとに請求管理者と組織の管理者を足す
      const billing = await billingAdmin(organization);
      const admin = await createPerson({ organization, admin: true });
      const stripe = fakeStripe(() => Response.json({ id: 'bps_FAKE', object: 'billing_portal.session', url }));
      for (const res of [
        await billingPortal(stripe.app, organization.slug, billing),
        await orgPortal(stripe.app, organization, admin),
      ]) {
        expect(res.status, String(url)).toBe(503);
        const text = await res.text();
        expect(text).toContain('unavailable');
        if (typeof url === 'string' && url !== '') expect(text).not.toContain(url);
      }
      // 形の違う URL もログに出さない
      if (typeof url === 'string' && url !== '') {
        for (const line of logLines()) expect(line).not.toContain(url);
      }
    }
  });

  test('Stripe が JSON でない成功を返しても 503 の unavailable', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903html');
    const billing = await billingAdmin(organization);
    const stripe = fakeStripe(() => new Response('<html>ok</html>', { status: 200 }));
    await expectError(await billingPortal(stripe.app, organization.slug, billing), 503, 'unavailable');
  });
});

describe('createPortalSessionUrl', () => {
  const request = (returnTo: 'admin' | 'billing', configuration: string | null) => ({
    organizationId: 'org-fictional-1903',
    slug: 'fictional-aoba',
    customerId: 'cus_FAKE1903direct',
    returnTo,
    configuration,
  });

  test('client が作れない（フラグがオフ、キーが無い）ときは 503 の unavailable で、Stripe を呼ばない', async () => {
    const stripe = fakeStripe();
    for (const off of [testEnv, stripeEnv({ STRIPE_BILLING_ENABLED: 'false' }), stripeEnv({ STRIPE_SECRET_KEY: '' })]) {
      const error = await createPortalSessionUrl(off, stripe.fetcher, request('billing', null)).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(503);
      expect((error as ApiError).code).toBe('unavailable');
    }
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('戻り先と configuration を、受け取った値のとおりに form へ置く', async () => {
    const stripe = fakeStripe();
    expect(await createPortalSessionUrl(stripeEnv(), stripe.fetcher, request('billing', null))).toBe(PORTAL_URL);
    expect(await createPortalSessionUrl(stripeEnv(), stripe.fetcher, request('admin', 'bpc_FAKE1903direct'))).toBe(
      PORTAL_URL,
    );
    expect(stripe.sent.map((sent) => Object.fromEntries(sent.form))).toEqual([
      { customer: 'cus_FAKE1903direct', return_url: `${ORIGIN}/auth/billing` },
      {
        customer: 'cus_FAKE1903direct',
        return_url: `${ORIGIN}/fictional-aoba/admin`,
        configuration: 'bpc_FAKE1903direct',
      },
    ]);
    for (const sent of stripe.sent) expect(sent.url).toBe(PORTAL_SESSIONS);
  });
});

describe('stripePortalAdminConfiguration', () => {
  test('bpc_ に英数字が続く値だけを返す', () => {
    expect(stripePortalAdminConfiguration(portalEnv())).toBe(FAKE_STRIPE_PORTAL_ADMIN_CONFIGURATION);
    expect(stripePortalAdminConfiguration(stripeEnv({ STRIPE_PORTAL_ADMIN_CONFIGURATION: 'bpc_1AbC2dEf' }))).toBe(
      'bpc_1AbC2dEf',
    );
  });

  test('未設定、空、bpc_ だけ、ほかの接頭辞、記号や空白や改行を含む値は null', () => {
    for (const config of [
      undefined,
      '',
      'bpc_',
      'cus_FAKE1903',
      'BPC_FAKE1903',
      'bpc_FAKE-1903',
      'bpc_FAKE_1903',
      'bpc_FAKE/../x',
      ' bpc_FAKE1903',
      'bpc_FAKE1903 ',
      'bpc_FAKE1903\n',
    ]) {
      expect(
        stripePortalAdminConfiguration(stripeEnv({ STRIPE_PORTAL_ADMIN_CONFIGURATION: config })),
        JSON.stringify(config),
      ).toBeNull();
    }
  });
});

describe('画面の出し分け: billing-organization-summary の portal と subscribed', () => {
  const readSummary = async (slug: string, person: Person, testEnvOverride: Env) => {
    const res = await post(createApp(implementedOperations), billingOrganizationSummary, {
      token: person.token,
      body: { slug },
      env: testEnvOverride,
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { portal?: unknown; subscribed?: unknown; checkout_enabled: boolean };
  };

  test('Checkout が使えて顧客が結ばれていれば portal が真。サブスクリプションの記録があれば subscribed も真', async () => {
    const customerOnly = await createOrganization();
    await linkCustomer(customerOnly, 'cus_FAKE1903summaryA');
    const subscribed = await createOrganization();
    await linkCustomer(subscribed, 'cus_FAKE1903summaryB', 'sub_FAKE1903summaryB');
    const admin = await billingAdmin(customerOnly);
    await billingAdmin(subscribed, admin);
    // 組織の管理者用の設定は請求管理者の入口に関係しない
    expect(await readSummary(customerOnly.slug, admin, stripeEnv())).toMatchObject({ portal: true, subscribed: false });
    expect(await readSummary(subscribed.slug, admin, stripeEnv())).toMatchObject({ portal: true, subscribed: true });
  });

  test('顧客が結ばれていなければ portal も subscribed も偽', async () => {
    const organization = await createOrganization();
    const admin = await billingAdmin(organization);
    expect(await readSummary(organization.slug, admin, portalEnv())).toMatchObject({
      portal: false,
      subscribed: false,
    });
  });

  test('Checkout が使えない（フラグがオフ、キーが無い）なら、顧客があっても portal は偽', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903summaryOff', 'sub_FAKE1903summaryOff');
    const admin = await billingAdmin(organization);
    for (const off of [testEnv, portalEnv({ STRIPE_BILLING_ENABLED: 'false' }), portalEnv({ STRIPE_SECRET_KEY: '' })]) {
      const result = await readSummary(organization.slug, admin, off);
      expect(result.portal).toBe(false);
      expect(typeof result.subscribed).toBe('boolean');
    }
  });
});

describe('画面の出し分け: organization-info の plan.portal と subscribed', () => {
  const readPlan = async (organization: OrganizationFixture, admin: Person, testEnvOverride: Env) => {
    const res = await post(createApp(implementedOperations), organizationInfo, {
      slug: organization.slug,
      token: admin.token,
      body: { include_plan: true },
      env: testEnvOverride,
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { plan: { portal?: unknown; subscribed?: unknown } | null }).plan;
  };

  test('Checkout が使え、組織の管理者用の設定があり、サブスクリプションの記録があれば portal と subscribed が真', async () => {
    const { organization, admin } = await subscribedTeam('infoOn');
    expect(await readPlan(organization, admin, portalEnv())).toMatchObject({ portal: true, subscribed: true });
  });

  test('組織の管理者用の設定が無いか形が違えば、記録があっても portal は偽で subscribed は真（請求管理者に頼む案内）', async () => {
    const { organization, admin } = await subscribedTeam('infoNoConfig');
    for (const config of [undefined, '', 'cus_FAKE1903']) {
      expect(
        await readPlan(organization, admin, stripeEnv({ STRIPE_PORTAL_ADMIN_CONFIGURATION: config })),
        JSON.stringify(config),
      ).toMatchObject({ portal: false, subscribed: true });
    }
  });

  test('サブスクリプションの記録が無ければ（顧客だけ、顧客も無い）portal も subscribed も偽', async () => {
    const customerOnly = await teamWithAdmin();
    await linkCustomer(customerOnly.organization, 'cus_FAKE1903infoCustomer');
    expect(await readPlan(customerOnly.organization, customerOnly.admin, portalEnv())).toMatchObject({
      portal: false,
      subscribed: false,
    });
    const none = await teamWithAdmin();
    expect(await readPlan(none.organization, none.admin, portalEnv())).toMatchObject({
      portal: false,
      subscribed: false,
    });
  });

  test('Checkout が使えない（フラグがオフ、キーが無い）なら、記録があっても portal も subscribed も偽', async () => {
    const { organization, admin } = await subscribedTeam('infoOff');
    for (const off of [testEnv, portalEnv({ STRIPE_BILLING_ENABLED: 'false' }), portalEnv({ STRIPE_SECRET_KEY: '' })]) {
      expect(await readPlan(organization, admin, off)).toMatchObject({ portal: false, subscribed: false });
    }
  });
});

// レビューで見つかった筋（PR の前の点検）
describe('レビューの指摘: 組織の管理者のポータルは、契約に反映できる組織だけ', () => {
  async function setContractPlan(organization: { id: string }, plan: 'custom') {
    const db = commonDb(env);
    await db.batch([
      db.statement((q) =>
        q
          .updateTable('organization_contracts')
          .set({ plan, custom_member_limit: 80, custom_attachment_quota_bytes: 200 * 1024 ** 3 })
          .where('organization_id', '=', organization.id),
      ),
    ]);
  }

  test('個別の契約の組織は、サブスクリプションの記録があっても 409（custom_contract）で、Stripe を呼ばず、plan.portal は偽', async () => {
    const { organization, admin } = await subscribedTeam('custom');
    await setContractPlan(organization, 'custom');
    const stripe = fakeStripe();
    await expectError(await orgPortal(stripe.app, organization, admin), 409, 'conflict', 'custom_contract');
    expect(stripe.fetcher).not.toHaveBeenCalled();
    const res = await post(createApp(implementedOperations), organizationInfo, {
      slug: organization.slug,
      token: admin.token,
      body: { include_plan: true },
      env: portalEnv(),
    });
    expect(((await res.json()) as { plan: { portal: boolean } }).plan.portal).toBe(false);
  });

  test('請求管理者の要約は、Checkout が使えなければ、サブスクリプションの記録があっても subscribed も偽', async () => {
    const organization = await createOrganization();
    await linkCustomer(organization, 'cus_FAKE1903subOff', 'sub_FAKE1903subOff');
    const admin = await billingAdmin(organization);
    for (const off of [testEnv, portalEnv({ STRIPE_BILLING_ENABLED: 'false' }), portalEnv({ STRIPE_SECRET_KEY: '' })]) {
      const res = await post(createApp(implementedOperations), billingOrganizationSummary, {
        token: admin.token,
        body: { slug: organization.slug },
        env: off,
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { subscribed: boolean }).subscribed).toBe(false);
    }
  });
});
