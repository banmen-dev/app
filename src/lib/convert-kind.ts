import { epicConvert, epicConvertConflictReasonOf, epicGet } from '../shared/operations/epic/index.ts';
import { storyConvert, storyConvertConflictReasonOf, storyGet } from '../shared/operations/story/index.ts';
import { taskConvert, taskConvertConflictReasonOf, taskDetail } from '../shared/operations/task/index.ts';
import type { DictionaryKey, TemplateParams } from '../shared/vocabulary.ts';
import { callOperation, type ApiResult } from './api.ts';
import { t } from './vocabulary.svelte.ts';

// 種類の変更（task-convert、story-convert、epic-convert）の画面側の決まり。ConvertKindDialog が使う。
// 変えられる種類の組、変えられない理由の文、変えた先の読み取り、読んだ詳細から分かる「送る前に断れる理由」をここに置く

export type ItemKind = 'task' | 'story' | 'epic';
export type ConvertTo = { kind: ItemKind; id: string };

// ダイアログが親に渡す結果。converted の already は、別の人が先に変えていた（この操作で変えたのではない）
export type ConvertOutcome =
  | { type: 'converted'; from: { kind: ItemKind; id: string }; to: ConvertTo; already: boolean }
  | { type: 'gone' }
  | { type: 'closed' };

// 変える先に選べる種類。元の種類は含まない（先頭が既定）
export const convertTargets: Record<ItemKind, readonly [ItemKind, ItemKind]> = {
  task: ['story', 'epic'],
  story: ['task', 'epic'],
  epic: ['story', 'task'],
};

// 変えられない理由。送る前に詳細から分かるものと、サーバーが 409 の details.reason で断るもの
export type ConvertBlock =
  | 'completed'
  | 'has_children'
  | 'imported'
  | 'in_sprint'
  | 'has_comments'
  | 'has_attachments'
  | 'has_field_values'
  | 'parent_completed'
  | 'too_long';

const blockKeys: Record<ConvertBlock, DictionaryKey> = {
  completed: 'convertBlockedCompleted',
  has_children: 'convertBlockedHasChildren',
  imported: 'convertBlockedImported',
  in_sprint: 'convertBlockedInSprint',
  has_comments: 'convertBlockedHasComments',
  has_attachments: 'convertBlockedHasAttachments',
  has_field_values: 'convertBlockedHasFieldValues',
  parent_completed: 'convertBlockedParentCompleted',
  too_long: 'convertBlockedTooLong',
};

// 理由の文。配下の呼び名は、元の種類（エピックならストーリー、ストーリーならタスク）で変える
export function blockText(block: ConvertBlock, kind: ItemKind): string {
  const params: TemplateParams = {
    done: t('done'),
    task: t('task'),
    story: t('story'),
    epic: t('epic'),
    sprint: t('sprint'),
    children: kind === 'epic' ? t('story') : t('task'),
  };
  // ストーリーの親のエピックが完了しているときは、どの行き先にも変えられない（置く先でなく親の話）
  if (block === 'parent_completed' && kind === 'story') return t('convertBlockedParentCompletedStory', params);
  return t(blockKeys[block], params);
}

// 引き継がれないものの文（元の種類と先の種類ごとの1行ずつ）。空なら、引き継がれないものは無い
export function lostLines(from: ItemKind, to: ItemKind): string[] {
  const lines: string[] = [];
  if (from === 'task') {
    lines.push(
      t('convertKindLostTask', {
        points: t('points'),
        assignee: t('assignee'),
        delegatee: t('delegatee'),
        repository: t('repository'),
        todayMark: t('todayMark'),
      }),
    );
  }
  if (from === 'story') lines.push(t('convertKindLostStory'));
  if (from === 'epic') lines.push(t('convertKindLostEpic'));
  if (to === 'task' && from !== 'task') {
    lines.push(t('convertKindNewTask', { task: t('task'), points: t('points'), assignee: t('assignee') }));
  }
  return lines;
}

// 引き継ぐものの文
export function carriedText(): string {
  return t('convertKindCarriedValue', { due: t('due'), requester: t('requester'), category: t('category') });
}

// 変えた元の読み取り（404）の details から、先の種類と ID を取る
export function convertedToOf(details: unknown): ConvertTo | undefined {
  if (typeof details !== 'object' || details === null || !('converted_to' in details)) return undefined;
  const to = details.converted_to;
  if (typeof to !== 'object' || to === null) return undefined;
  const { kind, id } = to as { kind?: unknown; id?: unknown };
  if ((kind !== 'task' && kind !== 'story' && kind !== 'epic') || typeof id !== 'string' || id === '') return undefined;
  return { kind, id };
}

