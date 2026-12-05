import { issueTypeSchema, type IssueType } from '../../shared/story.ts';
import { generateKeyBetween } from 'fractional-indexing';
import { monthIn, now, todayIn } from '../../shared/clock.ts';
import { backlogTree, taskComplete, taskCreate, taskMove } from '../../shared/operations/task/index.ts';
import { searchWordsOf } from '../../shared/backlog-filter.ts';
import {
  backlogTasksUnder,
  backlogTasksUnderStories,
  previousStatementChanged,
  sprintLeftLogSql,
  titleOrIssueKeyContainsAll,
  unindexed,
  type ExpressionBuilder,
  type OrganizationDb,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import {
  categoryConflict,
  categoryRow,
  readCategoryRef,
  readRepositoryRef,
  refOf,
  repositoryRow,
} from './definition-refs.ts';
import { implement } from './implement.ts';
import { findIssueByKey, issueKeyFields, issueKeyOf, issueKeyStatement } from './issue-key.ts';
import { sprintRefColumns, sprintRefOf, type SprintRefRow } from './sprint-refs.ts';
import { firstColumn, openSprint } from './sprint.ts';
import { assertStartNotAfterDueOpen } from './start-on.ts';
import {
  MAX_TIES,
  moveConflict,
  placeAfter,
  placeFirst,
  placeLast,
  type MovePlan,
  type Positioned,
} from './move-position.ts';
import {
  activeMemberName,
  actorUserIdOf,
  changeLogColumns,
  mayDeleteOwned,
  openWorkspace,
  throwIfClosed,
} from './write-guards.ts';

type Tables = OrganizationTables;

// 起票で、親の配下（親なしなら親のないタスク）の末尾の位置を決めるために、いちばん後ろの行の position を読む文
export function lastPositionStatement(db: OrganizationDb, workspaceId: string, storyId: string | null) {
  return db.statement((q) =>
    backlogTasksUnder(q, workspaceId, storyId).select('tasks.position').orderBy('tasks.position', 'desc').limit(1),
  );
}

// 削除していない親の行。stories はストーリー、バグ、タスクで共用する
function storyRow(from: Pick<QueryCreator<Tables>, 'selectFrom'>, workspaceId: string, storyId: string) {
  return from
    .selectFrom('stories')
    .where('stories.id', '=', storyId)
    .where('stories.workspace_id', '=', workspaceId)
    .where('stories.deleted_at', 'is', null);
}

// 同じワークスペースのサブタスクを親に指定したときだけ、断る理由を返す。
async function rejectInvalidParent(db: OrganizationDb, workspaceId: string, parentId: string): Promise<never> {
  const subtask = await db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select('tasks.id')
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.id', '=', parentId)
        .where('tasks.deleted_at', 'is', null),
    ),
  );
  if (subtask !== undefined) throw new ApiError(409, 'conflict', { reason: 'subtask_cannot_have_children' });
  throw new ApiError(404, 'not_found');
}

// 新しく親にする課題を読む。無ければ 404、完了していれば 409 の conflict。
// sprint_id は親の入っているスプリント（配下のサブタスクはこれに従う。#1932）
async function readParentStory(db: OrganizationDb, workspaceId: string, storyId: string) {
  const story = await db.first(
    db.statement((q) =>
      storyRow(q, workspaceId, storyId).select([
        'stories.id',
        'stories.title',
        'stories.completed_at',
        'stories.sprint_id',
      ]),
    ),
  );
  if (story === undefined) return rejectInvalidParent(db, workspaceId, storyId);
  if (story.completed_at !== null) throw new ApiError(409, 'conflict');
  return { id: story.id, title: story.title, sprintId: story.sprint_id };
}

// 作ったタスクを入れる先。スプリントは同じワークスペースの削除していない、始まっていないか進行中のもの（終了したものは 409 の closed）、
// 列は同じワークスペースの削除していない、完了でないもの（完了の列は 409 の done_column）。無ければ 404（別の組織も同じ）。
// position は、その列の中の末尾に置く値
async function readSprintTarget(
  db: OrganizationDb,
  workspaceId: string,
  target: { sprint_id: string; column_id: string },
) {
  const sprint = await db.first(
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select(['sprints.id', 'sprints.name', 'sprints.start_on', 'sprints.end_on', 'sprints.status'])
        .where('sprints.id', '=', target.sprint_id)
        .where('sprints.workspace_id', '=', workspaceId)
        .where('sprints.deleted_at', 'is', null),
    ),
  );
  if (sprint === undefined) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  if (sprint.status === 'closed') {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(409, 'conflict', { reason: 'closed' });
  }
  const column = await db.first(
    db.statement((q) =>
      q
        .selectFrom('board_columns')
        .select(['board_columns.id', 'board_columns.is_done'])
        .where('board_columns.id', '=', target.column_id)
        .where('board_columns.workspace_id', '=', workspaceId)
        .where('board_columns.deleted_at', 'is', null),
    ),
  );
  if (column === undefined) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  if (column.is_done === 1) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(409, 'conflict', { reason: 'done_column' });
  }
  const last = await db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select('tasks.column_position')
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.sprint_id', '=', sprint.id)
        .where('tasks.column_id', '=', column.id)
        .where('tasks.deleted_at', 'is', null)
        .orderBy('tasks.column_position', 'desc')
        .limit(1),
    ),
  );
  return {
    ref: { id: sprint.id, name: sprint.name, start_on: sprint.start_on, end_on: sprint.end_on },
    columnId: column.id,
    position: generateKeyBetween(last?.column_position ?? null, null),
  };
}

// 親のストーリーのスプリントへ作るときの置き場所。先頭の列（完了でない列のうち先頭）
async function parentSprintPlacement(db: OrganizationDb, workspaceId: string, sprintId: string) {
  const column = await db.first(db.statement((q) => firstColumn(q, workspaceId)));
  if (column === undefined) throw new ApiError(404, 'not_found');
  return { sprint_id: sprintId, column_id: column.id };
}

