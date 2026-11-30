import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../../../lib/api.ts';
import { ganttScale, ganttWindow } from '../../../../../lib/gantt-display.ts';
import { isUnauthenticated, loginUrl } from '../../../../../lib/login-redirect.ts';
import { todayIn } from '../../../../../shared/clock.ts';
import { ganttView } from '../../../../../shared/operations/task/gantt-view.ts';
import type { PageLoad } from './$types';

// 前回の週の始まりは初回の読み取り範囲を決めるためだけに使う。
let lastWeekStart: { slug: string; id: string; day: number } | undefined;

export const load: PageLoad = async ({ params, fetch, url, depends }) => {
  depends('app:backlog-tree');
  depends('app:sprints');
  depends('app:workspace');
  // 引き出しのクエリでは読み直さない。保存後は引き出しが app:backlog-tree を読み直す。
  const requested = url.searchParams.get('week');
  const scale = ganttScale(url.searchParams.get('scale'));
  const approximateToday = todayIn('UTC');
  const weekStart = lastWeekStart?.slug === params.slug && lastWeekStart.id === params.id ? lastWeekStart.day : 1;
  const initial =
    ganttWindow(requested ?? approximateToday, weekStart, scale) ?? ganttWindow(approximateToday, weekStart, scale)!;

  async function read({ from, to }: { from: string; to: string }) {
    const result = await callOperation(
      ganttView,
      { workspace_id: params.id, from, to },
      { slug: params.slug, fetcher: fetch },
    );
    if (isUnauthenticated(result)) redirect(307, loginUrl(url));
    return result.ok ? result.data : null;
  }

  const first = await read(initial);
  if (first === null) return { gantt: null };
  lastWeekStart = { slug: params.slug, id: params.id, day: first.week_start };
  // 目盛りはワークスペースの今日と週の始まりで合わせる。
  const requestedWindow = requested === null ? null : ganttWindow(requested, first.week_start, scale);
  const window = requestedWindow ?? ganttWindow(first.today, first.week_start, scale)!;
  const view = initial.from === window.from ? first : await read(window);
  return { gantt: view === null ? null : { view, window, scale, requested: requestedWindow?.anchor ?? null } };
};
