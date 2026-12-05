// Stripe の API を呼ぶ client（src/server/billing/stripe-client.ts、Issue #1901）。
// 送り先は https://api.stripe.com/v1 + path。Bearer のキー、POST は form の本文、GET と DELETE は params をクエリに。
// Idempotency-Key は指定のときだけ、redirect は manual。2xx 以外と fetch の失敗は StripeApiError
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { StripeApiError, stripeClient, type StripeClient } from '../src/server/billing/stripe-client.ts';
import { FAKE_STRIPE_SECRET_KEY, FAKE_STRIPE_WEBHOOK_SECRET, stripeEnv } from './stripe-helpers.ts';

// fetch の呼び出しを Request に揃えて残し、決めた Response をそのまま返す（本物の fetch と同じ引数の受け方）
function recordingFetcher(
  respond: (request: Request) => Response | Promise<Response> = () => json({ id: 'cus_FAKE1' }),
) {
  const requests: Request[] = [];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  });
  return { fetcher, requests };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function clientOf(fetcher: typeof fetch, env = stripeEnv()): StripeClient {
  const client = stripeClient(env, fetcher);
  expect(client).not.toBeNull();
  return client!;
}

async function rejection(promise: Promise<unknown>): Promise<StripeApiError> {
  const err = await promise.then(
    () => {
      throw new Error('投げなかった');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(StripeApiError);
  expect(err).toBeInstanceOf(Error);
  return err as StripeApiError;
}

let globalFetch: MockInstance<typeof fetch>;
let logs: MockInstance[];

beforeEach(() => {
  globalFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('本物の fetch を呼んだ'));
  logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  // どの場合も、差し替えた fetcher だけを使い、ログにキーを出さない
  expect(globalFetch).not.toHaveBeenCalled();
  const logged = logs.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' '))).join('\n');
  expect(logged).not.toContain(FAKE_STRIPE_SECRET_KEY);
  expect(logged).not.toContain(FAKE_STRIPE_WEBHOOK_SECRET);
  vi.restoreAllMocks();
});

