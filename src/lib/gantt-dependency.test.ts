import { expect, test } from 'vitest';
import { ganttDependencyLabels, ganttDependencyRoute } from './gantt-dependency.ts';
import type { GanttRow } from './gantt-display.ts';

test('離れた日付のバーを右方向に結ぶ', () => {
  const line = ganttDependencyRoute({ x: 20, y: 40 }, { x: 80, y: 100 }, 120);
  expect(line.path).toBe('M 20 40 H 50 V 100 H 80');
  expect(line.arrowPath).toBe('M 80 100 l -7 -4 v 8 Z');
});

test('日付が重なるときは行の間で折り返して、待つバーの左から着く', () => {
  const line = ganttDependencyRoute({ x: 80, y: 100 }, { x: 20, y: 40 }, 120);
  expect(line.path).toBe('M 80 100 H 92 V 70 H 8 V 40 H 20');
  expect(line.warning).toEqual({ x: 50, y: 70 });
  expect(line.arrowPath).toBe('M 20 40 l -7 -4 v 8 Z');
});

test('軸の端では折り返しを軸の内側に収める', () => {
  const line = ganttDependencyRoute({ x: 120, y: 40 }, { x: 0, y: 100 }, 120);
  expect(line.path).toBe('M 120 40 H 120 V 70 H 0 V 100 H 0');
  expect(line.arrowPath).toBe('M 0 100 l -4 -7 h 8 Z');
});

test('補完で日付の順が逆のバーでは終了側と開始側を逆にする', () => {
  const line = ganttDependencyRoute({ x: 80, y: 40 }, { x: 20, y: 100 }, 120, -1, -1);
  expect(line.path).toBe('M 80 40 H 50 V 100 H 20');
  expect(line.arrowPath).toBe('M 20 100 l 7 -4 v 8 Z');
});

const edge = { prerequisite_task_id: 'first', task_id: 'waiting' };
const end = '2026-11-12';

function task(id: string, start: string | null): GanttRow {
  return {
    id,
    title: id,
    kind: 'task',
    depth: 0,
    hasChildren: false,
    completed_at: null,
    due_on: end,
    assignee: null,
    period: { end: { on: end, source: 'own' }, start: start ? { on: start, source: 'sprint' } : null },
  };
}

test('補完した開始日でも、先の終了日より前なら食い違いを示す', () => {
  const first = task('first', null);
  for (const [start, conflict] of [
    ['2026-11-11', true],
    [end, false],
    ['2026-11-13', false],
    [null, false],
  ] as const) {
    const waiting = task('waiting', start);
    expect(ganttDependencyLabels([edge], [first, waiting])).toEqual([{ edge, first, waiting, conflict }]);
  }
  expect(ganttDependencyLabels([edge], [first])).toEqual([]);
});
