// Stripe のカスタマーポータルのセッションの作成（POST /v1/billing_portal/sessions。Issue #1903）。
// 戻り先は PUBLIC_ORIGIN から作り、入力から受け取らない。configuration は null でなければ送る。
// client が作れない、Stripe の失敗、返った URL がポータルの形でないときは 503 の unavailable（本文、キー、メール、URL はログにも応答にも出さない）
import { isStripePortalUrl } from '../../shared/stripe-portal-url.ts';
import { ApiError } from '../errors.ts';
import { stripeClient, StripeApiError } from './stripe-client.ts';

export type PortalSessionRequest = {
  organizationId: string;
  slug: string;
  // 結ばれた Stripe の顧客（cus_）
  customerId: string;
  // 戻り先。admin は `${origin}/${slug}/admin`、billing は `${origin}/auth/billing`
  returnTo: 'admin' | 'billing';
  // ポータルの設定（bpc_）の ID。null なら送らない（アカウントの既定の設定）
  configuration: string | null;
};

export async function createPortalSessionUrl(
  env: Env,
  fetcher: typeof fetch,
  request: PortalSessionRequest,
): Promise<string> {
  const client = stripeClient(env, fetcher);
  if (client === null) throw new ApiError(503, 'unavailable');

  const origin = new URL(env.PUBLIC_ORIGIN).origin;
  const returnPath = request.returnTo === 'admin' ? `/${request.slug}/admin` : '/auth/billing';
  const params: Record<string, string> = { customer: request.customerId, return_url: `${origin}${returnPath}` };
  if (request.configuration !== null) params.configuration = request.configuration;

  let session: unknown;
  try {
    // ポータルのセッションは契約も支払いも書かず、押し直しで2つ作っても害が無いので、Idempotency-Key は付けない
    session = await client.request<unknown>('POST', '/billing_portal/sessions', params);
  } catch (error) {
    // ログは組織の ID、status、type、code、断られた引数名（param）だけ（Stripe が返した文言と本文は出さない）
    const failure = error instanceof StripeApiError ? error : null;
    console.error(
      JSON.stringify({
        level: 'error',
        source: 'stripe_portal',
        organizationId: request.organizationId,
        result: 'stripe_failed',
        status: failure?.status ?? null,
        type: failure?.type ?? null,
        code: failure?.code ?? null,
        param: failure?.param ?? null,
      }),
    );
    throw new ApiError(503, 'unavailable');
  }
  const url = typeof session === 'object' && session !== null && 'url' in session ? session.url : undefined;
  if (!isStripePortalUrl(url)) {
    console.error(
      JSON.stringify({
        level: 'error',
        source: 'stripe_portal',
        organizationId: request.organizationId,
        result: 'invalid_url',
      }),
    );
    throw new ApiError(503, 'unavailable');
  }
  return url;
}
