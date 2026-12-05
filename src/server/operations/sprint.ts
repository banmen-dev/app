import { generateNKeysBetween } from 'fractional-indexing';
import { now, todayIn } from '../../shared/clock.ts';
import {
  sprintCreate,
  sprintDelete,
  sprintList,
  sprintStart,
  sprintTaskAdd,
  sprintTaskRemove,
  sprintUpdate,
  type SprintConflictReason,
  type SprintSummary,
  type SprintStory,
  type SprintTask,
  type SprintTaskConflictReason,
} from '../../shared/operations/sprint/index.ts';
import { sprintDefaults, sprintEndOn, sprintLengthOf } from '../../shared/sprint.ts';
import {
  jsonList,
  jsonPairLookup,
  activeSprintRowFilter,
  previousStatementChanged,
  sprintLeftLogSql,
  sprintMovedLogSql,
  uuidv7Sql,
  type OrganizationDb,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import { implement } from './implement.ts';
import { actorUserIdOf, changeLogColumns, openWorkspace, throwIfClosed } from './write-guards.ts';

// 同時の更新に負けたときにやり直す回数の上限。超えたら 409 の conflict（story-update と同じ）
const MAX_UPDATE_ATTEMPTS = 3;

export type SprintRow = {
  id: string;
  name: string | null;
  goal: string | null;
  start_on: string;
  end_on: string;
  status: string;
  extended_days: number;
};

function conflict(reason: SprintConflictReason): ApiError {
  return new ApiError(409, 'conflict', { reason });
}

// 画面に返す形。一覧と変える操作は planned と active を返す
export function summaryOf(row: SprintRow): SprintSummary {
  return {
    id: row.id,
    name: row.name,
    goal: row.goal,
    start_on: row.start_on,
    end_on: row.end_on,
    length: sprintLengthOf(row.start_on, row.end_on),
    extended_days: row.extended_days,
    status: row.status === 'active' ? 'active' : 'planned',
  };
}

// 同じワークスペースの、削除していない、期間が [startOn, endOn] と重なるスプリント（終了したものも含む）。
// 変える操作では、変える行そのもの（exceptId）を外す。日付は YYYY-MM-DD なので、文字列の比較が日付の前後と一致する
function overlapping(
  from: Pick<QueryCreator<OrganizationTables>, 'selectFrom'>,
  workspaceId: string,
  startOn: string,
  endOn: string,
  exceptId: string | null,
) {
  const query = from
    .selectFrom('sprints as other')
    .select('other.id')
    .where('other.workspace_id', '=', workspaceId)
    .where('other.deleted_at', 'is', null)
    .where('other.start_on', '<=', endOn)
    .where('other.end_on', '>=', startOn);
  return exceptId === null ? query : query.where('other.id', '!=', exceptId);
}

async function overlapExists(
  db: OrganizationDb,
  workspaceId: string,
  startOn: string,
  endOn: string,
  exceptId: string | null,
): Promise<boolean> {
  const row = await db.first(db.statement((q) => overlapping(q, workspaceId, startOn, endOn, exceptId).limit(1)));
  return row !== undefined;
}

// 削除していないスプリント1件。ワークスペースで必ず絞る
async function readSprint(db: OrganizationDb, workspaceId: string, sprintId: string): Promise<SprintRow | undefined> {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select([
          'sprints.id',
          'sprints.name',
          'sprints.goal',
          'sprints.extended_days',
          'sprints.start_on',
          'sprints.end_on',
          'sprints.status',
        ])
        .where('sprints.id', '=', sprintId)
        .where('sprints.workspace_id', '=', workspaceId)
        .where('sprints.deleted_at', 'is', null),
    ),
  );
}

// 一覧、前のスプリント、ワークスペースのタイムゾーンと週の始まりを1回の batch() で読む。
// 前のスプリントは、削除していないもの（終了したものも含む）のうち最終日がいちばん後のもの
export const sprintListOperation = implement(sprintList, async ({ db, workspace }) => {
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const [workspaceResult, sprintsResult, previousResult, tasksResult, storiesResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select([
          'workspaces.timezone',
          'workspaces.week_start',
          'workspaces.sprint_name_template',
          'workspaces.sprint_number_next',
        ])
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', organizationId),
    ),
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select([
          'sprints.id',
          'sprints.name',
          'sprints.goal',
          'sprints.extended_days',
          'sprints.start_on',
          'sprints.end_on',
          'sprints.status',
        ])
        .where('sprints.workspace_id', '=', workspaceId)
        .where('sprints.deleted_at', 'is', null)
        .where('sprints.status', 'in', ['planned', 'active'])
        .orderBy('sprints.start_on')
        .orderBy('sprints.id'),
    ),
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .select(['sprints.start_on', 'sprints.end_on'])
        .where('sprints.workspace_id', '=', workspaceId)
        .where('sprints.deleted_at', 'is', null)
        .orderBy('sprints.end_on', 'desc')
        .limit(1),
    ),
    // 一覧のスプリントに入っている、削除していないタスク。スプリントから引いてタスクを結ぶ（tasks_sprint_column の索引で引く）。
    // 並びは列の順（ORDER BY is_done, position, id）、その中の column_position、id の順（同じ列の同じ位置は id の順）
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .crossJoin('tasks')
        .leftJoin('board_columns', (join) =>
          join.onRef('board_columns.id', '=', 'tasks.column_id').on('board_columns.workspace_id', '=', workspaceId),
        )
        .leftJoin('users', (join) =>
          join.onRef('users.id', '=', 'tasks.assignee_user_id').on('users.organization_id', '=', organizationId),
        )
        .leftJoin('stories as parent', (join) =>
          join.onRef('parent.id', '=', 'tasks.story_id').on('parent.workspace_id', '=', workspaceId),
        )
        .select([
          'tasks.sprint_id',
          'tasks.id',
          'tasks.title',
          'parent.id as story_ref_id',
          'parent.title as story_ref_title',
          'tasks.points',
          'tasks.assignee_user_id',
          'users.name as assignee_name',
          'tasks.completed_at',
        ])
        .whereRef('tasks.sprint_id', '=', 'sprints.id')
        .where('sprints.workspace_id', '=', workspaceId)
        .where('sprints.deleted_at', 'is', null)
        .where('sprints.status', 'in', ['planned', 'active'])
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.deleted_at', 'is', null)
        .orderBy('board_columns.is_done')
        .orderBy('board_columns.position')
        .orderBy('board_columns.id')
        .orderBy('tasks.column_position')
        .orderBy('tasks.id'),
    ),
    // 一覧のスプリントに入っている、削除していないストーリー（配下が0件のものも含む。#1933）。ポイントの持ち先で、
    // 終了のダイアログが「配下はすべて完了したのにストーリーが未完了」の件数を出すのに使う
    db.statement((q) =>
      q
        .selectFrom('sprints')
        .crossJoin('stories')
        .select(['stories.sprint_id', 'stories.id', 'stories.title', 'stories.points', 'stories.completed_at'])
        .whereRef('stories.sprint_id', '=', 'sprints.id')
        .where('sprints.workspace_id', '=', workspaceId)
        .where('sprints.deleted_at', 'is', null)
        .where('sprints.status', 'in', ['planned', 'active'])
        .where('stories.workspace_id', '=', workspaceId)
        .where('stories.deleted_at', 'is', null)
        .orderBy('stories.position')
        .orderBy('stories.id'),
    ),
  ] as const);
  const settings = workspaceResult.rows[0];
  if (settings === undefined) throw new ApiError(404, 'not_found');
  const today = todayIn(settings.timezone);
  const storiesBySprint = new Map<string, SprintStory[]>();
  for (const row of storiesResult.rows) {
    const list = storiesBySprint.get(row.sprint_id!) ?? [];
    list.push({
      id: row.id,
      title: row.title,
      points: row.points as SprintStory['points'],
      completed_at: row.completed_at,
    });
    storiesBySprint.set(row.sprint_id!, list);
  }
  const tasksBySprint = new Map<string, SprintTask[]>();
  for (const row of tasksResult.rows) {
    const list = tasksBySprint.get(row.sprint_id!) ?? [];
    list.push({
      id: row.id,
      title: row.title,
      story: row.story_ref_id === null ? null : { id: row.story_ref_id, title: row.story_ref_title ?? '' },
      points: row.points,
      assignee: row.assignee_user_id === null ? null : { id: row.assignee_user_id, name: row.assignee_name ?? '' },
      completed_at: row.completed_at,
    });
    tasksBySprint.set(row.sprint_id!, list);
  }
  return {
    sprints: sprintsResult.rows.map((row) => ({
      ...summaryOf(row),
      tasks: tasksBySprint.get(row.id) ?? [],
      stories: storiesBySprint.get(row.id) ?? [],
    })),
    defaults: {
      ...sprintDefaults(previousResult.rows[0] ?? null, today, settings.week_start),
      sprint_name_template: settings.sprint_name_template,
      sprint_number_next: settings.sprint_number_next,
    },
    today,
  };
});

