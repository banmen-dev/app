import { z } from 'zod';
import { idSchema } from '../../id.ts';
import { conflictReasonOf } from '../conflict-reason.ts';
import { defineOperation } from '../define.ts';

// アーカイブの一覧に1回の読み取りで返すタスクの上限と、1回でアーカイブする・受信箱へ戻すタスクの上限
export const ARCHIVE_LIST_LIMIT = 200;
export const ARCHIVE_MOVE_LIMIT = 100;

// アーカイブの1行。取り込み元のキー、URL、取り込み元のリポジトリ、担当、アーカイブした人と日時を画面が行に出す。本文は載せない
export const archiveTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  issue_key: z.string().nullable().optional(),
  source_key: z.string(),
  is_source_done: z.boolean(),
  source_url: z.string(),
  source_container_name: z.string(),
  connection_name: z.string(),
  repository: z.object({ id: z.string(), name: z.string() }).nullable(),
  assignee: z.object({ id: z.string(), name: z.string() }).nullable(),
  // アーカイブした日時（UTC）と人。履歴が読めないとき（取り込み元が消えた、履歴の保持期間を過ぎた）は null
  archived_at: z.string().nullable(),
  archived_by: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type ArchiveTask = z.output<typeof archiveTaskSchema>;

// アーカイブの一覧。削除していない、アーカイブ（tray = 'archive'）のタスクを、アーカイブした順の新しい方から
// ARCHIVE_LIST_LIMIT 件まで返す。total はアーカイブの全件の数（上限を超えたとき、画面が残りを知らせる）。閉じたワークスペースでも読める
export const archiveList = defineOperation({
  name: 'archive-list',
  description: 'アーカイブした取り込んだタスクを読む',
  mode: 'read',
  permission: 'member',
  workspace: true,
  input: z.object({ workspace_id: idSchema }),
  output: z.object({ tasks: z.array(archiveTaskSchema), total: z.number().int() }),
});

const taskIdsSchema = z
  .array(idSchema)
  .min(1)
  .max(ARCHIVE_MOVE_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, { message: '同じタスクを2回選べません' });

// アーカイブを 409 の conflict で断った理由（details.reason）。
// not_imported は、手で作ったタスクが混じった（手で作ったタスクはアーカイブできず、削除で片付ける）。
// already_archived は、すでにアーカイブしたタスクが混じった。completed は、完了したタスクが混じった（完了の記録とスプリントの内訳を保つため、完了したタスクはアーカイブしない）。どれも何も書かず、読み直しを促す
export const taskArchiveConflictReasons = ['not_imported', 'already_archived', 'completed'] as const;
export type TaskArchiveConflictReason = (typeof taskArchiveConflictReasons)[number];

export function taskArchiveConflictReasonOf(details: unknown): TaskArchiveConflictReason | undefined {
  return conflictReasonOf(details, taskArchiveConflictReasons);
}

// 選んだ取り込んだタスク（ARCHIVE_MOVE_LIMIT 件まで）を、受信箱、バックログ、スプリントのどこからでもアーカイブの末尾へ移す。
// 外すのはスプリント、列、親で、ポイント、期日、詳細、コメントは残す。スプリントに入っていれば sprint_entries を removed で閉じる。
// 変更の履歴は {"tray": [前, "archive"]} に、外した親（story）とスプリント（sprint）を添える（書く時点の題と名前）。
// 無いタスク（別の組織・別のワークスペース・削除済み）は 404。手で作ったタスクかアーカイブ済みが混じれば何も書かず 409（reason は上）。
// 閉じたワークスペースは 409 の workspace_closed。読んでから書くまでに誰かが動かしたときは、何も書かず 409 の conflict（reason なし）。
// 同じ ID の重複は 400
export const taskArchive = defineOperation({
  name: 'task-archive',
  description: '選んだ取り込んだタスクを、アーカイブへまとめて移す',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({ workspace_id: idSchema, task_ids: taskIdsSchema }),
  output: z.object({ archived: z.number().int() }),
});

// 受信箱へ戻すのを 409 の conflict で断った理由。not_in_archive は、選んだタスクにアーカイブに無いものが混じった。
// 手で作ったタスクは、`tasks` の CHECK（`is_imported = 1 OR tray = 'backlog'`）でアーカイブに入れないので、戻す理由には無い。何も戻さず、読み直しを促す
export const archiveRestoreConflictReasons = ['not_in_archive'] as const;
export type ArchiveRestoreConflictReason = (typeof archiveRestoreConflictReasons)[number];

export function archiveRestoreConflictReasonOf(details: unknown): ArchiveRestoreConflictReason | undefined {
  return conflictReasonOf(details, archiveRestoreConflictReasons);
}

// 選んだアーカイブのタスク（ARCHIVE_MOVE_LIMIT 件まで）を、受信箱へ戻す。ポイント、期日、詳細、コメントは残っている。
// 履歴は {"tray": ["archive", "inbox"]}。完了の印を外したときは completed_at と completed_by も添える。404、400、409 は task-archive と同じ（理由は not_in_archive）
export const archiveToInbox = defineOperation({
  name: 'archive-to-inbox',
  description: '選んだアーカイブのタスクを、受信箱へ戻す',
  mode: 'write',
  permission: 'member',
  workspace: true,
  input: z.object({ workspace_id: idSchema, task_ids: taskIdsSchema }),
  output: z.object({ restored: z.number().int() }),
});
