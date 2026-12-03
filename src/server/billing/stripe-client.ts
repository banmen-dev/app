// Stripe の API を呼ぶ薄い client（Issue #1901）。fetcher を差し替えられる（テストと、本番では fetch）。
// フラグがオフかキーが空なら client を作らない（null）ので、オフの間は Stripe に一切つながらない。
// 例外の message にはキー、本文、Stripe が返した文言を入れない（status、type、code だけを持つ）
import { stripeBillingEnabled, stripeSecret } from './stripe-config.ts';

export type StripeMethod = 'GET' | 'POST' | 'DELETE';

export type StripeClient = {
  request<T>(
    method: StripeMethod,
    path: string,
    params?: Record<string, string>,
    options?: { idempotencyKey?: string },
  ): Promise<T>;
};

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

export class StripeApiError extends Error {
  // HTTP の status。fetch 自体が失敗したときは 0
  readonly status: number;
  // Stripe のエラーの type（card_error など）と code（card_declined など）。読めなければ null
  readonly type: string | null;
  readonly code: string | null;

  constructor(status: number, type: string | null, code: string | null) {
    super(`stripe api error (status ${status})`);
    this.name = 'StripeApiError';
    this.status = status;
    this.type = type;
    this.code = code;
  }
}

export function stripeClient(
  env: Env,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): StripeClient | null {
  if (!stripeBillingEnabled(env)) return null;
  const key = stripeSecret(env, 'STRIPE_SECRET_KEY');
  if (key === undefined) return null;

  return {
    async request<T>(
      method: StripeMethod,
      path: string,
      params: Record<string, string> = {},
      options: { idempotencyKey?: string } = {},
    ): Promise<T> {
      const form = new URLSearchParams(params).toString();
      // path は呼び出し側が決める固定の文字列。先頭の / が無い値も、// や @ で送り先を変えられないよう、
      // 基底の URL の後ろに文字列としてつなぎ、組み立てた URL の送り先が api.stripe.com でなければ送らない
      const target = new URL(`${STRIPE_API_BASE}${path.startsWith('/') ? '' : '/'}${path}`);
      if (target.origin !== 'https://api.stripe.com' || !target.pathname.startsWith('/v1/')) {
        throw new StripeApiError(0, null, null);
      }
      if (method !== 'POST' && form !== '') target.search = form;

      const headers = new Headers({ Authorization: `Bearer ${key}` });
      if (method === 'POST') headers.set('Content-Type', 'application/x-www-form-urlencoded');
      if (options.idempotencyKey !== undefined) headers.set('Idempotency-Key', options.idempotencyKey);

      let response: Response;
      try {
        response = await fetcher(target.toString(), {
          method,
          headers,
          redirect: 'manual',
          ...(method === 'POST' ? { body: form } : {}),
        });
      } catch {
        // 元の例外の文言にはキーや宛先が混ざりうるので捨てる
        throw new StripeApiError(0, null, null);
      }
      if (!response.ok) {
        const { type, code } = await errorFields(response);
        throw new StripeApiError(response.status, type, code);
      }
      try {
        return (await response.json()) as T;
      } catch {
        throw new StripeApiError(response.status, null, null);
      }
    },
  };
}

// `{"error":{"type":"...","code":"..."}}` から type と code だけを取る。文字列でなければ null
async function errorFields(response: Response): Promise<{ type: string | null; code: string | null }> {
  try {
    const body: unknown = await response.json();
    const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    if (typeof error !== 'object' || error === null) return { type: null, code: null };
    const type = 'type' in error && typeof error.type === 'string' ? error.type : null;
    const code = 'code' in error && typeof error.code === 'string' ? error.code : null;
    return { type, code };
  } catch {
    return { type: null, code: null };
  }
}
