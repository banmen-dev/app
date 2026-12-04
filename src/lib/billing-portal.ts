// Stripe のカスタマーポータルを開く操作（billing-portal-start、organization-portal-start）を送った結果の判定（Issue #1903）
import type { ApiResult } from './api.ts';

export type PortalStartResult =
  { redirect: string } | { error: 'unavailable' | 'unauthenticated' | 'state_changed' | 'failed' | 'rate_limited' };

export function portalStartResultOf(result: ApiResult<{ url: string }>): PortalStartResult {
  void result;
  throw new Error('未実装');
}
