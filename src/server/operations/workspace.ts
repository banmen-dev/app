import { now, todayIn } from '../../shared/clock.ts';
import { WORKSPACE_LIMITS } from '../../shared/organization-kind.ts';
import {
  memberList,
  workspaceClose,
  workspaceCreate,
  workspaceDelete,
  workspaceDodUpdate,
  workspaceSprintNamingUpdate,
  workspaceIssuePrefixSet,
  workspaceInfo,
  workspaceLeaderCandidates,
  workspaceList,
  workspaceReopen,
} from '../../shared/operations/workspace/index.ts';
import {
  previousStatementChanged,
  seatHoldersOf,
  seatHoldersOfWorkspaceInvitations,
  type Insertable,
  type OrganizationDb,
  type OrganizationTables,
  type QueryCreator,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import { implement } from './implement.ts';
import { readSeats } from './invitation.ts';
import { cannotEnterOrganization, removeDepartedAvatarObjects } from './organization-departure.ts';
import type { OrganizationTools } from './organization-tools.ts';
import { newWorkspaceRows } from './workspace-rows.ts';
import { actorUserIdOf, changeLogColumns, throwIfClosed } from './write-guards.ts';

type Tables = OrganizationTables;

// 最初のリーダーに指せる人。同じ組織にいて、無効でなく、login_subject があり（Google で待っている行は除く）、
// いまこの組織に入れる人（管理者か、いずれかのワークスペースに今所属している人。enterOrganization と同じ判定）。
// 所属の無い人を指せると、招待の人数の上限（member_limit）を通らず、本人の承諾も無いまま組織へ戻せてしまうため。
// 候補の一覧（workspace-leader-candidates）と、作る操作の書き込みの条件が同じ式を使う
function candidateUsers(from: Pick<QueryCreator<Tables>, 'selectFrom'>, organizationId: string) {
  return from
    .selectFrom('users')
    .where('users.organization_id', '=', organizationId)
    .where('users.disabled_at', 'is', null)
    .where('users.login_subject', 'is not', null)
    .where((eb) =>
      eb.or([
        eb('users.is_admin', '=', 1),
        eb.exists(
          eb
            .selectFrom('memberships as m')
            .innerJoin('workspaces as w', 'w.id', 'm.workspace_id')
            .select('m.id')
            .whereRef('m.user_id', '=', 'users.id')
            .where('m.left_at', 'is', null)
            .where('w.organization_id', '=', organizationId)
            .where('w.deleted_at', 'is', null),
        ),
      ]),
    );
}

// 作る人。同じ組織の、無効でない管理者
function adminUsers(from: Pick<QueryCreator<Tables>, 'selectFrom'>, organizationId: string) {
  return from
    .selectFrom('users')
    .where('users.organization_id', '=', organizationId)
    .where('users.disabled_at', 'is', null)
    .where('users.is_admin', '=', 1);
}

// 組織の利用中のワークスペースの数（closed_at が空）。excludedId を渡すと、その ID の行は数えない
function workspaceCount(from: Pick<QueryCreator<Tables>, 'selectFrom'>, organizationId: string, excludedId?: string) {
  const query = from
    .selectFrom('workspaces')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('workspaces.organization_id', '=', organizationId)
    .where('workspaces.closed_at', 'is', null);
  return excludedId === undefined ? query : query.where('workspaces.id', '!=', excludedId);
}

// INSERT ... SELECT <値> WHERE EXISTS (最初のリーダーが候補) AND EXISTS (作る人が管理者) [AND 個数が上限の手前] の文。
// 読んでから書くまでに、最初のリーダーが候補でなくなっても、作る人が管理者でなくなっても、
// 個数の上限のある組織で別の作成が先に上限まで入っても、どの表にも行が入らない（全部入るか何も入らないか）。
// 個数の条件は、この組織の、新しいワークスペース以外の workspaces の数が上限より小さいこと。
// batch の後ろの文は、先頭の workspaces の行が入った後の数を見るので、新しい行を数から除く。
// D1 の batch は1つのトランザクションで書き込みは直列なので、同時の作成でも上限を超えない
function insertWhenAllowed<T extends keyof Tables>(
  db: OrganizationDb,
  table: T,
  row: Insertable<Tables[T]>,
  ids: { leaderUserId: string; actorUserId: string },
  limit: { workspaceId: string; max: number } | null,
) {
  const entries = Object.entries(row).filter(
    (entry): entry is [string, string | number | null] => entry[1] !== undefined,
  );
  return db.statement((q) =>
    q
      .insertInto(table)
      .columns(entries.map(([column]) => column) as never)
      .expression(
        q
          .selectNoFrom((eb) => entries.map(([column, value]) => eb.val(value).as(column)))
          .where((eb) =>
            eb.and([
              eb.exists(
                candidateUsers(eb, db.organizationId).select('users.id').where('users.id', '=', ids.leaderUserId),
              ),
              eb.exists(adminUsers(eb, db.organizationId).select('users.id').where('users.id', '=', ids.actorUserId)),
              ...(limit === null ? [] : [eb(workspaceCount(eb, db.organizationId, limit.workspaceId), '<', limit.max)]),
            ]),
          ),
      ),
  );
}

// 利用中のワークスペースの数を読み、上限なら 409 の workspace_limit_reached で断る
async function throwIfWorkspaceLimitReached(db: OrganizationDb, max: number): Promise<void> {
  const row = await db.first(db.statement((q) => workspaceCount(q, db.organizationId)));
  const used = Number(row?.n ?? 0);
  if (used >= max) throw new ApiError(409, 'workspace_limit_reached', { used, limit: max });
}

export const workspaceCreateOperation = implement(workspaceCreate, async ({ db, actor, organization, input }) => {
  // permission: 'admin' は users の行がある管理者だけを通す。型の上の null を 404 で閉じる
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  // 組織の種類ごとの個数の上限。null（チーム用）は数えず、条件も足さない
  const max = WORKSPACE_LIMITS[organization.kind];

  // 先に読んで、候補でなければ書かずに 404。名前は change_logs に残す
  const leader = await db.first(
    db.statement((q) =>
      candidateUsers(q, organizationId).select(['users.id', 'users.name']).where('users.id', '=', input.leader_user_id),
    ),
  );
  if (leader === undefined) throw new ApiError(404, 'not_found');

  // 上限なら書かずに 409
  if (max !== null) await throwIfWorkspaceLimitReached(db, max);

  const rows = newWorkspaceRows({
    at: now(),
    organizationId,
    actorUserId,
    leader,
    name: input.name,
    // 検証のときに正規の名前にそろっている（timezoneSchema）
    timezone: input.timezone,
  });
  const ids = { leaderUserId: leader.id, actorUserId };
  const limit = max === null ? null : { workspaceId: rows.workspaceId, max };
  const results = await db.batch([
    insertWhenAllowed(db, 'workspaces', rows.workspace, ids, limit),
    insertWhenAllowed(db, 'workspace_point_rates', rows.rate, ids, limit),
    ...rows.columns.map((column) => insertWhenAllowed(db, 'board_columns', column, ids, limit)),
    insertWhenAllowed(db, 'detail_fields', rows.detailField, ids, limit),
    insertWhenAllowed(db, 'memberships', rows.membership, ids, limit),
    ...rows.logs.map((log) => insertWhenAllowed(db, 'change_logs', log, ids, limit)),
  ]);

  // どの文も同じ条件を持つので、先頭が入らなければ何も入っていない（読んだ後に条件が崩れた場合）。
  // 上限のある組織は数を読み直し、上限なら 409、そうでなければ（候補か管理者でなくなった）404
  if ((results[0]?.changes ?? 0) === 0) {
    if (max !== null) await throwIfWorkspaceLimitReached(db, max);
    throw new ApiError(404, 'not_found');
  }
  return { workspace_id: rows.workspaceId };
});

// 一覧に数える今の所属。今所属し（left_at が空）、同じ組織の無効でなく login_subject のある人。
// メンバーの一覧（member-list）と、管理者の一覧の人数（workspace-list）が同じ式を使い、画面ごとに数がずれないようにする
function currentMemberships(from: Pick<QueryCreator<Tables>, 'selectFrom'>, organizationId: string) {
  return from
    .selectFrom('memberships as m')
    .innerJoin('users as u', 'u.id', 'm.user_id')
    .where('m.left_at', 'is', null)
    .where('u.organization_id', '=', organizationId)
    .where('u.disabled_at', 'is', null)
    .where('u.login_subject', 'is not', null);
}

// 保存されたタイムゾーンが Intl で作れない行があっても、一覧全体を落とさない。その行だけ UTC の日付にする。
// operation は、ログに残す呼び出し元の操作の名前。届いた招待の一覧と承諾（invitation-response.ts）も使う
export function createdOn(timezone: string, createdAt: string, operation: string): string {
  const at = new Date(createdAt);
  try {
    return todayIn(timezone, at);
  } catch (err) {
    // 気づけるよう、例外の名前だけをログに残す（タイムゾーンの値、名前、日時は出さない）
    console.error(
      JSON.stringify({
        level: 'error',
        code: 'internal',
        operation,
        reason: '保存されたタイムゾーンが使えない',
        error: err instanceof Error ? err.name : typeof err,
      }),
    );
    return todayIn('UTC', at);
  }
}

// 終了済みを含めて全件返す。自分用の利用中は3個だが、累積の総数は制限しない。
// 総件数が千を超えるか一覧が遅くなったときに、絞り込み・ページ分けを見直す（docs/data-model.md の workspaces の節）
export const workspaceListOperation = implement(workspaceList, async ({ db }) => {
  const organizationId = db.organizationId;
  const [workspaceResult, countResult] = await db.batch([
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select(['id', 'name', 'timezone', 'created_at', 'closed_at'])
        .where('organization_id', '=', organizationId)
        .where('deleted_at', 'is', null)
        .orderBy('name')
        .orderBy('id'),
    ),
    db.statement((q) =>
      currentMemberships(q, organizationId)
        .innerJoin('workspaces as w', 'w.id', 'm.workspace_id')
        .select((eb) => [
          'm.workspace_id',
          eb.fn.countAll<number>().as('member_count'),
          eb.fn.countAll<number>().filterWhere('m.role', '=', 'leader').as('leader_count'),
        ])
        .where('w.organization_id', '=', organizationId)
        .where('w.deleted_at', 'is', null)
        .groupBy('m.workspace_id'),
    ),
  ] as const);

  const counts = new Map(countResult.rows.map((row) => [row.workspace_id, row]));
  return {
    workspaces: workspaceResult.rows.map((row) => ({
      id: row.id,
      name: row.name,
      member_count: Number(counts.get(row.id)?.member_count ?? 0),
      leader_count: Number(counts.get(row.id)?.leader_count ?? 0),
      created_on: createdOn(row.timezone, row.created_at, workspaceList.name),
      closed_at: row.closed_at,
    })),
  };
});

