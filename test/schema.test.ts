// スキーマの CHECK と一意のうち、壊れると事故になるもの（docs/data-model.md）。
// 確かめたいのは SQL の制約そのものなので、Kysely の入口を通さず D1 の binding に直に書く
// （索引の実行計画のうち、処理が組み立てる文そのものを見るものは、その文を queryPlanForTest に渡す）
import { env } from 'cloudflare:workers';
import { describe, expect, test, vi } from 'vitest';
import { orgDb } from '../src/server/db/index.ts';
import { compiledQueryForTest, queryPlanForTest, verifiedOrganizationForTest } from '../src/server/db/testing.ts';
import { revokeSameEmailStatements } from '../src/server/operations/invitation.ts';
import { connectionListOperation } from '../src/server/operations/connection.ts';
import { myGanttOperation } from '../src/server/operations/my-gantt.ts';
import { todayOperation } from '../src/server/operations/today.ts';
import {
  createComment,
  createDelegatee,
  createEpic,
  createOrganization,
  createStory,
  createTask,
  createUser,
  createWorkspace,
  uuidv7,
} from './factories.ts';

const AT = '2026-10-20T00:00:00.000Z';
const CLAIM_EXPIRES_AT = '2026-11-03T00:00:00.000Z';

test('終了していないワークスペースは論理削除できず、論理削除後は終了日時を消せない', async () => {
  const org = await createOrganization();
  const admin = await createUser(org, { is_admin: 1 });
  const workspace = await createWorkspace(org, admin.id);
  await expect(run('UPDATE workspaces SET deleted_at = ? WHERE id = ?', AT, workspace.id)).rejects.toThrow(/CHECK/);
  await run('UPDATE workspaces SET closed_at = ? WHERE id = ?', AT, workspace.id);
  await run('UPDATE workspaces SET deleted_at = ? WHERE id = ?', AT, workspace.id);
  await expect(run('UPDATE workspaces SET closed_at = NULL WHERE id = ?', workspace.id)).rejects.toThrow(/CHECK/);
});

test('設定済みの接頭辞は SQL でも変更と解除ができない', async () => {
  const { workspaceId } = await workspace();
  const update = (prefix: string | null) =>
    run('UPDATE workspaces SET issue_prefix = ? WHERE id = ?', prefix, workspaceId);
  await expect(update('AB\u0000CD')).rejects.toThrow(/CHECK constraint failed/);
  await update('AB');
  await update('AB');
  await expect(update('CD')).rejects.toThrow(/issue_prefix is immutable/);
  await expect(update(null)).rejects.toThrow(/issue_prefix is immutable/);
});

describe('稼働の基準と月の上書きのスキーマ', () => {
  test('日次の基準は有効な月・範囲内の値・同じ人同じ月に1行を受け付ける', async () => {
    const org = await createOrganization();
    const user = await createUser(org);
    const insert = (month: string, hours: number, tolerance: number, weekdays: number) =>
      run(
        'INSERT INTO user_capacity_settings (user_id, effective_month, daily_hours, tolerance_percent, working_weekdays, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        user.id,
        month,
        hours,
        tolerance,
        weekdays,
        AT,
      );
    await expect(insert('2026-13', 8, 12.5, 62)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', -1, 12.5, 62)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', 25, 12.5, 62)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', 8, -1, 62)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', 8, 101, 62)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', 8, 12.5, 0)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', 8, 12.5, 128)).rejects.toThrow(/CHECK/);
    await expect(insert('2026-11', 8, 12.5, 1.5)).rejects.toThrow(/CHECK/);
    await insert('2026-11', 6.5, 12.5, 62);
    await expect(insert('2026-11', 8, 12.5, 62)).rejects.toThrow(/UNIQUE/);
    await insert('2026-12', 0, 100, 127);
  });

  test('月の上書きは有効な月・非負の時間・同じ人同じ月に1行を受け付ける', async () => {
    const org = await createOrganization();
    const first = await createUser(org);
    const second = await createUser(org);
    const insert = (userId: string, month: string, hours: number | string) =>
      run(
        'INSERT INTO user_monthly_overrides (user_id, month, hours, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        userId,
        month,
        hours,
        AT,
        AT,
      );
    await expect(insert(first.id, '2026-2', 42.5)).rejects.toThrow(/CHECK/);
    await expect(insert(first.id, '2026-11', -1)).rejects.toThrow(/CHECK/);
    await expect(insert(first.id, '2026-11', '未定')).rejects.toThrow(/CHECK/);
    await expect(insert(id(), '2026-11', 42.5)).rejects.toThrow(/FOREIGN KEY/);
    await insert(first.id, '2026-11', 0);
    await insert(second.id, '2026-11', 42.5);
    await expect(insert(first.id, '2026-11', 42.5)).rejects.toThrow(/UNIQUE/);
  });
});

test('休みは実在する日付と終日か半日を受け付け、同じ人の同じ日には1行だけ置ける', async () => {
  const org = await createOrganization();
  const first = await createUser(org);
  const second = await createUser(org);
  const insert = (userId: string, day: string, kind: string) =>
    run('INSERT INTO user_time_off (user_id, off_on, kind, created_at) VALUES (?, ?, ?, ?)', userId, day, kind, AT);

  await expect(insert(first.id, '2027-02-29', 'full')).rejects.toThrow(/CHECK/);
  await expect(insert(first.id, '0000-12-31', 'full')).rejects.toThrow(/CHECK/);
  await expect(insert(first.id, '2028-02-29', 'other')).rejects.toThrow(/CHECK/);
  await expect(insert(id(), '2028-02-29', 'full')).rejects.toThrow(/FOREIGN KEY/);
  await insert(first.id, '2028-02-29', 'full');
  await insert(second.id, '2028-02-29', 'half');
  await expect(insert(first.id, '2028-02-29', 'half')).rejects.toThrow(/UNIQUE/);
});

describe('容量通知のスキーマ', () => {
  test('通知本文はJSONで、日時はUTCミリ秒の形だけを受け付ける', async () => {
    const insert = (payload: string, created: string, read: string | null = null) =>
      run(
        'INSERT INTO notifications (id, user_id, kind, payload_json, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?)',
        id(),
        id(),
        'attachment_quota_warning',
        payload,
        created,
        read,
      );
    await insert('{"used_bytes":81,"quota_bytes":100}', AT);
    await expect(insert('{', AT)).rejects.toThrow(/CHECK/);
    await expect(insert('{}', '2026-11-10')).rejects.toThrow(/CHECK/);
    await expect(insert('{}', AT, '2026-11-10')).rejects.toThrow(/CHECK/);
  });

  test('配信待ちの日時は空かUTCミリ秒の形だけを受け付ける', async () => {
    const orgId = await organization();
    await expect(
      run('UPDATE organizations SET attachment_quota_warning_pending_at = ? WHERE id = ?', 'invalid', orgId),
    ).rejects.toThrow(/CHECK/);
    await run('UPDATE organizations SET attachment_quota_warning_pending_at = ? WHERE id = ?', AT, orgId);
    await run('UPDATE organizations SET attachment_quota_warning_pending_at = NULL WHERE id = ?', orgId);
  });
});

