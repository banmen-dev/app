// 組織の管理者の Checkout の作成（organization-checkout-start。Issue #1902）。入れ物
import { organizationCheckoutStart } from '../../shared/operations/organization/index.ts';
import { implement } from './implement.ts';

export const organizationCheckoutStartOperation = implement(organizationCheckoutStart, async () => {
  throw new Error('未実装');
});
