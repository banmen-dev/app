// Stripe の請求のフラグと Price の対応（Issue #1901）。
// STRIPE_BILLING_ENABLED は "true" のときだけオン（空、"TRUE"、"1"、未設定はオフ）。ベータの間も本番もオフのまま置く。
// STRIPE_PRICES は wrangler.jsonc の vars の JSON の文字列。シークレットではないので vars に置く（Price の ID は公開してよい）。
// 型はリテラルなので unknown に受けて読む。シークレット（キーと webhook の署名の鍵）は Env の型に無いので、`'X' in env` で読む
export type StripePlan = 'team' | 'business';
export type StripeInterval = 'monthly' | 'yearly';

export function stripeBillingEnabled(env: Env): boolean {
  // Wrangler の型は設定の既定値をリテラル型（"false"）にするが、動作時の値は版ごとの設定を受け取る
  const flag: unknown = env.STRIPE_BILLING_ENABLED;
  return flag === 'true';
}

// `<plan>:<interval>` に対応する Price の ID。設定が無い、JSON でない、形が合わないときは null（例外にしない）
export function stripePriceId(env: Env, plan: StripePlan, interval: StripeInterval): string | null {
  const raw: unknown = env.STRIPE_PRICES;
  if (typeof raw !== 'string' || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const key = `${plan}:${interval}`;
  // プロトタイプの名前（__proto__ など）を値にしない
  if (!Object.hasOwn(parsed, key)) return null;
  const price = (parsed as Record<string, unknown>)[key];
  return typeof price === 'string' && price.startsWith('price_') && price.length > 'price_'.length ? price : null;
}

// シークレットの読み出し（空と未設定は undefined）
export function stripeSecret(env: Env, name: 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET'): string | undefined {
  const value: unknown = name in env ? (env as unknown as Record<string, unknown>)[name] : undefined;
  // `echo ... | wrangler secret put` で末尾に改行が付いた値も使えるよう、前後の空白を除く。空白だけの値は未設定と同じ
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

// Price の ID から `<plan>:<interval>` を逆に引く（Issue #1902）。入れ物
export function stripePlanOfPrice(env: Env, priceId: string): { plan: StripePlan; interval: StripeInterval } | null {
  void env;
  void priceId;
  throw new Error('未実装');
}

// 画面がプランの変更を Stripe Checkout で行うか（Issue #1902）。入れ物
export function stripeCheckoutEnabled(env: Env): boolean {
  void env;
  throw new Error('未実装');
}
