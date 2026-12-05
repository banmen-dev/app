import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

export const COMPLETION_PAGE_SIZE = 100;
export const completionPage = z.number().int().min(1).max(1_000_000);
export const completionMonth = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
export const completionMonthKind = z.enum(['completed', 'billing']);
const category = z.object({ id: z.string(), name: z.string(), deleted_at: z.string().nullable() });

export const completionList = defineOperation({
  name: 'completion-list',
  description: 'ワークスペースの完了の記録を完了した月または計上月で読み、件数とポイントを区分ごとに集計する',
  mode: 'read',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    month: completionMonth.optional().describe('YYYY-MM。省くとワークスペースのタイムゾーンの今月'),
    month_kind: completionMonthKind.default('completed'),
    page: completionPage.default(1).describe('完了日時の新しい順に100件ずつ。1から数える'),
    category_id: idSchema.nullable().optional().describe('省くと全区分、null は区分なし'),
  }),
  output: z.object({
    month: completionMonth,
    categories: z.array(category),
    records: z.array(
      z.object({
        id: z.string(),
        // 完了したもの。task はサブタスク、story はストーリー（課題の種類のストーリー、バグ、タスクを含む。#1933）
        kind: z.enum(['task', 'story']),
        // 完了したサブタスクかストーリーの題
        task_title: z.string(),
        completed_at: z.string(),
        completed_by_name: z.string().nullable(),
        completed_by_left: z.boolean(),
        assignee_name: z.string().nullable(),
        assignee_left: z.boolean(),
        points: z.number().int().nullable(),
        sprint: z.object({ name: z.string().nullable(), start_on: z.string(), end_on: z.string() }).nullable(),
        category_id: z.string().nullable(),
        billing_month: z.string().nullable(),
      }),
    ),
    totals: z.object({ count: z.number().int(), points: z.number().int() }),
    by_category: z.array(
      z.object({
        category_id: z.string().nullable(),
        count: z.number().int(),
        points: z.number().int(),
      }),
    ),
  }),
});
