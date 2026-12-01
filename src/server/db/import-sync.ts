// 取り込みの同期（src/server/import/sync.ts）が使う文。接続と範囲の読み取り、取り込み（1件）の書き込み、接続の状態の書き込み。
// 組織の中の表だけを使い、共通の表とは結合しない（docs/data-model.md の「データベースの分け方」）。
// 組織は、接続のワークスペースを workspaces.organization_id で絞って確かめる
import { expressionBuilder, sql, type QueryCreator, type RawBuilder } from 'kysely';
import type { SourcePayload } from '../import/source-payload.ts';
import type { OrganizationTables } from './tables.ts';
import { sourcePayloadStatement } from './source-payload.ts';
import { previousStatementChanged } from './previous-statement.ts';
import type { ImportItem } from '../import/source.ts';
import type { Statement } from './entry.ts';
import type { OrganizationDb } from './entries.ts';

// 同期が読む接続。認証情報の列は暗号文のまま（復号は呼び出し側）
export type SyncConnection = {
  id: string;
  workspace_id: string;
  owner_user_id: string;
  provider: string;
  status: string;
  scope_mode: string;
  ignore_source_due: number;
  ignore_source_due_generation: number;
  settings_json: string;
  credential_ciphertext: string | null;
  credential_key_version: number | null;
  last_success_at: string | null;
  sync_state_json: string;
  // 1日1回の照合の続きの位置と、最後に終えた照合の始めの日時（docs/data-model.md の connections）
  reconcile_state_json: string;
  last_reconciled_at: string | null;
  consecutive_failures: number;
};

// 登録者が無効でなく、ワークスペースに今も所属している、という条件。離脱と無効化は接続を止める（operations/connection-departure.ts）が、
// 止める前に作られた行や止めた後に所属し直した人の接続を取り込まないための、二重の守りとして残す
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ownerIsActive(eb: any, q: any, ownerColumn: string, workspaceColumn: string) {
  return eb.and([
    eb.exists(
      q
        .selectFrom('users')
        .select('users.id')
        .whereRef('users.id', '=', ownerColumn)
        .where('users.disabled_at', 'is', null),
    ),
    eb.exists(
      q
        .selectFrom('memberships')
        .select('memberships.id')
        .whereRef('memberships.user_id', '=', ownerColumn)
        .whereRef('memberships.workspace_id', '=', workspaceColumn)
        .where('memberships.left_at', 'is', null),
    ),
  ]);
}

export type SyncScope = { source_id: string; source_name: string };

// 削除していない接続を、組織で絞って1件読む。ワークスペースが閉じていれば読まない（閉じたワークスペースは同期を飛ばす）
export async function readSyncConnection(
  db: OrganizationDb,
  workspaceId: string,
  connectionId: string,
): Promise<{ connection: SyncConnection; scopes: SyncScope[] } | undefined> {
  const connection = await db.first(
    db.statement((q) =>
      q
        .selectFrom('connections')
        .innerJoin('workspaces', 'workspaces.id', 'connections.workspace_id')
        .select([
          'connections.id',
          'connections.workspace_id',
          'connections.owner_user_id',
          'connections.provider',
          'connections.status',
          'connections.scope_mode',
          'connections.ignore_source_due',
          'connections.ignore_source_due_generation',
          'connections.settings_json',
          'connections.credential_ciphertext',
          'connections.credential_key_version',
          'connections.last_success_at',
          'connections.sync_state_json',
          'connections.reconcile_state_json',
          'connections.last_reconciled_at',
          'connections.consecutive_failures',
        ])
        .where('connections.id', '=', connectionId)
        .where('connections.workspace_id', '=', workspaceId)
        .where('connections.deleted_at', 'is', null)
        .where('workspaces.organization_id', '=', db.organizationId)
        .where('workspaces.closed_at', 'is', null)
        // 登録者が今もそのワークスペースにいて、無効にされていない（抜けた人や無効の人の認証情報で取り込まない）
        .where((eb) => ownerIsActive(eb, q, 'connections.owner_user_id', 'connections.workspace_id')),
    ),
  );
  if (connection === undefined) return undefined;
  const scopes = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('connection_scopes')
        .select(['connection_scopes.source_id', 'connection_scopes.source_name'])
        .where('connection_scopes.connection_id', '=', connectionId)
        .orderBy('connection_scopes.source_id'),
    ),
  );
  return { connection, scopes };
}

// 受信箱の末尾の並びの値。受信箱が空なら undefined。組織を確かめた接続のワークスペースの ID だけを渡す（readSyncConnection の後に呼ぶ）。
// 末尾を読んでから書くまでの間に別の取り込みが入ると並びの値が重なりうるが、並びは id で決まるので壊れない
export async function readInboxTailPosition(db: OrganizationDb, workspaceId: string): Promise<string | undefined> {
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('tasks')
        .select('tasks.position')
        .where('tasks.workspace_id', '=', workspaceId)
        .where('tasks.tray', '=', 'inbox')
        .where('tasks.deleted_at', 'is', null)
        .orderBy('tasks.position', 'desc')
        .orderBy('tasks.id', 'desc')
        .limit(1),
    ),
  );
  return row?.position;
}

