import { z } from 'zod';
import { issueTypeSchema } from '../../story.ts';
import { idSchema } from '../../id.ts';
import { conflictReasonOf } from '../conflict-reason.ts';
import { defineOperation } from '../define.ts';

// API の task はサブタスク、issue_task はストーリーと同じ階層のタスク。
export const storyConvertKinds = ['task', 'epic', 'story', 'bug', 'issue_task'] as const;
export type StoryConvertKind = (typeof storyConvertKinds)[number];

// ストーリーの種類の変更を 409 の conflict で断った理由（details.reason）。
// completed は完了している、has_children は配下に削除していないタスクがある（完了したものも数える）、
// parent_completed は親のエピックが完了している（完了したエピックの下のストーリーは親を変えられない）、
// too_long は受け入れ条件を本文の末尾に写すと本文の上限（1 万字）を超える、
// in_sprint はスプリントに入っている（エピックとサブタスクへは作り直すので、先にスプリントから外す。同じ階層への変更は断らない）、
// changed は読んでから書くまでに別の要求がストーリーか親を変えた（先に変えた要求があったことを含む）
export const storyConvertConflictReasons = [
  'completed',
  'has_children',
  'in_sprint',
  'parent_completed',
  'too_long',
  'changed',
] as const;
export type StoryConvertConflictReason = (typeof storyConvertConflictReasons)[number];

export function storyConvertConflictReasonOf(details: unknown): StoryConvertConflictReason | undefined {
  return conflictReasonOf(details, storyConvertConflictReasons);
}

// 種類間の変更、引き継ぐ値、エラーの詳細は docs/requirements.md の「種類の変更」。
export const storyConvert = defineOperation({
  name: 'story-convert',
  description:
    'ストーリー・バグ・タスクの種類を変える。同じ階層（kind: story、bug、issue_task）は ID を保ち、エピック・サブタスク（kind: epic、task）へは作り直す。expected_issue_type を渡すと、想定した元の種類と同じ場合だけ変更する。既に先の種類なら同じ ID を返す。作った人かリーダー（管理者を含む）が変えられる。完了済み、配下あり、親のエピックが完了済み、受け入れ条件を写した本文が上限を超えると断る',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    story_id: idSchema,
    kind: z.enum(storyConvertKinds),
    expected_issue_type: issueTypeSchema.optional(),
  }),
  output: z.object({
    story_id: z.string(),
    kind: z.enum(storyConvertKinds),
    id: z.string(),
  }),
});
