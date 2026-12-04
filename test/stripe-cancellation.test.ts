// Stripe で解約されたサブスクリプションを組織に反映する（Issue #1907）。
// - customer.subscription.deleted で、記録したサブスクリプションの組織を一時的に止める（suspension_cause = 'billing'、purge_on は空）
// - 解約かお試しの期限切れで止まった組織（'billing'、'trial'、purge_on が空）は、買い直して支払いが反映されたら自動で再開する
// - 運用者が止めた組織（'operator'）、理由の無い停止（NULL）、解約で消す予定日のある停止は、止め直さず、自動で再開しない
// - 記録を空にした後に届く古いイベント（同じサブスクリプションの updated、checkout.session.completed）は記録も契約も戻さない
// - 請求の画面（billing-organization-summary の repurchase）と Checkout（billing-checkout-start）は、自動で再開できる停止を買い直せる
// 署名つきのイベントを受け口（POST /api/billing/stripe/webhook）に送り、共通の表と組織の変更の履歴を読む
import { env as workerEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { stripeEventHandlers } from '../src/server/billing/stripe-handlers.ts';
import { startCheckout } from '../src/server/operations/checkout-start.ts';
import { commonDb, orgDb, recordStripeSubscription } from '../src/server/db/index.ts';
import { envWithD1Hooks, verifiedOrganizationForTest } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { billingCheckoutStart, billingOrganizationSummary } from '../src/shared/operations/billing.ts';
import type { OutputOf } from '../src/shared/operations/define.ts';
import { organizationResume } from '../src/shared/operations/operator/index.ts';
import { organizationCheckoutStart } from '../src/shared/operations/organization/organization-checkout-start.ts';
import { organizationHistory } from '../src/shared/operations/organization/organization-history.ts';
import { PLAN_LIMITS } from '../src/shared/organization-plan.ts';
import {
  AT,
  createChangeLog,
  createOrganization,
  createPersonalOrganizationRow,
  uuidv7,
  type OrganizationFixture,
} from './factories.ts';
import { errorCodeOf, post } from './operations/harness.ts';
import {
  createPerson,
  getOperator,
  OPERATOR_LOGIN_ID,
  testEnv,
  withNewSession,
  type Person,
} from './operations/world.ts';
import {
  FAKE_STRIPE_SECRET_KEY,
  FAKE_STRIPE_WEBHOOK_SECRET,
  stripeEnv,
  stripeSignature,
  unixSeconds,
} from './stripe-helpers.ts';

const PATH = '/api/billing/stripe/webhook';
const NOW = new Date('2026-12-04T09:00:00.000Z');
const NOW_ISO = NOW.toISOString();
// 買い直した時刻（止めた時刻と分けて、再開の履歴の前の値を確かめる）
const LATER = new Date('2026-12-05T09:00:00.000Z');
const T = unixSeconds(NOW);
// 本文に混ぜ、ログに出ないことを確かめる値（架空）
const CUSTOMER_EMAIL = 'aoba-cancel@example.test';
const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_FAKE1907';
// 運用者が止めた時刻（架空）
const OPERATOR_SUSPENDED_AT = '2026-11-20T00:00:00.000Z';
// 消す予定日を過ぎない遠い先の日付
const LATER_PURGE_ON = '2999-12-31';

const newEventId = () => `evt_FAKE${crypto.randomUUID().replaceAll('-', '')}`;
const newCustomerId = () => `cus_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
const newSubscriptionId = () => `sub_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
const isoOf = (seconds: number) => new Date(seconds * 1000).toISOString();

const PRICES = {
  'team:monthly': 'price_FAKEteamMonthly',
  'business:yearly': 'price_FAKEbusinessYearly',
} as const;

type EventOptions = { id?: string; created?: number | null; livemode?: boolean };

function event(type: string, object: Record<string, unknown>, options: EventOptions = {}): Record<string, unknown> {
  const livemode = options.livemode ?? false;
  const body: Record<string, unknown> = {
    id: options.id ?? newEventId(),
    object: 'event',
    api_version: '2026-11-17.clover',
    type,
    created: options.created ?? T,
    livemode,
    pending_webhooks: 1,
    data: { object: { livemode, ...object } },
  };
  // null は created を持たないイベント
  if (options.created === null) delete body.created;
  return body;
}

function checkoutCompleted(
  values: { organizationId: string; customer: string; subscription: string },
  options: EventOptions = {},
) {
  return event(
    'checkout.session.completed',
    {
      id: `cs_test_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`,
      object: 'checkout.session',
      mode: 'subscription',
      status: 'complete',
      payment_status: 'paid',
      client_reference_id: values.organizationId,
      customer: values.customer,
      subscription: values.subscription,
      customer_details: { email: CUSTOMER_EMAIL },
      metadata: { organization_id: values.organizationId },
    },
    options,
  );
}

type SubscriptionValues = {
  organizationId?: unknown;
  customer: unknown;
  subscription: unknown;
  price?: string;
  status?: string;
  cancelAtPeriodEnd?: boolean;
};

function subscription(
  type: 'customer.subscription.created' | 'customer.subscription.updated' | 'customer.subscription.deleted',
  values: SubscriptionValues,
  options: EventOptions = {},
) {
  const deleted = type === 'customer.subscription.deleted';
  return event(
    type,
    {
      id: values.subscription,
      object: 'subscription',
      customer: values.customer,
      status: values.status ?? (deleted ? 'canceled' : 'active'),
      cancel_at_period_end: values.cancelAtPeriodEnd ?? false,
      ...(deleted ? { canceled_at: T - 3600, ended_at: T } : {}),
      metadata: values.organizationId === undefined ? {} : { organization_id: values.organizationId },
      items: {
        object: 'list',
        data: [
          { id: 'si_FAKE1907', object: 'subscription_item', price: { id: values.price ?? PRICES['team:monthly'] } },
        ],
      },
      customer_email: CUSTOMER_EMAIL,
    },
    options,
  );
}

const deletedEvent = (values: SubscriptionValues, options: EventOptions = {}) =>
  subscription('customer.subscription.deleted', values, options);

const handlersApp = () =>
  createApp(implementedOperations, { stripeHandlers: stripeEventHandlers() } as Parameters<typeof createApp>[1]);

async function send(body: Record<string, unknown>, options: { env?: Env } = {}) {
  const raw = JSON.stringify(body);
  return handlersApp().request(
    PATH,
    {
      method: 'POST',
      // 署名の時刻は今の時計（時計を進めたテストでも、署名の許容の幅に入る）
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': await stripeSignature(raw, unixSeconds(new Date())),
      },
      body: raw,
    },
    options.env ?? stripeEnv(),
  );
}

async function sendOk(body: Record<string, unknown>, options: { env?: Env } = {}) {
  const res = await send(body, options);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ received: true });
  return res;
}

async function contractRow(organizationId: string) {
  const db = commonDb(workerEnv);
  return db.first(
    db.statement((q) =>
      q.selectFrom('organization_contracts').selectAll().where('organization_id', '=', organizationId),
    ),
  );
}

