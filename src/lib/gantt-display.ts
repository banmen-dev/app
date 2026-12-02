import { addDays, daysBetween, isCalendarDate, weekEndOf } from '../shared/due.ts';
import { ganttBoundsOf, type GanttPeriod } from '../shared/gantt.ts';
import type { GanttView } from '../shared/operations/task/gantt-view.ts';
import type { IssueType } from '../shared/story.ts';
import { weekdayOf } from '../shared/sprint.ts';
import { word } from '../shared/vocabulary.ts';

export const DAYS_PER_WEEK = 7;
export const GANTT_SCALES = ['day', 'week', 'month'] as const;
export type GanttScale = (typeof GANTT_SCALES)[number];

export const GANTT_SCALE_LAYOUT = {
  day: { weeks: 6, dayWidth: 'var(--space-8)', tickSpan: 1, labelDays: 3 },
  week: { weeks: 6, dayWidth: 'var(--space-4)', tickSpan: DAYS_PER_WEEK, labelDays: 5 },
  month: { weeks: 18, dayWidth: 'var(--space-2)', tickSpan: DAYS_PER_WEEK, labelDays: 10 },
} as const;

export function ganttScale(value: string | null): GanttScale {
  return value === 'day' || value === 'month' ? value : 'week';
}

const sprintStatuses = { planned: 'ganttSprintPlanned', active: 'sprintActive', closed: 'ganttSprintClosed' } as const;

export function ganttSprintText(sprint: GanttView['sprints'][number]) {
  const status = word(sprintStatuses[sprint.status]);
  const period = word('ganttRange', { start: sprint.start_on, end: sprint.end_on });
  return { status, description: word('ganttSprintDetails', { status, name: sprint.name ?? word('sprint'), period }) };
}

export type GanttWindow = { anchor: string; from: string; to: string };

export function ganttWindow(anchor: string, weekStart: number, scale: GanttScale = 'week'): GanttWindow | null {
  if (!isCalendarDate(anchor)) return null;
  const weekEnd = weekEndOf(anchor, weekStart);
  if (!isCalendarDate(weekEnd)) return null;
  const from = addDays(weekEnd, 1 - 2 * DAYS_PER_WEEK);
  if (!isCalendarDate(from)) return null;
  const to = addDays(from, GANTT_SCALE_LAYOUT[scale].weeks * DAYS_PER_WEEK - 1);
  return isCalendarDate(to) ? { anchor, from, to } : null;
}

export function shiftGanttAnchor(anchor: string, scale: GanttScale, delta: -1 | 1): string | null {
  if (scale !== 'month') return addDays(anchor, delta * DAYS_PER_WEEK);
  const date = new Date(`${anchor}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + delta, 1);
  const first = date.toISOString().slice(0, 10);
  if (!isCalendarDate(first)) return null;
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return addDays(first, Math.min(day, date.getUTCDate()) - 1);
}

export function ganttAxis({ from, to }: GanttWindow, scale: GanttScale) {
  const days = daysBetween(from, to) + 1;
  const { tickSpan } = GANTT_SCALE_LAYOUT[scale];
  const ticks = [];
  const dates = [];
  const months: { date: string; offset: number; span: number }[] = [];
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(from, offset);
    const weekday = weekdayOf(date);
    const day = { date, offset, weekday };
    dates.push(day);
    if (offset % tickSpan === 0) ticks.push({ ...day, span: Math.min(tickSpan, days - offset) });
    const last = months.at(-1);
    if (last?.date.slice(0, 7) === date.slice(0, 7)) last.span++;
    else months.push({ date, offset, span: 1 });
  }
  return { days, dates, ticks, months };
}

export function ganttRangePlacement(start: string, end: string, { from, to }: GanttWindow) {
  if (end < from || start > to) return null;
  const first = start < from ? from : start;
  const last = end > to ? to : end;
  return { offset: daysBetween(from, first), span: daysBetween(first, last) + 1 };
}

export function ganttPlacement(period: GanttPeriod | null, window: GanttWindow) {
  const bounds = ganttBoundsOf(period);
  if (period === null || bounds === null) return null;
  const placement = ganttRangePlacement(bounds.start_on, bounds.end_on, window);
  if (placement === null) return null;
  // 日付が逆転した場合も由来は実際の日付の側に付ける。
  const reversed = period.start !== null && period.end !== null && period.start.on > period.end.on;
  const left = reversed ? period.end : period.start;
  const right = reversed ? period.start : period.end;
  return {
    ...placement,
    leftFilled: left !== null && left.on >= window.from && left.source !== 'own',
    rightFilled: right !== null && right.on <= window.to && right.source !== 'own',
  };
}

type RowBase = Pick<
  GanttView['epics'][number],
  'id' | 'title' | 'period' | 'completed_at' | 'due_on' | 'can_delete' | 'previous_id' | 'category'
>;
type Assignee = GanttView['tasks'][number]['assignee'];

export type GanttRow = RowBase & {
  kind: 'epic' | 'story' | 'task';
  depth: number;
  hasChildren: boolean;
  assignee: Assignee;
  issue_type?: IssueType;
  own_due_on?: GanttView['tasks'][number]['own_due_on'];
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

export function ganttDetailHref(href: string, row: Pick<GanttRow, 'kind' | 'id'>) {
  const separator = href.includes('?') ? '&' : '?';
  const parameter = row.kind === 'epic' ? 'epic_id' : row.kind;
  return `${href}${separator}${parameter}=${encodeURIComponent(row.id)}`;
}