describe('organization_contracts のプランと周期', () => {
  test('外部キー・主キーとプラン・周期のCHECKを守る', async () => {
    const org = await createOrganization();
    const insert = (orgId: string, plan: string, interval: string) =>
      run(
        'INSERT INTO organization_contracts (organization_id, plan, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        orgId,
        plan,
        interval,
        AT,
        AT,
      );
    await expect(insert(id(), 'small', 'monthly')).rejects.toThrow(/FOREIGN KEY/);
    await expect(insert(org.id, 'unknown', 'monthly')).rejects.toThrow(/CHECK/);
    await expect(insert(org.id, 'pro', 'weekly')).rejects.toThrow(/CHECK/);
    await expect(
      run(
        'INSERT INTO organization_contracts (organization_id, plan, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        org.id,
        'pro',
        'yearly',
        '2026-11-10',
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
    await insert(org.id, 'pro', 'yearly');
    for (const column of ['extra_10gb_units', 'extra_50gb_units'] as const) {
      await expect(
        run(`UPDATE organization_contracts SET ${column} = ? WHERE organization_id = ?`, -1, org.id),
      ).rejects.toThrow(/CHECK/);
    }
    await expect(
      run('UPDATE organization_contracts SET updated_at = ? WHERE organization_id = ?', '2026-11-10', org.id),
    ).rejects.toThrow(/CHECK/);
    await expect(insert(org.id, 'small', 'monthly')).rejects.toThrow(/UNIQUE/);
    await expect(
      run('UPDATE organization_contracts SET billing_interval = ? WHERE organization_id = ?', 'weekly', org.id),
    ).rejects.toThrow(/CHECK/);
  });

  test.each(['personal', 'small', 'team', 'business', 'pro', 'custom'])('%s の契約を保存できる', async (plan) => {
    const org = await createOrganization();
    await run(
      'INSERT INTO organization_contracts (organization_id, plan, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      org.id,
      plan,
      'monthly',
      AT,
      AT,
    );
    await expect(
      run('UPDATE organization_contracts SET plan = ? WHERE organization_id = ?', 'unknown', org.id),
    ).rejects.toThrow(/CHECK/);
  });
});

describe('organization_contracts の個別の標準値', () => {
  async function contract() {
    const org = await createOrganization();
    await run(
      'INSERT INTO organization_contracts (organization_id, plan, billing_interval, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      org.id,
      'custom',
      'yearly',
      AT,
      AT,
    );
    return org.id;
  }

  test('個別の標準値はNULLと整数の上下限を受け付け、旧版のプラン変更も妨げない', async () => {
    const orgId = await contract();
    for (const [members, quota] of [
      [1, 1024 ** 3],
      [10000, 100 * 1024 ** 4],
      [null, null],
    ]) {
      await run(
        'UPDATE organization_contracts SET custom_member_limit = ?, custom_attachment_quota_bytes = ? WHERE organization_id = ?',
        members,
        quota,
        orgId,
      );
      expect(
        await env.DB.prepare(
          'SELECT custom_member_limit, custom_attachment_quota_bytes FROM organization_contracts WHERE organization_id = ?',
        )
          .bind(orgId)
          .first(),
      ).toEqual({ custom_member_limit: members, custom_attachment_quota_bytes: quota });
    }
    await run(
      'UPDATE organization_contracts SET custom_member_limit = ?, custom_attachment_quota_bytes = ? WHERE organization_id = ?',
      80,
      200 * 1024 ** 3,
      orgId,
    );
    await run('UPDATE organization_contracts SET plan = ? WHERE organization_id = ?', 'team', orgId);
  });

  test.each([0, -1, 10001, 1.5, 'invalid'])('個別の人数 %s はCHECKで拒否する', async (members) => {
    const orgId = await contract();
    await expect(
      run('UPDATE organization_contracts SET custom_member_limit = ? WHERE organization_id = ?', members, orgId),
    ).rejects.toThrow(/CHECK/);
  });

  test.each([0, -1, 1024 ** 3 - 1, 1024 ** 3 + 1, 100 * 1024 ** 4 + 1024 ** 3, 1024 ** 3 + 0.5, 'invalid'])(
    '個別の標準容量 %s はCHECKで拒否する',
    async (quota) => {
      const orgId = await contract();
      await expect(
        run(
          'UPDATE organization_contracts SET custom_attachment_quota_bytes = ? WHERE organization_id = ?',
          quota,
          orgId,
        ),
      ).rejects.toThrow(/CHECK/);
    },
  );
});

describe('消した vocabulary の列', () => {
  test('組織とワークスペースに vocabulary 列を持たない', async () => {
    for (const table of ['organizations', 'workspaces']) {
      const columns = await env.DB.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
      expect(columns.results.map((column) => column.name)).not.toContain('vocabulary');
    }
  });
});

describe('消した組織のテーマの列', () => {
  test('組織のテーマの列を持たず、ユーザーのテーマの列は残す', async () => {
    const organizationColumns = await env.DB.prepare('PRAGMA table_info(organizations)').all<{ name: string }>();
    const userColumns = await env.DB.prepare('PRAGMA table_info(users)').all<{ name: string }>();

    expect(organizationColumns.results.map((column) => column.name)).not.toContain('theme');
    expect(userColumns.results.map((column) => column.name)).toContain('theme');
  });
});

function id(): string {
  return crypto.randomUUID();
}

function run(sql: string, ...values: unknown[]) {
  return env.DB.prepare(sql)
    .bind(...values)
    .run();
}

async function organization(slug = `org-${id().slice(0, 8)}`): Promise<string> {
  const orgId = id();
  await run(
    `INSERT INTO organizations (id, slug, name, created_by_operator, created_at, updated_at) VALUES (?, ?, '組織', 'github:9000000000000001', ?, ?)`,
    orgId,
    slug,
    AT,
    AT,
  );
  return orgId;
}

type UserColumns = {
  loginProvider?: string;
  loginSubject?: string | null;
  loginEmail?: string | null;
  claimTokenHash?: string | null;
  claimExpiresAt?: string | null;
};

function insertUser(orgId: string, columns: UserColumns = {}) {
  const userId = id();
  return {
    userId,
    result: run(
      `INSERT INTO users (id, organization_id, login_provider, login_subject, login_email, claim_token_hash, claim_expires_at, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '人', ?, ?)`,
      userId,
      orgId,
      columns.loginProvider ?? 'github',
      columns.loginSubject === undefined ? id() : columns.loginSubject,
      columns.loginEmail ?? null,
      columns.claimTokenHash ?? null,
      columns.claimExpiresAt ?? null,
      AT,
      AT,
    ),
  };
}

async function user(orgId: string): Promise<string> {
  const { userId, result } = insertUser(orgId);
  await result;
  return userId;
}

async function workspace(): Promise<{ orgId: string; userId: string; workspaceId: string }> {
  const orgId = await organization();
  const userId = await user(orgId);
  const workspaceId = id();
  await run(
    `INSERT INTO workspaces (id, organization_id, name, timezone, created_by, created_at, updated_at) VALUES (?, ?, 'ワークスペース', 'Asia/Tokyo', ?, ?, ?)`,
    workspaceId,
    orgId,
    userId,
    AT,
    AT,
  );
  return { orgId, userId, workspaceId };
}

// テストファイルの中では前のテストの行が残るので、一意の列は呼ぶたびに新しい値にする
function googlePending() {
  return {
    loginProvider: 'google',
    loginSubject: null,
    loginEmail: 'mio.hoshino@example.com',
    claimTokenHash: (id() + id()).replaceAll('-', ''),
    claimExpiresAt: CLAIM_EXPIRES_AT,
  };
}

describe('消したゲームの表', () => {
  test('経験値、感謝、討伐隊の表と、tasks_created_by_open は無い', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE name IN ('xp_grants', 'thanks', 'epic_party_members', 'tasks_created_by_open')
        OR name LIKE 'xp_grants_%' OR name LIKE 'thanks_%' OR name LIKE 'epic_party_members_%'`,
    ).all();
    expect(results).toEqual([]);
  });
});

// エピックの使わなくなった列（#1776 で消した）が、まとめ直したスキーマ（#1931）にも戻っていないこと
describe('epics の消した列', () => {
  test('現在の epics に reward_tier、canceled_at、canceled_by と、索引 epics_canceled_by、中止の CHECK が無い', async () => {
    const { results: columns } = await env.DB.prepare(`SELECT name FROM pragma_table_info('epics') ORDER BY cid`).all<{
      name: string;
    }>();
    expect(columns.map((column) => column.name)).toEqual([
      'id',
      'workspace_id',
      'title',
      'body_md',
      'category_id',
      'due_on',
      'start_on',
      'link_url',
      'requester_user_id',
      'created_by',
      'completed_at',
      'completed_by',
      'position',
      'deleted_at',
      'created_at',
      'updated_at',
      'issue_number',
    ]);
    // 索引の定義を確かめる。
    const { results: indexes } = await env.DB.prepare(
      `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'epics' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    ).all<{ name: string; sql: string }>();
    expect(indexes).toEqual([
      {
        name: 'epics_category_fk',
        sql: 'CREATE INDEX epics_category_fk ON epics (category_id) WHERE category_id IS NOT NULL',
      },
      {
        name: 'epics_completed_by',
        sql: 'CREATE INDEX epics_completed_by ON epics (completed_by) WHERE completed_by IS NOT NULL',
      },
      { name: 'epics_created_by', sql: 'CREATE INDEX epics_created_by ON epics (created_by)' },
      {
        name: 'epics_issue_number',
        sql: 'CREATE INDEX epics_issue_number ON epics (workspace_id, issue_number) WHERE issue_number IS NOT NULL',
      },
      { name: 'epics_requester_user', sql: 'CREATE INDEX epics_requester_user ON epics (requester_user_id)' },
      {
        name: 'epics_workspace',
        sql: 'CREATE INDEX epics_workspace ON epics (workspace_id, position) WHERE deleted_at IS NULL',
      },
      {
        name: 'epics_workspace_fk',
        sql: 'CREATE INDEX epics_workspace_fk ON epics (workspace_id, deleted_at, position)',
      },
    ]);
    const table = await env.DB.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'epics'`).first<{
      sql: string;
    }>();
    expect(table!.sql).not.toMatch(/canceled|reward_tier/);
  });

  test('epics の CHECK と外部キーは残る', async () => {
    const organization = await createOrganization();
    const user = await createUser(organization);
    const workspace = await createWorkspace(organization, user.id);
    for (const overrides of [
      { body_md: 'あ'.repeat(100001) },
      { due_on: '2026-02-30' },
      { start_on: '2026/12/01' },
      { link_url: 'ftp://example.com' },
    ]) {
      await expect(
        createEpic(organization, workspace.id, user.id, overrides),
        JSON.stringify(overrides),
      ).rejects.toThrow(/CHECK constraint failed/);
    }
    await expect(createEpic(organization, workspace.id, user.id, { completed_by: id() })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
    const { results: foreignKeys } = await env.DB.prepare(
      `SELECT "from", "table", "to" FROM pragma_foreign_key_list('epics') ORDER BY "from"`,
    ).all();
    expect(foreignKeys).toEqual([
      { from: 'category_id', table: 'categories', to: 'id' },
      { from: 'completed_by', table: 'users', to: 'id' },
      { from: 'created_by', table: 'users', to: 'id' },
      { from: 'requester_user_id', table: 'users', to: 'id' },
      { from: 'workspace_id', table: 'workspaces', to: 'id' },
    ]);
    const { results: notNull } = await env.DB.prepare(
      `SELECT name FROM pragma_table_info('epics') WHERE "notnull" = 1 ORDER BY name`,
    ).all<{ name: string }>();
    expect(notNull.map((column) => column.name)).toEqual([
      'created_at',
      'created_by',
      'id',
      'position',
      'requester_user_id',
      'title',
      'updated_at',
      'workspace_id',
    ]);
  });

  test('epics を指す表の外部キーは epics を指したままで、違反の行は無い', async () => {
    const { results: violations } = await env.DB.prepare(`PRAGMA foreign_key_check`).all();
    expect(violations).toEqual([]);
    for (const table of ['stories', 'attachments', 'favorites']) {
      const { results } = await env.DB.prepare(
        `SELECT "table" AS parent FROM pragma_foreign_key_list(?) WHERE "from" = 'epic_id'`,
      )
        .bind(table)
        .all<{ parent: string }>();
      expect(results, table).toEqual([{ parent: 'epics' }]);
    }
  });
});

describe('外部キー', () => {
  test('D1 は外部キーを検査する', async () => {
    await expect(insertUser(id()).result).rejects.toThrow(/FOREIGN KEY/);
  });

  test('親の行を消す文は、外部キーの検査で子の行を索引で引く', async () => {
    // D1 は pragma_foreign_key_list を表の列で結合すると断るので、表ごとに引く
    const { results: tables } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 4) <> '_cf_'`,
    ).all<{ name: string }>();
    const childrenByParent = new Map<string, string[]>();
    for (const { name } of tables) {
      const { results: keys } = await env.DB.prepare(
        `SELECT "table" AS parent, "from" AS child_column, "to" AS parent_column, seq FROM pragma_foreign_key_list(?)`,
      )
        .bind(name)
        .all<{ parent: string; child_column: string; parent_column: string; seq: number }>();
      for (const { parent, child_column, parent_column, seq } of keys) {
        // 親の DELETE は単列の id を条件にする。別の参照先や複合外部キーを足すときは検査も広げる。
        expect([parent_column, seq], `${name}.${child_column} → ${parent}`).toEqual(['id', 0]);
        const children = childrenByParent.get(parent) ?? [];
        children.push(`${name}.${child_column}`);
        childrenByParent.set(parent, children);
      }
    }

    expect(childrenByParent.has('users')).toBe(true);
    for (const [parent, children] of childrenByParent) {
      const { results: plan } = await env.DB.prepare(
        `EXPLAIN QUERY PLAN DELETE FROM "${parent.replaceAll('"', '""')}" WHERE id = ?`,
      )
        .bind(id())
        .all<{ detail: string }>();
      const details = plan.map((row) => row.detail);
      // 全件走査や一時索引ではなく、親の主キーと子の各外部キーを既存の索引で引くこと。
      // 表名と列名を照合し、実行計画に検査が出なくなった場合も拾う。
      const searched = details.map((detail) =>
        /^SEARCH (\w+) USING (?:COVERING )?INDEX \w+ \((\w+)=\?\)$/.exec(detail)?.slice(1).join('.'),
      );
      expect(searched.sort(), details.join('\n')).toEqual([`${parent}.id`, ...children].sort());
    }
  });

  // 外部キーの検査の索引が、担当の未完了のタスク（今日やること、積載量）も引く。完了した行と消した行を読まないこと
  test('担当の未完了のタスクを引く文は、tasks_assignee_user の3列で絞る', async () => {
    const { results: plan } = await env.DB.prepare(
      `EXPLAIN QUERY PLAN SELECT id FROM tasks WHERE assignee_user_id = ? AND deleted_at IS NULL AND completed_at IS NULL`,
    )
      .bind(id())
      .all<{ detail: string }>();
    const details = plan.map((row) => row.detail).join('\n');

    expect(details).toContain(
      'USING INDEX tasks_assignee_user (assignee_user_id=? AND deleted_at=? AND completed_at=?)',
    );
    expect(details).not.toMatch(/^SCAN tasks\b/m);
  });

  // 接続の一覧が集める状態名（#1654）は、接続から task_sources_connection_status を引いて重複を除く。
  // task_sources をワークスペースの索引でたどると、取り込みが数万件の接続で全件を読む。connection-list の本物の文で見る
  test('接続の状態名を集める文は、接続から task_sources_connection_status の索引だけで引く', async () => {
    const db = orgDb(env, verifiedOrganizationForTest(id()));
    const batch = vi.spyOn(db, 'batch');
    try {
      await connectionListOperation.handler({ db, workspace: { workspaceId: id() }, input: {} } as never);
      const statements = batch.mock.calls[0][0].filter((candidate) =>
        compiledQueryForTest(candidate).sql.includes('from "task_sources" as "ts"'),
      );
      expect(statements).toHaveLength(1);
      // ワークスペースと削除の絞り込みは、結んだ接続の列で行う（task_sources の列は使わない）
      const sql = compiledQueryForTest(statements[0]!).sql;
      expect(sql).toContain('"c"."workspace_id" = ?');
      expect(sql).toContain('"c"."deleted_at" is null');
      const details = await queryPlanForTest(env, statements[0]!);
      const text = details.join('\n');

      expect(text).toContain('SEARCH ts USING COVERING INDEX task_sources_connection_status (connection_id=?)');
      expect(text).not.toMatch(/task_sources_container|^SCAN ts\b/m);
    } finally {
      batch.mockRestore();
    }
  });

  // connection_id だけの索引は、複合索引 task_sources_connection_status の先頭の列と重なるので持たない（#1658）。
  // connection_id だけで引く文と、connection_id を指す外部キーの検査（connections の DELETE）が、全件の走査にならないこと
  test('task_sources を connection_id だけで引く文は、task_sources_connection_status の先頭の列で引く', async () => {
    const { results: indexes } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'task_sources' AND name = 'task_sources_connection_id'`,
    ).all<{ name: string }>();
    expect(indexes).toEqual([]);

    const statements = [
      'SELECT task_id FROM task_sources WHERE connection_id = ?',
      'UPDATE task_sources SET source_due_on = NULL WHERE connection_id = ? AND workspace_id = ? AND source_due_on IS NOT NULL',
      'DELETE FROM connections WHERE id = ?',
    ];
    for (const sql of statements) {
      const { results: plan } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .bind(...(sql.includes('workspace_id') ? [id(), id()] : [id()]))
        .all<{ detail: string }>();
      const details = plan.map((row) => row.detail).join('\n');

      expect(details, sql).toMatch(
        /task_sources USING (COVERING )?INDEX task_sources_connection_status \(connection_id=\?\)/,
      );
      expect(details, sql).not.toMatch(/^SCAN task_sources\b/m);
    }
  });

  // 今日やること（today）は未完了と完了を別の文にして、どちらも tasks_assignee_user の範囲で引く。
  // memberships、workspaces、tasks を結合する本物の文で、別の索引が選ばれて tasks を全件走査していないこと
  test('今日やることの未完了と完了の文は、tasks_assignee_user で引き、tasks を SCAN しない', async () => {
    const db = orgDb(env, verifiedOrganizationForTest(id()));
    const batch = vi.spyOn(db, 'batch');
    try {
      await todayOperation.handler({ db, actor: { userId: id() }, input: {} } as never);
      const statements = batch.mock.calls[0][0].filter((candidate) =>
        compiledQueryForTest(candidate).sql.includes('"tasks" as "t"'),
      );
      // 未完了と完了の2文。位置でなく、絞り込みの条件で見分ける
      expect(statements).toHaveLength(2);
      const open = statements.find((candidate) =>
        compiledQueryForTest(candidate).sql.includes('"completed_at" is null'),
      );
      const completed = statements.find((candidate) =>
        compiledQueryForTest(candidate).sql.includes('"completed_at" >= ?'),
      );
      expect(open).toBeDefined();
      expect(completed).toBeDefined();
      for (const statement of [open!, completed!]) {
        const details = await queryPlanForTest(env, statement);
        const text = details.join('\n');
        // 未完了は completed_at=?（IS NULL）、完了は completed_at>?（範囲）まで索引に乗る
        expect(text).toMatch(
          /SEARCH t USING INDEX tasks_assignee_user \(assignee_user_id=\? AND deleted_at=\? AND completed_at[=>]\?\)/,
        );
        expect(
          details.filter((detail) => /^SCAN (tasks|t)\b/.test(detail)),
          text,
        ).toEqual([]);
      }
    } finally {
      batch.mockRestore();
    }
  });

  test('自分のガントの未完了と完了は、両方とも担当・削除・完了状態の索引で引く', async () => {
    const db = orgDb(env, verifiedOrganizationForTest(id()));
    const batch = vi.spyOn(db, 'batch');
    try {
      await myGanttOperation.handler({
        db,
        actor: { userId: id() },
        input: { from: '2026-11-09', to: '2026-11-15' },
      } as never);
      const listing = batch.mock.calls[0]?.[0].find((candidate) =>
        compiledQueryForTest(candidate).sql.includes('union all'),
      );
      expect(listing).toBeDefined();
      const plan = (await queryPlanForTest(env, listing!)).join('\n');
      expect(plan).toContain(
        'SEARCH t USING INDEX tasks_assignee_user (assignee_user_id=? AND deleted_at=? AND completed_at=?)',
      );
      expect(plan).toContain(
        'SEARCH t USING INDEX tasks_assignee_user (assignee_user_id=? AND deleted_at=? AND completed_at>?)',
      );
      expect(plan).not.toMatch(/^SCAN (tasks|t)\b/m);
    } finally {
      batch.mockRestore();
    }
  });

  // 進行中のスプリントを引く文（activeSprintRowFilter）は、'active' を束縛せず文字のまま書くので、部分索引 sprints_active を使う。
  // 束縛の値（?）で書くと、SQLite は索引の条件を含むと示せず、使わない
  test('進行中のスプリントを引く文は、部分索引 sprints_active を使う', async () => {
    const plan = async (sql: string) => {
      const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(id()).all<{ detail: string }>();
      return results.map((row) => row.detail).join('\n');
    };

    expect(
      await plan(
        `SELECT act.id FROM sprints AS act WHERE act.workspace_id = ? AND (act.status = 'active' AND act.deleted_at IS NULL)`,
      ),
    ).toContain('USING INDEX sprints_active');
    expect(
      await plan(
        `SELECT act.id FROM sprints AS act WHERE act.workspace_id = ? AND act.status = 'active' AND act.deleted_at IS NULL`,
      ),
    ).toContain('USING INDEX sprints_active');
  });

  // Google で招待し直すときの取り消しの2文（記録と UPDATE）は、'pending' を束縛せず文字のまま書くので、
  // 部分索引 invitations_pending_email（WHERE status = 'pending' AND login_subject IS NULL）を使い、invitations を SCAN しない
  test('Google の招待し直しの取り消しの文は、部分索引 invitations_pending_email を使う', async () => {
    const db = orgDb(env, verifiedOrganizationForTest(id()));
    const statements = revokeSameEmailStatements(db, {
      workspaceId: id(),
      email: 'mio.hoshino@example.com',
      actorUserId: id(),
      at: new Date(AT),
    });
    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      const details = await queryPlanForTest(env, statement);
      // 索引の条件は、束縛でなく文字のまま書く（値を見て計画し直す SQLite の働きに頼らない）
      expect(compiledQueryForTest(statement).sql).toContain(`"status" = 'pending' AND`);
      const invitations = details.filter((detail) => /^(SEARCH|SCAN) (invitations|i)\b/.test(detail));
      expect(invitations.length, details.join('\n')).toBeGreaterThan(0);
      expect(
        invitations.every((detail) => detail.includes('USING INDEX invitations_pending_email')),
        details.join('\n'),
      ).toBe(true);
      expect(
        details.filter((detail) => detail.startsWith('SCAN ')),
        details.join('\n'),
      ).toEqual([]);
    }
  });

  // 使わない索引も書くたびに更新され、D1 の書いた行数に数えられる。統計の無い空の表では計画が変わらないので、残っていないことを直に見る
  test('外部キーの検査の索引と重なる部分索引は残っていない', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('memberships_user_current', 'tasks_assignee_open')`,
    ).all<{ name: string }>();

    expect(results).toEqual([]);
  });
});

