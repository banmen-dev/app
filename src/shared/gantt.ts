export type GanttDates = { start_on: string | null; due_on: string | null };
export type GanttBounds = { start_on: string; end_on: string };
type GanttFallback = { start_on: string | null; end_on: string | null };
export type GanttDateSource = 'own' | 'sprint' | 'descendants';
export type GanttEndpoint = { on: string; source: GanttDateSource };
export type GanttPeriod = { start: GanttEndpoint | null; end: GanttEndpoint | null };

export function ganttPeriodOf(
  dates: GanttDates,
  fallback: GanttFallback | null,
  source: Exclude<GanttDateSource, 'own'>,
): GanttPeriod | null {
  const start = ganttEndpointOf(dates.start_on, fallback?.start_on ?? null, source);
  const end = ganttEndpointOf(dates.due_on, fallback?.end_on ?? null, source);
  return start === null && end === null ? null : { start, end };
}

function ganttEndpointOf(
  own: string | null,
  fallback: string | null,
  source: Exclude<GanttDateSource, 'own'>,
): GanttEndpoint | null {
  if (own !== null) return { on: own, source: 'own' };
  return fallback === null ? null : { on: fallback, source };
}

// 片方だけの行はその日の点。補った端が自分の日付を越えても、端の由来はそのままに表示範囲を求める。
export function ganttBoundsOf(period: GanttPeriod | null): GanttBounds | null {
  if (period === null) return null;
  const start = period.start?.on ?? period.end?.on;
  const end = period.end?.on ?? period.start?.on;
  if (start === undefined || end === undefined) return null;
  return start <= end ? { start_on: start, end_on: end } : { start_on: end, end_on: start };
}

// 親を補うときは開始と終了を別々に集め、片方だけの日付からもう一方を作らない。
export function ganttDescendantDates(periods: Iterable<GanttPeriod | null>): GanttFallback {
  let start: string | null = null;
  let end: string | null = null;
  for (const period of periods) {
    if (period?.start && (start === null || period.start.on < start)) start = period.start.on;
    if (period?.end && (end === null || period.end.on > end)) end = period.end.on;
  }
  return { start_on: start, end_on: end };
}

export function ganttOverlaps(bounds: GanttBounds | null, from: string, to: string): boolean {
  return bounds !== null && bounds.start_on <= to && from <= bounds.end_on;
}
