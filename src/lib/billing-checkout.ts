// プランの変更を Stripe Checkout で行うときの、画面の呼び分けの判定（Issue #1902）。
// PlanSetting、AdminPlanDialog、請求の画面（/auth/billing）が使う
import { isStripeCheckoutUrl } from '../shared/stripe-checkout-url.ts';
import type { ApiResult } from './api.ts';
import { isUnauthenticated } from './login-redirect.ts';

// Checkout の作成を送った結果。redirect は移る先（Stripe の Checkout の URL）。close は閉じて読み直す、stay は開いたまま失敗を出す
export type CheckoutStartResult =
  | { redirect: string }
  | {
      close: 'subscription_exists' | 'custom_contract' | 'state_changed' | 'unavailable' | 'unauthenticated';
    }
  | { stay: 'failed' | 'rate_limited' };

function conflictReasonOf(details: unknown): unknown {
  return typeof details === 'object' && details !== null && 'reason' in details ? details.reason : undefined;
}

export function checkoutStartResultOf(result: ApiResult<{ url: string }>): CheckoutStartResult {
  if (result.ok) return isStripeCheckoutUrl(result.data.url) ? { redirect: result.data.url } : { stay: 'failed' };
  if (isUnauthenticated(result)) return { close: 'unauthenticated' };
  if (result.status === 409) {
    const reason = conflictReasonOf(result.error?.details);
    if (reason === 'subscription_exists') return { close: 'subscription_exists' };
    if (reason === 'custom_contract') return { close: 'custom_contract' };
    // 自分用の組織、理由の無い 409、知らない理由。読み直した状態を見てもらう
    return { close: 'state_changed' };
  }
  // 管理者でなくなった、組織に入れなくなった、組織が停止された、請求が止まっている
  if (result.status === 404 || result.status === 403) return { close: 'unavailable' };
  // Checkout はまだ何も書いていないので、5xx、通信の切れ、回数の上限（429）も開いたまま失敗を出して、もう一度試せる。
  // 回数の上限は、すぐに押し直しても通らないので、待つように出す
  if (result.status === 429) return { stay: 'rate_limited' };
  return { stay: 'failed' };
}

// Checkout から戻った URL の ?checkout= の値。success と cancel のほかは null
export function checkoutReturnOf(search: string | URLSearchParams): 'success' | 'cancel' | null {
  const value = (typeof search === 'string' ? new URLSearchParams(search) : search).get('checkout');
  return value === 'success' || value === 'cancel' ? value : null;
}
