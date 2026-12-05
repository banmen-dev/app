// D1 への入口。D1 には、ここの commonDb と orgDb からだけ問い合わせる（docs/development.md の「入口を守る規則」）。
// src/server/db/ の外からは、このモジュール以外を import しない（ESLint が落とす）。
// 生の SQL（kysely の sql）は db/ の中だけで使うので出さない（固定の条件 previousStatementChanged と、一覧を1つの値で渡す jsonList と、キーごとの値を1つの値で渡して列で引く jsonLookup と、
// 鍵と値の組を1つの値で渡して式で引く jsonPairLookup と、変更の履歴に残すスプリントの値 sprintLogRefSql と sprintLeftLogSql と、行ごとの ID を SQL の中で作る uuidv7Sql と、部分索引に合わせた組織の変更の履歴の条件 organizationHistoryRowFilter と進行中のスプリントの条件 activeSprintRowFilter と、
// メールアドレスで待つ承諾待ちの招待の条件 pendingEmailInvitationRowFilter と、複数の行を1つの文で並びの末尾に振る tailPosition と、タイトルの検索の条件 titleContainsAll と、バックログのタスクを引く索引指定と、列に索引を使わせない unindexed だけを出す）。
// 照合用の値はテストの口（testing.ts）から出す
export type { Expression, ExpressionBuilder, Insertable, QueryCreator, Selectable, SqlBool } from 'kysely';
export type { Statement } from './entry.ts';
export { commonDb, orgDb, type CommonDb, type OrganizationDb } from './entries.ts';
export { DatabaseUnavailableError, pingDatabase } from './ping.ts';
export {
  archiveRestoreLogSql,
  changedColumnsSql,
  jsonList,
  jsonPairLookup,
  jsonPairRows,
  sprintLeftLogSql,
  sprintMovedLogSql,
  taskArchiveLogSql,
  sprintLogRefSql,
} from './json-list.ts';
export { jsonLookup } from './json-lookup.ts';
export { insertNotifications } from './notification.ts';
export { previousStatementChanged } from './previous-statement.ts';
export { apiTokenSeenAt } from './api-token-seen-at.ts';
export { organizationHistoryRowFilter } from './organization-history-filter.ts';
export { notTodayMarkOnlyRowFilter, recentChangeRowFilter, recentCommentRowFilter } from './recent-activity-filter.ts';
export { activeSprintRowFilter } from './active-sprint-filter.ts';
export { pendingEmailInvitationRowFilter } from './pending-email-invitation-filter.ts';
export { uuidv7Sql } from './uuid-sql.ts';
export { tailPosition } from './tail-position.ts';
export { backlogTasksInWorkspace, backlogTasksUnder, backlogTasksUnderStories } from './backlog-tasks.ts';
// 取り込みの同期（src/server/import/sync.ts）が使う文
export {
  importTaskStatements,
  readKnownTarget,
  readReviewTarget,
  reviewUpdateStatements,
  updateImportedStatements,
  readInboxTailPosition,
  readRepositoriesByContainer,
  readSyncConnection,
  reconcileMarkStatement,
  reconcileStateStatement,
  syncOutcomeStatement,
  type ImportedTask,
  type SyncConnection,
  type SyncOutcome,
  type SyncScope,
} from './import-sync.ts';
export { readScheduledImportConnections, syncScheduledImportConnection } from './scheduled-import.ts';
export {
  deleteSourcePayloadChunk,
  readDueSourcePayloadCleanups,
  readSourcePayloadGeneration,
  settleSourcePayloadCleanup,
  sourcePayloadGenerationAllowed,
  SOURCE_PAYLOAD_CLEANUP_ROW_LIMIT,
} from './source-payload-cleanup.ts';
export { parseIssueKey, titleContainsAll, titleOrIssueKeyContainsAll } from './title-search.ts';
export { purgeDueInDatabase, purgeNotDue } from './purge-due.ts';
export { sameValue } from './same-value.ts';
export { unindexed } from './unindexed.ts';
export type { CommonTables, OrganizationTables } from './tables.ts';
export type { VerifiedOrganization } from './verify-organization.ts';
export { assertVerifiedWorkspace, type VerifiedWorkspace } from './verify-workspace.ts';
export {
  enterOrganization,
  verifyWorkspace,
  isSuspendedOrganization,
  type EnteredOrganization,
  type SuspendedOrganization,
  type LoginId,
  type OrganizationActor,
  type OrganizationSummary,
} from './enter-organization.ts';
export {
  deleteSelfCreatedOrganization,
  insertOrganization,
  insertPersonalOrganization,
  insertSelfCreatedOrganization,
  SELF_SERVICE_CREATOR,
  type CreatedOrganization,
  type NewOrganization,
  type NewSelfCreatedOrganization,
} from './create-organization.ts';
// 組織の人数に数える人。組織の中の処理には、確かめた組織の入口だけを受ける seatHoldersOf を出す（組織の ID の束は受けない）
export { hasSeatInvitationOfLogin, personKey, seatHoldersOf, seatHoldersOfWorkspaceInvitations } from './seats.ts';
// 運用者の道具（operations/operator-tools.ts）だけが import できる（eslint.config.db-entry.js）
export { appendOperatorChangeLog, type OperatorChangeLog } from './operator-change-log.ts';
// お試しの期限切れの組織を止める1文（定期処理が呼ぶ）
export { SUSPEND_EXPIRED_TRIALS_LIMIT, suspendExpiredTrials } from './suspend-expired-trials.ts';
// 未添付の行を消し、実際に消した R2 のキーだけを定期処理へ返す
export { deleteExpiredAttachments } from './cleanup-attachments.ts';
export {
  readOutdatedCredentials,
  rewriteCredential,
  type CredentialRewrite,
  type OutdatedCredential,
} from './rotate-credentials.ts';
// 定期処理（src/server/scheduled/）だけが import できる（eslint.config.db-entry.js）
export { appendScheduledChangeLog, type ScheduledChangeLog } from './scheduled-change-log.ts';
// 運用者の道具（operations/operator-tools.ts）だけが import できる（eslint.config.db-entry.js）
export {
  reassignOrganizationAdmin,
  type AdminReassignment,
  type AdminReassignmentResult,
} from './operator-reassign-admin.ts';
export {
  readOrganizationPlanRow,
  readOrganizationRow,
  userAvatarsOf,
  type OrganizationPlanRow,
  type OrganizationRow,
} from './organization-common.ts';
export {
  // adminStatusesOf と organizationUsageOf は、運用者の道具（operations/operator-tools.ts）だけが import できる（eslint.config.db-entry.js）
  adminStatusesOf,
  organizationUsageOf,
  type OrganizationUsage,
  claimPendingLogin,
  readPasswordNominationEmail,
  type ClaimInput,
  type ClaimOutcome,
  hasLoginAccess,
  readLoginAccess,
  type LoginAccess,
  type LoginAccessTarget,
  linkLoginToAccount,
  listAccountOrganizations,
  type AccountOrganizations,
} from './cross-organization.ts';
export { sprintExtensionUnchanged, sprintExtensionNoOverlap, type SprintExtensionWrite } from './sprint-extension.ts';