// 書く文は INSERT ... SELECT ... WHERE（閉じていないワークスペース、重なるスプリントが無い）。D1 の batch() は順に流れるので、
// 2つの要求が同時に同じ期間を作っても、後の要求の文は先に入った行を見て何も入れない
export const sprintCreateOperation = implement(sprintCreate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const endOn = sprintEndOn(input.start_on, input.length);
  if (endOn === null) throw new ApiError(400, 'invalid_input');

  const at = now();
  const createdAt = at.toISOString();
  const sprintId = uuidv7(at);
  const created: Record<string, [null, string]> = {
    ...(input.name === null ? {} : { name: [null, input.name] }),
    start_on: [null, input.start_on],
    end_on: [null, endOn],
  };

  const results = await db.batch([
    db.statement((q) =>
      q
        .insertInto('sprints')
        .columns(['id', 'workspace_id', 'name', 'start_on', 'end_on', 'status', 'created_at', 'updated_at'])
        .expression(
          q
            .selectNoFrom((eb) => [
              eb.val(sprintId).as('id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(input.name).as('name'),
              eb.val(input.start_on).as('start_on'),
              eb.val(endOn).as('end_on'),
              eb.val('planned').as('status'),
              eb.val(createdAt).as('created_at'),
              eb.val(createdAt).as('updated_at'),
            ])
            .where((eb) =>
              eb.and([
                eb.exists(
                  openWorkspace(eb, organizationId, workspaceId).where(
                    'workspaces.sprint_number_next',
                    '<',
                    Number.MAX_SAFE_INTEGER,
                  ),
                ),
                eb.not(eb.exists(overlapping(eb, workspaceId, input.start_on, endOn, null))),
              ]),
            ),
        ),
    ),
    // INSERT が成功したときだけ次の番号を進める。名前に {n} を使うかどうかにはよらない。
    db.statement((q) =>
      q
        .updateTable('workspaces')
        .set((eb) => ({ sprint_number_next: eb('sprint_number_next', '+', 1), updated_at: createdAt }))
        .where('id', '=', workspaceId)
        .where('organization_id', '=', organizationId)
        .where(previousStatementChanged),
    ),
    // 直前の番号の UPDATE が行を変えたときだけ履歴を書く（docs/data-model.md の「直前の文に結ぶ」）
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
              eb.val('sprint').as('entity_type'),
              eb.val(sprintId).as('entity_id'),
              eb.val('create').as('action'),
              eb.val(JSON.stringify(created)).as('changes_json'),
              eb.val(createdAt).as('created_at'),
            ])
            .where(previousStatementChanged),
        ),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 閉じたら workspace_closed、重なれば overlap。番号の上限は conflict、ワークスペースが消えたら404。
    await throwIfClosed(db, workspaceId);
    if (await overlapExists(db, workspaceId, input.start_on, endOn, null)) throw conflict('overlap');
    // 上限で INSERT を止めた後に設定が変わっていても、存在するワークスペースなら競合。
    // 次の番号を設定で直せば再試行できる。何も入れなかった要求では番号も履歴も書かれない。
    const current = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces')
          .select('id')
          .where('id', '=', workspaceId)
          .where('organization_id', '=', organizationId),
      ),
    );
    if (current !== undefined) throw new ApiError(409, 'conflict');
    throw new ApiError(404, 'not_found');
  }
  return {
    sprint: summaryOf({
      id: sprintId,
      name: input.name,
      goal: null,
      start_on: input.start_on,
      end_on: endOn,
      status: 'planned',
      extended_days: 0,
    }),
  };
});

type UpdatedFields = { name?: string | null; goal?: string | null; start_on?: string; end_on?: string };

// 読んだ値と、送られた値から決めた次の値の差。長さだけを送ると、今の開始日から最終日を決め直す
function diffOf(
  current: SprintRow,
  input: { name?: string | null; goal?: string | null; start_on?: string; length?: number },
) {
  const startOn = input.start_on ?? current.start_on;
  const endOn = sprintEndOn(startOn, input.length ?? sprintLengthOf(current.start_on, current.end_on));
  if (endOn === null) throw new ApiError(400, 'invalid_input');
  const values: UpdatedFields = {};
  const changes: Record<string, [string | null, string | null]> = {};
  if (input.name !== undefined && input.name !== current.name) {
    values.name = input.name;
    changes.name = [current.name, input.name];
  }
  if (input.goal !== undefined && input.goal !== current.goal) {
    values.goal = input.goal;
    changes.goal = [current.goal, input.goal];
  }
  if (startOn !== current.start_on) {
    values.start_on = startOn;
    changes.start_on = [current.start_on, startOn];
  }
  if (endOn !== current.end_on) {
    values.end_on = endOn;
    changes.end_on = [current.end_on, endOn];
  }
  return {
    values,
    changes,
    startOn,
    endOn,
    rangeChanged: values.start_on !== undefined || values.end_on !== undefined,
    isEmpty: Object.keys(changes).length === 0,
  };
}

// 書き方は epic-update と同じ。読んだ値からの差を、値と状態が読んだままで、期間を変えるなら重なるスプリントが無いときだけ書き、
// 通らなかったら理由を読み直して分ける（閉じた、無い、始まった、重なる）。どれでもなければ、読み直して差を作り直す
export const sprintUpdateOperation = implement(sprintUpdate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const sprintId = input.sprint_id;

  for (let attempt = 0; attempt < MAX_UPDATE_ATTEMPTS; attempt++) {
    const current = await readSprint(db, workspaceId, sprintId);
    if (current === undefined) {
      await throwIfClosed(db, workspaceId);
      throw new ApiError(404, 'not_found');
    }
    if (
      current.status === 'closed' ||
      (current.status === 'active' && (input.start_on !== undefined || input.length !== undefined))
    ) {
      await throwIfClosed(db, workspaceId);
      throw conflict('started');
    }
    if (current.status !== 'active' && input.goal !== undefined) {
      await throwIfClosed(db, workspaceId);
      throw conflict('not_active');
    }
    const { values, changes, startOn, endOn, rangeChanged, isEmpty } = diffOf(current, input);
    if (isEmpty) {
      // 書くものが無くても、閉じたワークスペースは断る
      await throwIfClosed(db, workspaceId);
      return { sprint: summaryOf(current) };
    }

    const at = now();
    const updatedAt = at.toISOString();
    const results = await db.batch([
      db.statement((q) =>
        q
          .updateTable('sprints')
          .set({ ...values, updated_at: updatedAt })
          .where((eb) =>
            eb.and([
              eb('id', '=', sprintId),
              eb('workspace_id', '=', workspaceId),
              eb('deleted_at', 'is', null),
              eb('status', '=', current.status),
              eb.exists(openWorkspace(q, organizationId, workspaceId)),
              ...(rangeChanged ? [eb.not(eb.exists(overlapping(q, workspaceId, startOn, endOn, sprintId)))] : []),
              // 書く列が、読んだときの値のまま。期間を変えるときは、片側だけを書くときも両端を守る
              // （最終日と重なりの検査は読んだ開始日と最終日から決めたので、もう片側を別の要求が動かしていたら書かない）
              ...(values.name === undefined ? [] : [eb('name', 'is', current.name)]),
              ...(values.goal === undefined ? [] : [eb('goal', 'is', current.goal)]),
              ...(rangeChanged ? [eb('start_on', 'is', current.start_on), eb('end_on', 'is', current.end_on)] : []),
            ]),
          ),
      ),
      // 直前の UPDATE が行を変えたときだけ履歴を書く（docs/data-model.md の「直前の文に結ぶ」）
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
                eb.val('sprint').as('entity_type'),
                eb.val(sprintId).as('entity_id'),
                eb.val('update').as('action'),
                eb.val(JSON.stringify(changes)).as('changes_json'),
                eb.val(updatedAt).as('created_at'),
              ])
              .where(previousStatementChanged),
          ),
      ),
    ]);

    if ((results[0]?.changes ?? 0) > 0) {
      const updated = await readSprint(db, workspaceId, sprintId);
      if (updated === undefined) throw new ApiError(404, 'not_found');
      return { sprint: summaryOf(updated) };
    }
    await throwIfClosed(db, workspaceId);
    const reread = await readSprint(db, workspaceId, sprintId);
    if (reread === undefined) throw new ApiError(404, 'not_found');
    if (
      reread.status === 'closed' ||
      (reread.status === 'active' && (input.start_on !== undefined || input.length !== undefined))
    )
      throw conflict('started');
    if (reread.status !== 'active' && input.goal !== undefined) throw conflict('not_active');
    if (rangeChanged && (await overlapExists(db, workspaceId, startOn, endOn, sprintId))) throw conflict('overlap');
  }
  throw new ApiError(409, 'conflict');
});

