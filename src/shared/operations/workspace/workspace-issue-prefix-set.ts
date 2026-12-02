import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

const issuePrefixSchema = z.string().regex(/^[A-Z]{2,10}$/);

export const workspaceIssuePrefixSet = defineOperation({
  name: 'workspace-issue-prefix-set',
  description: '課題 ID の接頭辞を初めて設定し、既存の課題に採番する',
  mode: 'write',
  permission: 'leader',
  workspace: true,
  input: z.object({ workspace_id: idSchema, issue_prefix: issuePrefixSchema }),
  output: z.object({ issue_prefix: issuePrefixSchema }),
});
