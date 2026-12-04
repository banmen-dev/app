// Stripe の webhook のイベントの処理（src/server/billing/stripe-handlers.ts。Issue #1902）。
// 署名つきのイベントを受け口（POST /api/billing/stripe/webhook）に送り、共通の表（stripe_customers、organization_contracts、
// organizations）と組織の変更の履歴（change_logs）を読む。
// - checkout.session.completed は顧客とサブスクリプションの ID を組織に結ぶ
// - customer.subscription.created / updated は、status が active か trialing のときだけ、Price から決めたプランと周期を契約に反映する
// - 古いイベント、livemode とキーの種類の不一致、結べない顧客、停止中・個別・自分用の組織には書かない（どれも 200 で記録される）
import { env as workerEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { stripeEventHandlers } from '../src/server/billing/stripe-handlers.ts';
import { commonDb, orgDb } from '../src/server/db/index.ts';
import { envWithD1Hooks, verifiedOrganizationForTest } from '../src/server/db/testing.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { organizationHistory } from '../src/shared/operations/organization/organization-history.ts';
import { PLAN_LIMITS } from '../src/shared/organization-plan.ts';
import { AT, createOrganization, createPersonalOrganizationRow, uuidv7 } from './factories.ts';
import { post } from './operations/harness.ts';
import { createPerson } from './operations/world.ts';
import {
  FAKE_STRIPE_PRICES,
  FAKE_STRIPE_SECRET_KEY,
  FAKE_STRIPE_WEBHOOK_SECRET,
  stripeEnv,
  stripeSignature,
  unixSeconds,
} from './stripe-helpers.ts';

const PATH = '/api/billing/stripe/webhook';
const NOW = new Date('2026-12-04T09:00:00.000Z');
const T = unixSeconds(NOW);
const GIB = 1024 ** 3;
// 本文に混ぜ、ログに出ないことを確かめる値（架空）
const CUSTOMER_EMAIL = 'aoba-webhook@example.test';
// 架空の値。GitHub の秘密の検出に当たらないよう、つないで作る
const FAKE_LIVE_KEY = ['sk', 'live', 'FAKE0000000000000000000000000000unit'].join('_');

const newEventId = () => `evt_FAKE${crypto.randomUUID().replaceAll('-', '')}`;
const newCustomerId = () => `cus_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
const newSubscriptionId = () => `sub_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
// subscription() が省いたときに使う、顧客ごとのサブスクリプションの ID
const subscriptionOf = (customer: string) => `sub_${customer.slice('cus_'.length)}`;
const isoOf = (seconds: number) => new Date(seconds * 1000).toISOString();

const PRICES = {
  'team:monthly': 'price_FAKEteamMonthly',
  'team:yearly': 'price_FAKEteamYearly',
  'business:monthly': 'price_FAKEbusinessMonthly',
  'business:yearly': 'price_FAKEbusinessYearly',
} as const;

type EventOptions = { id?: string; created?: number; livemode?: boolean };

function event(type: string, object: Record<string, unknown>, options: EventOptions = {}): Record<string, unknown> {
  const livemode = options.livemode ?? false;
  return {
    id: options.id ?? newEventId(),
    object: 'event',
    api_version: '2026-11-17.clover',
    type,
    created: options.created ?? T,
    livemode,
    pending_webhooks: 1,
    data: { object: { livemode, ...object } },
  };
}

function checkoutCompleted(
  values: { organizationId?: unknown; customer?: unknown; subscription?: unknown; mode?: string },
  options: EventOptions = {},
) {
  return event(
    'checkout.session.completed',
    {
      id: `cs_test_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`,
      object: 'checkout.session',
      mode: values.mode ?? 'subscription',
      status: 'complete',
      payment_status: 'paid',
      client_reference_id: values.organizationId,
      customer: values.customer,
      subscription: values.subscription,
      customer_details: { email: CUSTOMER_EMAIL },
      metadata: typeof values.organizationId === 'string' ? { organization_id: values.organizationId } : {},
    },
    options,
  );
}

type SubscriptionValues = {
  organizationId?: unknown;
  customer: string;
  price?: string;
  status?: string;
  subscription?: string;
  items?: unknown;
};

function subscription(
  type: 'customer.subscription.created' | 'customer.subscription.updated',
  values: SubscriptionValues,
  options: EventOptions = {},
) {
  return event(
    type,
    {
      // 省けば顧客ごとに1つのサブスクリプション（同じ顧客のイベントは同じサブスクリプション）
      id: values.subscription ?? subscriptionOf(values.customer),
      object: 'subscription',
      customer: values.customer,
      status: values.status ?? 'active',
      metadata: values.organizationId === undefined ? {} : { organization_id: values.organizationId },
      items: values.items ?? {
        object: 'list',
        data: [
          { id: 'si_FAKE1902', object: 'subscription_item', price: { id: values.price ?? PRICES['team:monthly'] } },
        ],
      },
      customer_email: CUSTOMER_EMAIL,
    },
    options,
  );
}

const handlersApp = () =>
  createApp(implementedOperations, { stripeHandlers: stripeEventHandlers() } as Parameters<typeof createApp>[1]);

async function send(body: Record<string, unknown>, options: { env?: Env; app?: ReturnType<typeof createApp> } = {}) {
  const raw = JSON.stringify(body);
  return (options.app ?? handlersApp()).request(
    PATH,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': await stripeSignature(raw, T) },
      body: raw,
    },
    options.env ?? stripeEnv(),
  );
}

