import { z } from 'zod';
import { idSchema } from '../id.ts';
import { organizationKinds } from '../organization-kind.ts';
import { billingIntervals, organizationPlans } from '../organization-plan.ts';
import { defineOperation } from './define.ts';
import { organizationContract } from './operator/organization-plan-update.ts';
import { selfServePlans } from './organization/organization-plan-change.ts';

const slug = z.string().min(1).max(63);
const administrator = z.object({
  id: z.string(),
  account_id: z.string(),
  name: z.string(),
  status: z.enum(['pending', 'active']),
});
// 請求管理者に見せる組織の利用の状態。停止していなければ active、停止して消す予定日が空なら suspended、予定日があれば cancelled
export const billingOrganizationStates = ['active', 'suspended', 'cancelled'] as const;
// 利用の状態。停止していなければ active、停止して消す予定日が空なら suspended（一時的な停止）、あれば cancelled（解約で停止）。
// 一覧の行と選んだ組織の紙が同じ式を使う（運用者の一覧の suspended_at と purge_on と同じ境目）
export function billingOrganizationState(organization: {
  suspended_at: string | null;
  purge_on: string | null;
}): (typeof billingOrganizationStates)[number] {
  if (organization.suspended_at === null) return 'active';
  return organization.purge_on === null ? 'suspended' : 'cancelled';
}
export const myBillingOrganizations = defineOperation({
  name: 'my-billing-organizations',
  description: '自分が請求を担当する組織と届いた指名を返す',
  mode: 'read',
  permission: 'login',
  cookieOnly: true,
  input: z.object({}),
  output: z.object({
    account_id: z.string(),
    operator: z.boolean(),
    organizations: z.array(
      z.object({
        slug: z.string(),
        name: z.string(),
        kind: z.enum(organizationKinds),
        // organization_contracts の行が無ければ null（未契約）
        plan: z.enum(organizationPlans).nullable(),
        state: z.enum(billingOrganizationStates),
      }),
    ),
    invitations: z.array(z.object({ id: z.string(), slug: z.string(), name: z.string() })),
  }),
});
export const billingAdminList = defineOperation({
  name: 'billing-admin-list',
  description: '担当組織の請求管理者と権限の変更履歴を返す',
  mode: 'read',
  permission: 'login',
  cookieOnly: true,
  input: z.object({ slug }),
  output: z.object({
    administrators: z.array(administrator),
    events: z.array(
      z.object({
        id: z.string(),
        actor_account_id: z.string(),
        actor_name: z.string().optional(),
        target_account_id: z.string(),
        target_name: z.string().optional(),
        action: z.enum(['invited', 'accepted', 'declined', 'removed']),
        created_at: z.string(),
      }),
    ),
  }),
});
// 承諾済みの担当組織の契約、今の上限、利用の状態と、使用量（人数と容量の合計の2値だけ）。担当外は存在しない組織と同じ 404
export const billingOrganizationSummary = defineOperation({
  name: 'billing-organization-summary',
  description: '担当組織の契約、今の上限、利用の状態と、人数と容量の使用量を返す',
  // 開くたびに組織全体の人数と容量（Wiki の全版と添付）を数える重い読み取りなので、Wiki の検索と同じ枠を付ける
  rateLimit: { max: 30, windowSeconds: 60 },
  mode: 'read',
  permission: 'login',
  cookieOnly: true,
  input: z.object({ slug }),
  output: z.object({
    kind: z.enum(organizationKinds),
    state: z.enum(billingOrganizationStates),
    purge_on: z.string().nullable(),
    purge_due: z.boolean(),
    trial_ends_on: z.string().nullable(),
    contract: organizationContract.nullable(),
    member_limit: z.number().int(),
    attachment_quota_bytes: z.number().int(),
    usage: z.object({ seats_used: z.number().int(), attachment_used_bytes: z.number().int() }),
    // プランの変更を Stripe Checkout で行うか（Issue #1902）。false なら billing-plan-change で直接変える
    checkout_enabled: z.boolean(),
    // 停止中の組織を、プランを買い直して自動で再開できるか（Issue #1907）。解約かお試しの期限切れで止まり、消す予定日が無く、
    // checkout_enabled が真のチーム用の組織（個別の契約でない）で true。運用者の停止、消す予定日のある停止は false
    repurchase: z.boolean(),
    // Stripe のカスタマーポータル（支払い方法、請求書と領収書、解約、プランの変更）を開けるか（Issue #1903）。
    // checkout_enabled が真で、Stripe の顧客が結ばれた組織で true。真なら画面は billing-portal-start を使う
    portal: z.boolean(),
    // サブスクリプションの記録があるか（Issue #1903）。checkout_enabled が偽なら false。真ならプランの変更は Stripe の画面で行う
    // （Checkout は新しい購入だけで、サブスクリプションを持つ組織には作れない）
    subscribed: z.boolean(),
  }),
});
// 承諾済みの請求管理者が、担当組織の契約を定額プランと支払いの周期に変える。規則は組織の管理者の organization-plan-change と同じ
// （上限を契約から決める、お試しを終える、追加容量の口数は残す、expected の照合と同時の変更の 409、自分用と個別の契約は 409、
// 停止中は 403 の organization_suspended）。担当外は存在しない組織と同じ 404。業務データは返さない。
// 変更の履歴は、組織の change_logs に請求管理者の操作として残す（billing_account_id）
export const billingPlanChange = defineOperation({
  name: 'billing-plan-change',
  description:
    '承諾済みの請求管理者が、担当組織の契約を定額プラン（スモール、チーム、ビジネス、プロ）と支払いの周期に変え、人数と添付ファイルの上限をプランの値にする。ベータの間は無料。expected は画面が見ていた前の契約（未契約なら null）で、今の契約と違えば 409。自分用と個別の契約の組織は 409。請求を始めている間は契約を直接書かず 409（checkout_required。billing-checkout-start を使う）',
  mode: 'write',
  rateLimit: { max: 30, windowSeconds: 600 },
  permission: 'login',
  cookieOnly: true,
  input: z.object({
    slug,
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
// 承諾済みの請求管理者が、担当組織のプランと支払いの周期を選んで Stripe Checkout を作る（Issue #1902）。
// 規則は組織の管理者の organization-checkout-start と同じ。担当外は存在しない組織と同じ 404
export const billingCheckoutStart = defineOperation({
  name: 'billing-checkout-start',
  description:
    '承諾済みの請求管理者が、担当組織の定額プランと支払いの周期を選んで Stripe Checkout を作り、移る先の URL を返す。請求を始めていなければ 404。サブスクリプションを持つ組織、自分用、個別の契約の組織は 409。停止中の組織は、解約かお試しの期限切れで止まり消す予定日が無い停止（買い直しで自動で再開する）のほかは 403',
  mode: 'write',
  rateLimit: { max: 10, windowSeconds: 600 },
  permission: 'login',
  cookieOnly: true,
  input: z.object({
    slug,
    plan: z.enum(selfServePlans),
    billing_interval: z.enum(billingIntervals),
  }),
  output: z.object({ url: z.string() }),
});
// 承諾済みの請求管理者が、担当組織の Stripe のカスタマーポータル（支払い方法、請求書と領収書、解約、プランの変更）を開く（Issue #1903）。
// 戻り先は請求の画面に固定する。請求を始めていなければ 404、担当外、承諾待ち、解除済み、無い組織は 404、
// Stripe の顧客が結ばれていない組織は 409（no_customer）。停止中の組織でも開ける。Stripe の失敗は 503 の unavailable
export const billingPortalStart = defineOperation({
  name: 'billing-portal-start',
  description:
    '承諾済みの請求管理者が、担当組織の Stripe のカスタマーポータル（支払い方法、請求書と領収書、解約、プランの変更）のセッションを作り、移る先の URL を返す。請求を始めていなければ 404。Stripe の顧客が結ばれていない組織は 409',
  mode: 'write',
  rateLimit: { max: 10, windowSeconds: 600 },
  permission: 'login',
  cookieOnly: true,
  input: z.object({ slug }),
  output: z.object({ url: z.string() }),
});
export const billingAdminInvite = defineOperation({
  name: 'billing-admin-invite',
  description: '担当組織の請求管理者を指名する',
  mode: 'write',
  rateLimit: { max: 30, windowSeconds: 600 },
  permission: 'login',
  cookieOnly: true,
  input: z.object({ slug, account_id: idSchema }),
  output: z.object({ id: z.string() }),
});
export const billingInvitationRespond = defineOperation({
  name: 'billing-invitation-respond',
  description: '自分宛ての請求管理者の指名を承諾または辞退する',
  mode: 'write',
  rateLimit: { max: 30, windowSeconds: 600 },
  permission: 'login',
  cookieOnly: true,
  input: z.object({ invitation_id: idSchema, accept: z.boolean() }),
  output: z.object({}),
});
export const billingAdminRemove = defineOperation({
  name: 'billing-admin-remove',
  description: '担当組織の請求管理者の指名や権限を解除する',
  mode: 'write',
  rateLimit: { max: 30, windowSeconds: 600 },
  permission: 'login',
  cookieOnly: true,
  input: z.object({ slug, administrator_id: idSchema }),
  output: z.object({}),
});
export { operatorBillingAdminInvite } from './operator/billing-admin-invite.ts';