// SQLite の通常の表では、PRIMARY KEY だけでは NULL を拒まない
describe('主キー', () => {
  test.each([
    ['省いた', `INSERT INTO accounts (created_at, updated_at) VALUES (?, ?)`],
    ['NULL を渡した', `INSERT INTO accounts (id, created_at, updated_at) VALUES (NULL, ?, ?)`],
  ])('ID を%sら当たる', async (_, sql) => {
    await expect(run(sql, AT, AT)).rejects.toThrow(/NOT NULL/);
  });
});

describe('セッションとログインの途中の状態', () => {
  async function account(): Promise<string> {
    const accountId = id();
    await run(`INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)`, accountId, AT, AT);
    return accountId;
  }

  function session(accountId: string, tokenHash: string) {
    return run(
      `INSERT INTO sessions (token_hash, account_id, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
      tokenHash,
      accountId,
      AT,
      AT,
      AT,
    );
  }

  function oauthState(columns: { claimTokenHash?: string; returnTo?: string }) {
    return run(
      `INSERT INTO oauth_states (state, login_provider, code_verifier, claim_token_hash, return_to, expires_at) VALUES (?, 'google', 'v', ?, ?, ?)`,
      id(),
      columns.claimTokenHash ?? null,
      columns.returnTo ?? null,
      AT,
    );
  }

  test('token_hash は SHA-256 の小文字の16進64文字', async () => {
    const accountId = await account();
    await expect(session(accountId, (id() + id()).replaceAll('-', ''))).resolves.toBeTruthy();
  });

  test.each([
    ['ハッシュする前のトークン', 'dev-seed-admin-0000000000000000000000000000'],
    ['大文字の16進', 'A'.repeat(64)],
    ['63文字', 'a'.repeat(63)],
  ])('%sは当たる', async (_, tokenHash) => {
    await expect(session(await account(), tokenHash)).rejects.toThrow(/CHECK/);
    await expect(oauthState({ claimTokenHash: tokenHash })).rejects.toThrow(/CHECK/);
  });

  const oauthStateWithSignup = (signup: number) =>
    run(
      `INSERT INTO oauth_states (state, login_provider, code_verifier, expires_at, is_signup) VALUES (?, 'google', 'v', ?, ?)`,
      id(),
      AT,
      signup,
    );

  test.each([0, 1])('会員登録の印 signup=%i は通る（#640）', async (signup) => {
    await expect(oauthStateWithSignup(signup)).resolves.toBeTruthy();
  });

  test.each([2, -1])('会員登録の印 signup=%i は当たる（#640）', async (signup) => {
    await expect(oauthStateWithSignup(signup)).rejects.toThrow(/CHECK/);
  });

  test('会員登録の印の列を省くと 0 になる（#640）', async () => {
    const state = id();
    await run(
      `INSERT INTO oauth_states (state, login_provider, code_verifier, expires_at) VALUES (?, 'google', 'v', ?)`,
      state,
      AT,
    );
    const row = await env.DB.prepare('SELECT is_signup FROM oauth_states WHERE state = ?').bind(state).first();
    expect(row).toEqual({ is_signup: 0 });
  });

  test.each(['/aoba', '/invite', '/'])('戻り先 %s は通る', async (returnTo) => {
    await expect(oauthState({ returnTo })).resolves.toBeTruthy();
  });

  test.each([
    '//evil.example',
    '/\\evil.example',
    'https://evil.example/',
    'aoba',
    '/\t/evil.example',
    '/\n/evil.example',
  ])('戻り先 %s は当たる', async (returnTo) => {
    await expect(oauthState({ returnTo })).rejects.toThrow(/CHECK/);
  });
});

describe('organizations.slug', () => {
  test.each(['ab', 'aoba', 'ab-1', '0a', 'a'.repeat(40)])('%s は通る', async (slug) => {
    await expect(organization(slug)).resolves.toBeTypeOf('string');
  });

  test.each(['a', 'a'.repeat(41), 'Aoba', '-ab', 'ab_c', 'ab c', 'あおば'])('%s は CHECK に当たる', async (slug) => {
    await expect(organization(slug)).rejects.toThrow(/CHECK/);
  });

  test('同じ slug は2つ作れない', async () => {
    await organization('same-slug');
    await expect(organization('same-slug')).rejects.toThrow(/UNIQUE/);
  });
});

// users と invitations は同じ3つの CHECK を持つ
describe.each(['users', 'invitations'] as const)('%s の待つ列', (table) => {
  async function insert(columns: UserColumns) {
    if (table === 'users') return insertUser(await organization(), columns).result;
    const { userId, workspaceId } = await workspace();
    return run(
      `INSERT INTO invitations (id, workspace_id, login_provider, login_subject, login_email, claim_token_hash, claim_expires_at, login_name, role, invited_by, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '人', 'member', ?, 'pending', ?)`,
      id(),
      workspaceId,
      columns.loginProvider ?? 'github',
      columns.loginSubject === undefined ? id() : columns.loginSubject,
      columns.loginEmail ?? null,
      columns.claimTokenHash ?? null,
      columns.claimExpiresAt ?? null,
      userId,
      AT,
    );
  }

  test('Google でメールアドレスと招待の URL の秘密で待つ行は入る', async () => {
    await expect(insert(googlePending())).resolves.toBeTruthy();
  });

  // 待つ列をすべて空にして、1つ目の CHECK だけが働く形にする
  test('待つ列が無いのに login_subject も空なら当たる', async () => {
    await expect(insert({ loginSubject: null })).rejects.toThrow(/CHECK/);
  });

  test('login_subject と login_email の両方が空なら当たる', async () => {
    await expect(insert({ ...googlePending(), loginEmail: null })).rejects.toThrow(/CHECK/);
  });

  test('login_subject と login_email の両方が入っていれば当たる', async () => {
    await expect(insert({ ...googlePending(), loginSubject: '1234567890' })).rejects.toThrow(/CHECK/);
  });

  test.each([
    ['claim_token_hash', { claimTokenHash: null }],
    ['claim_expires_at', { claimExpiresAt: null }],
  ])('%s が欠けたら当たる', async (_, missing) => {
    await expect(insert({ ...googlePending(), ...missing })).rejects.toThrow(/CHECK/);
  });

  test('login_email は google の行だけ', async () => {
    await expect(insert({ ...googlePending(), loginProvider: 'github' })).rejects.toThrow(/CHECK/);
  });

  test.each(['Mio.Hoshino@example.com', ' mio.hoshino@example.com'])(
    'そろえていないメールアドレス（%j）は当たる',
    async (loginEmail) => {
      await expect(insert({ ...googlePending(), loginEmail })).rejects.toThrow(/CHECK/);
    },
  );
});

describe('users の一意', () => {
  test('同じ組織に同じログインの ID の行は2つ作れない', async () => {
    const orgId = await organization();
    await insertUser(orgId, { loginSubject: '1000101' }).result;
    await expect(insertUser(orgId, { loginSubject: '1000101' }).result).rejects.toThrow(/UNIQUE/);
  });

  test('別の組織なら同じログインの ID でも作れる', async () => {
    await insertUser(await organization(), { loginSubject: '1000101' }).result;
    await expect(insertUser(await organization(), { loginSubject: '1000101' }).result).resolves.toBeTruthy();
  });

  test('login_subject が空の待つ行は同じ組織に2つあってよい', async () => {
    const orgId = await organization();
    await insertUser(orgId, googlePending()).result;
    await expect(insertUser(orgId, googlePending()).result).resolves.toBeTruthy();
  });

  test('同じアカウントは同じ組織に1行だけ', async () => {
    const orgId = await organization();
    const accountId = id();
    await run(`INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)`, accountId, AT, AT);
    const withAccount = (loginProvider: string) =>
      run(
        `INSERT INTO users (id, organization_id, account_id, login_provider, login_subject, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '人', ?, ?)`,
        id(),
        orgId,
        accountId,
        loginProvider,
        id(),
        AT,
        AT,
      );
    await withAccount('github');
    await expect(withAccount('google')).rejects.toThrow(/UNIQUE/);
  });

  test('同じ claim_token_hash は2つ作れない', async () => {
    const orgId = await organization();
    const pending = googlePending();
    await insertUser(orgId, pending).result;
    await expect(insertUser(orgId, { ...pending, loginEmail: 'kotone@example.com' }).result).rejects.toThrow(/UNIQUE/);
  });
});

describe('invitations の承諾待ちの一意', () => {
  async function invite(workspaceId: string, invitedBy: string, status: string, columns: UserColumns) {
    return run(
      `INSERT INTO invitations (id, workspace_id, login_provider, login_subject, login_email, claim_token_hash, claim_expires_at, login_name, role, invited_by, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '人', 'member', ?, ?, ?)`,
      id(),
      workspaceId,
      columns.loginProvider ?? 'github',
      columns.loginSubject === undefined ? id() : columns.loginSubject,
      columns.loginEmail ?? null,
      columns.claimTokenHash ?? null,
      columns.claimExpiresAt ?? null,
      invitedBy,
      status,
      AT,
    );
  }

  test('同じ人への承諾待ちの招待は1つだけ', async () => {
    const { userId, workspaceId } = await workspace();
    await invite(workspaceId, userId, 'pending', { loginSubject: '1000102' });
    await expect(invite(workspaceId, userId, 'pending', { loginSubject: '1000102' })).rejects.toThrow(/UNIQUE/);
  });

  test('承諾待ちでなくなった招待があれば、もう一度招待できる', async () => {
    const { userId, workspaceId } = await workspace();
    await invite(workspaceId, userId, 'revoked', { loginSubject: '1000102' });
    await expect(invite(workspaceId, userId, 'pending', { loginSubject: '1000102' })).resolves.toBeTruthy();
  });

  test('同じメールアドレスへの承諾待ちの招待は1つだけ', async () => {
    const { userId, workspaceId } = await workspace();
    await invite(workspaceId, userId, 'pending', googlePending());
    await expect(invite(workspaceId, userId, 'pending', googlePending())).rejects.toThrow(/UNIQUE/);
  });

  test('status は決まった値だけ', async () => {
    const { userId, workspaceId } = await workspace();
    await expect(invite(workspaceId, userId, 'expired', {})).rejects.toThrow(/CHECK/);
  });
});

describe('memberships の今の所属', () => {
  async function join(workspaceId: string, userId: string, leftAt: string | null) {
    return run(
      `INSERT INTO memberships (id, workspace_id, user_id, role, joined_on, left_on, joined_at, left_at) VALUES (?, ?, ?, 'member', '2026-10-01', ?, ?, ?)`,
      id(),
      workspaceId,
      userId,
      leftAt ? '2026-10-10' : null,
      AT,
      leftAt,
    );
  }

  test('今の所属は1人1行', async () => {
    const { userId, workspaceId } = await workspace();
    await join(workspaceId, userId, null);
    await expect(join(workspaceId, userId, null)).rejects.toThrow(/UNIQUE/);
  });

  test('抜けた行があっても、戻った新しい行を作れる', async () => {
    const { userId, workspaceId } = await workspace();
    await join(workspaceId, userId, AT);
    await expect(join(workspaceId, userId, null)).resolves.toBeTruthy();
  });

  test.each([
    ['離脱日だけ入っている', '2026-10-10', null],
    ['離脱の日時だけ入っている', null, AT],
    ['離脱日が参加日より前', '2026-09-30', AT],
  ])('%s行は当たる', async (_, leftOn, leftAt) => {
    const { userId, workspaceId } = await workspace();
    await expect(
      run(
        `INSERT INTO memberships (id, workspace_id, user_id, role, joined_on, left_on, joined_at, left_at) VALUES (?, ?, ?, 'member', '2026-10-01', ?, ?, ?)`,
        id(),
        workspaceId,
        userId,
        leftOn,
        AT,
        leftAt,
      ),
    ).rejects.toThrow(/CHECK/);
  });
});

describe('board_columns', () => {
  async function column(workspaceId: string, name: string | null, isDone: number) {
    return run(
      `INSERT INTO board_columns (id, workspace_id, name, is_done, position, created_at, updated_at) VALUES (?, ?, ?, ?, 'a0', ?, ?)`,
      id(),
      workspaceId,
      name,
      isDone,
      AT,
      AT,
    );
  }

  test('完了の列はワークスペースに1つ', async () => {
    const { workspaceId } = await workspace();
    await column(workspaceId, null, 1);
    await expect(column(workspaceId, null, 1)).rejects.toThrow(/UNIQUE/);
  });

  test('完了でない列は名前が要る', async () => {
    const { workspaceId } = await workspace();
    await expect(column(workspaceId, null, 0)).rejects.toThrow(/CHECK/);
  });

  test('上限は 1〜99 で、完了の列には付けない', async () => {
    const { workspaceId } = await workspace();
    const limit = (columnId: string, value: number | null) =>
      run(`UPDATE board_columns SET wip_limit = ? WHERE id = ?`, value, columnId);
    const openId = id();
    await run(
      `INSERT INTO board_columns (id, workspace_id, name, position, created_at, updated_at) VALUES (?, ?, '進行中', 'a0', ?, ?)`,
      openId,
      workspaceId,
      AT,
      AT,
    );
    const doneId = id();
    await run(
      `INSERT INTO board_columns (id, workspace_id, name, is_done, position, created_at, updated_at) VALUES (?, ?, NULL, 1, 'a1', ?, ?)`,
      doneId,
      workspaceId,
      AT,
      AT,
    );
    await expect(limit(openId, 1)).resolves.toBeTruthy();
    await expect(limit(openId, 99)).resolves.toBeTruthy();
    await expect(limit(openId, null)).resolves.toBeTruthy();
    await expect(limit(openId, 0)).rejects.toThrow(/CHECK/);
    await expect(limit(openId, 100)).rejects.toThrow(/CHECK/);
    await expect(limit(doneId, 3)).rejects.toThrow(/CHECK/);
    await expect(limit(doneId, null)).resolves.toBeTruthy();
  });
});

describe('tasks', () => {
  type TaskColumns = {
    isImported?: number;
    tray?: string;
    linkUrl?: string | null;
    createdBy?: string | null;
    storyId?: string | null;
    sprintId?: string | null;
    columnId?: string | null;
  };

  async function setup() {
    const ws = await workspace();
    const columnId = id();
    await run(
      `INSERT INTO board_columns (id, workspace_id, name, position, created_at, updated_at) VALUES (?, ?, '出発前', 'a0', ?, ?)`,
      columnId,
      ws.workspaceId,
      AT,
      AT,
    );
    const sprintId = id();
    await run(
      `INSERT INTO sprints (id, workspace_id, start_on, end_on, status, created_at, updated_at) VALUES (?, ?, '2026-10-13', '2026-10-26', 'active', ?, ?)`,
      sprintId,
      ws.workspaceId,
      AT,
      AT,
    );
    const storyId = id();
    await run(
      `INSERT INTO stories (id, workspace_id, title, created_by, position, created_at, updated_at) VALUES (?, ?, 'ストーリー', ?, 'a0', ?, ?)`,
      storyId,
      ws.workspaceId,
      ws.userId,
      AT,
      AT,
    );
    const task = (columns: TaskColumns = {}) =>
      run(
        `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, link_url, story_id, sprint_id, column_id, position, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'タスク', ?, ?, ?, ?, 'a0', ?, ?, ?)`,
        id(),
        ws.workspaceId,
        columns.isImported ?? 0,
        columns.tray ?? 'backlog',
        columns.linkUrl ?? null,
        columns.storyId ?? null,
        columns.sprintId ?? null,
        columns.columnId ?? null,
        columns.createdBy === undefined ? ws.userId : columns.createdBy,
        AT,
        AT,
      );
    return { ...ws, columnId, sprintId, storyId, task };
  }

  test('手で作ったタスクと取り込んだタスクの決まった形は入る', async () => {
    const { task, sprintId, columnId, storyId } = await setup();
    await expect(task({ sprintId, columnId, storyId, linkUrl: 'https://example.com/' })).resolves.toBeTruthy();
    await expect(task({ isImported: 1, tray: 'inbox', createdBy: null })).resolves.toBeTruthy();
  });

  test.each(['javascript:alert(1)', 'ftp://example.com/', 'example.com'])(
    'http と https 以外のリンク（%s）は当たる',
    async (linkUrl) => {
      const { task } = await setup();
      await expect(task({ linkUrl })).rejects.toThrow(/CHECK/);
    },
  );

  test('手で作ったタスクはバックログにしか置けない', async () => {
    const { task } = await setup();
    await expect(task({ tray: 'inbox' })).rejects.toThrow(/CHECK/);
  });

  test('取り込んだタスクはリンクを持たない', async () => {
    const { task } = await setup();
    await expect(task({ isImported: 1, linkUrl: 'https://example.com/', createdBy: null })).rejects.toThrow(/CHECK/);
  });

  test('手で作ったタスクは起票した人が要る', async () => {
    const { task } = await setup();
    await expect(task({ createdBy: null })).rejects.toThrow(/CHECK/);
  });

  test.each([
    ['スプリント', 'sprint'],
    ['親', 'story'],
  ] as const)('受信箱のタスクは%sを持たない', async (_, kind) => {
    const { task, sprintId, columnId, storyId } = await setup();
    const columns = kind === 'sprint' ? { sprintId, columnId } : { storyId };
    await expect(task({ isImported: 1, tray: 'inbox', createdBy: null, ...columns })).rejects.toThrow(/CHECK/);
  });

  test('スプリントに入っていれば列を持ち、列を持てばスプリントに入っている', async () => {
    const { task, sprintId, columnId } = await setup();
    await expect(task({ sprintId })).rejects.toThrow(/CHECK/);
    await expect(task({ columnId })).rejects.toThrow(/CHECK/);
  });
});

describe('sprints', () => {
  async function sprint(workspaceId: string, startOn: string, endOn: string, status = 'planned') {
    return run(
      `INSERT INTO sprints (id, workspace_id, start_on, end_on, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id(),
      workspaceId,
      startOn,
      endOn,
      status,
      AT,
      AT,
    );
  }

  test('進行中のスプリントはワークスペースに1つ', async () => {
    const { workspaceId } = await workspace();
    await sprint(workspaceId, '2026-10-13', '2026-10-26', 'active');
    await expect(sprint(workspaceId, '2026-10-27', '2026-11-09', 'active')).rejects.toThrow(/UNIQUE/);
  });

  test.each([
    ['2026-10-13', '2026-10-13'],
    ['2026-10-01', '2026-10-28'],
  ])('%s〜%s は長さの範囲に入る', async (startOn, endOn) => {
    const { workspaceId } = await workspace();
    await expect(sprint(workspaceId, startOn, endOn)).resolves.toBeTruthy();
  });

  test.each([
    ['2026-10-01', '2026-10-29'],
    ['2026-10-13', '2026-10-12'],
  ])('%s〜%s は長さの CHECK に当たる', async (startOn, endOn) => {
    const { workspaceId } = await workspace();
    await expect(sprint(workspaceId, startOn, endOn)).rejects.toThrow(/CHECK/);
  });

  test('日付の形でなければ当たる', async () => {
    const { workspaceId } = await workspace();
    await expect(sprint(workspaceId, '2026/10/13', '2026-10-26')).rejects.toThrow(/CHECK/);
  });
});