export const taskCreateOperation = implement(taskCreate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;

  // 開始日は期日以前（違えば 400 の invalid_input。閉じたワークスペースは 409 が先）
  await assertStartNotAfterDueOpen(db, workspaceId, input.start_on, input.due_on);

  // 担当は、このワークスペースに今所属している人だけ。読んで名前を残し、書く文にも同じ条件を入れる
  let assignee: { id: string; name: string } | null = null;
  if (input.assignee_user_id !== null) {
    const found = await db.first(
      db.statement((q) => activeMemberName(q, organizationId, workspaceId, input.assignee_user_id!)),
    );
    if (found === undefined) throw new ApiError(404, 'not_found');
    assignee = { id: input.assignee_user_id, name: found.name };
  }

  // 親は、同じワークスペースの削除していない、完了していない課題。無ければ 404、完了していれば 409。書く文にも同じ条件を入れる
  const parentId = input.story_id;
  // 区分は親のないタスクだけが持つ（親の下では引き継ぐ）
  if (parentId !== null && input.category_id !== null) throw categoryConflict('has_parent');
  const parent = parentId === null ? null : await readParentStory(db, workspaceId, parentId);
  // ポイントはストーリーと親のないサブタスクにだけ付ける（#1933）。親の下に空でないポイントで作ろうとしたら断る
  if (parentId !== null && input.points !== null) throw new ApiError(409, 'conflict', { reason: 'points_in_story' });
  // 区分とリポジトリは、同じワークスペースの削除していないものだけ。無ければ 404。読んで名前を残し、書く文にも同じ条件を入れる
  const category = input.category_id === null ? null : await readCategoryRef(db, workspaceId, input.category_id);
  const repository =
    input.repository_id === null ? null : await readRepositoryRef(db, workspaceId, input.repository_id);

  // 配下のサブタスクのスプリントは親のストーリーに従う。親と違う入れ先は断り、入れ先を送らなければ親のスプリントの先頭の列の末尾に置く
  if (parent !== null && input.sprint !== null && input.sprint.sprint_id !== parent.sprintId) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(409, 'conflict', { reason: 'in_story' });
  }
  const placeIn =
    input.sprint !== null
      ? input.sprint
      : parent?.sprintId == null
        ? null
        : await parentSprintPlacement(db, workspaceId, parent.sprintId);
  // 入れ先のスプリントと列。読んで、断る場合は書く前に断る（書く文にも同じ条件を入れる）
  const target = placeIn === null ? null : await readSprintTarget(db, workspaceId, placeIn);

  // 位置は親の配下（親なしなら、親のないタスク）の末尾。完了したタスクも並びに残っているので、それも含めた末尾に置く。
  // 同時に作ると同じ位置になりうる。同じ位置の行は id の順に並ぶ（同じミリ秒の中では作った順とは限らない）
  const last = await db.first(lastPositionStatement(db, workspaceId, parentId));
  const at = now();
  const createdAt = at.toISOString();
  const taskId = uuidv7(at);
  const position = generateKeyBetween(last?.position ?? null, null);

  const [inserted, , keyResult] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('tasks')
        .columns([
          'id',
          'workspace_id',
          'is_imported',
          'tray',
          'title',
          'body_md',
          'points',
          'due_on',
          'start_on',
          'story_id',
          'category_id',
          'repository_id',
          'assignee_user_id',
          'sprint_id',
          'column_id',
          'column_position',
          'position',
          'created_by',
          'created_at',
          'updated_at',
        ])
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(taskId).as('id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(0).as('is_imported'),
              eb.val('backlog').as('tray'),
              eb.val(input.title).as('title'),
              eb.val(input.body_md).as('body_md'),
              eb.val(input.points).as('points'),
              eb.val(input.due_on).as('due_on'),
              eb.val(input.start_on).as('start_on'),
              eb.val(parent?.id ?? null).as('story_id'),
              eb.val(category?.id ?? null).as('category_id'),
              eb.val(repository?.id ?? null).as('repository_id'),
              eb.val(assignee?.id ?? null).as('assignee_user_id'),
              eb.val(target?.ref.id ?? null).as('sprint_id'),
              eb.val(target?.columnId ?? null).as('column_id'),
              eb.val(target?.position ?? null).as('column_position'),
              eb.val(position).as('position'),
              eb.val(actorUserId).as('created_by'),
              eb.val(createdAt).as('created_at'),
              eb.val(createdAt).as('updated_at'),
            ])
            .where((eb) => eb.exists(openWorkspace(eb, organizationId, workspaceId)))
            .$if(assignee !== null, (qb) =>
              qb.where((eb) => eb.exists(activeMemberName(eb, organizationId, workspaceId, assignee!.id))),
            )
            // 親は未完了で、読んだスプリントのまま（読んでから書くまでに親がスプリントを移ったら、配下を親と食い違わせない）
            .$if(parent !== null, (qb) =>
              qb.where((eb) =>
                eb.exists(
                  storyRow(eb, workspaceId, parent!.id)
                    .select('stories.id')
                    .where('stories.completed_at', 'is', null)
                    .where('stories.sprint_id', parent!.sprintId === null ? 'is' : '=', parent!.sprintId),
                ),
              ),
            )
            .$if(category !== null, (qb) =>
              qb.where((eb) => eb.exists(categoryRow(eb, workspaceId, category!.id).select('categories.id'))),
            )
            .$if(repository !== null, (qb) =>
              qb.where((eb) => eb.exists(repositoryRow(eb, workspaceId, repository!.id).select('repositories.id'))),
            )
            // 入れ先のスプリントが入れられるまま（削除していない planned か active）で、列が今も完了でない列として残っている
            .$if(target !== null, (qb) =>
              qb
                .where((eb) => eb.exists(openSprint(eb, workspaceId, target!.ref.id)))
                .where((eb) =>
                  eb.exists(
                    eb
                      .selectFrom('board_columns as col')
                      .select('col.id')
                      .where('col.id', '=', target!.columnId)
                      .where('col.workspace_id', '=', workspaceId)
                      .where('col.is_done', '=', 0)
                      .where('col.deleted_at', 'is', null),
                  ),
                ),
            ),
        ),
    ),
    // 作った行がある（担当と親の条件を通った）ときだけ履歴を書く
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(uuidv7(at)).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.val(taskId).as('entity_id'),
              eb.val('create').as('action'),
              eb
                .val(
                  JSON.stringify({
                    title: [null, input.title],
                    ...(input.body_md === null ? {} : { body_md: [null, input.body_md] }),
                    points: [null, input.points],
                    ...(input.due_on === null ? {} : { due_on: [null, input.due_on] }),
                    ...(input.start_on === null ? {} : { start_on: [null, input.start_on] }),
                    ...(assignee === null ? {} : { assignee: [null, assignee] }),
                    ...(parent === null ? {} : { story: [null, { id: parent.id, title: parent.title }] }),
                    ...(category === null ? {} : { category: [null, category] }),
                    ...(repository === null ? {} : { repository: [null, repository] }),
                    ...(target === null
                      ? {}
                      : {
                          sprint: [
                            null,
                            {
                              id: target.ref.id,
                              name: target.ref.name ?? `${target.ref.start_on}〜${target.ref.end_on}`,
                            },
                          ],
                        }),
                  }),
                )
                .as('changes_json'),
              eb.val(createdAt).as('created_at'),
            ])
            .where((eb) =>
              eb.exists(
                eb
                  .selectFrom('tasks')
                  .select('tasks.id')
                  .where('tasks.id', '=', taskId)
                  .where('tasks.workspace_id', '=', workspaceId),
              ),
            ),
        ),
    ),
    issueKeyStatement(db, workspaceId, 'tasks', taskId),
    // スプリントの列に作ったら、入った行を足す（作った行がある = 入れ先の条件を通ったときだけ）。入れ込みと作成は同じ batch() で書く。
    // 配下のサブタスクは行を持たない（入れる単位は親のストーリー）
    ...(target === null || parent !== null
      ? []
      : [
          db.statement((q) =>
            q
              .insertInto('sprint_entries')
              .columns(['id', 'workspace_id', 'sprint_id', 'task_id', 'added_at', 'added_by', 'ended_at', 'outcome'])
              .expression(
                q
                  .selectNoFrom((eb) => [
                    eb.val(uuidv7(at)).as('id'),
                    eb.val(workspaceId).as('workspace_id'),
                    eb.val(target.ref.id).as('sprint_id'),
                    eb.val(taskId).as('task_id'),
                    eb.val(createdAt).as('added_at'),
                    eb.val(actorUserId).as('added_by'),
                    eb.val(null).as('ended_at'),
                    eb.val(null).as('outcome'),
                  ])
                  .where((eb) =>
                    eb.exists(
                      eb
                        .selectFrom('tasks')
                        .select('tasks.id')
                        .where('tasks.id', '=', taskId)
                        .where('tasks.workspace_id', '=', workspaceId)
                        .where('tasks.sprint_id', '=', target.ref.id),
                    ),
                  ),
              ),
          ),
        ]),
  ]);

  // 読んでから書くまでに、ワークスペースが閉じたか、担当が所属を外れたか、親が消えたか完了したか、区分かリポジトリが削除されたら何も入らない
  if (inserted.changes === 0) {
    await throwIfClosed(db, workspaceId);
    // 親が消えていれば 404、完了していれば 409。親は無事なら、担当が外れたか区分かリポジトリが消えたので 404
    if (parent !== null) {
      const latest = await readParentStory(db, workspaceId, parent.id);
      // 親が別のスプリントへ移った。作り直せば親のスプリントに入る
      if (latest.sprintId !== parent.sprintId) throw new ApiError(409, 'conflict', { reason: 'in_story' });
    }
    // 入れ先が消えたか終了した、列が消えたか完了の列になった。読み直して理由どおりに断る
    if (placeIn !== null) await readSprintTarget(db, workspaceId, placeIn);
    throw new ApiError(404, 'not_found');
  }
  const key = keyResult.rows[0];
  return {
    task: {
      id: taskId,
      title: input.title,
      issue_key: issueKeyOf(key?.issue_prefix ?? null, key?.issue_number ?? null),
      points: input.points,
      due_on: input.due_on,
      start_on: input.start_on,
      assignee,
      // 起票では依頼先を付けない
      delegatee: null,
      category,
      repository,
      sprint: target?.ref ?? null,
      // 作った人は自分で、手で作ったタスクなので、削除できる
      can_delete: true,
    },
  };
});

type TaskPoints = 0 | 1 | 2 | 3 | 5 | 8 | 13 | null;

// ストーリーごとの、配下の完了した件数と未完了の件数（ポイントはストーリーそのものが持つ。#1933）
export function storyTaskCountsStatement(db: OrganizationDb, workspaceId: string) {
  return db.statement((q) =>
    backlogTasksUnderStories(q, workspaceId, 'all')
      .select((eb) => [
        'stories.id as story_id',
        eb.fn
          .sum<number>(eb.case().when('tasks.completed_at', 'is not', null).then(1).else(0).end())
          .as('completed_count'),
        eb.fn.sum<number>(eb.case().when('tasks.completed_at', 'is', null).then(1).else(0).end()).as('open_count'),
      ])
      .groupBy('stories.id'),
  );
}

// users の行の人が、そのワークスペースに今所属していて担当にできる人か（activeMemberName、member-list と同じ条件）
function currentMember(eb: ExpressionBuilder<Tables, 'users'>, workspaceId: string) {
  return eb.and([
    eb('users.disabled_at', 'is', null),
    eb('users.login_subject', 'is not', null),
    eb.exists(
      eb
        .selectFrom('memberships as m')
        .select('m.id')
        .whereRef('m.user_id', '=', 'users.id')
        .where('m.workspace_id', '=', workspaceId)
        .where('m.left_at', 'is', null),
    ),
  ]);
}

// バックログの木の絞り込み（定義の backlog-tree.ts）。undefined は絞らない、null は「なし」。words は検索の語（空なら検索しない）
export type BacklogTreeFilter = {
  assignee?: string | null;
  delegatee?: string | null;
  category?: string | null;
  repository?: string | null;
  epic?: string | null;
  issueType?: IssueType;
  words: readonly string[];
};