async function organizationRow(id: string) {
  const db = commonDb(workerEnv);
  return db.first(db.statement((q) => q.selectFrom('organizations').selectAll().where('id', '=', id)));
}

async function customerRow(organizationId: string) {
  const db = commonDb(workerEnv);
  return db.first(
    db.statement((q) => q.selectFrom('stripe_customers').selectAll().where('organization_id', '=', organizationId)),
  );
}

async function eventRow(id: string) {
  const db = commonDb(workerEnv);
  return db.first(db.statement((q) => q.selectFrom('stripe_events').selectAll().where('id', '=', id)));
}

async function organizationLogs(organizationId: string) {
  const db = orgDb(workerEnv, verifiedOrganizationForTest(organizationId));
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom('change_logs')
        .selectAll()
        .where('organization_id', '=', organizationId)
        .where('entity_type', '=', 'organization')
        .orderBy('created_at')
        .orderBy('id'),
    ),
  );
}

const logsOf = async (organizationId: string, action: string) =>
  (await organizationLogs(organizationId)).filter((row) => row.action === action);

async function linkCustomer(
  organizationId: string,
  customerId: string,
  subscriptionId: string | null,
  eventAt: string | null = null,
) {
  const db = commonDb(workerEnv);
  await db.batch([
    db.statement((q) =>
      q.insertInto('stripe_customers').values({
        organization_id: organizationId,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscriptionId,
        subscription_event_at: eventAt,
        created_at: AT,
        updated_at: AT,
      }),
    ),
  ]);
}

async function insertContract(
  organizationId: string,
  contract: { plan: 'team' | 'business' | 'custom'; billing_interval: 'monthly' | 'yearly' },
) {
  const db = commonDb(workerEnv);
  await db.batch([
    db.statement((q) =>
      q.insertInto('organization_contracts').values({
        organization_id: organizationId,
        extra_10gb_units: 0,
        extra_50gb_units: 0,
        custom_member_limit: contract.plan === 'custom' ? 80 : null,
        custom_attachment_quota_bytes: null,
        created_at: AT,
        updated_at: AT,
        ...contract,
      }),
    ),
  ]);
}

type OrganizationValues = {
  suspended_at?: string | null;
  suspension_cause?: string | null;
  purge_on?: string | null;
  trial_ends_on?: string | null;
};

async function updateOrganization(id: string, values: OrganizationValues) {
  const db = commonDb(workerEnv);
  await db.batch([db.statement((q) => q.updateTable('organizations').set(values).where('id', '=', id))]);
}

async function updateCustomer(organizationId: string, values: { stripe_subscription_id?: string | null }) {
  const db = commonDb(workerEnv);
  await db.batch([
    db.statement((q) => q.updateTable('stripe_customers').set(values).where('organization_id', '=', organizationId)),
  ]);
}

type Subscribed = { organization: OrganizationFixture; customer: string; sub: string };

// チームの月払いを Stripe で払っている、利用中のチーム用の組織。順序の印は止める前のイベントの時刻
async function subscribedOrganization(
  overrides: Parameters<typeof createOrganization>[0] = {},
  markAt: string | null = isoOf(T - 1000),
): Promise<Subscribed> {
  const organization = await createOrganization({ ...PLAN_LIMITS.team, trial_ends_on: null, ...overrides });
  await insertContract(organization.id, { plan: 'team', billing_interval: 'monthly' });
  const customer = newCustomerId();
  const sub = newSubscriptionId();
  await linkCustomer(organization.id, customer, sub, markAt);
  return { organization, customer, sub };
}

// 解約で止まった組織（webhook の deleted で止めた後の状態を、行で作る）。記録は空で、順序の印は解約のイベントの時刻
async function billingSuspendedOrganization(cause: 'billing' | 'trial' = 'billing'): Promise<Subscribed> {
  const organization = await createOrganization({
    ...PLAN_LIMITS.team,
    trial_ends_on: cause === 'trial' ? '2026-11-01' : null,
    suspended_at: OPERATOR_SUSPENDED_AT,
    suspension_cause: cause,
  });
  if (cause === 'billing') await insertContract(organization.id, { plan: 'team', billing_interval: 'monthly' });
  const customer = newCustomerId();
  if (cause === 'billing') await linkCustomer(organization.id, customer, null, isoOf(T));
  return { organization, customer, sub: newSubscriptionId() };
}

const operatorToken = async () => (await withNewSession(await getOperator())).token;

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
  // ログは1行の JSON で、顧客のメール、署名の鍵、キーを出さない。処理は Stripe を呼ばない
  const lines = logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
  for (const line of lines) {
    expect(line).not.toContain('\n');
    expect(() => JSON.parse(line) as unknown).not.toThrow();
    expect(line).not.toContain(CUSTOMER_EMAIL);
    expect(line).not.toContain(FAKE_STRIPE_WEBHOOK_SECRET);
    expect(line).not.toContain(FAKE_STRIPE_SECRET_KEY);
  }
  expect(globalFetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const loggedLines = () => logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
const loggedResult = (result: string, organizationId?: string) =>
  loggedLines().some(
    (line) => line.includes(`"result":"${result}"`) && (organizationId === undefined || line.includes(organizationId)),
  );

type HistoryOutput = OutputOf<typeof organizationHistory>;

async function historyOf(organization: OrganizationFixture, admin: Person): Promise<HistoryOutput> {
  const res = await post(createApp(implementedOperations), organizationHistory, {
    slug: organization.slug,
    token: admin.token,
    env: stripeEnv(),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as HistoryOutput;
}

describe('完了条件: customer.subscription.deleted で、記録したサブスクリプションの組織を一時的に止める', () => {
  test('stripeEventHandlers は customer.subscription.deleted を持つ', () => {
    expect(Object.keys(stripeEventHandlers())).toContain('customer.subscription.deleted');
  });

  test('解約で、組織を処理した日時で止め（理由は billing、消す予定日は空）、記録を空にし、契約は残し、履歴に Stripe の停止を1行残す', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const body = deletedEvent({ organizationId: organization.id, customer, subscription: sub });
    await sendOk(body);

    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
      purge_on: null,
      updated_at: NOW_ISO,
      ...PLAN_LIMITS.team,
    });
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: customer,
      stripe_subscription_id: null,
      subscription_event_at: isoOf(T),
      updated_at: NOW_ISO,
    });
    // 止めた後も前のプランが見える
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });

    const logs = await organizationLogs(organization.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actor_user_id: null,
      operator: null,
      billing_account_id: null,
      entity_type: 'organization',
      entity_id: organization.id,
      workspace_id: null,
      action: 'suspend',
      created_at: NOW_ISO,
    });
    expect(JSON.parse(logs[0]!.changes_json)).toEqual({
      suspended_at: [null, NOW_ISO],
      purge_on: [null, null],
      suspension_cause: [null, 'billing'],
    });
    expect(loggedResult('suspended', organization.id)).toBe(true);
  });

  test('止めた組織の管理者は入れない（403 の organization_suspended）', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const admin = await createPerson({ organization, admin: true });
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    const res = await post(createApp(implementedOperations), organizationHistory, {
      slug: organization.slug,
      token: admin.token,
      env: stripeEnv(),
    });
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('organization_suspended');
  });

  test('解約のイベントが順序の印より古くても止める。印は新しい方のまま', async () => {
    const { organization, customer, sub } = await subscribedOrganization({}, isoOf(T + 10));
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
    });
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_subscription_id: null,
      subscription_event_at: isoOf(T + 10),
    });
  });

  test('止めた Stripe の停止は、運用者が再開した後の組織の変更の履歴に「Stripe」の停止として出る', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const admin = await createPerson({ organization, admin: true });
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    const resumed = await post(createApp(implementedOperations), organizationResume, {
      token: await operatorToken(),
      body: { slug: organization.slug },
      env: stripeEnv(),
    });
    expect(resumed.status).toBe(200);
    const history = await historyOf(organization, admin);
    const suspended = history.entries.find((entry) => entry.event.kind === 'organization_suspended');
    expect(suspended).toMatchObject({ actor: { kind: 'stripe' }, event: { purge_on: null } });
    const resumedEntry = history.entries.find((entry) => entry.event.kind === 'organization_resumed');
    expect(resumedEntry).toMatchObject({ actor: { kind: 'operator' } });
  });
});

