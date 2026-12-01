import type { GanttDependency } from '../shared/operations/task/gantt-view.ts';
import type { GanttRow } from './gantt-display.ts';

export type GanttPoint = { x: number; y: number };

export function ganttDependencyRoute(
  from: GanttPoint,
  to: GanttPoint,
  width: number,
  exit: 1 | -1 = 1,
  enter: 1 | -1 = 1,
) {
  const clearance = 12;
  const middleY = (from.y + to.y) / 2;
  const direct = exit === enter && (to.x - from.x) * enter >= 2 * clearance;
  const middleX = (from.x + to.x) / 2;
  const clamp = (x: number) => Math.max(0, Math.min(x, width));
  const exitX = direct ? middleX : clamp(from.x + exit * clearance);
  const entryX = direct ? middleX : clamp(to.x - enter * clearance);
  const arrowPath =
    entryX === to.x
      ? `M ${to.x} ${to.y} l -4 ${middleY < to.y ? -7 : 7} h 8 Z`
      : `M ${to.x} ${to.y} l ${-7 * enter} -4 v 8 Z`;
  return {
    path: direct
      ? `M ${from.x} ${from.y} H ${exitX} V ${to.y} H ${to.x}`
      : `M ${from.x} ${from.y} H ${exitX} V ${middleY} H ${entryX} V ${to.y} H ${to.x}`,
    warning: { x: (exitX + entryX) / 2, y: middleY },
    arrowPath,
  };
}

export function ganttDependencyKey(edge: GanttDependency): string {
  return `${edge.prerequisite_task_id}:${edge.task_id}`;
}

export function ganttDependencyLabels(edges: readonly GanttDependency[], rows: readonly GanttRow[]) {
  if (edges.length === 0) return [];
  const tasks = new Map(rows.filter(({ kind }) => kind === 'task').map((row) => [row.id, row]));
  return edges.flatMap((edge) => {
    const first = tasks.get(edge.prerequisite_task_id);
    const waiting = tasks.get(edge.task_id);
    if (!first || !waiting) return [];
    const end = first.period?.end?.on;
    const start = waiting.period?.start?.on;
    return [{ edge, first, waiting, conflict: end !== undefined && start !== undefined && start < end }];
  });
}

export type GanttDependencyLabel = ReturnType<typeof ganttDependencyLabels>[number];