// 件数に上限を付けない。ユーザーの数は member_limit で抑えられる（docs/data-model.md の workspaces の節）
export const workspaceLeaderCandidatesOperation = implement(workspaceLeaderCandidates, async ({ db }) => {
  const users = await db.rows(
    db.statement((q) =>
      candidateUsers(q, db.organizationId).select(['users.id', 'users.name']).orderBy('users.name').orderBy('users.id'),
    ),
  );
  return { users };
});

// 件数に上限を付けない。1つのワークスペースの所属と招待は数十人の想定（docs/data-model.md の workspaces の節）。
// 招待と組織の人数を返すのは、管理者（所属していなくてもよい）とリーダー。一般のメンバーには、読みもせず null を返す
export const memberListOperation = implement(memberList, async ({ db, actor, workspace, tools }) => {
  const workspaceId = workspace.workspaceId;
  const organizationId = workspace.organizationId;
  const canSeeInvitations = actor.isAdmin || workspace.actorRole === 'leader';

  const workspaceStatement = db.statement((q) =>
    q
      .selectFrom('workspaces')
      .select('timezone')
      .where('id', '=', workspaceId)
      .where('organization_id', '=', organizationId),
  );
  // role の CHECK は 'leader' と 'member' だけなので、昇順でリーダーが先になる
  const membersStatement = db.statement((q) =>
    currentMemberships(q, organizationId)
      .select(['u.id', 'u.name', 'm.role', 'm.joined_on'])
      .where('m.workspace_id', '=', workspaceId)
      .orderBy('m.role')
      .orderBy('m.joined_on')
      .orderBy('u.name')
      .orderBy('u.id'),
  );
  // 期限（claim_expires_at）は Google の招待だけが持つ。切れた招待も返し、一覧に「期限切れ」と出す
  const invitationsStatement = db.statement((q) =>
    q
      .selectFrom('invitations')
      .select(['id', 'login_name', 'login_provider', 'role', 'created_at', 'claim_expires_at'])
      .where('workspace_id', '=', workspaceId)
      .where('status', '=', 'pending')
      .orderBy('created_at')
      .orderBy('id'),
  );

  const [[workspaceResult, memberResult, invitationResult], seats] = await Promise.all([
    canSeeInvitations
      ? db.batch([workspaceStatement, membersStatement, invitationsStatement] as const)
      : db.batch([workspaceStatement, membersStatement] as const).then((results) => [...results, undefined] as const),
    canSeeInvitations ? readSeats(db, tools) : null,
  ]);

  const timezone = workspaceResult.rows[0]?.timezone;
  if (timezone === undefined) throw new ApiError(404, 'not_found');
  const at = now().getTime();
  // アバターは共通の表（account_logins）にあるので、組織の道具を全員の ID で1回呼んで引く。
  // 引いた ID はどれも自分の組織の行なので、キーが無いのは処理の間に消えた行だけで、null として扱う
  const avatars = await tools.avatarsOf(memberResult.rows.map((row) => row.id));

  return {
    members: memberResult.rows.map((row) => ({
      id: row.id,
      name: row.name,
      // role は列の CHECK が守る値。列挙に無い値が来ても、出力のスキーマ（z.enum）が 500 で止める
      role: row.role as 'leader' | 'member',
      joined_on: row.joined_on,
      avatar_url: avatars.get(row.id) ?? null,
    })),
    invitations:
      invitationResult === undefined
        ? null
        : invitationResult.rows.map((row) => ({
            id: row.id,
            login_name: row.login_name,
            login_provider: row.login_provider as 'github' | 'google',
            role: row.role as 'leader' | 'member',
            invited_on: createdOn(timezone, row.created_at, memberList.name),
            expires_on:
              row.claim_expires_at === null ? null : createdOn(timezone, row.claim_expires_at, memberList.name),
            // 文字列の順でなく時刻で比べる（書き手の形の違いで、切れた招待を有効と見ないため）
            expired: row.claim_expires_at !== null && Date.parse(row.claim_expires_at) <= at,
          })),
    seats,
  };
});

