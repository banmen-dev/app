import { delegateeCreate, delegateeDelete, delegateeList, delegateeUpdate } from './delegatee.ts';
// 組織の選択と組織の枠、組織の管理の画面が使う操作の定義
import type { AnyOperationDefinition } from '../define.ts';
import {
  capacityOverrideDelete,
  capacityOverrideSet,
  capacityPeriodUpdate,
  capacitySettings,
  capacitySettingsUpdate,
} from './capacity-settings.ts';
import {
  createMyOrganization,
  createMyOrganizationConflictReasonOf,
  createMyOrganizationConflictReasons,
  type CreateMyOrganizationConflictReason,
} from './create-my-organization.ts';
import {
  createPersonalOrganization,
  createPersonalOrganizationConflictReasonOf,
  createPersonalOrganizationConflictReasons,
  type CreatePersonalOrganizationConflictReason,
} from './create-personal-organization.ts';
import { firstSteps } from './first-steps.ts';
import { meAvatarDelete, meAvatarUpload, userAvatar } from './me-avatar.ts';
import { meThemeUpdate } from './me-theme-update.ts';
import { myGantt } from './my-gantt.ts';
import { myOrganizations } from './my-organizations.ts';
import { myRecentActivity } from './my-recent-activity.ts';
import { myToday } from './my-today.ts';
import { myWorkspaces } from './my-workspaces.ts';
import { organizationInfo } from './organization.ts';
import { organizationHistory } from './organization-history.ts';
import { organizationHolidayAdd, organizationHolidayDelete, organizationHolidayList } from './organization-holiday.ts';
import { userTimeOffDelete, userTimeOffList, userTimeOffSet } from './user-time-off.ts';
import { userAdminUpdate, userDisable, userEnable, userList } from './user.ts';
import { recentActivity } from './recent-activity.ts';
import { sourcePayloadSetting, sourcePayloadSettingUpdate } from './source-payload-setting.ts';
import { organizationPlanChange } from './organization-plan-change.ts';
import { organizationCheckoutStart } from './organization-checkout-start.ts';
import { organizationPortalStart } from './organization-portal-start.ts';
import { today } from './today.ts';

export {
  delegateeCreate,
  delegateeDelete,
  delegateeList,
  delegateeUpdate,
  createMyOrganization,
  createMyOrganizationConflictReasonOf,
  createMyOrganizationConflictReasons,
  type CreateMyOrganizationConflictReason,
  createPersonalOrganization,
  createPersonalOrganizationConflictReasonOf,
  createPersonalOrganizationConflictReasons,
  type CreatePersonalOrganizationConflictReason,
  firstSteps,
  meAvatarDelete,
  meAvatarUpload,
  meThemeUpdate,
  capacitySettings,
  capacitySettingsUpdate,
  capacityPeriodUpdate,
  capacityOverrideSet,
  capacityOverrideDelete,
  userTimeOffList,
  userTimeOffSet,
  userTimeOffDelete,
  myOrganizations,
  myRecentActivity,
  myToday,
  myGantt,
  myWorkspaces,
  organizationHistory,
  sourcePayloadSetting,
  sourcePayloadSettingUpdate,
  organizationPlanChange,
  organizationCheckoutStart,
  organizationPortalStart,
  organizationHolidayAdd,
  organizationHolidayDelete,
  organizationHolidayList,
  organizationInfo,
  userAdminUpdate,
  userDisable,
  userEnable,
  userAvatar,
  userList,
  today,
  recentActivity,
};

export const organizationOperations: readonly AnyOperationDefinition[] = [
  delegateeCreate,
  delegateeDelete,
  delegateeList,
  delegateeUpdate,
  myOrganizations,
  myToday,
  myGantt,
  myWorkspaces,
  myRecentActivity,
  createMyOrganization,
  createPersonalOrganization,
  organizationInfo,
  meThemeUpdate,
  capacitySettings,
  capacitySettingsUpdate,
  capacityPeriodUpdate,
  capacityOverrideSet,
  capacityOverrideDelete,
  userTimeOffList,
  userTimeOffSet,
  userTimeOffDelete,
  meAvatarUpload,
  meAvatarDelete,
  userAvatar,
  organizationHolidayList,
  organizationHolidayAdd,
  organizationHolidayDelete,
  organizationHistory,
  sourcePayloadSetting,
  sourcePayloadSettingUpdate,
  organizationPlanChange,
  organizationCheckoutStart,
  organizationPortalStart,
  userList,
  userAdminUpdate,
  userDisable,
  userEnable,
  today,
  recentActivity,
  firstSteps,
];