describe('完了条件: 解約かお試しの期限切れで止まった組織は、買い直したら自動で再開する', () => {
  test('解約で止まった組織が新しいサブスクリプションを買うと、記録し、契約を書き、再開し、履歴に変更と Stripe の再開を残す', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const admin = await createPerson({ organization, admin: true });
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));

    vi.setSystemTime(LATER);
    const next = newSubscriptionId();
    const completed = checkoutCompleted(
      { organizationId: organization.id, customer, subscription: next },
      { created: T + 100 },
    );
    await sendOk(completed);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: next });
    expect(await eventRow(completed.id as string)).toMatchObject({ is_handled: 1 });

    const created = subscription(
      'customer.subscription.created',
      { organizationId: organization.id, customer, subscription: next, price: PRICES['business:yearly'] },
      { created: T + 100 },
    );
    await sendOk(created);
    expect(await eventRow(created.id as string)).toMatchObject({ is_handled: 1 });
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: null,
      suspension_cause: null,
      purge_on: null,
      ...PLAN_LIMITS.business,
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_subscription_id: next,
      subscription_event_at: isoOf(T + 100),
    });

    const resumes = await logsOf(organization.id, 'resume');
    expect(resumes).toHaveLength(1);
    expect(resumes[0]).toMatchObject({ actor_user_id: null, operator: null, billing_account_id: null });
    expect(JSON.parse(resumes[0]!.changes_json)).toEqual({
      suspended_at: [NOW_ISO, null],
      purge_on: [null, null],
      suspension_cause: ['billing', null],
    });
    const updates = await logsOf(organization.id, 'update');
    expect(updates).toHaveLength(1);
    expect(JSON.parse(updates[0]!.changes_json)).toMatchObject({
      plan: ['team', 'business'],
      billing_interval: ['monthly', 'yearly'],
    });

    const history = await historyOf(organization, admin);
    expect(history.entries.find((entry) => entry.event.kind === 'organization_resumed')).toMatchObject({
      actor: { kind: 'stripe' },
    });
    expect(history.entries.find((entry) => entry.event.kind === 'organization_suspended')).toMatchObject({
      actor: { kind: 'stripe' },
    });
    expect(history.entries.find((entry) => entry.event.kind === 'organization_plan_changed')).toMatchObject({
      actor: { kind: 'stripe' },
    });
  });

  test('前と同じプランと周期を買い直しても、再開する（契約が同じでも停止は解く）', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    vi.setSystemTime(LATER);
    const next = newSubscriptionId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, subscription: next, price: PRICES['team:monthly'] },
        { created: T + 100 },
      ),
    );
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    const resumes = await logsOf(organization.id, 'resume');
    expect(resumes).toHaveLength(1);
    expect(JSON.parse(resumes[0]!.changes_json)).toEqual({
      suspended_at: [NOW_ISO, null],
      purge_on: [null, null],
      suspension_cause: ['billing', null],
    });
  });

  test('お試しの期限切れで止まった組織が初めて買うと、顧客を結び、契約を書き、お試しを終え、再開し、履歴に Stripe の再開が出る', async () => {
    const { organization, customer } = await billingSuspendedOrganization('trial');
    const sub = newSubscriptionId();
    await sendOk(
      subscription('customer.subscription.created', { organizationId: organization.id, customer, subscription: sub }),
    );
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: customer,
      stripe_subscription_id: sub,
    });
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: null,
      suspension_cause: null,
      trial_ends_on: null,
      ...PLAN_LIMITS.team,
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    const resumes = await logsOf(organization.id, 'resume');
    expect(resumes).toHaveLength(1);
    expect(JSON.parse(resumes[0]!.changes_json)).toEqual({
      suspended_at: [OPERATOR_SUSPENDED_AT, null],
      purge_on: [null, null],
      suspension_cause: ['trial', null],
    });

    const admin = await createPerson({ organization, admin: true });
    const history = await historyOf(organization, admin);
    expect(history.entries.find((entry) => entry.event.kind === 'organization_resumed')).toMatchObject({
      actor: { kind: 'stripe' },
    });
  });

  test('サブスクリプションの作成が Checkout の完了より先に届いても、記録して再開する', async () => {
    const { organization, customer } = await billingSuspendedOrganization('billing');
    const next = newSubscriptionId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, subscription: next },
        { created: T + 100 },
      ),
    );
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: next });
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
  });

  test('再開を書いたのに履歴を書けなくても、200 で再開は残る', async () => {
    const { organization, customer } = await billingSuspendedOrganization('billing');
    const failing = envWithD1Hooks(stripeEnv(), {
      beforeBatch: (sqls) => {
        if (sqls.some((sql) => sql.startsWith('insert into "change_logs"'))) throw new Error('secret SQL detail');
      },
    });
    const body = subscription(
      'customer.subscription.created',
      { organizationId: organization.id, customer, subscription: newSubscriptionId() },
      { created: T + 100 },
    );
    await sendOk(body, { env: failing });
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    for (const line of loggedLines()) expect(line).not.toContain('secret SQL detail');
  });
});

