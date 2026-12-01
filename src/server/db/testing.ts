// テストだけが使う口。test/ からだけ import する。src/、scripts/、e2e/ から import すると ESLint が落とす（eslint.config.db-entry.js）。
// Worker は src/server/index.ts から辿るので、ここは束に入らない。
// 組織を確かめた結果を確かめずに作る口と、表の照合に要る値（列の定数と、DB のカタログ）を出す
import { sql } from 'kysely';
import {
  adminCountsStatement,
  adminStatusesIn,
  claimPendingLoginIn,
  hasLoginAccessIn,
  invitationsStatement,
  linkLoginToAccountIn,
  linkUserStatement,
  listAccountOrganizationsIn,
  membershipsStatement,
  organizationUsageIn,
  usageCountsStatements,
  pendingInvitationStatement,
  pendingUserStatement,
  usersStatement,
  waitingUserStatement,
  type ClaimInput,
} from './cross-organization.ts';
import { commonDb, crossOrganizationEntries, entriesOf } from './entries.ts';
import { reassignOrganizationAdmin, type AdminReassignment } from './operator-reassign-admin.ts';
import { seatInvitationsStatement, seatUsersStatement } from './seats.ts';
import type { LoginId } from './enter-organization.ts';
import { compiledQueryOf, type Scope, type Statement } from './entry.ts';
import { explainQueryPlan } from './send.ts';
import { allOrganizationDatabases, commonDatabase } from './select-database.ts';
import { issueVerifiedOrganization, type VerifiedOrganization } from './verify-organization.ts';

export type { ColumnSpec } from './column-spec.ts';
export { commonTableColumns, organizationTableColumns } from './tables.ts';
export { sourcePayloadStatement as sourcePayloadStatementForTest } from './source-payload.ts';

export function verifiedOrganizationForTest(organizationId: string): VerifiedOrganization {
  return issueVerifiedOrganization(organizationId);
}

// 文が組み立てた SQL と束縛する値
export { compiledQueryOf as compiledQueryForTest };

// D1 の呼び出しに割り込む口。テストが、並行した処理の実行の順を固定したり、書き込みを失敗させたりするのに使う。
// env の取り出しの Proxy で DB を包むので、入口（commonDb、orgDb）はそのまま包まれた D1 に問い合わせる。
//   afterQuery: 問い合わせ（rows、first、run）が答えを返した直後にSQLと読み書きした行数を渡す。その間、結果は呼び出し元に返らない
//   beforeBatch: batch() を送る前に、文の SQL と束縛値を渡して呼ぶ。投げると、batch() は何も書かずに失敗する
//   afterBatch: batch() が書き終えた直後に、文の SQL の並びを渡して呼ぶ。投げると、書き込みはコミットされたまま、呼び出し元には失敗が返る
//     （応答だけが失敗した場合）。別の処理を割り込ませて、書いた直後の状態を変えるのにも使う
type BoundQuery = { sql: string; parameters: readonly unknown[] };

export type D1Hooks = {
  afterQuery?: (sql: string, meta: Pick<D1Meta, 'rows_read' | 'rows_written'>) => Promise<void>;
  beforeBatch?: (sqls: readonly string[], queries: readonly BoundQuery[]) => void;
  afterBatch?: (sqls: readonly string[]) => Promise<void> | void;
};