async function sendOk(body: Record<string, unknown>, options: { env?: Env; app?: ReturnType<typeof createApp> } = {}) {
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
        .orderBy('created_at'),
    ),
  );
}

async function linkCustomer(organizationId: string, customerId: string, subscriptionId: string | null = null) {
  const db = commonDb(workerEnv);
  await db.batch([
    db.statement((q) =>
      q.insertInto('stripe_customers').values({
        organization_id: organizationId,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscriptionId,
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

// 上限がどのプランの値とも違う、お試し中のチーム用の組織
const freshOrganization = (overrides: Parameters<typeof createOrganization>[0] = {}) =>
  createOrganization({
    member_limit: 20,
    attachment_quota_bytes: 40 * GIB,
    trial_ends_on: '2026-12-31',
    ...overrides,
  });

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
    expect(line).not.toContain(FAKE_LIVE_KEY);
  }
  expect(globalFetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const loggedLines = () => logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));

describe('処理の一覧と既定の載せ方', () => {
  test('stripeEventHandlers は Checkout の完了とサブスクリプションの作成・更新・削除（Issue #1907）だけを持つ', () => {
    expect(Object.keys(stripeEventHandlers()).sort()).toEqual([
      'checkout.session.completed',
      'customer.subscription.created',
      'customer.subscription.deleted',
      'customer.subscription.updated',
    ]);
  });

  test('createApp は stripeHandlers を省くと、この処理を既定で webhook に載せる', async () => {
    const organization = await freshOrganization();
    const body = subscription('customer.subscription.created', {
      organizationId: organization.id,
      customer: newCustomerId(),
    });
    await sendOk(body, { app: createApp(implementedOperations) });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
  });
});

describe('完了条件: checkout.session.completed で顧客が結ばれる', () => {
  test('サブスクリプションのモードで、client_reference_id の組織に顧客とサブスクリプションの ID を結ぶ。契約はまだ書かない', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    const sub = newSubscriptionId();
    const body = checkoutCompleted({ organizationId: organization.id, customer, subscription: sub });
    await sendOk(body);
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: customer,
      stripe_subscription_id: sub,
    });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    // 契約の反映はサブスクリプションのイベントがする
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20, trial_ends_on: '2026-12-31' });
  });

  test('同じ顧客にもう結ばれている組織には、サブスクリプションの ID を記録する', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer);
    const sub = newSubscriptionId();
    await sendOk(checkoutCompleted({ organizationId: organization.id, customer, subscription: sub }));
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: customer,
      stripe_subscription_id: sub,
    });
  });

  test('サブスクリプションのモードでない、client_reference_id が UUID の形でない・無い、組織が無いときは何も結ばない（200）', async () => {
    const organization = await freshOrganization();
    const bodies = [
      checkoutCompleted({ organizationId: organization.id, customer: newCustomerId(), mode: 'payment' }),
      checkoutCompleted({ organizationId: organization.id, customer: newCustomerId(), mode: 'setup' }),
      checkoutCompleted({
        organizationId: 'org-not-a-uuid',
        customer: newCustomerId(),
        subscription: newSubscriptionId(),
      }),
      checkoutCompleted({ organizationId: undefined, customer: newCustomerId(), subscription: newSubscriptionId() }),
      checkoutCompleted({
        organizationId: organization.id.toUpperCase(),
        customer: newCustomerId(),
        subscription: newSubscriptionId(),
      }),
    ];
    for (const body of bodies) {
      await sendOk(body);
      expect(await eventRow(body.id as string)).toBeDefined();
    }
    expect(await customerRow(organization.id)).toBeUndefined();

    const missing = uuidv7();
    const body = checkoutCompleted({
      organizationId: missing,
      customer: newCustomerId(),
      subscription: newSubscriptionId(),
    });
    await sendOk(body);
    expect(await customerRow(missing)).toBeUndefined();
    expect(await eventRow(body.id as string)).toBeDefined();
  });

  test('顧客が別の組織に結ばれている、組織が別の顧客に結ばれているときは、どちらの行も変えず 200 で、ログは組織の ID と結果だけ', async () => {
    const owner = await freshOrganization();
    const taken = newCustomerId();
    await linkCustomer(owner.id, taken);
    const intruder = await freshOrganization();
    await sendOk(
      checkoutCompleted({ organizationId: intruder.id, customer: taken, subscription: newSubscriptionId() }),
    );
    expect(await customerRow(intruder.id)).toBeUndefined();
    expect(await customerRow(owner.id)).toMatchObject({ stripe_customer_id: taken, stripe_subscription_id: null });
    expect(loggedLines().some((line) => line.includes(intruder.id) && line.includes('customer_taken'))).toBe(true);

    const linked = await freshOrganization();
    const first = newCustomerId();
    await linkCustomer(linked.id, first);
    await sendOk(
      checkoutCompleted({ organizationId: linked.id, customer: newCustomerId(), subscription: newSubscriptionId() }),
    );
    expect(await customerRow(linked.id)).toMatchObject({ stripe_customer_id: first, stripe_subscription_id: null });
    expect(
      loggedLines().some((line) => line.includes(linked.id) && line.includes('organization_linked_elsewhere')),
    ).toBe(true);
  });

  test('顧客やサブスクリプションの ID の形が崩れていても、投げずに 200（再送しても直らない）', async () => {
    const organization = await freshOrganization();
    for (const values of [
      { customer: 'not-a-customer', subscription: newSubscriptionId() },
      { customer: null, subscription: newSubscriptionId() },
      { customer: { id: 'cus_FAKEobject' }, subscription: newSubscriptionId() },
    ]) {
      await sendOk(checkoutCompleted({ organizationId: organization.id, ...values }));
    }
    expect(await customerRow(organization.id)).toBeUndefined();
  });
});

