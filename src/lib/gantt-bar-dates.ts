import { addDays, daysBetween } from '../shared/due.ts';
import type { GanttEndpoint, GanttDates } from '../shared/gantt.ts';

export type GanttBarPeriod = { start: GanttEndpoint; end: GanttEndpoint };
export type GanttBarDragMode = 'move' | 'start' | 'end';
export type GanttBarChange = {
  period: GanttBarPeriod;
  dates: Partial<GanttDates>;
  expected: Partial<GanttDates>;
};

// つかんだ場所からの距離を暦日で扱う。負の半日も正の半日と同じく、原点から離れる方へ丸める。
export function ganttDragDays(distance: number, dayWidth: number): number {
  const days = Math.round(Math.abs(distance) / dayWidth);
  return days === 0 || distance >= 0 ? days : -days;
}

export function ganttBarChange(
  { start, end }: GanttBarPeriod,
  before: GanttDates,
  mode: GanttBarDragMode,
  delta: number,
): GanttBarChange | null {
  if (!delta) return null;
  const [first, last] = start.on <= end.on ? [start.on, end.on] : [end.on, start.on];
  // 補った端が逆のときは、左右を入れ替えて保存しないよう片端の修正を先に行う。
  if (mode === 'move' && start.on > end.on) return null;
  const { startOn, dueOn } = (() => {
    if (mode === 'start') {
      const days = Math.max(daysBetween(first, '0000-01-01'), Math.min(delta, daysBetween(first, end.on)));
      return { startOn: addDays(first, days), dueOn: end.on };
    }
    if (mode === 'end') {
      const days = Math.min(daysBetween(last, '9999-12-31'), Math.max(delta, daysBetween(last, start.on)));
      return { startOn: start.on, dueOn: addDays(last, days) };
    }
    const days = Math.max(daysBetween(first, '0000-01-01'), Math.min(delta, daysBetween(last, '9999-12-31')));
    return { startOn: addDays(first, days), dueOn: addDays(last, days) };
  })();
  if (mode === 'start' && startOn === start.on) return null;
  if (mode === 'end' && dueOn === end.on) return null;
  if (mode === 'move' && startOn === first && dueOn === last) return null;
  const dates = {
    ...(mode === 'end' ? {} : { start_on: startOn }),
    ...(mode === 'start' ? {} : { due_on: dueOn }),
  };
  if (dates.start_on === before.start_on && dates.due_on === before.due_on) return null;
  return {
    period: {
      start: mode === 'end' ? start : { on: startOn, source: 'own' },
      end: mode === 'start' ? end : { on: dueOn, source: 'own' },
    },
    dates,
    expected: {
      ...(mode === 'end' ? {} : { start_on: before.start_on }),
      ...(mode === 'start' ? {} : { due_on: before.due_on }),
    },
  };
}
