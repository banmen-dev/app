import { redirect } from '@sveltejs/kit';
import { callOperation } from '../../../../../lib/api.ts';
import { ganttScale, ganttWindow, type GanttScale, type GanttWindow } from '../../../../../lib/gantt-display.ts';
import { isUnauthenticated, loginUrl } from '../../../../../lib/login-redirect.ts';
import { isTransientFailure } from '../../../../../lib/workspace.ts';
import { todayIn } from '../../../../../shared/clock.ts';
import { ganttView, type GanttView } from '../../../../../shared/operations/task/gantt-view.ts';
import type { PageLoad } from './$types';

// 前回の週の始まりは初回の読み取り範囲を決めるためだけに使う。
let lastWeekStart: { slug: string; id: string; day: number } | undefined;

type LoadedGantt = {
  view: GanttView;
  window: GanttWindow;
  scale: GanttScale;
  loadedAt: number;
  requested: string | null;
};
// 書いた後に通信が切れても、同じ画面の書きかけごとチャートを外さない。
let lastGantt: { key: string; loadedAt: number; value: LoadedGantt | null } | undefined;

export const load: PageLoad = async ({ params, fetch, url, depends }) => {
  depends('app:backlog-tree');
  depends('app:sprints');
  depends('app:workspace');
  // 引き出しのクエリでは読み直さない。保存後は引き出しが app:backlog-tree を読み直す。
  const loadedAt = performance.now();
  const requested = url.searchParams.get('week');
  const scale = ganttScale(url.searchParams.get('scale'));
  const key = JSON.stringify([params.slug, params.id, requested, scale]);
  const approximateToday = todayIn('UTC');
  const weekStart = lastWeekStart?.slug === params.slug && lastWeekStart.id === params.id ? lastWeekStart.day : 1;
  const initial =
    ganttWindow(requested ?? approximateToday, weekStart, scale) ?? ganttWindow(approximateToday, weekStart, scale)!;

  async function read({ from, to }: { from: string; to: string }) {
    const result = await callOperation(
      ganttView,
      { workspace_id: params.id, from, to, include_undated: true },
      { slug: params.slug, fetcher: fetch },
    );
    if (isUnauthenticated(result)) {
      failed(401);
      redirect(307, loginUrl(url));
    }
    return result;
  }

  function failed(status: number) {
    if (isTransientFailure(status)) {
      if (lastGantt?.key === key && lastGantt.value !== null) {
        return { gantt: lastGantt.value, ganttStale: true };
      }
    } else if (lastGantt === undefined || lastGantt.loadedAt <= loadedAt) {
      // 別の週で権限を失ったことが分かったら、以前の週も表示しない。古い応答で戻さない。
      lastGantt = { key, loadedAt, value: null };
    }
    return { gantt: null, ganttStale: false };
  }

  const first = await read(initial);
  if (!first.ok) return failed(first.status);
  lastWeekStart = { slug: params.slug, id: params.id, day: first.data.week_start };
  // 目盛りはワークスペースの今日と週の始まりで合わせる。
  const requestedWindow = requested === null ? null : ganttWindow(requested, first.data.week_start, scale);
  const window = requestedWindow ?? ganttWindow(first.data.today, first.data.week_start, scale)!;
  const result = initial.from === window.from ? first : await read(window);
  if (!result.ok) return failed(result.status);
  const value = { view: result.data, window, scale, loadedAt, requested: requestedWindow?.anchor ?? null };
  if (lastGantt === undefined || lastGantt.loadedAt <= loadedAt) lastGantt = { key, loadedAt, value };
  return { gantt: value, ganttStale: false };
};
