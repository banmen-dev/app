// Stripe の webhook の受け口（POST /api/billing/stripe/webhook、src/server/billing/stripe-webhook.ts、Issue #1901）。
// createApp を通して叩く。フラグがオフなら 404、シークレットが無ければ 503、署名が通らなければ 400、
// 本文は 256KiB まで（超えたら 413）、同じイベントの2回目は処理を呼ばずに 200、処理が投げたら 500 で記録しない
import { env as workerEnv } from 'cloudflare:workers';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import type { AppEnv } from '../src/server/app-env.ts';
import { createApp } from '../src/server/app.ts';
import {
  stripeWebhookRoutes,
  type StripeEvent,
  type StripeEventHandler,
} from '../src/server/billing/stripe-webhook.ts';
import { commonDb } from '../src/server/db/index.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import {
  FAKE_STRIPE_SECRET_KEY,
  FAKE_STRIPE_WEBHOOK_SECRET,
  hmacSha256Hex,
  stripeEnv,
  stripeSignature,
  unixSeconds,
} from './stripe-helpers.ts';
import { testEnv } from './operations/world.ts';

const PATH = '/api/billing/stripe/webhook';
const NOW = new Date('2026-12-03T00:00:00.000Z');
const T = unixSeconds(NOW);
const MAX_BYTES = 256 * 1024;
// 本文に混ぜ、ログに出ないことを確かめる値（架空）
const CUSTOMER_EMAIL = 'aoba-billing@example.test';
const BODY_MARKER = 'BODY_MARKER_FAKE_1901';

const newEventId = () => `evt_FAKE${crypto.randomUUID().replaceAll('-', '')}`;

function eventBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: newEventId(),
    object: 'event',
    type: 'checkout.session.completed',
    created: T,
    data: {
      object: { id: 'cs_FAKE1901', customer: 'cus_FAKE1901', customer_email: CUSTOMER_EMAIL, note: BODY_MARKER },
    },
    ...overrides,
  };
}

type Handlers = Partial<Record<string, StripeEventHandler>>;

function appWith(handlers: Handlers, fetcher: typeof fetch = vi.fn<typeof fetch>()) {
  // stripeHandlers は呼び口（spec）で createApp の options に足す値
  return createApp(implementedOperations, { fetcher, stripeHandlers: handlers } as Parameters<typeof createApp>[1]);
}

type SendOptions = {
  env?: Env;
  // 文字列なら署名ヘッダーそのもの。null なら付けない。省略は T で正しく署名する
  signature?: string | null;
  t?: number | string;
  secret?: string;
  headers?: Record<string, string>;
  method?: string;
  body?: string | ReadableStream<Uint8Array>;
};

const signatures: string[] = [];

async function send(app: ReturnType<typeof createApp>, raw: string, options: SendOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  let signature = options.signature;
  if (signature === undefined) signature = await stripeSignature(raw, options.t ?? T, options.secret);
  if (signature !== null) {
    headers.set('Stripe-Signature', signature);
    signatures.push(signature);
  }
  if (!headers.has('Content-Type') && options.headers?.['Content-Type'] === undefined) {
    headers.set('Content-Type', 'application/json; charset=utf-8');
  }
  const body = options.body ?? raw;
  const method = options.method ?? 'POST';
  return app.request(
    PATH,
    {
      method,
      headers,
      ...(method === 'GET' ? {} : { body }),
      ...(typeof body === 'string' ? {} : { duplex: 'half' }),
    } as RequestInit,
    options.env ?? stripeEnv(),
  );
}

async function errorOf(res: Response): Promise<{ code: string; details?: unknown }> {
  return ((await res.json()) as { error: { code: string; details?: unknown } }).error;
}

async function recorded(id: string) {
  const db = commonDb(workerEnv);
  return db.rows(
    db.statement((q) => q.selectFrom('stripe_events').select(['id', 'type', 'received_at']).where('id', '=', id)),
  );
}

