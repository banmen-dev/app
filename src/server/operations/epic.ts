import { now } from '../../shared/clock.ts';
import { epicCreate, epicGet, epicMove, epicUpdate, type EpicDetail } from '../../shared/operations/epic/index.ts';
import { type OrganizationDb, type OrganizationTables, type QueryCreator } from '../db/index.ts';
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
import { categoryRow, readCategoryRef, refOf } from './definition-refs.ts';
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
import { epicDeletion } from './tree-delete.ts';
import { actorUserIdOf, changeLogColumns, openWorkspace, throwIfClosed } from './write-guards.ts';

// エピックのダイアログの欄。作るときの履歴に使う
const EDITABLE_FIELDS = ['title', 'body_md', 'due_on', 'start_on', 'link_url'] as const;

// 同時の更新に負けたときにやり直す回数の上限。超えたら 409 の conflict（story-update と同じ）
const MAX_UPDATE_ATTEMPTS = 3;

type EpicRow = EpicDetail & {
  issue_number: number | null;
  issue_prefix: string | null;
  category_name: string | null;
  category_deleted_at: string | null;
  created_by: string;
  completed_at: string | null;
};

// 削除していないエピックの、ダイアログが出す欄と、区分の名前（履歴に残す）。ワークスペースで必ず絞る
async function readEpic(db: OrganizationDb, workspaceId: string, epicId: string): Promise<EpicRow | undefined> {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('epics')
        .innerJoin('workspaces', (join) =>
          join
            .onRef('workspaces.id', '=', 'epics.workspace_id')
            .on('workspaces.organization_id', '=', db.organizationId),
        )
        .leftJoin('categories', (join) =>
          join
            .onRef('categories.id', '=', 'epics.category_id')
            .onRef('categories.workspace_id', '=', 'epics.workspace_id'),
        )
        .select([
          'epics.id',
          'epics.title',
          'epics.issue_number',
          'workspaces.issue_prefix',
          'epics.body_md',
          'epics.due_on',
          'epics.start_on',
          'epics.link_url',
          'epics.category_id',
          'epics.created_by',
          'epics.completed_at',
          'categories.name as category_name',
          'categories.deleted_at as category_deleted_at',
        ])
        .where('epics.id', '=', epicId)
        .where('epics.workspace_id', '=', workspaceId)
        .where('epics.deleted_at', 'is', null),
    ),
  );
}

function detailOf(row: EpicRow): EpicDetail {
  return {
    id: row.id,
    title: row.title,
    issue_key: issueKeyOf(row.issue_prefix, row.issue_number),
    body_md: row.body_md,
    due_on: row.due_on,
    start_on: row.start_on,
    link_url: row.link_url,
    category_id: row.category_id,
  };
}

// 削除のボタンと確認のために、呼んだ人が削除できるか（作った人かリーダー。管理者を含む）、まとめて削除できるかと、配下の件数も返す
export const epicGetOperation = implement(epicGet, async ({ db, actor, workspace, input }) => {
  const epic = await readEpic(db, workspace.workspaceId, input.epic_id);
  if (epic === undefined) throw await notFoundOf(db, workspace.workspaceId, 'epic', input.epic_id);
  // 区分の名前。削除した区分と、引けない区分は、epic-detail と同じく無いものとする
  const category =
    epic.category_id === null || epic.category_name === null || epic.category_deleted_at !== null
      ? null
      : { id: epic.category_id, name: epic.category_name };
  return {
    epic: detailOf(epic),
    completed_at: epic.completed_at,
    category,
    ...(await epicDeletion(db, actor, workspace, epic)),
  };
});

