import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { dueOnSchema, longTextSchema, startOnSchema } from '../../story.ts';
import { taskPointsSchema, taskTitleSchema } from '../../task.ts';
import { defineOperation } from '../define.ts';
import { conflictReasonOf } from '../conflict-reason.ts';
import { backlogTaskSchema } from './backlog-tree.ts';

// 入れ先を付けた作成を 409 の conflict で断った理由（details.reason）。closed は終了したスプリントへ入れようとした、
// done_column は完了の列へ入れようとした、in_story は親のストーリーと違うスプリント（親がスプリントの外なら、どのスプリントでも）へ
// 入れようとした（配下のサブタスクのスプリントは親のストーリーに従う。#1932）。親のストーリーが完了していたときの conflict は理由を持たない
// points_in_story は親のストーリーと一緒に空でないポイントを送った（配下のサブタスクはポイントを持たない。#1933）
export const taskCreateConflictReasons = [
  'closed',
  'done_column',
  'subtask_cannot_have_children',
  'in_story',
  'points_in_story',
] as const;
export type TaskCreateConflictReason = (typeof taskCreateConflictReasons)[number];

export function taskCreateConflictReasonOf(details: unknown): TaskCreateConflictReason | undefined {
  return conflictReasonOf(details, taskCreateConflictReasons);
}

// 手でタスクを作る。置き場所はバックログ（tray = 'backlog'）。
// 親は story_id で指す。同じワークスペースの、削除していないストーリー・バグ・タスクでなければ 404、完了した親なら 409 の conflict。
// 同じワークスペースのサブタスクを親に指定すると 409（subtask_cannot_have_children）。
// position は親の配下の末尾（親なしなら、親のないタスクの末尾）。
// 作った人（created_by）は呼んだ人。担当はそのワークスペースに今所属している人だけで、そうでなければ存在しないときと同じ 404。
// 区分（category_id）は親のないタスクだけが持つ。親と一緒に送ると 409 の conflict（has_parent）。区分とリポジトリ（repository_id）は、
// 同じワークスペースの削除していないものでなければ 404（別の組織も 404）。
// 期日（due_on）は YYYY-MM-DD の暦の日付だけ（task-update と同じ dueOnSchema）。暦に無い日付は 400 の invalid_input（#1501）。開始日（start_on）も同じで、期日より後なら 400 の invalid_input（#1741）。
// 経験値は作ったときにも完了にしたときにも付かない（#1430）。
// 入れる先（sprint）を送ると、作ったタスクをそのスプリントのその列の末尾に入れる（スプリントの画面の列の末尾の空の行）。
// 作成、スプリントへの入れ込み（sprint_entries）、変更の履歴は同じ batch() で書き、入れ込みが断られたときはタスクも作られない。
// スプリントは同じワークスペースの削除していない、始まっていないか進行中のものでなければ 404（別の組織も 404）、終了したものなら
// 409 の conflict（reason は closed）。列は同じワークスペースの削除していないものでなければ 404、完了の列なら 409 の conflict
// （reason は done_column。完了にするのは task-complete）。位置はその列の中の末尾。置き場所は入れ先に関わらず、バックログ（tray = 'backlog'）。
// 親のストーリーがスプリントに入っていれば、作ったサブタスクも同じスプリントに入る（入れ先を送らなければ先頭の列の末尾）。
// 親と違うスプリントを入れ先に送ると 409 の conflict（in_story）。配下のサブタスクは sprint_entries の行を持たない（#1932）
export const taskCreate = defineOperation({
  name: 'task-create',
  description:
    'バックログにサブタスクを作る。タイトル、本文（任意、1万字まで）、ポイント（未設定か 0、1、2、3、5、8、13）、担当（任意）、期日（任意、YYYY-MM-DD）、開始日（任意、YYYY-MM-DD、期日以前）、親の課題（ストーリー・バグ・タスクのいずれか、任意）、リポジトリ（任意）、区分（親のないときだけ、任意）を指す。位置は親の配下の末尾。入れ先のスプリントと列（任意、完了の列は不可）を指すと、同時にその列の末尾に入れる',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    title: taskTitleSchema,
    body_md: longTextSchema.default(null),
    points: taskPointsSchema.nullable().default(null),
    assignee_user_id: idSchema.nullable().default(null),
    due_on: dueOnSchema.default(null),
    start_on: startOnSchema.default(null),
    story_id: idSchema.nullable().default(null),
    repository_id: idSchema.nullable().default(null),
    category_id: idSchema.nullable().default(null),
    sprint: z.object({ sprint_id: idSchema, column_id: idSchema }).nullable().default(null),
  }),
  output: z.object({ task: backlogTaskSchema }),
});