let logSpies: MockInstance[];
let globalFetch: MockInstance<typeof fetch>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  signatures.length = 0;
  logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  globalFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('本物の fetch を呼んだ'));
});

afterEach(() => {
  // ログは1行の JSON で、本文、顧客のメール、署名、キーを出さない（どの場合も）
  const lines = logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' ')));
  for (const line of lines) {
    expect(line).not.toContain('\n');
    expect(() => JSON.parse(line) as unknown).not.toThrow();
    expect(line).not.toContain(CUSTOMER_EMAIL);
    expect(line).not.toContain(BODY_MARKER);
    expect(line).not.toContain(FAKE_STRIPE_WEBHOOK_SECRET);
    expect(line).not.toContain(FAKE_STRIPE_SECRET_KEY);
    for (const signature of signatures) {
      expect(line).not.toContain(signature);
      const hex = /v1=([0-9a-f]{64})/.exec(signature)?.[1];
      if (hex) expect(line).not.toContain(hex);
    }
  }
  expect(globalFetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('完了条件: 正しく署名したイベントを受ける', () => {
  test('知っている type は処理を呼び、記録して 200 {"received":true}', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const other = vi.fn<StripeEventHandler>(async () => {});
    const app = appWith({ 'checkout.session.completed': handler, 'invoice.paid': other });
    const body = eventBody();
    const env = stripeEnv();
    const res = await send(app, JSON.stringify(body), { env });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    const [event, handlerEnv] = handler.mock.calls[0]!;
    expect(event).toMatchObject({ id: body.id, type: body.type, data: body.data });
    expect((handlerEnv as unknown as Record<string, unknown>).STRIPE_BILLING_ENABLED).toBe('true');
    expect(handlerEnv).toBe(env);
    expect(await recorded(body.id as string)).toEqual([
      { id: body.id, type: 'checkout.session.completed', received_at: NOW.toISOString() },
    ]);
  });

  test('知らない type は処理を呼ばずに記録して 200', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const app = appWith({ 'checkout.session.completed': handler });
    const body = eventBody({ type: 'customer.tax_id.created' });
    const res = await send(app, JSON.stringify(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(body.id as string)).toHaveLength(1);
  });

  test('同じイベント ID の2回目は処理を呼ばずに 200', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const app = appWith({ 'checkout.session.completed': handler });
    const raw = JSON.stringify(eventBody());
    const first = await send(app, raw);
    const second = await send(app, raw);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await second.json()).toEqual({ received: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('同じ ID なら type や本文が違っても2回目は処理しない', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const app = appWith({ 'checkout.session.completed': handler, 'invoice.paid': handler });
    const body = eventBody();
    await send(app, JSON.stringify(body));
    const res = await send(app, JSON.stringify({ ...body, type: 'invoice.paid' }));
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    expect((await recorded(body.id as string))[0]!.type).toBe('checkout.session.completed');
  });

  test('処理が投げたら 500 で記録せず、再送で処理し直して記録する', async () => {
    let fail = true;
    const handler = vi.fn<StripeEventHandler>(async () => {
      if (fail) throw new Error(`failed for ${CUSTOMER_EMAIL} with ${FAKE_STRIPE_SECRET_KEY} ${BODY_MARKER}`);
    });
    const app = appWith({ 'checkout.session.completed': handler });
    const body = eventBody();
    const raw = JSON.stringify(body);
    const failed = await send(app, raw);
    expect(failed.status).toBe(500);
    expect((await errorOf(failed)).code).toBe('internal');
    expect(await recorded(body.id as string)).toEqual([]);
    fail = false;
    const retried = await send(app, raw);
    expect(retried.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(await recorded(body.id as string)).toHaveLength(1);
  });

  test('Content-Type は見ない（text/plain でも、無くても受ける）', async () => {
    const app = appWith({});
    const plain = await send(app, JSON.stringify(eventBody()), { headers: { 'Content-Type': 'text/plain' } });
    expect(plain.status).toBe(200);
    const raw = JSON.stringify(eventBody());
    const res = await app.request(
      PATH,
      {
        method: 'POST',
        headers: { 'Stripe-Signature': await stripeSignature(raw, T) },
        body: new TextEncoder().encode(raw),
      },
      stripeEnv(),
    );
    expect(res.status).toBe(200);
  });

  test('Origin を検査しない（別のサイトの Origin でも、Origin が無くても受ける）。セッションも要らない', async () => {
    const app = appWith({});
    const evil = await send(app, JSON.stringify(eventBody()), { headers: { Origin: 'https://evil.example' } });
    expect(evil.status).toBe(200);
    const none = await send(app, JSON.stringify(eventBody()));
    expect(none.status).toBe(200);
  });

  test('300 秒前に署名したイベントは受ける', async () => {
    const res = await send(appWith({}), JSON.stringify(eventBody()), { t: T - 300 });
    expect(res.status).toBe(200);
  });

  test('stripeWebhookRoutes は渡した now で時刻を比べる', async () => {
    const at = new Date('2020-01-01T00:00:00.000Z');
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const app = new Hono<AppEnv>();
    app.route('/billing/stripe', stripeWebhookRoutes({ handlers: { 'invoice.paid': handler }, now: () => at }));
    const body = eventBody({ type: 'invoice.paid' });
    const raw = JSON.stringify(body);
    const res = await app.request(
      '/billing/stripe/webhook',
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, unixSeconds(at)) }, body: raw },
      stripeEnv(),
    );
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    expect((await recorded(body.id as string))[0]!.received_at).toBe(at.toISOString());
  });
});

