import { expect, test } from 'vitest';
import type { GanttRow } from './gantt-display.ts';
import {
  filteredGanttTree,
  ganttChoicesOf,
  ganttFilterHref,
  ganttFilterOf,
  groupedGanttTasks,
  visibleGanttTree,
} from './gantt-filter.ts';

const category = { id: 'delivery', name: '提供' };
const assignee = { id: 'owner', name: 'ミナト' };

function row(id: string, fields: Partial<GanttRow> = {}): GanttRow {
  return {
    id,
    title: id,
    kind: 'task',
    depth: 0,
    hasChildren: false,
    assignee: null,
    period: null,
    due_on: null,
    completed_at: null,
    ...fields,
  };
}

const rows = [
  row('epic', { kind: 'epic', category, hasChildren: true }),
  row('story', { kind: 'story', category, depth: 1, hasChildren: true }),
  row('child', { title: 'ＡＢＣの準備', depth: 2, category, assignee }),
  row('sibling', { depth: 2, category, assignee }),
  row('root', { title: 'abc の確認' }),
];

const filterOf = (query: string) => ganttFilterOf(new URLSearchParams(query));

test('題と担当・区分を組み合わせ、一致した子とその祖先だけを残す', () => {
  const filtered = filteredGanttTree(rows, filterOf('q=abc&assignee=other&assignee=owner&category=delivery'));
  expect(filtered.map(({ id, depth, hasChildren }) => [id, depth, hasChildren])).toEqual([
    ['epic', 0, true],
    ['story', 1, true],
    ['child', 2, false],
  ]);
  expect(visibleGanttTree(filtered, new Set(['story'])).map(({ id }) => id)).toEqual(['epic', 'story']);
  expect(filteredGanttTree(rows, filterOf('q=story')).map(({ id, hasChildren }) => [id, hasChildren])).toEqual([
    ['epic', true],
    ['story', false],
  ]);
  expect(filteredGanttTree(rows, filterOf('assignee=none')).map(({ id }) => id)).toEqual(['root']);
  expect(filteredGanttTree(rows, filterOf('q=missing'))).toEqual([]);
});

test('完了の行は種類を問わず隠し、未完了の子の字下げを詰める', () => {
  const completed_at = '2026-11-30T12:34:00Z';
  const mixed = [
    { ...rows[0]!, completed_at },
    rows[1]!,
    { ...rows[2]!, completed_at },
    rows[3]!,
    row('closed-story', { kind: 'story', completed_at, hasChildren: true }),
    row('under-closed-story', { depth: 1 }),
    rows[4]!,
  ];
  const filtered = filteredGanttTree(mixed, filterOf('hideDone=1'));
  expect(filtered.map(({ id, depth, hasChildren }) => [id, depth, hasChildren])).toEqual([
    ['story', 0, true],
    ['sibling', 1, false],
    ['under-closed-story', 0, false],
    ['root', 0, false],
  ]);
});

test.each(['assignee', 'category'] as const)('グループ %s はサブタスクを平らに並べ、未設定を末尾に出す', (group) => {
  const filter = filterOf(`q=abc&group=${group}`);
  expect(
    groupedGanttTasks(rows, filter, group).map(({ id, rows }) => [id, rows.map((row) => [row.id, row.depth])]),
  ).toEqual([
    [group === 'assignee' ? assignee.id : category.id, [['child', 0]]],
    ['none', [['root', 0]]],
  ]);
  expect(ganttChoicesOf(rows).assignee.map(({ id, count }) => [id, count])).toEqual([
    ['owner', 2],
    ['none', 1],
  ]);
});

test('表示期間、引き出し、フラグメントを保ち、共有 URL から条件を復元する', () => {
  const url = new URL('https://example.test/gantt?week=2026-11-30&scale=month&task=drawer&q=old#anchor');
  const filter = filterOf('q=+ＡＢＣ+&assignee=owner&assignee=owner&category=none&group=category&hideDone=1');
  const restored = new URL(ganttFilterHref(url, filter), url);
  expect(ganttFilterOf(restored.searchParams)).toEqual(filter);
  expect(restored.searchParams.get('week')).toBe('2026-11-30');
  expect(restored.searchParams.get('scale')).toBe('month');
  expect(restored.searchParams.get('task')).toBe('drawer');
  expect(restored.hash).toBe('#anchor');
  expect(filterOf('group=story&hideDone=false')).toMatchObject({ group: undefined, hideDone: false });
});

test('表示期間の選択肢にない条件も、個別に外せる選択肢として残す', () => {
  const filter = filterOf(
    'assignee=owner&assignee=missing&assignee=another&category=unknown&category=none&category=none',
  );
  const choices = ganttChoicesOf(rows.slice(0, 4), filter, (number) => `なし #${number}`);
  expect(choices.assignee).toContainEqual({ id: 'missing', label: 'なし #1', count: 0 });
  expect(choices.assignee).toContainEqual({ id: 'another', label: 'なし #2', count: 0 });
  expect(choices.category.filter(({ id }) => id === 'none')).toHaveLength(1);
  expect(choices.category).toContainEqual({ id: 'unknown', label: 'なし #1', count: 0 });
  expect(choices.category.at(-1)).toEqual({ id: 'none', label: '', count: 0 });
});
