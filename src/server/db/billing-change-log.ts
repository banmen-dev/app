// 請求管理者の操作（担当組織のプランの変更）を、その組織の変更の履歴（組織の中の change_logs）に1行足す。
// 請求専用の人は組織の users に行を持たないので、actor_user_id と operator を空にし、billing_account_id にアカウントの ID を書く。
// 組織の中の入口（OrganizationDb）は渡さず、履歴を1行足すだけの関数にする。組織を確かめた結果（VerifiedOrganization）は
// この関数の中で作り、外へ出さない。組織の ID は、呼び出し側が共通の表で承諾済みの担当者を確かめて書いた組織の ID を渡す。
// この関数を import できるのは組織の外の操作の文脈（src/server/operations/account.ts）だけで、eslint.config.db-entry.js が守る
import { uuidv7 } from '../uuid.ts';
import { commonDb, orgDb } from './entries.ts';
import { issueVerifiedOrganization } from './verify-organization.ts';

export type BillingChangeLog = {
  // 操作した請求管理者の accounts の ID
  accountId: string;
  // `{"列名": [前, 後]}`
  changes: Readonly<Record<string, readonly [unknown, unknown]>>;
  at: Date;
};

// 組織そのものへの update（workspace_id は空）。
// 呼び出し側の確認に頼らず、この関数の中でも、共通の表でこのアカウントが組織の承諾済みの担当であることを確かめてから書く
// （担当でない組織へ、請求管理者の名前で履歴を書かせない）。担当でなければ書かずに投げる
export async function appendBillingChangeLog(env: Env, organizationId: string, entry: BillingChangeLog): Promise<void> {
  const common = commonDb(env);
  const active = await common.first(
    common.statement((q) =>
      q
        .selectFrom('billing_administrators')
        .select('id')
        .where('organization_id', '=', organizationId)
        .where('account_id', '=', entry.accountId)
        .where('status', '=', 'active'),
    ),
  );
  if (active === undefined) throw new Error('承諾済みの担当でない組織に、請求管理者の履歴を書こうとした');
  const db = orgDb(env, issueVerifiedOrganization(organizationId));
  await db.batch([
    db.statement((q) =>
      q.insertInto('change_logs').values({
        id: uuidv7(entry.at.getTime()),
        organization_id: db.organizationId,
        workspace_id: null,
        actor_user_id: null,
        operator: null,
        billing_account_id: entry.accountId,
        entity_type: 'organization',
        entity_id: db.organizationId,
        action: 'update',
        changes_json: JSON.stringify(entry.changes),
        created_at: entry.at.toISOString(),
      }),
    ),
  ]);
}
