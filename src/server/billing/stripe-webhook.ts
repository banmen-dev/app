// Stripe の webhook の受け口（POST /api/billing/stripe/webhook、Issue #1901）。
// Stripe は Cookie もトークンも Origin も送らないので、操作の定義の外に直に書く（POST /api/client-errors と同じ例外。
// docs/development.md の「操作の定義」）。守りは署名（Stripe-Signature）。セッションも読まない。
// 検査の順は フラグ（オフなら 404）→ シークレット（無ければ 503）→ 本文を読む（256KiB まで、超えたら 413）→ 署名（400）→
// 本文の形（400）→ 処理済みの ID なら 200 → 処理 → 記録 → 200。処理を持たない type は記録だけして（is_handled = 0）200 を返し、
// 後から処理を足した type は、その ID の再送で処理し直す。Content-Type は見ない（署名が本文を守る）。
// 処理が投げたら記録せず 500 にする（Stripe が再送する）。処理が deferred を返したら（運用者が設定や組織を直せば反映できるが、
// 今は反映できない）、記録だけして（is_handled = 0）200 を返し、直した後に Stripe のダッシュボードから同じ ID を再送すると処理し直す。同じ ID を同時に2回受けると処理が2回走りうるので、処理は何度走っても結果が同じになるように書く。
// ログは1行の JSON で、イベント ID、type、組織 ID までにする（本文、顧客のメール、署名、キーを出さない）
import { Hono } from 'hono';
import type { AppEnv } from '../app-env.ts';
import { ApiError } from '../errors.ts';
import { markStripeEventHandled, recordStripeEvent, stripeEventState } from '../db/index.ts';
import { readBodyText } from '../operations/guards.ts';
import { stripeBillingEnabled, stripeSecret } from './stripe-config.ts';
import { verifyStripeSignature } from './stripe-signature.ts';

export type StripeEvent = { id: string; type: string; data: { object: unknown }; created?: number };

// deferred は、今は反映できないが運用者が直せば反映できる（記録だけして、再送で処理し直す）。void は処理を終えた
export type StripeEventHandler = (event: StripeEvent, env: Env) => Promise<void | 'deferred'>;

export type StripeWebhookOptions = {
  handlers?: Partial<Record<string, StripeEventHandler>>;
  now?: () => Date;
};

export const STRIPE_WEBHOOK_MAX_BODY_BYTES = 256 * 1024;
// イベントの ID と type の長さの上限（stripe_events の CHECK と同じ）
export const STRIPE_EVENT_FIELD_MAX_LENGTH = 255;

export function stripeWebhookRoutes(options: StripeWebhookOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const handlers = options.handlers ?? {};
  const now = options.now ?? (() => new Date());

  app.post('/webhook', async (c) => {
    // フラグがオフなら、受け口が無いのと同じ（シークレットも署名も見ない）
    if (!stripeBillingEnabled(c.env)) throw new ApiError(404, 'not_found');
    // 空の鍵は Web Crypto が例外を投げるので、検証の前に断る
    const secret = stripeSecret(c.env, 'STRIPE_WEBHOOK_SECRET');
    if (secret === undefined) throw new ApiError(503, 'unavailable');

    // 署名は届いたバイト列に付くので、先頭の BOM も捨てずに残す
    const raw = await readBodyText(c, STRIPE_WEBHOOK_MAX_BODY_BYTES, { keepBom: true });
    const at = now();
    if (!(await verifyStripeSignature(raw, c.req.header('Stripe-Signature'), secret, at))) {
      throw new ApiError(400, 'invalid_input');
    }
    const event = parseEvent(raw);
    if (event === undefined) throw new ApiError(400, 'invalid_input');

    const handler = Object.hasOwn(handlers, event.type) ? handlers[event.type] : undefined;
    // 処理を終えた ID は飛ばす。記録だけした ID（そのときは処理を持たない type だったか、処理が deferred を返した）は、今は処理があれば処理し直す
    const state = await stripeEventState(c.env, event.id);
    if (state === 'handled' || (state === 'ignored' && handler === undefined)) {
      logEvent(c.get('requestId'), 'duplicate', event);
      return c.json({ received: true });
    }
    // 処理が投げたものは何でも（ApiError も Error でない値も）決まった形の 500 にし、記録しない（Stripe の再送で処理し直す）。
    // 投げた値の中身（顧客のメールなどを含みうる）はログに出さない
    let outcome: void | 'deferred' = undefined;
    if (handler !== undefined) {
      try {
        outcome = await handler(event, c.env);
      } catch (error) {
        console.error(
          JSON.stringify({
            level: 'error',
            source: 'stripe_webhook',
            requestId: c.get('requestId'),
            result: 'failed',
            eventId: event.id,
            type: event.type,
            errorName: safeErrorName(error),
          }),
        );
        // 決まった文言の Error を投げ直し、app.onError に 500 の internal を返させる（ApiError は 500 を持たない）
        // eslint-disable-next-line preserve-caught-error -- 投げた値は顧客のメールなどを含みうるので、cause にも渡さない
        throw new Error('Stripe の webhook の処理が失敗した');
      }
    }
    const handled = handler !== undefined && outcome !== 'deferred';
    if (state === 'ignored') {
      if (handled) await markStripeEventHandled(c.env, event.id);
    } else await recordStripeEvent(c.env, { id: event.id, type: event.type, at, handled });
    logEvent(c.get('requestId'), handler === undefined ? 'ignored' : handled ? 'handled' : 'deferred', event);
    return c.json({ received: true });
  });

  return app;
}

function parseEvent(raw: string): StripeEvent | undefined {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const { id, type, data, created } = body as Record<string, unknown>;
  if (
    typeof id !== 'string' ||
    id.length > STRIPE_EVENT_FIELD_MAX_LENGTH ||
    !/^evt_[A-Za-z0-9_]+$/.test(id) ||
    typeof type !== 'string' ||
    type === '' ||
    type.length > STRIPE_EVENT_FIELD_MAX_LENGTH
  )
    return undefined;
  const object = typeof data === 'object' && data !== null && 'object' in data ? data.object : undefined;
  return {
    id,
    type,
    data: { object },
    ...(typeof created === 'number' ? { created } : {}),
  };
}

function logEvent(
  requestId: string,
  result: 'handled' | 'ignored' | 'deferred' | 'duplicate',
  event: StripeEvent,
): void {
  console.info(
    JSON.stringify({
      level: 'info',
      source: 'stripe_webhook',
      requestId,
      result,
      eventId: event.id,
      type: event.type,
      organizationId: organizationIdOf(event),
    }),
  );
}

// 組織の ID は、Checkout の client_reference_id か metadata.organization_id に入れてもらう値。UUID の形のときだけログに出す
export function isOrganizationId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

function organizationIdOf(event: StripeEvent): string | null {
  const object = event.data.object;
  if (typeof object !== 'object' || object === null) return null;
  const metadata = 'metadata' in object ? object.metadata : undefined;
  const fromMetadata =
    typeof metadata === 'object' && metadata !== null && 'organization_id' in metadata
      ? metadata.organization_id
      : undefined;
  if (isOrganizationId(fromMetadata)) return fromMetadata;
  const reference = 'client_reference_id' in object ? object.client_reference_id : undefined;
  return isOrganizationId(reference) ? reference : null;
}

const SAFE_ERROR_NAMES = new Set(['Error', 'TypeError', 'RangeError', 'ApiError', 'StripeApiError']);

function safeErrorName(error: unknown): string {
  return error instanceof Error && SAFE_ERROR_NAMES.has(error.name) ? error.name : 'UnknownError';
}
