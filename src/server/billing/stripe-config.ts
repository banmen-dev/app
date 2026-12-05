// Stripe の請求のフラグと Price の対応（Issue #1901）。
// STRIPE_BILLING_ENABLED は "true" のときだけオン（空、"TRUE"、"1"、未設定はオフ）。ベータの間も本番もオフのまま置く。
// STRIPE_PRICES は wrangler.jsonc の vars の JSON の文字列。シークレットではないので vars に置く（Price の ID は公開してよい）。
// 型はリテラルなので unknown に受けて読む。シークレット（キーと webhook の署名の鍵）は Env の型に無いので、`'X' in env` で読む
export type StripePlan = 'small' | 'team' | 'business' | 'pro';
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

const STRIPE_PLANS: readonly StripePlan[] = ['small', 'team', 'business', 'pro'];
const STRIPE_INTERVALS: readonly StripeInterval[] = ['monthly', 'yearly'];

// Price の ID から `<plan>:<interval>` を逆に引く（Issue #1902）。引くのは STRIPE_PRICES の定額プラン（スモール、チーム、ビジネス、プロ）と周期の8つのキーだけ。
// 知らないキー、price_ で始まらない値は引かない。同じ Price が2つのキーにあれば、どちらとも決められないので null。
// フラグがオフでも引く（反映するかは呼び出し側が決める）
export function stripePlanOfPrice(env: Env, priceId: string): { plan: StripePlan; interval: StripeInterval } | null {
  const matches: Array<{ plan: StripePlan; interval: StripeInterval }> = [];
  for (const plan of STRIPE_PLANS) {
    for (const interval of STRIPE_INTERVALS) {
      if (stripePriceId(env, plan, interval) === priceId) matches.push({ plan, interval });
    }
  }
  return matches.length === 1 ? matches[0]! : null;
}

// 画面がプランの変更を Stripe Checkout で行うか（Issue #1902）。フラグがオンで、シークレットのキーと webhook の署名の鍵があり、
// 定額プランの月払いと年払いの8つの Price がすべてあるとき true。署名の鍵が無いと、払った結果を webhook で受けられず
// 契約に反映されないので、Checkout を出さない
export function stripeCheckoutEnabled(env: Env): boolean {
  if (!stripeBillingEnabled(env)) return false;
  if (stripeSecret(env, 'STRIPE_SECRET_KEY') === undefined) return false;
  if (stripeSecret(env, 'STRIPE_WEBHOOK_SECRET') === undefined) return false;
  return STRIPE_PLANS.every((plan) =>
    STRIPE_INTERVALS.every((interval) => stripePriceId(env, plan, interval) !== null),
  );
}

const STRIPE_PORTAL_CONFIGURATION = /^bpc_[A-Za-z0-9]+$/;

// 組織の管理者に開くカスタマーポータルの設定（プランと支払いの周期の変更、支払い方法の更新）の ID（Issue #1903）。
// STRIPE_PORTAL_ADMIN_CONFIGURATION が /^bpc_[A-Za-z0-9]+$/ に合えば返し、ほかは null（組織の管理者の入口を出さない）
export function stripePortalAdminConfiguration(env: Env): string | null {
  // Wrangler の型は設定の既定値をリテラル型（""）にするが、動作時の値は版ごとの設定を受け取る。未設定の env も読めるよう unknown に受ける
  const configured: unknown = env.STRIPE_PORTAL_ADMIN_CONFIGURATION;
  return typeof configured === 'string' && STRIPE_PORTAL_CONFIGURATION.test(configured) ? configured : null;
}
