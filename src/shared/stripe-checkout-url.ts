// Stripe Checkout の URL として受け入れる値（Issue #1902）。サーバーは Stripe の応答の url を、画面は応答の url を、
// この形のものだけ通す（https://checkout.stripe.com/ で始まるもの。ホスト名を偽る値、http、相対の値は通さない）
export const STRIPE_CHECKOUT_URL_PREFIX = 'https://checkout.stripe.com/';

export function isStripeCheckoutUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(STRIPE_CHECKOUT_URL_PREFIX);
}
