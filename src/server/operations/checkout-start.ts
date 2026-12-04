// Stripe Checkout を作る共通の処理（organization-checkout-start と billing-checkout-start。Issue #1902）。
// 順: 1. 請求のフラグがオフなら 404（受け口が無いのと同じ）
// 2. 共通の DB で slug の組織を読む（請求管理者なら承諾済みの担当である条件つき。担当外と無い組織は 404）
// 3. 停止中は 403（解約かお試しの期限切れで止まり、消す予定日が無い停止は、買い直して自動で再開できるので作れる。請求管理者だけが入れる。
//    Issue #1907）、自分用は 409（personal_organization）、個別の契約は 409（custom_contract）、
//    サブスクリプションを持つ組織は 409（subscription_exists。変更はカスタマーポータルで行う）
// 4. Stripe に Checkout を作る（結ばれた顧客があれば customer に送る）。契約は書かない（反映は webhook）
import { ApiError } from '../errors.ts';
import { stripeBillingEnabled } from '../billing/stripe-config.ts';
import { createCheckoutSessionUrl } from '../billing/stripe-checkout.ts';
import { commonDb, stripeCustomerOf } from '../db/index.ts';
import { isAutoResumableSuspension } from '../../shared/suspension-cause.ts';
import { readOrganizationWithContract, type PlanWriter } from './organization-plan-write.ts';

export type CheckoutStartInput = {
  slug: string;
  plan: 'small' | 'team' | 'business' | 'pro';
  billing_interval: 'monthly' | 'yearly';
};

export async function startCheckout(
  env: Env,
  fetcher: typeof fetch,
  input: CheckoutStartInput,
  writer: { kind: 'admin'; organizationId: string } | { kind: 'billing'; accountId: string },
  at: Date,
): Promise<{ url: string }> {
  if (!stripeBillingEnabled(env)) throw new ApiError(404, 'not_found');
  const planWriter: PlanWriter = writer.kind === 'admin' ? { kind: 'admin' } : writer;
  const current = await readOrganizationWithContract(commonDb(env), input.slug, planWriter);
  // 組織の管理者は、読んだ行が入った組織でなければ（読む間に slug が付け替わった）存在しないものとして扱う
  if (writer.kind === 'admin' && current.id !== writer.organizationId) throw new ApiError(404, 'not_found');
  // 停止中に買い直せるのは請求管理者だけで、自動で再開できる停止（お試しの期限切れか解約で、消す予定日が無い）に限る。
  // 組織の管理者は停止中の組織に入れない（入口が断る）が、ここでも重ねて断る
  if (current.suspended_at !== null && (writer.kind !== 'billing' || !isAutoResumableSuspension(current))) {
    throw new ApiError(403, 'organization_suspended');
  }
  if (current.kind === 'personal') throw new ApiError(409, 'conflict', { reason: 'personal_organization' });
  if (current.contract?.plan === 'custom') throw new ApiError(409, 'conflict', { reason: 'custom_contract' });
  const customer = await stripeCustomerOf(env, current.id);
  if (customer?.subscriptionId != null) throw new ApiError(409, 'conflict', { reason: 'subscription_exists' });
  const url = await createCheckoutSessionUrl(env, fetcher, {
    organizationId: current.id,
    slug: input.slug,
    plan: input.plan,
    interval: input.billing_interval,
    returnTo: writer.kind === 'admin' ? 'admin' : 'billing',
    customerId: customer?.customerId ?? null,
    at,
  });
  return { url };
}
