// Stripe の土台（Issue #1901）の自己点検で直した点のテスト。v1 の候補の上限、Stripe の呼び出しの時間切れと path の検査、
// 処理を持たない type で記録だけしたイベントを後から足した処理で拾うこと、イベントの ID と type の長さの上限
import { env as workerEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { StripeApiError, stripeClient } from '../src/server/billing/stripe-client.ts';
import { verifyStripeSignature } from '../src/server/billing/stripe-signature.ts';
import type { StripeEventHandler } from '../src/server/billing/stripe-webhook.ts';
import { commonDb, linkStripeCustomer, recordStripeEvent, stripeEventState } from '../src/server/db/index.ts';
import { createOrganization } from './factories.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  FAKE_STRIPE_WEBHOOK_SECRET,
  hmacSha256Hex,
  stripeEnv,
  stripeSignature,
  unixSeconds,
} from './stripe-helpers.ts';

const NOW = new Date('2026-12-03T00:00:00.000Z');
const T = unixSeconds(NOW);
const PATH = '/api/billing/stripe/webhook';
const newEventId = () => `evt_FAKE${crypto.randomUUID().replaceAll('-', '')}`;

let infoSpy: MockInstance<typeof console.info>;
let errorSpy: MockInstance<typeof console.error>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v1 の候補の上限', () => {
  const payload = '{"id":"evt_FAKE"}';
  const junk = (n: number) => Array.from({ length: n }, (_, i) => `v1=${i.toString(16).padStart(64, '0')}`);

  test('正しい署名を含む8個までは通す', async () => {
    const valid = await hmacSha256Hex(FAKE_STRIPE_WEBHOOK_SECRET, `${T}.${payload}`);
    const header = [`t=${T}`, ...junk(7), `v1=${valid}`].join(',');
    await expect(verifyStripeSignature(payload, header, FAKE_STRIPE_WEBHOOK_SECRET, NOW)).resolves.toBe(true);
  });

  test('9個並べたら、正しい署名を含んでいても通さない', async () => {
    const valid = await hmacSha256Hex(FAKE_STRIPE_WEBHOOK_SECRET, `${T}.${payload}`);
    const header = [`t=${T}`, ...junk(8), `v1=${valid}`].join(',');
    await expect(verifyStripeSignature(payload, header, FAKE_STRIPE_WEBHOOK_SECRET, NOW)).resolves.toBe(false);
  });
});