// 組織を確かめた接続のワークスペースの ID だけを渡す。取り込み元の入れ物（source_container_id）から、結んだリポジトリの ID への表。ワークスペースのリポジトリは50件まで
export async function readRepositoriesByContainer(
  db: OrganizationDb,
  workspaceId: string,
  provider: string,
): Promise<Map<string, string>> {
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom('repositories')
        .select(['repositories.id', 'repositories.source_container_id'])
        .where('repositories.workspace_id', '=', workspaceId)
        .where('repositories.provider', '=', provider)
        .where('repositories.source_container_id', 'is not', null)
        .where('repositories.deleted_at', 'is', null)
        .orderBy('repositories.position')
        .orderBy('repositories.id'),
    ),
  );
  const found = new Map<string, string>();
  for (const row of rows) {
    // 同じ入れ物を指すリポジトリが複数あれば、並びの先頭を使う
    if (row.source_container_id !== null && !found.has(row.source_container_id)) {
      found.set(row.source_container_id, row.id);
    }
  }
  return found;
}

// 取り込む1件。値は呼び出し側が整えた後のもの（タイトルの整形、期日、結ぶリポジトリ、並びの値）
export type ImportedTask = {
  taskId: string;
  workspaceId: string;
  connectionId: string;
  provider: string;
  assigneeUserId: string;
  repositoryId: string | null;
  position: string;
  title: string;
  kind: 'issue' | 'pull_request' | 'review_request';
  sourceId: string;
  reviewerSourceId: string;
  reviewCycle?: string;
  credentialCiphertext?: string | null;
  credentialKeyVersion?: number | null;
  key: string;
  url: string;
  containerId: string;
  containerName: string;
  status: string;
  dueOn: string | null;
  updatedAt: string;
};

