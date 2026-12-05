import { issueTypeSchema } from '../../shared/story.ts';
import { monthIn, now } from '../../shared/clock.ts';
import {
  storyChoices,
  storyComplete,
  storyCreate,
  storyGet,
  storyMove,
  storyReopen,
  storyUpdate,
  type StoryDetail,
} from '../../shared/operations/story/index.ts';
import type { StoryCompletionConflictReason } from '../../shared/operations/story/story-complete.ts';
import {
  previousStatementChanged,
  type OrganizationDb,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import {
  asIs,
  changeLogStatement,
  linkUrl,
  type MergeFields,
  longText,
  mergeTargetConditions,
  readMergeTarget,
  staleFields,
  openDatesConflict,
  expectsOpenDates,
  trimmed,
} from './change-log-merge.ts';
import { categoryConflict, categoryRow, readCategoryRef, refOf } from './definition-refs.ts';
import { implement } from './implement.ts';
import { issueKeyOf, issueKeyStatement } from './issue-key.ts';
import { notFoundOf } from './kind-conversion.ts';
import {
  MAX_TIES,
  createPositionWindow,
  moveConflict,
  placeAfter,
  placeFirst,
  placeLast,
  type MovePlan,
  type Positioned,
} from './move-position.ts';
import { afterUpdate, assertStartNotAfterDueOpen } from './start-on.ts';
import { storyDeletion } from './tree-delete.ts';
import { actorUserIdOf, changeLogColumns, openWorkspace, throwIfClosed } from './write-guards.ts';

// ストーリーのダイアログの欄。作るときの履歴に使う
const EDITABLE_FIELDS = ['title', 'acceptance_criteria_md', 'body_md', 'due_on', 'start_on', 'link_url'] as const;

// 同時の更新に負けたときにやり直す回数の上限。超えたら 409 の conflict
const MAX_UPDATE_ATTEMPTS = 3;

// 削除していないストーリーの、ダイアログが出す欄と、自身に振った区分（履歴と書く文の条件に使う）。ワークスペースで必ず絞る。
// 区分は、親のエピックがあればその区分（削除していないもの）を引き継ぎ、無ければ自身の区分を出す
async function readStory(db: OrganizationDb, workspaceId: string, storyId: string) {
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('stories')
        .innerJoin('workspaces', (join) =>
          join
            .onRef('workspaces.id', '=', 'stories.workspace_id')
            .on('workspaces.organization_id', '=', db.organizationId),
        )
        .leftJoin('epics', (join) =>
          join.onRef('epics.id', '=', 'stories.epic_id').onRef('epics.workspace_id', '=', 'stories.workspace_id'),
        )
        .leftJoin('categories as ec', (join) =>
          join
            .onRef('ec.id', '=', 'epics.category_id')
            .onRef('ec.workspace_id', '=', 'stories.workspace_id')
            .on('ec.deleted_at', 'is', null),
        )
        .leftJoin('categories as sc', (join) =>
          join.onRef('sc.id', '=', 'stories.category_id').onRef('sc.workspace_id', '=', 'stories.workspace_id'),
        )
        .select([
          'stories.id',
          'stories.title',
          'stories.issue_number',
          'workspaces.issue_prefix',
          'stories.issue_type',
          'stories.acceptance_criteria_md',
          'stories.body_md',
          'stories.due_on',
          'stories.start_on',
          'stories.link_url',
          'stories.points',
          'stories.epic_id',
          'stories.category_id',
          'stories.created_by',
          'stories.completed_at',
          'epics.completed_at as epic_completed_at',
          'epics.deleted_at as epic_deleted_at',
          'sc.name as category_name',
          'sc.deleted_at as category_deleted_at',
          'ec.id as epic_category_id',
          'ec.name as epic_category_name',
        ])
        .where('stories.id', '=', storyId)
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null),
    ),
  );
  return row;
}

type StoryRow = NonNullable<Awaited<ReturnType<typeof readStory>>>;

function detailOf(row: StoryRow): StoryDetail {
  const category =
    row.epic_id !== null
      ? row.epic_category_id === null
        ? null
        : { id: row.epic_category_id, name: row.epic_category_name ?? '', inherited: true }
      : row.category_id === null || row.category_deleted_at !== null
        ? null
        : { id: row.category_id, name: row.category_name ?? '', inherited: false };
  return {
    id: row.id,
    title: row.title,
    issue_key: issueKeyOf(row.issue_prefix, row.issue_number),
    issue_type: issueTypeSchema.parse(row.issue_type),
    acceptance_criteria_md: row.acceptance_criteria_md,
    body_md: row.body_md,
    due_on: row.due_on,
    start_on: row.start_on,
    link_url: row.link_url,
    points: row.points as StoryDetail['points'],
    epic_id: row.epic_id,
    category,
  };
}

// 削除のボタンと確認のために、呼んだ人が削除できるか（作った人かリーダー。管理者を含む）、まとめて削除できるかと、配下の件数も返す
export const storyGetOperation = implement(storyGet, async ({ db, actor, workspace, input }) => {
  const story = await readStory(db, workspace.workspaceId, input.story_id);
  if (story === undefined) throw await notFoundOf(db, workspace.workspaceId, 'story', input.story_id);
  // 完了の状態。配下の未完了のタスクは、完了にできるかの判定（story-complete）と同じく、削除していないバックログのタスクを数える
  const open = await db.first(
    db.statement((q) =>
      openTasksUnder(q, workspace.workspaceId, story.id)
        .clearSelect()
        .select((eb) => eb.fn.countAll<number>().as('count')),
    ),
  );
  return {
    story: detailOf(story),
    ...(await storyDeletion(db, actor, workspace, story)),
    completed_at: story.completed_at,
    open_task_count: Number(open?.count ?? 0),
    // 削除したエピックは親として数えない（story-complete の判定と同じ）
    parent_finished: story.epic_deleted_at === null && story.epic_completed_at !== null,
  };
});