// 読んだ詳細。変える前に分かる、変えられない理由と、削除できる（＝変えられる）人かを決める材料
export type ConvertFacts = {
  title: string;
  // 呼んだ人が変えられるか（作った人かリーダー。削除できる人と同じ）
  allowed: boolean;
  // 送る前に分かる、変えられない理由。無ければ null
  block: ConvertBlock | null;
};

export async function readConvertFacts(
  kind: ItemKind,
  slug: string,
  workspaceId: string,
  id: string,
): Promise<ApiResult<ConvertFacts>> {
  if (kind === 'task') {
    const result = await callOperation(taskDetail, { workspace_id: workspaceId, task_id: id }, { slug });
    if (!result.ok) return result;
    const task = result.data.task;
    const block: ConvertBlock | null =
      task.completed_at !== null
        ? 'completed'
        : task.is_imported
          ? 'imported'
          : task.sprint !== null
            ? 'in_sprint'
            : null;
    return { ok: true, data: { title: task.title, allowed: task.can_delete, block } };
  }
  if (kind === 'story') {
    const result = await callOperation(storyGet, { workspace_id: workspaceId, story_id: id }, { slug });
    if (!result.ok) return result;
    const block: ConvertBlock | null =
      result.data.completed_at !== null
        ? 'completed'
        : result.data.children.tasks > 0
          ? 'has_children'
          : result.data.parent_finished
            ? 'parent_completed'
            : null;
    return { ok: true, data: { title: result.data.story.title, allowed: result.data.can_delete, block } };
  }
  const result = await callOperation(epicGet, { workspace_id: workspaceId, epic_id: id }, { slug });
  if (!result.ok) return result;
  const block: ConvertBlock | null =
    result.data.completed_at !== null ? 'completed' : result.data.children.stories > 0 ? 'has_children' : null;
  return { ok: true, data: { title: result.data.epic.title, allowed: result.data.can_delete, block } };
}

// 変える。結果は先の種類と ID に揃える
export async function sendConvert(
  from: ItemKind,
  slug: string,
  workspaceId: string,
  id: string,
  to: ItemKind,
): Promise<ApiResult<ConvertTo>> {
  if (from === 'task') {
    const result = await callOperation(
      taskConvert,
      { workspace_id: workspaceId, task_id: id, kind: to as 'story' | 'epic' },
      { slug },
    );
    return result.ok ? { ok: true, data: { kind: result.data.kind, id: result.data.id } } : result;
  }
  if (from === 'story') {
    const result = await callOperation(
      storyConvert,
      { workspace_id: workspaceId, story_id: id, kind: to as 'task' | 'epic' },
      { slug },
    );
    return result.ok ? { ok: true, data: { kind: result.data.kind, id: result.data.id } } : result;
  }
  const result = await callOperation(
    epicConvert,
    { workspace_id: workspaceId, epic_id: id, kind: to as 'story' | 'task' },
    { slug },
  );
  return result.ok ? { ok: true, data: { kind: result.data.kind, id: result.data.id } } : result;
}

// 409 の details.reason を、変えられない理由に直す。changed（読んでから書くまでに別の要求が変えた）は理由にしない
export function conflictBlockOf(from: ItemKind, details: unknown): ConvertBlock | 'changed' | undefined {
  const reason =
    from === 'task'
      ? taskConvertConflictReasonOf(details)
      : from === 'story'
        ? storyConvertConflictReasonOf(details)
        : epicConvertConflictReasonOf(details);
  return reason;
}

// 引き出しや行から、変えた後に開く先の ID を URL に差す（クエリの名前は種類ごと）
export const convertQueryKey: Record<ItemKind, 'task' | 'story' | 'epic_id'> = {
  task: 'task',
  story: 'story',
  epic: 'epic_id',
};

// 変えた先を開く URL。タスクとエピックは専用の画面、ストーリーはバックログの上の引き出し。
// 開いていた画面が引き出しでなく、専用の画面（タスクの画面、エピックの画面）のときに使う
export function convertedHref(slug: string, workspaceId: string, to: ConvertTo): string {
  const base = `/${encodeURIComponent(slug)}/w/${encodeURIComponent(workspaceId)}`;
  const id = encodeURIComponent(to.id);
  if (to.kind === 'task') return `${base}/tasks/${id}`;
  if (to.kind === 'epic') return `${base}/epics/${id}`;
  return `${base}?story=${id}`;
}