export const workspaceInfoOperation = implement(workspaceInfo, async ({ db, actor, workspace, input, tools }) => {
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select([
          'name',
          'closed_at',
          'definition_of_done_md',
          'sprint_name_template',
          'sprint_number_next',
          'issue_prefix',
        ])
        .where('id', '=', workspace.workspaceId)
        .where('organization_id', '=', workspace.organizationId),
    ),
  );
  if (row === undefined) throw new ApiError(404, 'not_found');
  return {
    name: row.name,
    closed_at: row.closed_at,
    // 書く操作は空を null にそろえるが、空の文字列の行があっても、画面には「空」として渡す
    definition_of_done_md: row.definition_of_done_md === '' ? null : row.definition_of_done_md,
    sprint_name_template: row.sprint_name_template,
    sprint_number_next: row.sprint_number_next,
    issue_prefix: row.issue_prefix,
    role: workspace.actorRole,
    ...(input.include_lifecycle_options && actor.isAdmin
      ? { workspace_delete_enabled: tools.workspaceDeleteEnabled() }
      : {}),
  };
});

// 同時の更新に負けたときにやり直す回数の上限。超えたら 409 の conflict
const WORKSPACE_UPDATE_MAX_ATTEMPTS = 3;

// 履歴に残す完成の定義の字数（コードポイントで数える。字数の上限と同じ数え方）。空（null）は 0
function lengthOf(value: string | null): number {
  return value === null ? 0 : [...value].length;
}