// date() は形の崩れた値に NULL を返すので、= で比べると CHECK が NULL になって通ってしまう。IS で比べている
describe('月の形', () => {
  test.each([
    ['2026-10', true],
    ['2026-13', false],
    ['2026-1', false],
    ['202610', false],
  ])('%s', async (month, ok) => {
    const { workspaceId } = await workspace();
    const insert = run(
      `INSERT INTO workspace_point_rates (workspace_id, effective_month, hours_per_point, created_at) VALUES (?, ?, 4, ?)`,
      workspaceId,
      month,
      AT,
    );
    await (ok ? expect(insert).resolves.toBeTruthy() : expect(insert).rejects.toThrow(/CHECK/));
  });
});

describe('organization_holidays', () => {
  async function holiday(orgId: string, userId: string, holidayOn: string | null, name: string | null = null) {
    return run(
      `INSERT INTO organization_holidays (organization_id, holiday_on, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)`,
      orgId,
      holidayOn,
      name,
      userId,
      AT,
    );
  }

  test('同じ組織の同じ日付は1行だけ。別の組織なら同じ日付を持てる', async () => {
    const { orgId, userId } = await workspace();
    const other = await workspace();
    await holiday(orgId, userId, '2026-11-03');
    await expect(holiday(orgId, userId, '2026-11-03')).rejects.toThrow(/UNIQUE|PRIMARY KEY/);
    await expect(holiday(other.orgId, other.userId, '2026-11-03')).resolves.toBeTruthy();
  });

  test.each([['2026/11/03'], ['2026-02-30'], ['2026-11-3'], ['1999-12-31'], ['2100-01-01']])(
    '日付 %s は CHECK に当たる',
    async (holidayOn) => {
      const { orgId, userId } = await workspace();
      await expect(holiday(orgId, userId, holidayOn)).rejects.toThrow(/CHECK/);
    },
  );

  test('2000-01-01 と 2099-12-31 は入る', async () => {
    const { orgId, userId } = await workspace();
    await expect(holiday(orgId, userId, '2000-01-01')).resolves.toBeTruthy();
    await expect(holiday(orgId, userId, '2099-12-31')).resolves.toBeTruthy();
  });

  test('日付は空にできない', async () => {
    const { orgId, userId } = await workspace();
    await expect(holiday(orgId, userId, null)).rejects.toThrow(/NOT NULL/);
  });

  test('名前は NULL か 1〜40 字。空の文字列は持たない。字数はコードポイントで数える', async () => {
    const { orgId, userId } = await workspace();
    await expect(holiday(orgId, userId, '2026-11-03', null)).resolves.toBeTruthy();
    await expect(holiday(orgId, userId, '2026-11-06', '')).rejects.toThrow(/CHECK/);
    await expect(holiday(orgId, userId, '2026-11-04', '🎌'.repeat(40))).resolves.toBeTruthy();
    await expect(holiday(orgId, userId, '2026-11-05', 'あ'.repeat(41))).rejects.toThrow(/CHECK/);
  });
});

describe('comments', () => {
  async function comment(columns: { body: string; deletedAt?: string | null; deletedBy?: 'self' | null }) {
    const { userId, workspaceId } = await workspace();
    const taskId = id();
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 0, 'backlog', 'タスク', 'a0', ?, ?, ?)`,
      taskId,
      workspaceId,
      userId,
      AT,
      AT,
    );
    return run(
      `INSERT INTO comments (id, workspace_id, task_id, author_user_id, body_md, deleted_at, deleted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id(),
      workspaceId,
      taskId,
      userId,
      columns.body,
      columns.deletedAt ?? null,
      columns.deletedBy === 'self' ? userId : null,
      AT,
    );
  }

  test('本文は 10 万字まで。字数はコードポイントで数える', async () => {
    await expect(comment({ body: '😀'.repeat(100_000) })).resolves.toBeTruthy();
    await expect(comment({ body: 'あ'.repeat(100_001) })).rejects.toThrow(/CHECK/);
  });

  test('消していないコメントの本文は空にできず、消したコメントの本文は空', async () => {
    await expect(comment({ body: '' })).rejects.toThrow(/CHECK/);
    await expect(comment({ body: '残った本文', deletedAt: AT, deletedBy: 'self' })).rejects.toThrow(/CHECK/);
    await expect(comment({ body: '', deletedAt: AT, deletedBy: 'self' })).resolves.toBeTruthy();
  });

  test('消した日時と消した人は、両方入るか両方空', async () => {
    await expect(comment({ body: '', deletedAt: AT, deletedBy: null })).rejects.toThrow(/CHECK/);
    await expect(comment({ body: '本文', deletedAt: null, deletedBy: 'self' })).rejects.toThrow(/CHECK/);
  });
});

