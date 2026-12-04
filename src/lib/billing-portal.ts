// Stripe のカスタマーポータルを開く操作（billing-portal-start、organization-portal-start）を送った結果の判定（Issue #1903）。
// 請求の画面（/auth/billing）と組織の管理のプランの節（PlanSetting）が使う
import { isStripePortalUrl } from '../shared/stripe-portal-url.ts';
import type { ApiResult } from './api.ts';
import { isUnauthenticated } from './login-redirect.ts';

// redirect は移る先（Stripe のカスタマーポータルの URL）。error は移らずに伝える理由:
// unavailable は担当や管理者でなくなったか、請求が止まっているか、組織が停止している（404、403）、
// state_changed は顧客かサブスクリプションが無い（409。読み直した状態を見てもらう）、
// rate_limited は回数の上限（429）、failed はそのほか（Stripe の失敗、通信の切れ、応答の URL の形が違う）
export type PortalStartResult =
  { redirect: string } | { error: 'unavailable' | 'unauthenticated' | 'state_changed' | 'failed' | 'rate_limited' };

export function portalStartResultOf(result: ApiResult<{ url: string }>): PortalStartResult {
  if (result.ok) return isStripePortalUrl(result.data.url) ? { redirect: result.data.url } : { error: 'failed' };
  if (isUnauthenticated(result)) return { error: 'unauthenticated' };
  if (result.status === 409) return { error: 'state_changed' };
  if (result.status === 404 || result.status === 403) return { error: 'unavailable' };
  if (result.status === 429) return { error: 'rate_limited' };
  return { error: 'failed' };
}
