import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

// 1回に送れるタスクの数。ストーリーをまとめて入れるときも、配下の未完了のタスクがこの数に収まる想定
export const SPRINT_TASK_ADD_MAX = 200;

// 先のスプリント（planned）か進行中のスプリント（active）に、ストーリー（story_ids）と親のないタスク（task_ids）を入れる（#1932）。
// 入れる単位はストーリーと親のないタスク。ストーリーを入れると、配下のサブタスク（完了したものも含む）がすべてそのスプリントに入る
// （tasks.sprint_id は stories.sprint_id の写し）。配下のサブタスクを task_ids で送ると、要求ごと 409 の conflict（in_story）で断る。
// sprint_entries と変更の履歴は、入れる単位（ストーリーか親のないタスク）ごとに書く。配下のサブタスクは行を持たず、履歴だけを残す。
// 配下の未完了のサブタスクと親のないタスクは先頭の列（取り込み元の状態に対応する列があればそこ）の末尾に、配下の完了したサブタスクは
// 完了の列の末尾に置く。入れたタスクは先頭の列の末尾に置き、sprint_entries に入った行を足し、
// 変更の履歴（{"sprint": [前, 後]}）を残す。別のスプリントに入っているタスクは、前の行を removed で閉じて移す。
// 入れられるものだけを入れ、入れた件数と、飛ばした件数を理由ごとに返す（completed は完了したもの、unavailable は削除した、無い、
// 別のワークスペースや別の組織、バックログにないもの。あるかどうかを漏らさないよう、無いものと区別しない。
// already は同じスプリントに既に入っていたもので、何も書かない）。
// 1件も入らず、既に入っていたものも無ければ、1件のときと同じエラーにする（終了したスプリントは 409 の conflict（closed）、
// スプリントが無いか別の組織なら 404、完了したタスクだけなら 409 の conflict（completed）、入れられないタスクがあれば 404）
export const sprintTaskAdd = defineOperation({
  name: 'sprint-task-add',
  description:
    'スプリントにストーリー（配下のサブタスクごと）と親のないタスクを入れる。配下のサブタスクだけは入れられない。入れられないもの（完了、削除、別のワークスペース、既に入っている）は飛ばし、件数を理由ごとに返す',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z
    .object({
      workspace_id: idSchema,
      sprint_id: idSchema,
      task_ids: z.array(idSchema).max(SPRINT_TASK_ADD_MAX).default([]),
      story_ids: z.array(idSchema).max(SPRINT_TASK_ADD_MAX).default([]),
    })
    .refine(
      (input) =>
        input.task_ids.length + input.story_ids.length >= 1 &&
        input.task_ids.length + input.story_ids.length <= SPRINT_TASK_ADD_MAX,
    ),
  output: z.object({
    added: z.number().int(),
    skipped: z.object({
      completed: z.number().int(),
      unavailable: z.number().int(),
      already: z.number().int(),
    }),
  }),
});
