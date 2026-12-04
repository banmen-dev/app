import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { billingIntervals, organizationPlans } from '../../organization-plan.ts';
import { defineOperation } from '../define.ts';

// 組織の変更の履歴（docs/data-model.md の change_logs の「組織の変更の履歴」）。管理者だけ。
// 新しい順に ORGANIZATION_HISTORY_PAGE_SIZE 件ずつ返し、続きは next のカーソルで読む。期間で消さない表なので、全部を読み切れる
export const ORGANIZATION_HISTORY_PAGE_SIZE = 50;

// カーソル。前のページの最後の行の created_at と id。created_at は change_logs に書く形（toISOString の UTC、ミリ秒まで）に限る
const cursor = z.object({
  created_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  id: idSchema.min(1),
});

// した人。users の行（今の名前。行が無いときは null）、運用者（ログインの ID は返さない）、請求管理者、Stripe（支払いが済んで契約を反映した変更。
// した人が空の契約の変更の行。Issue #1902）、どれも空なら自動の処理
const actor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), id: z.string(), name: z.string().nullable() }),
  z.object({ kind: z.literal('operator') }),
  // 請求管理者（組織の利用者ではないので、名前もアカウントの ID も返さない）
  z.object({ kind: z.literal('billing_admin') }),
  z.object({ kind: z.literal('stripe') }),
  z.object({ kind: z.literal('system') }),
]);

// 契約のプランと支払いの周期（organization_contracts の列）
const contractTerms = z.object({
  plan: z.enum(organizationPlans),
  billing_interval: z.enum(billingIntervals),
  custom_member_limit: z.number().int().nullable().optional(),
  custom_attachment_quota_bytes: z.number().int().nullable().optional(),
});

const storageTerms = z.object({
  extra_10gb_units: z.number().int(),
  extra_50gb_units: z.number().int(),
  billing_interval: z.enum(billingIntervals),
});

const limitValue = z.number().int().nonnegative();
const limitChange = z.tuple([limitValue, limitValue]);

// 内容。entity_type と action（と changes_json の列）の組ごとに、画面の文に要る値だけを持つ。changes_json はそのまま返さない。
// 人の名前（name）は、記録にそのときの名前があればそれを、無ければ users の今の名前。分からなければ null
const event = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('organization_created'), name: z.string().nullable() }),
  // 停止。purge_on は解約で消す予定日（YYYY-MM-DD）、一時的な停止は null
  z.object({ kind: z.literal('organization_suspended'), purge_on: z.string().nullable() }),
  z.object({ kind: z.literal('organization_resumed') }),
  // 停止の理由の切り替え。purge_on は切り替えた後の値
  z.object({ kind: z.literal('organization_suspension_changed'), purge_on: z.string().nullable() }),
  // 組織の設定（言葉づかい、既定のテーマ）の変更。どちらも今は変えられず、過去の行だけが出る
  z.object({ kind: z.literal('organization_settings_changed') }),
  // 運用者の上限の変更。変わった上限だけを [前, 後] で返す
  z
    .object({
      kind: z.literal('organization_quota_changed'),
      member_limit: limitChange.optional(),
      attachment_quota_bytes: limitChange.optional(),
    })
    .refine((change) => change.member_limit !== undefined || change.attachment_quota_bytes !== undefined),
  // 運用者の契約の変更。from は前の契約（未契約なら null）、to は変えた後の契約
  z.object({ kind: z.literal('organization_plan_changed'), from: contractTerms.nullable(), to: contractTerms }),
  z.object({
    kind: z.literal('organization_storage_changed'),
    // 初めて契約した自分用は、前の支払いの周期を持たない。
    from: storageTerms.extend({ billing_interval: z.enum(billingIntervals).nullable() }),
    to: storageTerms,
  }),
  // 管理者の指名。name が null なのは、Google の招待でまだログインしていない（か、既にいる人にまとめた）指名
  z.object({ kind: z.literal('admin_designated'), name: z.string().nullable() }),
  // Google の招待で指名した人が初めてログインし、指名の行に結んだ
  z.object({ kind: z.literal('admin_login_linked'), name: z.string().nullable() }),
  // Google の招待で指名した人が、同じ組織に既にいる人だったので、その人を管理者にした
  z.object({ kind: z.literal('admin_designation_merged'), name: z.string().nullable() }),
  // 運用者が管理者を指名し直したときに、まだログインしていない前の指名を消した。name は記録の GitHub のユーザー名。
  // Google の招待で待つ行は null
  z.object({ kind: z.literal('admin_designation_removed'), name: z.string().nullable() }),
  z.object({ kind: z.literal('admin_revoked'), name: z.string().nullable() }),
  z.object({ kind: z.literal('user_disabled'), name: z.string().nullable() }),
  z.object({ kind: z.literal('user_enabled'), name: z.string().nullable() }),
  // ワークスペースの作成、終了、再開。作成はそのときの名前、終了と再開は今の名前
  z.object({ kind: z.literal('workspace_created'), workspace_name: z.string().nullable() }),
  z.object({ kind: z.literal('workspace_closed'), workspace_name: z.string().nullable() }),
  z.object({ kind: z.literal('workspace_reopened'), workspace_name: z.string().nullable() }),
  z.object({ kind: z.literal('workspace_deleted'), workspace_name: z.string().nullable() }),
  // 依頼先の名簿。名前は現在値ではなく記録の値。削除には名前を保存していない
  z.object({ kind: z.literal('delegatee_created'), name: z.string().nullable() }),
  z.object({ kind: z.literal('delegatee_renamed'), name: z.string().nullable() }),
  z.object({ kind: z.literal('delegatee_deleted') }),
  // 知らない組。画面は「組織を変更しました」とだけ出す
  z.object({ kind: z.literal('other') }),
]);

export const organizationHistory = defineOperation({
  name: 'organization-history',
  description: `組織の変更の履歴（組織の作成、管理者の指名、運用者と請求管理者の操作、ワークスペースの作成・終了・再開、依頼先の名簿の追加・名前変更・削除）を、新しい順に ${ORGANIZATION_HISTORY_PAGE_SIZE} 件ずつ返す。before を渡すと、その行より前を返す`,
  mode: 'read',
  permission: 'admin',
  input: z.object({ before: cursor.nullable().optional() }),
  output: z.object({
    entries: z.array(z.object({ id: z.string(), created_at: z.string(), actor, event })),
    // 続きがあれば、次に before へ渡すカーソル。無ければ null
    next: cursor.nullable(),
  }),
});
