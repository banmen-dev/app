// Stripe の土台（Issue #1901）を崩しにかかるテスト。既存の test/stripe-*.test.ts と重ならない手口だけを置く。
// 本文のバイト列（BOM、チャンクの境目、不正な UTF-8）、handler の例外の種類、createApp に載る経路の揺れ、
// linkStripeCustomer の同時の呼び出し、client の path の正規化、フラグと Price の値の揺れ
import { env as workerEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { stripeBillingEnabled, stripePriceId } from '../src/server/billing/stripe-config.ts';
import { StripeApiError, stripeClient } from '../src/server/billing/stripe-client.ts';
import { type StripeEvent, type StripeEventHandler } from '../src/server/billing/stripe-webhook.ts';
import { verifyStripeSignature } from '../src/server/billing/stripe-signature.ts';
import {
  commonDb,
  linkStripeCustomer,
  organizationIdOfStripeCustomer,
  stripeCustomerOf,
} from '../src/server/db/index.ts';
import { ApiError } from '../src/server/errors.ts';
import { implementedOperations } from '../src/server/operations/index.ts';
import { createOrganization } from './factories.ts';
import {
  FAKE_STRIPE_SECRET_KEY,
  FAKE_STRIPE_WEBHOOK_SECRET,
  hmacSha256Hex,
  stripeEnv,
  stripeSignature,
  unixSeconds,
} from './stripe-helpers.ts';

const PATH = '/api/billing/stripe/webhook';
const NOW = new Date('2026-12-03T00:00:00.000Z');
const T = unixSeconds(NOW);
const CUSTOMER_EMAIL = 'kaede-break@example.test';

const newEventId = () => `evt_FAKE${crypto.randomUUID().replaceAll('-', '')}`;
const newCustomerId = () => `cus_FAKE${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;

function eventRaw(overrides: Record<string, unknown> = {}): { id: string; raw: string } {
  const body = {
    id: newEventId(),
    object: 'event',
    type: 'invoice.paid',
    created: T,
    data: { object: { id: 'in_FAKE1901', customer: 'cus_FAKE1901', customer_email: CUSTOMER_EMAIL } },
    ...overrides,
  };
  return { id: body.id, raw: JSON.stringify(body) };
}

function appWith(handlers: Partial<Record<string, StripeEventHandler>> = {}) {
  return createApp(implementedOperations, {
    fetcher: vi.fn<typeof fetch>(),
    stripeHandlers: handlers,
  } as Parameters<typeof createApp>[1]);
}

async function recorded(id: string) {
  const db = commonDb(workerEnv);
  return db.rows(db.statement((q) => q.selectFrom('stripe_events').select(['id', 'type']).where('id', '=', id)));
}

// 1バイトずつのチャンクに分けたストリーム（チャンクの境目が多バイト文字の途中に来る）
function byteStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i >= bytes.length) controller.close();
      else controller.enqueue(bytes.slice(i, (i += 1)));
    },
  });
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
  const logged = logSpies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(' '))).join('\n');
  expect(logged).not.toContain(CUSTOMER_EMAIL);
  expect(logged).not.toContain(FAKE_STRIPE_SECRET_KEY);
  expect(logged).not.toContain(FAKE_STRIPE_WEBHOOK_SECRET);
  expect(globalFetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('崩す: 本文のバイト列と署名の対象', () => {
  // 落ちる。spec の前提「HMAC-SHA256(secret, "<t>.<生の本文>")」に反する。
  // readBodyText の TextDecoder（ignoreBOM: false）が先頭の BOM（EF BB BF）を黙って捨てるので、署名を比べる文字列が
  // 届いたバイト列とずれ、署名されていないバイト列（BOM を足した本文）を通して記録してしまう。
  // Stripe は BOM を送らないので、実害は「捕まえた正しい要求に BOM を足しても通る」程度（ID の重複で処理は1回）
  test('BOM を足した本文に、BOM を除いた本文の署名を付けても通さない（生のバイト列で比べる）', async () => {
    const { id, raw } = eventRaw();
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(raw)]);
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await appWith({ 'invoice.paid': handler }).request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: bytes },
      stripeEnv(),
    );
    expect(res.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(id)).toEqual([]);
  });

  test('1バイトずつのチャンクで届き、多バイト文字が境目で割れても、署名どおりに受ける', async () => {
    const { id, raw } = eventRaw({ type: 'invoice.paid', note: '楓の請求書 🍁' });
    const seen: StripeEvent[] = [];
    const res = await appWith({ 'invoice.paid': async (event) => void seen.push(event) }).request(
      PATH,
      {
        method: 'POST',
        headers: { 'Stripe-Signature': await stripeSignature(raw, T) },
        body: byteStream(new TextEncoder().encode(raw)),
        duplex: 'half',
      } as RequestInit,
      stripeEnv(),
    );
    expect(res.status).toBe(200);
    expect(seen.map((event) => event.id)).toEqual([id]);
  });

  test('不正な UTF-8 のバイト列は、そのバイト列に正しく署名してあっても受けない（置換文字で読み替えない）', async () => {
    const { id, raw } = eventRaw();
    const encoded = new TextEncoder().encode(raw);
    // "invoice.paid" の後ろの閉じ引用符の前に、単独の継続バイト 0x80 を差し込む
    const at = raw.indexOf('invoice.paid') + 'invoice.paid'.length;
    const bytes = new Uint8Array([...encoded.slice(0, at), 0x80, ...encoded.slice(at)]);
    // 署名はバイト列そのものに対して作る（Stripe が生のバイト列に署名した場合）
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(FAKE_STRIPE_WEBHOOK_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const message = new Uint8Array([...new TextEncoder().encode(`${T}.`), ...bytes]);
    const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, message))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await appWith({ 'invoice.paid': handler, 'invoice.paid�': handler }).request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': `t=${T},v1=${mac}` }, body: bytes },
      stripeEnv(),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('invalid_input');
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(id)).toEqual([]);
  });
});

describe('崩す: handler の例外', () => {
  // 落ちる。spec の前提「処理（handler）が投げたら 500 にし、イベントを記録しない」に反する。
  // 実装は handler の例外を app.onError に任せるので、handler（や handler が呼ぶ共有のコード）が ApiError を投げると、
  // その status と code（404 not_found、400 invalid_input など）がそのまま Stripe への応答になる。
  // 400 invalid_input は署名の失敗と見分けが付かず、404 not_found はフラグがオフの受け口と見分けが付かない
  test.each([
    ['404 not_found', new ApiError(404, 'not_found')],
    ['400 invalid_input', new ApiError(400, 'invalid_input')],
  ])('handler が ApiError（%s）を投げても 500 internal で、記録しない', async (_, error) => {
    const { id, raw } = eventRaw();
    const res = await appWith({
      'invoice.paid': async () => {
        throw error;
      },
    }).request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
      stripeEnv(),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('internal');
    expect(await recorded(id)).toEqual([]);
  });

  // 落ちる。spec の前提「処理（handler）が投げたら 500 にし、イベントを記録しない」「ログに本文、顧客のメールを出さない」と、
  // CLAUDE.md の「API のエラーは決まった形と code で返す」に反する。Hono の compose は Error のインスタンスだけを
  // app.onError に渡し、それ以外（文字列やオブジェクト）は投げ直す。src/server/index.ts は app.fetch をそのまま
  // export するので、Worker の未捕捉の例外になり、決まった形でない 500 を返し、ランタイムが投げた値（ここでは顧客のメール）を
  // Workers のログに出す。webhook は後の Issue の handler を差し込む口なので、口の側で Error でない値も 500 に包む必要がある
  test('handler が Error でない値（顧客のメールを含む文字列やオブジェクト）を投げても、決まった形の 500 internal で記録しない', async () => {
    for (const thrown of [`no org for ${CUSTOMER_EMAIL}`, { email: CUSTOMER_EMAIL, toString: () => CUSTOMER_EMAIL }]) {
      const { id, raw } = eventRaw();
      const outcome = await Promise.resolve(
        appWith({
          'invoice.paid': async () => {
            throw thrown;
          },
        }).request(
          PATH,
          { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
          stripeEnv(),
        ),
      ).then(
        (res) => ({ res }),
        () => ({ res: undefined }),
      );
      expect(await recorded(id)).toEqual([]);
      // app.request が投げる（Worker では未捕捉の例外になる）なら、決まった形の 500 を返していない
      expect(outcome.res, 'app.fetch から例外が漏れた').toBeDefined();
      expect(outcome.res!.status).toBe(500);
      expect(((await outcome.res!.json()) as { error: { code: string } }).error.code).toBe('internal');
    }
  });
});

describe('崩す: イベントの形の境界', () => {
  test.each([
    ['接頭辞だけの evt_', 'evt_'],
    ['末尾に改行', 'evt_FAKE1901\n'],
    ['- を含む', 'evt_FAKE-1901'],
    ['全角の英数字', 'evt_ＦＡＫＥ1901'],
  ])('id が %s なら 400', async (_, id) => {
    const raw = JSON.stringify({ id, type: 'invoice.paid', data: { object: {} } });
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await appWith({ 'invoice.paid': handler }).request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
      stripeEnv(),
    );
    expect(res.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });

  test('data が無くても、id と type があれば受け、handler には data.object を undefined で渡す', async () => {
    const id = newEventId();
    const raw = JSON.stringify({ id, type: 'invoice.paid' });
    const seen: StripeEvent[] = [];
    const res = await appWith({ 'invoice.paid': async (event) => void seen.push(event) }).request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
      stripeEnv(),
    );
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.data).toEqual({ object: undefined });
  });
});

describe('崩す: createApp に載る経路の揺れ（どれも処理も記録もしない）', () => {
  test.each([
    ['末尾のスラッシュ', 'POST', `${PATH}/`],
    ['大文字のパス', 'POST', '/api/billing/stripe/Webhook'],
    ['大文字の接頭辞', 'POST', '/API/billing/stripe/webhook'],
    ['二重のスラッシュ', 'POST', '/api/billing/stripe//webhook'],
    ['PUT', 'PUT', PATH],
    ['PATCH', 'PATCH', PATH],
    ['DELETE', 'DELETE', PATH],
  ])('%s は 404', async (_, method, path) => {
    const { id, raw } = eventRaw();
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await appWith({ 'invoice.paid': handler }).request(
      path,
      { method, headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
      stripeEnv(),
    );
    expect(res.status).toBe(404);
    expect(handler).not.toHaveBeenCalled();
    expect(await recorded(id)).toEqual([]);
  });

  test.each(['HEAD', 'OPTIONS'])('%s は 2xx にならず、処理も記録もしない', async (method) => {
    const handler = vi.fn<StripeEventHandler>(async () => {});
    const res = await appWith({ 'invoice.paid': handler }).request(PATH, { method }, stripeEnv());
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('崩す: 署名の hex の表記', () => {
  test('大文字の hex は通さない（Stripe は小文字で送り、文字列として比べる）', async () => {
    const payload = '{"id":"evt_FAKE1"}';
    const hex = await hmacSha256Hex(FAKE_STRIPE_WEBHOOK_SECRET, `${T}.${payload}`);
    expect(await verifyStripeSignature(payload, `t=${T},v1=${hex}`, FAKE_STRIPE_WEBHOOK_SECRET, NOW)).toBe(true);
    expect(
      await verifyStripeSignature(payload, `t=${T},v1=${hex.toUpperCase()}`, FAKE_STRIPE_WEBHOOK_SECRET, NOW),
    ).toBe(false);
  });
});

describe('崩す: linkStripeCustomer を同時に呼ぶ', () => {
  const AT = new Date('2026-12-03T01:02:03.456Z');

  test('同じ組織に別々の顧客を同時に結ぶと、片方だけ linked で、もう片方は organization_linked_elsewhere', async () => {
    const organization = await createOrganization();
    const [a, b] = [newCustomerId(), newCustomerId()];
    const results = await Promise.all([
      linkStripeCustomer(workerEnv, { organizationId: organization.id, customerId: a, at: AT }),
      linkStripeCustomer(workerEnv, { organizationId: organization.id, customerId: b, at: AT }),
    ]);
    expect([...results].sort()).toEqual(['linked', 'organization_linked_elsewhere']);
    const winner = results[0] === 'linked' ? a : b;
    const loser = winner === a ? b : a;
    expect(await stripeCustomerOf(workerEnv, organization.id)).toEqual({ customerId: winner, subscriptionId: null });
    expect(await organizationIdOfStripeCustomer(workerEnv, loser)).toBeNull();
  });

  test('同じ顧客を別々の組織に同時に結ぶと、片方だけ linked で、もう片方は customer_taken', async () => {
    const [first, second] = [await createOrganization(), await createOrganization()];
    const customer = newCustomerId();
    const results = await Promise.all([
      linkStripeCustomer(workerEnv, { organizationId: first.id, customerId: customer, at: AT }),
      linkStripeCustomer(workerEnv, { organizationId: second.id, customerId: customer, at: AT }),
    ]);
    expect([...results].sort()).toEqual(['customer_taken', 'linked']);
    const winner = results[0] === 'linked' ? first : second;
    const loser = winner === first ? second : first;
    expect(await organizationIdOfStripeCustomer(workerEnv, customer)).toBe(winner.id);
    expect(await stripeCustomerOf(workerEnv, loser.id)).toBeNull();
  });

  test('同じ組を同時に2回結ぶと、linked と already_linked', async () => {
    const organization = await createOrganization();
    const customer = newCustomerId();
    const results = await Promise.all([
      linkStripeCustomer(workerEnv, { organizationId: organization.id, customerId: customer, at: AT }),
      linkStripeCustomer(workerEnv, { organizationId: organization.id, customerId: customer, at: AT }),
    ]);
    expect([...results].sort()).toEqual(['already_linked', 'linked']);
  });
});

describe('崩す: client の path の正規化とレスポンスの読み方', () => {
  function client(fetcher: typeof fetch) {
    const c = stripeClient(stripeEnv(), fetcher);
    if (c === null) throw new Error('client が作られない');
    return c;
  }

  test.each([
    ['.. で /v1 の外へ出る', '/../evil'],
    ['%2e%2e で /v1 の外へ出る', '/%2e%2e/evil'],
    ['.%2E で /v1 の外へ出る', '/.%2E/evil'],
  ])('%s path は送らずに status 0 の StripeApiError', async (_, path) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
    const err = await client(fetcher)
      .request('GET', path)
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(StripeApiError);
    expect((err as StripeApiError).status).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  test('2xx でも本文が JSON でなければ StripeApiError（status は 2xx のまま、本文を message に入れない）', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(`<html>${CUSTOMER_EMAIL}</html>`, { status: 200 }));
    const err = await client(fetcher)
      .request('GET', '/customers')
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(StripeApiError);
    expect((err as StripeApiError).status).toBe(200);
    expect((err as StripeApiError).message).not.toContain(CUSTOMER_EMAIL);
  });
});

describe('崩す: フラグと Price の値の揺れ', () => {
  test('フラグが文字列でなく真偽値の true（vars に JSON の true を書いた）ならオフで、webhook は 404', async () => {
    const env = { ...stripeEnv(), STRIPE_BILLING_ENABLED: true } as unknown as Env;
    expect(stripeBillingEnabled(env)).toBe(false);
    expect(stripeClient(env, vi.fn<typeof fetch>())).toBeNull();
    const { raw } = eventRaw();
    const res = await appWith().request(
      PATH,
      { method: 'POST', headers: { 'Stripe-Signature': await stripeSignature(raw, T) }, body: raw },
      env,
    );
    expect(res.status).toBe(404);
  });

  test('Object.prototype に Price のキーが足されても、STRIPE_PRICES に無ければ null', () => {
    const proto = Object.prototype as unknown as Record<string, unknown>;
    proto['team:monthly'] = 'price_FAKEpolluted';
    try {
      expect(stripePriceId(stripeEnv({ STRIPE_PRICES: '{}' }), 'team', 'monthly')).toBeNull();
    } finally {
      delete proto['team:monthly'];
    }
  });
});
