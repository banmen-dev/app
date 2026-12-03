import type { Expression, QueryCreator, SqlBool } from 'kysely';
import type { z } from 'zod';
import { newNotificationContent } from '../../shared/operations/notification.ts';
import type { OrganizationDb } from './entries.ts';
import { jsonPairRows } from './json-list.ts';
import type { OrganizationTables } from './tables.ts';

type Content = z.input<typeof newNotificationContent>;
type NotificationRefs = {
  workspace_id?: string;
  task_id?: string;
  epic_id?: string;
  connection_id?: string;
  actor_user_id?: string;
};
type Delivery = { created_at: string } & (
  | Extract<Content, { kind: 'attachment_quota_warning' }>
  | (Exclude<Content, { kind: 'attachment_quota_warning' }> & NotificationRefs)
);

// 呼び出し元の batch に足す文。受取人の組織・有効状態を挿入時に確かめる。
export function insertNotifications(
  db: OrganizationDb,
  recipients: readonly (readonly [userId: string, notificationId: string])[],
  notification: Delivery,
  eligible?: (q: QueryCreator<OrganizationTables>) => Expression<SqlBool>,
) {
  const { kind, payload } = newNotificationContent.parse(notification);
  const refs: NotificationRefs = notification.kind === 'attachment_quota_warning' ? {} : notification;
  return db.statement((q) =>
    q
      .insertInto('notifications')
      .columns([
        'id',
        'user_id',
        'kind',
        'payload_json',
        'created_at',
        'workspace_id',
        'task_id',
        'epic_id',
        'connection_id',
        'actor_user_id',
      ])
      .expression((eb) => {
        let rows = eb
          .selectFrom(jsonPairRows(recipients).as('candidate'))
          .innerJoin('users', 'users.id', 'candidate.id')
          .select([
            'candidate.pos as id',
            'users.id as user_id',
            eb.val(kind).as('kind'),
            eb.val(JSON.stringify(payload)).as('payload_json'),
            eb.val(notification.created_at).as('created_at'),
            eb.val(refs.workspace_id ?? null).as('workspace_id'),
            eb.val(refs.task_id ?? null).as('task_id'),
            eb.val(refs.epic_id ?? null).as('epic_id'),
            eb.val(refs.connection_id ?? null).as('connection_id'),
            eb.val(refs.actor_user_id ?? null).as('actor_user_id'),
          ])
          .where('users.organization_id', '=', db.organizationId)
          .where('users.disabled_at', 'is', null);
        if (kind === 'attachment_quota_warning') rows = rows.where('users.is_admin', '=', 1);
        if (refs.workspace_id !== undefined) {
          rows = rows.where(
            eb.exists(
              eb
                .selectFrom('workspaces')
                .select('id')
                .where('id', '=', refs.workspace_id)
                .where('organization_id', '=', db.organizationId)
                .where('deleted_at', 'is', null),
            ),
          );
        }
        return eligible === undefined ? rows : rows.where(eligible(q));
      })
      .onConflict((oc) => oc.column('id').doNothing()),
  );
}
