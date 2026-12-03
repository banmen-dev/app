// 運用者の組織の契約（個別の人数・標準容量を含む）の変更（docs/data-model.md の「書き込みの単位」の契約の変更）。
// 契約を書く規則は組織の管理者の変更（organization-plan-change）と共通（organization-plan-write.ts）。
// 共通の DB の organization_contracts と organizations を1回の batch() で書き（どちらも共通の表）、続けて組織の DB の change_logs に
// 運用者の操作として残す。2つの DB への書き込みは別の batch() で書く。履歴を書けなくても成功として返す。
// 運用者は組織の中に特権を持たない。応答に組織の中のデータを入れない
import { now } from '../../shared/clock.ts';
import { organizationPlanUpdate } from '../../shared/operations/operator/index.ts';
import { implement } from './implement.ts';
import { logOperatorChange } from './operator-change-log.ts';
import { readOrganizationWithContract, writeOrganizationPlan } from './organization-plan-write.ts';

// 順: 1. 組織を slug で引く（無ければ 404）
// 2. 契約を書く（organization-plan-write.ts の writeOrganizationPlan。消す予定日、自分用、同じ契約、expected の照合、同時の変更）
// 3. 書いたときだけ、組織の DB の change_logs に、契約の組と変わった列の前後の値で残す（失敗しても成功として返す）
export const organizationPlanUpdateOperation = implement(organizationPlanUpdate, async ({ db, operator, input }) => {
  const at = now();
  const current = await readOrganizationWithContract(db, input.slug, { kind: 'operator' });
  const { changes, ...result } = await writeOrganizationPlan(
    db,
    current,
    {
      plan: input.plan,
      billing_interval: input.billing_interval,
      custom_member_limit: input.custom_member_limit ?? null,
      custom_attachment_quota_bytes: input.custom_attachment_quota_bytes ?? null,
    },
    input.expected,
    at,
    { kind: 'operator' },
  );
  if (changes !== null) {
    await logOperatorChange(operator, {
      operation: organizationPlanUpdate.name,
      organizationId: current.id,
      action: 'update',
      changes,
      at,
    });
  }
  return { slug: input.slug, ...result };
});