// 取り込み（1件）: tasks と task_sources を、1回の batch() で書く文の組を作る（docs/data-model.md の「書き込みの単位」）。
// batch() は件数 0 の文があっても後ろの文を書くので、どちらも自分の条件に前提を持つ。
//   - tasks は、接続が今も削除されず止まっておらず、ワークスペースが閉じておらず、同じ項目の task_sources が無いことが条件
//   - task_sources は、そのタスクの行があることが条件
// 同じ項目を同時に取り込むと、先に通った 1 つだけが tasks を書き、後の要求は 2 つの文とも 0 件になる
// （D1 の batch() はトランザクションで順に流れるので、後の要求の tasks の文は先の要求の task_sources を見る）
export function importTaskStatements(
  db: OrganizationDb,
  task: ImportedTask,
  at: string,
  payload?: SourcePayload,
): Statement<'organization'>[] {
  const insertTask = db.statement((q) =>
    q
      .insertInto('tasks')
      .columns([
        'id',
        'workspace_id',
        'is_imported',
        'tray',
        'title',
        'body_md',
        'link_url',
        'story_id',
        'category_id',
        'repository_id',
        'sprint_id',
        'column_id',
        'assignee_user_id',
        'points',
        'due_on',
        'today_on',
        'completed_at',
        'completed_by',
        'position',
        'column_position',
        'created_by',
        'created_at',
        'updated_at',
        'deleted_at',
      ])
      .expression(
        q
          .selectNoFrom((eb) => [
            eb.val(task.taskId).as('id'),
            eb.val(task.workspaceId).as('workspace_id'),
            eb.val(1).as('is_imported'),
            eb.val('inbox').as('tray'),
            eb.val(task.title).as('title'),
            eb.cast<string | null>(eb.val(null), 'text').as('body_md'),
            eb.cast<string | null>(eb.val(null), 'text').as('link_url'),
            eb.cast<string | null>(eb.val(null), 'text').as('story_id'),
            eb.cast<string | null>(eb.val(null), 'text').as('category_id'),
            // 読んだ後に削除されたリポジトリは結ばない
            eb
              .selectFrom('repositories')
              .select('repositories.id')
              .where('repositories.id', '=', task.repositoryId ?? '')
              .where('repositories.workspace_id', '=', task.workspaceId)
              .where('repositories.deleted_at', 'is', null)
              .as('repository_id'),
            eb.cast<string | null>(eb.val(null), 'text').as('sprint_id'),
            eb.cast<string | null>(eb.val(null), 'text').as('column_id'),
            eb.val(task.assigneeUserId).as('assignee_user_id'),
            eb.cast<number | null>(eb.val(null), 'integer').as('points'),
            eb.cast<string | null>(eb.val(null), 'text').as('due_on'),
            eb.cast<string | null>(eb.val(null), 'text').as('today_on'),
            eb.cast<string | null>(eb.val(null), 'text').as('completed_at'),
            eb.cast<string | null>(eb.val(null), 'text').as('completed_by'),
            eb.val(task.position).as('position'),
            eb.cast<string | null>(eb.val(null), 'text').as('column_position'),
            eb.cast<string | null>(eb.val(null), 'text').as('created_by'),
            eb.val(at).as('created_at'),
            eb.val(at).as('updated_at'),
            eb.cast<string | null>(eb.val(null), 'text').as('deleted_at'),
          ])
          .where((eb) =>
            eb.and([
              eb.exists(
                q
                  .selectFrom('connections')
                  .innerJoin('workspaces', 'workspaces.id', 'connections.workspace_id')
                  .select('connections.id')
                  .where('connections.id', '=', task.connectionId)
                  .$if(task.credentialCiphertext !== undefined, (qb) =>
                    qb
                      .where('connections.credential_ciphertext', 'is', task.credentialCiphertext ?? null)
                      .where('connections.credential_key_version', 'is', task.credentialKeyVersion ?? null),
                  )
                  .where('connections.workspace_id', '=', task.workspaceId)
                  .where('connections.deleted_at', 'is', null)
                  .where('connections.status', '!=', 'stopped')
                  .where('workspaces.organization_id', '=', db.organizationId)
                  .where('workspaces.closed_at', 'is', null)
                  .where((cb) => ownerIsActive(cb, q, 'connections.owner_user_id', 'connections.workspace_id')),
              ),
              eb.not(
                eb.exists(
                  q
                    .selectFrom('task_sources')
                    .select('task_sources.task_id')
                    .where('task_sources.workspace_id', '=', task.workspaceId)
                    .where('task_sources.provider', '=', task.provider)
                    .where('task_sources.source_kind', '=', task.kind)
                    .where('task_sources.source_id', '=', task.sourceId)
                    .where('task_sources.reviewer_source_id', '=', task.reviewerSourceId),
                ),
              ),
            ]),
          ),
      ),
  );

  const insertSource = db.statement((q) =>
    q
      .insertInto('task_sources')
      .columns([
        'task_id',
        'workspace_id',
        'connection_id',
        'provider',
        'source_kind',
        'source_id',
        'reviewer_source_id',
        'review_cycle',
        'source_key',
        'source_url',
        'source_container_id',
        'source_container_name',
        'source_status',
        'source_due_on',
        'source_updated_at',
        'is_source_done',
        'missing_since_at',
        'last_seen_at',
        'created_at',
        'updated_at',
      ])
      .expression(
        q
          .selectNoFrom((eb) => [
            eb.val(task.taskId).as('task_id'),
            eb.val(task.workspaceId).as('workspace_id'),
            eb.val(task.connectionId).as('connection_id'),
            eb.val(task.provider).as('provider'),
            eb.val(task.kind).as('source_kind'),
            eb.val(task.sourceId).as('source_id'),
            eb.val(task.reviewerSourceId).as('reviewer_source_id'),
            eb.cast<string | null>(eb.val(task.reviewCycle ?? null), 'text').as('review_cycle'),
            eb.val(task.key).as('source_key'),
            eb.val(task.url).as('source_url'),
            eb.val(task.containerId).as('source_container_id'),
            eb.val(task.containerName).as('source_container_name'),
            eb.val(task.status).as('source_status'),
            effectiveSourceDue(sql<string>`${task.connectionId}`, task.workspaceId, task.dueOn).as('source_due_on'),
            eb.val(task.updatedAt).as('source_updated_at'),
            eb.val(0).as('is_source_done'),
            eb.cast<string | null>(eb.val(null), 'text').as('missing_since_at'),
            eb.val(at).as('last_seen_at'),
            eb.val(at).as('created_at'),
            eb.val(at).as('updated_at'),
          ])
          .where((eb) =>
            eb.exists(
              q
                .selectFrom('tasks')
                .select('tasks.id')
                .where('tasks.id', '=', task.taskId)
                .where('tasks.workspace_id', '=', task.workspaceId)
                .where('tasks.is_imported', '=', 1),
            ),
          ),
      ),
  );

  const statements = [insertTask, insertSource];
  if (payload)
    statements.push(sourcePayloadStatement(db, task.workspaceId, task.taskId, payload, at, previousStatementChanged));
  if (task.reviewCycle !== undefined)
    statements.push(reviewCycleStatement(db, task.taskId, task.workspaceId, task.reviewCycle, at));
  return statements;
}

// 取り込み済みの1件に、取り込み元が持つ属性（タイトル、状態、期限、URL、完了の印）だけを書き戻す。値は呼び出し側が整えた後のもの（期限だけは、書く文が持ち主の接続の ignore_source_due で空にする）
export type ImportedUpdate = {
  workspaceId: string;
  connectionId: string;
  provider: string;
  credentialCiphertext: string | null;
  credentialKeyVersion: number | null;
  kind: 'issue' | 'pull_request';
  sourceId: string;
  title: string;
  url: string;
  status: string;
  dueOn: string | null;
  isDone: boolean;
  updatedAt: string;
};

