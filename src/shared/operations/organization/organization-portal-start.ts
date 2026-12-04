import { z } from 'zod';
import { defineOperation } from '../define.ts';

// 組織の管理者が、Stripe のカスタマーポータルでプランと支払いの周期を変える（Issue #1903）。応答の url へ画面が移る。
// 組織の管理者に開くのはプランの変更だけを有効にしたポータルの設定（STRIPE_PORTAL_ADMIN_CONFIGURATION）で、戻り先は組織の管理の画面に固定する。
// 請求を始めていないか、その設定が無ければ 404 の not_found。Stripe の顧客が結ばれていない組織は 409 の conflict（no_customer）、
// サブスクリプションの記録が無い組織は 409（no_subscription）。Stripe の失敗は 503 の unavailable
export const organizationPortalStart = defineOperation({
  name: 'organization-portal-start',
  description:
    '組織の管理者が、Stripe のカスタマーポータルでプランと支払いの周期を変えるセッションを作り、移る先の URL を返す。請求を始めていないか、組織の管理者用のポータルの設定が無ければ 404。Stripe の顧客かサブスクリプションの無い組織は 409',
  mode: 'write',
  permission: 'admin',
  rateLimit: { max: 10, windowSeconds: 600 },
  input: z.object({}),
  output: z.object({ url: z.string() }),
});