describe('attachments', () => {
  const targetColumns = ['task_id', 'story_id', 'epic_id', 'comment_id'] as const;

  async function setup() {
    const org = await createOrganization();
    const uploader = await createUser(org);
    const ws = await createWorkspace(org, uploader.id);
    const epic = await createEpic(org, ws.id, uploader.id);
    const story = await createStory(org, ws.id, uploader.id, { epic_id: epic.id });
    const task = await createTask(org, ws.id, uploader.id, { story_id: story.id });
    const comment = await createComment(org, ws.id, task.id, uploader.id);
    const targets = { task_id: task.id, story_id: story.id, epic_id: epic.id, comment_id: comment.id };

    function attachment(
      columns: Partial<Record<(typeof targetColumns)[number], string | null>> & {
        attached_at?: string | null;
        size_bytes?: number | string;
        object_key?: string | Uint8Array;
        file_name?: string | Uint8Array;
        content_type?: string | Uint8Array;
      } = {},
    ) {
      const attachmentId = id();
      return run(
        `INSERT INTO attachments (id, workspace_id, task_id, story_id, epic_id, comment_id, object_key, file_name, content_type, size_bytes, uploaded_by, attached_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        attachmentId,
        ws.id,
        columns.task_id ?? null,
        columns.story_id ?? null,
        columns.epic_id ?? null,
        columns.comment_id ?? null,
        columns.object_key ?? `${org.id}/${ws.id}/${attachmentId}`,
        columns.file_name ?? '手順.txt',
        columns.content_type ?? 'text/plain',
        columns.size_bytes ?? 1,
        uploader.id,
        columns.attached_at ?? null,
        AT,
      );
    }
    return { attachment, targets };
  }

  test.each(Array.from({ length: 16 }, (_, mask) => mask))(
    '付く先の組み合わせ %i は、多くても1つのときだけ保存できる',
    async (mask) => {
      const { attachment, targets } = await setup();
      const selected = targetColumns.filter((_, index) => mask & (1 << index));
      const columns = Object.fromEntries(selected.map((column) => [column, targets[column]]));
      const result = attachment({ ...columns, attached_at: selected.length ? AT : null });
      await (selected.length <= 1 ? expect(result).resolves.toBeTruthy() : expect(result).rejects.toThrow(/CHECK/));
    },
  );

  test.each(targetColumns)('%s があるとき attached_at を空にできない', async (column) => {
    const { attachment, targets } = await setup();
    await expect(attachment({ [column]: targets[column], attached_at: null })).rejects.toThrow(/CHECK/);
  });

  test('付く先のない行に attached_at を入れられない', async () => {
    const { attachment } = await setup();
    await expect(attachment({ attached_at: AT })).rejects.toThrow(/CHECK/);
  });

  test.each([1, 52428800])('size_bytes の境界 %i は保存できる', async (size_bytes) => {
    const { attachment } = await setup();
    await expect(attachment({ size_bytes })).resolves.toBeTruthy();
  });

  test.each([-1, 0, 52428801])('size_bytes の範囲外 %i は保存できない', async (size_bytes) => {
    const { attachment } = await setup();
    await expect(attachment({ size_bytes })).rejects.toThrow(/CHECK/);
  });

  // INTEGER の列は整数に直せない値をそのまま REAL か TEXT で持つので、型も CHECK で断る
  test.each([1.5, '1.5'])('size_bytes の整数でない値 %s は保存できない', async (size_bytes) => {
    const { attachment } = await setup();
    await expect(attachment({ size_bytes })).rejects.toThrow(/CHECK/);
  });

  test.each(['a', 'あ'.repeat(255)])('file_name は 1〜255 字なら保存できる（%#）', async (file_name) => {
    const { attachment } = await setup();
    await expect(attachment({ file_name })).resolves.toBeTruthy();
  });

  test.each(['', 'あ'.repeat(256)])('file_name は空と 256 字以上を保存できない（%#）', async (file_name) => {
    const { attachment } = await setup();
    await expect(attachment({ file_name })).rejects.toThrow(/CHECK/);
  });

  test('content_type と object_key は空文字を保存できない', async () => {
    const { attachment } = await setup();
    await expect(attachment({ content_type: '' })).rejects.toThrow(/CHECK/);
    await expect(attachment({ object_key: '' })).rejects.toThrow(/CHECK/);
  });

  // BLOB で渡すと length がバイト数を数え、空文字の比較もすり抜けるので、TEXT の型も CHECK で断る
  test.each(['file_name', 'content_type', 'object_key'] as const)('%s は BLOB で保存できない', async (column) => {
    const { attachment } = await setup();
    await expect(attachment({ [column]: new TextEncoder().encode('手順.txt') })).rejects.toThrow(/CHECK/);
  });

  test.each(['workspace_id', 'uploaded_by'])('外部キーの検査の %s は索引で引く', async (column) => {
    const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN SELECT id FROM attachments WHERE ${column} = ?`)
      .bind(id())
      .all<{ detail: string }>();
    expect(results.map((row) => row.detail).join('\n')).toContain(`USING INDEX attachments_${column}`);
  });

  test('object_key は、別の ID の添付でも重ねられない', async () => {
    const { attachment } = await setup();
    const object_key = `organization/workspace/${id()}`;
    await expect(attachment({ object_key })).resolves.toBeTruthy();
    await expect(attachment({ object_key })).rejects.toThrow(/UNIQUE/);
    await expect(attachment()).resolves.toBeTruthy();
  });

  test.each(targetColumns)('%s ごとの一覧は索引で引く', async (column) => {
    const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN SELECT id FROM attachments WHERE ${column} = ?`)
      .bind(id())
      .all<{ detail: string }>();
    expect(results.map((row) => row.detail).join('\n')).toContain(`USING INDEX attachments_${column}`);
  });

  // docs/data-model.md の「付く先のない行を消す定期処理」の文の内側の SELECT。組織のワークスペースで絞るので、
  // 部分索引の先頭は workspace_id にする（created_at だけだと workspace_id の索引が選ばれ、付いた行までなめる）
  test('付く先のない期限切れの行は、組織のワークスペースごとに部分索引で引く', async () => {
    const { results } = await env.DB.prepare(
      `EXPLAIN QUERY PLAN SELECT id FROM attachments WHERE workspace_id IN (SELECT id FROM workspaces WHERE organization_id = ?) AND attached_at IS NULL AND created_at < ? LIMIT 50`,
    )
      .bind(id(), AT)
      .all<{ detail: string }>();
    const plan = results.map((row) => row.detail).join('\n');
    expect(plan).toContain('USING INDEX attachments_workspace_created_at_unattached');
    expect(plan).not.toMatch(/INDEX attachments_workspace_id\b/);
  });
});

describe('task_field_values', () => {
  async function setup() {
    const { userId, workspaceId } = await workspace();
    const taskId = id();
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 0, 'backlog', 'タスク', 'a0', ?, ?, ?)`,
      taskId,
      workspaceId,
      userId,
      AT,
      AT,
    );
    const fieldId = id();
    await run(
      `INSERT INTO detail_fields (id, workspace_id, name, position, created_at, updated_at) VALUES (?, ?, '受け入れ基準', 'a0', ?, ?)`,
      fieldId,
      workspaceId,
      AT,
      AT,
    );
    return { userId, taskId, fieldId };
  }

  function value(columns: { taskId: string; fieldId: string; userId: string; body?: string }) {
    return run(
      `INSERT INTO task_field_values (task_id, field_id, value_md, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)`,
      columns.taskId,
      columns.fieldId,
      columns.body ?? '- 確かめる手順がある',
      columns.userId,
      AT,
    );
  }

  test('1 タスクの 1 つの欄に値は 1 行。別の欄は書ける', async () => {
    const { userId, taskId, fieldId } = await setup();
    await expect(value({ taskId, fieldId, userId })).resolves.toBeTruthy();
    await expect(value({ taskId, fieldId, userId })).rejects.toThrow(/UNIQUE|PRIMARY/);
  });

  test('値は空にできず（空は行を消す）、10 万字まで。字数はコードポイントで数える', async () => {
    const { userId, taskId, fieldId } = await setup();
    await expect(value({ taskId, fieldId, userId, body: '' })).rejects.toThrow(/CHECK/);
    await expect(value({ taskId, fieldId, userId, body: 'あ'.repeat(100_001) })).rejects.toThrow(/CHECK/);
    await expect(value({ taskId, fieldId, userId, body: '😀'.repeat(100_000) })).resolves.toBeTruthy();
  });

  test('無いタスク、無い欄、無い人を指せない', async () => {
    const { userId, taskId, fieldId } = await setup();
    await expect(value({ taskId: id(), fieldId, userId })).rejects.toThrow(/FOREIGN KEY/);
    await expect(value({ taskId, fieldId: id(), userId })).rejects.toThrow(/FOREIGN KEY/);
    await expect(value({ taskId, fieldId, userId: id() })).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe('sprint_entries', () => {
  async function taskAndSprint() {
    const { userId, workspaceId } = await workspace();
    const taskId = id();
    const sprintId = id();
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 0, 'backlog', 'タスク', 'a0', ?, ?, ?)`,
      taskId,
      workspaceId,
      userId,
      AT,
      AT,
    );
    await run(
      `INSERT INTO sprints (id, workspace_id, start_on, end_on, status, created_at, updated_at) VALUES (?, ?, '2026-11-02', '2026-11-15', 'planned', ?, ?)`,
      sprintId,
      workspaceId,
      AT,
      AT,
    );
    const entry = (endedAt: string | null, outcome: string | null) =>
      run(
        `INSERT INTO sprint_entries (id, workspace_id, sprint_id, task_id, added_at, added_by, ended_at, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id(),
        workspaceId,
        sprintId,
        taskId,
        AT,
        userId,
        endedAt,
        outcome,
      );
    return { entry };
  }

  test('1つのタスクが入っている行（ended_at が空）は1つ。出た行はいくつでも持てる', async () => {
    const { entry } = await taskAndSprint();
    await expect(entry(AT, 'removed')).resolves.toBeTruthy();
    await expect(entry(AT, 'removed')).resolves.toBeTruthy();
    await expect(entry(null, null)).resolves.toBeTruthy();
    await expect(entry(null, null)).rejects.toThrow(/UNIQUE/);
  });

  test('出た日時と出方は、両方入るか両方空。出方は completed、carried_over、removed のどれか', async () => {
    const { entry } = await taskAndSprint();
    await expect(entry(AT, null)).rejects.toThrow(/CHECK/);
    await expect(entry(null, 'removed')).rejects.toThrow(/CHECK/);
    await expect(entry(AT, 'deleted')).rejects.toThrow(/CHECK/);
    await expect(entry(AT, 'completed')).resolves.toBeTruthy();
    await expect(entry(AT, 'carried_over')).resolves.toBeTruthy();
  });
});

// ストーリーをスプリントに入れる形（#1931、親 #1930）。スプリントの出入りと完了の記録は、ストーリーか親のないサブタスクの
// どちらか一方を指す。作業ログ（work_logs）も課題のどちらか一方を指す
describe('ストーリーと親のないサブタスクを指す行', () => {
  async function fixture() {
    const { userId, workspaceId } = await workspace();
    const taskId = id();
    const storyId = id();
    const sprintId = id();
    await run(
      `INSERT INTO stories (id, workspace_id, title, created_by, position, created_at, updated_at) VALUES (?, ?, 'ストーリー', ?, 'a0', ?, ?)`,
      storyId,
      workspaceId,
      userId,
      AT,
      AT,
    );
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 0, 'backlog', 'タスク', 'a0', ?, ?, ?)`,
      taskId,
      workspaceId,
      userId,
      AT,
      AT,
    );
    await run(
      `INSERT INTO sprints (id, workspace_id, start_on, end_on, status, created_at, updated_at) VALUES (?, ?, '2026-11-02', '2026-11-15', 'planned', ?, ?)`,
      sprintId,
      workspaceId,
      AT,
      AT,
    );
    const entry = (target: { taskId?: string; storyId?: string }, endedAt: string | null = null) =>
      run(
        `INSERT INTO sprint_entries (id, workspace_id, sprint_id, task_id, story_id, added_at, added_by, ended_at, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id(),
        workspaceId,
        sprintId,
        target.taskId ?? null,
        target.storyId ?? null,
        AT,
        userId,
        endedAt,
        endedAt === null ? null : 'removed',
      );
    const completion = (target: { taskId?: string; storyId?: string }) =>
      run(
        `INSERT INTO completions (id, workspace_id, task_id, story_id, completed_at, completed_by, points, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 3, ?, ?)`,
        id(),
        workspaceId,
        target.taskId ?? null,
        target.storyId ?? null,
        AT,
        userId,
        AT,
        AT,
      );
    const workLog = (
      target: { taskId?: string; storyId?: string },
      values: { workedOn?: string; minutes?: number } = {},
    ) =>
      run(
        `INSERT INTO work_logs (id, workspace_id, story_id, task_id, user_id, worked_on, minutes, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'メモ', ?, ?)`,
        id(),
        workspaceId,
        target.storyId ?? null,
        target.taskId ?? null,
        userId,
        values.workedOn ?? '2026-11-03',
        values.minutes ?? 30,
        AT,
        AT,
      );
    return { taskId, storyId, sprintId, entry, completion, workLog };
  }

  test('スプリントの出入りの行は、タスクかストーリーのどちらか一方だけを指す', async () => {
    const { taskId, storyId, entry } = await fixture();
    await expect(entry({})).rejects.toThrow(/CHECK/);
    await expect(entry({ taskId, storyId })).rejects.toThrow(/CHECK/);
    await expect(entry({ taskId })).resolves.toBeTruthy();
    await expect(entry({ storyId })).resolves.toBeTruthy();
  });

  test('1つのストーリーが入っている行（ended_at が空）は1つ。出た行はいくつでも持てる', async () => {
    const { storyId, entry } = await fixture();
    await expect(entry({ storyId }, AT)).resolves.toBeTruthy();
    await expect(entry({ storyId }, AT)).resolves.toBeTruthy();
    await expect(entry({ storyId })).resolves.toBeTruthy();
    await expect(entry({ storyId })).rejects.toThrow(/UNIQUE/);
  });

  test('完了の記録は、タスクかストーリーのどちらか一方だけを指す', async () => {
    const { taskId, storyId, completion } = await fixture();
    await expect(completion({})).rejects.toThrow(/CHECK/);
    await expect(completion({ taskId, storyId })).rejects.toThrow(/CHECK/);
    await expect(completion({ taskId })).resolves.toBeTruthy();
    await expect(completion({ storyId })).resolves.toBeTruthy();
    await expect(completion({ storyId: id() })).rejects.toThrow(/FOREIGN KEY/);
  });

  test('ストーリーのスプリント、ポイント、見積もり時間、塊の中の並び', async () => {
    const { storyId, sprintId } = await fixture();
    const update = (column: string, value: unknown) =>
      run(`UPDATE stories SET ${column} = ? WHERE id = ?`, value, storyId);
    await expect(update('sprint_id', sprintId)).resolves.toBeTruthy();
    await expect(update('sprint_id', id())).rejects.toThrow(/FOREIGN KEY/);
    for (const points of [0, 1, 2, 3, 5, 8, 13, null]) await expect(update('points', points)).resolves.toBeTruthy();
    for (const points of [4, -1, 21]) await expect(update('points', points)).rejects.toThrow(/CHECK/);
    for (const minutes of [0, 100000, null]) await expect(update('estimate_minutes', minutes)).resolves.toBeTruthy();
    for (const minutes of [-1, 100001, 1.5, 'abc']) {
      await expect(update('estimate_minutes', minutes)).rejects.toThrow(/CHECK/);
    }
    await expect(update('plan_position', 'a0')).resolves.toBeTruthy();
  });

  test('サブタスクの見積もり時間は 0〜100000 の整数', async () => {
    const { taskId } = await fixture();
    const update = (value: unknown) => run(`UPDATE tasks SET estimate_minutes = ? WHERE id = ?`, value, taskId);
    await expect(update(90)).resolves.toBeTruthy();
    await expect(update(null)).resolves.toBeTruthy();
    for (const value of [-1, 100001, 1.5, 'abc']) await expect(update(value)).rejects.toThrow(/CHECK/);
  });

  test('作業ログは課題のどちらか一方を指し、日付と 1〜1440 分の時間を持つ', async () => {
    const { taskId, storyId, workLog } = await fixture();
    await expect(workLog({})).rejects.toThrow(/CHECK/);
    await expect(workLog({ taskId, storyId })).rejects.toThrow(/CHECK/);
    await expect(workLog({ taskId })).resolves.toBeTruthy();
    await expect(workLog({ storyId })).resolves.toBeTruthy();
    await expect(workLog({ taskId }, { workedOn: '2026-02-30' })).rejects.toThrow(/CHECK/);
    await expect(workLog({ taskId }, { minutes: 0 })).rejects.toThrow(/CHECK/);
    await expect(workLog({ taskId }, { minutes: 1440 })).resolves.toBeTruthy();
    await expect(workLog({ taskId }, { minutes: 1441 })).rejects.toThrow(/CHECK/);
    await expect(workLog({ taskId }, { minutes: 1.5 })).rejects.toThrow(/CHECK/);
    await expect(workLog({ taskId: id() })).rejects.toThrow(/FOREIGN KEY/);
  });
});

// organizations.kind（'team' | 'personal'）と、自分用の組織が1アカウントに1つだけの部分 UNIQUE 索引（#733）
describe('organizations.kind', () => {
  async function account(): Promise<string> {
    const accountId = id();
    await run(`INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)`, accountId, AT, AT);
    return accountId;
  }

  async function insertOrganization(options: { kind?: string; createdBy?: string | null; slug?: string }) {
    const slug = options.slug ?? `org-${id().slice(0, 8)}`;
    const columns = ['id', 'slug', 'name', 'created_by_operator', 'created_by_account_id', 'created_at', 'updated_at'];
    const values: unknown[] = [id(), slug, '組織', 'self-service', options.createdBy ?? null, AT, AT];
    if (options.kind !== undefined) {
      columns.push('kind');
      values.push(options.kind);
    }
    await run(
      `INSERT INTO organizations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      ...values,
    );
    return slug;
  }

  async function kindOf(slug: string): Promise<unknown> {
    const row = await env.DB.prepare(`SELECT kind FROM organizations WHERE slug = ?`)
      .bind(slug)
      .first<{ kind: string }>();
    return row?.kind;
  }

  test('kind を省くと team になる', async () => {
    expect(await kindOf(await insertOrganization({}))).toBe('team');
  });

  test.each(['team', 'personal'])('%s は通る', async (kind) => {
    expect(await kindOf(await insertOrganization({ kind }))).toBe(kind);
  });

  test.each(['', 'Team', 'PERSONAL', 'personal ', 'solo', 'enterprise'])('%j は CHECK に当たる', async (kind) => {
    await expect(insertOrganization({ kind })).rejects.toThrow(/CHECK/);
  });

  test('NULL は NOT NULL に当たる', async () => {
    await expect(
      run(
        `INSERT INTO organizations (id, slug, name, kind, created_by_operator, created_at, updated_at) VALUES (?, ?, '組織', NULL, 'self-service', ?, ?)`,
        id(),
        `org-${id().slice(0, 8)}`,
        AT,
        AT,
      ),
    ).rejects.toThrow(/NOT NULL/);
  });

  test('列の定義は TEXT NOT NULL で、既定は team', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name, type, "notnull", dflt_value FROM pragma_table_info('organizations') WHERE name = 'kind'`,
    ).all<{
      type: string;
      notnull: number;
      dflt_value: string | null;
    }>();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ type: 'TEXT', notnull: 1 });
    expect(results[0]!.dflt_value).toContain('team');
  });

  test('同じ作成者の自分用の2つ目は UNIQUE に当たる', async () => {
    const owner = await account();
    await insertOrganization({ kind: 'personal', createdBy: owner });
    await expect(insertOrganization({ kind: 'personal', createdBy: owner })).rejects.toThrow(/UNIQUE/);
  });

  test('作成者が違えば、自分用は何人分でも入る', async () => {
    await insertOrganization({ kind: 'personal', createdBy: await account() });
    await expect(insertOrganization({ kind: 'personal', createdBy: await account() })).resolves.toBeTypeOf('string');
  });

  test('同じ作成者でも、team は何件でも入る（お試しの上限は処理が守る）', async () => {
    const owner = await account();
    await insertOrganization({ kind: 'team', createdBy: owner });
    await insertOrganization({ kind: 'team', createdBy: owner });
    await expect(insertOrganization({ createdBy: owner })).resolves.toBeTypeOf('string');
  });

  test('同じ作成者が自分用と team を1つずつ持てる（順序によらない）', async () => {
    const first = await account();
    await insertOrganization({ kind: 'personal', createdBy: first });
    await expect(insertOrganization({ kind: 'team', createdBy: first })).resolves.toBeTypeOf('string');
    const second = await account();
    await insertOrganization({ kind: 'team', createdBy: second });
    await expect(insertOrganization({ kind: 'personal', createdBy: second })).resolves.toBeTypeOf('string');
  });

  test('既存の行（kind を省いた行）は team で、同じ作成者の自分用を妨げない', async () => {
    const owner = await account();
    await insertOrganization({ createdBy: owner });
    await expect(insertOrganization({ kind: 'personal', createdBy: owner })).resolves.toBeTypeOf('string');
  });

  test('自分用の行を team に直すと、同じ作成者の自分用をもう1つ作れる（索引は kind が personal の行だけ）', async () => {
    const owner = await account();
    const slug = await insertOrganization({ kind: 'personal', createdBy: owner });
    await run(`UPDATE organizations SET kind = 'team' WHERE slug = ?`, slug);
    await expect(insertOrganization({ kind: 'personal', createdBy: owner })).resolves.toBeTypeOf('string');
  });

  test('team の行を personal に直すとき、同じ作成者の自分用が既にあれば UNIQUE に当たる', async () => {
    const owner = await account();
    await insertOrganization({ kind: 'personal', createdBy: owner });
    const slug = await insertOrganization({ kind: 'team', createdBy: owner });
    await expect(run(`UPDATE organizations SET kind = 'personal' WHERE slug = ?`, slug)).rejects.toThrow(/UNIQUE/);
  });

  test('部分索引は kind が personal の行だけを対象にする', async () => {
    const { results } = await env.DB.prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'organizations' AND sql LIKE '%created_by_account_id%' AND sql LIKE '%UNIQUE%'`,
    ).all<{ sql: string }>();
    expect(results).toHaveLength(1);
    expect(results[0]!.sql).toMatch(/WHERE\s+kind\s*=\s*'personal'/i);
  });
});

// 新しい列を省く旧版の INSERT は引き続き通し、書く場合だけ日時の形を守らせる。
describe('セッションの API トークンの確認日時', () => {
  async function insertSeen(value: unknown) {
    const accountId = id();
    await run(`INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)`, accountId, AT, AT);
    return run(
      `INSERT INTO sessions (token_hash, account_id, created_at, last_used_at, expires_at, api_token_seen_at) VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),
      accountId,
      AT,
      AT,
      AT,
      value,
    );
  }

  test.each([null, AT])('NULL と UTC のミリ秒日時 %s を持てる', async (value) => {
    await expect(insertSeen(value)).resolves.toBeDefined();
  });

  test.each([
    'not-a-date',
    '2026-10-20',
    '2026-10-20T00:00:00Z',
    '2026-10-20T00:00:00.000+09:00',
    '2026-13-20T00:00:00.000Z',
  ])('正規の UTC 日時でない %s は拒む', async (value) => {
    await expect(insertSeen(value)).rejects.toThrow(/CHECK/);
  });
});