describe('断る場合: フラグがオフなら 404 で、Stripe を一切呼ばない', () => {
  test.each([
    ['"false"', 'false'],
    ['空', ''],
    ['"TRUE"', 'TRUE'],
    ['"1"', '1'],
    ['未設定', undefined],
  ])('%s', async (_, flag) => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const fetcher = vi.fn<typeof fetch>();
    const app = appWith({ 'checkout.session.completed': handler }, fetcher);
    const body = eventBody();
    const res = await send(app, JSON.stringify(body), { env: stripeEnv({ STRIPE_BILLING_ENABLED: flag }) });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('not_found');
    expect(handler).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await recorded(body.id as string)).toEqual([]);
  });

  test('フラグがオフなら、シークレットが無くても 503 でなく 404', async () => {
    const res = await send(appWith({}), JSON.stringify(eventBody()), {
      env: stripeEnv({ STRIPE_BILLING_ENABLED: 'false', STRIPE_WEBHOOK_SECRET: undefined }),
    });
    expect(res.status).toBe(404);
  });

  test('フラグがオフなら、署名が無くても 404', async () => {
    const res = await send(appWith({}), JSON.stringify(eventBody()), {
      env: stripeEnv({ STRIPE_BILLING_ENABLED: 'false' }),
      signature: null,
    });
    expect(res.status).toBe(404);
  });

  test('既定の testEnv（フラグを足していない）でも 404', async () => {
    const raw = JSON.stringify(eventBody());
    const res = await appWith({}).request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
      testEnv,
    );
    expect(res.status).toBe(404);
  });
});

describe('断る場合: シークレットが無ければ 503', () => {
  test.each([
    ['空', ''],
    ['未設定', undefined],
  ])('%s', async (_, secret) => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const body = eventBody();
    const res = await send(appWith({ 'checkout.session.completed': handler }), JSON.stringify(body), {
      env: stripeEnv({ STRIPE_WEBHOOK_SECRET: secret }),
    });
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe('unavailable');
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(body.id as string)).toEqual([]);
  });

  test('シークレットが無ければ、署名が無くても 503', async () => {
    const res = await send(appWith({}), JSON.stringify(eventBody()), {
      env: stripeEnv({ STRIPE_WEBHOOK_SECRET: undefined }),
      signature: null,
    });
    expect(res.status).toBe(503);
  });
});

