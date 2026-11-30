import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../lib/api.ts';
import { ganttScale, ganttWindow } from '../../../lib/gantt-display.ts';
import { isUnauthenticated, loginUrl } from '../../../lib/login-redirect.ts';
import { todayIn } from '../../../shared/clock.ts';
import { myGantt } from '../../../shared/operations/organization/my-gantt.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params, fetch, url, depends }) => {
  depends('app:backlog-tree');
  depends('app:sprints');
  depends('app:workspace');
  const scale = ganttScale(url.searchParams.get('scale'));
  const requested = url.searchParams.get('week');
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const requestedWindow = requested === null ? null : ganttWindow(requested, 1, scale);
  const window = requestedWindow ?? ganttWindow(today, 1, scale)!;
  const result = await callOperation(
    myGantt,
    { from: window.from, to: window.to },
    { slug: params.slug, fetcher: fetch },
  );
  if (isUnauthenticated(result)) redirect(307, loginUrl(url));
  return {
    gantt: result.ok ? { view: result.data, today, window, scale, requested: requestedWindow?.anchor ?? null } : null,
  };
};
