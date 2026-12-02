import { z } from 'zod';
import { epicTitleSchema } from '../../epic.ts';
import { idSchema } from '../../id.ts';
import { dueOnSchema, linkUrlSchema, longTextSchema, startOnSchema } from '../../story.ts';
import { defineOperation } from '../define.ts';
import { epicDetailSchema } from './epic.ts';

// エピックを作る。作った人（created_by）と依頼主（requester_user_id）は呼んだ人。タイトル以外の欄は省略できる。
// 区分（category_id）は、同じワークスペースの削除していない区分でなければ 404（別の組織も 404）。
// after_epic_id は省略で末尾、null で先頭、ID で同じ並びにある行の直後。直前の行が無ければ 404。
// 開始日（start_on）は期日以前。期日より後なら 400 の invalid_input（#1741）。
// 変更の履歴（entity_type = 'epic'、create）も同時に書く
export const epicCreate = defineOperation({
  name: 'epic-create',
  description:
    'エピックを作る。タイトル、本文、期日、開始日（期日以前）、リンク、区分を指す（タイトル以外は任意）。after_epic_id で並びの位置を指す（省略で末尾、null で先頭、ID でそのエピックの直後）',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    title: epicTitleSchema,
    body_md: longTextSchema.default(null),
    due_on: dueOnSchema.default(null),
    start_on: startOnSchema.default(null),
    link_url: linkUrlSchema.default(null),
    category_id: idSchema.nullable().default(null),
    after_epic_id: idSchema.nullable().optional(),
  }),
  output: z.object({ epic: epicDetailSchema }),
});