function matchingSource(q: QueryCreator<OrganizationTables>, update: ImportedUpdate) {
  return q
    .selectFrom('task_sources')
    .where('task_sources.workspace_id', '=', update.workspaceId)
    .where('task_sources.provider', '=', update.provider)
    .where('task_sources.source_kind', '=', update.kind)
    .where('task_sources.source_id', '=', update.sourceId)
    .where('task_sources.reviewer_source_id', '=', '')
    .where('task_sources.source_updated_at', '<=', update.updatedAt);
}

function sourceChanged(update: ImportedUpdate) {
  const eb = expressionBuilder<OrganizationTables, 'task_sources'>();
  return eb.or([
    eb('task_sources.source_updated_at', '<', update.updatedAt),
    eb('task_sources.source_url', '!=', update.url),
    eb('task_sources.source_status', '!=', update.status),
    eb(
      'task_sources.source_due_on',
      'is not',
      effectiveSourceDue(sql<string>`task_sources.connection_id`, update.workspaceId, update.dueOn),
    ),
    eb('task_sources.is_source_done', '!=', update.isDone ? 1 : 0),
    eb('task_sources.missing_since_at', 'is not', null),
  ]);
}

// 取り込み済みの1件の更新（docs/data-model.md の「書き込みの単位」）: tasks のタイトルと task_sources の取り込み元の属性だけを、1回の batch() で書く文の組を作る。
// 列、スプリント、親、ポイント、期日、担当、リポジトリ、完了は書かない。変更の履歴（change_logs）も書かない。
// 完了の印（is_source_done）は付け外しだけで、タスクの完了には触れない。
// どちらの文も、同じ項目の task_sources の行があり、その source_updated_at が取り込み元の更新日時以前（古い頁で新しい値を戻さない）ことを条件にする。task_sources の文は加えて、値がどれか変わるときだけ書く。
// 応答の文は属性の更新前に置き、値が変わる行を選ぶ。タスクの文は task_sources の更新前の値を見る。
export function updateImportedStatements(
  db: OrganizationDb,
  update: ImportedUpdate,
  at: string,
  payload?: SourcePayload,
): Statement<'organization'>[] {
  const updateTask = db.statement((q) =>
    q
      .updateTable('tasks')
      .set({ title: update.title, updated_at: at })
      .where('tasks.workspace_id', '=', update.workspaceId)
      .where('tasks.is_imported', '=', 1)
      .where('tasks.deleted_at', 'is', null)
      .where('tasks.title', '!=', update.title)
      // 項目の一意のキー（task_sources の一意の索引）で1行に絞ってから tasks を引く（ワークスペースのタスクを全件なめない）
      .where('tasks.id', '=', matchingSource(q, update).select('task_sources.task_id'))
      .where((eb) => activeConnectionExists(db, q, eb, update)),
  );
  const updateSource = db.statement((q) =>
    q
      .updateTable('task_sources')
      .set({
        source_url: update.url,
        source_status: update.status,
        source_due_on: effectiveSourceDue(sql<string>`task_sources.connection_id`, update.workspaceId, update.dueOn),
        is_source_done: update.isDone ? 1 : 0,
        source_updated_at: update.updatedAt,
        // 取り込み元で値を読めた項目は、見つからない印を外す（完了した項目は照合の対象外なので、ここで外さないと残り続ける）
        missing_since_at: null,
        last_seen_at: at,
        updated_at: at,
      })
      .where('task_sources.workspace_id', '=', update.workspaceId)
      .where('task_sources.provider', '=', update.provider)
      .where('task_sources.source_kind', '=', update.kind)
      .where('task_sources.source_id', '=', update.sourceId)
      .where('task_sources.reviewer_source_id', '=', '')
      .where('task_sources.source_updated_at', '<=', update.updatedAt)
      // 見つからない印が付いた項目は、属性が同じでも印を外す。
      .where(sourceChanged(update))
      .where((eb) =>
        eb.and([
          eb.exists(
            q
              .selectFrom('tasks')
              .select('tasks.id')
              .where(sql<boolean>`tasks.id = task_sources.task_id`)
              .where('tasks.workspace_id', '=', update.workspaceId)
              .where('tasks.is_imported', '=', 1)
              .where('tasks.deleted_at', 'is', null),
          ),
          activeConnectionExists(db, q, eb, update),
        ]),
      ),
  );
  if (!payload) return [updateTask, updateSource];
  // タイトルまたは取り込み元の属性が変わるタスクを、属性の更新前に同じ条件で選ぶ。
  const savePayload = sourcePayloadStatement(
    db,
    update.workspaceId,
    (q) =>
      matchingSource(q, update)
        .innerJoin('tasks as imported', 'imported.id', 'task_sources.task_id')
        .select('task_sources.task_id')
        .where('imported.workspace_id', '=', update.workspaceId)
        .where('imported.is_imported', '=', 1)
        .where('imported.deleted_at', 'is', null)
        .where((eb) => eb.or([eb('imported.title', '!=', update.title), sourceChanged(update)]))
        .where((eb) => activeConnectionExists(db, q, eb, update)),
    payload,
    at,
  );
  return [savePayload, updateTask, updateSource];
}