describe('断る場合: 署名が通らなければ 400 invalid_input（details なし）で、処理も記録もしない', () => {
  const cases: [string, (raw: string) => Promise<SendOptions>][] = [
    ['署名が無い', async () => ({ signature: null })],
    ['署名が空', async () => ({ signature: '' })],
    ['形が崩れている', async () => ({ signature: 'not-a-signature' })],
    ['別のシークレット', async () => ({ secret: 'whsec_FAKEother' })],
    ['301 秒前', async () => ({ t: T - 301 })],
    ['301 秒先', async () => ({ t: T + 301 })],
    ['t が数でない', async () => ({ t: `${T}abc` })],
    [
      'v0 だけが一致',
      async (raw) => ({ signature: `t=${T},v0=${await hmacSha256Hex(FAKE_STRIPE_WEBHOOK_SECRET, `${T}.${raw}`)}` }),
    ],
    ['別の本文の署名', async (raw) => ({ signature: await stripeSignature(raw.replace('checkout', 'checkouX'), T) })],
  ];

  test.each(cases)('%s', async (_, options) => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const body = eventBody();
    const raw = JSON.stringify(body);
    const res = await send(appWith({ 'checkout.session.completed': handler }), raw, await options(raw));
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('invalid_input');
    expect(error).not.toHaveProperty('details');
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(body.id as string)).toEqual([]);
  });

  test('署名の検査は本文の形の検査より先（壊れた JSON でも署名が無ければ記録も処理もしない）', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await send(appWith({ 'checkout.session.completed': handler }), '{"id":', { signature: null });
    expect(res.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('断る場合: 署名が通っても本文の形が違えば 400 invalid_input', () => {
  const raws: [string, string][] = [
    ['空', ''],
    ['JSON でない', 'id=evt_FAKE1&type=invoice.paid'],
    ['途中で切れた JSON', '{"id":"evt_FAKE1","type":"invoice.paid"'],
    ['JSON の null', 'null'],
    ['JSON の配列', JSON.stringify([eventBody()])],
    ['JSON の文字列', JSON.stringify('evt_FAKE1')],
    ['空のオブジェクト', '{}'],
    ['id が無い', JSON.stringify({ type: 'invoice.paid', data: { object: {} } })],
    ['type が無い', JSON.stringify({ id: newEventId(), data: { object: {} } })],
    ['id が数', JSON.stringify({ id: 1901, type: 'invoice.paid', data: { object: {} } })],
    ['id が evt_ で始まらない', JSON.stringify({ id: 'cus_FAKE1901', type: 'invoice.paid', data: { object: {} } })],
    ['id が大文字の EVT_', JSON.stringify({ id: 'EVT_FAKE1901', type: 'invoice.paid', data: { object: {} } })],
    ['id の _ が別の文字', JSON.stringify({ id: 'evtxFAKE1901', type: 'invoice.paid', data: { object: {} } })],
    ['type が数', JSON.stringify({ id: newEventId(), type: 7, data: { object: {} } })],
    ['type が null', JSON.stringify({ id: newEventId(), type: null, data: { object: {} } })],
    ['type が配列', JSON.stringify({ id: newEventId(), type: ['invoice.paid'], data: { object: {} } })],
  ];

  test.each(raws)('%s', async (_, raw) => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await send(appWith({ 'invoice.paid': handler }), raw);
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('invalid_input');
    expect(error).not.toHaveProperty('details');
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('境界: 本文は 256KiB まで', () => {
  // ASCII だけで、ちょうど bytes バイトになる署名つきのイベント
  function paddedEvent(bytes: number): { id: string; raw: string } {
    const id = newEventId();
    const base = JSON.stringify({ id, type: 'invoice.paid', data: { object: { pad: '' } } });
    const raw = JSON.stringify({
      id,
      type: 'invoice.paid',
      data: { object: { pad: 'x'.repeat(bytes - base.length) } },
    });
    expect(new TextEncoder().encode(raw).byteLength).toBe(bytes);
    return { id, raw };
  }

  test('ちょうど 256KiB は受ける', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const { id, raw } = paddedEvent(MAX_BYTES);
    const res = await send(appWith({ 'invoice.paid': handler }), raw);
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await recorded(id)).toHaveLength(1);
  });

  test('1バイト超えると 413 invalid_input で、処理も記録もしない', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const { id, raw } = paddedEvent(MAX_BYTES + 1);
    const res = await send(appWith({ 'invoice.paid': handler }), raw);
    expect(res.status).toBe(413);
    expect((await errorOf(res)).code).toBe('invalid_input');
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(id)).toEqual([]);
  });

  test('すり抜け: 文字数でなくバイト数で数える（多バイト文字で 256KiB を超える）', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const id = newEventId();
    // 1文字 3 バイト。文字数は 256KiB の半分未満、バイト数は 256KiB を超える
    const raw = JSON.stringify({ id, type: 'invoice.paid', data: { object: { pad: 'あ'.repeat(90_000) } } });
    expect(raw.length).toBeLessThan(MAX_BYTES);
    expect(new TextEncoder().encode(raw).byteLength).toBeGreaterThan(MAX_BYTES);
    const res = await send(appWith({ 'invoice.paid': handler }), raw);
    expect(res.status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(id)).toEqual([]);
  });

  test('ランタイム: Content-Length の無いストリームの本文でも 256KiB を超えたら 413', async () => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const { id, raw } = paddedEvent(MAX_BYTES + 1024);
    const bytes = new TextEncoder().encode(raw);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let offset = 0; offset < bytes.length; offset += 16 * 1024) {
          controller.enqueue(bytes.slice(offset, offset + 16 * 1024));
        }
        controller.close();
      },
    });
    const res = await send(appWith({ 'invoice.paid': handler }), raw, { body: stream });
    expect(res.status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(id)).toEqual([]);
  });

  test('ランタイム: ちょうど 256KiB のストリームの本文は受ける', async () => {
    const { id, raw } = paddedEvent(MAX_BYTES);
    const bytes = new TextEncoder().encode(raw);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 1000));
        controller.enqueue(bytes.slice(1000));
        controller.close();
      },
    });
    const res = await send(appWith({}), raw, { body: stream });
    expect(res.status).toBe(200);
    expect(await recorded(id)).toHaveLength(1);
  });
});

