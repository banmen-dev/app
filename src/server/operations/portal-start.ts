// Stripe のカスタマーポータルを開く共通の処理（organization-portal-start と billing-portal-start。Issue #1903）。
// 順: 1. 請求の Checkout が使えない（フラグがオフ、キーや Price の欠け）なら 404（受け口が無いのと同じ）。
//    組織の管理者は、組織の管理者用のポータルの設定（STRIPE_PORTAL_ADMIN_CONFIGURATION）が無くても 404
// 2. 共通の DB で slug の組織を読む（請求管理者なら承諾済みの担当である条件つき。担当外と無い組織は 404）。
//    組織の管理者は、読んだ行が入った組織でなければ 404
// 3. Stripe の顧客が結ばれていなければ 409（no_customer）。組織の管理者は、サブスクリプションの記録が無くても 409（no_subscription。
//    組織の管理者用の入口は、契約済みのプランを変更できる組織に限る）
// 4. Stripe にポータルのセッションを作る。請求管理者はアカウントの既定の設定（configuration を送らず、戻り先は請求の画面）、
//    組織の管理者はプランと支払いの周期の変更、支払い方法の更新ができる設定（戻り先は組織の管理の画面）。契約は書かない（反映は webhook）。
//    請求管理者は停止中の組織でも開ける（請求書を見る、解約で止まった後の支払いの確かめ）。組織の管理者は、停止中（入口が断るが、
//    読む間に止まったときも）を 403、自分用と個別の契約を 409 で断る（ポータルでプランを変えても webhook が契約に反映しないため）
import { ApiError } from '../errors.ts';
import { stripeCheckoutEnabled, stripePortalAdminConfiguration } from '../billing/stripe-config.ts';
import { createPortalSessionUrl } from '../billing/stripe-portal.ts';
import { commonDb, stripeCustomerOf } from '../db/index.ts';
import { readOrganizationWithContract, type PlanWriter } from './organization-plan-write.ts';

export async function startPortal(
  env: Env,
  fetcher: typeof fetch,
  input: { slug: string },
  writer: { kind: 'admin'; organizationId: string } | { kind: 'billing'; accountId: string },
): Promise<{ url: string }> {
  if (!stripeCheckoutEnabled(env)) throw new ApiError(404, 'not_found');
  const configuration = writer.kind === 'admin' ? stripePortalAdminConfiguration(env) : null;
  if (writer.kind === 'admin' && configuration === null) throw new ApiError(404, 'not_found');
  const planWriter: PlanWriter = writer.kind === 'admin' ? { kind: 'admin' } : writer;
  const current = await readOrganizationWithContract(commonDb(env), input.slug, planWriter);
  if (writer.kind === 'admin') {
    if (current.id !== writer.organizationId) throw new ApiError(404, 'not_found');
    if (current.suspended_at !== null) throw new ApiError(403, 'organization_suspended');
    if (current.kind === 'personal') throw new ApiError(409, 'conflict', { reason: 'personal_organization' });
    if (current.contract?.plan === 'custom') throw new ApiError(409, 'conflict', { reason: 'custom_contract' });
  }
  const customer = await stripeCustomerOf(env, current.id);
  if (customer === null) throw new ApiError(409, 'conflict', { reason: 'no_customer' });
  if (writer.kind === 'admin' && customer.subscriptionId === null) {
    throw new ApiError(409, 'conflict', { reason: 'no_subscription' });
  }
  const url = await createPortalSessionUrl(env, fetcher, {
    organizationId: current.id,
    slug: input.slug,
    customerId: customer.customerId,
    returnTo: writer.kind === 'admin' ? 'admin' : 'billing',
    configuration,
  });
  return { url };
}
