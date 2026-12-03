import { EPIC_TITLE_MAX_LENGTH, epicTitleProblem } from '../shared/epic.ts';
import { epicCreate, epicGet, epicMove } from '../shared/operations/epic/index.ts';
import { storyCreate, storyGet, storyMove } from '../shared/operations/story/index.ts';
import { taskCreate, taskMove, type GanttView } from '../shared/operations/task/index.ts';
import { STORY_TITLE_MAX_LENGTH, storyTitleProblem } from '../shared/story.ts';
import { TASK_TITLE_MAX_LENGTH, taskTitleProblem } from '../shared/task.ts';
import { callOperation } from './api.ts';
import { indexTree, ROOT, type DragItem } from './backlog-drop.ts';
import type { BacklogDraftKind } from './draft-kind.ts';
import type { GanttRow } from './gantt-display.ts';
import type { GanttFollowingRow, GanttInsertPosition } from './gantt-insert.ts';
import { t } from './vocabulary.svelte.ts';

export const GANTT_ROOT_DRAFT_ID = 'draft:root';
export const GANTT_INSERT_DRAFT_ID = 'draft:insert';
export type GanttTableRow = GanttRow & { done: boolean; overdue: boolean; description: string };
export type GanttDisplayRow<T extends GanttRow> =
  T | { kind: 'draft'; id: string; story: T } | { kind: 'insert'; id: typeof GANTT_INSERT_DRAFT_ID };
export type GanttSection<T extends GanttRow> = { id: string; label?: string; rows: GanttDisplayRow<T>[] };

export type GanttEditing = {
  slug: string;
  workspaceId: string;
  loadedAt: number;
  canMove: boolean;
  stale: boolean;
  reload: (notifyOnError?: boolean) => Promise<boolean>;
  onstale: () => void;
};

export function ganttTreeIndex(view: GanttView) {
  const stories = [...view.epics.flatMap((epic) => epic.stories), ...view.stories];
  const summarize = (items: GanttView['stories']) =>
    items.map(({ id, completed_at }) => ({ id, open: completed_at === null }));
  return indexTree({
    epics: view.epics.map(({ id }) => id),
    openEpics: view.epics.filter(({ completed_at }) => completed_at === null).map(({ id }) => id),
    storyLists: {
      [ROOT]: summarize(view.stories),
      ...Object.fromEntries(view.epics.map(({ id, stories }) => [id, summarize(stories)])),
    },
    taskLists: {
      [ROOT]: view.tasks.map(({ id }) => id),
      ...Object.fromEntries(stories.map(({ id, tasks }) => [id, tasks.map((task) => task.id)])),
    },
    completedTasks: [...view.tasks, ...stories.flatMap(({ tasks }) => tasks)]
      .filter(({ completed_at }) => completed_at !== null)
      .map(({ id }) => id),
  });
}

export function withStoryDrafts<T extends GanttRow>(
  rows: T[],
  collapsed: ReadonlySet<string>,
  editable: boolean,
): GanttDisplayRow<T>[] {
  if (!editable) return rows;
  const output: GanttDisplayRow<T>[] = [];
  let story: T | undefined;
  for (const row of rows) {
    if (story && row.depth <= story.depth) {
      output.push({ kind: 'draft', id: `draft:${story.id}`, story });
      story = undefined;
    }
    output.push(row);
    if (row.kind === 'story' && row.completed_at === null && !collapsed.has(row.id)) story = row;
  }
  if (story) output.push({ kind: 'draft', id: `draft:${story.id}`, story });
  return output;
}

const titleRules = {
  epic: { problem: epicTitleProblem, max: EPIC_TITLE_MAX_LENGTH },
  story: { problem: storyTitleProblem, max: STORY_TITLE_MAX_LENGTH },
  task: { problem: taskTitleProblem, max: TASK_TITLE_MAX_LENGTH },
};

export function ganttTitleProblem(draftKind: BacklogDraftKind, title: string): string | null {
  const kind = draftKind === 'bug' || draftKind === 'issueTask' ? 'story' : draftKind;
  const { problem, max } = titleRules[kind];
  switch (problem(title)) {
    case 'too_long':
      return t(`${kind}TitleTooLong`, { max });
    case 'invalid_character':
      return t(`${kind}TitleInvalidCharacter`);
    case 'required':
      return t(`${kind}TitleRequired`);
    default:
      return null;
  }
}

// 作成 API が検査するのは直前の行。隙間の下の行は送信前に読み直す。
// 確認できたら null、読み取りの失敗と親の変更はエラーのステータスを返す。
export async function ganttFollowingRowStatus(edit: GanttEditing, row: GanttFollowingRow): Promise<number | null> {
  const workspace_id = edit.workspaceId;
  const options = { slug: edit.slug };
  if (row.kind === 'epic') {
    const result = await callOperation(epicGet, { workspace_id, epic_id: row.id }, options);
    return result.ok ? null : result.status;
  }
  const result = await callOperation(storyGet, { workspace_id, story_id: row.id }, options);
  if (!result.ok) return result.status;
  return result.data.story.epic_id === row.parentId ? null : 409;
}

export async function createGanttRow(
  edit: GanttEditing,
  kind: BacklogDraftKind,
  title: string,
  storyId: string | null,
  position?: Pick<GanttInsertPosition, 'parentId' | 'afterId'>,
  dueOn?: string | null,
) {
  const input = { workspace_id: edit.workspaceId, title, ...(dueOn === undefined ? {} : { due_on: dueOn }) };
  const options = { slug: edit.slug };
  switch (kind) {
    case 'epic':
      return callOperation(epicCreate, { ...input, after_epic_id: position?.afterId }, options);
    case 'story':
    case 'bug':
    case 'issueTask':
      return callOperation(
        storyCreate,
        {
          ...input,
          epic_id: position?.parentId ?? null,
          after_story_id: position?.afterId,
          issue_type: kind === 'issueTask' ? 'task' : kind,
        },
        options,
      );
    case 'task':
      return callOperation(taskCreate, { ...input, story_id: storyId }, options);
  }
}

export async function moveGanttRow(
  edit: GanttEditing,
  { kind, id }: DragItem,
  parentId: string | null,
  afterId?: string | null,
) {
  const input = { workspace_id: edit.workspaceId };
  const options = { slug: edit.slug };
  switch (kind) {
    case 'task':
      return callOperation(taskMove, { ...input, task_id: id, story_id: parentId, after_task_id: afterId }, options);
    case 'story':
      return callOperation(storyMove, { ...input, story_id: id, epic_id: parentId, after_story_id: afterId }, options);
    case 'epic':
      return callOperation(epicMove, { ...input, epic_id: id, after_epic_id: afterId }, options);
  }
}
