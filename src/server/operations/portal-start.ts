// Stripe のカスタマーポータルを開く共通の処理（organization-portal-start と billing-portal-start。Issue #1903）
export async function startPortal(
  env: Env,
  fetcher: typeof fetch,
  input: { slug: string },
  writer: { kind: 'admin'; organizationId: string } | { kind: 'billing'; accountId: string },
): Promise<{ url: string }> {
  void env;
  void fetcher;
  void input;
  void writer;
  throw new Error('未実装');
}
