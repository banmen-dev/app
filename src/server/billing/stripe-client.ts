// Stripe の API を呼ぶ薄い client（Issue #1901）。fetcher を差し替えられる（テストと、本番では fetch）。
// フラグがオフかキーが空なら client を作らない（null）ので、オフの間は Stripe に一切つながらない。
// 例外の message にはキー、本文、Stripe が返した文言を入れない（status、type、code、断られた引数名だけを持つ）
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
// Stripe の応答を待つ上限。外への通信は時間切れを持つ決まり（取り込み元、ログインの手段と同じ10秒）
export const STRIPE_REQUEST_TIMEOUT_MS = 10_000;
// path に許す形。Stripe の API の path と ID は英数字と _ と / だけでできている
const STRIPE_PATH = /^\/?[A-Za-z0-9_/]+$/;
// Stripe が断った引数名（param）に許す形。引数名は英数字と _、[、]、. だけでできている（line_items[0][price] など）。
// 外から来た文字列をそのままログに流さないよう、形の合わない値と長すぎる値は捨てる
const STRIPE_PARAM = /^[A-Za-z0-9_.[\]]{1,100}$/;

export class StripeApiError extends Error {
  // HTTP の status。fetch 自体が失敗したときは 0
  readonly status: number;
  // Stripe のエラーの type（card_error など）と code（card_declined など）。読めなければ null
  readonly type: string | null;
  readonly code: string | null;
  // Stripe が断った引数名（payment_method_types など）。値は含まない。読めないか形が合わなければ null
  readonly param: string | null;

  constructor(status: number, type: string | null, code: string | null, param: string | null = null) {
    super(`stripe api error (status ${status})`);
    this.name = 'StripeApiError';
    this.status = status;
    this.type = type;
    this.code = code;
    this.param = param;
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
      // path は呼び出し側が決める固定の文字列か、形を確かめた Stripe の ID をつないだもの。クエリ、断片、% の符号、. を含む値は
      // 送らない（ID に紛れた値で /v1 の中の別の口を指させない）。先頭の / が無い値も、// や @ で送り先を変えられないよう、
      // 基底の URL の後ろに文字列としてつなぎ、組み立てた URL の送り先が api.stripe.com でなければ送らない
      // 許す文字（英数字、_、/）だけで確かめる。拒む文字を並べると、URL のパーサーが取り除くタブや改行を挟んだ .. がすり抜ける
      if (!STRIPE_PATH.test(path)) throw new StripeApiError(0, null, null);
      const target = new URL(`${STRIPE_API_BASE}${path.startsWith('/') ? '' : '/'}${path}`);
      if (target.origin !== 'https://api.stripe.com' || !target.pathname.startsWith('/v1/')) {
        throw new StripeApiError(0, null, null);
      }
      if (method !== 'POST' && form !== '') target.search = form;

      // API の版（Stripe-Version）は送らず、Stripe のアカウントの既定の版に従う。版を上げるときは、テストモードで
      // 応答の形を確かめてからダッシュボードで上げる（docs/operations.md の「Stripe」）
      let response: Response;
      try {
        // キーや Idempotency-Key に改行などヘッダーに置けない文字があると Headers が投げるので、送る失敗と同じ扱いにする
        const headers = new Headers({ Authorization: `Bearer ${key}` });
        if (method === 'POST') headers.set('Content-Type', 'application/x-www-form-urlencoded');
        if (options.idempotencyKey !== undefined) headers.set('Idempotency-Key', options.idempotencyKey);
        response = await fetcher(target.toString(), {
          method,
          headers,
          redirect: 'manual',
          signal: AbortSignal.timeout(STRIPE_REQUEST_TIMEOUT_MS),
          ...(method === 'POST' ? { body: form } : {}),
        });
      } catch {
        // 元の例外の文言にはキーや宛先が混ざりうるので捨てる。時間切れもここに来る
        throw new StripeApiError(0, null, null);
      }
      if (!response.ok) {
        const { type, code, param } = await errorFields(response);
        throw new StripeApiError(response.status, type, code, param);
      }
      try {
        return (await response.json()) as T;
      } catch {
        throw new StripeApiError(response.status, null, null);
      }
    },
  };
}

type ErrorFields = { type: string | null; code: string | null; param: string | null };
const noFields = (): ErrorFields => ({ type: null, code: null, param: null });

// `{"error":{"type":"...","code":"...","param":"..."}}` から type、code、param だけを取る。文字列でなければ null。
// param は STRIPE_PARAM の形のときだけ持つ（message は文言に値が混ざりうるので読まない）
async function errorFields(response: Response): Promise<ErrorFields> {
  try {
    const body: unknown = await response.json();
    const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    if (typeof error !== 'object' || error === null) return noFields();
    const type = 'type' in error && typeof error.type === 'string' ? error.type : null;
    const code = 'code' in error && typeof error.code === 'string' ? error.code : null;
    const param =
      'param' in error && typeof error.param === 'string' && STRIPE_PARAM.test(error.param) ? error.param : null;
    return { type, code, param };
  } catch {
    return noFields();
  }
}
