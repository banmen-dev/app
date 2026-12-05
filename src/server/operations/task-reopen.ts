// タスクの完了を戻す（task-reopen）。docs/data-model.md の「書き込みの単位」の「完了を戻す」
import { generateKeyBetween } from 'fractional-indexing';
import { now } from '../../shared/clock.ts';
import { taskReopen, type TaskReopenConflictReason } from '../../shared/operations/task/index.ts';
import {
  previousStatementChanged,
  type ExpressionBuilder,
  type OrganizationDb,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import { implement } from './implement.ts';
import { activeSprint, openSprint } from './sprint.ts';
import { actorUserIdOf, changeLogColumns, openWorkspace, throwIfClosed } from './write-guards.ts';

type From = Pick<QueryCreator<OrganizationTables>, 'selectFrom'>;

function reopenConflict(reason: TaskReopenConflictReason): ApiError {
  return new ApiError(409, 'conflict', { reason });
}

// 現在の依頼回の記録、または依頼回との接続前の旧記録だけを戻す。
// 固定時計で過去回と現在回の完了日時が同じでも、過去回の参照を選ばない。
function currentCompletion(
  eb: Pick<
    ExpressionBuilder<OrganizationTables, keyof OrganizationTables>,
    'or' | 'and' | 'not' | 'exists' | 'selectFrom'
  >,
  workspaceId: string,
  taskId: string,
) {
  const current = eb
    .selectFrom('review_request_cycles as cycle')
    .innerJoin('task_sources as source', (join) =>
      join
        .onRef('source.task_id', '=', 'cycle.task_id')
        .onRef('source.review_cycle', '=', 'cycle.review_cycle')
        .on('source.workspace_id', '=', workspaceId),
    )
    .select('cycle.task_id')
    .where('cycle.task_id', '=', taskId);
  return eb.or([
    eb.and([
      eb.not(eb.exists(current.where('cycle.completion_id', 'is not', null))),
      eb.not(
        eb.exists(
          eb
            .selectFrom('review_request_cycles as linked')
            .innerJoin('tasks as linked_task', (join) =>
              join.onRef('linked_task.id', '=', 'linked.task_id').on('linked_task.workspace_id', '=', workspaceId),
            )
            .select('linked.task_id')
            .where('linked.task_id', '=', taskId)
            .whereRef('linked.completion_id', '=', 'completions.id'),
        ),
      ),
    ]),
    eb.exists(current.whereRef('cycle.completion_id', '=', 'completions.id')),
  ]);
}

// 完了を戻せない理由。戻せるなら null。task-reopen の断りと、task-detail と sprint-board の reopenable が同じ判定を使う。
// - not_found: バックログのタスクでない（受信箱やアーカイブ。取り込んだタスクを完了にした後、親を配下ごと削除するとアーカイブへ移る）。
//   task-reopen はバックログのタスクだけを読むので、404 になる
// - not_completed: 完了していない
// - sprint_closed: スプリントに入ったまま完了していて、そのスプリントが進行中でない（終了したか削除した）。
//   完了で始まっていないスプリントからは外れる（task-complete）ので、始まっていないスプリントの中の完了したタスクはふつう無い。あれば同じに断る
//   ストーリーの配下のサブタスクは、始まっていないスプリントの中でも戻せる（inStory と sprintPlanned。配下のスプリントは親に従い、
//   持ち越した完了済みの配下は親と一緒に先のスプリントへ移るので、戻せるかは親の完了で決める。#1932）
// - parent_completed: 親のストーリーが完了している
export function reopenBlockOf(state: {
  tray: string;
  completedAt: string | null;
  sprintId: string | null;
  sprintActive: boolean;
  sprintPlanned?: boolean;
  inStory?: boolean;
  parentCompleted: boolean;
}): TaskReopenConflictReason | 'not_found' | null {
  if (state.tray !== 'backlog') return 'not_found';
  if (state.completedAt === null) return 'not_completed';
  const sprintOpen = state.sprintActive || (state.inStory === true && state.sprintPlanned === true);
  if (state.sprintId !== null && !sprintOpen) return 'sprint_closed';
  if (state.parentCompleted) return 'parent_completed';
  return null;
}

// 戻すタスクと、戻す完了の記録（completed_at が tasks.completed_at と同じ行。レビューの再依頼で複数ありうる）、
// 完了の前の列、先頭の完了でない列を1回の batch() で読む。バックログの削除していないタスクだけ。ワークスペースで必ず絞る
async function readReopenTarget(db: OrganizationDb, workspaceId: string, taskId: string) {
  const organizationId = db.organizationId;
  const [taskResult, completionResult, firstResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .leftJoin('delegatees', (join) =>
          join.onRef('delegatees.id', '=', 'tasks.delegatee_id').on('delegatees.organization_id', '=', organizationId),
        )
        .leftJoin('sprints', (join) =>
          join.onRef('sprints.id', '=', 'tasks.sprint_id').on('sprints.workspace_id', '=', workspaceId),
        )
        .leftJoin('stories', (join) =>
          join.onRef('stories.id', '=', 'tasks.story_id').on('stories.workspace_id', '=', workspaceId),
        )
        .leftJoin('users', (join) =>
          join.onRef('users.id', '=', 'tasks.completed_by').on('users.organization_id', '=', organizationId),
        )
        .leftJoin('board_columns as current', (join) =>
          join.onRef('current.id', '=', 'tasks.column_id').on('current.workspace_id', '=', workspaceId),
        )
        .select([
          'tasks.id',
          'tasks.tray',
          'tasks.story_id',
          'tasks.sprint_id',
          'tasks.column_id',
          'tasks.completed_at',
          'tasks.completed_by',
          'tasks.delegatee_id',
          'delegatees.name as delegatee_name',
          'delegatees.deleted_at as delegatee_deleted_at',
          'users.name as completed_by_name',
          'current.name as column_name',
          'sprints.status as sprint_status',
          'sprints.deleted_at as sprint_deleted_at',
          'stories.completed_at as story_completed_at',
        ])
        .where('tasks.id', '=', taskId)
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.tray', '=', 'backlog')
        .where('tasks.deleted_at', 'is', null),
    ),
    db.statement((q) =>
      q
        .selectFrom('completions')
        .innerJoin('tasks', (join) =>
          join
            .onRef('tasks.id', '=', 'completions.task_id')
            .onRef('tasks.completed_at', '=', 'completions.completed_at')
            .on('tasks.workspace_id', '=', workspaceId),
        )
        .leftJoin('board_columns as previous', (join) =>
          join
            .onRef('previous.id', '=', 'completions.previous_column_id')
            .on('previous.workspace_id', '=', workspaceId)
            .on('previous.deleted_at', 'is', null)
            .on('previous.is_done', '=', 0),
        )
        .select(['completions.id', 'previous.id as previous_column_id', 'previous.name as previous_column_name'])
        .where('completions.task_id', '=', taskId)
        .where('completions.workspace_id', '=', workspaceId)
        .where((eb) => currentCompletion(eb, workspaceId, taskId))
        .orderBy('completions.id', 'desc')
        .limit(1),
    ),
    db.statement((q) =>
      q
        .selectFrom('board_columns')
        .select(['board_columns.id', 'board_columns.name'])
        .where('board_columns.workspace_id', '=', workspaceId)
        .where('board_columns.is_done', '=', 0)
        .where('board_columns.deleted_at', 'is', null)
        .orderBy('board_columns.position')
        .orderBy('board_columns.id')
        .limit(1),
    ),
  ] as const);
  const task = taskResult.rows[0];
  if (task === undefined) return undefined;
  return { task, completion: completionResult.rows[0] ?? null, firstColumn: firstResult.rows[0] ?? null };
}