// 旧コードが列を省略しても書ける。日時の暦としての妥当性は認証時にも検査する。
describe('組織ごとの認証日時の nullable CHECK', () => {
  test('ユーザーの cutoff は NULL と UTC 日時を許し、日時でない値を拒む', async () => {
    const orgId = await organization();
    const userId = await user(orgId);
    for (const value of [AT, null]) {
      await expect(
        run('UPDATE users SET credentials_not_before = ? WHERE id = ?', value, userId),
      ).resolves.toBeDefined();
    }
    for (const value of ['', 'not-a-date', '2026-10-20T00:00:00+09:00']) {
      await expect(run('UPDATE users SET credentials_not_before = ? WHERE id = ?', value, userId)).rejects.toThrow();
    }
  });

  test('トークンの発行元日時は NULL と UTC 日時を許し、日時でない値を拒む', async () => {
    const accountId = id();
    const hash = id().replaceAll('-', '').repeat(2);
    await run('INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)', accountId, AT, AT);
    await run(
      "INSERT INTO api_tokens (token_hash, account_id, name, scope, created_at, expires_at) VALUES (?, ?, '認証', 'read', ?, ?)",
      hash,
      accountId,
      AT,
      CLAIM_EXPIRES_AT,
    );
    for (const value of [AT, null]) {
      await expect(
        run('UPDATE api_tokens SET authenticated_at = ? WHERE token_hash = ?', value, hash),
      ).resolves.toBeDefined();
    }
    for (const value of ['', 'not-a-date', '2026-10-20T00:00:00+09:00']) {
      await expect(
        run('UPDATE api_tokens SET authenticated_at = ? WHERE token_hash = ?', value, hash),
      ).rejects.toThrow();
    }
  });
});

describe('connections と task_sources', () => {
  async function setup() {
    const { orgId, userId, workspaceId } = await workspace();
    const connectionId = id();
    await insertConnection({ connectionId, workspaceId, userId });
    const taskId = id();
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 1, 'inbox', '取り込んだタスク', 'a0', ?, ?, ?)`,
      taskId,
      workspaceId,
      userId,
      AT,
      AT,
    );
    return { orgId, userId, workspaceId, connectionId, taskId };
  }

  function insertConnection(c: {
    connectionId: string;
    workspaceId: string;
    userId: string;
    status?: string;
    stoppedReason?: string | null;
    scopeMode?: string;
  }) {
    return run(
      `INSERT INTO connections (id, workspace_id, owner_user_id, provider, name, status, stopped_reason, scope_mode, created_at, updated_at) VALUES (?, ?, ?, 'github', '接続', ?, ?, ?, ?, ?)`,
      c.connectionId,
      c.workspaceId,
      c.userId,
      c.status ?? 'active',
      c.stoppedReason ?? null,
      c.scopeMode ?? 'include',
      AT,
      AT,
    );
  }

  function insertSource(s: {
    taskId: string;
    workspaceId: string;
    connectionId: string;
    kind?: string;
    sourceId?: string;
    reviewer?: string;
  }) {
    return run(
      `INSERT INTO task_sources (task_id, workspace_id, connection_id, provider, source_kind, source_id, reviewer_source_id, source_key, source_url, source_container_id, source_container_name, source_status, source_updated_at, last_seen_at, created_at, updated_at) VALUES (?, ?, ?, 'github', ?, ?, ?, 'a/b#1', 'https://github.com/a/b/issues/1', '1', 'a/b', 'open', ?, ?, ?, ?)`,
      s.taskId,
      s.workspaceId,
      s.connectionId,
      s.kind ?? 'issue',
      s.sourceId ?? 'node-1',
      s.reviewer ?? '',
      AT,
      AT,
      AT,
      AT,
    );
  }

  test('停止の理由は、停止のときだけ入る。状態と範囲の方式は決まった値だけ', async () => {
    const { userId, workspaceId } = await setup();
    const base = { workspaceId, userId };
    await expect(
      insertConnection({ ...base, connectionId: id(), status: 'stopped', stoppedReason: 'owner' }),
    ).resolves.toBeTruthy();
    await expect(insertConnection({ ...base, connectionId: id(), status: 'stopped' })).rejects.toThrow(/CHECK/);
    await expect(insertConnection({ ...base, connectionId: id(), stoppedReason: 'owner' })).rejects.toThrow(/CHECK/);
    await expect(insertConnection({ ...base, connectionId: id(), status: 'paused' })).rejects.toThrow(/CHECK/);
    await expect(insertConnection({ ...base, connectionId: id(), scopeMode: 'all' })).rejects.toThrow(/CHECK/);
  });

  test('同じ項目は1件。レビュー依頼だけレビュアーごとに分かれる', async () => {
    const { workspaceId, connectionId, taskId, userId } = await setup();
    await expect(insertSource({ taskId, workspaceId, connectionId })).resolves.toBeTruthy();
    const other = id();
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 1, 'inbox', '別のタスク', 'a1', ?, ?, ?)`,
      other,
      workspaceId,
      userId,
      AT,
      AT,
    );
    await expect(insertSource({ taskId: other, workspaceId, connectionId })).rejects.toThrow(/UNIQUE/);
    await expect(
      insertSource({ taskId: other, workspaceId, connectionId, kind: 'review_request', reviewer: 'u1' }),
    ).resolves.toBeTruthy();
    await expect(insertSource({ taskId: id(), workspaceId, connectionId, sourceId: 'node-2' })).rejects.toThrow(
      /FOREIGN KEY/,
    );
    await expect(
      insertSource({ taskId: other, workspaceId, connectionId, kind: 'epic', sourceId: 'node-3' }),
    ).rejects.toThrow(/CHECK/);
  });

  test('停止の理由は6つの値だけ。範囲の方式は include と exclude', async () => {
    const { userId, workspaceId } = await setup();
    const base = { workspaceId, userId, status: 'stopped' };
    for (const reason of ['auth_failed', 'owner', 'leader', 'member_left', 'workspace_closed', 'user_disabled']) {
      await expect(insertConnection({ ...base, connectionId: id(), stoppedReason: reason })).resolves.toBeTruthy();
    }
    await expect(insertConnection({ ...base, connectionId: id(), stoppedReason: 'bogus' })).rejects.toThrow(/CHECK/);
    await expect(
      insertConnection({ workspaceId, userId, connectionId: id(), scopeMode: 'exclude' }),
    ).resolves.toBeTruthy();
  });

  test('JSON の列は JSON だけ。壊れた値は入らない', async () => {
    const { connectionId, taskId } = await setup();
    for (const column of ['settings_json', 'sync_state_json', 'reconcile_state_json']) {
      await expect(run(`UPDATE connections SET ${column} = '{not json' WHERE id = ?`, connectionId)).rejects.toThrow(
        /CHECK/,
      );
    }
    const insertPayload = (json: string) =>
      run(`INSERT INTO task_source_payloads (task_id, payload_json, updated_at) VALUES (?, ?, ?)`, taskId, json, AT);
    await expect(insertPayload('{"a":')).rejects.toThrow(/CHECK/);
    await expect(insertPayload('{"a":1}')).resolves.toBeTruthy();
  });

  test('応答の保存世代は 0 以上の安全な整数だけ入る', async () => {
    const { orgId, taskId } = await setup();
    await run(`INSERT INTO task_source_payloads (task_id, payload_json, updated_at) VALUES (?, '{}', ?)`, taskId, AT);
    await run(
      `INSERT INTO source_payload_cleanup_generations (organization_id, minimum_generation) VALUES (?, 0)`,
      orgId,
    );
    const columns = [
      ['organizations', 'source_payload_generation', 'id', orgId],
      ['task_source_payloads', 'storage_generation', 'task_id', taskId],
      ['source_payload_cleanup_generations', 'minimum_generation', 'organization_id', orgId],
    ] as const;
    for (const value of [0, Number.MAX_SAFE_INTEGER]) {
      for (const [table, column, key, id] of columns) {
        await expect(run(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`, value, id)).resolves.toBeTruthy();
      }
    }
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      for (const [table, column, key, id] of columns) {
        await expect(run(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`, value, id)).rejects.toThrow(/CHECK/);
      }
    }
  });

  test('応答の消去予定はミリ秒のある UTC の日時か NULL だけ入る', async () => {
    const orgId = await organization();
    const setDueAt = (value: string | null) =>
      run(`UPDATE organizations SET source_payload_cleanup_due_at = ? WHERE id = ?`, value, orgId);
    await expect(setDueAt('2026-11-07T15:00:00.000Z')).resolves.toBeTruthy();
    await expect(setDueAt(null)).resolves.toBeTruthy();
    await expect(setDueAt('2026-11-07T15:00:00Z')).rejects.toThrow(/CHECK/);
    await expect(setDueAt('2026-11-07T15:00:00.000+09:00')).rejects.toThrow(/CHECK/);
  });

  test('認証情報の3列は組で入り、削除した接続には残らない', async () => {
    const { connectionId } = await setup();
    await expect(run(`UPDATE connections SET credential_ciphertext = 'x' WHERE id = ?`, connectionId)).rejects.toThrow(
      /CHECK/,
    );
    await run(
      `UPDATE connections SET credential_ciphertext = 'x', credential_key_version = 1, credential_last4 = 'abcd' WHERE id = ?`,
      connectionId,
    );
    await expect(run(`UPDATE connections SET deleted_at = ? WHERE id = ?`, AT, connectionId)).rejects.toThrow(/CHECK/);
    await expect(
      run(
        `UPDATE connections SET deleted_at = ?, credential_ciphertext = NULL, credential_key_version = NULL, credential_last4 = NULL WHERE id = ?`,
        AT,
        connectionId,
      ),
    ).resolves.toBeTruthy();
  });

  test('0/1 の列は 0 と 1 だけ。期限は日付だけ。レビュアーの ID はレビュー依頼のときだけ', async () => {
    const { workspaceId, connectionId, taskId } = await setup();
    await insertSource({ taskId, workspaceId, connectionId });
    await expect(run(`UPDATE connections SET ignore_source_due = 2 WHERE id = ?`, connectionId)).rejects.toThrow(
      /CHECK/,
    );
    await expect(run(`UPDATE task_sources SET is_source_done = 2 WHERE task_id = ?`, taskId)).rejects.toThrow(/CHECK/);
    await expect(
      run(`UPDATE task_sources SET source_due_on = '2026-11-07T15:00:00Z' WHERE task_id = ?`, taskId),
    ).rejects.toThrow(/CHECK/);
    await expect(
      run(`UPDATE task_sources SET source_due_on = '2026-11-07' WHERE task_id = ?`, taskId),
    ).resolves.toBeTruthy();
    await expect(run(`UPDATE task_sources SET reviewer_source_id = 'u9' WHERE task_id = ?`, taskId)).rejects.toThrow(
      /CHECK/,
    );
    await expect(
      run(`UPDATE task_sources SET source_kind = 'review_request' WHERE task_id = ?`, taskId),
    ).rejects.toThrow(/CHECK/);
    await run(`INSERT INTO task_source_payloads (task_id, payload_json, updated_at) VALUES (?, '{}', ?)`, taskId, AT);
    await expect(run(`UPDATE task_source_payloads SET is_truncated = 2 WHERE task_id = ?`, taskId)).rejects.toThrow(
      /CHECK/,
    );
  });

  test('一意のキーは、ワークスペース、種類、種別、ID、レビュアーのどれが違っても別の項目', async () => {
    const { userId, workspaceId, connectionId } = await setup();
    const task = async (ws: string) => {
      const taskId = id();
      await run(
        `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 1, 'inbox', 'タスク', 'a0', ?, ?, ?)`,
        taskId,
        ws,
        userId,
        AT,
        AT,
      );
      return taskId;
    };
    const review = { workspaceId, connectionId, kind: 'review_request', sourceId: 'pr-1' };
    await expect(insertSource({ ...review, taskId: await task(workspaceId), reviewer: 'u1' })).resolves.toBeTruthy();
    await expect(insertSource({ ...review, taskId: await task(workspaceId), reviewer: 'u2' })).resolves.toBeTruthy();
    await expect(insertSource({ ...review, taskId: await task(workspaceId), reviewer: 'u1' })).rejects.toThrow(
      /UNIQUE/,
    );
    // 別のワークスペースの同じ項目は別
    const other = await workspace();
    const otherConnection = id();
    await insertConnection({ connectionId: otherConnection, workspaceId: other.workspaceId, userId: other.userId });
    const otherTask = id();
    await run(
      `INSERT INTO tasks (id, workspace_id, is_imported, tray, title, position, created_by, created_at, updated_at) VALUES (?, ?, 1, 'inbox', 'タスク', 'a0', ?, ?, ?)`,
      otherTask,
      other.workspaceId,
      other.userId,
      AT,
      AT,
    );
    await expect(
      insertSource({
        ...review,
        workspaceId: other.workspaceId,
        connectionId: otherConnection,
        taskId: otherTask,
        reviewer: 'u1',
      }),
    ).resolves.toBeTruthy();
    // 取り込み元の種類だけ違う同じ ID は別
    const sameId = await task(workspaceId);
    await run(
      `INSERT INTO task_sources (task_id, workspace_id, connection_id, provider, source_kind, source_id, source_key, source_url, source_container_id, source_container_name, source_status, source_updated_at, last_seen_at, created_at, updated_at) VALUES (?, ?, ?, 'backlog', 'issue', 'x', 'K-1', 'https://example.test/K-1', '1', 'K', 'open', ?, ?, ?, ?)`,
      sameId,
      workspaceId,
      connectionId,
      AT,
      AT,
      AT,
      AT,
    );
    const sameId2 = await task(workspaceId);
    await expect(insertSource({ taskId: sameId2, workspaceId, connectionId, sourceId: 'x' })).resolves.toBeTruthy();
  });

  test('範囲と状態の対応は、同じ組を2件持てない。無い列と無い接続は指せない', async () => {
    const { workspaceId, connectionId } = await setup();
    const scope = (cid: string) =>
      run(
        `INSERT INTO connection_scopes (connection_id, scope_kind, source_id, source_name) VALUES (?, 'github_repo', '1', 'a/b')`,
        cid,
      );
    await expect(scope(connectionId)).resolves.toBeTruthy();
    await expect(scope(connectionId)).rejects.toThrow(/UNIQUE|PRIMARY/);
    await expect(scope(id())).rejects.toThrow(/FOREIGN KEY/);
    const columnId = id();
    await run(
      `INSERT INTO board_columns (id, workspace_id, name, position, created_at, updated_at) VALUES (?, ?, '進行中', 'a0', ?, ?)`,
      columnId,
      workspaceId,
      AT,
      AT,
    );
    const mapping = (cid: string, col: string) =>
      run(
        `INSERT INTO connection_status_mappings (connection_id, source_status, column_id) VALUES (?, 'open', ?)`,
        cid,
        col,
      );
    await expect(mapping(connectionId, columnId)).resolves.toBeTruthy();
    await expect(mapping(connectionId, columnId)).rejects.toThrow(/UNIQUE|PRIMARY/);
    await expect(
      run(
        `INSERT INTO connection_status_mappings (connection_id, source_status, column_id) VALUES (?, 'closed', ?)`,
        connectionId,
        id(),
      ),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe('アカウントのプロフィール', () => {
  async function profileAccount() {
    const accountId = id();
    await run('INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)', accountId, AT, AT);
    return accountId;
  }
  const insertProfile = (accountId: string, name = 'ユイ', title = '', at = AT) =>
    run(
      'INSERT INTO account_profiles (account_id, name, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      accountId,
      name,
      title,
      at,
      at,
    );

  test('1アカウントに1行で、名前と肩書きは100コードポイントまで', async () => {
    const accountId = await profileAccount();
    await insertProfile(accountId, '🌸'.repeat(100), '🌸'.repeat(100));
    await expect(insertProfile(accountId)).rejects.toThrow(/UNIQUE/);
  });
  test.each([
    ['', ''],
    ['名'.repeat(101), ''],
    ['ユイ', '名'.repeat(101)],
    ['ユ\u0000イ', ''],
    ['ユイ', '\u0000'],
  ])('名前と肩書きの長さやNULをDBでも断る（%j）', async (name, title) => {
    await expect(insertProfile(await profileAccount(), name, title)).rejects.toThrow(/CHECK/);
  });
  test('日時はUTCミリ秒形式だけを受け付ける', async () => {
    await expect(insertProfile(await profileAccount(), 'ユイ', '', '2026-11-08')).rejects.toThrow(/CHECK/);
  });
  test('存在しないアカウントには書けず、プロフィールを先に消さなければアカウントを消せない', async () => {
    await expect(insertProfile(id())).rejects.toThrow(/FOREIGN KEY/);
    const accountId = await profileAccount();
    await insertProfile(accountId);
    await expect(run('DELETE FROM accounts WHERE id = ?', accountId)).rejects.toThrow(/FOREIGN KEY/);
    await run('DELETE FROM account_profiles WHERE account_id = ?', accountId);
    await run('DELETE FROM accounts WHERE id = ?', accountId);
    const row = await env.DB.prepare('SELECT account_id FROM account_profiles WHERE account_id = ?')
      .bind(accountId)
      .first();
    expect(row).toBeNull();
  });
});

// お気に入りの対象、重複、参照と日時の制約。
async function favoriteSchemaFixture() {
  const organization = await createOrganization();
  const user = await createUser(organization);
  const workspace = await createWorkspace(organization, user.id);
  const task = await createTask(organization, workspace.id, user.id);
  const story = await createStory(organization, workspace.id, user.id);
  const epic = await createEpic(organization, workspace.id, user.id);
  return { organization, user, workspace, task, story, epic };
}

function insertFavoriteSchema(
  userId: string,
  workspaceId: string | null,
  taskId: string | null,
  storyId: string | null = null,
  epicId: string | null = null,
  wikiId: string | null = null,
  at = AT,
) {
  return env.DB.prepare(
    'INSERT INTO favorites (id,user_id,workspace_id,task_id,story_id,epic_id,wiki_page_id,created_at) VALUES (?,?,?,?,?,?,?,?)',
  )
    .bind(uuidv7(), userId, workspaceId, taskId, storyId, epicId, wikiId, at)
    .run();
}

test('お気に入りの対象はちょうど1つで、タスク・ストーリー・エピックにはワークスペースが要る', async () => {
  const f = await favoriteSchemaFixture();
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, f.task.id)).resolves.toMatchObject({ success: true });
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, null)).rejects.toThrow(/CHECK/);
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, f.task.id, f.story.id)).rejects.toThrow(/CHECK/);
  await expect(insertFavoriteSchema(f.user.id, null, f.task.id)).rejects.toThrow(/CHECK/);
});

