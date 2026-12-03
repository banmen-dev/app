import { now } from '../../shared/clock.ts';
import { issueTypeSchema } from '../../shared/story.ts';
import type { OutputOf } from '../../shared/operations/define.ts';
import {
  notificationContent,
  notificationList,
  notificationRead,
  notificationReadAll,
  notificationUnreadCount,
} from '../../shared/operations/notification.ts';
import type { OrganizationDb } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';
import { issueKeyFields } from './issue-key.ts';
import { actorUserIdOf } from './write-guards.ts';

function unreadCountStatement(db: OrganizationDb, userId: string) {
  return db.statement((q) =>
    q
      .selectFrom('notifications as n')
      .innerJoin('users as recipient', 'recipient.id', 'n.user_id')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('recipient.organization_id', '=', db.organizationId)
      .where('recipient.id', '=', userId)
      .where('n.read_at', 'is', null),
  );
}

export const notificationUnreadCountOperation = implement(notificationUnreadCount, async ({ db, actor }) => {
  const [count] = await db.batch([unreadCountStatement(db, actorUserIdOf(actor))]);
  return { unread_count: Number(count.rows[0]?.count ?? 0) };
});

export const notificationListOperation = implement(notificationList, async ({ db, actor, input }) => {
  const userId = actorUserIdOf(actor);
  // カーソルの行が消えていても、値の比較で続きを読める。
  const [list, count] = await db.batch([
    db.statement((q) =>
      q
        .withRecursive('notification_page', (cte) => {
          let query = cte
            .selectFrom('notifications as n')
            .innerJoin('users as recipient', 'recipient.id', 'n.user_id')
            .leftJoin('workspaces as w', (join) => {
              const scoped = join
                .onRef('w.id', '=', 'n.workspace_id')
                .on('w.organization_id', '=', db.organizationId)
                .on('w.deleted_at', 'is', null);
              return actor.isAdmin
                ? scoped
                : scoped.on((eb) =>
                    eb.exists(
                      eb
                        .selectFrom('memberships as m')
                        .select('m.id')
                        .whereRef('m.workspace_id', '=', 'w.id')
                        .where('m.user_id', '=', userId)
                        .where('m.left_at', 'is', null),
                    ),
                  );
            })
            .select([
              'n.id',
              'n.kind',
              'n.payload_json',
              'n.read_at',
              'n.created_at',
              'n.task_id',
              'n.epic_id',
              'w.id as workspace_id',
              'w.issue_prefix',
            ])
            .where('recipient.organization_id', '=', db.organizationId)
            .where('recipient.id', '=', userId);
          if (input.unread_only === true) query = query.where('n.read_at', 'is', null);
          const before = input.before;
          if (before !== undefined)
            query = query.where((eb) =>
              eb.or([
                eb('n.created_at', '<', before.created_at),
                eb.and([eb('n.created_at', '=', before.created_at), eb('n.id', '<', before.id)]),
              ]),
            );
          return query.orderBy('n.created_at', 'desc').orderBy('n.id', 'desc').limit(51);
        })
        // 種類を変えた履歴を同じワークスペース内でたどる。UNION は同じ参照を一度だけ読む。
        .withRecursive('issue_refs', (cte) =>
          cte
            .selectFrom('notification_page as p')
            .select((eb) => [
              'p.id as notification_id',
              'p.workspace_id',
              eb.case().when('p.task_id', 'is not', null).then('task').else('epic').end().as('kind'),
              eb.fn.coalesce('p.task_id', 'p.epic_id').as('id'),
            ])
            .where('p.workspace_id', 'is not', null)
            .where((eb) => eb.or([eb('p.task_id', 'is not', null), eb('p.epic_id', 'is not', null)]))
            .union((eb) =>
              eb
                .selectFrom('issue_refs as r')
                .innerJoin('kind_conversions as move', (join) =>
                  join
                    .onRef('move.workspace_id', '=', 'r.workspace_id')
                    .onRef('move.from_kind', '=', 'r.kind')
                    .onRef('move.from_id', '=', 'r.id'),
                )
                .select(['r.notification_id', 'r.workspace_id', 'move.to_kind as kind', 'move.to_id as id']),
            ),
        )
        .with('visible_issues', (cte) =>
          cte
            .selectFrom('issue_refs as r')
            .leftJoin('tasks as t', (join) =>
              join
                .on('r.kind', '=', 'task')
                .onRef('t.id', '=', 'r.id')
                .onRef('t.workspace_id', '=', 'r.workspace_id')
                .on('t.deleted_at', 'is', null),
            )
            .leftJoin('epics as e', (join) =>
              join
                .on('r.kind', '=', 'epic')
                .onRef('e.id', '=', 'r.id')
                .onRef('e.workspace_id', '=', 'r.workspace_id')
                .on('e.deleted_at', 'is', null),
            )
            .leftJoin('stories as s', (join) =>
              join
                .on('r.kind', '=', 'story')
                .onRef('s.id', '=', 'r.id')
                .onRef('s.workspace_id', '=', 'r.workspace_id')
                .on('s.deleted_at', 'is', null),
            )
            .select((eb) => [
              'r.notification_id',
              'r.kind',
              'r.id',
              's.issue_type',
              eb.fn.coalesce('t.title', 'e.title', 's.title').as('title'),
              eb.fn.coalesce('t.issue_number', 'e.issue_number', 's.issue_number').as('issue_number'),
            ])
            .where((eb) => eb.or([eb('t.id', 'is not', null), eb('e.id', 'is not', null), eb('s.id', 'is not', null)])),
        )
        .selectFrom('notification_page as p')
        .leftJoin('visible_issues as issue', 'issue.notification_id', 'p.id')
        .select([
          'p.id',
          'p.kind',
          'p.payload_json',
          'p.read_at',
          'p.created_at',
          'p.workspace_id',
          'p.issue_prefix',
          'issue.kind as issue_kind',
          'issue.id as issue_id',
          'issue.title as issue_title',
          'issue.issue_number',
          'issue.issue_type',
        ])
        .orderBy('p.created_at', 'desc')
        .orderBy('p.id', 'desc'),
    ),
    unreadCountStatement(db, userId),
  ]);
  const rows = list.rows.slice(0, 50);
  const last = rows.at(-1);
  return {
    notifications: rows.map((row) => ({
      id: row.id,
      ...contentOf(row.kind, row.payload_json),
      read_at: row.read_at,
      created_at: row.created_at,
      issue: issueOf(row),
    })),
    next: list.rows.length > 50 && last !== undefined ? { created_at: last.created_at, id: last.id } : null,
    unread_count: Number(count.rows[0]?.count ?? 0),
  };
});