// ストーリーの下の未完了のタスク。未完了行を絞れる索引を活かすため、並べ替えは読んだ後に行う。
// 区分は親から引き継ぐので、タスク自身の区分は読まない。
// 絞り込みは WHERE に足す。区分、エピック、検索は、タスクか親（ストーリー、その親のエピック）のどれかが当たれば当たり
// （区分とエピックは親から引き継ぐので、親で決まる）。担当、依頼先、リポジトリは、タスク自身で決める。
// ストーリーごとに担当、依頼先、リポジトリやワークスペースの索引を引き直さないように、tasks_story_open を指定する。
export function openStoryTasksStatement(db: OrganizationDb, workspaceId: string, filter: BacklogTreeFilter) {
  const { assignee, delegatee, category, repository, epic, issueType, words } = filter;
  const organizationId = db.organizationId;
  const searchWorkspace = { id: workspaceId, organizationId };
  return db.statement((q) =>
    backlogTasksUnderStories(q, workspaceId, 'open')
      .leftJoin('users', (join) =>
        join.onRef('users.id', '=', 'tasks.assignee_user_id').on('users.organization_id', '=', organizationId),
      )
      .leftJoin('delegatees', (join) =>
        join.onRef('delegatees.id', '=', 'tasks.delegatee_id').on('delegatees.organization_id', '=', organizationId),
      )
      .leftJoin('repositories', (join) =>
        join
          .onRef('repositories.id', '=', 'tasks.repository_id')
          .on('repositories.workspace_id', '=', workspaceId)
          .on('repositories.deleted_at', 'is', null),
      )
      // 入っているスプリント。同じワークスペースの削除していないものだけを結ぶ（下の親のないタスクも同じ）
      .leftJoin('sprints', (join) =>
        join
          .onRef('sprints.id', '=', 'tasks.sprint_id')
          .on('sprints.workspace_id', '=', workspaceId)
          .on('sprints.deleted_at', 'is', null),
      )
      .select([
        'tasks.story_id',
        'tasks.id',
        'tasks.title',
        'tasks.issue_number',
        'tasks.points',
        'tasks.due_on',
        'tasks.start_on',
        'tasks.position',
        'tasks.assignee_user_id',
        'users.name as assignee_name',
        'delegatees.id as delegatee_ref_id',
        'delegatees.name as delegatee_name',
        'tasks.created_by',
        'tasks.is_imported',
        'repositories.id as repository_ref_id',
        'repositories.name as repository_name',
        ...sprintRefColumns,
      ])
      .$if(assignee !== undefined, (qb) =>
        qb.where('tasks.assignee_user_id', assignee === null ? 'is' : '=', assignee!),
      )
      .$if(delegatee !== undefined, (qb) => qb.where('tasks.delegatee_id', delegatee === null ? 'is' : '=', delegatee!))
      .$if(repository !== undefined, (qb) => qb.where('repositories.id', repository === null ? 'is' : '=', repository!))
      .$if(category !== undefined, (qb) =>
        qb.where((eb) => {
          // 引き継ぎを解いた区分の ID（親のないストーリーは自身の区分、エピックの下ならエピックの区分）。
          // 削除した区分を指していることもあるので、同じワークスペースの削除していない区分かも確かめる
          const resolved = eb
            .case()
            .when('stories.epic_id', 'is', null)
            .then(eb.ref('stories.category_id'))
            .else(
              eb
                .selectFrom('epics as parent_epic')
                .select('parent_epic.category_id')
                .whereRef('parent_epic.id', '=', 'stories.epic_id')
                .where('parent_epic.workspace_id', '=', workspaceId),
            )
            .end();
          const live = eb
            .selectFrom('categories as live_category')
            .select('live_category.id')
            .where('live_category.workspace_id', '=', workspaceId)
            .where('live_category.deleted_at', 'is', null);
          return category === null
            ? eb.not(eb.exists(live.where('live_category.id', '=', resolved)))
            : eb.and([eb(resolved, '=', category!), eb.exists(live.where('live_category.id', '=', category!))]);
        }),
      )
      .$if(epic !== undefined, (qb) => qb.where('stories.epic_id', epic === null ? 'is' : '=', epic!))
      .$if(issueType !== undefined, (qb) => qb.where('stories.issue_type', '=', issueType!))
      .$if(words.length > 0, (qb) =>
        qb.where((eb) =>
          eb.or([
            titleOrIssueKeyContainsAll('tasks.title', words, searchWorkspace),
            titleOrIssueKeyContainsAll('stories.title', words, searchWorkspace),
            eb.exists(
              eb
                .selectFrom('epics as hit_epic')
                .select('hit_epic.id')
                .whereRef('hit_epic.id', '=', 'stories.epic_id')
                .where('hit_epic.workspace_id', '=', workspaceId)
                .where(titleOrIssueKeyContainsAll('hit_epic.title', words, searchWorkspace)),
            ),
          ]),
        ),
      ),
  );
}

// 親のない未完了のタスク。story_id は backlogTasksUnder が索引に使わせず、tasks_workspace_tray で引く
// （test/backlog-filter.test.ts が ANALYZE の後の実行計画で確かめる）
export function rootOpenTasksStatement(db: OrganizationDb, workspaceId: string, filter: BacklogTreeFilter) {
  const { assignee, delegatee, category, repository, epic, issueType, words } = filter;
  const organizationId = db.organizationId;
  const searchWorkspace = { id: workspaceId, organizationId };
  return db.statement((q) =>
    backlogTasksUnder(q, workspaceId, null)
      .leftJoin('users', (join) =>
        join.onRef('users.id', '=', 'tasks.assignee_user_id').on('users.organization_id', '=', organizationId),
      )
      .leftJoin('delegatees', (join) =>
        join.onRef('delegatees.id', '=', 'tasks.delegatee_id').on('delegatees.organization_id', '=', organizationId),
      )
      .leftJoin('categories', (join) =>
        join
          .onRef('categories.id', '=', 'tasks.category_id')
          .on('categories.workspace_id', '=', workspaceId)
          .on('categories.deleted_at', 'is', null),
      )
      .leftJoin('repositories', (join) =>
        join
          .onRef('repositories.id', '=', 'tasks.repository_id')
          .on('repositories.workspace_id', '=', workspaceId)
          .on('repositories.deleted_at', 'is', null),
      )
      .leftJoin('sprints', (join) =>
        join
          .onRef('sprints.id', '=', 'tasks.sprint_id')
          .on('sprints.workspace_id', '=', workspaceId)
          .on('sprints.deleted_at', 'is', null),
      )
      .select([
        'tasks.id',
        'tasks.title',
        'tasks.issue_number',
        'tasks.points',
        'tasks.due_on',
        'tasks.start_on',
        'tasks.assignee_user_id',
        'users.name as assignee_name',
        'delegatees.id as delegatee_ref_id',
        'delegatees.name as delegatee_name',
        'tasks.created_by',
        'tasks.is_imported',
        'categories.id as category_ref_id',
        'categories.name as category_name',
        'repositories.id as repository_ref_id',
        'repositories.name as repository_name',
        ...sprintRefColumns,
      ])
      .where('tasks.completed_at', 'is', null)
      // 親なしでは担当者の索引も候補にする。どの索引を使ってもワークスペースの条件で照合する。
      .$if(assignee !== undefined, (qb) =>
        qb.where('tasks.assignee_user_id', assignee === null ? 'is' : '=', assignee!),
      )
      // 依頼先は tasks_delegatee_completed を選ばせず、tasks_workspace_tray で引く
      .$if(delegatee !== undefined, (qb) =>
        qb.where(unindexed('tasks.delegatee_id'), delegatee === null ? 'is' : '=', delegatee!),
      )
      .$if(repository !== undefined, (qb) => qb.where('repositories.id', repository === null ? 'is' : '=', repository!))
      .$if(category !== undefined, (qb) => qb.where('categories.id', category === null ? 'is' : '=', category!))
      // 親のないサブタスクは、課題の種類や特定のエピックで絞るとどれも当たらない
      .$if(issueType !== undefined || typeof epic === 'string', (qb) => qb.limit(0))
      .$if(words.length > 0, (qb) => qb.where(titleOrIssueKeyContainsAll('tasks.title', words, searchWorkspace)))
      .orderBy('tasks.position')
      .orderBy('tasks.id'),
  );
}

// 親のない完了したタスクの件数（行は返さない）
export function rootCompletedCountStatement(db: OrganizationDb, workspaceId: string) {
  return db.statement((q) =>
    backlogTasksUnder(q, workspaceId, null)
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('tasks.completed_at', 'is not', null),
  );
}

// 見出しの3集計。絞り込みを適用せず、未完了のバックログ全体を1文で数える。
export function backlogCountsStatement(db: OrganizationDb, workspaceId: string) {
  return db.statement((q) =>
    q
      .selectFrom('tasks')
      .select((eb) => [
        eb.fn.countAll<number>().as('open_count'),
        // 未見積もりは、ポイントを持つ単位（親のないタスクとストーリー。#1933）のうち、ポイントが空のもの。ストーリーの分は下の文で数えて足す
        eb.fn
          .count<number>(
            eb
              .case()
              .when(eb.and([eb('tasks.points', 'is', null), eb('tasks.story_id', 'is', null)]))
              .then(1)
              .end(),
          )
          .as('unestimated_count'),
        eb
          .selectFrom('stories')
          .select((inner) => inner.fn.countAll<number>().as('count'))
          .where('stories.workspace_id', '=', workspaceId)
          .where('stories.deleted_at', 'is', null)
          .where('stories.completed_at', 'is', null)
          .where('stories.points', 'is', null)
          .as('unestimated_story_count'),
        eb.fn
          .count<number>(
            eb
              .case()
              .when(
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom('sprints')
                      .select('sprints.id')
                      .whereRef('sprints.id', '=', 'tasks.sprint_id')
                      .where('sprints.workspace_id', '=', workspaceId)
                      .where('sprints.deleted_at', 'is', null),
                  ),
                ),
              )
              .then(1)
              .end(),
          )
          .as('unscheduled_count'),
      ])
      .where('tasks.workspace_id', '=', workspaceId)
      .where('tasks.tray', '=', 'backlog')
      .where('tasks.deleted_at', 'is', null)
      .where('tasks.completed_at', 'is', null),
  );
}

