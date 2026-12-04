// プランの変更を Stripe Checkout で行うときの、画面の呼び分けの判定（Issue #1902）。入れ物。
// PlanSetting、AdminPlanDialog、請求の画面（/auth/billing）が使う
import type { ApiResult } from './api.ts';

// Checkout の作成を送った結果。redirect は移る先（Stripe の Checkout の URL）。close は閉じて読み直す、stay は開いたまま失敗を出す
export type CheckoutStartResult =
  | { redirect: string }
  | {
      close: 'subscription_exists' | 'custom_contract' | 'state_changed' | 'unavailable' | 'unauthenticated';
    }
  | { stay: 'failed' };

export function checkoutStartResultOf(result: ApiResult<{ url: string }>): CheckoutStartResult {
  void result;
  throw new Error('未実装');
}

// Checkout から戻った URL の ?checkout= の値。success と cancel のほかは null
export function checkoutReturnOf(search: string | URLSearchParams): 'success' | 'cancel' | null {
  void search;
  throw new Error('未実装');
}