// 完成の定義を書く。読んだ値と違うときだけ、読んだ値のままで閉じていなければ、という条件つきで workspaces を書き、
// 書けたときだけ変更の履歴を入れる（INSERT ... SELECT ... WHERE changes() > 0）。2つの文は1回の batch()。
// 書けなければ、閉じていれば 409 の workspace_closed、そうでなければ（別の要求が先に変えた）読み直してやり直す
export const workspaceDodUpdateOperation = implement(workspaceDodUpdate, async ({ db, actor, workspace, input }) => {
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const workspaceId = workspace.workspaceId;
  const next = input.definition_of_done_md;

  for (let attempt = 0; attempt < WORKSPACE_UPDATE_MAX_ATTEMPTS; attempt++) {
    const row = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces')
          .select('definition_of_done_md')
          .where('id', '=', workspaceId)
          .where('organization_id', '=', organizationId),
      ),
    );
    if (row === undefined) throw new ApiError(404, 'not_found');
    const before = row.definition_of_done_md;
    if (before === next) {
      await throwIfClosed(db, workspaceId);
      return { definition_of_done_md: next };
    }

    const at = now();
    const stamp = at.toISOString();
    const results = await db.batch([
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ definition_of_done_md: next, updated_at: stamp })
          .where('id', '=', workspaceId)
          .where('organization_id', '=', organizationId)
          .where('closed_at', 'is', null)
          .where('definition_of_done_md', 'is', before),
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
                eb.val('workspace').as('entity_type'),
                eb.val(workspaceId).as('entity_id'),
                eb.val('update').as('action'),
                // 全文（10 万字まで）を前後で積むと共有の D1 が膨らむので、履歴には前後の字数（コードポイント。空は 0）だけを残す
                eb
                  .val(JSON.stringify({ definition_of_done_md_length: [lengthOf(before), lengthOf(next)] }))
                  .as('changes_json'),
                eb.val(stamp).as('created_at'),
              ])
              .where(previousStatementChanged),
          ),
      ),
    ]);
    if ((results[0]?.changes ?? 0) > 0) return { definition_of_done_md: next };
    await throwIfClosed(db, workspaceId);
  }
  throw new ApiError(409, 'conflict');
});