type ReopenTarget = NonNullable<Awaited<ReturnType<typeof readReopenTarget>>>;

// 読んだ状態から、戻せない理由を投げる。戻せるなら何もしない
function throwIfNotReopenable(target: Awaited<ReturnType<typeof readReopenTarget>>): asserts target is ReopenTarget {
  if (target === undefined) throw new ApiError(404, 'not_found');
  const { task } = target;
  const reason = reopenBlockOf({
    tray: task.tray,
    completedAt: task.completed_at,
    sprintId: task.sprint_id,
    sprintActive: task.sprint_status === 'active' && task.sprint_deleted_at === null,
    sprintPlanned: task.sprint_status === 'planned' && task.sprint_deleted_at === null,
    inStory: task.story_id !== null,
    parentCompleted: task.story_completed_at !== null,
  });
  if (reason === 'not_found') throw new ApiError(404, 'not_found');
  if (reason !== null) throw reopenConflict(reason);
}

// 自分の履歴の行がある、という条件。記録の削除は、これで自分の更新が通ったことを見る
// （履歴は直前の UPDATE が行を変えたときだけ入り、id はこの要求だけの値なので、止めた時計でも負けた要求とは一致しない）
function ownLog(from: From, workspaceId: string, logId: string) {
  return from
    .selectFrom('change_logs')
    .select('change_logs.id')
    .where('change_logs.id', '=', logId)
    .where('change_logs.workspace_id', '=', workspaceId);
}