// サブタスクの親に選べる課題。1つの文で、削除していない完了していない課題を、親のエピック（削除していないもの）と結んで読む。
// 親のエピックが削除されているストーリーは出さない。並びは、エピックの順（position、id）にその下のもの、続けて親のないもの
export const storyChoicesOperation = implement(storyChoices, async ({ db, workspace }) => {
  const workspaceId = workspace.workspaceId;
  const result = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('stories')
        .leftJoin('epics', (join) =>
          join
            .onRef('epics.id', '=', 'stories.epic_id')
            .on('epics.workspace_id', '=', workspaceId)
            .on('epics.deleted_at', 'is', null),
        )
        .select([
          'stories.id',
          'stories.title',
          'stories.issue_type',
          'epics.id as epic_ref_id',
          'epics.title as epic_title',
        ])
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null)
        .where('stories.completed_at', 'is', null)
        .where((eb) => eb.or([eb('stories.epic_id', 'is', null), eb('epics.id', 'is not', null)]))
        .orderBy((eb) => eb('stories.epic_id', 'is', null))
        .orderBy('epics.position')
        .orderBy('epics.id')
        .orderBy('stories.position')
        .orderBy('stories.id'),
    ),
  );
  return {
    stories: result.map((row) => ({
      id: row.id,
      title: row.title,
      ...(row.issue_type === 'story' ? {} : { issue_type: issueTypeSchema.parse(row.issue_type) }),
      epic: row.epic_ref_id === null ? null : { id: row.epic_ref_id, title: row.epic_title ?? '' },
    })),
  };
});

// 作るストーリーの親のエピックを読む（引き継ぐ区分は、削除していないものだけ）。無ければ 404、完了していれば 409（parent_completed）
async function readParentEpic(db: OrganizationDb, workspaceId: string, epicId: string) {
  const epic = await db.first(
    db.statement((q) =>
      epicRow(q, workspaceId, epicId)
        .leftJoin('categories', (join) =>
          join
            .onRef('categories.id', '=', 'epics.category_id')
            .onRef('categories.workspace_id', '=', 'epics.workspace_id')
            .on('categories.deleted_at', 'is', null),
        )
        .select([
          'epics.id',
          'epics.title',
          'epics.completed_at',
          'categories.id as category_id',
          'categories.name as category_name',
        ]),
    ),
  );
  if (epic === undefined) throw new ApiError(404, 'not_found');
  if (epic.completed_at !== null) throw moveConflict('parent_completed');
  return {
    id: epic.id,
    title: epic.title,
    category: epic.category_id === null ? null : { id: epic.category_id, name: epic.category_name ?? '' },
  };
}

export const storyCreateOperation = implement(storyCreate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;

  // 開始日は期日以前（違えば 400 の invalid_input。閉じたワークスペースは 409 が先）
  await assertStartNotAfterDueOpen(db, workspaceId, input.start_on, input.due_on);

  // 親のエピックは、同じワークスペースの削除していない、完了していないエピック。無ければ 404、完了していれば 409。書く文にも同じ条件を入れる
  const parentId = input.epic_id;
  // 区分は親のないストーリーだけが持つ（エピックの下では引き継ぐ）
  if (parentId !== null && input.category_id !== null) throw categoryConflict('has_parent');
  // 閉じたワークスペースは、親の状態より先に 409（workspace_closed）で断る
  if (parentId !== null) await throwIfClosed(db, workspaceId);
  const parent = parentId === null ? null : await readParentEpic(db, workspaceId, parentId);

  // 区分は、同じワークスペースの削除していない区分だけ。読んで名前を履歴に残し、書く文にも同じ条件を入れる
  const category = input.category_id === null ? null : await readCategoryRef(db, workspaceId, input.category_id);

  if (input.issue_type !== 'story' && input.acceptance_criteria_md !== null) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(400, 'invalid_input');
  }

  const afterId = input.after_story_id;
  if (afterId != null && parentId === null) await throwIfClosed(db, workspaceId);
  const at = now();
  const createdAt = at.toISOString();
  const storyId = uuidv7(at);
  const { plan, after } = await planStoryMove(db, workspaceId, parentId, storyId, afterId);

  const created: Record<string, [null, unknown]> = {
    title: [null, input.title],
    issue_type: [null, input.issue_type],
  };
  for (const field of EDITABLE_FIELDS) {
    if (field !== 'title' && input[field] !== null) created[field] = [null, input[field]];
  }
  if (category !== null) created.category = [null, category];
  // 親のエピックの下に作ったときは、親を履歴に残す（story-move の {"epic": [前, 後]} と同じ値の形）
  if (parent !== null) created.epic = [null, { id: parent.id, title: parent.title }];

  const createdRow = (from: Pick<QueryCreator<OrganizationTables>, 'selectFrom'>) =>
    from
      .selectFrom('stories')
      .select('stories.id')
      .where('stories.id', '=', storyId)
      .where('stories.workspace_id', '=', workspaceId);

  const [inserted, , keyResult] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('stories')
        .columns([
          'id',
          'workspace_id',
          'epic_id',
          'title',
          'issue_type',
          'acceptance_criteria_md',
          'body_md',
          'due_on',
          'start_on',
          'link_url',
          'category_id',
          'created_by',
          'position',
          'created_at',
          'updated_at',
        ])
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(storyId).as('id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(parent?.id ?? null).as('epic_id'),
              eb.val(input.title).as('title'),
              eb.val(input.issue_type).as('issue_type'),
              eb.val(input.acceptance_criteria_md).as('acceptance_criteria_md'),
              eb.val(input.body_md).as('body_md'),
              eb.val(input.due_on).as('due_on'),
              eb.val(input.start_on).as('start_on'),
              eb.val(input.link_url).as('link_url'),
              eb.val(category?.id ?? null).as('category_id'),
              eb.val(actorUserId).as('created_by'),
              eb.val(plan.position).as('position'),
              eb.val(createdAt).as('created_at'),
              eb.val(createdAt).as('updated_at'),
            ])
            .where((eb) => eb.exists(openWorkspace(eb, organizationId, workspaceId)))
            .$if(parent !== null, (qb) =>
              qb.where((eb) =>
                eb.exists(
                  epicRow(eb, workspaceId, parent!.id).select('epics.id').where('epics.completed_at', 'is', null),
                ),
              ),
            )
            .$if(category !== null, (qb) =>
              qb.where((eb) => eb.exists(categoryRow(eb, workspaceId, category!.id).select('categories.id'))),
            )
            .$if(after !== null, (qb) => {
              const { lastPosition, expected } = createPositionWindow(after!, plan);
              const current = siblingStories(q, workspaceId, parentId, storyId)
                .where('stories.position', '>=', after!.position)
                .where('stories.position', '<=', lastPosition)
                .where((eb) => eb.or([eb('stories.position', '>', after!.position), eb('stories.id', '>=', after!.id)]))
                .select((eb) =>
                  eb.fn
                    .agg<string>('json_group_array', [eb.fn('json_array', ['stories.position', 'stories.id'])])
                    .orderBy('stories.position')
                    .orderBy('stories.id')
                    .as('positions'),
                );
              return qb.where((eb) => eb(current, '=', expected));
            }),
        ),
    ),
    // 作った行があるときだけ履歴を書く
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
              eb.val('story').as('entity_type'),
              eb.val(storyId).as('entity_id'),
              eb.val('create').as('action'),
              eb.val(JSON.stringify(created)).as('changes_json'),
              eb.val(createdAt).as('created_at'),
            ])
            .where((eb) => eb.exists(createdRow(q))),
        ),
    ),
    issueKeyStatement(db, workspaceId, 'stories', storyId),
    ...plan.renumber.map((row) =>
      db.statement((q) =>
        q
          .updateTable('stories')
          .set({ position: row.to, updated_at: createdAt })
          .where('id', '=', row.id)
          .where('workspace_id', '=', workspaceId)
          .where('epic_id', parentId === null ? 'is' : '=', parentId)
          .where('position', '=', row.from)
          .where('deleted_at', 'is', null)
          .where((eb) => eb.exists(createdRow(q))),
      ),
    ),
  ]);

  if (inserted.changes === 0) {
    await throwIfClosed(db, workspaceId);
    // 読んでから書くまでに親のエピックがクリアか削除されたかを読み直して、404 か 409 を返す
    if (parentId !== null) await readParentEpic(db, workspaceId, parentId);
    if (category !== null) await readCategoryRef(db, workspaceId, category.id);
    if (after !== null) {
      const latest = await db.first(
        db.statement((q) =>
          siblingStories(q, workspaceId, parentId, storyId).select('stories.id').where('stories.id', '=', after.id),
        ),
      );
      if (latest !== undefined) throw moveConflict('changed');
    }
    throw new ApiError(404, 'not_found');
  }
  const key = keyResult.rows[0];
  return {
    story: {
      id: storyId,
      title: input.title,
      issue_key: issueKeyOf(key?.issue_prefix ?? null, key?.issue_number ?? null),
      issue_type: input.issue_type,
      acceptance_criteria_md: input.acceptance_criteria_md,
      body_md: input.body_md,
      due_on: input.due_on,
      start_on: input.start_on,
      link_url: input.link_url,
      // 作るときはポイントを受け取らない。見積もりは作った後に引き出しで付ける
      points: null,
      epic_id: parent?.id ?? null,
      category:
        parent !== null
          ? parent.category === null
            ? null
            : { ...parent.category, inherited: true }
          : category === null
            ? null
            : { ...category, inherited: false },
    },
  };
});