function issueOf(row: {
  workspace_id: string | null;
  issue_prefix: string | null;
  issue_kind: string | null;
  issue_id: string | null;
  issue_title: string | null;
  issue_number: number | null;
  issue_type: string | null;
}): OutputOf<typeof notificationList>['notifications'][number]['issue'] {
  const { workspace_id, issue_kind, issue_id, issue_title } = row;
  if (workspace_id === null || issue_id === null || issue_title === null) return undefined;
  if (issue_kind !== 'task' && issue_kind !== 'epic' && issue_kind !== 'story') return undefined;
  return {
    kind: issue_kind,
    workspace_id,
    id: issue_id,
    title: issue_title,
    ...issueKeyFields(row.issue_prefix, row.issue_number),
    ...(row.issue_type === null ? {} : { issue_type: issueTypeSchema.parse(row.issue_type) }),
  };
}

function contentOf(kind: string, json: string) {
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    // 保存済みの文面データが壊れていても一覧を返す。
  }
  const result = notificationContent.safeParse({ kind, payload });
  if (result.success) return result.data;
  return notificationContent.parse({
    kind,
    payload: kind === 'attachment_quota_warning' ? { used_bytes: 0, quota_bytes: 1 } : {},
  });
}

export const notificationReadOperation = implement(notificationRead, async ({ db, actor, input }) => {
  const userId = actorUserIdOf(actor);
  const [result, count] = await db.batch([
    db.statement((q) =>
      q
        .updateTable('notifications')
        .set((eb) => ({ read_at: eb.fn.coalesce('read_at', eb.val(now().toISOString())) }))
        .where('id', '=', input.id)
        .where('user_id', '=', userId)
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('users')
              .select('id')
              .where('id', '=', userId)
              .where('organization_id', '=', db.organizationId)
              .where('disabled_at', 'is', null),
          ),
        )
        .returning(['id', 'read_at']),
    ),
    unreadCountStatement(db, userId),
  ]);
  const row = result.rows[0];
  if (row === undefined || row.read_at === null) throw new ApiError(404, 'not_found');
  return { id: row.id, read_at: row.read_at, unread_count: Number(count.rows[0]?.count ?? 0) };
});

export const notificationReadAllOperation = implement(notificationReadAll, async ({ db, actor }) => {
  const userId = actorUserIdOf(actor);
  const readAt = now().toISOString();
  const [, count] = await db.batch([
    db.statement((q) =>
      q
        .updateTable('notifications')
        .set({ read_at: readAt })
        .where('read_at', 'is', null)
        .where('user_id', 'in', (eb) =>
          eb
            .selectFrom('users')
            .select('id')
            .where('id', '=', userId)
            .where('organization_id', '=', db.organizationId)
            .where('disabled_at', 'is', null),
        ),
    ),
    db.statement((q) =>
      q
        .selectFrom('users as recipient')
        .leftJoin('notifications as n', (join) =>
          join.onRef('n.user_id', '=', 'recipient.id').on('n.read_at', 'is', null),
        )
        .select((eb) => eb.fn.count<number>('n.id').as('count'))
        .where('recipient.id', '=', userId)
        .where('recipient.organization_id', '=', db.organizationId)
        .where('recipient.disabled_at', 'is', null)
        .groupBy('recipient.id'),
    ),
  ]);
  const recipient = count.rows[0];
  if (recipient === undefined) throw new ApiError(404, 'not_found');
  return { read_at: readAt, unread_count: Number(recipient.count) };
});