describe('断る場合: 解約のイベントで止めない', () => {
  test('運用者が先に止めた組織は、記録だけ空にし、停止の日時と理由はそのまま、履歴も書かない', async () => {
    const { organization, customer, sub } = await subscribedOrganization({
      suspended_at: OPERATOR_SUSPENDED_AT,
      suspension_cause: 'operator',
    });
    const body = deletedEvent({ organizationId: organization.id, customer, subscription: sub });
    await sendOk(body);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: OPERATOR_SUSPENDED_AT,
      suspension_cause: 'operator',
      purge_on: null,
    });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: null });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    expect(loggedResult('subscription_ended', organization.id)).toBe(true);
  });

  test('理由の無い停止（マイグレーションの前から止まっている）と、解約で消す予定日のある停止も、止め直さない', async () => {
    for (const overrides of [
      { suspended_at: OPERATOR_SUSPENDED_AT },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'operator', purge_on: LATER_PURGE_ON },
    ]) {
      const { organization, customer, sub } = await subscribedOrganization(overrides);
      await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
      const label = JSON.stringify(overrides);
      expect(await organizationRow(organization.id), label).toMatchObject({
        suspended_at: OPERATOR_SUSPENDED_AT,
        suspension_cause: overrides.suspension_cause ?? null,
        purge_on: overrides.purge_on ?? null,
      });
      expect(await customerRow(organization.id), label).toMatchObject({ stripe_subscription_id: null });
      expect(await organizationLogs(organization.id), label).toHaveLength(0);
    }
  });

  test('個別の契約の組織は止めない。契約もそのまま', async () => {
    const organization = await createOrganization({ member_limit: 80, trial_ends_on: null });
    await insertContract(organization.id, { plan: 'custom', billing_interval: 'yearly' });
    const customer = newCustomerId();
    const sub = newSubscriptionId();
    await linkCustomer(organization.id, customer, sub, isoOf(T - 1000));
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'custom', billing_interval: 'yearly' });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: null });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('自分用の組織は止めない', async () => {
    const owner = await createPerson();
    const organization = await createPersonalOrganizationRow(owner.accountId);
    const customer = newCustomerId();
    const sub = newSubscriptionId();
    await linkCustomer(organization.id, customer, sub, isoOf(T - 1000));
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('組織に結ばれた顧客と customer が違う、顧客が結ばれていないときは、何も変えず結ばず（処理を終える）、ログは not_linked', async () => {
    const { organization, sub } = await subscribedOrganization();
    const before = await customerRow(organization.id);
    const other = deletedEvent({ organizationId: organization.id, customer: newCustomerId(), subscription: sub });
    await sendOk(other);
    expect(await customerRow(organization.id)).toEqual(before);
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null });
    expect(await eventRow(other.id as string)).toMatchObject({ is_handled: 1 });

    const unlinked = await createOrganization({ ...PLAN_LIMITS.team });
    const customer = newCustomerId();
    const body = deletedEvent({ organizationId: unlinked.id, customer, subscription: newSubscriptionId() });
    await sendOk(body);
    expect(await customerRow(unlinked.id)).toBeUndefined();
    expect(await organizationRow(unlinked.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    const db = commonDb(workerEnv);
    expect(
      await db.first(
        db.statement((q) =>
          q.selectFrom('stripe_customers').select('organization_id').where('stripe_customer_id', '=', customer),
        ),
      ),
    ).toBeUndefined();
    expect(loggedResult('not_linked', organization.id)).toBe(true);
    expect(loggedResult('not_linked', unlinked.id)).toBe(true);
  });

  test('記録したサブスクリプションと ID が違う（2つ目の購入の返金）、記録が空のときは、何も変えず保留にもしない（other_subscription）', async () => {
    const { organization, customer } = await subscribedOrganization();
    const before = await customerRow(organization.id);
    const other = deletedEvent({ organizationId: organization.id, customer, subscription: newSubscriptionId() });
    await sendOk(other);
    expect(await customerRow(organization.id)).toEqual(before);
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await eventRow(other.id as string)).toMatchObject({ is_handled: 1 });
    expect(loggedResult('other_subscription', organization.id)).toBe(true);

    const empty = await createOrganization({ ...PLAN_LIMITS.team });
    const emptyCustomer = newCustomerId();
    await linkCustomer(empty.id, emptyCustomer, null);
    const body = deletedEvent({ organizationId: empty.id, customer: emptyCustomer, subscription: newSubscriptionId() });
    await sendOk(body);
    expect(await organizationRow(empty.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await customerRow(empty.id)).toMatchObject({ stripe_subscription_id: null, subscription_event_at: null });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
  });

  test('metadata の組織が無い・形が崩れている、顧客・サブスクリプションの ID・created の形が崩れているときは、止めずに 200', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const bodies = [
      deletedEvent({ organizationId: undefined, customer, subscription: sub }),
      deletedEvent({ organizationId: 'not-a-uuid', customer, subscription: sub }),
      deletedEvent({ organizationId: uuidv7(), customer, subscription: sub }),
      deletedEvent({ organizationId: organization.id, customer: 'not-a-customer', subscription: sub }),
      deletedEvent({ organizationId: organization.id, customer: { id: customer }, subscription: sub }),
      deletedEvent({ organizationId: organization.id, customer, subscription: 'not-a-subscription' }),
      deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: null }),
      deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: 253402300800 }),
    ];
    for (const body of bodies) {
      await sendOk(body);
      expect(await eventRow(body.id as string)).toBeDefined();
    }
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
    for (const object of [null, 'text', 42, []]) {
      const res = await send({ ...event('customer.subscription.deleted', {}), data: { object } });
      expect(res.status, JSON.stringify(object)).toBe(200);
    }
  });

  test('テストモードのキーで livemode が true のイベントは止めない。キーが無ければ保留にする', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { livemode: true }));
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null });

    const noKey = deletedEvent({ organizationId: organization.id, customer, subscription: sub });
    await sendOk(noKey, { env: stripeEnv({ STRIPE_SECRET_KEY: undefined }) });
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
    expect(await eventRow(noKey.id as string)).toMatchObject({ is_handled: 0 });
  });

  test('解約の予約（cancel_at_period_end が真の updated）と、支払いの遅れ（past_due、unpaid）では止めない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, subscription: sub, cancelAtPeriodEnd: true },
        { created: T - 30 },
      ),
    );
    for (const [index, status] of ['past_due', 'unpaid'].entries()) {
      await sendOk(
        subscription(
          'customer.subscription.updated',
          { organizationId: organization.id, customer, subscription: sub, status },
          { created: T - 20 + index },
        ),
      );
    }
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });
});

describe('断る場合: 自動で再開しない停止は、買っても書かずに保留にする', () => {
  test('運用者が止めた組織、理由の無い停止、消す予定日のある停止（解約の理由でも）は、契約を書かず、止めたまま、保留にする', async () => {
    const cases: OrganizationValues[] = [
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'operator' },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: null },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'operator', purge_on: LATER_PURGE_ON },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'billing', purge_on: LATER_PURGE_ON },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'trial', purge_on: LATER_PURGE_ON },
    ];
    for (const values of cases) {
      const label = JSON.stringify(values);
      const organization = await createOrganization({ member_limit: 20, trial_ends_on: null });
      await updateOrganization(organization.id, values);
      const customer = newCustomerId();
      const body = subscription('customer.subscription.created', {
        organizationId: organization.id,
        customer,
        subscription: newSubscriptionId(),
      });
      await sendOk(body);
      expect(await contractRow(organization.id), label).toBeUndefined();
      expect(await organizationRow(organization.id), label).toMatchObject({
        suspended_at: OPERATOR_SUSPENDED_AT,
        suspension_cause: values.suspension_cause ?? null,
        purge_on: values.purge_on ?? null,
        member_limit: 20,
      });
      expect(await eventRow(body.id as string), label).toMatchObject({ is_handled: 0 });
      expect(await organizationLogs(organization.id), label).toHaveLength(0);
      expect(loggedResult('organization_suspended', organization.id), label).toBe(true);
    }
  });
});

