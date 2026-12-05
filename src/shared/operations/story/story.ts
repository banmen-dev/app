import { z } from 'zod';
import { issueTypeSchema } from '../../story.ts';
import { taskPointsSchema } from '../../task.ts';
import { resolvedCategorySchema } from '../definition/definition.ts';

// ストーリーの引き出し（読む、直す）と、作るダイアログが出す項目。作る操作と変える操作が、書いた後の値として返す
export const storyDetailSchema = z.object({
  id: z.string(),
  title: z.string(),
  issue_key: z.string().nullable().optional(),
  issue_type: issueTypeSchema,
  acceptance_criteria_md: z.string().nullable(),
  body_md: z.string().nullable(),
  due_on: z.string().nullable(),
  start_on: z.string().nullable(),
  link_url: z.string().nullable(),
  // ポイント（0 とフィボナッチ）。空は未見積もり。ポイントはストーリーと親のないサブタスクに付ける（#1933）
  points: taskPointsSchema.nullable(),
  // 親のエピック。親のあるストーリーは区分を振れない（親から引き継ぐ）
  epic_id: z.string().nullable(),
  // 引き継ぎを解いた区分（親のエピック、ストーリー自身の順）。inherited は親から引き継いだもの
  category: resolvedCategorySchema.nullable(),
});

export type StoryDetail = z.output<typeof storyDetailSchema>;
