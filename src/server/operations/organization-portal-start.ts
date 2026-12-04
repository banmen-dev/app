// 組織の管理者のカスタマーポータルの作成（organization-portal-start。Issue #1903）。規則と順は portal-start.ts
import { organizationPortalStart } from '../../shared/operations/organization/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';

export const organizationPortalStartOperation = implement(organizationPortalStart, async ({ actor, tools }) => {
  // permission: 'admin' は users の行がある管理者だけを通す。型の上の null を 404 で閉じる
  if (actor.userId === null) throw new ApiError(404, 'not_found');
  return tools.startPortal();
});