// 進行中のスプリント（削除していない）。1つのワークスペースに高々1つ（一意の索引 sprints_active）。
// 始める文の条件（無いこと）と、条件で落ちた理由の判定、スプリントの画面の読み取りと列の移動の条件に使う
export function activeSprint(from: From, workspaceId: string) {
  return from
    .selectFrom('sprints as act')
    .select('act.id')
    .where('act.workspace_id', '=', workspaceId)
    .where(activeSprintRowFilter('act'));
}

// 始める。書く文は、読んだスプリントが始まっておらず（planned）、最終日がワークスペースの今日以降で、閉じていないワークスペースで、
// 進行中のスプリントが無いときだけ書く。開始日は見ない（開始日より前に始めてよい）。
// 今日はワークスペースのタイムゾーンで数え、書く文の条件には読んだ日付の値を渡す（判定と書き込みで今日がずれない）。
// D1 の batch() は順に流れるので、2つの要求が同時に始めても、後の要求の文は先に始まった行を見て何も書かない（一意の索引 sprints_active も守る）。
// 通らなかったら理由を読み直して分ける（閉じた、無い、始まった、終わっている、進行中が既にある）
export const sprintStartOperation = implement(sprintStart, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const sprintId = input.sprint_id;
  const goal = input.goal;

  const at = now();
  const settings = await db.first(
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select('workspaces.timezone')
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', organizationId),
    ),
  );
  if (settings === undefined) throw new ApiError(404, 'not_found');
  const today = todayIn(settings.timezone, at);

  const current = await readSprint(db, workspaceId, sprintId);
  if (current === undefined) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  if (current.status !== 'planned') {
    await throwIfClosed(db, workspaceId);
    throw conflict('started');
  }
  if (current.end_on < today) {
    await throwIfClosed(db, workspaceId);
    throw conflict('ended');
  }

  const startedAt = at.toISOString();
  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('sprints')
        .set({ status: 'active', goal, started_at: startedAt, started_by: actorUserId, updated_at: startedAt })
        .where((eb) =>
          eb.and([
            eb('id', '=', sprintId),
            eb('workspace_id', '=', workspaceId),
            eb('deleted_at', 'is', null),
            eb('status', '=', 'planned'),
            eb('end_on', '>=', today),
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
            eb.not(eb.exists(activeSprint(q, workspaceId))),
          ]),
        ),
    ),
    // 直前の UPDATE が行を変えたときだけ履歴を書く（docs/data-model.md の「直前の文に結ぶ」）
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
              eb.val('sprint').as('entity_type'),
              eb.val(sprintId).as('entity_id'),
              eb.val('update').as('action'),
              eb
                .val(
                  JSON.stringify({
                    status: ['planned', 'active'],
                    ...(goal === null ? {} : { goal: [null, goal] }),
                  }),
                )
                .as('changes_json'),
              eb.val(startedAt).as('created_at'),
            ])
            .where(previousStatementChanged),
        ),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    await throwIfClosed(db, workspaceId);
    const reread = await readSprint(db, workspaceId, sprintId);
    if (reread === undefined) throw new ApiError(404, 'not_found');
    if (reread.status !== 'planned') throw conflict('started');
    if (reread.end_on < today) throw conflict('ended');
    if ((await db.first(db.statement((q) => activeSprint(q, workspaceId).limit(1)))) !== undefined) {
      throw conflict('active_exists');
    }
    throw new ApiError(409, 'conflict');
  }
  return { sprint: summaryOf({ ...current, goal, status: 'active' }) };
});

// 論理削除。書く文は、削除していない、始まっていない、閉じていないワークスペースのスプリントだけを書く
export const sprintDeleteOperation = implement(sprintDelete, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const sprintId = input.sprint_id;

  const current = await readSprint(db, workspaceId, sprintId);
  if (current === undefined) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  if (current.status !== 'planned') {
    await throwIfClosed(db, workspaceId);
    throw conflict('started');
  }

  const at = now();
  const deletedAt = at.toISOString();
  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('sprints')
        .set({ deleted_at: deletedAt, updated_at: deletedAt })
        .where((eb) =>
          eb.and([
            eb('id', '=', sprintId),
            eb('workspace_id', '=', workspaceId),
            eb('deleted_at', 'is', null),
            eb('status', '=', 'planned'),
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
          ]),
        ),
    ),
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
              eb.val('sprint').as('entity_type'),
              eb.val(sprintId).as('entity_id'),
              eb.val('delete').as('action'),
              eb.val(JSON.stringify({ deleted_at: [null, deletedAt] })).as('changes_json'),
              eb.val(deletedAt).as('created_at'),
            ])
            .where(previousStatementChanged),
        ),
    ),
    // 入っていたタスクをバックログへ戻す3文。どれも、このスプリントをこの要求が削除した（deleted_at が自分の時刻）ことを条件にし、
    // 子の数によらない決まった数の文で書く。履歴を先に置く（戻した後は、入っていた条件に当たらなくなるため）
    // 1. タスクごとの変更の履歴（{"sprint": [前, null]}）
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('tasks as t')
            // スプリントの名前は、書くときの今の名前を引く（読んでから書くまでに名前が変わっても、履歴は書いた時点の名前）
            .innerJoin('sprints as cur', (join) =>
              join.onRef('cur.id', '=', 't.sprint_id').on('cur.workspace_id', '=', workspaceId),
            )
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.ref('t.id').as('entity_id'),
              eb.val('update').as('action'),
              sprintLeftLogSql('cur').as('changes_json'),
              eb.val(deletedAt).as('created_at'),
            ])
            .where('t.sprint_id', '=', sprintId)
            .where('t.workspace_id', '=', workspaceId)
            .where('t.deleted_at', 'is', null)
            .where((eb) => eb.exists(deletedNow(q, workspaceId, sprintId, deletedAt))),
        ),
    ),
    // 1b. 入っていたストーリーごとの変更の履歴（{"sprint": [前, null]}）
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('stories as s')
            .innerJoin('sprints as cur', (join) =>
              join.onRef('cur.id', '=', 's.sprint_id').on('cur.workspace_id', '=', workspaceId),
            )
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('story').as('entity_type'),
              eb.ref('s.id').as('entity_id'),
              eb.val('update').as('action'),
              sprintLeftLogSql('cur').as('changes_json'),
              eb.val(deletedAt).as('created_at'),
            ])
            .where('s.sprint_id', '=', sprintId)
            .where('s.workspace_id', '=', workspaceId)
            .where('s.deleted_at', 'is', null)
            .where((eb) => eb.exists(deletedNow(q, workspaceId, sprintId, deletedAt))),
        ),
    ),
    // 2. 入っていた行を removed で閉じる
    db.statement((q) =>
      q
        .updateTable('sprint_entries')
        .set({ ended_at: deletedAt, outcome: 'removed' })
        .where('workspace_id', '=', workspaceId)
        .where('sprint_id', '=', sprintId)
        .where('ended_at', 'is', null)
        .where((eb) => eb.exists(deletedNow(q, workspaceId, sprintId, deletedAt))),
    ),
    // 3. タスク（配下のサブタスクを含む）のスプリント、列、列の中の位置を空にする
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set({ sprint_id: null, column_id: null, column_position: null, updated_at: deletedAt })
        .where('sprint_id', '=', sprintId)
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .where((eb) => eb.exists(deletedNow(q, workspaceId, sprintId, deletedAt))),
    ),
    // 4. ストーリーのスプリントを空にする（削除したストーリーも。指したままにしない）
    db.statement((q) =>
      q
        .updateTable('stories')
        .set({ sprint_id: null, updated_at: deletedAt })
        .where('sprint_id', '=', sprintId)
        .where('workspace_id', '=', workspaceId)
        .where((eb) => eb.exists(deletedNow(q, workspaceId, sprintId, deletedAt))),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    await throwIfClosed(db, workspaceId);
    const reread = await readSprint(db, workspaceId, sprintId);
    if (reread === undefined) throw new ApiError(404, 'not_found');
    if (reread.status !== 'planned') throw conflict('started');
    throw new ApiError(409, 'conflict');
  }
  return { sprint_id: sprintId };
});

