// 組織の管理者のプランの変更（AdminPlanDialog.svelte）の、開いたときの選択と送った結果の振り分け。
// ダイアログの状態から切り離し、コンポーネントのテストを持たない分をここで固定する（admin-plan-change.test.ts）
import type { ApiResult } from '../../api.ts';
import { isUnauthenticated } from '../../login-redirect.ts';
import {
  organizationPlanChangeConflictReasons,
  selfServePlans,
  type SelfServePlan,
} from '../../../shared/operations/organization/organization-plan-change.ts';
import { PLAN_LIMITS, type BillingInterval } from '../../../shared/organization-plan.ts';

// subscription_exists は、Checkout で買った組織（サブスクリプションを持つ）に、Checkout を作ろうとした（Issue #1902）。
// checkout_required は、請求を始めているのに、支払いの画面をまだ出せない（設定が揃っていない）ときに、契約を直接書こうとした
export type PlanChangeOutcome =
  | 'done'
  | 'state_changed'
  | 'custom_contract'
  | 'checkout_required'
  | 'subscription_exists'
  | 'unavailable'
  | 'unauthenticated';
// unknown は書かれたか分からない失敗（5xx、通信の切れ）。開いたまま失敗を出し、閉じたときに読み直す。failed はほかの失敗
export type PlanChangeResult = { close: PlanChangeOutcome } | { stay: 'unknown' | 'failed' };

const isSelfServe = (value: string): value is SelfServePlan => (selfServePlans as readonly string[]).includes(value);

// 今の契約を選ぶ。未契約か個別なら、今の人数の上限を満たす最小の定額プラン（50 人を超えるならプロ）で、周期は今の契約か月払い
export function initialSelection(
  contract: { plan: string; billing_interval: BillingInterval } | null,
  memberLimit: number,
): { plan: SelfServePlan; interval: BillingInterval } {
  if (contract !== null && isSelfServe(contract.plan))
    return { plan: contract.plan, interval: contract.billing_interval };
  return {
    plan: selfServePlans.find((value) => PLAN_LIMITS[value].member_limit >= memberLimit) ?? 'pro',
    interval: contract?.billing_interval ?? 'monthly',
  };
}

function conflictReasonOf(details: unknown): string | undefined {
  if (typeof details !== 'object' || details === null || !('reason' in details)) return undefined;
  const { reason } = details;
  return (organizationPlanChangeConflictReasons as readonly unknown[]).includes(reason) ? String(reason) : undefined;
}

export function planChangeResultOf(result: ApiResult<unknown>): PlanChangeResult {
  if (result.ok) return { close: 'done' };
  if (isUnauthenticated(result)) return { close: 'unauthenticated' };
  // 別の人が先に変えた（expected の不一致、同時の書き込み）か、運用者が個別の契約にしていた。どちらも読み直した契約を見てもらう
  if (result.status === 409) {
    const reason = conflictReasonOf(result.error?.details);
    if (reason === 'custom_contract' || reason === 'checkout_required') return { close: reason };
    return { close: 'state_changed' };
  }
  // 管理者でなくなった、組織に入れなくなった、組織が停止された
  if (result.status === 404 || result.status === 403) return { close: 'unavailable' };
  // 書けた後に応答だけが失われたこともある
  if (result.status === 0 || result.status >= 500) return { stay: 'unknown' };
  return { stay: 'failed' };
}