test('対象ごとに本人との組が一意で、別の人は同じ対象を持てる', async () => {
  const f = await favoriteSchemaFixture();
  const other = await createUser(f.organization);
  for (const [task, story, epic] of [
    [f.task.id, null, null],
    [null, f.story.id, null],
    [null, null, f.epic.id],
  ]) {
    await insertFavoriteSchema(f.user.id, f.workspace.id, task!, story!, epic!);
    await insertFavoriteSchema(other.id, f.workspace.id, task!, story!, epic!);
    await expect(insertFavoriteSchema(f.user.id, f.workspace.id, task!, story!, epic!)).rejects.toThrow(/UNIQUE/);
  }
});

test('外部キーと作成日時の形を検査する', async () => {
  const f = await favoriteSchemaFixture();
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, uuidv7())).rejects.toThrow(/FOREIGN KEY/);
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, null, uuidv7())).rejects.toThrow(/FOREIGN KEY/);
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, null, null, uuidv7())).rejects.toThrow(/FOREIGN KEY/);
  await expect(insertFavoriteSchema(f.user.id, null, null, null, null, uuidv7())).rejects.toThrow(/FOREIGN KEY/);
  await expect(insertFavoriteSchema(uuidv7(), f.workspace.id, f.task.id)).rejects.toThrow(/FOREIGN KEY/);
  await expect(insertFavoriteSchema(f.user.id, uuidv7(), f.task.id)).rejects.toThrow(/FOREIGN KEY/);
  await expect(insertFavoriteSchema(f.user.id, f.workspace.id, f.task.id, null, null, null, 'invalid')).rejects.toThrow(
    /CHECK/,
  );
});