describe('すり抜け: 読んだ後に変わったら書かない', () => {
  test('買い直しの反映で組織を読んだ後に、運用者が停止の理由を変えたら、契約も再開も書かずに保留にする', async () => {
    const { organization, customer } = await billingSuspendedOrganization('billing');
    let fired = false;
    const racing = envWithD1Hooks(stripeEnv(), {
      afterQuery: async (sql) => {
        if (fired || !sql.startsWith('select') || !sql.includes('left join "organization_contracts"')) return;
        fired = true;
        await updateOrganization(organization.id, { suspension_cause: 'operator' });
      },
    });
    const body = subscription(
      'customer.subscription.created',
      {
        organizationId: organization.id,
        customer,
        subscription: newSubscriptionId(),
        price: PRICES['business:yearly'],
      },
      { created: T + 100 },
    );
    await sendOk(body, { env: racing });
    expect(fired).toBe(true);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: OPERATOR_SUSPENDED_AT,
      suspension_cause: 'operator',
      ...PLAN_LIMITS.team,
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });
    expect(await logsOf(organization.id, 'resume')).toHaveLength(0);
  });

  test('組織を読んだ後に、運用者が消す予定日を付けたら（理由が billing のままでも）、書かずに保留にする', async () => {
    const { organization, customer } = await billingSuspendedOrganization('billing');
    let fired = false;
    const racing = envWithD1Hooks(stripeEnv(), {
      afterQuery: async (sql) => {
        if (fired || !sql.startsWith('select') || !sql.includes('left join "organization_contracts"')) return;
        fired = true;
        await updateOrganization(organization.id, { purge_on: LATER_PURGE_ON });
      },
    });
    const body = subscription(
      'customer.subscription.created',
      {
        organizationId: organization.id,
        customer,
        subscription: newSubscriptionId(),
        price: PRICES['business:yearly'],
      },
      { created: T + 100 },
    );
    await sendOk(body, { env: racing });
    expect(fired).toBe(true);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: OPERATOR_SUSPENDED_AT,
      purge_on: LATER_PURGE_ON,
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });
  });

  test('解約の処理で記録を読んだ後に運用者が止めたら、運用者の停止を書き換えず、Stripe の停止の履歴も書かない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    let fired = false;
    const racing = envWithD1Hooks(stripeEnv(), {
      afterQuery: async (sql) => {
        if (fired || !sql.startsWith('select') || !sql.includes('"stripe_customers"')) return;
        fired = true;
        await updateOrganization(organization.id, {
          suspended_at: OPERATOR_SUSPENDED_AT,
          suspension_cause: 'operator',
        });
      },
    });
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }), { env: racing });
    expect(fired).toBe(true);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: OPERATOR_SUSPENDED_AT,
      suspension_cause: 'operator',
    });
    expect(await logsOf(organization.id, 'suspend')).toHaveLength(0);
  });

  test('解約の処理で記録を読んだ後に記録が別のサブスクリプションに変わったら、止めない（記録の文が当たったときだけ止める）', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const replaced = newSubscriptionId();
    let fired = false;
    const racing = envWithD1Hooks(stripeEnv(), {
      afterQuery: async (sql) => {
        if (fired || !sql.startsWith('select') || !sql.includes('"stripe_customers"')) return;
        fired = true;
        await updateCustomer(organization.id, { stripe_subscription_id: replaced });
      },
    });
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }), { env: racing });
    expect(fired).toBe(true);
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: replaced });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });
});

describe('順序: 再送と入れ替わりで二重に止めない・古いイベントで戻さない', () => {
  test('同じ解約のイベントの再送は飛ばし、停止の日時も履歴も変えない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    const body = deletedEvent({ organizationId: organization.id, customer, subscription: sub });
    await sendOk(body);
    vi.setSystemTime(LATER);
    await sendOk(body);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
    });
    expect(await logsOf(organization.id, 'suspend')).toHaveLength(1);
  });

  test('同じサブスクリプションの解約が別のイベントの ID で届いても、記録が空なので何もしない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    vi.setSystemTime(LATER);
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T + 5 }));
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: NOW_ISO, updated_at: NOW_ISO });
    expect(await logsOf(organization.id, 'suspend')).toHaveLength(1);
  });

  test('運用者が再開した後に、同じサブスクリプションの解約が別の ID で届いても、止め直さない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    const resumed = await post(createApp(implementedOperations), organizationResume, {
      token: await operatorToken(),
      body: { slug: organization.slug },
      env: stripeEnv(),
    });
    expect(resumed.status).toBe(200);
    vi.setSystemTime(LATER);
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T + 5 }));
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await logsOf(organization.id, 'suspend')).toHaveLength(1);
  });

  test('解約の後に届いた同じサブスクリプションの古い updated（active）は、記録も契約も戻さず、保留にもしない（ignored_stale）', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    const late = subscription(
      'customer.subscription.updated',
      { organizationId: organization.id, customer, subscription: sub, price: PRICES['business:yearly'] },
      { created: T - 50 },
    );
    await sendOk(late);
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_subscription_id: null,
      subscription_event_at: isoOf(T),
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
    });
    expect(await eventRow(late.id as string)).toMatchObject({ is_handled: 1 });
    expect(loggedResult('ignored_stale', organization.id)).toBe(true);
    expect(await logsOf(organization.id, 'resume')).toHaveLength(0);
  });

  test('解約の後に届いた同じサブスクリプションの古い created と checkout.session.completed は、記録しない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, subscription: sub },
        { created: T - 900 },
      ),
    );
    await sendOk(
      checkoutCompleted({ organizationId: organization.id, customer, subscription: sub }, { created: T - 1000 }),
    );
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_subscription_id: null,
      subscription_event_at: isoOf(T),
    });
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
    });
  });

  test('解約と同じ秒の Checkout の完了は記録しない（記録が空の行は、印より新しいときだけ書く）', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    await sendOk(
      checkoutCompleted(
        { organizationId: organization.id, customer, subscription: newSubscriptionId() },
        { created: T },
      ),
    );
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: null });
  });

  test('created が無い・範囲外の Checkout の完了は、サブスクリプションを記録しない', async () => {
    for (const created of [null, 253402300800]) {
      const organization = await createOrganization({ member_limit: 20 });
      const customer = newCustomerId();
      await sendOk(
        checkoutCompleted(
          { organizationId: organization.id, customer, subscription: newSubscriptionId() },
          { created },
        ),
      );
      const row = await customerRow(organization.id);
      expect(row?.stripe_subscription_id ?? null, String(created)).toBeNull();
    }
  });

  test('解約の後の新しい購入（印より新しい Checkout の完了）は記録する', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    const next = newSubscriptionId();
    await sendOk(
      checkoutCompleted({ organizationId: organization.id, customer, subscription: next }, { created: T + 1 }),
    );
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: next });
  });

  test('買い直した後に届いた前のサブスクリプションの解約は、ID が違うので止めない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    vi.setSystemTime(LATER);
    const next = newSubscriptionId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, subscription: next },
        { created: T + 100 },
      ),
    );
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null });
    const late = deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T + 50 });
    await sendOk(late);
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: next });
    expect(await logsOf(organization.id, 'suspend')).toHaveLength(1);
    expect(await eventRow(late.id as string)).toMatchObject({ is_handled: 1 });
  });

  test('買い直した後に届いた前のサブスクリプションの updated は、契約を変えず組織も止めない', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    vi.setSystemTime(LATER);
    const next = newSubscriptionId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, subscription: next, price: PRICES['business:yearly'] },
        { created: T + 100 },
      ),
    );
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, subscription: sub, price: PRICES['team:monthly'] },
        { created: T + 200 },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: next });
  });
});

