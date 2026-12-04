// Stripe Checkout の作成（POST /v1/checkout/sessions。Issue #1902）。サブスクリプションのモードで、移る先の URL を返す。
// 支払いが済むまで契約は書かない（反映は webhook。stripe-handlers.ts）。組織は client_reference_id と metadata に組織の ID を入れて結ぶ。
// Stripe の失敗と、返った URL が Checkout の形でないときは、503 の unavailable（本文、キー、メールはログにも応答にも出さない）
import { isStripeCheckoutUrl } from '../../shared/stripe-checkout-url.ts';
import { ApiError } from '../errors.ts';
import { stripeClient, StripeApiError } from './stripe-client.ts';
import { stripePriceId, type StripeInterval, type StripePlan } from './stripe-config.ts';

export type CheckoutSessionRequest = {
  organizationId: string;
  slug: string;
  // 画面からは small と pro も届く。Price の対応が無いので 503 にする
  plan: StripePlan | 'small' | 'pro';
  interval: StripeInterval;
  // 戻り先。組織の管理者は組織の管理の画面、請求管理者は請求の画面
  returnTo: 'admin' | 'billing';
  // 結ばれた Stripe の顧客（cus_）。無ければ送らず、Checkout が作る
  customerId: string | null;
  at: Date;
};

export async function createCheckoutSessionUrl(
  env: Env,
  fetcher: typeof fetch,
  request: CheckoutSessionRequest,
): Promise<string> {
  const client = stripeClient(env, fetcher);
  if (client === null) throw new ApiError(503, 'unavailable');
  const price =
    request.plan === 'team' || request.plan === 'business' ? stripePriceId(env, request.plan, request.interval) : null;
  if (price === null) throw new ApiError(503, 'unavailable');

  const origin = new URL(env.PUBLIC_ORIGIN).origin;
  const returnPath = request.returnTo === 'admin' ? `/${request.slug}/admin` : '/auth/billing';
  const params: Record<string, string> = {
    mode: 'subscription',
    'line_items[0][price]': price,
    'line_items[0][quantity]': '1',
    client_reference_id: request.organizationId,
    'subscription_data[metadata][organization_id]': request.organizationId,
    'metadata[organization_id]': request.organizationId,
    success_url: `${origin}${returnPath}?checkout=success`,
    cancel_url: `${origin}${returnPath}?checkout=cancel`,
  };
  if (request.customerId !== null) params.customer = request.customerId;
  // 同じ組織、プラン、周期で同じ分のうちの押し直しは、Stripe が同じ Checkout を返す（UTC の分まで）
  const idempotencyKey = `checkout:${request.organizationId}:${request.plan}:${request.interval}:${request.at.toISOString().slice(0, 16)}`;

  let session: unknown;
  try {
    session = await client.request<unknown>('POST', '/checkout/sessions', params, { idempotencyKey });
  } catch (error) {
    // ログは組織の ID と status、type、code だけ（Stripe が返した文言と本文は出さない）
    const failure = error instanceof StripeApiError ? error : null;
    console.error(
      JSON.stringify({
        level: 'error',
        source: 'stripe_checkout',
        organizationId: request.organizationId,
        result: 'stripe_failed',
        status: failure?.status ?? null,
        type: failure?.type ?? null,
        code: failure?.code ?? null,
      }),
    );
    throw new ApiError(503, 'unavailable');
  }
  const url = typeof session === 'object' && session !== null && 'url' in session ? session.url : undefined;
  if (!isStripeCheckoutUrl(url)) {
    console.error(
      JSON.stringify({
        level: 'error',
        source: 'stripe_checkout',
        organizationId: request.organizationId,
        result: 'invalid_url',
      }),
    );
    throw new ApiError(503, 'unavailable');
  }
  return url;
}
