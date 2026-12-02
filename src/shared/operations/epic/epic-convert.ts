import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { conflictReasonOf } from '../conflict-reason.ts';
import { defineOperation } from '../define.ts';

// API の task はサブタスク、issue_task はストーリーと同じ階層のタスク。
export const epicConvertKinds = ['story', 'task', 'bug', 'issue_task'] as const;
export type EpicConvertKind = (typeof epicConvertKinds)[number];

// エピックの種類の変更を 409 の conflict で断った理由（details.reason）。
// completed はクリア済み、has_children は配下に削除していないストーリーがある（完了したものも数える）、
// changed は読んでから書くまでに別の要求がエピックを変えた（先に変えた要求があったことを含む）
export const epicConvertConflictReasons = ['completed', 'has_children', 'changed'] as const;
export type EpicConvertConflictReason = (typeof epicConvertConflictReasons)[number];

export function epicConvertConflictReasonOf(details: unknown): EpicConvertConflictReason | undefined {
  return conflictReasonOf(details, epicConvertConflictReasons);
}

// 種類間の変更、引き継ぐ値、エラーの詳細は docs/requirements.md の「種類の変更」。
export const epicConvert = defineOperation({
  name: 'epic-convert',
  description:
    'エピックをストーリー、バグ、タスク（kind: story、bug、issue_task）かサブタスク（kind: task）に作り直す。作った人かリーダー（管理者を含む）が変えられる。完了済み、または削除していない配下がある場合は断る',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    epic_id: idSchema,
    kind: z.enum(epicConvertKinds),
  }),
  output: z.object({
    epic_id: z.string(),
    kind: z.enum(epicConvertKinds),
    id: z.string(),
  }),
});