// 書く期限。行の持ち主の接続の今の ignore_source_due が 1 なら、同期が読んだ値に依らず空にする（同期の途中で無視に変えられても、保存が空にした期限を書き戻さない。
// 同じ項目を別の接続が拾っても、持ち主の接続の設定で決める。持ち主が削除済みや停止中でも、その設定を使う）。owner は行の持ち主の接続の ID の式。CAST は、束縛した null と文字列を CASE の結果の型 text にそろえるため
function effectiveSourceDue(owner: RawBuilder<string>, workspaceId: string, dueOn: string | null) {
  return sql<
    string | null
  >`CASE WHEN EXISTS (SELECT 1 FROM connections WHERE connections.id = ${owner} AND connections.workspace_id = ${workspaceId} AND connections.ignore_source_due = 1) THEN NULL ELSE CAST(${dueOn} AS TEXT) END`;
}

// 接続が今も削除されず止まっておらず、認証情報が読んだときのままで、ワークスペースが閉じておらず、登録者が今もいる、という条件
function activeConnectionExists(
  db: OrganizationDb,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  eb: any,
  update: Pick<ImportedUpdate, 'workspaceId' | 'connectionId' | 'credentialCiphertext' | 'credentialKeyVersion'>,
) {
  return eb.exists(
    q
      .selectFrom('connections')
      .innerJoin('workspaces', 'workspaces.id', 'connections.workspace_id')
      .select('connections.id')
      .where('connections.id', '=', update.connectionId)
      .where('connections.credential_ciphertext', 'is', update.credentialCiphertext)
      .where('connections.credential_key_version', 'is', update.credentialKeyVersion)
      .where('connections.workspace_id', '=', update.workspaceId)
      .where('connections.deleted_at', 'is', null)
      .where('connections.status', '!=', 'stopped')
      .where('workspaces.organization_id', '=', db.organizationId)
      .where('workspaces.closed_at', 'is', null)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .where((cb: any) => ownerIsActive(cb, q, 'connections.owner_user_id', 'connections.workspace_id')),
  );
}

// 照合（取り込み済みの項目を不変の ID で確かめ、「取り込み元で見つからない」の印を付け外す）の結果を、取り込み済みの1件に書く。
// confirmed: 取り込み元で確かめられた。印を外し、最後に確認できた日時（last_seen_at）を進める。
// missing: 取り込み元で恒久的に取れなかった。印が無ければ今の日時で付ける（付いていれば最初の日時を残し、last_seen_at は動かさない）。
// 行は接続の ID とタスクの ID で絞り、接続が今も削除されず止まっていないこと、認証情報が読んだときのままであること、
// ワークスペースが閉じていないこと、タスクが取り込んだもので削除されていないことを条件にする（更新の文と同じ）
export function reconcileMarkStatement(
  db: OrganizationDb,
  target: Pick<ImportedUpdate, 'workspaceId' | 'connectionId' | 'credentialCiphertext' | 'credentialKeyVersion'> & {
    taskId: string;
  },
  result: 'confirmed' | 'missing',
  at: string,
): Statement<'organization'> {
  return db.statement((q) =>
    q
      .updateTable('task_sources')
      .$if(result === 'confirmed', (qb) => qb.set({ missing_since_at: null, last_seen_at: at }))
      .$if(result === 'missing', (qb) =>
        qb.set({ missing_since_at: sql<string>`COALESCE(task_sources.missing_since_at, ${at})` }),
      )
      .where('task_sources.task_id', '=', target.taskId)
      .where('task_sources.connection_id', '=', target.connectionId)
      .where('task_sources.workspace_id', '=', target.workspaceId)
      .where((eb) =>
        eb.and([
          eb.exists(
            q
              .selectFrom('tasks')
              .select('tasks.id')
              .where(sql<boolean>`tasks.id = task_sources.task_id`)
              .where('tasks.workspace_id', '=', target.workspaceId)
              .where('tasks.is_imported', '=', 1)
              .where('tasks.deleted_at', 'is', null),
          ),
          activeConnectionExists(db, q, eb, target),
        ]),
      ),
  );
}

