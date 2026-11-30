import { z } from 'zod';
import { backlogQuerySchema } from '../../backlog-query-schema.ts';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

export const TASK_DEPENDENCY_LIMIT = 20;
export const TASK_DEPENDENCY_CANDIDATE_PAGE_SIZE = 30;

export const taskDependencyTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  completed_at: z.string().nullable(),
});

export const taskDependenciesSchema = z.object({
  prerequisites: z.array(taskDependencyTaskSchema),
  dependents: z.array(taskDependencyTaskSchema),
});

export type TaskDependencies = z.output<typeof taskDependenciesSchema>;

const pair = z.object({ workspace_id: idSchema, task_id: idSchema, prerequisite_task_id: idSchema });
const result = pair.omit({ workspace_id: true });

export const taskDependencyAdd = defineOperation({
  name: 'task-dependency-add',
  description: 'バックログのタスクに、同じワークスペースの先に終えるタスクを付ける',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: pair,
  output: result,
});

export const taskDependencyRemove = defineOperation({
  name: 'task-dependency-remove',
  description: '先に終えるタスクを外す。アーカイブや受信箱のタスクとの関係も外せる',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: pair,
  output: result,
});

export const taskDependencyCandidates = defineOperation({
  name: 'task-dependency-candidates',
  description: '先に終えるタスクの候補を題で探す。完了済みのタスクも含む',
  mode: 'read',
  permission: 'member',
  workspace: true,
  input: pair.omit({ prerequisite_task_id: true }).extend({ query: backlogQuerySchema, before: idSchema.optional() }),
  output: z.object({ tasks: z.array(taskDependencyTaskSchema), next: idSchema.nullable() }),
});
