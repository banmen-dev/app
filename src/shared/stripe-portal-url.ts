// Stripe のカスタマーポータルの URL として受け入れる値（Issue #1903）。サーバーは Stripe の応答の url を、画面は応答の url を、
// この形のものだけ通す（https://billing.stripe.com/ で始まるもの）
export const STRIPE_PORTAL_URL_PREFIX = 'https://billing.stripe.com/';

export function isStripePortalUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(STRIPE_PORTAL_URL_PREFIX);
}
