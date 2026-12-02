import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { ISSUE_PREFIX_PATTERN } from '../../workspace.ts';
import { defineOperation } from '../define.ts';

const issuePrefixSchema = z.string().regex(ISSUE_PREFIX_PATTERN);

export const workspaceIssuePrefixSet = defineOperation({
  name: 'workspace-issue-prefix-set',
  description: '課題 ID の接頭辞を初めて設定し、既存の課題に採番する',
  mode: 'write',
  permission: 'leader',
  workspace: true,
  rateLimit: { max: 30, windowSeconds: 600 },
  input: z.object({ workspace_id: idSchema, issue_prefix: issuePrefixSchema }),
  output: z.object({ issue_prefix: issuePrefixSchema }),
});