// 書く欄。タイトルは空にできないので、欄ごとに型を分ける
type UpdatedFields = {
  title?: string;
  acceptance_criteria_md?: string | null;
  body_md?: string | null;
  due_on?: string | null;
  start_on?: string | null;
  link_url?: string | null;
  points?: StoryDetail['points'];
  category_id?: string | null;
};

// 読んだ値と、送られた値の差。送られた欄のうち、読んだ値と違うものだけを書く。区分の履歴は {id, name} で残す
// （nextCategory は送られた区分。外すときと送られないときは null）
function diffOf(current: StoryRow, input: UpdatedFields, nextCategory: { id: string; name: string } | null) {
  const values: UpdatedFields = {};
  const changes: Record<string, [unknown, unknown]> = {};
  if (input.title !== undefined && input.title !== current.title) {
    values.title = input.title;
    changes.title = [current.title, input.title];
  }
  for (const field of ['acceptance_criteria_md', 'body_md', 'due_on', 'start_on', 'link_url'] as const) {
    const next = input[field];
    if (next === undefined || next === current[field]) continue;
    values[field] = next;
    changes[field] = [current[field], next];
  }
  if (input.points !== undefined && input.points !== current.points) {
    values.points = input.points;
    changes.points = [current.points, input.points];
  }
  if (input.category_id !== undefined && input.category_id !== current.category_id) {
    values.category_id = input.category_id;
    changes.category = [refOf(current.category_id, current.category_name), nextCategory];
  }
  return { values, changes, isEmpty: Object.keys(changes).length === 0 };
}

// 照合とまとめの欄。expected の照合と履歴のまとめは change-log-merge.ts が受け持つ（task-update、epic-update と共通）。
// ポイントは、正規化の決まりが無い（#1933）
const MERGE_FIELDS = {
  title: trimmed,
  acceptance_criteria_md: longText,
  body_md: longText,
  due_on: asIs,
  start_on: asIs,
  link_url: linkUrl,
  points: asIs,
} satisfies MergeFields<(typeof EDITABLE_FIELDS)[number] | 'points'>;

