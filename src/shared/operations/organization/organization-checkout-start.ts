import { z } from 'zod';
import { billingIntervals } from '../../organization-plan.ts';
import { defineOperation } from '../define.ts';
import { selfServePlans } from './organization-plan-change.ts';

// 組織の管理者が、プランと支払いの周期を選んで Stripe Checkout を作る（Issue #1902）。応答の url へ画面が移る。
// 請求のフラグがオフなら 404 の not_found（受け口が無いのと同じ）。サブスクリプションを持つ組織は 409 の conflict（subscription_exists）、
// 自分用は 409（personal_organization）、個別の契約は 409（custom_contract）。Stripe の失敗と Price の対応が無いときは 503 の unavailable
export const organizationCheckoutStart = defineOperation({
  name: 'organization-checkout-start',
  description:
    '組織の管理者が、定額プランと支払いの周期を選んで Stripe Checkout を作り、移る先の URL を返す。請求を始めていなければ 404。サブスクリプションを持つ組織、自分用、個別の契約の組織は 409',
  mode: 'write',
  permission: 'admin',
  rateLimit: { max: 10, windowSeconds: 600 },
  input: z.object({
    plan: z.enum(selfServePlans),
    billing_interval: z.enum(billingIntervals),
  }),
  output: z.object({ url: z.string() }),
});

// Checkout を作る操作（organization-checkout-start、billing-checkout-start）が 409 の conflict で断る理由
export const checkoutStartConflictReasons = [
  'personal_organization',
  'custom_contract',
  'subscription_exists',
] as const;