describe('すり抜け', () => {
  test.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'])(
    'type が Object のプロトタイプの名前（%s）でも、知らない type として記録して 200',
    async (type) => {
      const body = eventBody({ type });
      const res = await send(
        appWith({ 'invoice.paid': vi.fn<StripeEventHandler>(async () => {}) }),
        JSON.stringify(body),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true });
      expect(await recorded(body.id as string)).toHaveLength(1);
    },
  );

  test('署名が通らない2回目でも、記録済みの ID だからと 200 にしない', async () => {
    const app = appWith({});
    const raw = JSON.stringify(eventBody());
    expect((await send(app, raw)).status).toBe(200);
    const res = await send(app, raw, { secret: 'whsec_FAKEother' });
    expect(res.status).toBe(400);
  });

  test('GET では受けない（404）', async () => {
    const res = await send(appWith({}), '', { method: 'GET' });
    expect(res.status).toBe(404);
  });

  test('処理に渡すイベントは署名した本文そのもの（id と type を取り違えない）', async () => {
    const seen: StripeEvent[] = [];
    const app = appWith({
      'invoice.paid': async (event) => {
        seen.push(event);
      },
    });
    const body = eventBody({ type: 'invoice.paid', created: 1_796_256_000 });
    await send(app, JSON.stringify(body));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id: body.id, type: 'invoice.paid', data: body.data, created: 1_796_256_000 });
  });
});