export const storyUpdateOperation = implement(storyUpdate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const storyId = input.story_id;
  const entity = { entityType: 'story', workspaceId, entityId: storyId } as const;

  // 読んだ値からの差を、「読んだ値のままなら」という条件つきで書く。読んでから書くまでに別の要求が同じ欄を変えていたら、
  // 更新は通らない（履歴の「前」がずれるのと、同じ値の指定が取りこぼされるのを防ぐ）。通らなかったら読み直して、差を作り直す。
  // 別の欄だけを変えた要求とは、条件がぶつからない（送っていない欄は条件にも書く値にも入れない）
  for (let attempt = 0; attempt < MAX_UPDATE_ATTEMPTS; attempt++) {
    const current = await readStory(db, workspaceId, storyId);
    if (current === undefined) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(404, 'not_found');
    }
    if (current.issue_type !== 'story' && input.acceptance_criteria_md != null) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(400, 'invalid_input');
    }
    const dateConflict = openDatesConflict(current, input.expected);
    if (dateConflict !== null) {
      await throwIfClosed(db, workspaceId);
      throw dateConflict;
    }
    // 区分は親のないストーリーだけが持つ（エピックの下では引き継ぐ）。振る区分は、同じワークスペースの削除していない区分だけ（無ければ 404）
    const categoryChanging = input.category_id !== undefined && input.category_id !== current.category_id;
    if (categoryChanging && current.epic_id !== null) throw categoryConflict('has_parent');
    const nextCategory =
      !categoryChanging || input.category_id == null ? null : await readCategoryRef(db, workspaceId, input.category_id);
    const { values, changes, isEmpty } = diffOf(current, input, nextCategory);
    if (isEmpty) {
      // 書くものが無くても、閉じたワークスペースは断る
      await throwIfClosed(db, workspaceId);
      return { story: detailOf(current) };
    }
    // 完了したストーリーのポイントは変えない。完了の記録（completions.points）がベロシティに使われるため（task-update と同じ。#1933）
    if (values.points !== undefined && current.completed_at !== null) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(409, 'conflict', { reason: 'completed' });
    }
    // 書き始める前の値が今と違う欄があれば、何も書かずに今の値を返す
    const stale = staleFields(MERGE_FIELDS, current, values, input.expected);
    if (Object.keys(stale).length > 0) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(409, 'conflict', { reason: 'stale', current: stale });
    }
    // 変更の後の開始日が期日より後なら断る（閉じたワークスペースは workspace_closed が先）
    const after = afterUpdate(current, values);
    await assertStartNotAfterDueOpen(db, workspaceId, after.startOn, after.dueOn);

    const expectedDates = expectsOpenDates(input.expected);
    const at = now();
    const updatedAt = at.toISOString();
    const mergeTarget = await readMergeTarget(db, MERGE_FIELDS, entity, actorUserId, changes, at);
    const results = await db.batch([
      db.statement((q) =>
        q
          .updateTable('stories')
          .set({ ...values, updated_at: updatedAt })
          .where((eb) =>
            eb.and([
              eb('id', '=', storyId),
              eb('workspace_id', '=', workspaceId),
              eb('deleted_at', 'is', null),
              eb.exists(openWorkspace(q, organizationId, workspaceId)),
              ...(input.expected?.completed_at === null ? [eb('completed_at', 'is', null)] : []),
              // まとめる行が、読んだときのまま、かつ、まだこのストーリーの最新の履歴の行（変わっていたら何も書かず、読み直してやり直す）
              ...mergeTargetConditions(eb, organizationId, entity, mergeTarget),
              // 書く欄が、読んだときの値のまま
              ...(values.title === undefined ? [] : [eb('title', 'is', current.title)]),
              // 種類の変更と重なったとき、バグやタスクに受け入れ基準を書き込まない
              ...(values.acceptance_criteria_md === undefined
                ? []
                : [
                    eb('acceptance_criteria_md', 'is', current.acceptance_criteria_md),
                    eb('issue_type', '=', current.issue_type),
                  ]),
              ...(values.body_md === undefined ? [] : [eb('body_md', 'is', current.body_md)]),
              // 開始日と期日は、どちらかを書くなら両方が読んだときの値のまま（開始日が期日以前であることを、書く文の条件にも入れる）
              ...(!expectedDates && values.due_on === undefined && values.start_on === undefined
                ? []
                : [eb('due_on', 'is', current.due_on), eb('start_on', 'is', current.start_on)]),
              ...(values.link_url === undefined ? [] : [eb('link_url', 'is', current.link_url)]),
              // ポイントは、読んだ値のままで、完了していない（読んでから書くまでに完了にされたら、次の周の読み直しで 409）
              ...(values.points === undefined
                ? []
                : [eb('points', 'is', current.points), eb('completed_at', 'is', null)]),
              // 区分は、読んだ値のままで、親が無く、振る区分が削除されていない
              ...(values.category_id === undefined
                ? []
                : [eb('category_id', 'is', current.category_id), eb('epic_id', 'is', null)]),
              ...(nextCategory === null
                ? []
                : [eb.exists(categoryRow(q, workspaceId, nextCategory.id).select('categories.id'))]),
            ]),
          ),
      ),
      // 履歴は、直前の更新が行を変えたときだけ書く（負けた要求は、止めた時計で同じ値を書いていても、履歴を書かない）。まとめる行があれば、行を足さずに書き換える
      changeLogStatement(db, entity, { actorUserId, at, changes, mergeTarget }),
    ]);

    if ((results[0]?.changes ?? 0) > 0) {
      const updated = await readStory(db, workspaceId, storyId);
      if (updated === undefined) throw new ApiError(404, 'not_found');
      return { story: detailOf(updated) };
    }
    // 閉じていれば 409 の workspace_closed。無ければ 404。どちらでもなければ、別の要求が先に同じ欄を変えたので、読み直してやり直す
    // （エピックの下へ移されていれば次の周が has_parent に、区分が削除されていれば次の周の読み取りが 404 にする）
    await throwIfClosed(db, workspaceId);
    if ((await readStory(db, workspaceId, storyId)) === undefined) throw new ApiError(404, 'not_found');
  }
  throw new ApiError(409, 'conflict');
});

type Tables = OrganizationTables;

// 移す先の並び（エピックの配下か、親のないストーリー）から、移すストーリーを除いたもの。完了したストーリーも含める
function siblingStories(
  from: Pick<QueryCreator<Tables>, 'selectFrom'>,
  workspaceId: string,
  epicId: string | null,
  storyId: string,
) {
  return from
    .selectFrom('stories')
    .where('stories.workspace_id', '=', workspaceId)
    .where('stories.epic_id', epicId === null ? 'is' : '=', epicId)
    .where('stories.deleted_at', 'is', null)
    .where('stories.id', '!=', storyId);
}

