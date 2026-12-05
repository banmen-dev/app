import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

// スプリントから親のないタスク（task_id）かストーリー（story_id。配下のサブタスクごと）を外し、バックログへ戻す（#1932）。
// どちらか一方を送る（両方か、どちらも無ければ 400）。配下のサブタスクを task_id で送ると 409 の conflict（in_story）。
// ストーリーを外すと、配下のサブタスク（完了したものも含む）のスプリント、列、列の中の位置も空にする。完了したストーリーは 409 の conflict（completed）。
// 以下は親のないタスクの場合。sprint_entries の行を removed で閉じ、タスクの sprint_id、column_id、
// column_position を空にし、変更の履歴（{"sprint": [前, null]}）を残す。完了したタスクは 409 の conflict（completed。先に完了を戻す）、
// 終了したスプリントからは 409 の conflict（closed）。スプリントかタスクが無い（別の組織・別のワークスペース・削除済み、
// そのスプリントに入っていないタスクを含む）ときは 404
export const sprintTaskRemove = defineOperation({
  name: 'sprint-task-remove',
  description:
    'スプリントから親のないタスクかストーリー（配下ごと）を外してバックログへ戻す。配下のサブタスクだけ、完了したもの、終了したスプリントからは外せない',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z
    .object({
      workspace_id: idSchema,
      sprint_id: idSchema,
      task_id: idSchema.optional(),
      story_id: idSchema.optional(),
    })
    .refine((input) => (input.task_id === undefined) !== (input.story_id === undefined)),
  output: z.object({ task_id: z.string().optional(), story_id: z.string().optional() }),
});