export const epicCreateOperation = implement(epicCreate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;

  // 開始日は期日以前（違えば 400 の invalid_input。閉じたワークスペースは 409 が先）
  await assertStartNotAfterDueOpen(db, workspaceId, input.start_on, input.due_on);

  // 区分は、同じワークスペースの削除していない区分だけ。読んで名前を履歴に残し、書く文にも同じ条件を入れる
  const category = input.category_id === null ? null : await readCategoryRef(db, workspaceId, input.category_id);

  const afterId = input.after_epic_id;
  if (afterId != null) await throwIfClosed(db, workspaceId);
  const at = now();
  const createdAt = at.toISOString();
  const epicId = uuidv7(at);
  const { plan, after } = await planEpicMove(db, workspaceId, epicId, afterId);

  const created: Record<string, [null, unknown]> = { title: [null, input.title] };
  for (const field of EDITABLE_FIELDS) {
    if (field !== 'title' && input[field] !== null) created[field] = [null, input[field]];
  }
  if (category !== null) created.category = [null, category];

  const createdRow = (from: Pick<QueryCreator<OrganizationTables>, 'selectFrom'>) =>
    from
      .selectFrom('epics')
      .select('epics.id')
      .where('epics.id', '=', epicId)
      .where('epics.workspace_id', '=', workspaceId);

  const [inserted, , keyResult] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('epics')
        .columns([
          'id',
          'workspace_id',
          'title',
          'body_md',
          'due_on',
          'start_on',
          'link_url',
          'category_id',
          'requester_user_id',
          'created_by',
          'position',
          'created_at',
          'updated_at',
        ])
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(epicId).as('id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(input.title).as('title'),
              eb.val(input.body_md).as('body_md'),
              eb.val(input.due_on).as('due_on'),
              eb.val(input.start_on).as('start_on'),
              eb.val(input.link_url).as('link_url'),
              eb.val(category?.id ?? null).as('category_id'),
              // 依頼主は作った人。変える操作は #65 で足す
              eb.val(actorUserId).as('requester_user_id'),
              eb.val(actorUserId).as('created_by'),
              eb.val(plan.position).as('position'),
              eb.val(createdAt).as('created_at'),
              eb.val(createdAt).as('updated_at'),
            ])
            .where((eb) => eb.exists(openWorkspace(eb, organizationId, workspaceId)))
            .$if(category !== null, (qb) =>
              qb.where((eb) => eb.exists(categoryRow(eb, workspaceId, category!.id).select('categories.id'))),
            )
            .$if(after !== null, (qb) => {
              const { lastPosition, expected } = createPositionWindow(after!, plan);
              const current = siblingEpics(q, workspaceId, epicId)
                .where('epics.position', '>=', after!.position)
                .where('epics.position', '<=', lastPosition)
                .where((eb) => eb.or([eb('epics.position', '>', after!.position), eb('epics.id', '>=', after!.id)]))
                .select((eb) =>
                  eb.fn
                    .agg<string>('json_group_array', [eb.fn('json_array', ['epics.position', 'epics.id'])])
                    .orderBy('epics.position')
                    .orderBy('epics.id')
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
              eb.val('epic').as('entity_type'),
              eb.val(epicId).as('entity_id'),
              eb.val('create').as('action'),
              eb.val(JSON.stringify(created)).as('changes_json'),
              eb.val(createdAt).as('created_at'),
            ])
            .where((eb) => eb.exists(createdRow(q))),
        ),
    ),
    issueKeyStatement(db, workspaceId, 'epics', epicId),
    ...plan.renumber.map((row) =>
      db.statement((q) =>
        q
          .updateTable('epics')
          .set({ position: row.to, updated_at: createdAt })
          .where('id', '=', row.id)
          .where('workspace_id', '=', workspaceId)
          .where('position', '=', row.from)
          .where('deleted_at', 'is', null)
          .where((eb) => eb.exists(createdRow(q))),
      ),
    ),
  ]);

  if (inserted.changes === 0) {
    await throwIfClosed(db, workspaceId);
    if (category !== null) await readCategoryRef(db, workspaceId, category.id);
    if (after !== null) {
      const latest = await db.first(
        db.statement((q) => siblingEpics(q, workspaceId, epicId).select('epics.id').where('epics.id', '=', after.id)),
      );
      if (latest !== undefined) throw moveConflict('changed');
    }
    throw new ApiError(404, 'not_found');
  }
  const key = keyResult.rows[0];
  return {
    epic: {
      id: epicId,
      title: input.title,
      issue_key: issueKeyOf(key?.issue_prefix ?? null, key?.issue_number ?? null),
      body_md: input.body_md,
      due_on: input.due_on,
      start_on: input.start_on,
      link_url: input.link_url,
      category_id: category?.id ?? null,
    },
  };
});

// 書く欄。タイトルは空にできないので、欄ごとに型を分ける
type UpdatedFields = {
  title?: string;
  body_md?: string | null;
  due_on?: string | null;
  start_on?: string | null;
  link_url?: string | null;
  category_id?: string | null;
};

// 読んだ値と、送られた値の差。送られた欄のうち、読んだ値と違うものだけを書く。区分の履歴は {id, name} で残す
// （next は送られた区分の名前。区分を外すときと送られないときは null）
function diffOf(current: EpicRow, input: UpdatedFields, nextCategory: { id: string; name: string } | null) {
  const values: UpdatedFields = {};
  const changes: Record<string, [unknown, unknown]> = {};
  if (input.title !== undefined && input.title !== current.title) {
    values.title = input.title;
    changes.title = [current.title, input.title];
  }
  for (const field of ['body_md', 'due_on', 'start_on', 'link_url'] as const) {
    const next = input[field];
    if (next === undefined || next === current[field]) continue;
    values[field] = next;
    changes[field] = [current[field], next];
  }
  if (input.category_id !== undefined && input.category_id !== current.category_id) {
    values.category_id = input.category_id;
    changes.category = [refOf(current.category_id, current.category_name), nextCategory];
  }
  return { values, changes, isEmpty: Object.keys(changes).length === 0 };
}

