// 組織の管理者の Checkout の作成（organization-checkout-start。Issue #1902）。
// 契約は書かず、Stripe の支払いの画面の URL だけを返す。支払いが済んだ後に、webhook が契約を書く（stripe-handlers.ts）。
// 規則と順は checkout-start.ts
import { now } from '../../shared/clock.ts';
import { organizationCheckoutStart } from '../../shared/operations/organization/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';

export const organizationCheckoutStartOperation = implement(
  organizationCheckoutStart,
  async ({ actor, tools, input }) => {
    // permission: 'admin' は users の行がある管理者だけを通す。型の上の null を 404 で閉じる
    if (actor.userId === null) throw new ApiError(404, 'not_found');
    return tools.startCheckout({ plan: input.plan, billing_interval: input.billing_interval }, now());
  },
);
