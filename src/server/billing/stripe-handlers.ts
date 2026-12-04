// Stripe の webhook のイベントの処理（Issue #1902）。入れ物。
// 受ける type は checkout.session.completed、customer.subscription.created、customer.subscription.updated
import type { StripeEventHandler } from './stripe-webhook.ts';

export function stripeEventHandlers(): Record<string, StripeEventHandler> {
  const unimplemented: StripeEventHandler = async () => {
    throw new Error('未実装');
  };
  return {
    'checkout.session.completed': unimplemented,
    'customer.subscription.created': unimplemented,
    'customer.subscription.updated': unimplemented,
  };
}