describe('完了条件: サブスクリプションの作成・更新で、契約と上限がプランの値になる', () => {
  test('subscription.created（active）で、契約ができ、人数と添付ファイルの上限がチームの値になり、お試しが終わり、履歴が1行残る', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer, subscriptionOf(customer));
    const created = T - 30;
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, price: PRICES['team:monthly'] },
        { created },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({
      plan: 'team',
      billing_interval: 'monthly',
      extra_10gb_units: 0,
      extra_50gb_units: 0,
      custom_member_limit: null,
      custom_attachment_quota_bytes: null,
    });
    expect(await organizationRow(organization.id)).toMatchObject({ ...PLAN_LIMITS.team, trial_ends_on: null });
    expect(await customerRow(organization.id)).toMatchObject({ subscription_event_at: isoOf(created) });

    const logs = await organizationLogs(organization.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actor_user_id: null,
      operator: null,
      billing_account_id: null,
      entity_type: 'organization',
      entity_id: organization.id,
      action: 'update',
      workspace_id: null,
    });
    expect(JSON.parse(logs[0]!.changes_json)).toMatchObject({
      plan: [null, 'team'],
      billing_interval: [null, 'monthly'],
      member_limit: [20, PLAN_LIMITS.team.member_limit],
      attachment_quota_bytes: [40 * GIB, PLAN_LIMITS.team.attachment_quota_bytes],
      trial_ends_on: ['2026-12-31', null],
    });
  });

  test('subscription.updated で別のプランと周期に変わると、契約と上限が追い、組織の変更の履歴に「Stripe」の変更として出る', async () => {
    const organization = await freshOrganization({ ...PLAN_LIMITS.team, trial_ends_on: null });
    await insertContract(organization.id, { plan: 'team', billing_interval: 'monthly' });
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer, subscriptionOf(customer));
    await sendOk(
      subscription('customer.subscription.updated', {
        organizationId: organization.id,
        customer,
        price: PRICES['business:yearly'],
      }),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
    expect(await organizationRow(organization.id)).toMatchObject({ ...PLAN_LIMITS.business });

    const admin = await createPerson({ organization, admin: true });
    const history = await post(createApp(implementedOperations), organizationHistory, {
      slug: organization.slug,
      token: admin.token,
    });
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      entries: [
        {
          actor: { kind: 'stripe' },
          event: {
            kind: 'organization_plan_changed',
            from: { plan: 'team', billing_interval: 'monthly' },
            to: { plan: 'business', billing_interval: 'yearly' },
          },
        },
      ],
    });
  });

  test('4つの Price を逆に引いて、プランと周期を決める', async () => {
    for (const [key, price] of Object.entries(PRICES)) {
      const [plan, interval] = key.split(':') as ['team' | 'business', 'monthly' | 'yearly'];
      const organization = await freshOrganization();
      await sendOk(
        subscription('customer.subscription.created', {
          organizationId: organization.id,
          customer: newCustomerId(),
          price,
        }),
      );
      expect(await contractRow(organization.id), key).toMatchObject({ plan, billing_interval: interval });
      expect(await organizationRow(organization.id), key).toMatchObject({ ...PLAN_LIMITS[plan] });
    }
  });

  test('trialing も契約に反映する', async () => {
    const organization = await freshOrganization();
    await sendOk(
      subscription('customer.subscription.created', {
        organizationId: organization.id,
        customer: newCustomerId(),
        status: 'trialing',
      }),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });

  test('結ばれていない組織は、サブスクリプションのイベントで顧客を結んでから反映する', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(subscription('customer.subscription.created', { organizationId: organization.id, customer }));
    expect(await customerRow(organization.id)).toMatchObject({ stripe_customer_id: customer });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
  });

  test('今と同じ契約と上限なら、契約も履歴も増やさない（同じイベントの再送を含む）', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    const body = subscription('customer.subscription.created', { organizationId: organization.id, customer });
    await sendOk(body);
    await sendOk(body);
    await sendOk(
      subscription('customer.subscription.updated', { organizationId: organization.id, customer }, { created: T + 5 }),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await organizationLogs(organization.id)).toHaveLength(1);
  });

  test('追加容量の口数は残し、上限は口数を足した値になる', async () => {
    const organization = await freshOrganization({ ...PLAN_LIMITS.team, trial_ends_on: null });
    const db = commonDb(workerEnv);
    await db.batch([
      db.statement((q) =>
        q.insertInto('organization_contracts').values({
          organization_id: organization.id,
          plan: 'team',
          billing_interval: 'monthly',
          extra_10gb_units: 1,
          extra_50gb_units: 0,
          custom_member_limit: null,
          custom_attachment_quota_bytes: null,
          created_at: AT,
          updated_at: AT,
        }),
      ),
    ]);
    await sendOk(
      subscription('customer.subscription.updated', {
        organizationId: organization.id,
        customer: newCustomerId(),
        price: PRICES['business:monthly'],
      }),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', extra_10gb_units: 1 });
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: PLAN_LIMITS.business.member_limit,
      attachment_quota_bytes: PLAN_LIMITS.business.attachment_quota_bytes + 10 * GIB,
    });
  });
});

