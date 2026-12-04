import { z } from 'zod';
import { billingIntervals } from '../../organization-plan.ts';
import { defineOperation } from '../define.ts';
import { organizationContract } from '../operator/organization-plan-update.ts';

// 組織の管理者が自分で選べるプラン。個別（custom）は人数と容量を運用者と相談して決めるので、選べない
export const selfServePlans = ['small', 'team', 'business', 'pro'] as const;
export type SelfServePlan = (typeof selfServePlans)[number];

// 組織の管理者が、自分の組織の契約（定額プランと支払いの周期）を変える（docs/requirements.md の「組織と運用者」の管理者のプランの節）。
// ベータの間は無料なので、支払いを受けずにすぐ反映する。契約を書く規則は運用者の organization-plan-update と同じ
// （上限を契約から決める、お試しを終える、追加容量の口数は残す、expected の照合と同時の変更の 409）。
// 自分用の組織は 409 の conflict（reason: personal_organization）、個別の契約の組織は 409 の conflict（reason: custom_contract）。
// 請求のフラグがオンの間は契約を直接書かず 409 の conflict（reason: checkout_required。Checkout に回す。Issue #1902）。
// 入った後に停止された組織は、入口と同じ 403 の organization_suspended（運用者と違い、停止中は変えない）。
// 変更の履歴は、変えた管理者の操作として組織の change_logs に残す
export const organizationPlanChange = defineOperation({
  name: 'organization-plan-change',
  description:
    '組織の管理者が、自分の組織の契約を定額プラン（スモール、チーム、ビジネス、プロ）と支払いの周期に変え、人数と添付ファイルの上限をプランの値にする。ベータの間は無料。expected は画面が見ていた前の契約（未契約なら null）で、今の契約と違えば 409。自分用と個別の契約の組織は 409。請求を始めている間は契約を直接書かず 409（checkout_required。organization-checkout-start を使う）',
  mode: 'write',
  permission: 'admin',
  rateLimit: { max: 30, windowSeconds: 600 },
  input: z.object({
    plan: z.enum(selfServePlans),
    billing_interval: z.enum(billingIntervals),
    expected: organizationContract.nullable(),
  }),
  output: z.object({
    contract: organizationContract,
    member_limit: z.number().int(),
    attachment_quota_bytes: z.number().int(),
  }),
});

// 409 の conflict の理由。画面はこれで案内を分ける。checkout_required は請求を始めている間（Issue #1902）
export const organizationPlanChangeConflictReasons = [
  'personal_organization',
  'custom_contract',
  'checkout_required',
] as const;
