import {
  myBillingOrganizations,
  billingAdminList,
  billingAdminInvite,
  billingInvitationRespond,
  billingAdminRemove,
  billingOrganizationSummary,
  billingPlanChange,
  billingCheckoutStart,
  billingPortalStart,
  operatorBillingAdminInvite,
} from '../../shared/operations/billing.ts';
import { now } from '../../shared/clock.ts';
import {
  listBillingOrganizations,
  listBillingAdministrators,
  inviteBillingAdministrator,
  respondBillingInvitation,
  removeBillingAdministrator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';
import { readOrganizationWithContract, writeOrganizationPlan } from './organization-plan-write.ts';

export const myBillingOrganizationsOperation = implement(
  myBillingOrganizations,
  async ({ db, accountId, account }) => ({
    account_id: accountId,
    operator: await account.isOperator(),
    ...(await listBillingOrganizations(db, accountId, now())),
  }),
);
export const billingAdminListOperation = implement(billingAdminList, async ({ db, accountId, input }) =>
  listBillingAdministrators(db, input.slug, accountId),
);
export const billingOrganizationSummaryOperation = implement(billingOrganizationSummary, async ({ account, input }) =>
  account.billingOrganization(input.slug, now()),
);
export const billingAdminInviteOperation = implement(billingAdminInvite, async ({ db, accountId, input }) =>
  inviteBillingAdministrator(db, input, accountId, now()),
);
export const billingInvitationRespondOperation = implement(
  billingInvitationRespond,
  async ({ db, accountId, input }) => {
    await respondBillingInvitation(db, input.invitation_id, input.accept, accountId, now());
    return {};
  },
);
export const billingAdminRemoveOperation = implement(billingAdminRemove, async ({ db, accountId, input }) => {
  await removeBillingAdministrator(db, input.slug, input.administrator_id, accountId, now());
  return {};
});
// 請求管理者による担当組織の契約の変更（billing-plan-change）。規則は組織の管理者の organization-plan-change と同じ。
// 順: 1. 共通の DB で、slug の組織をこのアカウントが承諾済みの担当である条件で読む（担当外と存在しない組織は 404）
// 2. 停止中は 403、個別の契約は 409（custom_contract）、自分用は 409（personal_organization）
// 3. 請求のフラグがオンなら 409（checkout_required。Checkout に回す。Issue #1902）。オフなら契約を書く
//    （organization-plan-write.ts。書く文にも承諾済みの担当であることと停止していないことを条件に置く）
// 4. 書いたときだけ、組織の DB の change_logs に請求管理者の操作として別の batch() で残す（履歴を書けなくても成功として返す）
export const billingPlanChangeOperation = implement(billingPlanChange, async ({ db, accountId, account, input }) => {
  const at = now();
  const current = await readOrganizationWithContract(db, input.slug, { kind: 'billing', accountId });
  if (current.suspended_at !== null) throw new ApiError(403, 'organization_suspended');
  if (current.contract?.plan === 'custom') throw new ApiError(409, 'conflict', { reason: 'custom_contract' });
  // 自分用の組織は、請求のフラグに関わらずプランを変えられない理由を先に返す
  if (current.kind === 'personal') throw new ApiError(409, 'conflict', { reason: 'personal_organization' });
  if (account.billingCheckoutRequired()) throw new ApiError(409, 'conflict', { reason: 'checkout_required' });
  const { changes, contract, member_limit, attachment_quota_bytes } = await writeOrganizationPlan(
    db,
    current,
    {
      plan: input.plan,
      billing_interval: input.billing_interval,
      custom_member_limit: null,
      custom_attachment_quota_bytes: null,
    },
    input.expected,
    at,
    { kind: 'billing', accountId },
  );
  if (changes !== null) {
    try {
      await account.logBillingPlanChange(current.id, changes, at);
    } catch (err) {
      // 契約は書けているので投げない。欠けた行を補えるよう、組織の ID、変更の前後の値（プラン、周期、上限、日付だけ）、日時を残す
      console.error(
        JSON.stringify({
          level: 'error',
          code: 'internal',
          operation: billingPlanChange.name,
          reason: '契約は書けたが、変更の履歴を書けなかった',
          organizationId: current.id,
          billingAccountId: accountId,
          changes,
          at: at.toISOString(),
          error: err instanceof Error ? err.name : typeof err,
        }),
      );
    }
  }
  return { contract, member_limit, attachment_quota_bytes };
});
// 請求管理者の Checkout の作成（billing-checkout-start。Issue #1902）。契約は書かず、Stripe の支払いの画面の URL だけを返す。
// 規則と順は checkout-start.ts（担当外、承諾待ち、解除済み、無い組織は 404）
export const billingCheckoutStartOperation = implement(billingCheckoutStart, async ({ account, input }) =>
  account.startBillingCheckout(input, now()),
);
// 請求管理者のカスタマーポータルの作成（billing-portal-start。Issue #1903）。規則と順は portal-start.ts
export const billingPortalStartOperation = implement(billingPortalStart, async ({ account, input }) =>
  account.startBillingPortal(input),
);
export const operatorBillingAdminInviteOperation = implement(
  operatorBillingAdminInvite,
  async ({ db, accountId, input }) => inviteBillingAdministrator(db, input, accountId, now(), true),
);
export const billingOperations = [
  myBillingOrganizationsOperation,
  billingAdminListOperation,
  billingOrganizationSummaryOperation,
  billingAdminInviteOperation,
  billingInvitationRespondOperation,
  billingAdminRemoveOperation,
  billingPlanChangeOperation,
  billingCheckoutStartOperation,
  billingPortalStartOperation,
  operatorBillingAdminInviteOperation,
];