describe('完了条件: 順序が入れ替わっても、古いイベントで新しい契約を上書きしない', () => {
  test('新しい updated の後に届いた古い created は反映せず、履歴も増えない', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, price: PRICES['business:yearly'] },
        { created: T - 10 },
      ),
    );
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, price: PRICES['team:monthly'] },
        { created: T - 100 },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
    expect(await organizationRow(organization.id)).toMatchObject({ ...PLAN_LIMITS.business });
    expect(await customerRow(organization.id)).toMatchObject({ subscription_event_at: isoOf(T - 10) });
    expect(await organizationLogs(organization.id)).toHaveLength(1);
  });

  test('古い順に届けば、どれも反映する', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, price: PRICES['team:monthly'] },
        { created: T - 100 },
      ),
    );
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, price: PRICES['business:monthly'] },
        { created: T - 10 },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'monthly' });
    expect(await customerRow(organization.id)).toMatchObject({ subscription_event_at: isoOf(T - 10) });
    expect(await organizationLogs(organization.id)).toHaveLength(2);
  });

  test('反映した記録より古いイベントは、契約の行が無くても書かない（運用者が消した後などの、記録だけが残った状態）', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer);
    const db = commonDb(workerEnv);
    await db.batch([
      db.statement((q) =>
        q
          .updateTable('stripe_customers')
          .set({ subscription_event_at: isoOf(T) })
          .where('organization_id', '=', organization.id),
      ),
    ]);
    await sendOk(
      subscription('customer.subscription.updated', { organizationId: organization.id, customer }, { created: T - 1 }),
    );
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20 });
  });
});

