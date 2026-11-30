import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../lib/api.ts';
import { ganttScale, ganttWindow, type GanttScale, type GanttWindow } from '../../../lib/gantt-display.ts';
import { isUnauthenticated, loginUrl } from '../../../lib/login-redirect.ts';
import { isTransientFailure } from '../../../lib/workspace.ts';
import { todayIn } from '../../../shared/clock.ts';
import { myGantt, type MyGantt } from '../../../shared/operations/organization/my-gantt.ts';
import type { PageLoad } from './$types';

type LoadedGantt = { view: MyGantt; today: string; window: GanttWindow; scale: GanttScale; requested: string | null };
let lastGantt: { key: string; startedAt: number; value: LoadedGantt | null } | undefined;

export const load: PageLoad = async ({ params, fetch, url, depends }) => {
  depends('app:backlog-tree');
  depends('app:sprints');
  depends('app:workspace');
  const startedAt = performance.now();
  const scale = ganttScale(url.searchParams.get('scale'));
  const requested = url.searchParams.get('week');
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const requestedWindow = requested === null ? null : ganttWindow(requested, 1, scale);
  const window = requestedWindow ?? ganttWindow(today, 1, scale)!;
  const key = JSON.stringify([params.slug, window.anchor, scale]);
  const result = await callOperation(
    myGantt,
    { from: window.from, to: window.to },
    { slug: params.slug, fetcher: fetch },
  );
  if (!result.ok) {
    if (isTransientFailure(result.status)) {
      if (lastGantt?.key === key && lastGantt.value !== null) return { gantt: lastGantt.value, ganttStale: true };
    } else if (lastGantt === undefined || lastGantt.startedAt <= startedAt) {
      lastGantt = { key, startedAt, value: null };
    }
    if (isUnauthenticated(result)) redirect(307, loginUrl(url));
    return { gantt: null, ganttStale: false };
  }

  const value = { view: result.data, today, window, scale, requested: requestedWindow?.anchor ?? null };
  if (lastGantt === undefined || lastGantt.startedAt <= startedAt) lastGantt = { key, startedAt, value };
  return { gantt: value, ganttStale: false };
};