describe('Stripe の client', () => {
  const okFetcher = () =>
    vi.fn<typeof fetch>(
      async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

  test('時間切れの signal を渡す', async () => {
    const fetcher = okFetcher();
    await stripeClient(stripeEnv(), fetcher)!.request('GET', '/customers');
    const init = fetcher.mock.calls[0]![1]!;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal!.aborted).toBe(false);
  });

  test('時間切れで中断されたら status 0 の StripeApiError', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    const error = await stripeClient(stripeEnv(), fetcher)!
      .request('GET', '/customers')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StripeApiError);
    expect((error as StripeApiError).status).toBe(0);
  });

  test.each([
    '/customers?expand[]=x',
    '/customers#x',
    '/customers/cus_%41',
    '/customers/x/../../v1/refunds',
    '/customers/x/.\t./.\n./v1/refunds',
    '/customers/x/.\r./v1/refunds',
    '/customers/x y',
  ])('path に %s を含むと送らない', async (path) => {
    const fetcher = okFetcher();
    const error = await stripeClient(stripeEnv(), fetcher)!
      .request('GET', path)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StripeApiError);
    expect((error as StripeApiError).status).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  test('Idempotency-Key に改行があると、送らずに status 0 の StripeApiError', async () => {
    const fetcher = okFetcher();
    const error = await stripeClient(stripeEnv(), fetcher)!
      .request('POST', '/customers', {}, { idempotencyKey: 'a\nb' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StripeApiError);
    expect((error as StripeApiError).status).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('処理を持たない type で記録だけしたイベント', () => {
  async function send(handlers: Partial<Record<string, StripeEventHandler>>, body: Record<string, unknown>) {
    const app = createApp(implementedOperations, { fetcher: vi.fn<typeof fetch>(), stripeHandlers: handlers });
    const raw = JSON.stringify(body);
    return app.request(
      PATH,
      { method: 'POST', body: raw, headers: { 'Stripe-Signature': await stripeSignature(raw, T) } },
      stripeEnv(),
    );
  }

  test('後から処理を足したら、同じ ID の再送で処理し、その後は飛ばす', async () => {
    const body = { id: newEventId(), type: 'invoice.paid', data: { object: {} } };
    expect((await send({}, body)).status).toBe(200);
    await expect(stripeEventState(workerEnv, body.id)).resolves.toBe('ignored');

    // 処理が無いままの再送は飛ばす
    expect((await send({}, body)).status).toBe(200);
    await expect(stripeEventState(workerEnv, body.id)).resolves.toBe('ignored');

    const handler = vi.fn<StripeEventHandler>(async () => {});
    expect((await send({ 'invoice.paid': handler }, body)).status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(stripeEventState(workerEnv, body.id)).resolves.toBe('handled');

    expect((await send({ 'invoice.paid': handler }, body)).status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('後から足した処理が投げたら 500 で、記録だけの状態のまま（次の再送で処理し直す）', async () => {
    const body = { id: newEventId(), type: 'invoice.paid', data: { object: {} } };
    expect((await send({}, body)).status).toBe(200);
    const failing = vi.fn<StripeEventHandler>(async () => {
      throw new Error('一時的な失敗');
    });
    expect((await send({ 'invoice.paid': failing }, body)).status).toBe(500);
    await expect(stripeEventState(workerEnv, body.id)).resolves.toBe('ignored');
  });

  test('処理を持つ type は、初めから処理済みとして記録する', async () => {
    const body = { id: newEventId(), type: 'invoice.paid', data: { object: {} } };
    expect((await send({ 'invoice.paid': async () => {} }, body)).status).toBe(200);
    await expect(stripeEventState(workerEnv, body.id)).resolves.toBe('handled');
  });

  test('長すぎる ID と type は 400 で、記録しない', async () => {
    const longId = `evt_${'a'.repeat(252)}`;
    expect((await send({}, { id: longId, type: 'invoice.paid', data: { object: {} } })).status).toBe(400);
    await expect(stripeEventState(workerEnv, longId)).resolves.toBe('none');
    const id = newEventId();
    expect((await send({}, { id, type: 'x'.repeat(256), data: { object: {} } })).status).toBe(400);
    await expect(stripeEventState(workerEnv, id)).resolves.toBe('none');
  });

  test('255 字ちょうどの ID と type は受ける', async () => {
    const id = `evt_${'b'.repeat(251)}`;
    expect((await send({}, { id, type: 'y'.repeat(255), data: { object: {} } })).status).toBe(200);
    await expect(stripeEventState(workerEnv, id)).resolves.toBe('ignored');
  });
});

describe('stripe_events と stripe_customers の CHECK', () => {
  const common = () => commonDb(workerEnv);
  const insertEvent = (values: { id: string; type?: string; is_handled?: number }) => {
    const db = common();
    return db.batch([
      db.statement((q) =>
        q.insertInto('stripe_events').values({ type: 'invoice.paid', received_at: NOW.toISOString(), ...values }),
      ),
    ]);
  };
  const insertCustomer = async (customer: string, subscription: string | null) => {
    const organization = await createOrganization();
    const db = common();
    return db.batch([
      db.statement((q) =>
        q.insertInto('stripe_customers').values({
          organization_id: organization.id,
          stripe_customer_id: customer,
          stripe_subscription_id: subscription,
          created_at: NOW.toISOString(),
          updated_at: NOW.toISOString(),
        }),
      ),
    ]);
  };

  test('接頭辞だけの ID は書けない', async () => {
    await expect(insertEvent({ id: 'evt_' })).rejects.toThrow();
    await expect(insertCustomer('cus_', null)).rejects.toThrow();
    await expect(insertCustomer(`cus_FAKE${crypto.randomUUID().replaceAll('-', '')}`, 'sub_')).rejects.toThrow();
  });

  test('イベントの ID は 255 字まで', async () => {
    await expect(insertEvent({ id: `evt_${'c'.repeat(251)}` })).resolves.toBeDefined();
    await expect(insertEvent({ id: `evt_${'d'.repeat(252)}` })).rejects.toThrow();
  });

  test('is_handled は 0 か 1', async () => {
    await expect(insertEvent({ id: newEventId(), is_handled: 2 })).rejects.toThrow();
    await expect(insertEvent({ id: newEventId(), is_handled: 0 })).resolves.toBeDefined();
  });

  test('空の type と 256 字の type は書けない', async () => {
    await expect(recordStripeEvent(workerEnv, { id: newEventId(), type: '', at: NOW })).rejects.toThrow();
    await expect(recordStripeEvent(workerEnv, { id: newEventId(), type: 'z'.repeat(256), at: NOW })).rejects.toThrow();
  });
});

describe('linkStripeCustomer の結果', () => {
  const newCustomer = () => `cus_FAKE${crypto.randomUUID().replaceAll('-', '')}`;

  test('無い組織は organization_not_found で、例外にしない', async () => {
    await expect(
      linkStripeCustomer(workerEnv, { organizationId: crypto.randomUUID(), customerId: newCustomer(), at: NOW }),
    ).resolves.toBe('organization_not_found');
  });

  test.each(['bad1', 'cus_', 'CUS_x', 'cus_a-b'])('顧客の ID が %s なら RangeError', async (customerId) => {
    const organization = await createOrganization();
    await expect(
      linkStripeCustomer(workerEnv, { organizationId: organization.id, customerId, at: NOW }),
    ).rejects.toThrow(RangeError);
  });

  test('組織も顧客も別に結ばれているときは organization_linked_elsewhere', async () => {
    const a = await createOrganization();
    const b = await createOrganization();
    const cusA = newCustomer();
    const cusB = newCustomer();
    await linkStripeCustomer(workerEnv, { organizationId: a.id, customerId: cusA, at: NOW });
    await linkStripeCustomer(workerEnv, { organizationId: b.id, customerId: cusB, at: NOW });
    await expect(linkStripeCustomer(workerEnv, { organizationId: a.id, customerId: cusB, at: NOW })).resolves.toBe(
      'organization_linked_elsewhere',
    );
  });
});

describe('署名の時刻と、シークレットの前後の空白', () => {
  test('now が Invalid Date なら通さない', async () => {
    const payload = '{}';
    const header = `t=1,v1=${await hmacSha256Hex(FAKE_STRIPE_WEBHOOK_SECRET, `1.${payload}`)}`;
    await expect(
      verifyStripeSignature(payload, header, FAKE_STRIPE_WEBHOOK_SECRET, new Date(Number.NaN)),
    ).resolves.toBe(false);
  });

  async function post(env: Env, signature: string, raw: string) {
    const app = createApp(implementedOperations, { fetcher: vi.fn<typeof fetch>() });
    return app.request(PATH, { method: 'POST', body: raw, headers: { 'Stripe-Signature': signature } }, env);
  }

  test('末尾に改行の付いたシークレットでも、正しく署名したイベントを受ける', async () => {
    const raw = JSON.stringify({ id: newEventId(), type: 'invoice.paid', data: { object: {} } });
    const res = await post(
      stripeEnv({ STRIPE_WEBHOOK_SECRET: `${FAKE_STRIPE_WEBHOOK_SECRET}\n` }),
      await stripeSignature(raw, T),
      raw,
    );
    expect(res.status).toBe(200);
  });

  test('空白だけのシークレットは未設定と同じ 503', async () => {
    const raw = JSON.stringify({ id: newEventId(), type: 'invoice.paid', data: { object: {} } });
    const res = await post(stripeEnv({ STRIPE_WEBHOOK_SECRET: '   ' }), await stripeSignature(raw, T), raw);
    expect(res.status).toBe(503);
  });
});

describe('webhook のログの中身', () => {
  const EMAIL = 'kaede-billing@example.test';
  async function send(handlers: Partial<Record<string, StripeEventHandler>>, body: Record<string, unknown>) {
    const app = createApp(implementedOperations, { fetcher: vi.fn<typeof fetch>(), stripeHandlers: handlers });
    const raw = JSON.stringify(body);
    return app.request(
      PATH,
      { method: 'POST', body: raw, headers: { 'Stripe-Signature': await stripeSignature(raw, T) } },
      stripeEnv(),
    );
  }
  const infoLines = () => infoSpy.mock.calls.map((call) => String(call[0]));

  test('イベントの ID、type、metadata の組織の ID を出す', async () => {
    const organizationId = crypto.randomUUID();
    const body = {
      id: newEventId(),
      type: 'invoice.paid',
      data: { object: { metadata: { organization_id: organizationId } } },
    };
    expect((await send({}, body)).status).toBe(200);
    expect(JSON.parse(infoLines().at(-1)!)).toMatchObject({ eventId: body.id, type: 'invoice.paid', organizationId });
  });

  test('client_reference_id の組織の ID も出す', async () => {
    const organizationId = crypto.randomUUID();
    const body = {
      id: newEventId(),
      type: 'checkout.session.completed',
      data: { object: { client_reference_id: organizationId } },
    };
    expect((await send({}, body)).status).toBe(200);
    expect(JSON.parse(infoLines().at(-1)!)).toMatchObject({ organizationId });
  });

  test('UUID でない値は組織の ID として出さない', async () => {
    const body = { id: newEventId(), type: 'invoice.paid', data: { object: { metadata: { organization_id: EMAIL } } } };
    expect((await send({}, body)).status).toBe(200);
    const line = infoLines().at(-1)!;
    expect(JSON.parse(line)).toMatchObject({ organizationId: null });
    expect(line).not.toContain(EMAIL);
  });

  test('処理が投げた例外の名前が決まった名前でなければ UnknownError', async () => {
    const body = { id: newEventId(), type: 'invoice.paid', data: { object: {} } };
    const handler: StripeEventHandler = async () => {
      throw Object.assign(new Error('x'), { name: EMAIL });
    };
    expect((await send({ 'invoice.paid': handler }, body)).status).toBe(500);
    const lines = errorSpy.mock.calls.map((call) => String(call[0]));
    expect(lines.join('\n')).not.toContain(EMAIL);
    expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toContainEqual(
      expect.objectContaining({ result: 'failed', errorName: 'UnknownError', eventId: body.id }),
    );
  });
});