describe('断る場合: 反映しないイベント（どれも 200 で記録される）', () => {
  test('status が active と trialing 以外なら、契約も上限も変えない', async () => {
    for (const status of ['incomplete', 'incomplete_expired', 'past_due', 'unpaid', 'canceled', 'paused']) {
      const organization = await freshOrganization();
      const body = subscription('customer.subscription.updated', {
        organizationId: organization.id,
        customer: newCustomerId(),
        status,
      });
      await sendOk(body);
      expect(await contractRow(organization.id), status).toBeUndefined();
      expect(await organizationRow(organization.id), status).toMatchObject({ member_limit: 20 });
      expect(await organizationLogs(organization.id), status).toHaveLength(0);
      expect(await eventRow(body.id as string), status).toMatchObject({ is_handled: 1 });
    }
  });

  test('Price を引けない（知らない ID、項目が無い、空、形が崩れている）なら何もしない', async () => {
    const itemsList = [
      { data: [{ price: { id: 'price_FAKEunknown' } }] },
      { data: [] },
      { data: [{ price: null }] },
      { data: [{ price: 'price_FAKEteamMonthly' }] },
      undefined,
      null,
    ];
    for (const items of itemsList) {
      const organization = await freshOrganization();
      const object: SubscriptionValues = { organizationId: organization.id, customer: newCustomerId() };
      const body = subscription('customer.subscription.created', object);
      (body.data as { object: Record<string, unknown> }).object.items = items;
      await sendOk(body);
      expect(await contractRow(organization.id), JSON.stringify(items)).toBeUndefined();
      expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20 });
    }
  });

  test('STRIPE_PRICES に無い Price（設定から外した Price）は何もしない', async () => {
    const organization = await freshOrganization();
    await sendOk(
      subscription('customer.subscription.created', {
        organizationId: organization.id,
        customer: newCustomerId(),
        price: PRICES['team:monthly'],
      }),
      { env: stripeEnv({ STRIPE_PRICES: JSON.stringify({ 'business:monthly': PRICES['business:monthly'] }) }) },
    );
    expect(await contractRow(organization.id)).toBeUndefined();
  });

  test('metadata.organization_id が無い、UUID の形でない、その組織が無いなら何もしない', async () => {
    for (const organizationId of [undefined, 'not-a-uuid', 42, uuidv7()]) {
      const customer = newCustomerId();
      const body = subscription('customer.subscription.created', { organizationId, customer });
      await sendOk(body);
      expect(await eventRow(body.id as string)).toBeDefined();
      const db = commonDb(workerEnv);
      const linked = await db.first(
        db.statement((q) =>
          q.selectFrom('stripe_customers').select('organization_id').where('stripe_customer_id', '=', customer),
        ),
      );
      expect(linked, String(organizationId)).toBeUndefined();
    }
  });

  test('組織に結ばれた顧客と customer が違えば、何もしない', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer);
    await sendOk(
      subscription('customer.subscription.created', {
        organizationId: organization.id,
        customer: newCustomerId(),
      }),
    );
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: customer,
      subscription_event_at: null,
    });
  });

  test('customer が別の組織に結ばれていれば、metadata の組織にもその組織にも書かない', async () => {
    const owner = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(owner.id, customer);
    const other = await freshOrganization();
    await sendOk(subscription('customer.subscription.created', { organizationId: other.id, customer }));
    expect(await contractRow(other.id)).toBeUndefined();
    expect(await customerRow(other.id)).toBeUndefined();
    expect(await contractRow(owner.id)).toBeUndefined();
    expect(await organizationRow(owner.id)).toMatchObject({ member_limit: 20 });
  });

  test('停止中の組織には書かず（投げずに 200）、保留にする。再開した後に同じイベントを再送すると反映する', async () => {
    const organization = await freshOrganization({ suspended_at: AT });
    const body = subscription('customer.subscription.created', {
      organizationId: organization.id,
      customer: newCustomerId(),
    });
    await sendOk(body);
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 20, suspended_at: AT });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });

    const db = commonDb(workerEnv);
    await db.batch([
      db.statement((q) => q.updateTable('organizations').set({ suspended_at: null }).where('id', '=', organization.id)),
    ]);
    await sendOk(body);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
  });

  test('完了条件: 個別の契約（custom）の組織には書かない', async () => {
    const organization = await freshOrganization({ member_limit: 80, trial_ends_on: null });
    await insertContract(organization.id, { plan: 'custom', billing_interval: 'yearly' });
    await sendOk(
      subscription('customer.subscription.updated', {
        organizationId: organization.id,
        customer: newCustomerId(),
        price: PRICES['business:monthly'],
      }),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'custom', billing_interval: 'yearly' });
    expect(await organizationRow(organization.id)).toMatchObject({ member_limit: 80 });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
  });

  test('自分用の組織には書かない', async () => {
    const owner = await createPerson();
    const organization = await createPersonalOrganizationRow(owner.accountId);
    const before = await organizationRow(organization.id);
    await sendOk(
      subscription('customer.subscription.created', {
        organizationId: organization.id,
        customer: newCustomerId(),
      }),
    );
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await organizationRow(organization.id)).toMatchObject({
      member_limit: before!.member_limit,
      attachment_quota_bytes: before!.attachment_quota_bytes,
    });
  });

  test('data.object が無い、オブジェクトでないイベントも、投げずに 200', async () => {
    for (const type of [
      'checkout.session.completed',
      'customer.subscription.created',
      'customer.subscription.updated',
    ]) {
      for (const object of [null, 'text', 42, []]) {
        const body = { ...event(type, {}), data: { object } };
        const res = await send(body);
        expect(res.status, `${type} ${JSON.stringify(object)}`).toBe(200);
      }
    }
  });
});

