// アーカイブの一覧（archive-list）、取り込んだタスクをアーカイブへ移す書き込み（task-archive）、受信箱へ戻す書き込み（archive-to-inbox）。
// docs/data-model.md の「書き込みの単位」の「タスクのアーカイブ」「アーカイブから受信箱へ」
import { now } from '../../shared/clock.ts';
import { ARCHIVE_LIST_LIMIT, archiveList, archiveToInbox, taskArchive } from '../../shared/operations/task/index.ts';
import {
  jsonList,
  jsonPairRows,
  tailPosition,
  uuidv7Sql,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { implement } from './implement.ts';
import { lastTaskPosition } from './tree-delete.ts';
import { actorUserIdOf, changeLogColumns, openWorkspace, throwIfClosed } from './write-guards.ts';

type From = Pick<QueryCreator<OrganizationTables>, 'selectFrom'>;

// アーカイブの一覧。組織の中の表は、ワークスペースを結合して組織で絞る。共通の表とは結合しない。
// 並びはアーカイブの末尾に振った位置（position）の降順で、新しくアーカイブしたものが先頭に来る
export const archiveListOperation = implement(archiveList, async ({ db, workspace }) => {
  const workspaceId = workspace.workspaceId;
  const archived = (q: From) =>
    q
      .selectFrom('tasks')
      .innerJoin('workspaces as w', 'w.id', 'tasks.workspace_id')
      .innerJoin('task_sources as s', (join) =>
        join.onRef('s.task_id', '=', 'tasks.id').on('s.workspace_id', '=', workspaceId),
      )
      .innerJoin('connections as c', (join) =>
        join.onRef('c.id', '=', 's.connection_id').on('c.workspace_id', '=', workspaceId),
      )
      .where('w.organization_id', '=', db.organizationId)
      .where('tasks.workspace_id', '=', workspaceId)
      .where('tasks.tray', '=', 'archive')
      .where('tasks.deleted_at', 'is', null);

  const [rows, totalRow] = await Promise.all([
    db.rows(
      db.statement((q) =>
        archived(q)
          .leftJoin('repositories as r', (join) =>
            join
              .onRef('r.id', '=', 'tasks.repository_id')
              .on('r.workspace_id', '=', workspaceId)
              .on('r.deleted_at', 'is', null),
          )
          .leftJoin('users as u', (join) =>
            join.onRef('u.id', '=', 'tasks.assignee_user_id').on('u.organization_id', '=', db.organizationId),
          )
          .select([
            'tasks.id',
            'tasks.title',
            's.source_key',
            's.is_source_done',
            's.source_url',
            's.source_container_name',
            'c.name as connection_name',
            'r.id as repository_id',
            'r.name as repository_name',
            'u.id as assignee_id',
            'u.name as assignee_name',
          ])
          .orderBy('tasks.position', 'desc')
          .orderBy('tasks.id', 'desc')
          .limit(ARCHIVE_LIST_LIMIT),
      ),
    ),
    db.first(db.statement((q) => archived(q).select((eb) => eb.fn.countAll<number>().as('n')))),
  ]);

  // アーカイブした人と日時は、アーカイブへ移した履歴（{"tray": [前, "archive"]}）の新しいものから読む
  const ids = rows.map((row) => row.id);
  const logs =
    ids.length === 0
      ? []
      : await db.rows(
          db.statement((q) =>
            q
              .selectFrom('change_logs as l')
              .leftJoin('users as u', (join) =>
                join.onRef('u.id', '=', 'l.actor_user_id').on('u.organization_id', '=', db.organizationId),
              )
              .select(['l.entity_id', 'l.created_at', 'u.id as actor_id', 'u.name as actor_name'])
              .where('l.organization_id', '=', db.organizationId)
              .where('l.workspace_id', '=', workspaceId)
              .where('l.entity_type', '=', 'task')
              .where('l.entity_id', 'in', jsonList(ids))
              .where((eb) => eb(eb.fn('json_extract', [eb.ref('l.changes_json'), eb.val('$.tray[1]')]), '=', 'archive'))
              .orderBy('l.created_at', 'desc')
              .orderBy('l.id', 'desc'),
          ),
        );
  const latest = new Map<string, (typeof logs)[number]>();
  for (const log of logs) if (!latest.has(log.entity_id)) latest.set(log.entity_id, log);

  return {
    tasks: rows.map((row) => {
      const log = latest.get(row.id);
      return {
        id: row.id,
        title: row.title,
        source_key: row.source_key,
        is_source_done: row.is_source_done === 1,
        source_url: row.source_url,
        source_container_name: row.source_container_name,
        connection_name: row.connection_name,
        repository: row.repository_id === null ? null : { id: row.repository_id, name: row.repository_name ?? '' },
        assignee: row.assignee_id === null ? null : { id: row.assignee_id, name: row.assignee_name ?? '' },
        archived_at: log?.created_at ?? null,
        archived_by:
          log === undefined || log.actor_id === null ? null : { id: log.actor_id, name: log.actor_name ?? '' },
      };
    }),
    total: Number(totalRow?.n ?? 0),
  };
});

// 選んだ全件が、読んだときの状態のまま（updated_at が読んだ値と同じ）で、期待する置き場所にある、という条件（件数が選んだ数と等しい）。
// 書く文のすべてが持つ。どの書き込みも updated_at を進めるので、読んでから書くまでに誰かが動かしたタスクが混じれば、何も書かない
function unchangedSince(
  q: From,
  workspaceId: string,
  rows: readonly { id: string; updated_at: string }[],
  trays: readonly ('inbox' | 'backlog' | 'archive')[],
  importedOnly: boolean,
) {
  const query = q
    .selectFrom('tasks as g')
    .innerJoin(jsonPairRows(rows.map((row) => [row.id, row.updated_at] as const)).as('p'), 'p.id', 'g.id')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('g.workspace_id', '=', workspaceId)
    .where('g.tray', 'in', trays)
    .where('g.deleted_at', 'is', null)
    .whereRef('g.updated_at', '=', 'p.pos');
  return importedOnly ? query.where('g.is_imported', '=', 1) : query;
}

export const taskArchiveOperation = implement(taskArchive, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const taskIds = input.task_ids;
  const count = taskIds.length;

  // 選んだタスクを読む。このワークスペースに無いもの（別の組織、別のワークスペース、削除済みを含む）が1件でもあれば 404
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .innerJoin('workspaces as w', 'w.id', 'tasks.workspace_id')
        .leftJoin('stories as st', (join) =>
          join.onRef('st.id', '=', 'tasks.story_id').on('st.workspace_id', '=', workspaceId),
        )
        .leftJoin('sprints as sp', (join) =>
          join.onRef('sp.id', '=', 'tasks.sprint_id').on('sp.workspace_id', '=', workspaceId),
        )
        .select([
          'tasks.id',
          'tasks.tray',
          'tasks.is_imported',
          'tasks.updated_at',
          'tasks.completed_at',
          'st.id as story_id',
          'st.title as story_title',
          'sp.id as sprint_id',
          'sp.name as sprint_name',
          'sp.start_on as sprint_start_on',
          'sp.end_on as sprint_end_on',
        ])
        .where('w.organization_id', '=', organizationId)
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.deleted_at', 'is', null)
        .where('tasks.id', 'in', jsonList(taskIds)),
    ),
  );
  if (rows.length !== count) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  await throwIfClosed(db, workspaceId);
  if (rows.some((row) => row.is_imported !== 1)) throw new ApiError(409, 'conflict', { reason: 'not_imported' });
  if (rows.some((row) => row.tray === 'archive')) throw new ApiError(409, 'conflict', { reason: 'already_archived' });
  if (rows.some((row) => row.completed_at !== null)) throw new ApiError(409, 'conflict', { reason: 'completed' });

  const at = now();
  const archivedAt = at.toISOString();
  const guard = (q: From) => unchangedSince(q, workspaceId, rows, ['inbox', 'backlog'], true);
  // 履歴の中身は、読んだ値から組む。外した親（{id, title}）とスプリント（{id, name}。名前が空なら期間）を添える
  const changesOf = (row: (typeof rows)[number]) => {
    const changes: Record<string, unknown> = {};
    if (row.story_id !== null) changes.story = [{ id: row.story_id, title: row.story_title }, null];
    if (row.sprint_id !== null) {
      const name = row.sprint_name ?? `${row.sprint_start_on}〜${row.sprint_end_on}`;
      changes.sprint = [{ id: row.sprint_id, name }, null];
    }
    changes.tray = [row.tray, 'archive'];
    return JSON.stringify(changes);
  };
  const changePairs = jsonPairRows(rows.map((row) => [row.id, changesOf(row)] as const));

  const results = await db.batch([
    // 履歴を先に置く（移した後は、読んだ状態の条件に当たらなくなるため）
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('tasks as t')
            .innerJoin(changePairs.as('c'), 'c.id', 't.id')
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.ref('t.id').as('entity_id'),
              eb.val('update').as('action'),
              eb.ref('c.pos').as('changes_json'),
              eb.val(archivedAt).as('created_at'),
            ])
            .where('t.workspace_id', '=', workspaceId)
            .where((eb) =>
              eb.and([
                eb.exists(openWorkspace(q, organizationId, workspaceId)),
                eb(eb.selectFrom(guard(q).as('c')).select('c.n'), '=', count),
              ]),
            ),
        ),
    ),
    // スプリントに入っていたタスクの行を removed で閉じる
    db.statement((q) =>
      q
        .updateTable('sprint_entries')
        .set({ ended_at: archivedAt, outcome: 'removed' })
        .where('workspace_id', '=', workspaceId)
        .where('ended_at', 'is', null)
        .where('task_id', 'in', jsonList(taskIds))
        .where((eb) =>
          eb.and([
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
            eb(eb.selectFrom(guard(q).as('c')).select('c.n'), '=', count),
          ]),
        ),
    ),
    // アーカイブの末尾に、元の並び（position、id の順）のまま振り、親、スプリント、列を外す
    db.statement((q) =>
      q
        .updateTable('tasks')
        .from(
          q
            .selectFrom('tasks as t')
            .select((eb) => [
              't.id as id',
              tailPosition(
                lastTaskPosition(q, workspaceId, 'archive'),
                eb.fn.agg<number>('row_number').over((ob) => ob.orderBy('t.position').orderBy('t.id')),
                eb.fn.countAll<number>().over(),
              ).as('position'),
            ])
            .where('t.workspace_id', '=', workspaceId)
            .where('t.id', 'in', jsonList(taskIds))
            .where((eb) =>
              eb.and([
                eb.exists(openWorkspace(q, organizationId, workspaceId)),
                eb(eb.selectFrom(guard(q).as('c')).select('c.n'), '=', count),
              ]),
            )
            .as('n'),
        )
        .set((eb) => ({
          tray: 'archive',
          story_id: null,
          sprint_id: null,
          column_id: null,
          column_position: null,
          position: eb.ref('n.position'),
          updated_at: archivedAt,
        }))
        .whereRef('tasks.id', '=', 'n.id')
        .where('tasks.workspace_id', '=', workspaceId),
    ),
  ]);

  const archived = results.at(-1)?.changes ?? 0;
  if (archived !== count) {
    // 閉じていれば 409 の workspace_closed。そうでなければ、読んでから書くまでに別の要求が動かしたので、何も書かれていない
    await throwIfClosed(db, workspaceId);
    throw new ApiError(409, 'conflict');
  }
  return { archived };
});

