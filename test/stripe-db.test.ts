// Stripe の共通の表の読み書き（src/server/db/stripe.ts、Issue #1901）。
// stripe_events は処理を終えたイベントの ID を1回だけ残し、stripe_customers は組織と Stripe の顧客を1対1で結ぶ
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import {
  commonDb,
  hasStripeEvent,
  linkStripeCustomer,
  organizationIdOfStripeCustomer,
  recordStripeEvent,
  stripeCustomerOf,
} from '../src/server/db/index.ts';
import { createOrganization } from './factories.ts';

const AT = new Date('2026-12-03T01:02:03.456Z');
const LATER = new Date('2026-12-04T01:02:03.456Z');

const eventId = () => `evt_FAKE${crypto.randomUUID().replaceAll('-', '')}`;
const customerId = () => `cus_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;

const eventRow = (id: string) => {
  const db = commonDb(env);
  return db.rows(
    db.statement((q) => q.selectFrom('stripe_events').select(['id', 'type', 'received_at']).where('id', '=', id)),
  );
};

const customerRows = (organizationId: string) => {
  const db = commonDb(env);
  return db.rows(
    db.statement((q) => q.selectFrom('stripe_customers').selectAll().where('organization_id', '=', organizationId)),
  );
};

describe('イベントの記録', () => {
  test('完了条件: 初めての ID は記録し、種類と受けた日時を残す', async () => {
    const id = eventId();
    await expect(hasStripeEvent(env, id)).resolves.toBe(false);
    await expect(recordStripeEvent(env, { id, type: 'invoice.paid', at: AT })).resolves.toBe('recorded');
    await expect(hasStripeEvent(env, id)).resolves.toBe(true);
    expect(await eventRow(id)).toEqual([{ id, type: 'invoice.paid', received_at: AT.toISOString() }]);
  });

  test('断る場合: 同じ ID の2回目は duplicate で、最初の行を変えない', async () => {
    const id = eventId();
    await recordStripeEvent(env, { id, type: 'invoice.paid', at: AT });
    await expect(recordStripeEvent(env, { id, type: 'customer.updated', at: LATER })).resolves.toBe('duplicate');
    expect(await eventRow(id)).toEqual([{ id, type: 'invoice.paid', received_at: AT.toISOString() }]);
  });

  test('別の ID は別に記録する', async () => {
    const first = eventId();
    const second = eventId();
    await recordStripeEvent(env, { id: first, type: 'invoice.paid', at: AT });
    await expect(hasStripeEvent(env, second)).resolves.toBe(false);
    await expect(recordStripeEvent(env, { id: second, type: 'invoice.paid', at: AT })).resolves.toBe('recorded');
  });

  test('すり抜け: ID はそのままの値で比べる（大文字小文字やワイルドカードで当てない）', async () => {
    const id = eventId();
    await recordStripeEvent(env, { id, type: 'invoice.paid', at: AT });
    await expect(hasStripeEvent(env, id.toUpperCase())).resolves.toBe(false);
    await expect(hasStripeEvent(env, 'evt_FAKE%')).resolves.toBe(false);
    await expect(hasStripeEvent(env, `${id.slice(0, -1)}_`)).resolves.toBe(false);
  });
});

describe('組織と顧客を結ぶ', () => {
  test('完了条件: 初めて結ぶと linked。顧客から組織を、組織から顧客を引ける', async () => {
    const org = await createOrganization();
    const cus = customerId();
    await expect(stripeCustomerOf(env, org.id)).resolves.toBeNull();
    await expect(organizationIdOfStripeCustomer(env, cus)).resolves.toBeNull();
    await expect(linkStripeCustomer(env, { organizationId: org.id, customerId: cus, at: AT })).resolves.toBe('linked');
    await expect(stripeCustomerOf(env, org.id)).resolves.toEqual({ customerId: cus, subscriptionId: null });
    await expect(organizationIdOfStripeCustomer(env, cus)).resolves.toBe(org.id);
    expect(await customerRows(org.id)).toEqual([
      {
        organization_id: org.id,
        stripe_customer_id: cus,
        stripe_subscription_id: null,
        // migrations/0060 で足した列。反映する前は空（Issue #1902）
        subscription_event_at: null,
        created_at: AT.toISOString(),
        updated_at: AT.toISOString(),
      },
    ]);
  });

  test('同じ組と顧客の2回目は already_linked で、行を増やさない', async () => {
    const org = await createOrganization();
    const cus = customerId();
    await linkStripeCustomer(env, { organizationId: org.id, customerId: cus, at: AT });
    await expect(linkStripeCustomer(env, { organizationId: org.id, customerId: cus, at: LATER })).resolves.toBe(
      'already_linked',
    );
    const rows = await customerRows(org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.created_at).toBe(AT.toISOString());
  });

  test('断る場合: 顧客が別の組織に結ばれていれば customer_taken で、どちらの組織も変えない', async () => {
    const owner = await createOrganization();
    const other = await createOrganization();
    const cus = customerId();
    await linkStripeCustomer(env, { organizationId: owner.id, customerId: cus, at: AT });
    await expect(linkStripeCustomer(env, { organizationId: other.id, customerId: cus, at: LATER })).resolves.toBe(
      'customer_taken',
    );
    await expect(organizationIdOfStripeCustomer(env, cus)).resolves.toBe(owner.id);
    await expect(stripeCustomerOf(env, other.id)).resolves.toBeNull();
  });

  test('断る場合: 組織が別の顧客に結ばれていれば organization_linked_elsewhere で、元の顧客を保つ', async () => {
    const org = await createOrganization();
    const first = customerId();
    const second = customerId();
    await linkStripeCustomer(env, { organizationId: org.id, customerId: first, at: AT });
    await expect(linkStripeCustomer(env, { organizationId: org.id, customerId: second, at: LATER })).resolves.toBe(
      'organization_linked_elsewhere',
    );
    await expect(stripeCustomerOf(env, org.id)).resolves.toEqual({ customerId: first, subscriptionId: null });
    await expect(organizationIdOfStripeCustomer(env, second)).resolves.toBeNull();
  });

  test('組織も顧客もほかに結ばれていれば、customer_taken か organization_linked_elsewhere のどちらかで、何も変えない', async () => {
    const a = await createOrganization();
    const b = await createOrganization();
    const cusA = customerId();
    const cusB = customerId();
    await linkStripeCustomer(env, { organizationId: a.id, customerId: cusA, at: AT });
    await linkStripeCustomer(env, { organizationId: b.id, customerId: cusB, at: AT });
    const result = await linkStripeCustomer(env, { organizationId: a.id, customerId: cusB, at: LATER });
    expect(['customer_taken', 'organization_linked_elsewhere']).toContain(result);
    await expect(stripeCustomerOf(env, a.id)).resolves.toEqual({ customerId: cusA, subscriptionId: null });
    await expect(stripeCustomerOf(env, b.id)).resolves.toEqual({ customerId: cusB, subscriptionId: null });
  });

  test('契約の ID があれば stripeCustomerOf が返す', async () => {
    const org = await createOrganization();
    const cus = customerId();
    await linkStripeCustomer(env, { organizationId: org.id, customerId: cus, at: AT });
    const sub = `sub_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const db = commonDb(env);
    await db.batch([
      db.statement((q) =>
        q.updateTable('stripe_customers').set({ stripe_subscription_id: sub }).where('organization_id', '=', org.id),
      ),
    ]);
    await expect(stripeCustomerOf(env, org.id)).resolves.toEqual({ customerId: cus, subscriptionId: sub });
  });

  test('2つの組織を結んでも、それぞれの顧客を取り違えない', async () => {
    const a = await createOrganization();
    const b = await createOrganization();
    const cusA = customerId();
    const cusB = customerId();
    await linkStripeCustomer(env, { organizationId: a.id, customerId: cusA, at: AT });
    await linkStripeCustomer(env, { organizationId: b.id, customerId: cusB, at: AT });
    await expect(organizationIdOfStripeCustomer(env, cusA)).resolves.toBe(a.id);
    await expect(organizationIdOfStripeCustomer(env, cusB)).resolves.toBe(b.id);
    await expect(stripeCustomerOf(env, a.id)).resolves.toEqual({ customerId: cusA, subscriptionId: null });
    await expect(stripeCustomerOf(env, b.id)).resolves.toEqual({ customerId: cusB, subscriptionId: null });
  });

  test('すり抜け: 顧客の ID はそのままの値で比べる（大文字小文字やワイルドカードで当てない）', async () => {
    const org = await createOrganization();
    const cus = customerId();
    await linkStripeCustomer(env, { organizationId: org.id, customerId: cus, at: AT });
    await expect(organizationIdOfStripeCustomer(env, cus.toUpperCase())).resolves.toBeNull();
    await expect(organizationIdOfStripeCustomer(env, 'cus_FAKE%')).resolves.toBeNull();
    await expect(organizationIdOfStripeCustomer(env, `${cus.slice(0, -1)}_`)).resolves.toBeNull();
  });
});