// 件数に上限を付けない（5 万件で測った数は docs/data-model.md）。
// ストーリーは親のないものとエピックの下のものを1つの文で読み、epic_id で分ける。削除したエピックの下のストーリーも
// （その配下のタスクも）読むが、エピックの一覧に親が無いので、どこにも並べずに捨てる。
// 絞り込み（定義の backlog-tree.ts）は、タスクの2つの文の WHERE で絞る。ストーリーとエピックは全部読み（ポイントの合計を全体の値で返し、
// 親そのものが当たるかを決めるため）、検索の語がそろうかの印（search_hit）だけを足して、どれを残すかをここで決める
export const backlogTreeOperation = implement(backlogTree, async ({ db, actor, workspace, input }) => {
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  // 'me' は呼んだ人。users の行が無い人（型の上だけ）は、どのタスクにも当たらない空の ID にする
  const assignee = input.assignee_user_id === 'me' ? (actor.userId ?? '') : input.assignee_user_id;
  const category = input.category_id;
  const repository = input.repository_id;
  const epic = input.epic_id;
  const issueType = input.issue_type;
  const delegatee = input.delegatee_id;
  const words = input.query === undefined ? [] : searchWordsOf(input.query);
  const searching = words.length > 0;
  // タスクにしか無い条件（担当、依頼先、リポジトリ）で絞っているか。そのときは、当たるタスクを持たない親を出さない
  const taskOnly = assignee !== undefined || delegatee !== undefined || repository !== undefined;
  const filtering = taskOnly || category !== undefined || epic !== undefined || issueType !== undefined || searching;
  const filter: BacklogTreeFilter = { assignee, delegatee, category, repository, epic, issueType, words };
  const searchWorkspace = { id: workspaceId, organizationId };
  const [
    workspaceResult,
    epicsResult,
    storiesResult,
    storyTasksResult,
    totalsResult,
    rootOpenResult,
    rootDoneResult,
    countsResult,
    assigneesResult,
  ] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select(['workspaces.timezone', 'workspaces.week_start', 'workspaces.issue_prefix'])
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', organizationId),
    ),
    db.statement((q) =>
      q
        .selectFrom('epics')
        // 区分は、同じワークスペースの削除していないものだけを結ぶ（下の行も同じ）
        .leftJoin('categories', (join) =>
          join
            .onRef('categories.id', '=', 'epics.category_id')
            .on('categories.workspace_id', '=', workspaceId)
            .on('categories.deleted_at', 'is', null),
        )
        .select([
          'epics.id',
          'epics.title',
          'epics.issue_number',
          'epics.due_on',
          'epics.start_on',
          'epics.link_url',
          'epics.completed_at',
          'categories.id as category_ref_id',
          'categories.name as category_name',
        ])
        // 検索しているときだけ、エピックの題と課題 ID が検索の語に当たるかを足す（1 か 0）
        .$if(searching, (qb) =>
          qb.select(titleOrIssueKeyContainsAll('epics.title', words, searchWorkspace).as('search_hit')),
        )
        .where('epics.workspace_id', '=', workspaceId)
        .where('epics.deleted_at', 'is', null)
        .orderBy('epics.position')
        .orderBy('epics.id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('stories')
        .leftJoin('categories', (join) =>
          join
            .onRef('categories.id', '=', 'stories.category_id')
            .on('categories.workspace_id', '=', workspaceId)
            .on('categories.deleted_at', 'is', null),
        )
        .leftJoin('sprints', (join) =>
          join
            .onRef('sprints.id', '=', 'stories.sprint_id')
            .on('sprints.workspace_id', '=', workspaceId)
            .on('sprints.deleted_at', 'is', null),
        )
        .select([
          ...sprintRefColumns,
          'stories.id',
          'stories.epic_id',
          'stories.title',
          'stories.issue_number',
          'stories.issue_type',
          'stories.due_on',
          'stories.start_on',
          'stories.link_url',
          'stories.completed_at',
          'stories.points',
          'categories.id as category_ref_id',
          'categories.name as category_name',
        ])
        .$if(searching, (qb) =>
          qb.select(titleOrIssueKeyContainsAll('stories.title', words, searchWorkspace).as('search_hit')),
        )
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null)
        .orderBy('stories.position')
        .orderBy('stories.id'),
    ),
    openStoryTasksStatement(db, workspaceId, filter),
    storyTaskCountsStatement(db, workspaceId),
    rootOpenTasksStatement(db, workspaceId, filter),
    rootCompletedCountStatement(db, workspaceId),
    backlogCountsStatement(db, workspaceId),
    // 担当の絞り込みの選択肢。今所属している人（担当にできる人と同じ条件）と、未完了のバックログのタスクの担当に残っている人
    db.statement((q) =>
      q
        .selectFrom('users')
        .select((eb) => ['users.id', 'users.name', currentMember(eb, workspaceId).as('is_current')])
        .where('users.organization_id', '=', organizationId)
        .where((eb) =>
          eb.or([
            currentMember(eb, workspaceId),
            eb.exists(
              eb
                .selectFrom('tasks as assigned')
                .select('assigned.id')
                .whereRef('assigned.assignee_user_id', '=', 'users.id')
                .where('assigned.workspace_id', '=', workspaceId)
                .where('assigned.tray', '=', 'backlog')
                .where('assigned.deleted_at', 'is', null)
                .where('assigned.completed_at', 'is', null),
            ),
          ]),
        )
        .orderBy('users.name')
        .orderBy('users.id'),
    ),
  ] as const);

  const settings = workspaceResult.rows[0];
  if (settings === undefined) throw new ApiError(404, 'not_found');

  type Row = {
    id: string;
    title: string;
    issue_number: number | null;
    points: number | null;
    due_on: string | null;
    start_on: string | null;
    assignee_user_id: string | null;
    assignee_name: string | null;
    delegatee_ref_id: string | null;
    delegatee_name: string | null;
    created_by: string | null;
    is_imported: number;
    repository_ref_id: string | null;
    repository_name: string | null;
  } & SprintRefRow;
  type Ref = { id: string; name: string } | null;
  // category は引き継ぎを解いた区分（親のないタスクは自身の区分、ストーリーの下のタスクは親の区分）
  const taskOf = (row: Row, category: Ref) => ({
    id: row.id,
    title: row.title,
    ...issueKeyFields(settings.issue_prefix, row.issue_number),
    points: row.points as TaskPoints,
    due_on: row.due_on,
    start_on: row.start_on,
    assignee: row.assignee_user_id === null ? null : { id: row.assignee_user_id, name: row.assignee_name ?? '' },
    delegatee: refOf(row.delegatee_ref_id, row.delegatee_name),
    category,
    repository: refOf(row.repository_ref_id, row.repository_name),
    sprint: sprintRefOf(row),
    // task-detail の can_delete と同じ判定。取り込んだタスクは削除できない
    can_delete: row.is_imported === 0 && mayDeleteOwned(row.created_by, actor, workspace),
  });

  // 区分は、エピック、ストーリー、タスクの順に引き継ぐ。エピックの区分を先に引いておく
  const epicCategories = new Map<string, Ref>(
    epicsResult.rows.map((epic) => [epic.id, refOf(epic.category_ref_id, epic.category_name)]),
  );
  type StoryRow = (typeof storiesResult.rows)[number];
  const storyCategoryOf = (story: StoryRow): Ref =>
    story.epic_id === null
      ? refOf(story.category_ref_id, story.category_name)
      : (epicCategories.get(story.epic_id) ?? null);
  const storyCategories = new Map<string, Ref>(storiesResult.rows.map((story) => [story.id, storyCategoryOf(story)]));

  // position の順（同じ値なら id の順）。position は fractional-indexing の ASCII の文字列なので、文字列の比較が SQLite の並びと同じ
  const byPosition = (a: { position: string; id: string }, b: { position: string; id: string }) =>
    a.position === b.position ? (a.id < b.id ? -1 : 1) : a.position < b.position ? -1 : 1;
  const tasksByStory = new Map<string, ReturnType<typeof taskOf>[]>();
  for (const row of [...storyTasksResult.rows].sort(byPosition)) {
    const list = tasksByStory.get(row.story_id!) ?? [];
    list.push(taskOf(row, storyCategories.get(row.story_id!) ?? null));
    tasksByStory.set(row.story_id!, list);
  }
  const totalsByStory = new Map(totalsResult.rows.map((row) => [row.story_id!, row]));

  // 応答には epic_id を載せない（親はエピックの行の配下に並べることで示す）
  const storyOf = (story: StoryRow) => {
    const totals = totalsByStory.get(story.id);
    return {
      id: story.id,
      title: story.title,
      ...issueKeyFields(settings.issue_prefix, story.issue_number),
      issue_type: issueTypeSchema.parse(story.issue_type),
      due_on: story.due_on,
      start_on: story.start_on,
      link_url: story.link_url,
      completed_at: story.completed_at,
      sprint: sprintRefOf(story),
      category: storyCategories.get(story.id) ?? null,
      tasks: tasksByStory.get(story.id) ?? [],
      completed_task_count: Number(totals?.completed_count ?? 0),
      open_task_count: Number(totals?.open_count ?? 0),
      // ポイントはストーリーそのものに付ける（#1933）。完了したストーリーのポイントが済みの分。未見積もりは 0
      points: story.points as TaskPoints,
      points_done: story.completed_at === null ? 0 : (story.points ?? 0),
      points_all: story.points ?? 0,
    };
  };
  // 親そのものが、区分、エピック、検索の絞り込みのすべてに当たるか。検索は、自身か親のエピックの題・課題 ID が検索の語に当たれば残す
  type EpicRow = (typeof epicsResult.rows)[number];
  const searchHit = (row: { search_hit?: unknown }) => !searching || Number(row.search_hit) === 1;
  const epicsById = new Map(epicsResult.rows.map((row) => [row.id, row]));
  const epicSelfHit = (row: EpicRow) =>
    (category === undefined || (epicCategories.get(row.id)?.id ?? null) === category) &&
    (epic === undefined || row.id === epic) &&
    searchHit(row);
  const storySelfHit = (row: StoryRow) => {
    const parent = row.epic_id === null ? undefined : epicsById.get(row.epic_id);
    return (
      (category === undefined || (storyCategories.get(row.id)?.id ?? null) === category) &&
      (epic === undefined || row.epic_id === epic) &&
      (searchHit(row) || (parent !== undefined && Number(parent.search_hit) === 1))
    );
  };

  // エピックごとの配下のストーリー（position の順のまま分ける）。ポイントの合計は、絞っていても配下の全部のストーリーで数える
  const storiesByEpic = new Map<string, ReturnType<typeof storyOf>[]>();
  const epicTotals = new Map<string, { done: number; all: number }>();
  const rootStories: ReturnType<typeof storyOf>[] = [];
  for (const row of storiesResult.rows) {
    const story = storyOf(row);
    if (row.epic_id !== null) {
      const totals = epicTotals.get(row.epic_id) ?? { done: 0, all: 0 };
      epicTotals.set(row.epic_id, { done: totals.done + story.points_done, all: totals.all + story.points_all });
    }
    // 絞っているときは、当たるタスクを持つストーリーと、（担当とリポジトリで絞っていなければ）そのものが当たるストーリーだけを残す
    if (issueType !== undefined && story.issue_type !== issueType) continue;
    if (filtering && story.tasks.length === 0 && (taskOnly || !storySelfHit(row))) continue;
    if (row.epic_id === null) {
      rootStories.push(story);
      continue;
    }
    const list = storiesByEpic.get(row.epic_id) ?? [];
    list.push(story);
    storiesByEpic.set(row.epic_id, list);
  }

  // 絞っているときの、親に選べる課題（完了していないもの）。木の順（エピックの順にその下のもの、続けて親のないもの）。
  // 削除したエピックの下のストーリーは、木と同じく出さない
  const openStoryChoices = () => {
    const choiceOf = (row: StoryRow) => ({
      id: row.id,
      title: row.title,
      ...(row.issue_type === 'story' ? {} : { issue_type: issueTypeSchema.parse(row.issue_type) }),
      epic_id: row.epic_id,
      category: storyCategories.get(row.id) ?? null,
    });
    const open = storiesResult.rows.filter((row) => row.completed_at === null);
    return [
      ...epicsResult.rows.flatMap((epicRow) => open.filter((row) => row.epic_id === epicRow.id).map(choiceOf)),
      ...open.filter((row) => row.epic_id === null).map(choiceOf),
    ];
  };

  // 完全な課題 ID は木の絞り込みとは別に、その課題への直接参照として扱う。
  const issueMatch = words.length === 1 ? await findIssueByKey(db, workspaceId, words[0]!) : null;

  return {
    today: todayIn(settings.timezone),
    week_start: settings.week_start,
    ...(issueMatch === null ? {} : { issue_match: issueMatch }),
    // 区分を結んだ列（category_ref_id、category_name）と検索の印（search_hit）は、出力のスキーマに無いので応答から落ちる。
    // 絞っているときは、残したストーリーを持つエピックと、（担当とリポジトリで絞っていなければ）そのものが当たるエピックだけを残す
    epics: epicsResult.rows
      .filter(
        (row) => !filtering || storiesByEpic.has(row.id) || (issueType === undefined && !taskOnly && epicSelfHit(row)),
      )
      .map((row) => ({
        ...row,
        ...issueKeyFields(settings.issue_prefix, row.issue_number),
        category: epicCategories.get(row.id) ?? null,
        stories: storiesByEpic.get(row.id) ?? [],
        points_done: epicTotals.get(row.id)?.done ?? 0,
        points_all: epicTotals.get(row.id)?.all ?? 0,
      })),
    stories: rootStories,
    tasks: rootOpenResult.rows.map((row) => taskOf(row, refOf(row.category_ref_id, row.category_name))),
    // 絞っているときは出さない（画面は折りたたみの1行を出さない）
    completed_count: filtering ? null : Number(rootDoneResult.rows[0]?.count ?? 0),
    open_count: Number(countsResult.rows[0]?.open_count ?? 0),
    unestimated_count:
      Number(countsResult.rows[0]?.unestimated_count ?? 0) + Number(countsResult.rows[0]?.unestimated_story_count ?? 0),
    unscheduled_count: Number(countsResult.rows[0]?.unscheduled_count ?? 0),
    choices: {
      // 今所属している人を先に、それぞれ名前の順（並べ替えは安定）
      assignees: assigneesResult.rows
        .map((row) => ({ id: row.id, name: row.name, current: Number(row.is_current) === 1 }))
        .sort((a, b) => Number(b.current) - Number(a.current)),
      // 絞ると木から消えるエピックも選べるよう、全部を返す
      epics: epicsResult.rows.map((row) => ({
        id: row.id,
        title: row.title,
        finished: row.completed_at !== null,
      })),
      stories: filtering ? openStoryChoices() : null,
    },
  };
});

