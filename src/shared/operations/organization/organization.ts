import { z } from 'zod';
import { organizationKinds } from '../../organization-kind.ts';
import { organizationContract } from '../operator/organization-plan-update.ts';
import { themes } from '../../theme.ts';
import { defineOperation } from '../define.ts';

const theme = z.enum(themes);

// 組織の枠が使う。画面の data-theme は me.theme（自分で選んだテーマ。選んでいなければ simple）。
// 読む操作だが、呼ぶと、この組織に最後に入った日時（users.last_seen_at）を1時間に1回まで書く。
// この書き込みは応答を待たせず、失敗しても応答は返す
export const organizationInfo = defineOperation({
  name: 'organization',
  description:
    '組織の名前と、この組織での自分（テーマを含む）、所属するワークスペース、管理者ならお試しの期限と残りの日数を返す。include_storage:true を指定した管理者だけ容量の合計と内訳を、include_plan:true を指定した管理者だけ契約（プラン、支払いの周期、追加容量の口数）と人数と添付ファイルの上限、今の人数を取得する。呼ぶと last_seen_at を書く（1時間に1回まで）',
  mode: 'read',
  permission: 'organization',
  // 管理画面の容量の節だけが明示する。組織の枠では本文と全過去版を走査しない。
  // include_plan は管理画面のプランの節だけが明示する。組織の枠では契約の表を読まない
  input: z.object({ include_storage: z.boolean().optional(), include_plan: z.boolean().optional() }),
  output: z.object({
    organization: z.object({
      name: z.string(),
      // team はチーム用、personal は自分用（1人だけ。招待と管理者の指名はできない）
      kind: z.enum(organizationKinds),
      // 組織にワークスペースが1つでもあるか（所属していないものと、閉じたものを含む）。最初のワークスペースを作る案内の判定に使う
      has_workspaces: z.boolean(),
    }),
    me: z.object({
      id: z.string(),
      name: z.string(),
      is_admin: z.boolean(),
      // 自分で選んだテーマ。選んでいない（users.theme が NULL）なら simple
      theme,
      // 自分のアバター。上げたプロフィール画像（配る URL）があればそれ、無ければログインの手段のアイコン、それも無ければ null
      avatar_url: z.string().nullable(),
    }),
    // 組織全体の内訳は管理者だけ。一般のメンバーには所属していないワークスペースも含めて見せない。
    storage: z
      .object({
        used_bytes: z.number().int(),
        quota_bytes: z.number().int(),
        organization_wiki_bytes: z.number().int(),
        workspaces: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            closed_at: z.string().nullable(),
            deleted_at: z.string().nullable(),
            used_bytes: z.number().int(),
          }),
        ),
      })
      .nullable(),
    trial: z.object({ ends_on: z.string(), days_left: z.number().int() }).nullable(),
    // include_plan:true を指定した管理者にだけ返す契約と、今効いている上限（organizations.member_limit と attachment_quota_bytes）。
    // メンバーと、指定しない呼び出しには null。
    // contract は未契約の組織（行が無い）なら null。管理者は定額プランへ自分で変えられる（organization-plan-change）。
    // 個別の契約と追加容量は運用者が変える（organization-plan-update、organization-storage-update）。
    // seats_used は今の人数（プランを変える確認で、変えた後の人数の上限を超えるかを示す）
    plan: z
      .object({
        contract: organizationContract.nullable(),
        member_limit: z.number().int(),
        attachment_quota_bytes: z.number().int(),
        seats_used: z.number().int(),
        // プランの変更を Stripe Checkout で行うか（Issue #1902）。false なら organization-plan-change で直接変える
        checkout_enabled: z.boolean(),
        // プランと支払いの周期の変更、支払い方法の更新ができる Stripe のカスタマーポータルを開けるか（Issue #1903、#1917）。
        // Checkout が使え、管理者用の設定とサブスクリプションの記録があり、チーム用で個別契約でないとき true。真なら画面は organization-portal-start を使う
        portal: z.boolean(),
        // サブスクリプションの記録があるか（Issue #1903）。checkout_enabled が偽なら false。
        // 真で portal が偽なら、プランの変更は請求管理者に頼む
        subscribed: z.boolean(),
      })
      .nullable(),
    // 所属するワークスペース。closed_at は閉じた日時（閉じていなければ null）。組織の枠のメニューは閉じたものも並べ、組織のホームのワークスペースの面だけが閉じたものを外す
    workspaces: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        role: z.enum(['leader', 'member']),
        closed_at: z.string().nullable(),
      }),
    ),
  }),
});