describe('livemode とキーの種類の突き合わせ', () => {
  test('テストモードのキー（sk_test_）では、livemode が true のイベントを処理しない', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(
      checkoutCompleted(
        { organizationId: organization.id, customer, subscription: newSubscriptionId() },
        { livemode: true },
      ),
    );
    expect(await customerRow(organization.id)).toBeUndefined();
    await sendOk(
      subscription('customer.subscription.created', { organizationId: organization.id, customer }, { livemode: true }),
    );
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await customerRow(organization.id)).toBeUndefined();
  });

  test('ライブモードのキー（sk_live_）では、livemode が true のイベントだけを処理する', async () => {
    const live = stripeEnv({ STRIPE_SECRET_KEY: FAKE_LIVE_KEY });
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(
      subscription('customer.subscription.created', { organizationId: organization.id, customer }, { livemode: false }),
      { env: live },
    );
    expect(await contractRow(organization.id)).toBeUndefined();
    const missing = { ...subscription('customer.subscription.created', { organizationId: organization.id, customer }) };
    delete missing.livemode;
    delete ((missing.data as { object: Record<string, unknown> }).object as { livemode?: boolean }).livemode;
    await sendOk(missing, { env: live });
    expect(await contractRow(organization.id)).toBeUndefined();

    await sendOk(
      subscription('customer.subscription.created', { organizationId: organization.id, customer }, { livemode: true }),
      { env: live },
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
  });
});

describe('組織の分離', () => {
  test('ある組織のイベントは、ほかの組織の契約、上限、顧客、履歴に触れない', async () => {
    const target = await freshOrganization();
    const bystander = await freshOrganization({ ...PLAN_LIMITS.team, trial_ends_on: '2026-12-20' });
    await insertContract(bystander.id, { plan: 'team', billing_interval: 'monthly' });
    const bystanderCustomer = newCustomerId();
    await linkCustomer(bystander.id, bystanderCustomer, subscriptionOf(bystanderCustomer));
    const bystanderBefore = {
      contract: await contractRow(bystander.id),
      organization: await organizationRow(bystander.id),
      customer: await customerRow(bystander.id),
    };

    const customer = newCustomerId();
    await sendOk(checkoutCompleted({ organizationId: target.id, customer, subscription: subscriptionOf(customer) }));
    await sendOk(
      subscription('customer.subscription.updated', {
        organizationId: target.id,
        customer,
        price: PRICES['business:yearly'],
      }),
    );
    expect(await contractRow(target.id)).toMatchObject({ plan: 'business' });

    expect(await contractRow(bystander.id)).toEqual(bystanderBefore.contract);
    expect(await organizationRow(bystander.id)).toEqual(bystanderBefore.organization);
    expect(await customerRow(bystander.id)).toEqual(bystanderBefore.customer);
    expect(await organizationLogs(bystander.id)).toHaveLength(0);
  });
});