// 閉じると開き直しの文が持つ条件。ワークスペースが今 before の状態（null は開いている、日時はその日時で閉じている）であること（inState）と、
// 操作する人が同じ組織の無効でない管理者であること（isAdmin）。履歴の INSERT と workspaces の UPDATE が同じ関数から組む。
// UPDATE の中は、update の式の組み立て（eb）が selectFrom の型で adminUsers に渡せないため、文の QueryCreator（q）から組む
function closeGuard(
  from: Pick<QueryCreator<Tables>, 'selectFrom'>,
  organizationId: string,
  workspaceId: string,
  actorUserId: string,
  before: string | null,
) {
  return {
    inState: from
      .selectFrom('workspaces')
      .select('workspaces.id')
      .where('workspaces.id', '=', workspaceId)
      .where('workspaces.organization_id', '=', organizationId)
      .where((eb) =>
        before === null ? eb('workspaces.closed_at', 'is', null) : eb('workspaces.closed_at', '=', before),
      )
      .where('workspaces.deleted_at', 'is', null),
    isAdmin: adminUsers(from, organizationId).select('users.id').where('users.id', '=', actorUserId),
  };
}

// 閉じると開き直しの書き込み。change_logs の INSERT を先に、workspaces の UPDATE を後に置き、2つが同じ条件（closeGuard）を持つ。
// 1回の batch は1つのトランザクションで文が順に走るので、先の文が通ったときは UPDATE も同じ状態を見て必ず通り、
// 通らなかったときは UPDATE も通らない。UPDATE の後に履歴の条件を置くと、同じ時刻の2つの要求の両方に履歴が入りうる。
// 再開は利用中の個数が上限より小さい条件も両方の文に入れる。履歴を先に書くので、UPDATE まで個数は変わらない。
// 当たらなければ状態と個数を読み直して 409、それ以外（管理者でなくなった）は 404
async function writeClosedState(
  db: OrganizationDb,
  actor: { userId: string | null },
  workspaceId: string,
  change: { action: 'close' } | { action: 'reopen'; closedAt: string },
  max: number | null = null,
): Promise<string> {
  // permission: 'admin' は users の行がある管理者だけを通す。型の上の null を 404 で閉じる
  const actorUserId = actorUserIdOf(actor);
  const organizationId = db.organizationId;
  const at = now();
  const stamp = at.toISOString();
  const before = change.action === 'close' ? null : change.closedAt;
  const after = change.action === 'close' ? stamp : null;

  const results = await db.batch([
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
              eb.val('workspace').as('entity_type'),
              eb.val(workspaceId).as('entity_id'),
              eb.val(change.action).as('action'),
              eb.val(JSON.stringify({ closed_at: [before, after] })).as('changes_json'),
              eb.val(stamp).as('created_at'),
            ])
            .where((eb) => {
              const guard = closeGuard(eb, organizationId, workspaceId, actorUserId, before);
              return eb.and([
                eb.exists(guard.inState),
                eb.exists(guard.isAdmin),
                ...(max === null ? [] : [eb(workspaceCount(eb, organizationId), '<', max)]),
              ]);
            }),
        ),
    ),
    db.statement((q) =>
      q
        .updateTable('workspaces')
        .set({ closed_at: after, updated_at: stamp })
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', organizationId)
        .where((eb) => {
          const guard = closeGuard(q, organizationId, workspaceId, actorUserId, before);
          return eb.and([
            eb.exists(guard.inState),
            eb.exists(guard.isAdmin),
            ...(max === null ? [] : [eb(workspaceCount(q, organizationId), '<', max)]),
          ]);
        }),
    ),
  ]);
  if ((results[1]?.changes ?? 0) > 0) return stamp;

  // 読んでから書くまでに、ワークスペースの状態が変わったか、呼んだ人が管理者でなくなった
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('workspaces')
        .select('workspaces.closed_at')
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', organizationId)
        .where('workspaces.deleted_at', 'is', null),
    ),
  );
  if (row === undefined) throw new ApiError(404, 'not_found');
  if (row.closed_at !== before) {
    throw new ApiError(409, change.action === 'close' ? 'workspace_closed' : 'conflict');
  }
  if (max !== null) await throwIfWorkspaceLimitReached(db, max);
  throw new ApiError(404, 'not_found');
}

