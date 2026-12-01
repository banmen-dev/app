import {
  BOARD_FILTER_NONE,
  clampQuery,
  emptyBoardFilter,
  filterValues,
  isBoardFiltering,
  titleMatches,
  type BoardChoice,
  type BoardChoices,
  type BoardFilter,
} from './board-filter.ts';
import type { GanttRow } from './gantt-display.ts';

const GANTT_FILTER_KEYS = ['assignee', 'category'] as const;
export const GANTT_GROUPS = ['assignee', 'category'] as const;
export type GanttGroup = (typeof GANTT_GROUPS)[number];
export type GanttFilter = BoardFilter<GanttGroup> & { hideDone: boolean };
export const emptyGanttFilter: GanttFilter = { ...emptyBoardFilter, group: undefined, hideDone: false };

export function ganttFilterOf(params: Pick<URLSearchParams, 'get' | 'getAll'>): GanttFilter {
  return {
    ...emptyGanttFilter,
    q: clampQuery(params.get('q') ?? ''),
    assignee: filterValues(params, 'assignee'),
    category: filterValues(params, 'category'),
    group: GANTT_GROUPS.find((group) => group === params.get('group')),
    hideDone: params.get('hideDone') === '1',
  };
}

export function ganttFilterQuery(filter: GanttFilter): URLSearchParams {
  const query = new URLSearchParams();
  if (filter.q) query.set('q', filter.q);
  for (const key of GANTT_FILTER_KEYS) {
    for (const value of filter[key]) query.append(key, value);
  }
  if (filter.group) query.set('group', filter.group);
  if (filter.hideDone) query.set('hideDone', '1');
  return query;
}

export function ganttFilterHref(url: Pick<URL, 'href'>, filter: GanttFilter): string {
  const next = new URL(url.href);
  for (const key of ['q', 'assignee', 'category', 'group', 'hideDone']) next.searchParams.delete(key);
  for (const [key, value] of ganttFilterQuery(filter)) next.searchParams.append(key, value);
  return `${next.pathname}${next.search}${next.hash}`;
}

export function isGanttFiltering(filter: GanttFilter): boolean {
  return filter.hideDone || isBoardFiltering(filter);
}

function groupId(row: GanttRow, key: GanttGroup) {
  return row[key]?.id ?? BOARD_FILTER_NONE;
}

export function ganttMatches(row: GanttRow, filter: GanttFilter): boolean {
  return (
    (!filter.hideDone || row.completed_at === null) &&
    titleMatches(row.title, filter.q) &&
    // 担当なしも、担当を持てるタスクだけに当てる。
    (filter.assignee.length === 0 || (row.kind === 'task' && filter.assignee.includes(groupId(row, 'assignee')))) &&
    (filter.category.length === 0 || filter.category.includes(groupId(row, 'category')))
  );
}

export function ganttChoicesOf(
  rows: readonly GanttRow[],
  filter?: GanttFilter,
  unavailableLabel?: (number: number) => string,
): BoardChoices {
  const choices = (key: GanttGroup) => {
    const result = new Map<string, BoardChoice>();
    for (const row of rows) {
      if (key === 'assignee' && row.kind !== 'task') continue;
      const id = groupId(row, key);
      const choice = result.get(id);
      if (choice) choice.count++;
      else result.set(id, { id, label: row[key]?.name ?? '', count: 1 });
    }
    const none = result.get(BOARD_FILTER_NONE);
    result.delete(BOARD_FILTER_NONE);
    const named = [...result.values()];
    named.sort((a, b) => a.label.localeCompare(b.label, 'ja') || a.id.localeCompare(b.id));
    if (filter && unavailableLabel) {
      filter[key]
        .filter((id) => id !== BOARD_FILTER_NONE && !result.has(id))
        .forEach((id, index) => named.push({ id, label: unavailableLabel(index + 1), count: 0 }));
    }
    if (none || filter?.[key].includes(BOARD_FILTER_NONE)) {
      named.push(none ?? { id: BOARD_FILTER_NONE, label: '', count: 0 });
    }
    return named;
  };
  return { story: [], epic: [], assignee: choices('assignee'), category: choices('category') };
}

type TreeNode = { row: GanttRow; parent: TreeNode | undefined; keep: boolean };

export function filteredGanttTree(rows: readonly GanttRow[], filter: GanttFilter): GanttRow[] {
  const ancestors: TreeNode[] = [];
  const nodes = rows.map((row) => {
    const node = { row, parent: ancestors[row.depth - 1], keep: ganttMatches(row, filter) };
    ancestors[row.depth] = node;
    return node;
  });
  // 一致した子から親へ印を渡す。完了した親を飛ばしても、さらに上の祖先へ届ける。
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index]!;
    if (node.keep && node.parent) node.parent.keep = true;
  }
  const result: GanttRow[] = [];
  const parents: GanttRow[] = [];
  for (const { row, keep } of nodes) {
    parents.length = row.depth;
    if (!keep || (filter.hideDone && row.completed_at !== null)) continue;
    const parent = parents.findLast((candidate) => candidate !== undefined);
    const visible = { ...row, depth: parent ? parent.depth + 1 : 0, hasChildren: false };
    if (parent) parent.hasChildren = true;
    result.push(visible);
    parents[row.depth] = visible;
  }
  return result;
}

export function visibleGanttTree(rows: readonly GanttRow[], collapsed: ReadonlySet<string>): GanttRow[] {
  let hiddenBelow = Infinity;
  return rows.filter((row) => {
    if (row.depth > hiddenBelow) return false;
    hiddenBelow = collapsed.has(row.id) ? row.depth : Infinity;
    return true;
  });
}

export function groupedGanttTasks(rows: readonly GanttRow[], filter: GanttFilter, group: GanttGroup) {
  const tasks = rows
    .filter((row) => row.kind === 'task' && ganttMatches(row, filter))
    .map((row) => ({ ...row, depth: 0, hasChildren: false }));
  const byGroup = Map.groupBy(tasks, (row) => groupId(row, group));
  return ganttChoicesOf(tasks)[group].map(({ id, label }) => ({ id, label, rows: byGroup.get(id) ?? [] }));
}