// 完了の記録の列。INSERT ... SELECT の選ぶ列の並びと合わせる
const completionColumns = [
  'id',
  'workspace_id',
  'task_id',
  'completed_at',
  'completed_by',
  'points',
  'assignee_user_id',
  'sprint_id',
  'category_id',
  'billing_month',
  'created_at',
  'updated_at',
  'previous_column_id',
] as const;

// 読んでから書くまでに、スプリントか列が変わって書けなかったときにやり直す回数の上限。超えたら 409 の conflict
const MAX_COMPLETE_ATTEMPTS = 3;

// 自分の文が入れた完了の記録がある、という条件。後続の文はこれで、先に入った文が通ったかを見る
function completionExists(eb: Pick<QueryCreator<Tables>, 'selectFrom'>, workspaceId: string, completionId: string) {
  return eb
    .selectFrom('completions')
    .select('completions.id')
    .where('completions.id', '=', completionId)
    .where('completions.workspace_id', '=', workspaceId);
}

export const taskCompleteOperation = implement(taskComplete, async ({ db, actor, workspace, input }) => {
  const userId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const taskId = input.task_id;

  // 計上月を決めるタイムゾーン、履歴に残す自分の名前。ポイント、担当、区分は読まず、書く文が tasks の行から取る
  const [workspaceResult, userResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select(['timezone'])
        .where('id', '=', workspaceId)
        .where('organization_id', '=', organizationId),
    ),
    db.statement((q) =>
      q.selectFrom('users').select('name').where('id', '=', userId).where('organization_id', '=', organizationId),
    ),
  ] as const);
  const timezone = workspaceResult.rows[0]?.timezone;
  const userName = userResult.rows[0]?.name;
  if (timezone === undefined || userName === undefined) throw new ApiError(404, 'not_found');

  for (let attempt = 0; attempt < MAX_COMPLETE_ATTEMPTS; attempt++) {
    const target = await readCompleteTarget(db, workspaceId, taskId);
    if (target === undefined) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(404, 'not_found');
    }
    if (target.completed_at !== null) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(409, 'conflict');
    }
    const placement = await placementOf(db, workspaceId, target);
    const at = now();
    const { statements, taskIndex } = completeStatements(db, {
      organizationId,
      workspaceId,
      taskId,
      userId,
      userName,
      at,
      billingMonth: monthIn(timezone, at),
      placement,
      source: target,
    });
    const results = await db.batch(statements);
    if ((results[taskIndex]?.changes ?? 0) > 0) {
      return {
        task_id: taskId,
        completed_at: at.toISOString(),
        left_sprint: placement.kind === 'planned',
      };
    }
    // 先に読んだ値ではなく、書いた結果で決める。読んでから書くまでに閉じたなら 409 の workspace_closed、
    // タスクが無い（別の組織のタスクと、バックログに無いタスクを含む）なら 404、完了していれば 409 の conflict。
    // どれでもなければ、読んでから書くまでにスプリントか列が変わったので、読み直してやり直す
    await throwIfClosed(db, workspaceId);
    const reread = await readCompleteTarget(db, workspaceId, taskId);
    if (reread === undefined) throw new ApiError(404, 'not_found');
    if (reread.completed_at !== null) throw new ApiError(409, 'conflict');
  }
  throw new ApiError(409, 'conflict');
});

// 完了にするタスクの、今のスプリント（とその状態）と列。バックログの削除していないタスクだけ。ワークスペースで必ず絞る
async function readCompleteTarget(db: OrganizationDb, workspaceId: string, taskId: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .leftJoin('sprints', (join) =>
          join.onRef('sprints.id', '=', 'tasks.sprint_id').on('sprints.workspace_id', '=', workspaceId),
        )
        .leftJoin('task_sources', (join) =>
          join.onRef('task_sources.task_id', '=', 'tasks.id').on('task_sources.workspace_id', '=', workspaceId),
        )
        .select([
          'task_sources.source_kind as source_kind',
          'task_sources.review_cycle',
          'task_sources.review_revision',
          'tasks.id',
          'tasks.story_id',
          'tasks.sprint_id',
          'tasks.column_id',
          'tasks.completed_at',
          'sprints.name as sprint_name',
          'sprints.start_on as sprint_start_on',
          'sprints.end_on as sprint_end_on',
          'sprints.status as sprint_status',
          'sprints.deleted_at as sprint_deleted_at',
        ])
        .where('tasks.id', '=', taskId)
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.tray', '=', 'backlog')
        .where('tasks.deleted_at', 'is', null),
    ),
  );
}

type CompleteTarget = NonNullable<Awaited<ReturnType<typeof readCompleteTarget>>>;

// 完了にするタスクの置き場所と、完了で書くもの（docs/data-model.md の「書き込みの単位」の「タスクの完了」）。
// - outside: スプリントの外。今のまま
// - active: 進行中のスプリントの中。完了の列の末尾へ移し、完了の記録にスプリントと完了の前の列を入れる。sprint_entries は書かない。
//   始まっていないスプリントの中のストーリーの配下のサブタスクも同じに扱う（sprintStatus が planned）。配下のスプリントは親に従うので、
//   完了でスプリントから外さない（#1932）
// - planned: 始まっていないスプリントの中の親のないタスク。スプリントから外し（sprint_entries を removed で閉じる）、スプリントの外の完了にする。
//   削除したスプリントを指すタスク（前の版に戻して作られうる）も同じに扱う（sprintDeleted が真）
type Placement =
  | { kind: 'outside' }
  | {
      kind: 'active';
      sprintStatus: 'active' | 'planned';
      sprintId: string;
      columnId: string | null;
      doneColumnId: string | null;
      doneColumnPosition: string | null;
    }
  | { kind: 'planned'; sprintId: string; columnId: string | null; sprintDeleted: boolean };

async function placementOf(db: OrganizationDb, workspaceId: string, target: CompleteTarget): Promise<Placement> {
  const sprintId = target.sprint_id;
  if (sprintId === null) return { kind: 'outside' };
  const childInPlanned =
    target.story_id !== null && target.sprint_deleted_at === null && target.sprint_status === 'planned';
  if (!childInPlanned && (target.sprint_deleted_at !== null || target.sprint_status === 'planned')) {
    return { kind: 'planned', sprintId, columnId: target.column_id, sprintDeleted: target.sprint_deleted_at !== null };
  }
  if (target.sprint_status !== 'active' && !childInPlanned) {
    // 終了したスプリントに残った未完了のタスク（終了で持ち越すので、ふつうは無い）は完了にしない
    await throwIfClosed(db, workspaceId);
    throw new ApiError(409, 'conflict');
  }
  // 完了の列（ワークスペースに1つ）と、このスプリントでのその列の末尾
  const [doneResult, lastResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('board_columns')
        .select('board_columns.id')
        .where('board_columns.workspace_id', '=', workspaceId)
        .where('board_columns.is_done', '=', 1)
        .where('board_columns.deleted_at', 'is', null)
        .limit(1),
    ),
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select('tasks.column_position')
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.sprint_id', '=', sprintId)
        .where('tasks.column_id', '=', (eb) =>
          eb
            .selectFrom('board_columns')
            .select('board_columns.id')
            .where('board_columns.workspace_id', '=', workspaceId)
            .where('board_columns.is_done', '=', 1)
            .where('board_columns.deleted_at', 'is', null)
            .limit(1),
        )
        .where('tasks.deleted_at', 'is', null)
        .orderBy('tasks.column_position', 'desc')
        .limit(1),
    ),
  ] as const);
  const doneColumnId = doneResult.rows[0]?.id ?? null;
  // 完了の列に既にいる（まだ完了にしていない）なら、位置は変えない
  const moving = doneColumnId !== null && doneColumnId !== target.column_id;
  return {
    kind: 'active',
    sprintStatus: childInPlanned ? 'planned' : 'active',
    sprintId,
    columnId: target.column_id,
    doneColumnId: moving ? doneColumnId : null,
    doneColumnPosition: moving ? generateKeyBetween(lastResult.rows[0]?.column_position ?? null, null) : null,
  };
}