// このスプリントを、この要求が削除した（deleted_at が自分の時刻）。削除の後ろの文の条件
function deletedNow(from: From, workspaceId: string, sprintId: string, deletedAt: string) {
  return from
    .selectFrom('sprints as gone')
    .select('gone.id')
    .where('gone.id', '=', sprintId)
    .where('gone.workspace_id', '=', workspaceId)
    .where('gone.deleted_at', '=', deletedAt);
}

type From = Pick<QueryCreator<OrganizationTables>, 'selectFrom'>;

function taskConflict(reason: SprintTaskConflictReason): ApiError {
  return new ApiError(409, 'conflict', { reason });
}

// タスクを出し入れできるスプリント。削除していない、始まっていないか進行中のもの（終了したスプリントの中身は変えない）
export function openSprint(from: From, workspaceId: string, sprintId: string) {
  return from
    .selectFrom('sprints as target')
    .select('target.id')
    .where('target.id', '=', sprintId)
    .where('target.workspace_id', '=', workspaceId)
    .where('target.deleted_at', 'is', null)
    .where('target.status', 'in', ['planned', 'active']);
}

// 入れる先の列。削除していない列のうち、先頭（ORDER BY is_done, position）のもの
export function firstColumn(from: From, workspaceId: string) {
  return from
    .selectFrom('board_columns as first')
    .select('first.id')
    .where('first.workspace_id', '=', workspaceId)
    .where('first.deleted_at', 'is', null)
    .orderBy('first.is_done')
    .orderBy('first.position')
    .orderBy('first.id')
    .limit(1);
}

// 読み直して再試行する回数の上限（読んだ先頭の列が書く前に消えたなど）。超えたら 409 の conflict
const MAX_ADD_ATTEMPTS = 3;

type AddRow = {
  id: string;
  tray: string;
  story_id: string | null;
  completed_at: string | null;
  deleted_at: string | null;
  sprint_id: string | null;
  // 今入っているスプリントの状態と削除した日時（入っていなければ空）
  sprint_status: string | null;
  sprint_deleted_at: string | null;
};

type AddStoryRow = {
  id: string;
  completed_at: string | null;
  deleted_at: string | null;
  sprint_id: string | null;
  sprint_status: string | null;
  sprint_deleted_at: string | null;
};

// 今入っているスプリントが終了していて（削除していない）、中身を変えられない
function inClosedSprint(row: {
  sprint_id: string | null;
  sprint_status: string | null;
  sprint_deleted_at: string | null;
}) {
  return row.sprint_id !== null && row.sprint_status === 'closed' && row.sprint_deleted_at === null;
}

type AddCounts = { completed: number; unavailable: number; already: number };

// 送られたタスクを、入れられるもの（送られた順）と、飛ばす理由ごとの件数に分ける。
// 無い、削除した、別のワークスペースや別の組織、バックログにないもの、終了したスプリントに入っているもの（移さない）は、
// あるかどうかを漏らさないよう同じ unavailable に数える。配下のサブタスクは、ここへ来る前に要求ごと断る（in_story）
function classifyForAdd(taskIds: readonly string[], rows: readonly AddRow[], sprintId: string) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const addable: string[] = [];
  const skipped: AddCounts = { completed: 0, unavailable: 0, already: 0 };
  for (const id of taskIds) {
    const row = byId.get(id);
    if (row === undefined || row.deleted_at !== null || row.tray !== 'backlog' || row.story_id !== null)
      skipped.unavailable++;
    else if (row.completed_at !== null) skipped.completed++;
    else if (row.sprint_id === sprintId) skipped.already++;
    else if (inClosedSprint(row)) skipped.unavailable++;
    else addable.push(id);
  }
  return { addable, skipped };
}

// 送られたストーリーを、入れられるもの（送られた順）と、飛ばす理由ごとの件数に分ける（タスクと同じ分け方）
function classifyStoriesForAdd(storyIds: readonly string[], rows: readonly AddStoryRow[], sprintId: string) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const addable: string[] = [];
  const skipped: AddCounts = { completed: 0, unavailable: 0, already: 0 };
  for (const id of storyIds) {
    const row = byId.get(id);
    if (row === undefined || row.deleted_at !== null) skipped.unavailable++;
    else if (row.completed_at !== null) skipped.completed++;
    else if (row.sprint_id === sprintId) skipped.already++;
    else if (inClosedSprint(row)) skipped.unavailable++;
    else addable.push(id);
  }
  return { addable, skipped };
}

function sumCounts(...counts: AddCounts[]): AddCounts {
  return counts.reduce(
    (total, count) => ({
      completed: total.completed + count.completed,
      unavailable: total.unavailable + count.unavailable,
      already: total.already + count.already,
    }),
    { completed: 0, unavailable: 0, already: 0 },
  );
}

// 送られたタスクの今の状態と、今入っているスプリントの状態（ワークスペースで絞る。別のワークスペースや別の組織の ID は行が無い）
async function readAddRows(db: OrganizationDb, workspaceId: string, taskIds: readonly string[]): Promise<AddRow[]> {
  return db.rows(addRowsStatement(db, workspaceId, taskIds));
}

function addRowsStatement(db: OrganizationDb, workspaceId: string, taskIds: readonly string[]) {
  return db.statement((q) =>
    q
      .selectFrom('tasks')
      .leftJoin('sprints as cur', (join) =>
        join.onRef('cur.id', '=', 'tasks.sprint_id').on('cur.workspace_id', '=', workspaceId),
      )
      .select([
        'tasks.id',
        'tasks.tray',
        'tasks.story_id',
        'tasks.completed_at',
        'tasks.deleted_at',
        'tasks.sprint_id',
        'cur.status as sprint_status',
        'cur.deleted_at as sprint_deleted_at',
      ])
      .where('tasks.workspace_id', '=', workspaceId)
      .where('tasks.id', 'in', jsonList(taskIds)),
  );
}

async function readAddStoryRows(
  db: OrganizationDb,
  workspaceId: string,
  storyIds: readonly string[],
): Promise<AddStoryRow[]> {
  return db.rows(addStoryRowsStatement(db, workspaceId, storyIds));
}

