import { z } from 'zod';
import { idSchema } from '../../id.ts';
import {
  dueOnSchema,
  issueTypeSchema,
  linkUrlSchema,
  longTextSchema,
  startOnSchema,
  storyTitleSchema,
} from '../../story.ts';
import { defineOperation } from '../define.ts';
import { storyDetailSchema } from './story.ts';

// ストーリーを作る。親のエピックは epic_id で指す（任意）。同じワークスペースの削除していないエピックでなければ 404（別の組織も 404）、
// 完了したエピックなら 409 の conflict（details.reason は parent_completed）。
// 作った人（created_by）は呼んだ人。
// 区分（category_id）は親のないストーリーだけが持つ。親と一緒に送ると 409 の conflict（has_parent）で、エピックの下では親の区分を引き継ぐ。
// タイトル以外の欄は省略できる。区分（category_id）は、同じワークスペースの削除していない区分でなければ 404。
// after_story_id は省略で末尾、null で先頭、ID で同じ並びにある行の直後。直前の行が無ければ 404。
// 開始日（start_on）は期日以前。期日より後なら 400 の invalid_input（#1741）。
// 変更の履歴（entity_type = 'story'、create）も同時に書く
export const storyCreate = defineOperation({
  name: 'story-create',
  description:
    'ストーリー、バグ、タスクを作る。issue_type を省くとストーリーになる。issue_type の task はストーリーと同じ階層に作られ、task-create で作るサブタスクと区別する。受け入れ条件はストーリーだけに指定できる。タイトル、親のエピック、受け入れ条件、本文、期日、開始日（期日以前）、リンク、区分（親のないときだけ）を指す（タイトル以外は任意）。after_story_id で同じ親の中の位置を指す（省略で末尾、null で先頭、ID でその課題の直後）',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({
    workspace_id: idSchema,
    title: storyTitleSchema,
    issue_type: issueTypeSchema.default('story'),
    epic_id: idSchema.nullable().default(null),
    acceptance_criteria_md: longTextSchema.default(null),
    body_md: longTextSchema.default(null),
    due_on: dueOnSchema.default(null),
    start_on: startOnSchema.default(null),
    link_url: linkUrlSchema.default(null),
    category_id: idSchema.nullable().default(null),
    after_story_id: idSchema.nullable().optional(),
  }),
  output: z.object({ story: storyDetailSchema }),
});