export const workspaceCloseOperation = implement(workspaceClose, async ({ db, actor, workspace }) => {
  const closedAt = await writeClosedState(db, actor, workspace.workspaceId, { action: 'close' });
  return { workspace_id: workspace.workspaceId, closed_at: closedAt };
});

// 開き直すと、そのワークスペースの承諾待ちの招待の人が新しく人数に数えられる（閉じている間は数えない）。
// 新しく数えられる人（adding）が1人以上で、足すと上限を超えるときだけ断る。adding が 0 の開き直しは、
// 段階を下げて人数が上限を超えている組織でも通す。ちょうど上限に達する開き直しも通す。
// 人数は書く文の条件に入れない（招待の作成と同じ。数えてから書くまでの間に同時に増えた分は、超えるのを認める）
async function throwIfReopenExceedsLimit(
  db: OrganizationDb,
  tools: OrganizationTools,
  workspaceId: string,
): Promise<void> {
  const at = now();
  const [counted, invited, organization] = await Promise.all([
    seatHoldersOf(db, at),
    seatHoldersOfWorkspaceInvitations(db, workspaceId, at),
    tools.readOrganization(),
  ]);
  let adding = 0;
  for (const key of invited) if (!counted.has(key)) adding++;
  const used = counted.size;
  const limit = organization.memberLimit;
  if (adding >= 1 && used + adding > limit) {
    throw new ApiError(409, 'member_limit_reached', { used, limit, adding });
  }
}

export const workspaceReopenOperation = implement(
  workspaceReopen,
  async ({ db, actor, workspace, tools, organization }) => {
    const row = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces')
          .select('workspaces.closed_at')
          .where('workspaces.id', '=', workspace.workspaceId)
          .where('workspaces.organization_id', '=', db.organizationId)
          .where('workspaces.deleted_at', 'is', null),
      ),
    );
    if (row === undefined) throw new ApiError(404, 'not_found');
    // 開いているものは開き直せない。何も書かない
    if (row.closed_at === null) throw new ApiError(409, 'conflict');
    await throwIfReopenExceedsLimit(db, tools, workspace.workspaceId);
    const max = WORKSPACE_LIMITS[organization.kind];
    if (max !== null) await throwIfWorkspaceLimitReached(db, max);
    await writeClosedState(db, actor, workspace.workspaceId, { action: 'reopen', closedAt: row.closed_at }, max);
    return { workspace_id: workspace.workspaceId };
  },
);