describe('client を作らない場合', () => {
  test.each([
    ['フラグが "false"', stripeEnv({ STRIPE_BILLING_ENABLED: 'false' })],
    ['フラグが未設定', stripeEnv({ STRIPE_BILLING_ENABLED: undefined })],
    ['フラグが "TRUE"', stripeEnv({ STRIPE_BILLING_ENABLED: 'TRUE' })],
    ['キーが空', stripeEnv({ STRIPE_SECRET_KEY: '' })],
    ['キーが未設定', stripeEnv({ STRIPE_SECRET_KEY: undefined })],
    ['フラグがオフでキーもない', stripeEnv({ STRIPE_BILLING_ENABLED: 'false', STRIPE_SECRET_KEY: undefined })],
  ])('%s は null で、fetch を呼ばない', (_, env) => {
    const { fetcher } = recordingFetcher();
    expect(stripeClient(env, fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  test('webhook のシークレットが無くても、キーがあれば client は作る', () => {
    const { fetcher } = recordingFetcher();
    expect(stripeClient(stripeEnv({ STRIPE_WEBHOOK_SECRET: undefined }), fetcher)).not.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('完了条件: POST', () => {
  test('送り先、メソッド、認証、form の本文、redirect: manual', async () => {
    const { fetcher, requests } = recordingFetcher();
    const result = await clientOf(fetcher).request<{ id: string }>('POST', '/customers', {
      email: 'aoba@example.test',
      'metadata[organization_id]': '0190f000-0000-7000-8000-000000000001',
      name: '青葉工房 & 仲間=1',
    });
    expect(result).toEqual({ id: 'cus_FAKE1' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const request = requests[0]!;
    expect(request.method).toBe('POST');
    const url = new URL(request.url);
    expect(url.origin).toBe('https://api.stripe.com');
    expect(url.pathname).toBe('/v1/customers');
    expect(url.search).toBe('');
    expect(request.headers.get('Authorization')).toBe(`Bearer ${FAKE_STRIPE_SECRET_KEY}`);
    expect(request.headers.get('Content-Type')).toMatch(/^application\/x-www-form-urlencoded(;|$)/);
    expect(request.headers.get('Idempotency-Key')).toBeNull();
    expect(request.redirect).toBe('manual');
    const form = new URLSearchParams(await request.text());
    expect([...form.entries()].sort()).toEqual(
      [
        ['email', 'aoba@example.test'],
        ['metadata[organization_id]', '0190f000-0000-7000-8000-000000000001'],
        ['name', '青葉工房 & 仲間=1'],
      ].sort(),
    );
  });

  test('Idempotency-Key は指定したときだけ、そのままの値で付ける', async () => {
    const { fetcher, requests } = recordingFetcher();
    await clientOf(fetcher).request(
      'POST',
      '/checkout/sessions',
      { mode: 'subscription' },
      {
        idempotencyKey: 'checkout-0190f000-0000-7000-8000-000000000001',
      },
    );
    expect(requests[0]!.headers.get('Idempotency-Key')).toBe('checkout-0190f000-0000-7000-8000-000000000001');
  });

  test('params を省いた POST は本文が空で送る', async () => {
    const { fetcher, requests } = recordingFetcher();
    await clientOf(fetcher).request('POST', '/customers');
    expect(requests[0]!.method).toBe('POST');
    expect(await requests[0]!.text()).toBe('');
    expect(new URL(requests[0]!.url).search).toBe('');
  });
});

describe('完了条件: GET と DELETE は params をクエリにする', () => {
  test.each(['GET', 'DELETE'] as const)('%s', async (method) => {
    const { fetcher, requests } = recordingFetcher(() => json({ id: 'sub_FAKE1', deleted: method === 'DELETE' }));
    const result = await clientOf(fetcher).request(method, '/subscriptions/sub_FAKE1', {
      'expand[]': 'customer',
      note: 'a&b=c 青葉',
    });
    expect(result).toEqual({ id: 'sub_FAKE1', deleted: method === 'DELETE' });
    const request = requests[0]!;
    expect(request.method).toBe(method);
    const url = new URL(request.url);
    expect(url.origin).toBe('https://api.stripe.com');
    expect(url.pathname).toBe('/v1/subscriptions/sub_FAKE1');
    expect([...url.searchParams.entries()].sort()).toEqual(
      [
        ['expand[]', 'customer'],
        ['note', 'a&b=c 青葉'],
      ].sort(),
    );
    expect(request.body).toBeNull();
    expect(request.headers.get('Authorization')).toBe(`Bearer ${FAKE_STRIPE_SECRET_KEY}`);
    expect(request.redirect).toBe('manual');
  });

  test('params を省いた GET はクエリを付けない', async () => {
    const { fetcher, requests } = recordingFetcher();
    await clientOf(fetcher).request('GET', '/customers/cus_FAKE1');
    expect(requests[0]!.url).toBe('https://api.stripe.com/v1/customers/cus_FAKE1');
  });

  test('GET でも Idempotency-Key は指定したときだけ', async () => {
    const { fetcher, requests } = recordingFetcher();
    await clientOf(fetcher).request('GET', '/customers/cus_FAKE1', {});
    expect(requests[0]!.headers.get('Idempotency-Key')).toBeNull();
  });
});

describe('断る場合: 2xx 以外は StripeApiError', () => {
  test('Stripe のエラーの形から status、type、code を取る。message にキーも本文も入れない', async () => {
    const { fetcher } = recordingFetcher(() =>
      json(
        {
          error: {
            type: 'card_error',
            code: 'card_declined',
            message: 'Your card was declined for aoba@example.test.',
            param: 'payment_method',
          },
        },
        402,
      ),
    );
    const err = await rejection(
      clientOf(fetcher).request('POST', '/subscriptions', { customer: 'cus_FAKE1', email: 'aoba@example.test' }),
    );
    expect(err.status).toBe(402);
    expect(err.type).toBe('card_error');
    expect(err.code).toBe('card_declined');
    for (const text of [err.message, String(err.stack ?? '')]) {
      expect(text).not.toContain(FAKE_STRIPE_SECRET_KEY);
      expect(text).not.toContain('aoba@example.test');
      expect(text).not.toContain('Your card was declined');
      expect(text).not.toContain('cus_FAKE1');
    }
  });

  test.each([
    [400, 'invalid_request_error', 'parameter_missing'],
    [401, 'invalid_request_error', null],
    [404, 'invalid_request_error', 'resource_missing'],
    [409, 'idempotency_error', null],
    [429, 'invalid_request_error', 'rate_limit'],
    [500, 'api_error', null],
  ])('%i', async (status, type, code) => {
    const { fetcher } = recordingFetcher(() =>
      json({ error: { type, ...(code ? { code } : {}), message: 'm' } }, status),
    );
    const err = await rejection(clientOf(fetcher).request('GET', '/customers/cus_FAKE1'));
    expect([err.status, err.type, err.code]).toEqual([status, type, code]);
  });

  test('本文が JSON でなければ type と code は null', async () => {
    const { fetcher } = recordingFetcher(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
    const err = await rejection(clientOf(fetcher).request('GET', '/customers/cus_FAKE1'));
    expect([err.status, err.type, err.code]).toEqual([502, null, null]);
    expect(err.message).not.toContain('Bad Gateway');
  });

  test('本文が空なら type と code は null', async () => {
    const { fetcher } = recordingFetcher(() => new Response(null, { status: 503 }));
    const err = await rejection(clientOf(fetcher).request('GET', '/customers/cus_FAKE1'));
    expect([err.status, err.type, err.code]).toEqual([503, null, null]);
  });

  test('error の形が違えば type と code は null（数の type や文字列の error を値にしない）', async () => {
    const { fetcher } = recordingFetcher(() => json({ error: { type: 7, code: ['x'] } }, 400));
    const err = await rejection(clientOf(fetcher).request('GET', '/customers/cus_FAKE1'));
    expect([err.status, err.type, err.code]).toEqual([400, null, null]);
    const { fetcher: second } = recordingFetcher(() => json({ error: 'card_error' }, 400));
    const err2 = await rejection(clientOf(second).request('GET', '/customers/cus_FAKE1'));
    expect([err2.status, err2.type, err2.code]).toEqual([400, null, null]);
  });

  test.each(['payment_method_types', 'line_items[0][price]', 'subscription_data.metadata', 'a'.repeat(100)])(
    '断られた引数名（param）を持つ: %s',
    async (param) => {
      const { fetcher } = recordingFetcher(() =>
        json({ error: { type: 'invalid_request_error', param, message: `Received unknown parameter: ${param}` } }, 400),
      );
      const err = await rejection(clientOf(fetcher).request('POST', '/checkout/sessions', { mode: 'subscription' }));
      expect([err.status, err.type, err.code, err.param]).toEqual([400, 'invalid_request_error', null, param]);
      expect(err.message).not.toContain('Received unknown parameter');
    },
  );

  test.each([
    ['空白', 'payment method'],
    ['引用符', 'customer"}'],
    ['改行', 'customer\nlevel=info'],
    ['末尾の改行', 'customer\n'],
    ['空', ''],
    ['101 文字', 'a'.repeat(101)],
    ['値の混ざったもの', 'email=aoba@example.test'],
    ['文字列でない', ['customer']],
  ])('形の合わない param は null（%s）', async (_label, param) => {
    const { fetcher } = recordingFetcher(() => json({ error: { type: 'invalid_request_error', param } }, 400));
    const err = await rejection(clientOf(fetcher).request('POST', '/checkout/sessions', { mode: 'subscription' }));
    expect([err.status, err.type, err.param]).toEqual([400, 'invalid_request_error', null]);
  });

  test('param が無いか、本文が読めなければ param は null', async () => {
    const { fetcher } = recordingFetcher(() => json({ error: { type: 'api_error' } }, 500));
    expect((await rejection(clientOf(fetcher).request('GET', '/customers/cus_FAKE1'))).param).toBeNull();
    const { fetcher: second } = recordingFetcher(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
    expect((await rejection(clientOf(second).request('GET', '/customers/cus_FAKE1'))).param).toBeNull();
  });

  test('3xx は追わずに StripeApiError（redirect: manual の応答を成功にしない）', async () => {
    const { fetcher, requests } = recordingFetcher(
      () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } }),
    );
    const err = await rejection(clientOf(fetcher).request('GET', '/customers/cus_FAKE1'));
    expect(err.status).toBe(302);
    expect(requests).toHaveLength(1);
  });

  test('fetch 自体の失敗は status 0 の StripeApiError。元の例外の文言を出さない', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new TypeError(`Network connection lost to api.stripe.com with ${FAKE_STRIPE_SECRET_KEY}`);
    });
    const err = await rejection(clientOf(fetcher).request('POST', '/customers', { email: 'aoba@example.test' }));
    expect([err.status, err.type, err.code]).toEqual([0, null, null]);
    expect(err.message).not.toContain(FAKE_STRIPE_SECRET_KEY);
    expect(err.message).not.toContain('aoba@example.test');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test('1回の request は1回だけ送る（失敗しても自分で再送しない）', async () => {
    const { fetcher } = recordingFetcher(() => json({ error: { type: 'api_error' } }, 500));
    await rejection(clientOf(fetcher).request('POST', '/customers', {}, { idempotencyKey: 'k1' }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('すり抜け: path で送り先を変えられない', () => {
  test.each([
    ['// で始まる', '//evil.example/v1/customers'],
    ['絶対 URL', 'https://evil.example/v1/customers'],
    ['@ で userinfo にする', '@evil.example/customers'],
  ])('%s', async (_, path) => {
    const { fetcher, requests } = recordingFetcher();
    await clientOf(fetcher)
      .request('GET', path)
      .catch(() => undefined);
    for (const request of requests) {
      const url = new URL(request.url);
      expect(url.hostname).toBe('api.stripe.com');
      expect(url.username).toBe('');
    }
  });
});

describe('ランタイム: workerd の Request と Response（モックの振る舞いを本物で確かめる）', () => {
  test('Request は redirect: manual を保つ', () => {
    expect(new Request('https://api.stripe.com/v1/customers', { redirect: 'manual' }).redirect).toBe('manual');
  });

  test('Response の本文は1回しか読めない', async () => {
    const res = json({ ok: true });
    await res.text();
    await expect(res.text()).rejects.toThrow();
  });

  test('3xx の Response は ok でない', () => {
    const res = new Response(null, { status: 302, headers: { Location: 'https://api.stripe.com/v1/x' } });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(302);
  });

  test('URLSearchParams の form は [] と多バイト文字を戻せる形で符号化する', () => {
    const body = new URLSearchParams({ 'metadata[organization_id]': 'a&b=c', name: '青葉 工房' }).toString();
    expect(body).not.toContain('&b=c');
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({
      'metadata[organization_id]': 'a&b=c',
      name: '青葉 工房',
    });
  });
});
