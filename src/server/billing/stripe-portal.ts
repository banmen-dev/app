// Stripe のカスタマーポータルのセッションの作成（POST /v1/billing_portal/sessions。Issue #1903）。
// 戻り先は PUBLIC_ORIGIN から作り、入力から受け取らない。configuration は null でなければ送る。
// client が作れない、Stripe の失敗、返った URL がポータルの形でないときは 503 の unavailable（本文、キー、メール、URL はログにも応答にも出さない）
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
  void env;
  void fetcher;
  void request;
  throw new Error('未実装');
}