// 移す先の親にできる、削除していないエピック。完了していないかは、呼ぶ側が見る
function epicRow(from: Pick<QueryCreator<Tables>, 'selectFrom'>, workspaceId: string, epicId: string) {
  return from
    .selectFrom('epics')
    .where('epics.id', '=', epicId)
    .where('epics.workspace_id', '=', workspaceId)
    .where('epics.deleted_at', 'is', null);
}

// 移す先のエピックを読む。無ければ 404。親が変わるときだけ、完了していれば 409（parent_completed）
async function readMoveEpic(db: OrganizationDb, workspaceId: string, epicId: string, changing: boolean) {
  const epic = await db.first(
    db.statement((q) => epicRow(q, workspaceId, epicId).select(['epics.id', 'epics.title', 'epics.completed_at'])),
  );
  if (epic === undefined) throw new ApiError(404, 'not_found');
  if (changing && epic.completed_at !== null) throw moveConflict('parent_completed');
  return { id: epic.id, title: epic.title };
}

// 移すストーリーの新しい位置と、読んだ直前の行を決める。考え方はタスクの移動（task.ts の planTaskMove）と同じ
async function planStoryMove(
  db: OrganizationDb,
  workspaceId: string,
  epicId: string | null,
  storyId: string,
  afterId: string | null | undefined,
): Promise<{ plan: MovePlan; after: Positioned | null }> {
  const columns = ['stories.id', 'stories.position'] as const;
  if (afterId === undefined) {
    const last = await db.first(
      db.statement((q) =>
        siblingStories(q, workspaceId, epicId, storyId)
          .select(columns)
          .orderBy('stories.position', 'desc')
          .orderBy('stories.id', 'desc')
          .limit(1),
      ),
    );
    return { plan: placeLast(last), after: null };
  }
  if (afterId === null) {
    const first = await db.first(
      db.statement((q) =>
        siblingStories(q, workspaceId, epicId, storyId)
          .select(columns)
          .orderBy('stories.position')
          .orderBy('stories.id')
          .limit(1),
      ),
    );
    return { plan: placeFirst(first), after: null };
  }
  const after = await db.first(
    db.statement((q) =>
      siblingStories(q, workspaceId, epicId, storyId).select(columns).where('stories.id', '=', afterId),
    ),
  );
  if (after === undefined) throw new ApiError(404, 'not_found');
  const [ties, next] = await db.batch([
    db.statement((q) =>
      siblingStories(q, workspaceId, epicId, storyId)
        .select(columns)
        .where('stories.position', '=', after.position)
        .where('stories.id', '>', after.id)
        .orderBy('stories.id')
        .limit(MAX_TIES + 1),
    ),
    db.statement((q) =>
      siblingStories(q, workspaceId, epicId, storyId)
        .select(columns)
        .where('stories.position', '>', after.position)
        .orderBy('stories.position')
        .orderBy('stories.id')
        .limit(1),
    ),
  ] as const);
  return { plan: placeAfter(after, ties.rows, next.rows[0]), after };
}

// 移すストーリーと、今の親の題と区分の名前（履歴に残す）
function movingStory(db: OrganizationDb, workspaceId: string, storyId: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('stories')
        .leftJoin('epics', (join) =>
          join.onRef('epics.id', '=', 'stories.epic_id').onRef('epics.workspace_id', '=', 'stories.workspace_id'),
        )
        .leftJoin('categories', (join) =>
          join
            .onRef('categories.id', '=', 'stories.category_id')
            .onRef('categories.workspace_id', '=', 'stories.workspace_id'),
        )
        .select([
          'stories.id',
          'stories.epic_id',
          'stories.category_id',
          'epics.title as epic_title',
          'epics.completed_at as epic_completed_at',
          'categories.name as category_name',
        ])
        .where('stories.id', '=', storyId)
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null),
    ),
  );
}

