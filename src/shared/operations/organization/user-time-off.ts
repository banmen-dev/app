import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { defineOperation } from '../define.ts';

const user = z.object({ user_id: idSchema.optional() });
const date = z.iso.date().refine((value) => value >= '0001-01-01');
const timeOff = z.object({ off_on: date, kind: z.enum(['full', 'half']) });
export const USER_TIME_OFF_PAGE_SIZE = 50;

export const userTimeOffList = defineOperation({
  name: 'user-time-off-list',
  description: '本人または組織の管理者が、登録した休みの一覧を読む',
  mode: 'read',
  permission: 'organization',
  input: user.extend({ before: date.optional().describe('指定した日より前の休みを返す') }),
  output: z.object({
    time_off: z.array(timeOff).max(USER_TIME_OFF_PAGE_SIZE),
    next_before: date.optional(),
  }),
});

export const userTimeOffSet = defineOperation({
  name: 'user-time-off-set',
  description: '本人または組織の管理者が、日付を指定して終日または半日の休みを登録する',
  mode: 'write',
  permission: 'organization',
  input: user.extend(timeOff.shape),
  output: timeOff,
});

export const userTimeOffDelete = defineOperation({
  name: 'user-time-off-delete',
  description: '本人または組織の管理者が、日付を指定して休みを削除する',
  mode: 'write',
  permission: 'organization',
  input: user.extend({ off_on: date }),
  output: z.object({ off_on: date }),
});
