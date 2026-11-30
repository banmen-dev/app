import { addDays, daysBetween, isCalendarDate, weekEndOf } from '../shared/due.ts';
import { ganttBoundsOf, type GanttPeriod } from '../shared/gantt.ts';
import type { GanttView } from '../shared/operations/task/gantt-view.ts';

export const DAYS_PER_WEEK = 7;
const WEEKS = 6;

export type GanttWindow = { anchor: string; from: string; to: string };

export function ganttWindow(anchor: string, weekStart: number): GanttWindow | null {
  if (!isCalendarDate(anchor)) return null;
  const weekEnd = weekEndOf(anchor, weekStart);
  if (!isCalendarDate(weekEnd)) return null;
  const from = addDays(weekEnd, 1 - 2 * DAYS_PER_WEEK);
  if (!isCalendarDate(from)) return null;
  const to = addDays(from, WEEKS * DAYS_PER_WEEK - 1);
  return isCalendarDate(to) ? { anchor, from, to } : null;
}

export function ganttAxis({ from, to }: GanttWindow) {
  const days = daysBetween(from, to) + 1;
  const weeks = [];
  const months: { date: string; offset: number; span: number }[] = [];
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(from, offset);
    if (offset % DAYS_PER_WEEK === 0) weeks.push({ date, offset });
    const last = months.at(-1);
    if (last?.date.slice(0, 7) === date.slice(0, 7)) last.span++;
    else months.push({ date, offset, span: 1 });
  }
  return { days, weeks, months };
}

export function ganttPlacement(period: GanttPeriod | null, { from, to }: GanttWindow) {
  const bounds = ganttBoundsOf(period);
  if (period === null || bounds === null || bounds.end_on < from || bounds.start_on > to) return null;
  const first = bounds.start_on < from ? from : bounds.start_on;
  const last = bounds.end_on > to ? to : bounds.end_on;
  // 日付が逆転した場合も由来は実際の日付の側に付ける。
  const reversed = period.start !== null && period.end !== null && period.start.on > period.end.on;
  const left = reversed ? period.end : period.start;
  const right = reversed ? period.start : period.end;
  return {
    offset: daysBetween(from, first),
    span: daysBetween(first, last) + 1,
    leftFilled: left !== null && left.on === first && left.source !== 'own',
    rightFilled: right !== null && right.on === last && right.source !== 'own',
  };
}

type RowBase = Pick<
  GanttView['epics'][number],
  'id' | 'title' | 'period' | 'completed_at' | 'due_on' | 'can_delete' | 'previous_id'
>;
type Assignee = GanttView['tasks'][number]['assignee'];

export type GanttRow = RowBase & {
  kind: 'epic' | 'story' | 'task';
  depth: number;
  hasChildren: boolean;
  assignee: Assignee;
};

export function ganttRows(view: GanttView, collapsed: ReadonlySet<string>): GanttRow[] {
  const rows: GanttRow[] = [];
  function addTasks(tasks: GanttView['tasks'], depth: number) {
    for (const task of tasks) rows.push({ ...task, kind: 'task', depth, hasChildren: false });
  }
  function addStories(stories: GanttView['stories'], depth: number) {
    for (const { tasks, ...story } of stories) {
      rows.push({ ...story, kind: 'story', depth, hasChildren: tasks.length > 0, assignee: null });
      if (!collapsed.has(story.id)) addTasks(tasks, depth + 1);
    }
  }
  for (const { stories, ...epic } of view.epics) {
    rows.push({ ...epic, kind: 'epic', depth: 0, hasChildren: stories.length > 0, assignee: null });
    if (!collapsed.has(epic.id)) addStories(stories, 1);
  }
  addStories(view.stories, 0);
  addTasks(view.tasks, 0);
  return rows;
}