export const storyMoveOperation = implement(storyMove, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const storyId = input.story_id;
  const afterId = input.after_story_id;
  if (afterId === storyId) throw new ApiError(400, 'invalid_input');

  const current = await movingStory(db, workspaceId, storyId);
  if (current === undefined) throw new ApiError(404, 'not_found');
  const parentId = input.epic_id;
  const parentChanged = current.epic_id !== parentId;
  // クリアしたエピックの配下は動かさない。完了したストーリーを出すと、クリア済みのエピックが空になり、
  // 同じストーリーで別のエピックをもう一度クリアでき、完了の取り消しの守り（parent_completed）も外れる
  if (parentChanged && current.epic_id !== null && current.epic_completed_at !== null) {
    throw moveConflict('parent_completed');
  }
  const parent = parentId === null ? null : await readMoveEpic(db, workspaceId, parentId, parentChanged);
  // エピックの下へ移して区分が消えるときは、前の区分を履歴に残す。親が変わってエピックの下へ移すときは、
  // 書く文は区分が読んだ値（空も含む）のままであることも条件にする。読んだ後に付いた区分を、履歴なしに消さないため
  const guardsCategory = parentChanged && parentId !== null;
  const clearedCategory =
    parentChanged && parentId !== null && current.category_id !== null
      ? { id: current.category_id, name: current.category_name ?? '' }
      : null;
  const { plan, after } = await planStoryMove(db, workspaceId, parentId, storyId, afterId);

  const at = now();
  const updatedAt = at.toISOString();
  // 自分の更新が通った、という条件。振り直しと履歴は、これを自分の条件に持つ
  const moved = (from: Pick<QueryCreator<Tables>, 'selectFrom'>) =>
    from
      .selectFrom('stories')
      .select('stories.id')
      .where('stories.id', '=', storyId)
      .where('stories.workspace_id', '=', workspaceId)
      .where('stories.epic_id', parentId === null ? 'is' : '=', parentId)
      .where('stories.position', '=', plan.position)
      .where('stories.updated_at', '=', updatedAt);

  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('stories')
        .set({
          epic_id: parentId,
          position: plan.position,
          updated_at: updatedAt,
          // 区分は親のないストーリーにだけ入る。エピックの下へ移したら空にする
          ...(parentId === null ? {} : { category_id: null }),
        })
        .where('id', '=', storyId)
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .where('epic_id', current.epic_id === null ? 'is' : '=', current.epic_id)
        .$if(guardsCategory, (qb) =>
          qb.where('category_id', current.category_id === null ? 'is' : '=', current.category_id),
        )
        .where((eb) => eb.exists(openWorkspace(q, organizationId, workspaceId)))
        // 読んだ今の親が、書くときにも完了していない（親を変えるときだけ）
        .$if(parentChanged && current.epic_id !== null, (qb) =>
          qb.where((eb) =>
            eb.not(
              eb.exists(
                epicRow(q, workspaceId, current.epic_id!)
                  .select('epics.id')
                  .where('epics.completed_at', 'is not', null),
              ),
            ),
          ),
        )
        .$if(parentId !== null, (qb) =>
          qb.where((eb) =>
            eb.exists(
              epicRow(q, workspaceId, parentId!)
                .select('epics.id')
                .$if(parentChanged, (sb) => sb.where('epics.completed_at', 'is', null)),
            ),
          ),
        )
        // 直前の行が、今も読んだ値の位置にある
        .$if(after !== null, (qb) =>
          qb.where((eb) =>
            eb.exists(
              siblingStories(q, workspaceId, parentId, storyId)
                .select('stories.id')
                .where('stories.id', '=', after!.id)
                .where('stories.position', '=', after!.position),
            ),
          ),
        ),
    ),
    ...plan.renumber.map((row) =>
      db.statement((q) =>
        q
          .updateTable('stories')
          .set({ position: row.to, updated_at: updatedAt })
          .where('id', '=', row.id)
          .where('workspace_id', '=', workspaceId)
          .where('epic_id', parentId === null ? 'is' : '=', parentId)
          .where('position', '=', row.from)
          .where('deleted_at', 'is', null)
          .where((eb) => eb.exists(moved(q))),
      ),
    ),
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
                    eb.val('story').as('entity_type'),
                    eb.val(storyId).as('entity_id'),
                    eb.val('update').as('action'),
                    eb
                      .val(
                        JSON.stringify({
                          epic: [
                            current.epic_id === null ? null : { id: current.epic_id, title: current.epic_title },
                            parent,
                          ],
                          ...(clearedCategory === null ? {} : { category: [clearedCategory, null] }),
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
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 読んでから書くまでに、閉じたか、ストーリーか親か直前の行が消えたか、親が完了したか、
    // 別の要求が先に親を移したか直前の行を動かした
    await throwIfClosed(db, workspaceId);
    const latest = await movingStory(db, workspaceId, storyId);
    if (latest === undefined) throw new ApiError(404, 'not_found');
    // 読んでから書くまでに、今の親がクリアした
    if (latest.epic_id !== null && latest.epic_id !== parentId && latest.epic_completed_at !== null) {
      throw moveConflict('parent_completed');
    }
    if (parentId !== null) await readMoveEpic(db, workspaceId, parentId, parentChanged);
    if (afterId != null) await planStoryMove(db, workspaceId, parentId, storyId, afterId);
    throw moveConflict('changed');
  }
  return { story_id: storyId, epic_id: parentId };
});

// ストーリーの完了と取り消しを 409 の conflict で断る。理由は details.reason に載せる
function completionConflict(reason: StoryCompletionConflictReason): ApiError {
  return new ApiError(409, 'conflict', { reason });
}

// 配下の、削除していない未完了のバックログのタスク。1件でもあれば完了にできない
function openTasksUnder(from: Pick<QueryCreator<Tables>, 'selectFrom'>, workspaceId: string, storyId: string) {
  return from
    .selectFrom('tasks')
    .select('tasks.id')
    .where('tasks.story_id', '=', storyId)
    .where('tasks.workspace_id', '=', workspaceId)
    .where('tasks.tray', '=', 'backlog')
    .where('tasks.deleted_at', 'is', null)
    .where('tasks.completed_at', 'is', null);
}

// 完了にする前の状態。ストーリーの完了した日時、配下の未完了のタスクの件数
async function readCompletion(db: OrganizationDb, workspaceId: string, storyId: string) {
  const [storyResult, openResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('stories')
        // 親のエピック。削除したエピックは親として数えない
        .leftJoin('epics', (join) =>
          join
            .onRef('epics.id', '=', 'stories.epic_id')
            .onRef('epics.workspace_id', '=', 'stories.workspace_id')
            .on('epics.deleted_at', 'is', null),
        )
        .select(['stories.id', 'stories.completed_at', 'epics.completed_at as epic_completed_at'])
        .where('stories.id', '=', storyId)
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null),
    ),
    db.statement((q) =>
      openTasksUnder(q, workspaceId, storyId)
        .clearSelect()
        .select((eb) => eb.fn.countAll<number>().as('count')),
    ),
  ] as const);
  const story = storyResult.rows[0];
  if (story === undefined) return undefined;
  return {
    completedAt: story.completed_at,
    parentFinished: story.epic_completed_at !== null,
    openCount: Number(openResult.rows[0]?.count ?? 0),
  };
}

// 完了の記録の列。INSERT ... SELECT の選ぶ列の並びと合わせる
const storyCompletionColumns = [
  'id',
  'workspace_id',
  'story_id',
  'completed_at',
  'completed_by',
  'points',
  'assignee_user_id',
  'sprint_id',
  'category_id',
  'billing_month',
  'created_at',
  'updated_at',
] as const;