// 戻す列と位置。進行中のスプリントの中で完了したタスクだけ。完了の前の列（削除していない完了でない列）か、無ければ先頭の完了でない列の、
// そのスプリントでの末尾。完了でない列が1つも無ければ、戻す先が無いので 409 の changed で断る（スプリントの中のタスクは列を空にできない。
// 列の削除は完了でない列を最後の1つまで残すので、ふつうは無い）
async function destinationOf(db: OrganizationDb, workspaceId: string, target: ReopenTarget) {
  const sprintId = target.task.sprint_id;
  if (sprintId === null) return null;
  const column =
    target.completion?.previous_column_id != null
      ? { id: target.completion.previous_column_id, name: target.completion.previous_column_name }
      : target.firstColumn;
  if (column === null) throw reopenConflict('changed');
  const last = await db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select('tasks.column_position')
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.sprint_id', '=', sprintId)
        .where('tasks.column_id', '=', column.id)
        .where('tasks.column_position', 'is not', null)
        .where('tasks.deleted_at', 'is', null)
        .orderBy('tasks.column_position', 'desc')
        .limit(1),
    ),
  );
  return { sprintId, column, position: generateKeyBetween(last?.column_position ?? null, null) };
}

// 書く順は、tasks の条件つきの UPDATE、change_logs（直前の文が変えたときだけ）、completions の削除。
// completions の削除（と依頼回の接続の解除）は自分の履歴が入ったことを条件にする。2つの要求が同時に戻しても、後の要求の UPDATE は完了した日時が変わって通らず、何も書かない
export const taskReopenOperation = implement(taskReopen, async ({ db, actor, workspace, input }) => {
  const userId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const taskId = input.task_id;

  const target = await readReopenTarget(db, workspaceId, taskId);
  throwIfNotReopenable(target);
  const { task, completion } = target;
  const completedAt = task.completed_at!;
  const destination = await destinationOf(db, workspaceId, target);

  const at = now();
  const reopenedAt = at.toISOString();
  const logId = uuidv7(at);
  const sprintId = task.sprint_id;
  const changes: Record<string, [unknown, unknown]> = {
    completed_at: [completedAt, null],
    completed_by: [
      task.completed_by === null ? null : { id: task.completed_by, name: task.completed_by_name ?? '' },
      null,
    ],
  };
  const clearDelegatee = task.delegatee_id !== null && task.delegatee_deleted_at !== null;
  if (clearDelegatee) changes.delegatee = [{ id: task.delegatee_id, name: task.delegatee_name ?? '' }, null];
  if (destination !== null) {
    changes.column = [
      task.column_id === null ? null : { id: task.column_id, name: task.column_name },
      { id: destination.column.id, name: destination.column.name },
    ];
  }

  const results = await db.batch([
    // 1. tasks。読んだ完了した日時のまま、読んだ完了の記録のまま、読んだスプリントのまま（進行中）、親のストーリーが未完了、
    // 閉じていないワークスペース
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set({
          completed_at: null,
          completed_by: null,
          ...(clearDelegatee ? { delegatee_id: null } : {}),
          updated_at: reopenedAt,
          ...(destination === null ? {} : { column_id: destination.column.id, column_position: destination.position }),
        })
        .where('id', '=', taskId)
        .where('workspace_id', '=', workspaceId)
        .where('tray', '=', 'backlog')
        .where('delegatee_id', 'is', task.delegatee_id)
        // 読んだ後に名簿が削除された場合は変更競合にし、再読後に外してから戻す。
        .where((eb) =>
          task.delegatee_id === null
            ? eb.val(true)
            : eb.exists(
                eb
                  .selectFrom('delegatees')
                  .select('id')
                  .where('id', '=', task.delegatee_id)
                  .where('organization_id', '=', organizationId)
                  .where('deleted_at', 'is', task.delegatee_deleted_at),
              ),
        )
        .where('deleted_at', 'is', null)
        .where('completed_at', '=', completedAt)
        .where('sprint_id', sprintId === null ? 'is' : '=', sprintId)
        .where((eb) =>
          eb.and([
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
            // 読んだ完了の記録が今も在る（記録が無かったなら、同じ完了日時の記録が今も無い）。止めた時計（DEV_NOW）では、読んでから
            // 書くまでに別の要求が戻して同じ時刻にもう一度完了にすると、完了日時は同じまま記録だけが替わるため
            completion === null
              ? eb.not(
                  eb.exists(
                    eb
                      .selectFrom('completions')
                      .select('completions.id')
                      .where('completions.workspace_id', '=', workspaceId)
                      .where('completions.task_id', '=', taskId)
                      .where('completions.completed_at', '=', completedAt),
                  ),
                )
              : eb.exists(
                  eb
                    .selectFrom('completions')
                    .select('completions.id')
                    .where('completions.id', '=', completion.id)
                    .where('completions.workspace_id', '=', workspaceId)
                    .where((cb) => currentCompletion(cb, workspaceId, taskId)),
                ),
            eb.not(
              eb.exists(
                eb
                  .selectFrom('stories')
                  .select('stories.id')
                  .whereRef('stories.id', '=', 'tasks.story_id')
                  .where('stories.workspace_id', '=', workspaceId)
                  .where('stories.completed_at', 'is not', null),
              ),
            ),
            // 読んだスプリントが進行中のまま（配下のサブタスクは、始まっていないスプリントのままでもよい）
            ...(sprintId === null
              ? []
              : task.story_id === null
                ? [eb.exists(activeSprint(q, workspaceId).where('act.id', '=', sprintId))]
                : [eb.exists(openSprint(q, workspaceId, sprintId))]),
            // 戻す列が今も削除されていない
            ...(destination === null
              ? []
              : [
                  eb.exists(
                    q
                      .selectFrom('board_columns as target')
                      .select('target.id')
                      .where('target.id', '=', destination.column.id)
                      .where('target.workspace_id', '=', workspaceId)
                      .where('target.deleted_at', 'is', null)
                      .where('target.is_done', '=', 0),
                  ),
                ]),
          ]),
        ),
    ),
    // 2. change_logs。直前の UPDATE が行を変えたときだけ
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(logId).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(userId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.val(taskId).as('entity_id'),
              eb.val('reopen').as('action'),
              eb.val(JSON.stringify(changes)).as('changes_json'),
              eb.val(reopenedAt).as('created_at'),
            ])
            .where(previousStatementChanged),
        ),
    ),
    // 3. completions。戻した完了の記録を消す（前の完了の記録は残る）
    ...(completion === null
      ? []
      : [
          db.statement((q) =>
            q
              .updateTable('review_request_cycles')
              .set({ completion_id: null })
              .where('task_id', '=', taskId)
              .where('completion_id', '=', completion.id)
              .where((eb) =>
                eb.and([
                  eb.exists(ownLog(q, workspaceId, logId)),
                  eb.exists(
                    q.selectFrom('tasks').select('id').where('id', '=', taskId).where('workspace_id', '=', workspaceId),
                  ),
                ]),
              ),
          ),
          db.statement((q) =>
            q
              .deleteFrom('completions')
              .where('completions.id', '=', completion.id)
              .where('completions.workspace_id', '=', workspaceId)
              .where((eb) => eb.exists(ownLog(q, workspaceId, logId))),
          ),
        ]),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 読んでから書くまでに、閉じたか、消えたか、別の要求が先に戻したか、スプリントが終わったか、親のストーリーが完了したか、
    // 戻してからもう一度完了にされた（完了した日時か、完了の記録が変わった）か、戻す列が削除された
    await throwIfClosed(db, workspaceId);
    throwIfNotReopenable(await readReopenTarget(db, workspaceId, taskId));
    throw reopenConflict('changed');
  }
  return {
    task_id: taskId,
    sprint_id: sprintId,
    column_id: destination === null ? null : destination.column.id,
  };
});