export {
  cleanupDeletedWiki,
  insertUploadedAttachment,
  organizationStorageBytes,
  readOrganizationStorageUsage,
  readWikiPage,
  readWikiRevisions,
  readWikiTree,
  searchWikiPages,
  insertWikiPage,
  insertWikiPages,
  updateWikiPage,
  wikiParentFits,
  wikiMoveProblem,
  writeWikiMove,
  deleteWikiPage,
  type WikiScope,
} from './wiki.ts';

export { attachmentsReady, attachFilesStatement, type AttachmentSave } from './attach-files.ts';

export {
  reconcileAttachmentQuotaWarning,
  cleanupReadNotifications,
  markAttachmentQuotaCheck,
  type QuotaWarningOptions,
} from './attachment-quota-warning.ts';

export { attachmentFitsQuota } from './wiki.ts';

export {
  listBillingOrganizations,
  listBillingAdministrators,
  inviteBillingAdministrator,
  respondBillingInvitation,
  removeBillingAdministrator,
  lastBillingAdministrations,
  retainsBillingAdministrator,
} from './billing.ts';
export { readBillingOrganizationSummary } from './billing-summary.ts';
export { appendBillingChangeLog, type BillingChangeLog } from './billing-change-log.ts';
export { appendStripeChangeLog, type StripeChangeLog } from './stripe-change-log.ts';

export { readAccountTaskOrganizations, reportOrganizationReadFailure } from './cross-organization.ts';

// Stripe の顧客と受けたイベント（共通の表。Issue #1901）
export {
  advanceStripeSubscriptionEventAt,
  endStripeSubscription,
  hasStripeEvent,
  isStripeCustomerId,
  isStripeSubscriptionId,
  linkStripeCustomer,
  markStripeEventHandled,
  organizationIdOfStripeCustomer,
  recordStripeEvent,
  recordStripeSubscription,
  stripeCustomerOf,
  stripeEventState,
  stripeSubscriptionRecordOf,
  type StripeCustomerLink,
  type StripeCustomerLinkResult,
} from './stripe.ts';