describe('recordStripeSubscription の順序の守り（eventAt）', () => {
  async function linked(subscriptionId: string | null, mark: string | null) {
    const organization = await createOrganization();
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer, subscriptionId, mark);
    return { organization, customer };
  }
  const record = (organizationId: string, customerId: string, subscriptionId: string, eventAt: string) =>
    recordStripeSubscription(workerEnv, { organizationId, customerId, subscriptionId, eventAt, at: NOW });

  test('記録が空で印も空なら書く', async () => {
    const { organization, customer } = await linked(null, null);
    const sub = newSubscriptionId();
    expect(await record(organization.id, customer, sub, isoOf(T))).toBe(true);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
  });

  test('記録が空なら、印より新しいイベントだけ書く（同じ時刻と古い時刻は書かない）', async () => {
    const { organization, customer } = await linked(null, isoOf(T));
    expect(await record(organization.id, customer, newSubscriptionId(), isoOf(T - 1))).toBe(false);
    expect(await record(organization.id, customer, newSubscriptionId(), isoOf(T))).toBe(false);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: null });
    const sub = newSubscriptionId();
    expect(await record(organization.id, customer, sub, isoOf(T + 1))).toBe(true);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
  });

  test('同じ ID が記録されている行は、印より古いイベントでも今までどおり書ける', async () => {
    const sub = newSubscriptionId();
    const { organization, customer } = await linked(sub, isoOf(T));
    expect(await record(organization.id, customer, sub, isoOf(T - 100))).toBe(true);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
  });

  test('別の ID が記録されている行には、新しいイベントでも書かない', async () => {
    const sub = newSubscriptionId();
    const { organization, customer } = await linked(sub, isoOf(T));
    expect(await record(organization.id, customer, newSubscriptionId(), isoOf(T + 100))).toBe(false);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
  });
});

describe('組織の分離', () => {
  test('ある組織の解約は、ほかの組織の停止、記録、契約、履歴に触れない', async () => {
    const target = await subscribedOrganization();
    const bystander = await subscribedOrganization();
    const before = {
      organization: await organizationRow(bystander.organization.id),
      customer: await customerRow(bystander.organization.id),
      contract: await contractRow(bystander.organization.id),
    };
    await sendOk(
      deletedEvent({ organizationId: target.organization.id, customer: target.customer, subscription: target.sub }),
    );
    expect(await organizationRow(target.organization.id)).toMatchObject({ suspension_cause: 'billing' });
    expect(await organizationRow(bystander.organization.id)).toEqual(before.organization);
    expect(await customerRow(bystander.organization.id)).toEqual(before.customer);
    expect(await contractRow(bystander.organization.id)).toEqual(before.contract);
    expect(await organizationLogs(bystander.organization.id)).toHaveLength(0);
  });

  test('metadata が別の組織を指す解約（顧客もサブスクリプションもこちらの組織のもの）は、どちらの組織も止めない', async () => {
    const owner = await subscribedOrganization();
    const other = await subscribedOrganization();
    await sendOk(
      deletedEvent({ organizationId: other.organization.id, customer: owner.customer, subscription: owner.sub }),
    );
    await sendOk(
      deletedEvent({ organizationId: other.organization.id, customer: other.customer, subscription: owner.sub }),
    );
    for (const { organization, sub } of [owner, other]) {
      expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
      expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: sub });
      expect(await organizationLogs(organization.id)).toHaveLength(0);
    }
  });

  test('ある組織の買い直しは、同じく解約で止まったほかの組織を再開しない', async () => {
    const target = await billingSuspendedOrganization('billing');
    const bystander = await billingSuspendedOrganization('billing');
    const before = await organizationRow(bystander.organization.id);
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: target.organization.id, customer: target.customer, subscription: newSubscriptionId() },
        { created: T + 100 },
      ),
    );
    expect(await organizationRow(target.organization.id)).toMatchObject({ suspended_at: null });
    expect(await organizationRow(bystander.organization.id)).toEqual(before);
    expect(await organizationLogs(bystander.organization.id)).toHaveLength(0);
  });
});

describe('履歴の画面: した人が空の停止と再開の「Stripe」', () => {
  test('理由が billing へ・billing から変わった停止と再開、trial から空への再開は Stripe。ほかは今までどおり', async () => {
    const organization = await createOrganization();
    const admin = await createPerson({ organization, admin: true });
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 1) + minutes * 60_000).toISOString();
    const S = '2026-11-01T00:00:00.000Z';
    const cases: [string, Parameters<typeof createChangeLog>[1], string][] = [
      [
        'Stripe の停止',
        {
          action: 'suspend',
          changes_json: JSON.stringify({
            suspended_at: [null, S],
            purge_on: [null, null],
            suspension_cause: [null, 'billing'],
          }),
        },
        'stripe',
      ],
      [
        '解約の停止からの Stripe の再開',
        {
          action: 'resume',
          changes_json: JSON.stringify({
            suspended_at: [S, null],
            purge_on: [null, null],
            suspension_cause: ['billing', null],
          }),
        },
        'stripe',
      ],
      [
        'お試しの期限切れからの Stripe の再開',
        {
          action: 'resume',
          changes_json: JSON.stringify({
            suspended_at: [S, null],
            purge_on: [null, null],
            suspension_cause: ['trial', null],
          }),
        },
        'stripe',
      ],
      [
        'お試しの期限切れの停止（理由の列なし）',
        { action: 'suspend', changes_json: JSON.stringify({ suspended_at: [null, S], purge_on: [null, null] }) },
        'system',
      ],
      [
        'お試しの期限切れの停止（trial へ）',
        {
          action: 'suspend',
          changes_json: JSON.stringify({
            suspended_at: [null, S],
            purge_on: [null, null],
            suspension_cause: [null, 'trial'],
          }),
        },
        'system',
      ],
      [
        '理由の無い再開',
        { action: 'resume', changes_json: JSON.stringify({ suspended_at: [S, null], purge_on: [null, null] }) },
        'system',
      ],
      [
        '運用者の理由で、した人が空の再開',
        {
          action: 'resume',
          changes_json: JSON.stringify({
            suspended_at: [S, null],
            purge_on: [null, null],
            suspension_cause: ['operator', null],
          }),
        },
        'system',
      ],
      [
        '運用者の停止（billing と無関係）',
        {
          action: 'suspend',
          operator: OPERATOR_LOGIN_ID,
          changes_json: JSON.stringify({
            suspended_at: [null, S],
            purge_on: [null, null],
            suspension_cause: [null, 'operator'],
          }),
        },
        'operator',
      ],
      [
        '運用者が解約の停止を再開',
        {
          action: 'resume',
          operator: OPERATOR_LOGIN_ID,
          changes_json: JSON.stringify({
            suspended_at: [S, null],
            purge_on: [null, null],
            suspension_cause: ['billing', null],
          }),
        },
        'operator',
      ],
    ];
    const ids: [string, string, string][] = [];
    for (const [index, [label, overrides, actor]] of cases.entries()) {
      const row = await createChangeLog(organization, { created_at: at(index), ...overrides });
      ids.push([label, row.id, actor]);
    }
    const history = await historyOf(organization, admin);
    for (const [label, id, actor] of ids) {
      expect(history.entries.find((entry) => entry.id === id)?.actor.kind, label).toBe(actor);
    }
  });
});