// ストーリーの完了の記録（#1933）。直前の stories の UPDATE が通ったときだけ、完了した時点のポイント、区分（親のエピック、ストーリーの順）、
// 計上月（引き継いだ区分が月ごとに計上するときだけ）を写す。スプリントは、入っているスプリントが進行中のときだけ入れる
// （始まる前に終えた仕事でベロシティを膨らませない。タスクの完了と同じ）。ストーリーは担当を持たないので、担当は空
function storyCompletionStatement(
  db: OrganizationDb,
  context: {
    completionId: string;
    workspaceId: string;
    storyId: string;
    userId: string;
    completedAt: string;
    billingMonth: string;
  },
) {
  const { completionId, workspaceId, storyId, userId, completedAt, billingMonth } = context;
  return db.statement((q) =>
    q
      .insertInto('completions')
      .columns(storyCompletionColumns)
      .expression(
        q
          .selectFrom('stories')
          .leftJoin('epics', (join) =>
            join.onRef('epics.id', '=', 'stories.epic_id').onRef('epics.workspace_id', '=', 'stories.workspace_id'),
          )
          // 段ごとに、同じワークスペースの区分だけを結ぶ（タスクの完了と同じ）
          .leftJoin('categories as ec', (join) =>
            join.onRef('ec.id', '=', 'epics.category_id').onRef('ec.workspace_id', '=', 'stories.workspace_id'),
          )
          .leftJoin('categories as sc', (join) =>
            join.onRef('sc.id', '=', 'stories.category_id').onRef('sc.workspace_id', '=', 'stories.workspace_id'),
          )
          .leftJoin('sprints as active_sprint', (join) =>
            join
              .onRef('active_sprint.id', '=', 'stories.sprint_id')
              .onRef('active_sprint.workspace_id', '=', 'stories.workspace_id')
              .on('active_sprint.status', '=', 'active')
              .on('active_sprint.deleted_at', 'is', null),
          )
          .select((eb) => [
            eb.val(completionId).as('id'),
            'stories.workspace_id as workspace_id',
            'stories.id as story_id',
            'stories.completed_at as completed_at',
            'stories.completed_by as completed_by',
            'stories.points as points',
            eb.val(null).as('assignee_user_id'),
            'active_sprint.id as sprint_id',
            eb.fn.coalesce('ec.id', 'sc.id').as('category_id'),
            eb
              .case()
              .when(
                eb
                  .case()
                  .when('ec.id', 'is not', null)
                  .then(eb.ref('ec.is_billed_monthly'))
                  .else(eb.ref('sc.is_billed_monthly'))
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
          ])
          .where(previousStatementChanged)
          .where('stories.id', '=', storyId)
          .where('stories.workspace_id', '=', workspaceId)
          .where('stories.completed_at', '=', completedAt)
          .where('stories.completed_by', '=', userId),
      ),
  );
}

// 完了の文は、配下に未完了のタスクが無いことと、親のエピックが完了していないことを条件にする。
// 通らなかったら読み直し、断る理由を返す
export const storyCompleteOperation = implement(storyComplete, async ({ db, actor, workspace, input }) => {
  const userId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const storyId = input.story_id;

  // 履歴に残す自分の名前と、計上月を決めるタイムゾーン
  const [userResult, workspaceResult] = await db.batch([
    db.statement((q) =>
      q.selectFrom('users').select('name').where('id', '=', userId).where('organization_id', '=', organizationId),
    ),
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select('timezone')
        .where('id', '=', workspaceId)
        .where('organization_id', '=', organizationId),
    ),
  ] as const);
  const user = userResult.rows[0];
  const timezone = workspaceResult.rows[0]?.timezone;
  if (user === undefined || timezone === undefined) throw new ApiError(404, 'not_found');

  for (let attempt = 0; attempt < MAX_UPDATE_ATTEMPTS; attempt++) {
    const state = await readCompletion(db, workspaceId, storyId);
    if (state === undefined) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(404, 'not_found');
    }
    if (state.completedAt !== null) {
      await throwIfClosed(db, workspaceId);
      throw completionConflict('completed');
    }
    // 完了したエピックの下で完了にすると、取り消せなくなる（parent_completed）ので断る
    if (state.parentFinished) {
      await throwIfClosed(db, workspaceId);
      throw completionConflict('parent_completed');
    }
    if (state.openCount > 0) {
      await throwIfClosed(db, workspaceId);
      throw completionConflict('open_tasks');
    }

    const at = now();
    const completedAt = at.toISOString();
    const logId = uuidv7(at);
    const completionId = uuidv7(at);
    const results = await db.batch([
      db.statement((q) =>
        q
          .updateTable('stories')
          .set({ completed_at: completedAt, completed_by: userId, updated_at: completedAt })
          .where('id', '=', storyId)
          .where('workspace_id', '=', workspaceId)
          .where('deleted_at', 'is', null)
          .where('completed_at', 'is', null)
          .where((eb) =>
            eb.and([
              eb.exists(openWorkspace(q, organizationId, workspaceId)),
              eb.not(eb.exists(openTasksUnder(q, workspaceId, storyId))),
              // 今の親のエピック（削除したものを除く）が、完了していない。読んでから書くまでに親が移っても、今の親で見る
              eb.not(
                eb.exists(
                  eb
                    .selectFrom('epics')
                    .select('epics.id')
                    .whereRef('epics.id', '=', 'stories.epic_id')
                    .where('epics.workspace_id', '=', workspaceId)
                    .where('epics.deleted_at', 'is', null)
                    .where('epics.completed_at', 'is not', null),
                ),
              ),
            ]),
          ),
      ),
      // 完了の記録（#1933）。直前の UPDATE が行を変えたときだけ
      storyCompletionStatement(db, {
        completionId,
        workspaceId,
        storyId,
        userId,
        completedAt,
        billingMonth: monthIn(timezone, at),
      }),
      // 自分の完了の記録が入ったときだけ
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
                eb.val('story').as('entity_type'),
                eb.val(storyId).as('entity_id'),
                eb.val('complete').as('action'),
                eb
                  .val(
                    JSON.stringify({
                      completed_at: [null, completedAt],
                      completed_by: [null, { id: userId, name: user.name }],
                    }),
                  )
                  .as('changes_json'),
                eb.val(completedAt).as('created_at'),
              ])
              .where((eb) =>
                eb.exists(
                  eb
                    .selectFrom('completions')
                    .select('completions.id')
                    .where('completions.id', '=', completionId)
                    .where('completions.workspace_id', '=', workspaceId),
                ),
              ),
          ),
      ),
    ]);

    if ((results[0]?.changes ?? 0) > 0) return { story_id: storyId, completed_at: completedAt };
    // 閉じていれば 409 の workspace_closed。そうでなければ読み直して、消えた、完了した、親のエピックが完了した、未完了のタスクが増えたかを見る
    await throwIfClosed(db, workspaceId);
  }
  throw completionConflict('changed');
});