type CompleteContext = {
  organizationId: string;
  workspaceId: string;
  taskId: string;
  userId: string;
  userName: string;
  at: Date;
  billingMonth: string;
  placement: Placement;
  source: Pick<CompleteTarget, 'source_kind' | 'review_cycle' | 'review_revision'>;
};

// 完了の batch() に並べる文と、tasks の UPDATE の位置（taskIndex）。後ろの文は自分の完了の記録が入ったことを条件にする。
// 始まっていないスプリントの中の完了だけは、先頭に入っている行を閉じる文を置き、tasks の UPDATE はこの要求がその行を閉じたこと
// （ended_at が自分の時刻）を条件にする。行を閉じる文が負けたら（入っている行が無い、読んでから書くまでに閉じられた）、何も書かない
function completeStatements(db: OrganizationDb, context: CompleteContext) {
  const { organizationId, workspaceId, taskId, userId, userName, at, billingMonth, placement } = context;
  const { source } = context;
  const review = source.source_kind === 'review_request';
  const completedAt = at.toISOString();
  const completionId = uuidv7(at);
  // 完了の前にいた列。進行中のスプリントの中の完了だけ（完了を戻す操作 task-reopen が、この列へ戻す）
  const previousColumnId = placement.kind === 'active' ? placement.columnId : null;
  const inSprint = placement.kind === 'outside' ? null : placement;

  // 読んだスプリントが、読んだ状態のまま。始まっていないスプリントの中なら planned（削除していない）、削除したスプリントなら削除したまま
  const sprintAsRead = (from: Pick<QueryCreator<Tables>, 'selectFrom'>) => {
    const sprint = from
      .selectFrom('sprints as read_sprint')
      .select('read_sprint.id')
      .where('read_sprint.id', '=', inSprint!.sprintId)
      .where('read_sprint.workspace_id', '=', workspaceId);
    if (inSprint!.kind === 'planned' && inSprint!.sprintDeleted)
      return sprint.where('read_sprint.deleted_at', 'is not', null);
    return sprint
      .where('read_sprint.deleted_at', 'is', null)
      .where('read_sprint.status', '=', inSprint!.kind === 'active' ? inSprint!.sprintStatus : 'planned');
  };

  // 同期で依頼回が替わった後に、古い回として完了を記録しない。
  const sourceAsRead = (eb: ExpressionBuilder<Tables, keyof Tables>) => {
    const current = eb
      .selectFrom('task_sources')
      .select('task_sources.task_id')
      .where('task_sources.workspace_id', '=', workspaceId)
      .where('task_sources.task_id', '=', taskId);
    if (source.source_kind === null) return eb.not(eb.exists(current));
    return eb.and([
      eb.exists(
        current
          .where('task_sources.source_kind', '=', source.source_kind)
          .where('task_sources.review_cycle', 'is', source.review_cycle)
          .where('task_sources.review_revision', 'is', source.review_revision),
      ),
      ...(review && source.review_cycle !== null
        ? [
            eb.exists(
              eb
                .selectFrom('review_request_cycles')
                .select('task_id')
                .where('task_id', '=', taskId)
                .where('review_cycle', '=', source.review_cycle)
                .where('completion_id', 'is', null),
            ),
          ]
        : []),
    ]);
  };

  // 0.（始まっていないスプリントの中だけ）入っている行を removed で閉じる。条件は 1 と同じ前提（読んだスプリントと列のままの、
  // 未完了のバックログのタスク、閉じていないワークスペース）
  const closeEntry =
    placement.kind === 'planned'
      ? [
          db.statement((q) =>
            q
              .updateTable('sprint_entries')
              .set({ ended_at: completedAt, outcome: 'removed' })
              .where('workspace_id', '=', workspaceId)
              .where('task_id', '=', taskId)
              .where('sprint_id', '=', placement.sprintId)
              .where('ended_at', 'is', null)
              .where((eb) =>
                eb.and([
                  eb.exists(openWorkspace(q, organizationId, workspaceId)),
                  eb.exists(sprintAsRead(q)),
                  sourceAsRead(eb),
                  eb.exists(
                    q
                      .selectFrom('tasks as closing')
                      .select('closing.id')
                      .where('closing.id', '=', taskId)
                      .where('closing.workspace_id', '=', workspaceId)
                      .where('closing.tray', '=', 'backlog')
                      .where('closing.completed_at', 'is', null)
                      .where('closing.deleted_at', 'is', null)
                      .where('closing.sprint_id', '=', placement.sprintId)
                      .where('closing.column_id', 'is', placement.columnId),
                  ),
                ]),
              ),
          ),
        ]
      : [];

  const statements = [
    ...closeEntry,
    // 1. tasks。変わった行が0なら、タスクが無い（バックログに無いタスクを含む）か、すでに完了か、読んでから書くまでにスプリントか列が変わった。
    // 置き場所ごとに、読んだスプリント（と列）のままで、スプリントの状態も読んだままであることを条件にする
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set({
          completed_at: completedAt,
          completed_by: userId,
          updated_at: completedAt,
          ...(placement.kind === 'planned' ? { sprint_id: null, column_id: null, column_position: null } : {}),
          ...(placement.kind === 'active' && placement.doneColumnId !== null
            ? { column_id: placement.doneColumnId, column_position: placement.doneColumnPosition }
            : {}),
        })
        .where('id', '=', taskId)
        .where('workspace_id', '=', workspaceId)
        .where('tray', '=', 'backlog')
        .where('completed_at', 'is', null)
        .where('deleted_at', 'is', null)
        .where((eb) => eb.exists(openWorkspace(q, organizationId, workspaceId)))
        .where((eb) => sourceAsRead(eb))
        .$if(placement.kind === 'outside', (qb) => qb.where('sprint_id', 'is', null))
        .$if(inSprint !== null, (qb) =>
          qb
            .where('sprint_id', '=', inSprint!.sprintId)
            .where('column_id', 'is', inSprint!.columnId)
            .where((eb) => eb.exists(sprintAsRead(q))),
        )
        // 始まっていないスプリントの中なら、0 でこの要求が入っている行を閉じた
        .$if(placement.kind === 'planned', (qb) =>
          qb.where((eb) =>
            eb.exists(
              q
                .selectFrom('sprint_entries as closed_entry')
                .select('closed_entry.id')
                .where('closed_entry.workspace_id', '=', workspaceId)
                .where('closed_entry.task_id', '=', taskId)
                .where('closed_entry.sprint_id', '=', inSprint!.sprintId)
                .where('closed_entry.ended_at', '=', completedAt)
                .where('closed_entry.outcome', '=', 'removed'),
            ),
          ),
        ),
    ),
    // 2. completions。直前の tasks 更新が通った要求だけ記録する。同じ時刻の別の依頼回も記録できる
    db.statement((q) =>
      q
        .insertInto('completions')
        .columns(completionColumns)
        .expression(
          q
            .selectFrom('tasks')
            // 区分は、親のストーリーの親のエピック、ストーリー、タスクの順に、最初に入っているものを使う
            .leftJoin('stories', (join) =>
              join.onRef('stories.id', '=', 'tasks.story_id').onRef('stories.workspace_id', '=', 'tasks.workspace_id'),
            )
            .leftJoin('epics', (join) =>
              join.onRef('epics.id', '=', 'stories.epic_id').onRef('epics.workspace_id', '=', 'tasks.workspace_id'),
            )
            // 段ごとに、同じワークスペースの区分だけを結ぶ。別のワークスペースの区分が結ばれていても、その段は飛ばして次の段へ下りる
            .leftJoin('categories as ec', (join) =>
              join.onRef('ec.id', '=', 'epics.category_id').onRef('ec.workspace_id', '=', 'tasks.workspace_id'),
            )
            .leftJoin('categories as sc', (join) =>
              join.onRef('sc.id', '=', 'stories.category_id').onRef('sc.workspace_id', '=', 'tasks.workspace_id'),
            )
            .leftJoin('categories as tc', (join) =>
              join.onRef('tc.id', '=', 'tasks.category_id').onRef('tc.workspace_id', '=', 'tasks.workspace_id'),
            )
            .select((eb) => [
              eb.val(completionId).as('id'),
              'tasks.workspace_id as workspace_id',
              'tasks.id as task_id',
              'tasks.completed_at as completed_at',
              'tasks.completed_by as completed_by',
              // 配下のサブタスクの完了の記録はポイントを持たない。ポイントはストーリーの完了の記録が持ち、ベロシティで二重に数えない（#1933）
              eb.case().when('tasks.story_id', 'is', null).then(eb.ref('tasks.points')).else(null).end().as('points'),
              'tasks.assignee_user_id as assignee_user_id',
              // 始まっていないスプリントの中の配下はスプリントに残るが、完了の記録はスプリントの外の完了にする
              // （後でそのスプリントが終わっても、始まる前の完了がベロシティに入らないように。#1932）
              placement.kind === 'active' && placement.sprintStatus === 'planned'
                ? eb.val<string | null>(null).as('sprint_id')
                : eb.ref('tasks.sprint_id').as('sprint_id'),
              eb.fn.coalesce('ec.id', 'sc.id', 'tc.id').as('category_id'),
              // 引き継いだ区分が月ごとに計上するときだけ入る。既定は完了した月（ワークスペースのタイムゾーン）
              eb
                .case()
                .when(
                  eb
                    .case()
                    .when('ec.id', 'is not', null)
                    .then(eb.ref('ec.is_billed_monthly'))
                    .when('sc.id', 'is not', null)
                    .then(eb.ref('sc.is_billed_monthly'))
                    .else(eb.ref('tc.is_billed_monthly'))
                    .end(),
                  '=',
                  1,
                )
                .then(billingMonth)
                .else(null)
                .end()
                .as('billing_month'),
              eb.val(completedAt).as('created_at'),
              eb.val(completedAt).as('updated_at'),
              eb.val(previousColumnId).as('previous_column_id'),
            ])
            .where(previousStatementChanged)
            .where((eb) =>
              eb.and([
                eb('tasks.id', '=', taskId),
                eb('tasks.workspace_id', '=', workspaceId),
                eb('tasks.completed_at', '=', completedAt),
                eb('tasks.completed_by', '=', userId),
              ]),
            ),
        ),
    ),
    // 保存済みの依頼回へ今回の完了を接続する。通常の取り消しだけがこの参照を外す。
    ...(review && source.review_cycle !== null
      ? [
          db.statement((q) =>
            q
              .updateTable('review_request_cycles')
              .set({ completion_id: completionId })
              .where('task_id', '=', taskId)
              .where('review_cycle', '=', source.review_cycle!)
              .where('completion_id', 'is', null)
              .where((eb) => eb.exists(completionExists(q, workspaceId, completionId))),
          ),
        ]
      : []),
    // 3. change_logs。自分の完了の記録が入ったときだけ
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns([
          'id',
          'organization_id',
          'workspace_id',
          'actor_user_id',
          'entity_type',
          'entity_id',
          'action',
          'changes_json',
          'created_at',
        ])
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(uuidv7(at)).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(userId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.val(taskId).as('entity_id'),
              eb.val('complete').as('action'),
              eb
                .val(
                  JSON.stringify({
                    completed_at: [null, completedAt],
                    completed_by: [null, { id: userId, name: userName }],
                  }),
                )
                .as('changes_json'),
              eb.val(completedAt).as('created_at'),
            ])
            .where((eb) => eb.exists(completionExists(q, workspaceId, completionId))),
        ),
    ),
    // 4. 始まっていないスプリントの中の完了だけ。スプリントから外した変更の履歴（名前は書くときの今の名前）。
    // 3 と同じく、自分の完了の記録が入ったときだけ
    ...(placement.kind === 'planned'
      ? [
          db.statement((q) =>
            q
              .insertInto('change_logs')
              .columns(changeLogColumns)
              .expression(
                q
                  .selectFrom('sprints as cur')
                  .select((eb) => [
                    eb.val(uuidv7(at)).as('id'),
                    eb.val(organizationId).as('organization_id'),
                    eb.val(workspaceId).as('workspace_id'),
                    eb.val(userId).as('actor_user_id'),
                    eb.val('task').as('entity_type'),
                    eb.val(taskId).as('entity_id'),
                    eb.val('update').as('action'),
                    sprintLeftLogSql('cur').as('changes_json'),
                    eb.val(completedAt).as('created_at'),
                  ])
                  .where('cur.id', '=', placement.sprintId)
                  .where('cur.workspace_id', '=', workspaceId)
                  .where((eb) => eb.exists(completionExists(q, workspaceId, completionId))),
              ),
          ),
        ]
      : []),
  ];
  return {
    statements,
    taskIndex: closeEntry.length,
  };
}

