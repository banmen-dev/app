import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

const user = z.object({ user_id: idSchema.optional() });
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const settings = z.object({
  daily_hours: z.number().min(0).max(24),
  tolerance_percent: z.number().min(0).max(100),
  working_weekdays: z.number().int().min(1).max(127),
});
const historyEntry = settings.extend({ effective_month: month });
const period = z.object({
  work_start_on: z.iso.date().nullable(),
  work_end_on: z.iso.date().nullable(),
});
const periodDateInput = z.iso
  .date()
  .refine((date) => date >= '0001-01-01', { message: '日付は西暦1年以降にする' })
  .nullable();
const monthlyOverride = z.object({ month, hours: z.number().min(0) });
export const CAPACITY_OVERRIDES_PAGE_SIZE = 50;

export const capacitySettings = defineOperation({
  name: 'capacity-settings',
  description: '本人または組織の管理者が、積載量の基準、稼働期間、月の基準の上書きを読む',
  mode: 'read',
  permission: 'organization',
  input: user.extend({
    overrides_before: month.optional().describe('指定した月より前の上書きを返す'),
  }),
  output: period.extend({
    current_month: month,
    next_month: month,
    current: settings,
    next: settings,
    history: z.array(historyEntry),
    overrides: z.array(monthlyOverride).max(CAPACITY_OVERRIDES_PAGE_SIZE),
    next_overrides_before: month.optional(),
  }),
});

export const capacitySettingsUpdate = defineOperation({
  name: 'capacity-settings-update',
  description: '本人または組織の管理者が、翌月から適用する積載量の基準を保存する',
  mode: 'write',
  permission: 'organization',
  input: user.extend(historyEntry.shape),
  output: historyEntry,
});

export const capacityPeriodUpdate = defineOperation({
  name: 'capacity-period-update',
  description: '本人または組織の管理者が、積載量の稼働開始日と稼働終了日を保存する',
  mode: 'write',
  permission: 'organization',
  input: user
    .extend({
      work_start_on: periodDateInput,
      work_end_on: periodDateInput,
    })
    .refine(({ work_start_on, work_end_on }) => !work_start_on || !work_end_on || work_start_on <= work_end_on, {
      path: ['work_end_on'],
      message: '稼働終了日は稼働開始日以降にする',
    }),
  output: period,
});

export const capacityOverrideSet = defineOperation({
  name: 'capacity-override-set',
  description: '本人または組織の管理者が、当月以降の月の基準を時間で上書きする',
  mode: 'write',
  permission: 'organization',
  input: user.extend(monthlyOverride.shape),
  output: monthlyOverride,
});

export const capacityOverrideDelete = defineOperation({
  name: 'capacity-override-delete',
  description: '本人または組織の管理者が、当月以降の月の基準の上書きを取り消す',
  mode: 'write',
  permission: 'organization',
  input: user.extend({ month }),
  output: z.object({ month }),
});