export const workspaceDeleteOperation = implement(
  workspaceDelete,
  async ({ db, actor, workspace, input, attachmentStorage, tools }) => {
    if (!tools.workspaceDeleteEnabled()) throw new ApiError(404, 'not_found');
    const organizationId = db.organizationId;
    const workspaceId = workspace.workspaceId;
    const actorUserId = actorUserIdOf(actor);
    const at = now();
    const stamp = at.toISOString();

    const target = (from: Pick<QueryCreator<Tables>, 'selectFrom'>) =>
      from
        .selectFrom('workspaces')
        .where('workspaces.id', '=', workspaceId)
        .where('workspaces.organization_id', '=', organizationId)
        .where('workspaces.deleted_at', 'is', null)
        .where((eb) =>
          eb.exists(adminUsers(from, organizationId).select('users.id').where('users.id', '=', actorUserId)),
        );
    const deletable = (from: Pick<QueryCreator<Tables>, 'selectFrom'>) =>
      target(from)
        .select('workspaces.id')
        .where('workspaces.closed_at', 'is not', null)
        .where('workspaces.name', '=', input.confirm_name);

    // 組織の変更履歴に残す。ワークスペースへの参照は entity_id で持ち、削除後も組織の履歴から読める。
    const results = await db.batch([
      db.statement((q) =>
        q
          .insertInto('change_logs')
          .columns(changeLogColumns)
          .expression(
            q
              .selectNoFrom((eb) => [
                eb.val(uuidv7(at)).as('id'),
                eb.val(organizationId).as('organization_id'),
                eb.val(null).as('workspace_id'),
                eb.val(actorUserId).as('actor_user_id'),
                eb.val('workspace').as('entity_type'),
                eb.val(workspaceId).as('entity_id'),
                eb.val('delete').as('action'),
                eb
                  .val(JSON.stringify({ deleted_at: [null, stamp], name: [input.confirm_name, null] }))
                  .as('changes_json'),
                eb.val(stamp).as('created_at'),
              ])
              .where((eb) => eb.exists(deletable(q))),
          ),
      ),
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ deleted_at: stamp, updated_at: stamp })
          .where('workspaces.id', 'in', deletable(q)),
      ),
      // 対象が最後の所属だった人の画像だけを、削除の書き込みが通った場合に外す。
      db.statement((q) =>
        q
          .deleteFrom('user_avatars')
          .where('user_avatars.organization_id', '=', organizationId)
          .where('user_avatars.user_id', 'in', (eb) =>
            eb
              .selectFrom('memberships as departing')
              .select('departing.user_id')
              .where('departing.workspace_id', '=', workspaceId)
              .where('departing.left_at', 'is', null)
              .where((inner) =>
                inner.exists(cannotEnterOrganization(q, organizationId, inner.ref('departing.user_id'))),
              ),
          )
          .where(previousStatementChanged)
          .returning('object_key'),
      ),
    ]);
    if ((results[1]?.changes ?? 0) > 0) {
      await removeDepartedAvatarObjects(attachmentStorage, results[2], workspaceDelete.name);
      return { workspace_id: workspaceId };
    }

    const row = await db.first(db.statement((q) => target(q).select(['workspaces.closed_at', 'workspaces.name'])));
    if (row === undefined) throw new ApiError(404, 'not_found');
    if (row.closed_at === null) throw new ApiError(409, 'conflict', { reason: 'workspace_not_closed' });
    if (row.name !== input.confirm_name) throw new ApiError(409, 'conflict', { reason: 'workspace_name_mismatch' });
    throw new ApiError(409, 'conflict');
  },
);