// 照合の続きの位置を接続に書く（reconciledAt があれば、照合を終えた印として last_reconciled_at も書く）。
// 同期の結果（syncOutcomeStatement）とは別の文にして、発見の走査が失敗した回でも照合の位置を残す。条件は同期の結果の文と同じ
export function reconcileStateStatement(
  db: OrganizationDb,
  connection: { id: string; workspaceId: string; credential: string | null; keyVersion: number | null },
  state: { stateJson: string; reconciledAt?: string },
  at: string,
): Statement<'organization'> {
  return db.statement((q) =>
    q
      .updateTable('connections')
      .set({
        reconcile_state_json: state.stateJson,
        ...(state.reconciledAt === undefined ? {} : { last_reconciled_at: state.reconciledAt }),
        updated_at: at,
      })
      .where('connections.id', '=', connection.id)
      .where('connections.credential_ciphertext', 'is', connection.credential)
      .where('connections.credential_key_version', 'is', connection.keyVersion)
      .where('connections.workspace_id', '=', connection.workspaceId)
      .where('connections.deleted_at', 'is', null)
      .where('connections.status', '!=', 'stopped')
      .where((eb) =>
        eb.exists(
          q
            .selectFrom('workspaces')
            .select('workspaces.id')
            .where('workspaces.id', '=', connection.workspaceId)
            .where('workspaces.organization_id', '=', db.organizationId)
            .where('workspaces.closed_at', 'is', null)
            .where('workspaces.deleted_at', 'is', null),
        ),
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .where((eb: any) => ownerIsActive(eb, q, 'connections.owner_user_id', 'connections.workspace_id')),
  );
}

// 同期の結果として接続に書く値。成功は続きの位置（なければ空の状態）まで、失敗は種別ごと
export type SyncOutcome =
  | { kind: 'success'; syncStateJson: string; lastSuccessAt?: string }
  | { kind: 'progress'; syncStateJson: string }
  | { kind: 'auth_failed'; message: string; syncStateJson?: string }
  | { kind: 'error'; message: string; syncStateJson?: string };

// 接続の状態を1文で書く。接続が今も削除されておらず、止まっておらず、ワークスペースが開いていることが条件
// （同期の最中に止められた接続、削除された接続、閉じられたワークスペースの接続を書き換えない）。ほかの失敗の回数は、読み直さず SQL の中で足す
export function syncOutcomeStatement(
  db: OrganizationDb,
  connection: {
    id: string;
    workspaceId: string;
    credential?: string | null;
    keyVersion?: number | null;
    // 同期が読んだ ignore_source_due_generation（下の saved の説明）
    ignoreSourceDueGeneration: number;
  },
  outcome: SyncOutcome,
  at: string,
): Statement<'organization'> {
  return db.statement((q) => {
    const base = q.updateTable('connections');
    // 世代は必須（渡し忘れると、保存が置いた印の保護が黙って外れる）。期限の無視を変える保存のたびに世代が進む。
    // 終わるときに今の世代と違えば、保存が置いた印を上書きせず、次の同期が全部を読むよう最後の成功と続きを空にする（値の比較では、0→1→0 の往復を見逃す）
    const saved = sql<boolean>`connections.ignore_source_due_generation <> ${connection.ignoreSourceDueGeneration}`;
    // 状態の書き込み。値を書かない失敗でも、保存があれば保存が置いた空の状態のままにする
    const stateOf = (written: string | undefined) => ({
      sync_state_json: sql<string>`CASE WHEN ${saved} THEN '{}' ELSE ${
        written === undefined ? sql`connections.sync_state_json` : sql`CAST(${written} AS TEXT)`
      } END`,
    });
    // 最後の成功。保存があれば空にする。成功以外は、保存が無ければ触らない
    const successOf = (written?: string) => ({
      last_success_at: sql<string | null>`CASE WHEN ${saved} THEN NULL ELSE ${
        written === undefined ? sql`connections.last_success_at` : sql`CAST(${written} AS TEXT)`
      } END`,
    });
    const set =
      outcome.kind === 'progress'
        ? base.set({ ...stateOf(outcome.syncStateJson), ...successOf(), updated_at: at })
        : outcome.kind === 'success'
          ? base.set({
              status: 'active',
              stopped_reason: null,
              ...stateOf(outcome.syncStateJson),
              ...successOf(outcome.lastSuccessAt ?? at),
              consecutive_failures: 0,
              last_error_message: null,
              last_error_at: null,
              updated_at: at,
            })
          : outcome.kind === 'auth_failed'
            ? base.set({
                status: 'stopped',
                stopped_reason: 'auth_failed',
                ...stateOf(outcome.syncStateJson),
                ...successOf(),
                last_error_message: outcome.message,
                last_error_at: at,
                updated_at: at,
              })
            : base.set((eb) => ({
                status: 'error',
                ...stateOf(outcome.syncStateJson),
                ...successOf(),
                consecutive_failures: eb('connections.consecutive_failures', '+', 1),
                last_error_message: outcome.message,
                last_error_at: at,
                updated_at: at,
              }));
    return set
      .where('connections.id', '=', connection.id)
      .$if(connection.credential !== undefined, (qb) =>
        qb
          .where('connections.credential_ciphertext', 'is', connection.credential ?? null)
          .where('connections.credential_key_version', 'is', connection.keyVersion ?? null),
      )
      .where('connections.workspace_id', '=', connection.workspaceId)
      .where('connections.deleted_at', 'is', null)
      .where('connections.status', '!=', 'stopped')
      .where((eb) =>
        eb.exists(
          q
            .selectFrom('workspaces')
            .select('workspaces.id')
            .where('workspaces.id', '=', connection.workspaceId)
            .where('workspaces.organization_id', '=', db.organizationId)
            .where('workspaces.closed_at', 'is', null)
            .where('workspaces.deleted_at', 'is', null),
        ),
      );
  });
}

// target の順次照合。最後に読んだ task_id から続け、全走査の欠落では何も変えない。
export async function readReviewTarget(db: OrganizationDb, connection: SyncConnection, scopeId: string, after: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('task_sources as s')
        .innerJoin('tasks as t', 't.id', 's.task_id')
        .innerJoin('workspaces as w', 'w.id', 's.workspace_id')
        .select([
          's.task_id',
          's.source_id',
          's.source_key',
          's.reviewer_source_id',
          's.review_cycle',
          's.review_revision',
          's.is_source_done',
          's.source_updated_at',
          's.updated_at',
        ])
        .where('s.workspace_id', '=', connection.workspace_id)
        .where('t.workspace_id', '=', connection.workspace_id)
        .where('w.organization_id', '=', db.organizationId)
        .where('w.closed_at', 'is', null)
        .where('s.connection_id', '=', connection.id)
        .where('s.provider', '=', connection.provider)
        .where('s.source_kind', '=', 'review_request')
        .where('s.source_container_id', '=', scopeId)
        .where('t.deleted_at', 'is', null)
        .where('s.task_id', '>', after)
        .orderBy('s.task_id')
        .limit(1),
    ),
  );
}
// 取り込み済みの Issue と PR を、不変の ID で取りに行くための1件を、task_id の順に読む（#1543）。after より後の最初の1件。
// 完了の印が付いていない（まだ追う）項目だけを、この接続が取り込んだもので読む。担当では絞らない（担当が外れても追うため）が、入れ物は今の範囲の中のものに限る。
// 組織は、ワークスペースを workspaces.organization_id で確かめる
export async function readKnownTarget(db: OrganizationDb, connection: SyncConnection, after: string) {
  return db.first(
    db.statement((q) =>
      q
        .selectFrom('task_sources as s')
        .innerJoin('tasks as t', 't.id', 's.task_id')
        .innerJoin('workspaces as w', 'w.id', 's.workspace_id')
        .select([
          's.task_id',
          's.source_kind',
          's.source_id',
          's.source_key',
          's.source_container_id',
          's.source_container_name',
        ])
        .where('s.workspace_id', '=', connection.workspace_id)
        .where('t.workspace_id', '=', connection.workspace_id)
        .where('w.organization_id', '=', db.organizationId)
        .where('w.closed_at', 'is', null)
        .where('s.connection_id', '=', connection.id)
        .where('s.provider', '=', connection.provider)
        .where('s.source_kind', 'in', ['issue', 'pull_request'])
        .where('s.reviewer_source_id', '=', '')
        .where('s.is_source_done', '=', 0)
        .where('t.deleted_at', 'is', null)
        .where('s.task_id', '>', after)
        // 今の範囲の中の入れ物で取り込んだ項目に限る（範囲から外したリポジトリの内容を取り続けない。移した項目は、入れ物が今も範囲の中なら追う）
        .where((eb) => {
          const scoped = eb.exists(
            eb
              .selectFrom('connection_scopes as cs')
              .select('cs.source_id')
              .whereRef('cs.connection_id', '=', 's.connection_id')
              .whereRef('cs.source_id', '=', 's.source_container_id'),
          );
          return connection.scope_mode === 'exclude' ? eb.not(scoped) : scoped;
        })
        .orderBy('s.task_id')
        .limit(1),
    ),
  );
}
export type KnownTarget = NonNullable<Awaited<ReturnType<typeof readKnownTarget>>>;