// 移す先の並び（親の配下か、親のないタスク）から、移すタスクを除いたもの。完了したタスクも並びに残っているので含める
function siblingTasks(
  from: Pick<QueryCreator<Tables>, 'selectFrom'>,
  workspaceId: string,
  storyId: string | null,
  taskId: string,
  lookup: 'position' | 'id' = 'position',
) {
  return backlogTasksUnder(from, workspaceId, storyId, lookup).where('tasks.id', '!=', taskId);
}

// 並べ替えで兄弟を引く文。ストーリー配下は位置順の索引を使い、ID が分かるときは主キーで引けるようにする。
// 親なしの分岐は backlogTasksUnder が story_id を索引に使わせない
// （test/backlog-filter.test.ts が ANALYZE の後の実行計画で確かめる）
export function siblingStatements(db: OrganizationDb, workspaceId: string, storyId: string | null, taskId: string) {
  const columns = ['tasks.id', 'tasks.position'] as const;
  return {
    last: () =>
      db.statement((q) =>
        siblingTasks(q, workspaceId, storyId, taskId)
          .select(columns)
          .orderBy('tasks.position', 'desc')
          .orderBy('tasks.id', 'desc')
          .limit(1),
      ),
    first: () =>
      db.statement((q) =>
        siblingTasks(q, workspaceId, storyId, taskId)
          .select(columns)
          .orderBy('tasks.position')
          .orderBy('tasks.id')
          .limit(1),
      ),
    byId: (afterId: string) =>
      db.statement((q) =>
        siblingTasks(q, workspaceId, storyId, taskId, 'id').select(columns).where('tasks.id', '=', afterId),
      ),
    ties: (after: Positioned) =>
      db.statement((q) =>
        siblingTasks(q, workspaceId, storyId, taskId)
          .select(columns)
          .where('tasks.position', '=', after.position)
          .where('tasks.id', '>', after.id)
          .orderBy('tasks.id')
          .limit(MAX_TIES + 1),
      ),
    next: (after: Positioned) =>
      db.statement((q) =>
        siblingTasks(q, workspaceId, storyId, taskId)
          .select(columns)
          .where('tasks.position', '>', after.position)
          .orderBy('tasks.position')
          .orderBy('tasks.id')
          .limit(1),
      ),
  };
}

// 移すタスクの新しい位置と、読んだ直前の行を決める。直前の行が移す先に無ければ 404。親の行の全件は読まず、直前の行と同じ値の行
// （上限 MAX_TIES より1行多くまで）と、それより大きい値の最初の行だけを読む
async function planTaskMove(
  db: OrganizationDb,
  workspaceId: string,
  storyId: string | null,
  taskId: string,
  afterId: string | null | undefined,
): Promise<{ plan: MovePlan; after: Positioned | null }> {
  const siblings = siblingStatements(db, workspaceId, storyId, taskId);
  if (afterId === undefined) return { plan: placeLast(await db.first(siblings.last())), after: null };
  if (afterId === null) return { plan: placeFirst(await db.first(siblings.first())), after: null };
  const after = await db.first(siblings.byId(afterId));
  if (after === undefined) throw new ApiError(404, 'not_found');
  const [ties, next] = await db.batch([siblings.ties(after), siblings.next(after)] as const);
  return { plan: placeAfter(after, ties.rows, next.rows[0]), after };
}

// 移す先の親を読む。無ければ 404。親が変わるときだけ、完了していれば 409（parent_completed）。
// 同じ親の中の並べ替えは、完了した親の下でもできる
async function readMoveParent(db: OrganizationDb, workspaceId: string, storyId: string, changing: boolean) {
  const story = await db.first(
    db.statement((q) =>
      storyRow(q, workspaceId, storyId)
        // 親が入っているスプリント。終了したか削除したスプリントの下へは移さない
        .leftJoin('sprints', (join) =>
          join.onRef('sprints.id', '=', 'stories.sprint_id').on('sprints.workspace_id', '=', workspaceId),
        )
        .select([
          'stories.id',
          'stories.title',
          'stories.completed_at',
          'stories.sprint_id',
          'sprints.status as sprint_status',
          'sprints.deleted_at as sprint_deleted_at',
        ]),
    ),
  );
  if (story === undefined) return rejectInvalidParent(db, workspaceId, storyId);
  if (changing && story.completed_at !== null) throw moveConflict('parent_completed');
  // 完了を取り消したストーリーが終了したスプリントに残っていると、その下へ移したタスクは二度と動かせなくなる。
  // 配下は親のスプリントに従うので、終了したか削除したスプリントに入っている親の下へは移さない（#1932）
  if (
    changing &&
    story.sprint_id !== null &&
    (story.sprint_status === 'closed' || story.sprint_status === null || story.sprint_deleted_at !== null)
  ) {
    throw moveConflict('sprint_closed');
  }
  return { id: story.id, title: story.title, sprintId: story.sprint_id };
}

// 変更の履歴に残すスプリントの形（{id, name}。名前が無ければ期間）
async function sprintLogRef(db: OrganizationDb, workspaceId: string, sprintId: string | null) {
  if (sprintId === null) return null;
  const sprint = await db.first(
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select(['sprints.id', 'sprints.name', 'sprints.start_on', 'sprints.end_on'])
        .where('sprints.id', '=', sprintId)
        .where('sprints.workspace_id', '=', workspaceId),
    ),
  );
  if (sprint === undefined) return null;
  return { id: sprint.id, name: sprint.name ?? `${sprint.start_on}〜${sprint.end_on}` };
}

// 親を付け替えたときの、移すタスクの次のスプリントと列（#1932 の「親の付け替え」）。
// - ストーリーの配下へ: 親のスプリントに従う。同じスプリントなら列と位置はそのまま、違うスプリントなら先頭の列の末尾、親がスプリントの外なら外す
// - 親のないタスクへ: いたスプリントに単位として残り、列もそのまま（作業中のカードがボードから黙って消えないため）
async function moveSprintPlan(
  db: OrganizationDb,
  workspaceId: string,
  current: { sprint_id: string | null; column_id: string | null; column_position: string | null },
  parent: { sprintId: string | null } | null,
) {
  const keep = { sprintId: current.sprint_id, columnId: current.column_id, position: current.column_position };
  if (parent === null || parent.sprintId === current.sprint_id) return keep;
  if (parent.sprintId === null) return { sprintId: null, columnId: null, position: null };
  const sprintId = parent.sprintId;
  const column = await db.first(db.statement((q) => firstColumn(q, workspaceId)));
  if (column === undefined) throw new ApiError(404, 'not_found');
  const last = await db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select('tasks.column_position')
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.sprint_id', '=', sprintId)
        .where('tasks.column_id', '=', column.id)
        .where('tasks.deleted_at', 'is', null)
        .orderBy('tasks.column_position', 'desc')
        .limit(1),
    ),
  );
  return { sprintId, columnId: column.id, position: generateKeyBetween(last?.column_position ?? null, null) };
}

// 移すタスク。削除していないバックログのタスクで、今の親の題と区分の名前（履歴に残す）も読む
function movingTask(db: OrganizationDb, workspaceId: string, taskId: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .leftJoin('stories', (join) =>
          join.onRef('stories.id', '=', 'tasks.story_id').onRef('stories.workspace_id', '=', 'tasks.workspace_id'),
        )
        .leftJoin('categories', (join) =>
          join
            .onRef('categories.id', '=', 'tasks.category_id')
            .onRef('categories.workspace_id', '=', 'tasks.workspace_id'),
        )
        .select([
          'tasks.id',
          'tasks.story_id',
          'tasks.completed_at',
          'tasks.category_id',
          'tasks.points',
          'tasks.sprint_id',
          'tasks.column_id',
          'tasks.column_position',
          'stories.title as story_title',
          'categories.name as category_name',
        ])
        .where('tasks.id', '=', taskId)
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.tray', '=', 'backlog')
        .where('tasks.deleted_at', 'is', null),
    ),
  );
}

