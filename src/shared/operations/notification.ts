import { z } from 'zod';
import { idSchema } from '../id.ts';
import { issueTypeSchema } from '../story.ts';
import { defineOperation } from './define.ts';

const cursor = z.object({ created_at: z.iso.datetime({ precision: 3 }), id: idSchema });
const unreadCount = z.number().int().nonnegative();

const notificationRow = z.object({
  id: z.string(),
  issue: z
    .object({
      id: z.string(),
      kind: z.enum(['task', 'epic', 'story']),
      issue_type: issueTypeSchema.optional(),
      workspace_id: z.string(),
      title: z.string(),
      issue_key: z.string().nullable().optional(),
    })
    .optional(),
  read_at: z.string().nullable(),
  created_at: z.string(),
});

const quotaWarning = z.object({
  kind: z.literal('attachment_quota_warning'),
  payload: z.object({ used_bytes: z.number().nonnegative(), quota_bytes: z.number().positive() }),
});

const credentialExpiring = z.object({
  kind: z.literal('credential_expiring'),
  payload: z.object({ expires_on: z.iso.date().optional() }),
});

const messageOnly = z.object({
  kind: z.enum(['source_done', 'source_reopened', 'source_missing', 'connection_failed', 'comment', 'assigned']),
  payload: z.object({}),
});

const legacyNotification = z.object({
  kind: z.enum(['party_assigned', 'reward_changed', 'thanked']),
  payload: z.object({}),
});

export const newNotificationContent = z.discriminatedUnion('kind', [quotaWarning, credentialExpiring, messageOnly]);
export const notificationContent = z.discriminatedUnion('kind', [
  ...newNotificationContent.options,
  legacyNotification,
]);

export const notificationUnreadCount = defineOperation({
  name: 'notification-unread-count',
  description: 'この組織の自分宛ての未読通知の総数を返す',
  mode: 'read',
  permission: 'organization',
  input: z.object({}),
  output: z.object({ unread_count: unreadCount }),
});

export const notificationList = defineOperation({
  name: 'notification-list',
  description: 'この組織の自分宛ての通知を新しい順に50件読む。未読だけで絞れ、続きのカーソルと未読の総数を返す',
  mode: 'read',
  permission: 'organization',
  input: z.object({ unread_only: z.boolean().optional(), before: cursor.optional() }),
  output: z.object({
    notifications: z.array(
      z.discriminatedUnion('kind', [
        notificationRow.extend(quotaWarning.shape),
        notificationRow.extend(credentialExpiring.shape),
        notificationRow.extend(messageOnly.shape),
        notificationRow.extend(legacyNotification.shape),
      ]),
    ),
    next: cursor.nullable(),
    unread_count: unreadCount,
  }),
});

export const notificationRead = defineOperation({
  name: 'notification-read',
  description: 'この組織の自分宛ての通知を既読にする。すでに既読なら元の日時を返す。他人と別組織の通知は404',
  mode: 'write',
  permission: 'organization',
  input: z.object({ id: idSchema }),
  output: z.object({ id: z.string(), read_at: z.string(), unread_count: unreadCount }),
});

export const notificationReadAll = defineOperation({
  name: 'notification-read-all',
  description: 'この組織の自分宛ての未読通知をすべて既読にし、保存後の未読の総数を返す',
  mode: 'write',
  permission: 'organization',
  input: z.object({}),
  output: z.object({ read_at: z.string(), unread_count: unreadCount }),
});