describe('ランタイム: 失敗と再送', () => {
  test('契約を書く batch が D1 の一時的な失敗で落ちたら 500 で記録せず、再送で反映する', async () => {
    const organization = await freshOrganization();
    const body = subscription('customer.subscription.created', {
      organizationId: organization.id,
      customer: newCustomerId(),
    });
    let failed = false;
    const failing = envWithD1Hooks(stripeEnv(), {
      beforeBatch: (sqls) => {
        if (!failed && sqls.some((sql) => sql.includes('"organization_contracts"'))) {
          failed = true;
          throw new Error('D1_ERROR: transient FAKE');
        }
      },
    });
    const res = await send(body, { env: failing });
    expect(failed).toBe(true);
    expect(res.status).toBe(500);
    expect(await eventRow(body.id as string)).toBeUndefined();
    expect(await contractRow(organization.id)).toBeUndefined();

    await sendOk(body);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    expect(await organizationLogs(organization.id)).toHaveLength(1);
  });

  test('履歴を書けなくても 200 で契約は反映し、ログに組織の ID を残し、例外の文言は出さない', async () => {
    const organization = await freshOrganization();
    const failing = envWithD1Hooks(stripeEnv(), {
      beforeBatch: (sqls) => {
        if (sqls.some((sql) => sql.startsWith('insert into "change_logs"'))) throw new Error('secret SQL detail');
      },
    });
    const body = subscription('customer.subscription.created', {
      organizationId: organization.id,
      customer: newCustomerId(),
    });
    await sendOk(body, { env: failing });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
    expect(await organizationLogs(organization.id)).toHaveLength(0);
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
    // Workers の実行環境では、テストから読んだ console.error がスパイそのものにならないので、beforeEach のスパイを読む
    const errors = logSpies[3]!.mock.calls.map((call) => call.map(String).join(' '));
    expect(errors.some((line) => line.includes(organization.id))).toBe(true);
    for (const line of loggedLines()) expect(line).not.toContain('secret SQL detail');
  });
});

describe('subscription_event_at の列（migrations/0060）', () => {
  test('空と ISO の日時を受け、形の違う値は断る', async () => {
    const db = commonDb(workerEnv);
    const write = async (value: string | null) => {
      const organization = await freshOrganization();
      await db.batch([
        db.statement((q) =>
          q.insertInto('stripe_customers').values({
            organization_id: organization.id,
            stripe_customer_id: newCustomerId(),
            stripe_subscription_id: null,
            created_at: AT,
            updated_at: AT,
            subscription_event_at: value,
          }),
        ),
      ]);
    };
    await expect(write(null)).resolves.toBeUndefined();
    await expect(write(isoOf(T))).resolves.toBeUndefined();
    for (const bad of ['2026-12-04', '2026-12-04T09:00:00Z', String(T), '']) {
      await expect(write(bad), bad).rejects.toThrow();
    }
  });
});

describe('レビューの指摘（Issue #1902）: サブスクリプションの ID の照合', () => {
  test('subscription.created が Checkout の完了より先に届いても、サブスクリプションの ID を記録する', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(subscription('customer.subscription.created', { organizationId: organization.id, customer }));
    expect(await customerRow(organization.id)).toMatchObject({
      stripe_customer_id: customer,
      stripe_subscription_id: subscriptionOf(customer),
    });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });

  test('記録したものと別のサブスクリプションのイベントは、契約も記録も変えず、保留にする', async () => {
    const organization = await freshOrganization({ ...PLAN_LIMITS.business, trial_ends_on: null });
    await insertContract(organization.id, { plan: 'business', billing_interval: 'yearly' });
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer, subscriptionOf(customer));
    const other = newSubscriptionId();
    const body = subscription('customer.subscription.updated', {
      organizationId: organization.id,
      customer,
      subscription: other,
      price: PRICES['team:monthly'],
    });
    await sendOk(body);
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: subscriptionOf(customer) });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });
    expect(loggedLines().some((line) => line.includes('other_subscription'))).toBe(true);
  });

  test('Checkout の完了で別のサブスクリプションが届いても、記録した ID を上書きせず保留にする', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer, subscriptionOf(customer));
    const body = checkoutCompleted({ organizationId: organization.id, customer, subscription: newSubscriptionId() });
    await sendOk(body);
    expect(await customerRow(organization.id)).toMatchObject({ stripe_subscription_id: subscriptionOf(customer) });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });
  });

  test('Checkout の完了の metadata が別の組織を指すなら、どちらの組織にも結ばない', async () => {
    const organization = await freshOrganization();
    const other = await freshOrganization();
    const body = checkoutCompleted({
      organizationId: organization.id,
      customer: newCustomerId(),
      subscription: newSubscriptionId(),
    });
    (body.data as { object: { metadata: Record<string, string> } }).object.metadata = { organization_id: other.id };
    await sendOk(body);
    expect(await customerRow(organization.id)).toBeUndefined();
    expect(await customerRow(other.id)).toBeUndefined();
  });

  test('顧客が別の組織に結ばれているイベントは保留にする（運用者が is_handled = 0 の行で見つける）', async () => {
    const owner = await freshOrganization();
    const customer = newCustomerId();
    await linkCustomer(owner.id, customer);
    const other = await freshOrganization();
    const body = subscription('customer.subscription.created', { organizationId: other.id, customer });
    await sendOk(body);
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });
  });
});