function addStoryRowsStatement(db: OrganizationDb, workspaceId: string, storyIds: readonly string[]) {
  return db.statement((q) =>
    q
      .selectFrom('stories')
      .leftJoin('sprints as cur', (join) =>
        join.onRef('cur.id', '=', 'stories.sprint_id').on('cur.workspace_id', '=', workspaceId),
      )
      .select([
        'stories.id',
        'stories.completed_at',
        'stories.deleted_at',
        'stories.sprint_id',
        'cur.status as sprint_status',
        'cur.deleted_at as sprint_deleted_at',
      ])
      .where('stories.workspace_id', '=', workspaceId)
      .where('stories.id', 'in', jsonList(storyIds)),
  );
}

// 1件も入らなかったときのエラー。1件のときと同じ（入れられないものがあれば 404、完了したものだけなら 409 の completed）
function nothingAdded(skipped: AddCounts): ApiError {
  return skipped.unavailable > 0 ? new ApiError(404, 'not_found') : taskConflict('completed');
}

// 送られたタスクに、ストーリーの配下のサブタスク（削除していない、このワークスペースのバックログのもの）があるか
function hasChildTask(rows: readonly AddRow[]): boolean {
  return rows.some((row) => row.deleted_at === null && row.tray === 'backlog' && row.story_id !== null);
}

// スプリントにストーリーと親のないタスクを入れる。書く文は送られた数によらない決まった数で、1回の batch() で送る。
// どの文も同じ前提（閉じていないワークスペース、入れる先が削除していない planned か active、置く列が今もある）を持つ。
// 親のないタスク: 1. 変更の履歴（{"sprint": [前, 後]}）、2. 別のスプリントに入っている行を removed で閉じる、3. 入った行を足す、
// 4. タスクのスプリント、列、列の中の位置を書く。
// ストーリー: 5. ストーリーの変更の履歴、6. 配下のサブタスクの変更の履歴、7. 別のスプリントに入っている行を removed で閉じる、
// 8. 入った行を足す、9. 配下のサブタスクのスプリント、列、位置を書く（写し）、10. ストーリーのスプリントを書く。
// ストーリーの文は、読んだ配下の集合（と完了の別）のままであることも条件にする。読んでから書くまでに配下が増えると、増えた配下の
// スプリントが親と食い違うため。1〜9 は入れる単位を書き換えないので、最後の文まで同じ単位に当たる
export const sprintTaskAddOperation = implement(sprintTaskAdd, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const sprintId = input.sprint_id;
  const taskIds = [...new Set(input.task_ids)];
  const storyIds = [...new Set(input.story_ids)];

  for (let attempt = 0; attempt < MAX_ADD_ATTEMPTS; attempt++) {
    const outcome = await addOnce(db, { organizationId, workspaceId, actorUserId, sprintId, taskIds, storyIds });
    if (outcome !== 'retry') return outcome;
  }
  throw new ApiError(409, 'conflict');
});

type AddContext = {
  organizationId: string;
  workspaceId: string;
  actorUserId: string;
  sprintId: string;
  taskIds: readonly string[];
  storyIds: readonly string[];
};

