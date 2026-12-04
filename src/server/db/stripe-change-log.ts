// Stripe の webhook が契約へ反映した変更（Issue #1902）を、その組織の変更の履歴（組織の中の change_logs）に1行足す。
// した人は誰もいないので、actor_user_id、operator、billing_account_id を空にする（履歴の画面は、契約を変えた行を「Stripe」として出す）。
// 組織の中の入口（OrganizationDb）は渡さず、履歴を1行足すだけの関数にする。組織を確かめた結果（VerifiedOrganization）は
// この関数の中で作り、外へ出さない。組織の ID は、呼び出し側が共通の表で確かめて契約を書いた組織の ID を渡す。
// この関数を import できるのは Stripe の webhook の処理（src/server/billing/stripe-handlers.ts）だけで、eslint.config.db-entry.js が守る
import { uuidv7 } from '../uuid.ts';
import { commonDb, orgDb } from './entries.ts';
import { issueVerifiedOrganization } from './verify-organization.ts';

export type StripeChangeLog = {
  // `{"列名": [前, 後]}`
  changes: Readonly<Record<string, readonly [unknown, unknown]>>;
  at: Date;
  // 履歴の action。契約の反映は update、解約の停止は suspend、買い直しの再開は resume（Issue #1907）。省けば update
  action?: 'update' | 'suspend' | 'resume';
};

// 組織そのものへの update、suspend、resume（workspace_id は空）。複数の行（契約の変更と再開）は、同じ batch() で書く。
// 呼び出し側の確認に頼らず、この関数の中でも、共通の表で組織が Stripe の顧客に結ばれていることを確かめてから書く
// （Stripe に結ばれていない組織へ、Stripe の履歴を書かせない）。結ばれていなければ書かずに投げる
export async function appendStripeChangeLog(
  env: Env,
  organizationId: string,
  entries: StripeChangeLog | readonly StripeChangeLog[],
): Promise<void> {
  const common = commonDb(env);
  const linked = await common.first(
    common.statement((q) =>
      q.selectFrom('stripe_customers').select('organization_id').where('organization_id', '=', organizationId),
    ),
  );
  if (linked === undefined) throw new Error('Stripe の顧客に結ばれていない組織に、Stripe の履歴を書こうとした');
  const db = orgDb(env, issueVerifiedOrganization(organizationId));
  await db.batch(
    (Array.isArray(entries) ? (entries as readonly StripeChangeLog[]) : [entries as StripeChangeLog]).map((entry) =>
      db.statement((q) =>
        q.insertInto('change_logs').values({
          id: uuidv7(entry.at.getTime()),
          organization_id: db.organizationId,
          workspace_id: null,
          actor_user_id: null,
          operator: null,
          billing_account_id: null,
          entity_type: 'organization',
          entity_id: db.organizationId,
          action: entry.action ?? 'update',
          changes_json: JSON.stringify(entry.changes),
          created_at: entry.at.toISOString(),
        }),
      ),
    ),
  );
}