// Stripe の偽物。送られた要求を記録し、Checkout の URL を持つ成功を返す
function fakeStripe() {
  const sent: { url: string; form: URLSearchParams }[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, form: new URLSearchParams(await request.text()) });
    return Response.json({ id: 'cs_test_FAKE1907', object: 'checkout.session', url: CHECKOUT_URL });
  });
  return { fetcher, sent, app: createApp(implementedOperations, { fetcher }) };
}

async function billingAdmin(organization: { id: string }) {
  const admin = await createPerson();
  const db = commonDb(workerEnv);
  await db.batch([
    db.statement((q) =>
      q.insertInto('billing_administrators').values({
        id: uuidv7(),
        organization_id: organization.id,
        account_id: admin.accountId,
        status: 'active',
        invited_by: admin.accountId,
        is_bootstrap: 0,
        created_at: AT,
        updated_at: AT,
      }),
    ),
  ]);
  return admin;
}

const billingCheckout = (app: ReturnType<typeof createApp>, slug: string, person: Person, useEnv: Env = stripeEnv()) =>
  post(app, billingCheckoutStart, {
    token: person.token,
    body: { slug, plan: 'team', billing_interval: 'monthly' },
    env: useEnv,
  });

async function readSummary(slug: string, person: Person, useEnv: Env = stripeEnv()) {
  const res = await post(createApp(implementedOperations), billingOrganizationSummary, {
    token: person.token,
    body: { slug },
    env: useEnv,
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { state: string; checkout_enabled: boolean; repurchase?: unknown };
}

describe('完了条件: 止めた組織の請求管理者が、請求の画面から買い直せる', () => {
  test('解約の webhook で止まった組織の請求管理者は、Checkout を作れる（記録が空なので subscription_exists に当たらない）', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await billingCheckout(stripe.app, organization.slug, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: CHECKOUT_URL });
    expect(stripe.sent).toHaveLength(1);
    expect(stripe.sent[0]!.form.get('client_reference_id')).toBe(organization.id);
    expect(stripe.sent[0]!.form.get('customer')).toBe(customer);
    expect(stripe.sent[0]!.form.get('success_url')).toBe(`${testEnv.PUBLIC_ORIGIN}/auth/billing?checkout=success`);
    // Checkout を作るだけで、契約も停止も変えない
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
    });
  });

  test('お試しの期限切れで止まった組織の請求管理者も、Checkout を作れる', async () => {
    const { organization } = await billingSuspendedOrganization('trial');
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await billingCheckout(stripe.app, organization.slug, admin);
    expect(res.status).toBe(200);
    expect(stripe.sent).toHaveLength(1);
  });

  test('billing-organization-summary の repurchase は、解約・お試しの期限切れで止まり、消す予定日が無く、請求を始めているチーム用の組織で真', async () => {
    for (const cause of ['billing', 'trial'] as const) {
      const { organization } = await billingSuspendedOrganization(cause);
      const admin = await billingAdmin(organization);
      const summary = await readSummary(organization.slug, admin);
      expect(summary, cause).toMatchObject({ state: 'suspended', checkout_enabled: true, repurchase: true });
    }
  });
});

describe('断る場合: 買い直せない停止と組織', () => {
  test('運用者が止めた、理由の無い、消す予定日のある停止は、請求管理者も 403 の organization_suspended で、Stripe を呼ばない', async () => {
    const cases: OrganizationValues[] = [
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'operator' },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: null },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'billing', purge_on: LATER_PURGE_ON },
      { suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'trial', purge_on: LATER_PURGE_ON },
    ];
    for (const values of cases) {
      const organization = await createOrganization({ member_limit: 20 });
      await updateOrganization(organization.id, values);
      const admin = await billingAdmin(organization);
      const stripe = fakeStripe();
      const res = await billingCheckout(stripe.app, organization.slug, admin);
      expect(res.status, JSON.stringify(values)).toBe(403);
      expect(await errorCodeOf(res), JSON.stringify(values)).toBe('organization_suspended');
      expect(stripe.fetcher).not.toHaveBeenCalled();
    }
  });

  test('組織の管理者（organization-checkout-start）は、解約で止まった組織に入れず 403 の organization_suspended', async () => {
    const { organization } = await billingSuspendedOrganization('billing');
    const admin = await createPerson({ organization, admin: true });
    const stripe = fakeStripe();
    const res = await post(stripe.app, organizationCheckoutStart, {
      slug: organization.slug,
      token: admin.token,
      body: { plan: 'team', billing_interval: 'monthly' },
      env: stripeEnv(),
    });
    expect(res.status).toBe(403);
    expect(await errorCodeOf(res)).toBe('organization_suspended');
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('解約で止まった個別の契約の組織は、請求管理者も Checkout を作れない', async () => {
    const organization = await createOrganization({
      member_limit: 80,
      suspended_at: OPERATOR_SUSPENDED_AT,
      suspension_cause: 'billing',
    });
    await insertContract(organization.id, { plan: 'custom', billing_interval: 'yearly' });
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    const res = await billingCheckout(stripe.app, organization.slug, admin);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });

  test('repurchase は、運用者の停止・理由の無い停止・消す予定日のある停止・利用中・請求を始めていない・個別の契約・自分用で偽', async () => {
    const cases: [string, () => Promise<{ organization: { id: string; slug: string }; env?: Env }>][] = [
      [
        '運用者の停止',
        async () => ({
          organization: await createOrganization({ suspended_at: OPERATOR_SUSPENDED_AT, suspension_cause: 'operator' }),
        }),
      ],
      [
        '理由の無い停止',
        async () => ({ organization: await createOrganization({ suspended_at: OPERATOR_SUSPENDED_AT }) }),
      ],
      [
        '消す予定日のある停止',
        async () => ({
          organization: await createOrganization({
            suspended_at: OPERATOR_SUSPENDED_AT,
            suspension_cause: 'billing',
            purge_on: LATER_PURGE_ON,
          }),
        }),
      ],
      ['利用中', async () => ({ organization: await createOrganization() })],
      [
        '請求を始めていない',
        async () => ({ organization: (await billingSuspendedOrganization('billing')).organization, env: testEnv }),
      ],
      [
        '個別の契約',
        async () => {
          const organization = await createOrganization({
            member_limit: 80,
            suspended_at: OPERATOR_SUSPENDED_AT,
            suspension_cause: 'billing',
          });
          await insertContract(organization.id, { plan: 'custom', billing_interval: 'yearly' });
          return { organization };
        },
      ],
      [
        '自分用',
        async () => {
          const owner = await createPerson();
          return {
            organization: await createPersonalOrganizationRow(owner.accountId, {
              suspended_at: OPERATOR_SUSPENDED_AT,
              suspension_cause: 'billing',
            }),
          };
        },
      ],
    ];
    for (const [label, setup] of cases) {
      const { organization, env } = await setup();
      const admin = await billingAdmin(organization);
      const summary = await readSummary(organization.slug, admin, env ?? stripeEnv());
      expect(summary.repurchase, label).toBe(false);
    }
  });

  test('ほかの組織の請求管理者は、解約で止まった組織の Checkout を作れず（404）、要約も読めない', async () => {
    const mine = await billingSuspendedOrganization('billing');
    const other = await billingSuspendedOrganization('billing');
    const admin = await billingAdmin(mine.organization);
    const stripe = fakeStripe();
    const res = await billingCheckout(stripe.app, other.organization.slug, admin);
    expect(res.status).toBe(404);
    expect(stripe.fetcher).not.toHaveBeenCalled();
    const summary = await post(createApp(implementedOperations), billingOrganizationSummary, {
      token: admin.token,
      body: { slug: other.organization.slug },
      env: stripeEnv(),
    });
    expect(summary.status).toBe(404);
  });
});

