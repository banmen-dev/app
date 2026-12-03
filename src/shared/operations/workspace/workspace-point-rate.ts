import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

export const pointRateMonth = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
export const hoursPerPoint = z.number().positive();
const rate = z.object({ effective_month: pointRateMonth, hours_per_point: hoursPerPoint });

export const workspacePointRateList = defineOperation({
  name: 'workspace-point-rate-list',
  description: '今月の換算比率と、適用開始月が新しい順の履歴（変更予定を含む）を読む',
  mode: 'read',
  permission: 'leader',
  workspace: true,
  input: z.object({ workspace_id: idSchema }),
  output: z.object({
    current_month: pointRateMonth,
    next_month: pointRateMonth,
    current: rate.nullable(),
    history: z.array(rate),
  }),
});

export const workspacePointRateSet = defineOperation({
  name: 'workspace-point-rate-set',
  description: 'ワークスペースのタイムゾーンで翌月以降の換算比率を設定する',
  mode: 'write',
  permission: 'leader',
  workspace: true,
  input: rate.extend({ workspace_id: idSchema }),
  output: rate,
});