export type ReviewTarget = NonNullable<Awaited<ReturnType<typeof readReviewTarget>>>;

// target で確かめた項目だけを書く。CAS と回の記録で並行・遅着の再復帰を防ぐ。
export function reviewUpdateStatements(
  db: OrganizationDb,
  connection: SyncConnection,
  target: ReviewTarget,
  item: ImportItem,
  position: string,
  at: string,
  payload?: SourcePayload,
): Statement<'organization'>[] {
  const newCycle = target.review_cycle !== item.reviewCycle;
  const reopen = newCycle && target.review_cycle !== null;
  const claimable = (q: QueryCreator<OrganizationTables>) =>
    q
      .selectFrom('task_sources')
      .select('task_sources.task_id')
      .where('task_sources.task_id', '=', target.task_id)
      .where('workspace_id', '=', connection.workspace_id)
      .where('connection_id', '=', connection.id)
      .where('provider', '=', connection.provider)
      .where('source_kind', '=', 'review_request')
      .where('source_id', '=', item.sourceId)
      .where('reviewer_source_id', '=', item.reviewerSourceId)
      .where('review_cycle', 'is', target.review_cycle)
      .where('review_revision', '=', target.review_revision)
      .where('updated_at', '=', target.updated_at)
      .where('source_updated_at', '<=', new Date(item.updatedAt).toISOString())
      .$if(newCycle, (qb) =>
        qb.where((eb) =>
          eb.not(
            eb.exists(
              q
                .selectFrom('review_request_cycles')
                .select('task_id')
                .where('task_id', '=', target.task_id)
                .where('review_cycle', '=', item.reviewCycle!),
            ),
          ),
        ),
      )
      .where((eb) =>
        eb.exists(
          q
            .selectFrom('connections as c')
            .innerJoin('workspaces as w', 'w.id', 'c.workspace_id')
            .select('c.id')
            .where('c.id', '=', connection.id)
            .where('c.workspace_id', '=', connection.workspace_id)
            .where('w.organization_id', '=', db.organizationId)
            .where('w.closed_at', 'is', null)
            .where('c.deleted_at', 'is', null)
            .where('c.status', '!=', 'stopped')
            .where('c.credential_ciphertext', 'is', connection.credential_ciphertext)
            .where('c.credential_key_version', 'is', connection.credential_key_version)
            .where((cb) => ownerIsActive(cb, q, 'c.owner_user_id', 'c.workspace_id')),
        ),
      )
      .where((eb) =>
        eb.exists(
          q
            .selectFrom('tasks')
            .select('id')
            .where('id', '=', target.task_id)
            .where('workspace_id', '=', connection.workspace_id)
            .where('deleted_at', 'is', null),
        ),
      );
  const claim = db.statement((q) =>
    q
      .updateTable('task_sources')
      .set((eb) => ({
        review_revision: eb('review_revision', '+', 1),
        ...(reopen ? { last_received_at: at } : {}),
        review_cycle: item.reviewCycle!,
        is_source_done: item.isDone ? 1 : 0,
        source_updated_at: new Date(item.updatedAt).toISOString(),
        last_seen_at: at,
        updated_at: at,
      }))
      .where('task_id', '=', claimable(q)),
  );
  // claim の直後だけが tasks を変える。完了印ではタスクを自動完了にしない。
  const changed =
    newCycle ||
    Number(target.is_source_done) !== Number(item.isDone) ||
    target.source_updated_at < new Date(item.updatedAt).toISOString();
  const statements: Statement<'organization'>[] =
    payload && changed ? [sourcePayloadStatement(db, connection.workspace_id, claimable, payload, at), claim] : [claim];
  if (reopen) {
    statements.push(
      db.statement((q) =>
        q
          .updateTable('tasks')
          .set({
            tray: 'inbox',
            completed_at: null,
            completed_by: null,
            sprint_id: null,
            column_id: null,
            column_position: null,
            story_id: null,
            today_on: null,
            position,
            updated_at: at,
          })
          .where('id', '=', target.task_id)
          .where('workspace_id', '=', connection.workspace_id)
          .where('deleted_at', 'is', null)
          .where(previousStatementChanged),
      ),
    );
    statements.push(
      db.statement((q) =>
        q
          .updateTable('sprint_entries')
          .set({ ended_at: at, outcome: 'removed' })
          .where('workspace_id', '=', connection.workspace_id)
          .where('task_id', '=', target.task_id)
          .where('ended_at', 'is', null)
          .where(previousStatementChanged),
      ),
    );
  }
  // 過去の回を記録しておく。completions には触れない。
  statements.push(reviewCycleStatement(db, target.task_id, connection.workspace_id, item.reviewCycle!, at));
  return statements;
}

function reviewCycleStatement(db: OrganizationDb, taskId: string, workspaceId: string, cycle: string, at: string) {
  return db.statement((q) =>
    q
      .insertInto('review_request_cycles')
      .columns(['task_id', 'review_cycle', 'completion_id', 'created_at'])
      .expression(
        q
          .selectNoFrom((eb) => [
            eb.val(taskId).as('task_id'),
            eb.val(cycle).as('review_cycle'),
            eb.cast<string | null>(eb.val(null), 'text').as('completion_id'),
            eb.val(at).as('created_at'),
          ])
          .where((eb) =>
            eb.exists(
              q
                .selectFrom('task_sources')
                .innerJoin('workspaces', 'workspaces.id', 'task_sources.workspace_id')
                .select('task_id')
                .where('task_id', '=', taskId)
                .where('workspace_id', '=', workspaceId)
                .where('workspaces.organization_id', '=', db.organizationId)
                .where('review_cycle', '=', cycle)
                .where('workspaces.deleted_at', 'is', null),
            ),
          ),
      )
      .onConflict((oc) => oc.columns(['task_id', 'review_cycle']).doNothing()),
  );
}