// 取り消す前の状態。完了した日時と完了にした人（履歴に残す名前）、親のエピックの完了
function readReopening(db: OrganizationDb, workspaceId: string, storyId: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('stories')
        // 親のエピック。削除したエピックは親として数えない（エピックの削除（epic-delete）は配下のストーリーを親なしにするか一緒に
        // 削除するので、削除したエピックの下に削除していないストーリーは残らない。それより前に入った行が残っていても、取り消せる）
        .leftJoin('epics', (join) =>
          join
            .onRef('epics.id', '=', 'stories.epic_id')
            .onRef('epics.workspace_id', '=', 'stories.workspace_id')
            .on('epics.deleted_at', 'is', null),
        )
        .leftJoin('users', (join) =>
          join.onRef('users.id', '=', 'stories.completed_by').on('users.organization_id', '=', db.organizationId),
        )
        // 入っているスプリント。終了したか削除したスプリントの中で完了したストーリーは取り消さない（#1933）
        .leftJoin('sprints', (join) =>
          join.onRef('sprints.id', '=', 'stories.sprint_id').onRef('sprints.workspace_id', '=', 'stories.workspace_id'),
        )
        .select([
          'stories.id',
          'stories.epic_id',
          'stories.sprint_id',
          'stories.completed_at',
          'stories.completed_by',
          'users.name as completed_by_name',
          'epics.completed_at as epic_completed_at',
          'sprints.status as sprint_status',
          'sprints.deleted_at as sprint_deleted_at',
        ])
        .where('stories.id', '=', storyId)
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null),
    ),
  );
}

// 読んだ状態から、取り消せない理由を投げる。取り消せるなら何もしない
function throwIfNotReopenable(
  story: Awaited<ReturnType<typeof readReopening>>,
): asserts story is NonNullable<typeof story> {
  if (story === undefined) throw new ApiError(404, 'not_found');
  if (story.completed_at === null) throw completionConflict('not_completed');
  if (story.epic_id !== null && story.epic_completed_at !== null) {
    throw completionConflict('parent_completed');
  }
  // 終了したスプリントの中身（ベロシティと完了の記録）は、終了の後から動かさない（タスクの task-reopen と同じ。#1933）
  if (story.sprint_id !== null && (story.sprint_status === 'closed' || story.sprint_deleted_at !== null)) {
    throw completionConflict('sprint_closed');
  }
}

export const storyReopenOperation = implement(storyReopen, async ({ db, actor, workspace, input }) => {
  const userId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const storyId = input.story_id;

  const story = await readReopening(db, workspaceId, storyId);
  throwIfNotReopenable(story);
  const completedAt = story.completed_at!;
  const epicId = story.epic_id;

  const at = now();
  const reopenedAt = at.toISOString();
  const logId = uuidv7(at);
  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('stories')
        .set({ completed_at: null, completed_by: null, updated_at: reopenedAt })
        .where('id', '=', storyId)
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .where('completed_at', '=', completedAt)
        .where('epic_id', epicId === null ? 'is' : '=', epicId)
        .where('sprint_id', story.sprint_id === null ? 'is' : '=', story.sprint_id)
        .where((eb) => eb.exists(openWorkspace(q, organizationId, workspaceId)))
        // 入っているスプリントが、終了していない（読んでから書くまでに終了したら、読み直して sprint_closed）
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('sprints as closed_sprint')
                .select('closed_sprint.id')
                .whereRef('closed_sprint.id', '=', 'stories.sprint_id')
                .where('closed_sprint.workspace_id', '=', workspaceId)
                .where((inner) =>
                  inner.or([
                    inner('closed_sprint.status', '=', 'closed'),
                    inner('closed_sprint.deleted_at', 'is not', null),
                  ]),
                ),
            ),
          ),
        )
        // 親のエピック（削除したものを除く）が、完了していない。読むときと同じく、削除したエピックは親として数えない
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('epics')
                .select('epics.id')
                .whereRef('epics.id', '=', 'stories.epic_id')
                .where('epics.workspace_id', '=', workspaceId)
                .where('epics.deleted_at', 'is', null)
                .where('epics.completed_at', 'is not', null),
            ),
          ),
        ),
    ),
    // 直前の UPDATE が行を変えたときだけ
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
              eb.val('story').as('entity_type'),
              eb.val(storyId).as('entity_id'),
              eb.val('reopen').as('action'),
              eb
                .val(
                  JSON.stringify({
                    completed_at: [completedAt, null],
                    completed_by: [
                      story.completed_by === null
                        ? null
                        : { id: story.completed_by, name: story.completed_by_name ?? '' },
                      null,
                    ],
                  }),
                )
                .as('changes_json'),
              eb.val(reopenedAt).as('created_at'),
            ])
            .where(previousStatementChanged),
        ),
    ),
    // 完了の記録を消す（#1933）。自分の取り消しが通ったとき（完了が空で、更新した日時が自分の時刻）だけ
    db.statement((q) =>
      q
        .deleteFrom('completions')
        .where('completions.workspace_id', '=', workspaceId)
        .where('completions.story_id', '=', storyId)
        .where('completions.completed_at', '=', completedAt)
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('stories')
              .select('stories.id')
              .where('stories.id', '=', storyId)
              .where('stories.workspace_id', '=', workspaceId)
              .where('stories.completed_at', 'is', null)
              .where('stories.updated_at', '=', reopenedAt),
          ),
        ),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 読んでから書くまでに、閉じたか、消えたか、別の要求が先に取り消したか、親のエピックが完了したか、
    // 取り消してからもう一度完了にされた（完了した日時が変わった）
    await throwIfClosed(db, workspaceId);
    const latest = await readReopening(db, workspaceId, storyId);
    throwIfNotReopenable(latest);
    throw completionConflict('changed');
  }
  return { story_id: storyId };
});
