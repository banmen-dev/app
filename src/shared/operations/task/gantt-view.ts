import { z } from 'zod';
import { daysBetween, isCalendarDate } from '../../due.ts';
import { issueTypeSchema } from '../../story.ts';
import { idSchema } from '../../id.ts';
import { definitionRefSchema } from '../definition/definition.ts';
import { defineOperation } from '../define.ts';
import { sprintRefSchema } from '../sprint/sprint.ts';

// 日付のない行は最近作ったものから表示し、残りはバックログで読む。
export const GANTT_UNDATED_LIMIT = 1000;

const endpointSchema = z.object({
  on: z.string(),
  source: z.enum(['own', 'sprint', 'descendants']),
});
export const ganttRowSchema = z.object({
  id: z.string(),
  title: z.string(),
  completed_at: z.string().nullable(),
  due_on: z.string().nullable(),
  period: z.object({ start: endpointSchema.nullable(), end: endpointSchema.nullable() }).nullable(),
});
const ganttWorkspaceRowSchema = ganttRowSchema.extend({
  category: definitionRefSchema.optional(),
  can_delete: z.boolean().optional(),
  previous_id: z.string().nullable().optional(),
});
const ganttTaskSchema = ganttWorkspaceRowSchema.extend({
  // 取り込み元の期日を表示するときだけ、書き込みの照合に使う自分の値も返す。
  own_due_on: z.string().nullable().optional(),
  assignee: z.object({ id: z.string(), name: z.string() }).nullable(),
  sprint_id: z.string().nullable(),
});
const ganttStorySchema = ganttWorkspaceRowSchema.extend({
  issue_type: issueTypeSchema.optional(),
  tasks: z.array(ganttTaskSchema),
});
const parentChoice = z.object({ id: z.string(), title: z.string(), completed: z.boolean() });
const ganttEpicSchema = ganttWorkspaceRowSchema.extend({ stories: z.array(ganttStorySchema) });

export const ganttRangeInput = z
  .object({
    from: z.iso.date().describe('表示期間の初日（YYYY-MM-DD、両端を含めて最長 366 日）'),
    to: z.iso.date().describe('表示期間の最終日（YYYY-MM-DD）'),
  })
  .refine(
    ({ from, to }) => !isCalendarDate(from) || !isCalendarDate(to) || (from <= to && daysBetween(from, to) < 366),
    { path: ['to'], message: '表示期間は from から to まで、両端を含めて 1〜366 日' },
  );

const ganttDependencySchema = z.object({
  prerequisite_task_id: z.string(),
  task_id: z.string(),
});

export type GanttDependency = z.output<typeof ganttDependencySchema>;

export const ganttView = defineOperation({
  name: 'gantt-view',
  description:
    '指定期間に重なるバックログの木、タスクの前後関係、スプリント、休日と、日付なしの件数、ワークスペースの今日と週の始まりを返す',
  mode: 'read',
  permission: 'member',
  workspace: true,
  input: ganttRangeInput.safeExtend({
    workspace_id: idSchema,
    include_undated: z
      .boolean()
      .optional()
      .describe(
        '日付のない行は新しい1,000件とその祖先を木に含める。undated_count は全件。開いているワークスペースでは親候補も返す',
      ),
  }),
  output: z.object({
    today: z.string(),
    week_start: z.number().int().min(0).max(6),
    undated_count: z.number().int().nonnegative(),
    epics: z.array(ganttEpicSchema),
    stories: z.array(ganttStorySchema),
    tasks: z.array(ganttTaskSchema),
    dependencies: z.array(ganttDependencySchema).optional(),
    parent_choices: z
      .object({
        epics: z.array(parentChoice),
        stories: z.array(
          parentChoice.extend({ epic_id: z.string().nullable(), issue_type: issueTypeSchema.optional() }),
        ),
      })
      .optional(),
    sprints: z.array(sprintRefSchema.extend({ status: z.enum(['planned', 'active', 'closed']) })),
    holidays: z.array(z.object({ holiday_on: z.string(), name: z.string().nullable() })),
  }),
});

export type GanttView = z.output<typeof ganttView.output>;
