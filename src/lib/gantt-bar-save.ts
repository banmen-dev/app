import type { GanttDates } from '../shared/gantt.ts';
import { epicUpdate } from '../shared/operations/epic/epic-update.ts';
import { storyUpdate } from '../shared/operations/story/story-update.ts';
import { taskUpdate } from '../shared/operations/task/task-update.ts';
import { callOperation } from './api.ts';
import type { GanttBarTarget } from './gantt-bar-drag.svelte.ts';

export function updateGanttBar(
  slug: string,
  workspaceId: string,
  { id, kind }: GanttBarTarget,
  dates: Partial<GanttDates>,
  expected: Partial<GanttDates>,
) {
  const input = { workspace_id: workspaceId, ...dates, expected: { ...expected, completed_at: null } };
  switch (kind) {
    case 'task':
      return callOperation(taskUpdate, { ...input, task_id: id }, { slug });
    case 'story':
      return callOperation(storyUpdate, { ...input, story_id: id }, { slug });
    case 'epic':
      return callOperation(epicUpdate, { ...input, epic_id: id }, { slug });
  }
}
