import { z } from 'zod';
import { defineOperation } from '../define.ts';
import { ganttRangeInput, ganttRowSchema } from '../task/gantt-view.ts';

export const myGantt = defineOperation({
  name: 'my-gantt',
  description: '組織内で所属するワークスペースの自分の担当を、ガントチャート用に返す',
  mode: 'read',
  permission: 'organization',
  input: ganttRangeInput,
  output: z.object({
    workspaces: z.array(z.object({ id: z.string(), name: z.string(), tasks: z.array(ganttRowSchema) })),
    holidays: z.array(z.object({ holiday_on: z.string(), name: z.string().nullable() })),
    undated_count: z.number().int().nonnegative(),
    has_tasks: z.boolean(),
  }),
});

export type MyGantt = z.output<typeof myGantt.output>;