describe('レビューの指摘（Issue #1902）: 順序の印', () => {
  test('同じ created の2つのイベントは、後から届いた方を反映する（以下で比べる）', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, price: PRICES['team:monthly'] },
        { created: T },
      ),
    );
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, price: PRICES['business:yearly'] },
        { created: T },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'business', billing_interval: 'yearly' });
  });

  test('契約が同じイベントでも印を進め、その後に届いた古いイベントで契約を戻さない', async () => {
    const organization = await freshOrganization({ ...PLAN_LIMITS.team, trial_ends_on: null });
    await insertContract(organization.id, { plan: 'team', billing_interval: 'monthly' });
    const customer = newCustomerId();
    await linkCustomer(organization.id, customer, subscriptionOf(customer));
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, price: PRICES['team:monthly'] },
        { created: T },
      ),
    );
    expect(await customerRow(organization.id)).toMatchObject({ subscription_event_at: isoOf(T) });
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, price: PRICES['business:yearly'] },
        { created: T - 50 },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await customerRow(organization.id)).toMatchObject({ subscription_event_at: isoOf(T) });
  });

  test('反映しない status のイベントも印を進め、後から届く古い active で契約を戻さない', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(
      subscription(
        'customer.subscription.created',
        { organizationId: organization.id, customer, price: PRICES['team:monthly'] },
        { created: T - 100 },
      ),
    );
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, status: 'past_due', price: PRICES['team:monthly'] },
        { created: T },
      ),
    );
    expect(await customerRow(organization.id)).toMatchObject({ subscription_event_at: isoOf(T) });
    await sendOk(
      subscription(
        'customer.subscription.updated',
        { organizationId: organization.id, customer, price: PRICES['business:yearly'] },
        { created: T - 50 },
      ),
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
  });

  test('created が年 9999 を超える値なら、反映せずに処理を終える（500 で再送を繰り返さない）', async () => {
    const organization = await freshOrganization();
    const body = subscription(
      'customer.subscription.created',
      { organizationId: organization.id, customer: newCustomerId() },
      { created: 253402300800 },
    );
    await sendOk(body);
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
  });
});

describe('レビューの指摘（Issue #1902）: 直せば反映できるイベントの保留', () => {
  test('Price を引けないイベントは保留にし、STRIPE_PRICES を直してから再送すると反映する', async () => {
    const organization = await freshOrganization();
    const body = subscription('customer.subscription.created', {
      organizationId: organization.id,
      customer: newCustomerId(),
      price: 'price_FAKEteamMonthlyOld',
    });
    await sendOk(body);
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 0 });

    const fixed = stripeEnv({
      STRIPE_PRICES: JSON.stringify({ ...JSON.parse(FAKE_STRIPE_PRICES), 'team:monthly': 'price_FAKEteamMonthlyOld' }),
    });
    await sendOk(body, { env: fixed });
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team', billing_interval: 'monthly' });
    expect(await eventRow(body.id as string)).toMatchObject({ is_handled: 1 });
  });

  test('STRIPE_SECRET_KEY が無いと livemode を決められないので、何もせず保留にする', async () => {
    const organization = await freshOrganization();
    const customer = newCustomerId();
    const env = stripeEnv({ STRIPE_SECRET_KEY: undefined });
    const completed = checkoutCompleted({
      organizationId: organization.id,
      customer,
      subscription: subscriptionOf(customer),
    });
    const created = subscription('customer.subscription.created', { organizationId: organization.id, customer });
    await sendOk(completed, { env });
    await sendOk(created, { env });
    expect(await customerRow(organization.id)).toBeUndefined();
    expect(await contractRow(organization.id)).toBeUndefined();
    expect(await eventRow(completed.id as string)).toMatchObject({ is_handled: 0 });
    expect(await eventRow(created.id as string)).toMatchObject({ is_handled: 0 });
  });

  test('制限つきのライブのキー（rk_live_）でも、livemode が true のイベントだけを処理する', async () => {
    const live = stripeEnv({ STRIPE_SECRET_KEY: ['rk', 'live', 'FAKE0000000000000000000000000000unit'].join('_') });
    const organization = await freshOrganization();
    const customer = newCustomerId();
    await sendOk(subscription('customer.subscription.created', { organizationId: organization.id, customer }), {
      env: live,
    });
    expect(await contractRow(organization.id)).toBeUndefined();
    await sendOk(
      subscription('customer.subscription.created', { organizationId: organization.id, customer }, { livemode: true }),
      { env: live },
    );
    expect(await contractRow(organization.id)).toMatchObject({ plan: 'team' });
  });
});