export function envWithD1Hooks(base: Env, hooks: D1Hooks): Env {
  // batch() には包む前の文を渡す（D1 の本物の文でないと受け取らない）
  const rawOf = new WeakMap<object, D1PreparedStatement>();
  const queryOf = new WeakMap<object, BoundQuery>();

  const wrapBound = (bound: D1PreparedStatement, query: BoundQuery): D1PreparedStatement => {
    const wrapped = new Proxy(bound, {
      get(target, name) {
        if (name === 'all') {
          return async (...args: []) => {
            const result = await target.all(...args);
            await hooks.afterQuery?.(query.sql, result.meta);
            return result;
          };
        }
        const member = Reflect.get(target, name);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });
    rawOf.set(wrapped, bound);
    queryOf.set(wrapped, query);
    return wrapped;
  };

  const wrapStatement = (statement: D1PreparedStatement, text: string) =>
    new Proxy(statement, {
      get(target, name) {
        if (name === 'bind')
          return (...values: unknown[]) => wrapBound(target.bind(...values), { sql: text, parameters: values });
        const member = Reflect.get(target, name);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });

  const wrapDatabase = (database: D1Database) =>
    new Proxy(database, {
      get(target, name) {
        const member = Reflect.get(target, name);
        if (name === 'prepare') return (text: string) => wrapStatement(target.prepare(text), text);
        if (name === 'batch') {
          return async (statements: D1PreparedStatement[]) => {
            const queries = statements.map((statement) => queryOf.get(statement) ?? { sql: '', parameters: [] });
            const sqls = queries.map(({ sql }) => sql);
            hooks.beforeBatch?.(sqls, queries);
            const results = await target.batch(statements.map((statement) => rawOf.get(statement) ?? statement));
            await hooks.afterBatch?.(sqls);
            return results;
          };
        }
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });

  return new Proxy(base, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      return prop === 'DB' ? wrapDatabase(value as D1Database) : value;
    },
  });
}

// D1 の形のうち、組織をまたいで読み書きする関数が使う部分（prepare、bind、all、batch）。
// 組織の中の DB を複数にした場合のテストが、作り物を渡す。bind が返す文は、batch() にそのまま渡る
type FakeResult = { results: unknown[]; meta: { changes: number } };
export type FakeStatement = { all(): Promise<FakeResult> };
export type FakeDatabase = {
  prepare(text: string): { bind(...values: unknown[]): FakeStatement };
  batch(statements: FakeStatement[]): Promise<FakeResult[]>;
};

// 組織の中の DB を、本物の1つと作り物の追加分にした入口の一覧。本番の関数の署名は広げない
function entriesWith(env: Env, extraDatabases: readonly FakeDatabase[]) {
  // 型の穴はここだけ。作り物は、送る側（send.ts）が呼ぶ prepare、bind、all、batch しか持たない
  const extras = extraDatabases as unknown as D1Database[];
  return entriesOf([...allOrganizationDatabases(env), ...extras]);
}

export function listAccountOrganizationsForTest(
  env: Env,
  account: { accountId: string; logins: readonly LoginId[] },
  extraDatabases: readonly FakeDatabase[],
) {
  return listAccountOrganizationsIn(env, account, entriesWith(env, extraDatabases));
}

// ログインのときの判定（アカウントに結ばれる前の行も数える。初めてのログインはアカウントが無い）
export function hasLoginAccessForTest(
  env: Env,
  who: { accountId: string | undefined; logins: readonly LoginId[] },
  extraDatabases: readonly FakeDatabase[],
) {
  return hasLoginAccessIn(env, who, entriesWith(env, extraDatabases));
}

export function linkLoginToAccountForTest(
  env: Env,
  accountId: string,
  login: LoginId,
  now: Date,
  extraDatabases: readonly FakeDatabase[],
) {
  return linkLoginToAccountIn(env, accountId, login, now, entriesWith(env, extraDatabases));
}

// 運用者の管理者の指名し直し（運用者の道具だけが import できる関数）を、競合の割り込みと返す値の確認のために直に呼ぶ
export function reassignOrganizationAdminForTest(env: Env, organizationId: string, input: AdminReassignment) {
  return reassignOrganizationAdmin(env, organizationId, input);
}

// 運用者の一覧の管理者の状態を、組織の中の DB が複数あるときに確かめる
export function adminStatusesForTest(
  env: Env,
  organizationIds: readonly string[],
  extraDatabases: readonly FakeDatabase[],
  now: Date = new Date(),
) {
  return adminStatusesIn(organizationIds, entriesWith(env, extraDatabases), now);
}

// 管理者の状態を数える文。実行計画の確認に使う
export function adminCountsStatementForTest(env: Env, organizationIds: readonly string[]) {
  const [db] = crossOrganizationEntries(env);
  if (db === undefined) throw new Error('組織の中の DB が無い');
  return adminCountsStatement(db, organizationIds, new Date());
}

// 運用者の一覧の組織ごとの集計を、組織の中の DB が複数あるときに確かめる
export function organizationUsageForTest(
  env: Env,
  organizationIds: readonly string[],
  extraDatabases: readonly FakeDatabase[],
  now: Date = new Date(),
) {
  return organizationUsageIn(organizationIds, entriesWith(env, extraDatabases), now);
}

// 人数を数える2文（users と承諾待ちの招待）。実行計画の確認に使う
export function seatStatementsForTest(env: Env, organizationIds: readonly string[]) {
  const [db] = crossOrganizationEntries(env);
  if (db === undefined) throw new Error('組織の中の DB が無い');
  return [seatUsersStatement(db, organizationIds), seatInvitationsStatement(db, organizationIds)] as const;
}

// 組織ごとの集計の文（ワークスペースの数、タスクの数、最後に使われた日時）。実行計画の確認に使う
export function usageCountsStatementsForTest(env: Env, organizationIds: readonly string[]) {
  const [db] = crossOrganizationEntries(env);
  if (db === undefined) throw new Error('組織の中の DB が無い');
  return usageCountsStatements(db, organizationIds);
}

// 招待の URL の秘密のハッシュで待つ行を引く文と、結ぶ batch() を、組織の中の DB が複数あるときに確かめる。
// writeClock は、読み取りを終えて batch() を組む直前の時刻（省略は今）。読んだ後で期限を越える場合を作るのに差し込む
export function claimPendingLoginForTest(
  env: Env,
  input: ClaimInput,
  extraDatabases: readonly FakeDatabase[],
  writeClock?: () => Date,
) {
  return claimPendingLoginIn(env, input, entriesWith(env, extraDatabases), writeClock);
}

// 待っている指名と招待を引く文。実行計画の確認に使う
export function pendingClaimStatementsForTest(env: Env, tokenHash: string) {
  const [db] = crossOrganizationEntries(env);
  if (db === undefined) throw new Error('組織の中の DB が無い');
  const now = new Date();
  return {
    user: pendingUserStatement(db, tokenHash, now),
    invitation: pendingInvitationStatement(db, tokenHash, now),
  };
}

// 文の実行計画（EXPLAIN QUERY PLAN の detail の列）。索引に乗るかを確かめるのに使う
export function queryPlanForTest(env: Env, statement: Statement<Scope>): Promise<string[]> {
  return explainQueryPlan(commonDatabase(env), compiledQueryOf(statement));
}

// テスト用フックで捕捉した文を実行せず、計画だけを読む。
export function queryPlanForCapturedSql(env: Env, query: BoundQuery): Promise<string[]> {
  return explainQueryPlan(commonDatabase(env), query);
}

// 組織をまたいで読む関数が組み立てる文。実行計画の確認に使う
export function crossOrganizationStatementsForTest(
  env: Env,
  account: { accountId: string; login: LoginId },
  userIds: readonly string[],
) {
  const [db] = crossOrganizationEntries(env);
  if (db === undefined) throw new Error('組織の中の DB が無い');
  return {
    users: usersStatement(db, account.accountId, account.login),
    // ログインできるかの判定が使う形（アカウントに結ばれる前の行も引く。初めてのログインはアカウントが無い）
    usersWithUnlinked: usersStatement(db, account.accountId, account.login, true),
    usersOfNewAccount: usersStatement(db, undefined, account.login, true),
    memberships: membershipsStatement(db, userIds),
    invitations: invitationsStatement(db, account.login),
    // ログインのたびに結ぶ書き込み（linkLoginToAccount）の、読む文と書く文
    waiting: waitingUserStatement(db, account.login),
    link: linkUserStatement(db, account.accountId, account.login, new Date()),
  };
}

// PRAGMA table_info の行
export type TableInfoRow = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };

// マイグレーションが作った表の名前（マイグレーションの記録と、SQLite と D1 が持つ表を除く）
export async function listAppTables(env: Env): Promise<string[]> {
  const db = commonDb(env);
  const rows = await db.rows(
    db.statement((q) =>
      q
        .selectFrom(sql<{ name: string; type: string }>`sqlite_master`.as('m'))
        .select('m.name')
        .where('m.type', '=', 'table'),
    ),
  );
  return rows.map((row) => row.name).filter((name) => !/^(d1_migrations|sqlite_.*|_cf_.*)$/.test(name));
}

// 運用の手順で人が書き出す、1行に1文の SQL（scripts/purge-organization-sql.ts）を、文に分ける。空の行は捨てる
export function sqlLines(text: string): string[] {
  return text.split('\n').filter((line) => line.trim() !== '');
}

// 文を1文ずつ順に流す。手順書が1文ずつ `wrangler d1 execute --command` で流すのと同じく、文ごとに別のトランザクションになる。
// 途中の文が失敗すると、前の文は書いたまま投げる（流している途中で止まったときの形）
export async function runStatementsForTest(env: Env, statements: readonly string[]): Promise<void> {
  const database = commonDatabase(env);
  for (const statement of statements) await database.prepare(statement).run();
}

// 1行の SELECT の最初の行。運用の手順で人が流す、残りを数える文の結果を見るのに使う
export async function firstRowForTest(env: Env, query: string): Promise<Record<string, unknown> | null> {
  return commonDatabase(env).prepare(query).first();
}

// 表のすべての行（rowid の順）。消したあとに、残るべき行がそのまま残ったかを比べるのに使う。表の名前は listAppTables が返したものを渡す
export async function tableRowsForTest(env: Env, table: string): Promise<unknown[]> {
  if (!/^[a-z_]+$/.test(table)) throw new Error(`表の名前ではない: ${table}`);
  const { results } = await commonDatabase(env).prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  return results;
}

export async function tableInfo(env: Env, table: string): Promise<TableInfoRow[]> {
  const db = commonDb(env);
  return db.rows(
    db.statement((q) =>
      q
        .selectFrom(sql<TableInfoRow>`pragma_table_info(${sql.lit(table)})`.as('c'))
        .select(['c.name', 'c.type', 'c.notnull', 'c.dflt_value', 'c.pk']),
    ),
  );
}

// Wiki の移動の書き込みを EXPLAIN QUERY PLAN で検査するための口。
export { wikiMoveStatement as wikiMoveStatementForTest } from './wiki.ts';

// 鍵の入れ替えの2つの文を、定期処理を通さずに確かめる（組織の絞り込みと、読んだ暗号文のままの行だけを書く条件）
export {
  readOutdatedCredentials as readOutdatedCredentialsForTest,
  rewriteCredential as rewriteCredentialForTest,
} from './rotate-credentials.ts';
