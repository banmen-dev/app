// Stripe の土台（Issue #1901）の自己点検で直した点のテスト。v1 の候補の上限、Stripe の呼び出しの時間切れと path の検査、
// 処理を持たない type で記録だけしたイベントを後から足した処理で拾うこと、イベントの ID と type の長さの上限
import { env as workerEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { StripeApiError, stripeClient } from '../src/server/billing/stripe-client.ts';
import { verifyStripeSignature } from '../src/server/billing/stripe-signature.ts';
import type { StripeEventHandler } from '../src/server/billing/stripe-webhook.ts';
import { recordStripeEvent, stripeEventState } from '../src/server/db/index.ts';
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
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

  test.each(['/customers?expand[]=x', '/customers#x', '/customers/cus_%41', '/customers/x/../../v1/refunds'])(
    'path に %s を含むと送らない',
    async (path) => {
      const fetcher = okFetcher();
      const error = await stripeClient(stripeEnv(), fetcher)!
        .request('GET', path)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StripeApiError);
      expect((error as StripeApiError).status).toBe(0);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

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

describe('stripe_events の CHECK', () => {
  test('空の type と 256 字の type は書けない', async () => {
    await expect(recordStripeEvent(workerEnv, { id: newEventId(), type: '', at: NOW })).rejects.toThrow();
    await expect(recordStripeEvent(workerEnv, { id: newEventId(), type: 'z'.repeat(256), at: NOW })).rejects.toThrow();
  });
});