export const taskMoveOperation = implement(taskMove, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const taskId = input.task_id;
  const afterId = input.after_task_id;
  if (afterId === taskId) throw new ApiError(400, 'invalid_input');

  // 移すタスクが無ければ 404、完了していれば 409（task_completed）。完了したタスクは画面に行が無く、並べ替えの対象にしない
  const current = await movingTask(db, workspaceId, taskId);
  if (current === undefined) throw new ApiError(404, 'not_found');
  if (current.completed_at !== null) throw moveConflict('task_completed');

  // 移す先の親は、同じワークスペースの削除していない課題。無ければ 404。親が変わるなら、完了していれば 409
  const parentId = input.story_id;
  const parentChanged = current.story_id !== parentId;
  const parent = parentId === null ? null : await readMoveParent(db, workspaceId, parentId, parentChanged);
  // ストーリーの下へ移して区分が消えるときは、前の区分を履歴に残す。親が変わってストーリーの下へ移すときは、
  // 書く文は区分が読んだ値（空も含む）のままであることも条件にする。読んだ後に付いた区分を、履歴なしに消さないため
  const guardsCategory = parentChanged && parentId !== null;
  // ポイントも同じ。ストーリーの配下のサブタスクはポイントを持たないので、ストーリーの下へ移したら空にして、前の値を履歴に残す（#1933）
  const clearedPoints = guardsCategory && current.points !== null ? current.points : null;
  const clearedCategory =
    parentChanged && parentId !== null && current.category_id !== null
      ? { id: current.category_id, name: current.category_name ?? '' }
      : null;
  const { plan, after } = await planTaskMove(db, workspaceId, parentId, taskId, afterId);
  // 親を付け替えるときの、次のスプリントと列。配下のサブタスクのスプリントは親のストーリーの写し（#1932）
  const next = parentChanged ? await moveSprintPlan(db, workspaceId, current, parent) : null;
  const sprintChanged = next !== null && next.sprintId !== current.sprint_id;
  const sprintChange = sprintChanged
    ? [await sprintLogRef(db, workspaceId, current.sprint_id), await sprintLogRef(db, workspaceId, next.sprintId)]
    : null;
  // 入る単位の行の付け外し。親のないタスクがストーリーの下へ入るなら自分の行を閉じ、配下が親のないタスクになってスプリントに残るなら行を足す
  const closesEntry = parentChanged && parentId !== null && current.story_id === null && current.sprint_id !== null;
  const opensEntry = parentChanged && parentId === null && current.story_id !== null && current.sprint_id !== null;

  const at = now();
  const updatedAt = at.toISOString();
  // 自分の更新が通った、という条件。振り直しと履歴は、これを自分の条件に持つ（batch() は件数 0 の文があっても後ろの文を書く）
  const moved = (from: Pick<QueryCreator<Tables>, 'selectFrom'>) =>
    from
      .selectFrom('tasks')
      .select('tasks.id')
      .where('tasks.id', '=', taskId)
      .where('tasks.workspace_id', '=', workspaceId)
      .where('tasks.story_id', parentId === null ? 'is' : '=', parentId)
      .where('tasks.position', '=', plan.position)
      .where('tasks.updated_at', '=', updatedAt);

  const results = await db.batch([
    // 条件は、読んだときの親のままで、閉じていないワークスペース、移す先の親（親が変わるなら完了していない）が今もあり、
    // 直前の行が今も読んだ値の位置にあること
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set({
          story_id: parentId,
          position: plan.position,
          updated_at: updatedAt,
          // 区分は親のないタスクにだけ入る。ストーリーの下へ移したら空にする
          ...(parentId === null ? {} : { category_id: null }),
          // ポイントは親のないタスクにだけ入る。ストーリーの下へ移したら空にする（#1933）
          ...(guardsCategory ? { points: null } : {}),
          ...(next === null
            ? {}
            : { sprint_id: next.sprintId, column_id: next.columnId, column_position: next.position }),
        })
        .where('id', '=', taskId)
        .where('workspace_id', '=', workspaceId)
        .where('tray', '=', 'backlog')
        .where('completed_at', 'is', null)
        .where('deleted_at', 'is', null)
        .where('story_id', current.story_id === null ? 'is' : '=', current.story_id)
        .$if(guardsCategory, (qb) =>
          qb
            .where('category_id', current.category_id === null ? 'is' : '=', current.category_id)
            .where('points', current.points === null ? 'is' : '=', current.points),
        )
        // 親を付け替えるときは、読んだスプリントと列のまま（次のスプリントと列は、読んだ値から決めた）
        .$if(next !== null, (qb) =>
          qb
            .where('sprint_id', current.sprint_id === null ? 'is' : '=', current.sprint_id)
            .where('column_id', current.column_id === null ? 'is' : '=', current.column_id),
        )
        .where((eb) => eb.exists(openWorkspace(q, organizationId, workspaceId)))
        .$if(parentId !== null, (qb) =>
          qb.where((eb) =>
            eb.exists(
              storyRow(q, workspaceId, parentId!)
                .select('stories.id')
                .$if(parentChanged, (sb) =>
                  sb
                    .where('stories.completed_at', 'is', null)
                    // 読んだ親のスプリントのまま（読んでから書くまでに親が移ったら、配下を親と食い違わせない）
                    .where('stories.sprint_id', parent!.sprintId === null ? 'is' : '=', parent!.sprintId)
                    // 親のスプリントは、削除していない始まっていないか進行中のもの
                    .$if(parent!.sprintId !== null, (pb) =>
                      pb.where((eb) => eb.exists(openSprint(q, workspaceId, parent!.sprintId!))),
                    ),
                ),
            ),
          ),
        )
        .$if(after !== null, (qb) =>
          qb.where((eb) =>
            eb.exists(
              siblingTasks(q, workspaceId, parentId, taskId, 'id')
                .select('tasks.id')
                .where('tasks.id', '=', after!.id)
                .where('tasks.position', '=', after!.position),
            ),
          ),
        ),
    ),
    // 同じ値の行の振り直し。読んだときの値のままの行だけを書く
    ...plan.renumber.map((row) =>
      db.statement((q) =>
        q
          .updateTable('tasks')
          .set({ position: row.to, updated_at: updatedAt })
          .where('id', '=', row.id)
          .where('workspace_id', '=', workspaceId)
          .where('story_id', parentId === null ? 'is' : '=', parentId)
          .where('position', '=', row.from)
          .where('deleted_at', 'is', null)
          .where((eb) => eb.exists(moved(q))),
      ),
    ),
    // 親が変わったときだけ履歴を書く。並べ替えだけなら残さない
    ...(parentChanged
      ? [
          db.statement((q) =>
            q
              .insertInto('change_logs')
              .columns(changeLogColumns)
              .expression(
                q
                  .selectNoFrom((eb) => [
                    eb.val(uuidv7(at)).as('id'),
                    eb.val(organizationId).as('organization_id'),
                    eb.val(workspaceId).as('workspace_id'),
                    eb.val(actorUserId).as('actor_user_id'),
                    eb.val('task').as('entity_type'),
                    eb.val(taskId).as('entity_id'),
                    eb.val('update').as('action'),
                    eb
                      .val(
                        JSON.stringify({
                          story: [
                            current.story_id === null ? null : { id: current.story_id, title: current.story_title },
                            parent === null ? null : { id: parent.id, title: parent.title },
                          ],
                          ...(clearedCategory === null ? {} : { category: [clearedCategory, null] }),
                          ...(clearedPoints === null ? {} : { points: [clearedPoints, null] }),
                          ...(sprintChange === null ? {} : { sprint: sprintChange }),
                        }),
                      )
                      .as('changes_json'),
                    eb.val(updatedAt).as('created_at'),
                  ])
                  .where((eb) => eb.exists(moved(q))),
              ),
          ),
        ]
      : []),
    // 親のないタスクがストーリーの下へ入った。入る単位はストーリーになるので、自分の行を removed で閉じる
    ...(closesEntry
      ? [
          db.statement((q) =>
            q
              .updateTable('sprint_entries')
              .set({ ended_at: updatedAt, outcome: 'removed' })
              .where('workspace_id', '=', workspaceId)
              .where('task_id', '=', taskId)
              .where('sprint_id', '=', current.sprint_id!)
              .where('ended_at', 'is', null)
              .where((eb) => eb.exists(moved(q))),
          ),
        ]
      : []),
    // 配下が親のないタスクになってスプリントに残った。単位として入った行を足す
    ...(opensEntry
      ? [
          db.statement((q) =>
            q
              .insertInto('sprint_entries')
              .columns(['id', 'workspace_id', 'sprint_id', 'task_id', 'added_at', 'added_by', 'ended_at', 'outcome'])
              .expression(
                q
                  .selectNoFrom((eb) => [
                    eb.val(uuidv7(at)).as('id'),
                    eb.val(workspaceId).as('workspace_id'),
                    eb.val(current.sprint_id!).as('sprint_id'),
                    eb.val(taskId).as('task_id'),
                    eb.val(updatedAt).as('added_at'),
                    eb.val(actorUserId).as('added_by'),
                    eb.val(null).as('ended_at'),
                    eb.val(null).as('outcome'),
                  ])
                  .where((eb) => eb.exists(moved(q))),
              ),
          ),
        ]
      : []),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 読んでから書くまでに、閉じたか、タスクが消えたか完了したか、親か直前の行が消えたか、親が完了したか、
    // 別の要求が先に親を移したか直前の行を動かした
    await throwIfClosed(db, workspaceId);
    const latest = await movingTask(db, workspaceId, taskId);
    if (latest === undefined) throw new ApiError(404, 'not_found');
    if (latest.completed_at !== null) throw moveConflict('task_completed');
    if (parentId !== null) await readMoveParent(db, workspaceId, parentId, parentChanged);
    if (afterId != null) await planTaskMove(db, workspaceId, parentId, taskId, afterId);
    throw moveConflict('changed');
  }
  return { task_id: taskId, story_id: parentId };
});
