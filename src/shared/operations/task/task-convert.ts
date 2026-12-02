import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { conflictReasonOf } from '../conflict-reason.ts';
import { defineOperation } from '../define.ts';

// API の task はサブタスク、issue_task はストーリーと同じ階層のタスク。
export const taskConvertKinds = ['story', 'epic', 'bug', 'issue_task'] as const;
export type TaskConvertKind = (typeof taskConvertKinds)[number];

// タスクの種類の変更を 409 の conflict で断った理由（details.reason）。
// completed は完了している、in_sprint はスプリントに入っている、imported は取り込んだタスク、
// has_comments は削除していないコメントがある、has_attachments は添付がある、has_field_values は削除していない決まった欄に値がある（削除した欄の値は数えず、元の行に残り先へ運ばれない）、
// parent_completed は置く先のエピックが完了している（ストーリーに変えるときだけ）、
// changed は読んでから書くまでに別の要求がタスクか置く先を変えた（先に変えた要求があったことを含む）
export const taskConvertConflictReasons = [
  'completed',
  'in_sprint',
  'imported',
  'has_comments',
  'has_attachments',
  'has_field_values',
  'has_dependencies',
  'parent_completed',
  'changed',
] as const;
export type TaskConvertConflictReason = (typeof taskConvertConflictReasons)[number];

export function taskConvertConflictReasonOf(details: unknown): TaskConvertConflictReason | undefined {
  return conflictReasonOf(details, taskConvertConflictReasons);
}

// 種類間の変更、引き継ぐ値、エラーの詳細は docs/requirements.md の「種類の変更」。
export const taskConvert = defineOperation({
  name: 'task-convert',
  description:
    'サブタスクをストーリー、バグ、タスク（kind: story、bug、issue_task）かエピックに作り直す。作った人かリーダー（管理者を含む）が変えられる。完了済み、取り込み、スプリント内、コメント・添付・有効な決まった欄の値・前後の関係があると断る。エピックの配下へ作るときは、親のエピックが完了している場合も断る',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    task_id: idSchema,
    kind: z.enum(taskConvertKinds),
  }),
  output: z.object({
    task_id: z.string(),
    kind: z.enum(taskConvertKinds),
    id: z.string(),
  }),
});
