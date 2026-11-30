// 開始日（start_on）と期日（due_on）の前後の検査。エピック、ストーリー、タスクの作成と変更が共通で使う（#1741）。
// 開始日は期日以前でなければならない。比べるのは Banmen で振った期日（due_on）だけで、取り込み元の期限（source_due_on）とは比べない
// （取り込み元の期限は同期で変わり、後から食い違っても書き込みを止められないため）。
// 暦に存在する YYYY-MM-DD は、文字列の比較が日付の前後と一致する
import type { OrganizationDb } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { throwIfClosed } from './write-guards.ts';

// 開始日が期日より後なら 400 の invalid_input。details の形は入力の検証（{ path, code, message }）と同じで、画面が欄の近くに理由を出す。
// message は開発者向けの固定の文で、入力の値を入れない。片方が空なら、比べるものが無いので通す
export function assertStartNotAfterDue(startOn: string | null | undefined, dueOn: string | null | undefined): void {
  if (startOn == null || dueOn == null || startOn <= dueOn) return;
  throw new ApiError(400, 'invalid_input', [
    { path: 'start_on', code: 'start_after_due', message: '開始日は期日以前の日付にする' },
  ]);
}

// 前後の検査に落ちるときだけ、閉じたワークスペースの 409（workspace_closed）を先に返す。
// 通るときは読み取りを足さない（閉じたワークスペースへの書き込みは、書く文の openWorkspace の条件が止める）
export async function assertStartNotAfterDueOpen(
  db: OrganizationDb,
  workspaceId: string,
  startOn: string | null | undefined,
  dueOn: string | null | undefined,
): Promise<void> {
  try {
    assertStartNotAfterDue(startOn, dueOn);
  } catch (error) {
    await throwIfClosed(db, workspaceId);
    throw error;
  }
}

// 変更の後の開始日と期日（送られた欄は新しい値、送られない欄は読んだ値）
export function afterUpdate(
  current: { start_on: string | null; due_on: string | null },
  values: { start_on?: string | null; due_on?: string | null },
): { startOn: string | null; dueOn: string | null } {
  return {
    startOn: values.start_on === undefined ? current.start_on : values.start_on,
    dueOn: values.due_on === undefined ? current.due_on : values.due_on,
  };
}