// 1回分の読みと書き。読んでから書くまでに、スプリントも単位も入れられるまま0件になった（読んだ先頭の列が消えた、配下が増えたなど）ときは 'retry'
async function addOnce(
  db: OrganizationDb,
  { organizationId, workspaceId, actorUserId, sprintId, taskIds, storyIds }: AddContext,
): Promise<{ added: number; skipped: AddCounts } | 'retry'> {
  const [sprintResult, rowsResult, columnResult, tailsResult, mappedResult, storiesResult, childrenResult, doneResult] =
    await db.batch([
      db.statement((q) =>
        q
          .selectFrom('sprints')
          .select(['sprints.id', 'sprints.name', 'sprints.start_on', 'sprints.end_on', 'sprints.status'])
          .where('sprints.id', '=', sprintId)
          .where('sprints.workspace_id', '=', workspaceId)
          .where('sprints.deleted_at', 'is', null),
      ),
      addRowsStatement(db, workspaceId, taskIds),
      db.statement((q) => firstColumn(q, workspaceId)),
      // 列ごとの、このスプリントでの末尾
      db.statement((q) =>
        q
          .selectFrom('tasks')
          .select(['tasks.column_id', (eb) => eb.fn.max('tasks.column_position').as('tail')])
          .where('tasks.workspace_id', '=', workspaceId)
          .where('tasks.sprint_id', '=', sprintId)
          .where('tasks.column_id', 'is not', null)
          .where('tasks.deleted_at', 'is', null)
          .groupBy('tasks.column_id'),
      ),
      // 取り込んだタスクの、取り込み元の状態に対応する列（削除していない、完了でない列だけ）。送られたタスクと、送られたストーリーの配下
      db.statement((q) =>
        q
          .selectFrom('task_sources as ts')
          .innerJoin('connections as mcon', (join) =>
            join.onRef('mcon.id', '=', 'ts.connection_id').on('mcon.workspace_id', '=', workspaceId),
          )
          .innerJoin('connection_status_mappings as m', (join) =>
            join.onRef('m.connection_id', '=', 'ts.connection_id').onRef('m.source_status', '=', 'ts.source_status'),
          )
          .innerJoin('board_columns as mc', (join) =>
            join.onRef('mc.id', '=', 'm.column_id').on('mc.workspace_id', '=', workspaceId),
          )
          .select(['ts.task_id', 'mc.id as column_id'])
          .where('ts.workspace_id', '=', workspaceId)
          .where('mcon.deleted_at', 'is', null)
          .where((eb) =>
            eb.or([
              eb('ts.task_id', 'in', jsonList(taskIds)),
              eb(
                'ts.task_id',
                'in',
                eb
                  .selectFrom('tasks as mt')
                  .select('mt.id')
                  .where('mt.story_id', 'in', jsonList(storyIds))
                  .where('mt.workspace_id', '=', workspaceId),
              ),
            ]),
          )
          .where('mc.deleted_at', 'is', null)
          .where('mc.is_done', '=', 0),
      ),
      addStoryRowsStatement(db, workspaceId, storyIds),
      // 送られたストーリーの配下（削除していない、バックログのもの）。配下の並びの順
      db.statement((q) =>
        q
          .selectFrom('tasks')
          .select(['tasks.id', 'tasks.story_id', 'tasks.completed_at'])
          .where('tasks.story_id', 'in', jsonList(storyIds))
          .where('tasks.workspace_id', '=', workspaceId)
          .where('tasks.tray', '=', 'backlog')
          .where('tasks.deleted_at', 'is', null)
          .orderBy('tasks.position')
          .orderBy('tasks.id'),
      ),
      db.statement((q) => doneColumn(q, workspaceId)),
    ] as const);

  const sprint = sprintResult.rows[0];
  if (sprint === undefined) {
    await throwIfClosed(db, workspaceId);
    throw new ApiError(404, 'not_found');
  }
  if (sprint.status === 'closed') {
    await throwIfClosed(db, workspaceId);
    throw taskConflict('closed');
  }
  const taskRows = rowsResult.rows as AddRow[];
  // 配下のサブタスクは、親のストーリーごと入れる。1つだけ入れる要求は、ほかを入れずに断る
  if (hasChildTask(taskRows)) {
    await throwIfClosed(db, workspaceId);
    throw taskConflict('in_story');
  }
  const tasks = classifyForAdd(taskIds, taskRows, sprintId);
  const stories = classifyStoriesForAdd(storyIds, storiesResult.rows as AddStoryRow[], sprintId);
  const skipped = sumCounts(tasks.skipped, stories.skipped);
  const columnId = columnResult.rows[0]?.id;
  const doneColumnId = doneResult.rows[0]?.id;
  const addableStories = new Set(stories.addable);
  // 入れるストーリーの配下。ストーリーの送られた順、その中の配下の並びの順
  const children = stories.addable.flatMap((storyId) =>
    childrenResult.rows.filter((row) => row.story_id === storyId && addableStories.has(storyId)),
  );
  const openChildIds = children.filter((row) => row.completed_at === null).map((row) => row.id);
  const doneChildIds = children.filter((row) => row.completed_at !== null).map((row) => row.id);
  if (
    (tasks.addable.length === 0 && stories.addable.length === 0) ||
    columnId === undefined ||
    (doneChildIds.length > 0 && doneColumnId === undefined)
  ) {
    // 書くものが無くても、閉じたワークスペースは断る
    await throwIfClosed(db, workspaceId);
    // 列が1つも無いワークスペース（作る操作が必ず列を作るので、ふつうは無い）には入れられない
    if (columnId === undefined || (doneChildIds.length > 0 && doneColumnId === undefined))
      throw new ApiError(404, 'not_found');
    if (skipped.already > 0) return { added: 0, skipped };
    throw nothingAdded(skipped);
  }

  const at = now();
  const addedAt = at.toISOString();
  // 未完了のものは、取り込み元の状態に対応する列があればそこへ、無ければ先頭の列へ置く。配下の完了したサブタスクは完了の列へ置く。
  // 列ごとに、このスプリントでの末尾の後ろへ、親のないタスク、ストーリーの配下の順に並べる
  const mappedColumn = new Map(mappedResult.rows.map((row) => [row.task_id, row.column_id]));
  const tails = new Map(tailsResult.rows.map((row) => [row.column_id, row.tail]));
  const placed = [...tasks.addable, ...openChildIds, ...doneChildIds];
  const doneSet = new Set(doneChildIds);
  const columnOf = new Map(
    placed.map((id) => [id, doneSet.has(id) ? doneColumnId! : (mappedColumn.get(id) ?? columnId)] as const),
  );
  const usedColumns = [...new Set(columnOf.values())];
  const positions: (readonly [string, string])[] = [];
  for (const used of usedColumns) {
    const ids = placed.filter((id) => columnOf.get(id) === used);
    const keys = generateNKeysBetween(tails.get(used) ?? null, null, ids.length);
    ids.forEach((id, index) => positions.push([id, keys[index]!] as const));
  }
  const columnPairs = placed.map((id) => [id, columnOf.get(id)!] as const);
  const childIds = [...openChildIds, ...doneChildIds];

  // 終了した（削除していない）スプリント。そこに入っているものは移さない
  const closedSprints = (from: From) =>
    from
      .selectFrom('sprints as closed')
      .select('closed.id')
      .where('closed.workspace_id', '=', workspaceId)
      .where('closed.status', '=', 'closed')
      .where('closed.deleted_at', 'is', null);

  // 入れられる親のないタスクの ID（そのワークスペースの、バックログの、親のない、未完了の、削除していない、このスプリントに入っていない、
  // 終了した（削除していない）スプリントに入っていないもの）
  const eligibleIds = (from: From) =>
    from
      .selectFrom('tasks as e')
      .select('e.id')
      .where('e.id', 'in', jsonList(tasks.addable))
      .where('e.workspace_id', '=', workspaceId)
      .where('e.tray', '=', 'backlog')
      .where('e.story_id', 'is', null)
      .where('e.completed_at', 'is', null)
      .where('e.deleted_at', 'is', null)
      .where((eb) => eb.or([eb('e.sprint_id', 'is', null), eb('e.sprint_id', '!=', sprintId)]))
      .where((eb) => eb.or([eb('e.sprint_id', 'is', null), eb('e.sprint_id', 'not in', closedSprints(from))]));
  // 入れられるストーリーの ID（タスクと同じ条件）。配下が読んだ集合のまま（読んだ未完了の配下は未完了、読んだ完了した配下は完了で、
  // ほかに削除していないバックログの配下が無い）
  const eligibleStoryIds = (from: From) =>
    from
      .selectFrom('stories as es')
      .select('es.id')
      .where('es.id', 'in', jsonList(stories.addable))
      .where('es.workspace_id', '=', workspaceId)
      .where('es.completed_at', 'is', null)
      .where('es.deleted_at', 'is', null)
      .where((eb) => eb.or([eb('es.sprint_id', 'is', null), eb('es.sprint_id', '!=', sprintId)]))
      .where((eb) => eb.or([eb('es.sprint_id', 'is', null), eb('es.sprint_id', 'not in', closedSprints(from))]))
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('tasks as ec')
              .select('ec.id')
              .whereRef('ec.story_id', '=', 'es.id')
              .where('ec.workspace_id', '=', workspaceId)
              .where('ec.tray', '=', 'backlog')
              .where('ec.deleted_at', 'is', null)
              .where((cb) =>
                cb.not(
                  cb.or([
                    cb.and([cb('ec.id', 'in', jsonList(openChildIds)), cb('ec.completed_at', 'is', null)]),
                    cb.and([cb('ec.id', 'in', jsonList(doneChildIds)), cb('ec.completed_at', 'is not', null)]),
                  ]),
                ),
              ),
          ),
        ),
      );
  // どの文も持つ前提。閉じていないワークスペースで、入れる先が planned か active のまま、置く列がすべて今もある。1行を返す副問い合わせ
  const guardRow = (from: From) =>
    from
      .selectFrom('workspaces as gw')
      .select('gw.id')
      .where('gw.id', '=', workspaceId)
      .where('gw.organization_id', '=', organizationId)
      .where('gw.closed_at', 'is', null)
      .where((eb) => eb.exists(openSprint(from, workspaceId, sprintId)))
      // 置く列がすべて今もある（先頭の列、対応先の列、完了の列。対応先は完了でない列のまま）
      .where((eb) =>
        eb(
          eb
            .selectFrom('board_columns as col')
            .select((count) => count.fn.countAll<number>().as('n'))
            .where('col.id', 'in', jsonList(usedColumns))
            .where('col.workspace_id', '=', workspaceId)
            .where('col.deleted_at', 'is', null)
            .where((cond) =>
              cond.or([
                cond('col.id', '=', columnId),
                cond('col.is_done', '=', 0),
                ...(doneColumnId === undefined ? [] : [cond('col.id', '=', doneColumnId)]),
              ]),
            ),
          '=',
          usedColumns.length,
        ),
      );
  const taskStatements = [
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('tasks as t')
            .leftJoin('sprints as prev', (join) =>
              join.onRef('prev.id', '=', 't.sprint_id').on('prev.workspace_id', '=', workspaceId),
            )
            .innerJoin('sprints as next', (join) =>
              join.on('next.id', '=', sprintId).on('next.workspace_id', '=', workspaceId),
            )
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.ref('t.id').as('entity_id'),
              eb.val('update').as('action'),
              sprintMovedLogSql('prev', 'next').as('changes_json'),
              eb.val(addedAt).as('created_at'),
            ])
            .where('t.id', 'in', eligibleIds(q))
            .where('t.workspace_id', '=', workspaceId)
            .where((eb) => eb.exists(guardRow(q))),
        ),
    ),
    // 別のスプリントに入っている行（と、念のため入っている行のすべて）を removed で閉じる。終了したスプリントの行は閉じない
    db.statement((q) =>
      q
        .updateTable('sprint_entries')
        .set({ ended_at: addedAt, outcome: 'removed' })
        .where('workspace_id', '=', workspaceId)
        .where('ended_at', 'is', null)
        .where('task_id', 'in', eligibleIds(q))
        .where('sprint_id', 'not in', closedSprints(q))
        .where((eb) => eb.exists(guardRow(q))),
    ),
    db.statement((q) =>
      q
        .insertInto('sprint_entries')
        .columns(['id', 'workspace_id', 'sprint_id', 'task_id', 'added_at', 'added_by', 'ended_at', 'outcome'])
        .expression(
          q
            .selectFrom('tasks as t')
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(sprintId).as('sprint_id'),
              eb.ref('t.id').as('task_id'),
              eb.val(addedAt).as('added_at'),
              eb.val(actorUserId).as('added_by'),
              eb.val(null).as('ended_at'),
              eb.val(null).as('outcome'),
            ])
            .where('t.id', 'in', eligibleIds(q))
            .where('t.workspace_id', '=', workspaceId)
            .where((eb) => eb.exists(guardRow(q))),
        ),
    ),
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set((eb) => ({
          sprint_id: sprintId,
          column_id: jsonPairLookup(columnPairs, eb.ref('tasks.id')),
          column_position: jsonPairLookup(positions, eb.ref('tasks.id')),
          updated_at: addedAt,
        }))
        .where('id', 'in', eligibleIds(q))
        .where('workspace_id', '=', workspaceId)
        .where((eb) => eb.exists(guardRow(q))),
    ),
  ];
  const storyStatements = [
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('stories as s')
            .leftJoin('sprints as prev', (join) =>
              join.onRef('prev.id', '=', 's.sprint_id').on('prev.workspace_id', '=', workspaceId),
            )
            .innerJoin('sprints as next', (join) =>
              join.on('next.id', '=', sprintId).on('next.workspace_id', '=', workspaceId),
            )
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('story').as('entity_type'),
              eb.ref('s.id').as('entity_id'),
              eb.val('update').as('action'),
              sprintMovedLogSql('prev', 'next').as('changes_json'),
              eb.val(addedAt).as('created_at'),
            ])
            .where('s.id', 'in', eligibleStoryIds(q))
            .where('s.workspace_id', '=', workspaceId)
            .where((eb) => eb.exists(guardRow(q))),
        ),
    ),
    // 配下のサブタスクの変更の履歴。今のスプリントが入れる先と違うものだけ
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('tasks as t')
            .leftJoin('sprints as prev', (join) =>
              join.onRef('prev.id', '=', 't.sprint_id').on('prev.workspace_id', '=', workspaceId),
            )
            .innerJoin('sprints as next', (join) =>
              join.on('next.id', '=', sprintId).on('next.workspace_id', '=', workspaceId),
            )
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.ref('t.id').as('entity_id'),
              eb.val('update').as('action'),
              sprintMovedLogSql('prev', 'next').as('changes_json'),
              eb.val(addedAt).as('created_at'),
            ])
            .where('t.id', 'in', jsonList(childIds))
            .where('t.workspace_id', '=', workspaceId)
            .where('t.deleted_at', 'is', null)
            .where('t.story_id', 'in', eligibleStoryIds(q))
            .where((eb) => eb.or([eb('t.sprint_id', 'is', null), eb('t.sprint_id', '!=', sprintId)]))
            .where((eb) => eb.exists(guardRow(q))),
        ),
    ),
    db.statement((q) =>
      q
        .updateTable('sprint_entries')
        .set({ ended_at: addedAt, outcome: 'removed' })
        .where('workspace_id', '=', workspaceId)
        .where('ended_at', 'is', null)
        .where('story_id', 'in', eligibleStoryIds(q))
        .where('sprint_id', 'not in', closedSprints(q))
        .where((eb) => eb.exists(guardRow(q))),
    ),
    db.statement((q) =>
      q
        .insertInto('sprint_entries')
        .columns(['id', 'workspace_id', 'sprint_id', 'story_id', 'added_at', 'added_by', 'ended_at', 'outcome'])
        .expression(
          q
            .selectFrom('stories as s')
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(sprintId).as('sprint_id'),
              eb.ref('s.id').as('story_id'),
              eb.val(addedAt).as('added_at'),
              eb.val(actorUserId).as('added_by'),
              eb.val(null).as('ended_at'),
              eb.val(null).as('outcome'),
            ])
            .where('s.id', 'in', eligibleStoryIds(q))
            .where('s.workspace_id', '=', workspaceId)
            .where((eb) => eb.exists(guardRow(q))),
        ),
    ),
    // 配下のサブタスクのスプリントは、親のストーリーのスプリントの写し
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set((eb) => ({
          sprint_id: sprintId,
          column_id: jsonPairLookup(columnPairs, eb.ref('tasks.id')),
          column_position: jsonPairLookup(positions, eb.ref('tasks.id')),
          updated_at: addedAt,
        }))
        .where('id', 'in', jsonList(childIds))
        .where('workspace_id', '=', workspaceId)
        .where('deleted_at', 'is', null)
        .where('story_id', 'in', eligibleStoryIds(q))
        .where((eb) => eb.exists(guardRow(q))),
    ),
    db.statement((q) =>
      q
        .updateTable('stories')
        .set({ sprint_id: sprintId, updated_at: addedAt })
        .where('id', 'in', eligibleStoryIds(q))
        .where('workspace_id', '=', workspaceId)
        .where((eb) => eb.exists(guardRow(q))),
    ),
  ];

  const results = await db.batch([
    ...(tasks.addable.length === 0 ? [] : taskStatements),
    ...(stories.addable.length === 0 ? [] : storyStatements),
  ]);
  const addedTasks = tasks.addable.length === 0 ? 0 : (results[3]?.changes ?? 0);
  const addedStories = stories.addable.length === 0 ? 0 : (results.at(-1)?.changes ?? 0);
  const added = addedTasks + addedStories;
  if (addedTasks === tasks.addable.length && addedStories === stories.addable.length) return { added, skipped };

  // 読んでから書くまでに、別の要求が入れられるものを変えた（完了にした、削除した、同じスプリントへ入れた、配下を足した）か、
  // スプリントか列かワークスペースが変わった。入れられなかったものを読み直して、理由ごとに数え直す
  if (added === 0) {
    await throwIfClosed(db, workspaceId);
    const reread = await readSprint(db, workspaceId, sprintId);
    if (reread === undefined) throw new ApiError(404, 'not_found');
    if (reread.status === 'closed') throw taskConflict('closed');
  }
  const recountTasks = classifyForAdd(tasks.addable, await readAddRows(db, workspaceId, tasks.addable), sprintId);
  const recountStories = classifyStoriesForAdd(
    stories.addable,
    await readAddStoryRows(db, workspaceId, stories.addable),
    sprintId,
  );
  const remaining = recountTasks.addable.length + recountStories.addable.length;
  // スプリントも単位も入れられるまま1件も書けなかった（読んだ先頭の列が消えた、配下が変わったなど）。読み直してやり直す
  if (added === 0 && remaining > 0) return 'retry';
  const recount = sumCounts(recountTasks.skipped, recountStories.skipped);
  // 今このスプリントに入っているもの（recount.already）のうち、この要求が入れた分（added）を除いた残りは、別の要求が先に入れた
  const result = {
    added,
    skipped: {
      completed: skipped.completed + recount.completed,
      unavailable: skipped.unavailable + recount.unavailable + remaining,
      already: skipped.already + Math.max(recount.already - added, 0),
    },
  };
  if (added === 0 && result.skipped.already === 0) throw nothingAdded(result.skipped);
  return result;
}

