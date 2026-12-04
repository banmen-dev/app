import { feedbackSubmit } from './feedback.ts';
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
} from './billing.ts';
import { favoriteList, favoriteSet } from './favorite.ts';
import { notificationList, notificationRead, notificationUnreadCount } from './notification.ts';
import { notificationReadAll } from './notification.ts';
import { wikiOperations } from './wiki/index.ts';
// 本番の操作の定義の一覧。組織の分離のテストと権限のテストはこの一覧を回す（test/operation-registry-production-<番号>.test.ts。操作の名前で塊に分けて回す）。
// 仮の操作はテストの中で定義し、ここに入れない
import { attachmentOperations } from './attachment/index.ts';
import { columnOperations } from './column/index.ts';
import { connectionOperations } from './connection/index.ts';
import type { AnyOperationDefinition } from './define.ts';
import { definitionOperations } from './definition/index.ts';
import { epicOperations } from './epic/index.ts';
import { operatorOperations } from './operator/index.ts';
import { organizationOperations } from './organization/index.ts';
import { sessionOperations } from './session/index.ts';
import { sprintOperations } from './sprint/index.ts';
import { storyOperations } from './story/index.ts';
import { taskOperations } from './task/index.ts';
import { workspaceOperations } from './workspace/index.ts';

export const operations: readonly AnyOperationDefinition[] = [
  myBillingOrganizations,
  billingAdminList,
  billingAdminInvite,
  billingInvitationRespond,
  billingAdminRemove,
  billingOrganizationSummary,
  billingPlanChange,
  billingCheckoutStart,
  billingPortalStart,
  notificationList,
  notificationRead,
  notificationReadAll,
  notificationUnreadCount,
  feedbackSubmit,
  favoriteList,
  favoriteSet,
  ...operatorOperations,
  ...organizationOperations,
  ...epicOperations,
  ...sessionOperations,
  ...sprintOperations,
  ...storyOperations,
  ...taskOperations,
  ...workspaceOperations,
  ...definitionOperations,
  ...columnOperations,
  ...connectionOperations,
  ...attachmentOperations,
  ...wikiOperations,
];