describe('delegatees と tasks.delegatee_id', () => {
  test.each(['', 'あ'.repeat(51)])('空と50字を超える名前を断る（%j）', async (name) => {
    const org = await createOrganization();
    await expect(createDelegatee(org, { name })).rejects.toThrow(/CHECK constraint failed/);
  });

  test('名前の両端は1字と50字。同じ名前はSQLの一意では制約しない', async () => {
    const org = await createOrganization();
    await createDelegatee(org, { name: 'あ' });
    await createDelegatee(org, { name: 'あ'.repeat(50) });
    await createDelegatee(org, { name: 'あ' });
  });

  test('依頼先は存在する組織だけを指す', async () => {
    const org = await createOrganization();
    await expect(createDelegatee(org, { organization_id: id() })).rejects.toThrow(/FOREIGN KEY constraint failed/);
  });

  test('タスクは依頼先なしで作れ、存在しない依頼先は指せない', async () => {
    const org = await createOrganization();
    const author = await createUser(org);
    const ws = await createWorkspace(org, author.id);
    expect((await createTask(org, ws.id, author.id)).delegatee_id).toBeNull();
    await expect(createTask(org, ws.id, author.id, { delegatee_id: id() })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  test('依頼先を参照したタスクがあれば、名簿の物理削除を断る', async () => {
    const org = await createOrganization();
    const author = await createUser(org);
    const ws = await createWorkspace(org, author.id);
    const delegatee = await createDelegatee(org);
    await createTask(org, ws.id, author.id, { delegatee_id: delegatee.id });
    await expect(run('DELETE FROM delegatees WHERE id = ?', delegatee.id)).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  test('未完了の依頼タスクを部分索引で引く', async () => {
    const plan = await env.DB.prepare(
      'EXPLAIN QUERY PLAN SELECT id FROM tasks WHERE delegatee_id = ? AND completed_at IS NULL',
    )
      .bind(id())
      .all<{ detail: string }>();
    expect(plan.results.some((row) => row.detail.includes('USING INDEX tasks_delegatee_completed'))).toBe(true);
  });

  test('名簿の一覧は組織と名前の部分索引で引く', async () => {
    const plan = await env.DB.prepare(
      'EXPLAIN QUERY PLAN SELECT id, name FROM delegatees WHERE organization_id = ? AND deleted_at IS NULL ORDER BY name',
    )
      .bind(id())
      .all<{ detail: string }>();
    expect(plan.results.some((row) => row.detail.includes('USING INDEX delegatees_organization_name'))).toBe(true);
  });
});

describe('0033 請求管理者のスキーマ', () => {
  test('組織とアカウントの組は一意で、状態・日時・外部キーを検査する', async () => {
    const org = await organization();
    const account = id();
    await run('INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)', account, AT, AT);
    const insert = (rowId: string, status = 'pending', at = AT, organizationId = org, accountId = account) =>
      run(
        'INSERT INTO billing_administrators (id, organization_id, account_id, status, invited_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        rowId,
        organizationId,
        accountId,
        status,
        account,
        at,
        at,
      );
    await expect(insert(id(), 'admin')).rejects.toThrow(/CHECK/);
    await expect(insert(id(), 'pending', '2026-11-15')).rejects.toThrow(/CHECK/);
    await expect(insert(id(), 'pending', AT, id())).rejects.toThrow(/FOREIGN KEY/);
    await expect(insert(id(), 'pending', AT, org, id())).rejects.toThrow(/FOREIGN KEY/);
    await insert(id());
    await expect(insert(id())).rejects.toThrow(/UNIQUE/);
  });

  test('請求監査は決まった操作とUTCミリ秒の日時だけを受け付ける', async () => {
    const org = await organization();
    const account = id();
    await run('INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)', account, AT, AT);
    const insert = (action: string, at = AT) =>
      run(
        'INSERT INTO billing_admin_events (id, organization_id, actor_account_id, target_account_id, action, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id(),
        org,
        account,
        account,
        action,
        at,
      );
    await insert('invited');
    await expect(insert('changed')).rejects.toThrow(/CHECK/);
    await expect(insert('accepted', '2026-11-15')).rejects.toThrow(/CHECK/);
  });
});

describe('請求管理者の初回指名の区分', () => {
  test('初回指名の印は省略時0で、0と1以外やNULLを受け付けない', async () => {
    const org = await organization();
    const account = id();
    await run('INSERT INTO accounts (id, created_at, updated_at) VALUES (?, ?, ?)', account, AT, AT);
    const rowId = id();
    await run(
      'INSERT INTO billing_administrators (id, organization_id, account_id, status, invited_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      rowId,
      org,
      account,
      'pending',
      account,
      AT,
      AT,
    );
    const read = () =>
      env.DB.prepare('SELECT is_bootstrap FROM billing_administrators WHERE id = ?')
        .bind(rowId)
        .first<{ is_bootstrap: number }>();
    expect((await read())?.is_bootstrap).toBe(0);
    await run('UPDATE billing_administrators SET is_bootstrap = 1 WHERE id = ?', rowId);
    expect((await read())?.is_bootstrap).toBe(1);
    await expect(run('UPDATE billing_administrators SET is_bootstrap = 2 WHERE id = ?', rowId)).rejects.toThrow(
      /CHECK/,
    );
    await expect(run('UPDATE billing_administrators SET is_bootstrap = NULL WHERE id = ?', rowId)).rejects.toThrow(
      /NOT NULL/,
    );
  });
});

// プロフィール画像（Issue #1265）。組織の中の表で1人1行。organization_id には外部キーを張らず、object_key の形を CHECK で揃える
describe('user_avatars', () => {
  async function setup() {
    const org = await createOrganization();
    const user = await createUser(org);
    function avatar(
      columns: {
        user_id?: string;
        id?: string;
        organization_id?: string | null;
        object_key?: string | null;
        content_type?: string | null;
        size_bytes?: number | string | null;
        created_at?: string | null;
      } = {},
    ) {
      const avatarId = columns.id ?? id();
      const userId = columns.user_id ?? user.id;
      const organizationId = columns.organization_id === undefined ? org.id : columns.organization_id;
      return run(
        'INSERT INTO user_avatars (user_id, id, organization_id, object_key, content_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        userId,
        avatarId,
        organizationId,
        columns.object_key === undefined ? `${organizationId}/avatars/${userId}/${avatarId}` : columns.object_key,
        columns.content_type === undefined ? 'image/png' : columns.content_type,
        columns.size_bytes === undefined ? 1 : columns.size_bytes,
        columns.created_at === undefined ? AT : columns.created_at,
      );
    }
    return { org, user, avatar };
  }

  test.each(['image/png', 'image/jpeg', 'image/webp'])('種類 %s は保存できる', async (content_type) => {
    const { avatar } = await setup();
    await expect(avatar({ content_type })).resolves.toBeTruthy();
  });

  test.each(['image/gif', 'image/svg+xml', 'IMAGE/PNG', 'image/png ', 'application/octet-stream', ''])(
    '種類 %j は CHECK で断る',
    async (content_type) => {
      const { avatar } = await setup();
      await expect(avatar({ content_type })).rejects.toThrow(/CHECK/);
    },
  );

  test.each([1, 524288])('size_bytes の境界 %i は保存できる', async (size_bytes) => {
    const { avatar } = await setup();
    await expect(avatar({ size_bytes })).resolves.toBeTruthy();
  });

  test.each([0, -1, 524289, 1.5, 'invalid'])('size_bytes %j は CHECK で断る', async (size_bytes) => {
    const { avatar } = await setup();
    await expect(avatar({ size_bytes })).rejects.toThrow(/CHECK/);
  });

  test('object_key は <organization_id>/avatars/<user_id>/<id> だけを受け付ける', async () => {
    const { org, user, avatar } = await setup();
    const avatarId = id();
    const otherOrg = id();
    for (const object_key of [
      `${otherOrg}/avatars/${user.id}/${avatarId}`,
      `${org.id}/avatars/${id()}/${avatarId}`,
      `${org.id}/avatars/${user.id}/${id()}`,
      `${org.id}/avatars/${user.id}/${avatarId}/x`,
      `${org.id}/avatar/${user.id}/${avatarId}`,
      `${org.id}/${id()}/${avatarId}`,
      `/${org.id}/avatars/${user.id}/${avatarId}`,
      '',
    ]) {
      await expect(avatar({ id: avatarId, object_key }), object_key).rejects.toThrow(/CHECK/);
    }
    await expect(avatar({ id: avatarId })).resolves.toBeTruthy();
  });

  test('1人1行（user_id が主キー）', async () => {
    const { avatar } = await setup();
    await avatar();
    await expect(avatar()).rejects.toThrow(/UNIQUE|PRIMARY KEY/);
  });

  test('画像の id は一意（別の人でも同じ id は断る）', async () => {
    const { org, avatar } = await setup();
    const another = await createUser(org);
    const avatarId = id();
    await avatar({ id: avatarId });
    await expect(avatar({ id: avatarId, user_id: another.id })).rejects.toThrow(/UNIQUE/);
  });

  test('user_id は users を指す。organization_id には外部キーを張らない', async () => {
    const { user, avatar } = await setup();
    await expect(avatar({ user_id: id() })).rejects.toThrow(/FOREIGN KEY/);
    const { results } = await env.DB.prepare(
      `SELECT "table" AS parent, "from" AS column FROM pragma_foreign_key_list('user_avatars')`,
    ).all<{
      parent: string;
      column: string;
    }>();
    expect(results).toEqual([{ parent: 'users', column: 'user_id' }]);
    // 組織の行が無い organization_id でも、外部キーでは断らない（キーの形の CHECK だけが揃える）
    await expect(avatar({ user_id: user.id, organization_id: id() })).resolves.toBeTruthy();
  });

  test.each(['2026-11-15', '2026-11-15T00:00:00Z', 'invalid'])('created_at %j は CHECK で断る', async (created_at) => {
    const { avatar } = await setup();
    await expect(avatar({ created_at })).rejects.toThrow(/CHECK/);
  });

  test.each(['organization_id', 'object_key', 'content_type', 'size_bytes', 'created_at'] as const)(
    '%s は空にできない',
    async (column) => {
      const { avatar } = await setup();
      await expect(avatar({ [column]: null })).rejects.toThrow(/NOT NULL|CHECK/);
    },
  );
});

describe('ワークスペースのスプリント命名のスキーマ', () => {
  test('次の番号は既定1、0・負数・NULLを断り、ルールは100字まで', async () => {
    const organization = await createOrganization();
    const user = await createUser(organization);
    const workspace = await createWorkspace(organization, user.id);
    const db = orgDb(env, organization.verified);
    const row = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces')
          .select(['sprint_name_template', 'sprint_number_next'])
          .where('id', '=', workspace.id)
          .where('organization_id', '=', organization.id),
      ),
    );
    expect(row).toEqual({ sprint_name_template: null, sprint_number_next: 1 });
    for (const value of [0, -1, null]) {
      await expect(
        env.DB.prepare('UPDATE workspaces SET sprint_number_next = ? WHERE id = ? AND organization_id = ?')
          .bind(value, workspace.id, organization.id)
          .run(),
      ).rejects.toThrow();
    }
    await expect(
      env.DB.prepare('UPDATE workspaces SET sprint_name_template = ? WHERE id = ? AND organization_id = ?')
        .bind('a'.repeat(101), workspace.id, organization.id)
        .run(),
    ).rejects.toThrow();
    await env.DB.prepare('UPDATE workspaces SET sprint_name_template = ? WHERE id = ? AND organization_id = ?')
      .bind('😀'.repeat(100), workspace.id, organization.id)
      .run();
    const stored = await db.first(
      db.statement((q) =>
        q
          .selectFrom('workspaces')
          .select('sprint_name_template')
          .where('id', '=', workspace.id)
          .where('organization_id', '=', organization.id),
      ),
    );
    expect(stored?.sprint_name_template).toBe('😀'.repeat(100));
  });
});

describe('レビュー依頼回の保存', () => {
  test('同じタスクと依頼回は一意で、日時はUTCミリ秒に限る', async () => {
    const org = await createOrganization();
    const user = await createUser(org);
    const workspace = await createWorkspace(org, user.id);
    const task = await createTask(org, workspace.id, user.id);
    const db = orgDb(env, org.verified);
    const write = (cycle: string, at: string) =>
      db.run(
        db.statement((q) =>
          q
            .insertInto('review_request_cycles')
            .values({ task_id: task.id, review_cycle: cycle, completion_id: null, created_at: at }),
        ),
      );
    await write('opaque-cycle', AT);
    await expect(write('opaque-cycle', AT)).rejects.toThrow(/UNIQUE/);
    await expect(write('other-cycle', '2026-11-17')).rejects.toThrow(/CHECK/);
    await write('other-cycle', AT);
    // 旧版の task_sources は列を省いた INSERT も引き続き使える。
    expect(
      await db.rows(
        db.statement((q) => q.selectFrom('review_request_cycles').selectAll().where('task_id', '=', task.id)),
      ),
    ).toHaveLength(2);
  });
});

describe('kind_conversions', () => {
  async function setup() {
    const { userId, workspaceId } = await workspace();
    return { userId, workspaceId };
  }

  function conversion(columns: {
    workspaceId: string;
    userId: string;
    fromKind?: string;
    fromId?: string;
    toKind?: string;
    convertedAt?: string;
  }) {
    return run(
      `INSERT INTO kind_conversions (id, workspace_id, from_kind, from_id, to_kind, to_id, converted_by, converted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id(),
      columns.workspaceId,
      columns.fromKind ?? 'task',
      columns.fromId ?? id(),
      columns.toKind ?? 'story',
      id(),
      columns.userId,
      columns.convertedAt ?? '2026-11-28T00:00:00.000Z',
    );
  }

  test('元の種類と先の種類は epic、story、task で、同じ種類には変えられない', async () => {
    const { userId, workspaceId } = await setup();
    await expect(conversion({ workspaceId, userId })).resolves.toBeDefined();
    await expect(conversion({ workspaceId, userId, fromKind: 'wiki' })).rejects.toThrow(/CHECK/);
    await expect(conversion({ workspaceId, userId, toKind: 'wiki' })).rejects.toThrow(/CHECK/);
    await expect(conversion({ workspaceId, userId, fromKind: 'story', toKind: 'story' })).rejects.toThrow(/CHECK/);
  });

  test('変えた日時は、往復できる形だけ', async () => {
    const { userId, workspaceId } = await setup();
    await expect(conversion({ workspaceId, userId, convertedAt: '2026-11-28' })).rejects.toThrow(/CHECK/);
  });

  test('同じワークスペースの同じ元は1行だけ', async () => {
    const { userId, workspaceId } = await setup();
    const fromId = id();
    await conversion({ workspaceId, userId, fromId });
    await expect(conversion({ workspaceId, userId, fromId })).rejects.toThrow(/UNIQUE/);
    // 元の種類が違えば別の行
    await expect(conversion({ workspaceId, userId, fromId, fromKind: 'story', toKind: 'epic' })).resolves.toBeDefined();
  });
});

describe('Stripe の共通の表のスキーマ（migrations/0059、Issue #1901）', () => {
  const customer = (
    organizationId: string,
    values: { customerId?: string; subscriptionId?: string | null; createdAt?: string; updatedAt?: string } = {},
  ) =>
    run(
      'INSERT INTO stripe_customers (organization_id, stripe_customer_id, stripe_subscription_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      organizationId,
      values.customerId ?? `cus_FAKE${id().replaceAll('-', '').slice(0, 14)}`,
      values.subscriptionId === undefined ? null : values.subscriptionId,
      values.createdAt ?? AT,
      values.updatedAt ?? AT,
    );
  const event = (values: { id?: string; type?: string | null; receivedAt?: string } = {}) =>
    run(
      'INSERT INTO stripe_events (id, type, received_at) VALUES (?, ?, ?)',
      values.id ?? `evt_FAKE${id().replaceAll('-', '')}`,
      values.type === undefined ? 'invoice.paid' : values.type,
      values.receivedAt ?? AT,
    );

  test('顧客の行は cus_ の顧客と、空か sub_ の契約を受け付ける', async () => {
    await expect(customer(await organization())).resolves.toBeDefined();
    await expect(customer(await organization(), { subscriptionId: 'sub_FAKE1901a' })).resolves.toBeDefined();
  });

  test.each([
    ['接頭辞が無い', 'FAKE1901'],
    ['大文字の CUS_', 'CUS_FAKE1901'],
    ['_ の代わりに別の文字', 'cusxFAKE1901'],
    ['別の種類の ID', 'sub_FAKE1901'],
    ['空', ''],
  ])('顧客の ID が %s なら断る', async (_, customerId) => {
    await expect(customer(await organization(), { customerId })).rejects.toThrow(/CHECK/);
  });

  test.each([
    ['大文字の SUB_', 'SUB_FAKE1901'],
    ['_ の代わりに別の文字', 'subxFAKE1901'],
    ['別の種類の ID', 'cus_FAKE1901'],
    ['空', ''],
  ])('契約の ID が %s なら断る', async (_, subscriptionId) => {
    await expect(customer(await organization(), { subscriptionId })).rejects.toThrow(/CHECK/);
  });

  test('組織は1つの顧客、顧客は1つの組織だけ', async () => {
    const first = await organization();
    const customerId = `cus_FAKE${id().replaceAll('-', '').slice(0, 14)}`;
    await customer(first, { customerId });
    await expect(customer(first)).rejects.toThrow(/UNIQUE/);
    await expect(customer(await organization(), { customerId })).rejects.toThrow(/UNIQUE/);
  });

  test('空でない契約の ID は一意。空の契約は何行でも', async () => {
    const subscriptionId = `sub_FAKE${id().replaceAll('-', '').slice(0, 14)}`;
    await customer(await organization(), { subscriptionId });
    await expect(customer(await organization(), { subscriptionId })).rejects.toThrow(/UNIQUE/);
    await customer(await organization(), { subscriptionId: null });
    await expect(customer(await organization(), { subscriptionId: null })).resolves.toBeDefined();
  });

  test('無い組織には結べない', async () => {
    await expect(customer(id())).rejects.toThrow(/FOREIGN KEY/);
  });

  test.each([
    ['日付だけ', '2026-12-03'],
    ['ミリ秒が無い', '2026-12-03T00:00:00Z'],
    ['時差の表記', '2026-12-03T09:00:00.000+09:00'],
  ])('作った日時と変えた日時は ISO の形だけ: %s', async (_, value) => {
    await expect(customer(await organization(), { createdAt: value })).rejects.toThrow(/CHECK/);
    await expect(customer(await organization(), { updatedAt: value })).rejects.toThrow(/CHECK/);
  });

  test('イベントの行は evt_ の ID を1回だけ受け付ける', async () => {
    const eventId = `evt_FAKE${id().replaceAll('-', '')}`;
    await expect(event({ id: eventId })).resolves.toBeDefined();
    await expect(event({ id: eventId, type: 'customer.updated' })).rejects.toThrow(/UNIQUE/);
  });

  test.each([
    ['接頭辞が無い', 'FAKE1901'],
    ['大文字の EVT_', 'EVT_FAKE1901'],
    ['_ の代わりに別の文字', 'evtxFAKE1901'],
    ['別の種類の ID', 'cus_FAKE1901'],
    ['空', ''],
  ])('イベントの ID が %s なら断る', async (_, eventId) => {
    await expect(event({ id: eventId })).rejects.toThrow(/CHECK/);
  });

  test('イベントの種類は空にできない', async () => {
    await expect(event({ type: null })).rejects.toThrow(/NOT NULL/);
  });

  test.each([
    ['日付だけ', '2026-12-03'],
    ['ミリ秒が無い', '2026-12-03T00:00:00Z'],
  ])('受けた日時は ISO の形だけ: %s', async (_, receivedAt) => {
    await expect(event({ receivedAt })).rejects.toThrow(/CHECK/);
  });
});

describe('組織の停止の理由（migrations/0061、Issue #1907）', () => {
  const setCause = (organizationId: string, cause: string | null) =>
    run('UPDATE organizations SET suspension_cause = ? WHERE id = ?', cause, organizationId);
  const causeOf = async (organizationId: string) =>
    (
      await env.DB.prepare('SELECT suspension_cause FROM organizations WHERE id = ?')
        .bind(organizationId)
        .first<{ suspension_cause: string | null }>()
    )?.suspension_cause;

  test('列を省いて作った組織は NULL', async () => {
    expect(await causeOf(await organization())).toBeNull();
  });

  test.each([['operator'], ['trial'], ['billing']])('%s と NULL を受け付ける', async (cause) => {
    const organizationId = await organization();
    await expect(setCause(organizationId, cause)).resolves.toBeDefined();
    expect(await causeOf(organizationId)).toBe(cause);
    await expect(setCause(organizationId, null)).resolves.toBeDefined();
    expect(await causeOf(organizationId)).toBeNull();
  });

  test.each([
    ['大文字', 'Billing'],
    ['空', ''],
    ['決めていない理由', 'stripe'],
    ['前後の空白', ' billing'],
  ])('%s の値は断る', async (_, cause) => {
    const organizationId = await organization();
    await expect(setCause(organizationId, cause)).rejects.toThrow(/CHECK/);
    expect(await causeOf(organizationId)).toBeNull();
  });
});