// 完了の列（ワークスペースに1つ。削除していないもの）
export function doneColumn(from: From, workspaceId: string) {
  return from
    .selectFrom('board_columns as done')
    .select('done.id')
    .where('done.workspace_id', '=', workspaceId)
    .where('done.is_done', '=', 1)
    .where('done.deleted_at', 'is', null)
    .limit(1);
}

// スプリントから外す。親のないタスク（task_id）かストーリー（story_id。配下ごと）。配下のサブタスクは 409 の in_story
export const sprintTaskRemoveOperation = implement(sprintTaskRemove, async ({ db, actor, workspace, input }) => {
  const context = {
    db,
    organizationId: db.organizationId,
    workspaceId: workspace.workspaceId,
    actorUserId: actorUserIdOf(actor),
    sprintId: input.sprint_id,
  };
  if (input.story_id !== undefined) {
    await removeStory(context, input.story_id);
    return { story_id: input.story_id };
  }
  await removeTask(context, input.task_id!);
  return { task_id: input.task_id! };
});

type RemoveContext = {
  db: OrganizationDb;
  organizationId: string;
  workspaceId: string;
  actorUserId: string;
  sprintId: string;
};

// 親のないタスクを外す。1. タスクのスプリント、列、列の中の位置を空にする（読んだスプリントのままで、親が無く、未完了、
// スプリントが削除していない planned か active、閉じていないワークスペース）、2. 直前の UPDATE に結んだ変更の履歴、
// 3. 入っていた行を removed で閉じる（1 でこの要求がタスクを書いた（updated_at が自分の時刻で、スプリントが空）ことが条件）
async function removeTask(
  { db, organizationId, workspaceId, actorUserId, sprintId }: RemoveContext,
  taskId: string,
): Promise<void> {
  // 外すタスク（そのスプリントに入っている、削除していないもの）を読み、外せない理由を分ける
  const check = async () => {
    const sprintRow = await readSprint(db, workspaceId, sprintId);
    const task = await db.first(
      db.statement((q) =>
        q
          .selectFrom('tasks')
          .select(['tasks.id', 'tasks.completed_at', 'tasks.story_id'])
          .where('tasks.id', '=', taskId)
          .where('tasks.workspace_id', '=', workspaceId)
          .where('tasks.sprint_id', '=', sprintId)
          .where('tasks.deleted_at', 'is', null),
      ),
    );
    if (sprintRow === undefined || task === undefined) return { error: new ApiError(404, 'not_found') };
    if (sprintRow.status === 'closed') return { error: taskConflict('closed') };
    if (task.story_id !== null) return { error: taskConflict('in_story') };
    if (task.completed_at !== null) return { error: taskConflict('completed') };
    return { sprint: sprintRow };
  };

  const checked = await check();
  if (checked.error !== undefined) {
    await throwIfClosed(db, workspaceId);
    throw checked.error;
  }

  const at = now();
  const removedAt = at.toISOString();
  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set({ sprint_id: null, column_id: null, column_position: null, updated_at: removedAt })
        .where('id', '=', taskId)
        .where('workspace_id', '=', workspaceId)
        .where('sprint_id', '=', sprintId)
        .where('story_id', 'is', null)
        .where('completed_at', 'is', null)
        .where('deleted_at', 'is', null)
        .where((eb) =>
          eb.and([
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
            eb.exists(openSprint(q, workspaceId, sprintId)),
          ]),
        ),
    ),
    // 直前の UPDATE が行を変えたときだけ履歴を書く（docs/data-model.md の「直前の文に結ぶ」）
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            // スプリントの名前は、書くときの今の名前を引く
            .selectFrom('sprints as cur')
            .select((eb) => [
              eb.val(uuidv7(at)).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.val(taskId).as('entity_id'),
              eb.val('update').as('action'),
              sprintLeftLogSql('cur').as('changes_json'),
              eb.val(removedAt).as('created_at'),
            ])
            .where('cur.id', '=', sprintId)
            .where('cur.workspace_id', '=', workspaceId)
            .where(previousStatementChanged),
        ),
    ),
    db.statement((q) =>
      q
        .updateTable('sprint_entries')
        .set({ ended_at: removedAt, outcome: 'removed' })
        .where('workspace_id', '=', workspaceId)
        .where('task_id', '=', taskId)
        .where('sprint_id', '=', sprintId)
        .where('ended_at', 'is', null)
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('tasks as removed')
              .select('removed.id')
              .where('removed.id', '=', taskId)
              .where('removed.workspace_id', '=', workspaceId)
              .where('removed.sprint_id', 'is', null)
              .where('removed.updated_at', '=', removedAt),
          ),
        ),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    // 読んでから書くまでに、閉じた、スプリントが終了か削除された、タスクが外されたか完了にされたか親の下へ移された
    await throwIfClosed(db, workspaceId);
    const rechecked = await check();
    throw rechecked.error ?? new ApiError(409, 'conflict');
  }
}

