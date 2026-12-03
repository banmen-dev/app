// 組織の管理者による契約の変更（organization-plan-change。docs/data-model.md の「書き込みの単位」の契約の変更）。
// 共通の表（organization_contracts と organizations）は組織の道具が書き（changeOrganizationPlan）、
// 書いたときだけ、組織の DB の change_logs に変えた管理者の操作として別の batch() で残す（共通の表と組織の中の表は混ぜない）。
// 履歴を書けなくても、契約は書けているので成功として返す（運用者の契約の変更と同じ）
import { now } from '../../shared/clock.ts';
import { organizationPlanChange } from '../../shared/operations/organization/index.ts';
import { ApiError } from '../errors.ts';
import { uuidv7 } from '../uuid.ts';
import { implement } from './implement.ts';
import { changeLogColumns } from './write-guards.ts';

export const organizationPlanChangeOperation = implement(
  organizationPlanChange,
  async ({ db, actor, tools, input }) => {
    // permission: 'admin' は users の行がある管理者だけを通す。型の上の null を 404 で閉じる
    const userId = actor.userId;
    if (userId === null) throw new ApiError(404, 'not_found');
    const at = now();
    const { changes, contract, member_limit, attachment_quota_bytes } = await tools.changeOrganizationPlan(
      { plan: input.plan, billing_interval: input.billing_interval },
      input.expected,
      at,
    );
    if (changes !== null) {
      try {
        await db.batch([
          db.statement((q) =>
            q
              .insertInto('change_logs')
              .columns(changeLogColumns)
              .values({
                id: uuidv7(at),
                organization_id: db.organizationId,
                workspace_id: null,
                actor_user_id: userId,
                entity_type: 'organization',
                entity_id: db.organizationId,
                action: 'update',
                changes_json: JSON.stringify(changes),
                created_at: at.toISOString(),
              }),
          ),
        ]);
      } catch (err) {
        // 契約は書けているので投げない。欠けた行を補えるよう、組織の ID、変更の前後の値（プラン、周期、上限、日付だけ）、日時を残す
        console.error(
          JSON.stringify({
            level: 'error',
            code: 'internal',
            operation: organizationPlanChange.name,
            reason: '契約は書けたが、変更の履歴を書けなかった',
            organizationId: db.organizationId,
            actorUserId: userId,
            changes,
            at: at.toISOString(),
            error: err instanceof Error ? err.name : typeof err,
          }),
        );
      }
    }
    return { contract, member_limit, attachment_quota_bytes };
  },
);