export const archiveToInboxOperation = implement(archiveToInbox, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const taskIds = input.task_ids;
  const count = taskIds.length;

  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .innerJoin('workspaces as w', 'w.id', 'tasks.workspace_id')
        .select(['tasks.id', 'tasks.tray', 'tasks.updated_at'])
        .where('w.organization_id', '=', organizationId)
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.deleted_at', 'is', null)
        .where('tasks.id', 'in', jsonList(taskIds)),
    ),
  );
  if (rows.length !== count) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  await throwIfClosed(db, workspaceId);
  if (rows.some((row) => row.tray !== 'archive')) throw new ApiError(409, 'conflict', { reason: 'not_in_archive' });

  const at = now();
  const restoredAt = at.toISOString();
  const guard = (q: From) => unchangedSince(q, workspaceId, rows, ['archive'], false);

  const results = await db.batch([
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('tasks as t')
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.ref('t.id').as('entity_id'),
              eb.val('update').as('action'),
              eb.val(JSON.stringify({ tray: ['archive', 'inbox'] })).as('changes_json'),
              eb.val(restoredAt).as('created_at'),
            ])
            .where('t.workspace_id', '=', workspaceId)
            .where('t.id', 'in', jsonList(taskIds))
            .where((eb) =>
              eb.and([
                eb.exists(openWorkspace(q, organizationId, workspaceId)),
                eb(eb.selectFrom(guard(q).as('c')).select('c.n'), '=', count),
              ]),
            ),
        ),
    ),
    // 受信箱の一覧は届いた日時の新しい順なので、戻した日時を届いた日時にして先頭に出す（200件を超える受信箱でも戻したものが見える）
    db.statement((q) =>
      q
        .updateTable('task_sources')
        .set({ last_received_at: restoredAt })
        .where('workspace_id', '=', workspaceId)
        .where('task_id', 'in', jsonList(taskIds))
        .where((eb) =>
          eb.and([
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
            eb(eb.selectFrom(guard(q).as('c')).select('c.n'), '=', count),
          ]),
        ),
    ),
    // 受信箱の末尾に、アーカイブの並びのまま振る
    db.statement((q) =>
      q
        .updateTable('tasks')
        .from(
          q
            .selectFrom('tasks as t')
            .select((eb) => [
              't.id as id',
              tailPosition(
                lastTaskPosition(q, workspaceId, 'inbox'),
                eb.fn.agg<number>('row_number').over((ob) => ob.orderBy('t.position').orderBy('t.id')),
                eb.fn.countAll<number>().over(),
              ).as('position'),
            ])
            .where('t.workspace_id', '=', workspaceId)
            .where('t.id', 'in', jsonList(taskIds))
            .where((eb) =>
              eb.and([
                eb.exists(openWorkspace(q, organizationId, workspaceId)),
                eb(eb.selectFrom(guard(q).as('c')).select('c.n'), '=', count),
              ]),
            )
            .as('n'),
        )
        .set((eb) => ({
          tray: 'inbox',
          position: eb.ref('n.position'),
          // 今日やるの印は、アーカイブの間に古くなるので外す。完了したままアーカイブへ移ったタスクを戻すと、受信箱で完了の印が見えず、アーカイブもできなくなる。レビューの再依頼で戻すときと同じに未完了へ戻す
          completed_at: null,
          completed_by: null,
          today_on: null,
          updated_at: restoredAt,
        }))
        .whereRef('tasks.id', '=', 'n.id')
        .where('tasks.workspace_id', '=', workspaceId),
    ),
  ]);

  const restored = results.at(-1)?.changes ?? 0;
  if (restored !== count) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(409, 'conflict');
  }
  return { restored };
});