// ストーリーを外す。1. ストーリーのスプリントを空にする（読んだスプリントのままで、未完了、スプリントが削除していない planned か active、
// 閉じていないワークスペース）、2. 直前の UPDATE に結んだストーリーの変更の履歴、3. 配下のサブタスクの変更の履歴、
// 4. 配下のサブタスク（完了したものも）のスプリント、列、列の中の位置を空にする、5. 入っていた行を removed で閉じる。
// 3〜5 は、1 でこの要求がストーリーを書いた（updated_at が自分の時刻で、スプリントが空）ことが条件
async function removeStory(
  { db, organizationId, workspaceId, actorUserId, sprintId }: RemoveContext,
  storyId: string,
): Promise<void> {
  const check = async () => {
    const sprintRow = await readSprint(db, workspaceId, sprintId);
    const story = await db.first(
      db.statement((q) =>
        q
          .selectFrom('stories')
          .select(['stories.id', 'stories.completed_at'])
          .where('stories.id', '=', storyId)
          .where('stories.workspace_id', '=', workspaceId)
          .where('stories.sprint_id', '=', sprintId)
          .where('stories.deleted_at', 'is', null),
      ),
    );
    if (sprintRow === undefined || story === undefined) return { error: new ApiError(404, 'not_found') };
    if (sprintRow.status === 'closed') return { error: taskConflict('closed') };
    if (story.completed_at !== null) return { error: taskConflict('completed') };
    return { sprint: sprintRow };
  };

  const checked = await check();
  if (checked.error !== undefined) {
    await throwIfClosed(db, workspaceId);
    throw checked.error;
  }

  const at = now();
  const removedAt = at.toISOString();
  // この要求がストーリーを外した、という条件
  const removedNow = (from: From) =>
    from
      .selectFrom('stories as removed')
      .select('removed.id')
      .where('removed.id', '=', storyId)
      .where('removed.workspace_id', '=', workspaceId)
      .where('removed.sprint_id', 'is', null)
      .where('removed.updated_at', '=', removedAt);
  const results = await db.batch([
    db.statement((q) =>
      q
        .updateTable('stories')
        .set({ sprint_id: null, updated_at: removedAt })
        .where('id', '=', storyId)
        .where('workspace_id', '=', workspaceId)
        .where('sprint_id', '=', sprintId)
        .where('completed_at', 'is', null)
        .where('deleted_at', 'is', null)
        .where((eb) =>
          eb.and([
            eb.exists(openWorkspace(q, organizationId, workspaceId)),
            eb.exists(openSprint(q, workspaceId, sprintId)),
          ]),
        ),
    ),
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
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('story').as('entity_type'),
              eb.val(storyId).as('entity_id'),
              eb.val('update').as('action'),
              sprintLeftLogSql('cur').as('changes_json'),
              eb.val(removedAt).as('created_at'),
            ])
            .where('cur.id', '=', sprintId)
            .where('cur.workspace_id', '=', workspaceId)
            .where(previousStatementChanged),
        ),
    ),
    db.statement((q) =>
      q
        .insertInto('change_logs')
        .columns(changeLogColumns)
        .expression(
          q
            .selectFrom('tasks as t')
            .innerJoin('sprints as cur', (join) =>
              join.onRef('cur.id', '=', 't.sprint_id').on('cur.workspace_id', '=', workspaceId),
            )
            .select((eb) => [
              uuidv7Sql(at).as('id'),
              eb.val(organizationId).as('organization_id'),
              eb.val(workspaceId).as('workspace_id'),
              eb.val(actorUserId).as('actor_user_id'),
              eb.val('task').as('entity_type'),
              eb.ref('t.id').as('entity_id'),
              eb.val('update').as('action'),
              sprintLeftLogSql('cur').as('changes_json'),
              eb.val(removedAt).as('created_at'),
            ])
            .where('t.story_id', '=', storyId)
            .where('t.workspace_id', '=', workspaceId)
            .where('t.sprint_id', '=', sprintId)
            .where('t.deleted_at', 'is', null)
            .where((eb) => eb.exists(removedNow(q))),
        ),
    ),
    db.statement((q) =>
      q
        .updateTable('tasks')
        .set({ sprint_id: null, column_id: null, column_position: null, updated_at: removedAt })
        .where('story_id', '=', storyId)
        .where('workspace_id', '=', workspaceId)
        .where('sprint_id', '=', sprintId)
        .where((eb) => eb.exists(removedNow(q))),
    ),
    db.statement((q) =>
      q
        .updateTable('sprint_entries')
        .set({ ended_at: removedAt, outcome: 'removed' })
        .where('workspace_id', '=', workspaceId)
        .where('story_id', '=', storyId)
        .where('sprint_id', '=', sprintId)
        .where('ended_at', 'is', null)
        .where((eb) => eb.exists(removedNow(q))),
    ),
  ]);

  if ((results[0]?.changes ?? 0) === 0) {
    await throwIfClosed(db, workspaceId);
    const rechecked = await check();
    throw rechecked.error ?? new ApiError(409, 'conflict');
  }
}