// レビューで見つかった筋（Issue #1907 の PR の前の点検）
describe('レビューの指摘: 払っていない終わり、同じ秒、履歴の並び', () => {
  test('支払いが一度も済まずに終わった（incomplete_expired）サブスクリプションの解約は、記録を空にするだけで、お試し中の組織を止めない', async () => {
    const organization = await createOrganization({ ...PLAN_LIMITS.team, trial_ends_on: '2026-12-20' });
    const customer = newCustomerId();
    const sub = newSubscriptionId();
    await linkCustomer(organization.id, customer, sub, isoOf(T - 1000));
    const body = deletedEvent(
      { organizationId: organization.id, customer, subscription: sub, status: 'incomplete_expired' },
      { created: T },
    );
    await sendOk(body);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: null,
      suspension_cause: null,
      trial_ends_on: '2026-12-20',
    });
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_subscription_id: null,
      subscription_event_at: isoOf(T),
    });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    expect(loggedResult('subscription_expired', organization.id)).toBe(true);
    expect(loggedResult('suspended', organization.id)).toBe(false);
  });

  test('支払いが済まずに終わった後も、請求管理者は Checkout を作れる（記録が空なので subscription_exists に当たらない）', async () => {
    const organization = await createOrganization({ ...PLAN_LIMITS.team, trial_ends_on: '2026-12-20' });
    const customer = newCustomerId();
    const sub = newSubscriptionId();
    await linkCustomer(organization.id, customer, sub, isoOf(T - 1000));
    await sendOk(
      deletedEvent({ organizationId: organization.id, customer, subscription: sub, status: 'incomplete_expired' }),
    );
    const admin = await billingAdmin(organization);
    const stripe = fakeStripe();
    expect((await billingCheckout(stripe.app, organization.slug, admin)).status).toBe(200);
  });

  test('解約と同じ秒の、同じサブスクリプションの updated（active）は、保留にせず ignored_stale で終える', async () => {
    const { organization, customer, sub } = await subscribedOrganization();
    await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }, { created: T }));
    const same = subscription(
      'customer.subscription.updated',
      { organizationId: organization.id, customer, subscription: sub, price: PRICES['business:yearly'] },
      { created: T },
    );
    await sendOk(same);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: null });
    expect(await organizationRow(organization.id)).toMatchObject({ suspension_cause: 'billing' });
    expect(await eventRow(same.id as string)).toMatchObject({ is_handled: 1 });
    expect(loggedResult('ignored_stale', organization.id)).toBe(true);
  });

  test('買い直しで再開した履歴は、契約の変更の行より再開の行が新しく、毎回同じ並びになる', async () => {
    for (let round = 0; round < 5; round++) {
      vi.setSystemTime(NOW);
      const { organization, customer, sub } = await subscribedOrganization();
      await sendOk(deletedEvent({ organizationId: organization.id, customer, subscription: sub }));
      vi.setSystemTime(LATER);
      await sendOk(
        subscription(
          'customer.subscription.created',
          {
            organizationId: organization.id,
            customer,
            subscription: newSubscriptionId(),
            price: PRICES['business:yearly'],
          },
          { created: T + 100 },
        ),
      );
      const logs = await organizationLogs(organization.id);
      expect(logs.map((row) => row.action)).toEqual(['suspend', 'update', 'resume']);
      expect(logs[2]!.created_at > logs[1]!.created_at).toBe(true);
    }
  });
});

describe('レビューの指摘: 停止中の Checkout は請求管理者だけ', () => {
  test('startCheckout は、組織の管理者の書き手では、自動で再開できる停止でも 403 で断る', async () => {
    const { organization } = await billingSuspendedOrganization('billing');
    const stripe = fakeStripe();
    await expect(
      startCheckout(
        stripeEnv(),
        stripe.fetcher,
        { slug: organization.slug, plan: 'team', billing_interval: 'monthly' },
        { kind: 'admin', organizationId: organization.id },
        NOW,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'organization_suspended' });
    expect(stripe.fetcher).not.toHaveBeenCalled();
  });
});

describe('レビューの指摘: 読んだ後に停止の日時だけが変わったら、保留にせず再送させる', () => {
  test('組織を読んだ後に停止の日時が変わっても、今も自動で再開できる停止なら、投げて（500）再送で再開する', async () => {
    const { organization, customer } = await billingSuspendedOrganization('billing');
    let fired = false;
    const racing = envWithD1Hooks(stripeEnv(), {
      afterQuery: async (sql) => {
        if (fired || !sql.startsWith('select') || !sql.includes('left join "organization_contracts"')) return;
        fired = true;
        await updateOrganization(organization.id, { suspended_at: NOW_ISO });
      },
    });
    const body = subscription(
      'customer.subscription.created',
      {
        organizationId: organization.id,
        customer,
        subscription: newSubscriptionId(),
        price: PRICES['business:yearly'],
      },
      { created: T + 100 },
    );
    const first = await send(body, { env: racing });
    expect(fired).toBe(true);
    expect(first.status).toBe(500);
    expect(await organizationRow(organization.id)).toMatchObject({
      suspended_at: NOW_ISO,
      suspension_cause: 'billing',
    });
    expect(loggedResult('organization_suspended', organization.id)).toBe(false);

    await sendOk(body);
    expect(await organizationRow(organization.id)).toMatchObject({ suspended_at: null, suspension_cause: null });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
  });
});