// 照合とまとめの欄。expected の照合と履歴のまとめは change-log-merge.ts が受け持つ（story-update、task-update と共通）
const MERGE_FIELDS = {
  title: trimmed,
  body_md: longText,
  due_on: asIs,
  start_on: asIs,
  link_url: linkUrl,
} satisfies MergeFields<(typeof EDITABLE_FIELDS)[number]>;

// 書き方は story-update と同じ（src/server/operations/story.ts）。読んだ値からの差を、読んだ値のままなら、という条件つきで書き、
// 通らなかったら読み直して差を作り直す。履歴だけは、直前の UPDATE に結ぶ（previousStatementChanged）
export const epicUpdateOperation = implement(epicUpdate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const epicId = input.epic_id;
  const entity = { entityType: 'epic', workspaceId, entityId: epicId } as const;

  for (let attempt = 0; attempt < MAX_UPDATE_ATTEMPTS; attempt++) {
    const current = await readEpic(db, workspaceId, epicId);
    if (current === undefined) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(404, 'not_found');
    }
    const dateConflict = openDatesConflict(current, input.expected);
    if (dateConflict !== null) {
      await throwIfClosed(db, workspaceId);
      throw dateConflict;
    }
    // 振る区分は、同じワークスペースの削除していない区分だけ（無ければ 404）。書く文にも同じ条件を入れる
    const nextCategory =
      input.category_id == null || input.category_id === current.category_id
        ? null
        : await readCategoryRef(db, workspaceId, input.category_id);
    const { values, changes, isEmpty } = diffOf(current, input, nextCategory);
    if (isEmpty) {
      // 書くものが無くても、閉じたワークスペースは断る
      await throwIfClosed(db, workspaceId);
      return { epic: detailOf(current) };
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
          .updateTable('epics')
          .set({ ...values, updated_at: updatedAt })
          .where((eb) =>
            eb.and([
              eb('id', '=', epicId),
              eb('workspace_id', '=', workspaceId),
              eb('deleted_at', 'is', null),
              eb.exists(openWorkspace(q, organizationId, workspaceId)),
              ...(input.expected?.completed_at === null ? [eb('completed_at', 'is', null)] : []),
              // まとめる行が、読んだときのまま、かつ、まだこのエピックの最新の履歴の行（変わっていたら何も書かず、読み直してやり直す）
              ...mergeTargetConditions(eb, organizationId, entity, mergeTarget),
              // 書く欄が、読んだときの値のまま
              ...(values.title === undefined ? [] : [eb('title', 'is', current.title)]),
              ...(values.body_md === undefined ? [] : [eb('body_md', 'is', current.body_md)]),
              // 開始日と期日は、どちらかを書くなら両方が読んだときの値のまま（開始日が期日以前であることを、書く文の条件にも入れる）
              ...(!expectedDates && values.due_on === undefined && values.start_on === undefined
                ? []
                : [eb('due_on', 'is', current.due_on), eb('start_on', 'is', current.start_on)]),
              ...(values.link_url === undefined ? [] : [eb('link_url', 'is', current.link_url)]),
              ...(values.category_id === undefined ? [] : [eb('category_id', 'is', current.category_id)]),
              ...(nextCategory === null
                ? []
                : [eb.exists(categoryRow(q, workspaceId, nextCategory.id).select('categories.id'))]),
            ]),
          ),
      ),
      // 直前の UPDATE が行を変えたときだけ履歴を書く（docs/data-model.md の「直前の文に結ぶ」）。まとめる行があれば、行を足さずに書き換える
      changeLogStatement(db, entity, { actorUserId, at, changes, mergeTarget }),
    ]);

    if ((results[0]?.changes ?? 0) > 0) {
      const updated = await readEpic(db, workspaceId, epicId);
      if (updated === undefined) throw new ApiError(404, 'not_found');
      return { epic: detailOf(updated) };
    }
    // 閉じていれば 409 の workspace_closed。無ければ 404。区分が削除されていれば、次の周の読み取りが 404 にする。
    // どれでもなければ、別の要求が先に同じ欄を変えたので、読み直してやり直す
    await throwIfClosed(db, workspaceId);
    if ((await readEpic(db, workspaceId, epicId)) === undefined) throw new ApiError(404, 'not_found');
  }
  throw new ApiError(409, 'conflict');
});

type From = Pick<QueryCreator<OrganizationTables>, 'selectFrom'>;

// 並べる範囲（ワークスペースの削除していないエピック。完了したエピックも含む）から、移すエピックを除いたもの
function siblingEpics(from: From, workspaceId: string, epicId: string) {
  return from
    .selectFrom('epics')
    .where('epics.workspace_id', '=', workspaceId)
    .where('epics.deleted_at', 'is', null)
    .where('epics.id', '!=', epicId);
}

