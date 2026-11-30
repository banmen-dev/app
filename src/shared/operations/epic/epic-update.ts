import { z } from 'zod';
import { epicTitleSchema } from '../../epic.ts';
import { idSchema } from '../../id.ts';
import { dueOnSchema, linkUrlSchema, longTextSchema, startOnSchema } from '../../story.ts';
import { defineOperation } from '../define.ts';
import { epicDetailSchema } from './epic.ts';

// エピックの欄を変える。書き方は story-update と同じ。送られた欄のうち、今の値と違うものだけを、
// 「読んだ値のままなら」という条件つきで書く（別の要求が先に同じ欄を変えていたら、読み直してやり直す。3 回まで。超えたら 409 の conflict）。
// 書き始める前の値（expected）は任意。引き出しの自動保存が、欄を書き始めたときの値を添える。書く欄（今の値と違うもの）のうち、
// 添えられた欄の値がサーバーの今の値と違えば、何も書かず 409 の conflict（details.reason は stale、details.current は今の値）で断る。
// 添えない呼び出し（CLI、MCP）は今のまま、後の保存が勝つ。
// 続けて直した分は履歴を1行にまとめる: 同じ人が、直前の履歴の行（同じ欄だけを直した行）の数分以内に、同じ欄だけを直すと、行を足さずに「後」の値を書き換える（「前」は最初の行のまま）。
// 変わる欄が無ければ何も書かない（履歴も残さない）。無いエピック（別の組織・別のワークスペース・削除済みを含む）は 404。
// ガントが expected.completed_at: null を渡した場合は、書く欄が同じ値でも元の日付を照合する。完了済みは reason: completed、日付が変わっていれば stale。
// 開始日（start_on）は期日（due_on）以前。変更の後の開始日が期日より後になるときは、何も書かず 400 の invalid_input（details の path は start_on）で断る（#1741）。
// 区分（category_id）は、同じワークスペースの削除していない区分でなければ 404。区分の履歴は {"category": [{id, name}, {id, name}]}。
// 返すのは、書いた後に読み直した値
export const epicUpdate = defineOperation({
  name: 'epic-update',
  description:
    'エピックのタイトル、本文、期日、開始日（期日以前）、リンク、区分のうち、送った欄だけを変える。変わる欄が無ければ何も書かない',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    epic_id: idSchema,
    expected: z
      .object({
        title: epicTitleSchema.optional(),
        body_md: longTextSchema.optional(),
        due_on: dueOnSchema.optional(),
        start_on: startOnSchema.optional(),
        completed_at: z.null().optional().describe('未完了で、指定した日付の元の値が一致するときだけ書く'),
        link_url: linkUrlSchema.optional(),
      })
      .optional(),
    title: epicTitleSchema.optional(),
    body_md: longTextSchema.optional(),
    due_on: dueOnSchema.optional(),
    start_on: startOnSchema.optional(),
    link_url: linkUrlSchema.optional(),
    category_id: idSchema.nullable().optional(),
  }),
  output: z.object({ epic: epicDetailSchema }),
});