// 命名ルールと次の番号を一緒に変える。読んだ両方の値を WHERE に含め、作成による加算とも競合を検出する。
export const workspaceSprintNamingUpdateOperation = implement(
  workspaceSprintNamingUpdate,
  async ({ db, actor, workspace, input }) => {
    const actorUserId = actorUserIdOf(actor);
    const organizationId = db.organizationId;
    const workspaceId = workspace.workspaceId;
    const next = { sprint_name_template: input.sprint_name_template, sprint_number_next: input.sprint_number_next };

    for (let attempt = 0; attempt < WORKSPACE_UPDATE_MAX_ATTEMPTS; attempt++) {
      const row = await db.first(
        db.statement((q) =>
          q
            .selectFrom('workspaces')
            .select(['sprint_name_template', 'sprint_number_next'])
            .where('id', '=', workspaceId)
            .where('organization_id', '=', organizationId),
        ),
      );
      if (row === undefined) throw new ApiError(404, 'not_found');
      const before = row;
      if (
        before.sprint_name_template === next.sprint_name_template &&
        before.sprint_number_next === next.sprint_number_next
      ) {
        await throwIfClosed(db, workspaceId);
        return next;
      }

      const at = now();
      const stamp = at.toISOString();
      const results = await db.batch([
        db.statement((q) =>
          q
            .updateTable('workspaces')
            .set({ ...next, updated_at: stamp })
            .where('id', '=', workspaceId)
            .where('organization_id', '=', organizationId)
            .where('closed_at', 'is', null)
            .where('sprint_name_template', 'is', before.sprint_name_template)
            .where('sprint_number_next', '=', before.sprint_number_next),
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
                  eb.val('workspace').as('entity_type'),
                  eb.val(workspaceId).as('entity_id'),
                  eb.val('update').as('action'),
                  // 変わった欄だけ、前後の値を残す（ルールは100字まで）。
                  eb
                    .val(
                      JSON.stringify({
                        ...(before.sprint_name_template === next.sprint_name_template
                          ? {}
                          : { sprint_name_template: [before.sprint_name_template, next.sprint_name_template] }),
                        ...(before.sprint_number_next === next.sprint_number_next
                          ? {}
                          : { sprint_number_next: [before.sprint_number_next, next.sprint_number_next] }),
                      }),
                    )
                    .as('changes_json'),
                  eb.val(stamp).as('created_at'),
                ])
                .where(previousStatementChanged),
            ),
        ),
      ]);
      if ((results[0]?.changes ?? 0) > 0) return next;
      await throwIfClosed(db, workspaceId);
    }
    throw new ApiError(409, 'conflict');
  },
);

export const workspaceIssuePrefixSetOperation = implement(
  workspaceIssuePrefixSet,
  async ({ db, actor, workspace, input }) => {
    const { organizationId, workspaceId } = workspace;
    const next = { issue_prefix: input.issue_prefix };
    const at = now();
    const stamp = at.toISOString();
    const actorUserId = actorUserIdOf(actor);

    const [updated] = await db.batch([
      db.statement((q) =>
        q
          .updateTable('workspaces')
          .set({ ...next, updated_at: stamp })
          .where('id', '=', workspaceId)
          .where('organization_id', '=', organizationId)
          .where('closed_at', 'is', null)
          .where('deleted_at', 'is', null)
          .where('issue_prefix', 'is', null)
          .where((eb) =>
            eb.not(
              eb.exists(
                q
                  .selectFrom('workspaces as existing')
                  .select('existing.id')
                  .where('existing.organization_id', '=', organizationId)
                  .where('existing.issue_prefix', '=', next.issue_prefix),
              ),
            ),
          )
          .returning('issue_prefix'),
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
                eb.val('workspace').as('entity_type'),
                eb.val(workspaceId).as('entity_id'),
                eb.val('update').as('action'),
                eb.val(JSON.stringify({ issue_prefix: [null, next.issue_prefix] })).as('changes_json'),
                eb.val(stamp).as('created_at'),
              ])
              .where(previousStatementChanged),
          ),
      ),
    ]);
    if (updated.rows.length !== 0) return next;

    const current = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces')
          .select(['issue_prefix', 'closed_at'])
          .where('id', '=', workspaceId)
          .where('organization_id', '=', organizationId)
          .where('deleted_at', 'is', null),
      ),
    );
    if (current === undefined) throw new ApiError(404, 'not_found');
    if (current.closed_at !== null) throw new ApiError(409, 'workspace_closed');
    if (current.issue_prefix === next.issue_prefix) return next;
    throw new ApiError(409, 'conflict', {
      reason: current.issue_prefix === null ? 'issue_prefix_taken' : 'issue_prefix_already_set',
    });
  },
);