// 移すエピック。削除していないもの（完了を含む）
function movingEpic(db: OrganizationDb, workspaceId: string, epicId: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('epics')
        .select('epics.id')
        .where('epics.id', '=', epicId)
        .where('epics.workspace_id', '=', workspaceId)
        .where('epics.deleted_at', 'is', null),
    ),
  );
}

// 移すエピックの新しい位置と、読んだ直前の行を決める。考え方はストーリーの移動（story.ts の planStoryMove）と同じ
async function planEpicMove(
  db: OrganizationDb,
  workspaceId: string,
  epicId: string,
  afterId: string | null | undefined,
): Promise<{ plan: MovePlan; after: Positioned | null }> {
  const columns = ['epics.id', 'epics.position'] as const;
  if (afterId === undefined) {
    const last = await db.first(
      db.statement((q) =>
        siblingEpics(q, workspaceId, epicId)
          .select(columns)
          .orderBy('epics.position', 'desc')
          .orderBy('epics.id', 'desc')
          .limit(1),
      ),
    );
    return { plan: placeLast(last), after: null };
  }
  if (afterId === null) {
    const first = await db.first(
      db.statement((q) =>
        siblingEpics(q, workspaceId, epicId).select(columns).orderBy('epics.position').orderBy('epics.id').limit(1),
      ),
    );
    return { plan: placeFirst(first), after: null };
  }
  const after = await db.first(
    db.statement((q) => siblingEpics(q, workspaceId, epicId).select(columns).where('epics.id', '=', afterId)),
  );
  if (after === undefined) throw new ApiError(404, 'not_found');
  const [ties, next] = await db.batch([
    db.statement((q) =>
      siblingEpics(q, workspaceId, epicId)
        .select(columns)
        .where('epics.position', '=', after.position)
        .where('epics.id', '>', after.id)
        .orderBy('epics.id')
        .limit(MAX_TIES + 1),
    ),
    db.statement((q) =>
      siblingEpics(q, workspaceId, epicId)
        .select(columns)
        .where('epics.position', '>', after.position)
        .orderBy('epics.position')
        .orderBy('epics.id')
        .limit(1),
    ),
  ] as const);
  return { plan: placeAfter(after, ties.rows, next.rows[0]), after };
}

// エピックを並べ替える。書き方はストーリーの移動（story.ts の storyMoveOperation）と同じで、直前の行が読んだ値の位置にあることを
// 書く文の条件にし、通らなければ 409 の conflict（changed）にする。親が無いので履歴は残さない
export const epicMoveOperation = implement(epicMove, async ({ db, workspace, input }) => {
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const epicId = input.epic_id;
  const afterId = input.after_epic_id;
  if (afterId === epicId) throw new ApiError(400, 'invalid_input');

  if ((await movingEpic(db, workspaceId, epicId)) === undefined) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  const { plan, after } = await planEpicMove(db, workspaceId, epicId, afterId);

  const updatedAt = now().toISOString();
  // 自分の更新が通った、という条件。振り直しはこれを自分の条件に持つ
  const moved = (from: From) =>
    from
      .selectFrom('epics')
      .select('epics.id')
      .where('epics.id', '=', epicId)
      .where('epics.workspace_id', '=', workspaceId)
      .where('epics.position', '=', plan.position)
      .where('epics.updated_at', '=', updatedAt);

  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('epics')
        .set({ position: plan.position, updated_at: updatedAt })
        .where('id', '=', epicId)
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .where((eb) => eb.exists(openWorkspace(q, organizationId, workspaceId)))
        // 直前の行が、今も読んだ値の位置にある
        .$if(after !== null, (qb) =>
          qb.where((eb) =>
            eb.exists(
              siblingEpics(q, workspaceId, epicId)
                .select('epics.id')
                .where('epics.id', '=', after!.id)
                .where('epics.position', '=', after!.position),
            ),
          ),
        ),
    ),
    ...plan.renumber.map((row) =>
      db.statement((q) =>
        q
          .updateTable('epics')
          .set({ position: row.to, updated_at: updatedAt })
          .where('id', '=', row.id)
          .where('workspace_id', '=', workspaceId)
          .where('position', '=', row.from)
          .where('deleted_at', 'is', null)
          .where((eb) => eb.exists(moved(q))),
      ),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 読んでから書くまでに、閉じたか、エピックか直前の行が消えたか、別の要求が先に直前の行を動かした
    await throwIfClosed(db, workspaceId);
    if ((await movingEpic(db, workspaceId, epicId)) === undefined) throw new ApiError(404, 'not_found');
    if (afterId != null) await planEpicMove(db, workspaceId, epicId, afterId);
    throw moveConflict('changed');
  }
  return { epic_id: epicId };
});
