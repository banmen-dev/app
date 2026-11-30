import { describe, expect, test } from 'vitest';
import { ganttBoundsOf, ganttDescendantDates, ganttOverlaps, ganttPeriodOf } from './gantt.ts';

const noDates = { start_on: null, due_on: null };
const sprint = { start_on: '2026-11-02', end_on: '2026-11-15' };

describe('ガントの期間', () => {
  test('端ごとに自分の日付を優先し、空の端をスプリントで補う', () => {
    expect(ganttPeriodOf({ ...noDates, due_on: '2026-11-13' }, sprint, 'sprint')).toEqual({
      start: { on: '2026-11-02', source: 'sprint' },
      end: { on: '2026-11-13', source: 'own' },
    });
    expect(ganttPeriodOf({ ...noDates, start_on: '2026-11-03' }, sprint, 'sprint')).toEqual({
      start: { on: '2026-11-03', source: 'own' },
      end: { on: '2026-11-15', source: 'sprint' },
    });
  });

  test('削除済みのスプリントなど補う元が無ければ、片方だけの日付を点にする', () => {
    const point = '2026-11-06';
    const period = ganttPeriodOf({ ...noDates, due_on: point }, null, 'sprint');
    expect(period).toEqual({ start: null, end: { on: point, source: 'own' } });
    const bounds = ganttBoundsOf(period);
    expect(bounds).toEqual({ start_on: point, end_on: point });
    expect(ganttOverlaps(bounds, point, point)).toBe(true);
    expect(ganttOverlaps(bounds, '2026-11-07', '2026-11-08')).toBe(false);
    expect(ganttPeriodOf(noDates, null, 'sprint')).toBeNull();
  });

  test('配下の日付は開始と終了をそれぞれ集約する', () => {
    expect(ganttPeriodOf(noDates, ganttDescendantDates([null]), 'descendants')).toBeNull();
    const point = ganttPeriodOf({ ...noDates, start_on: '2026-11-01' }, null, 'sprint');
    expect(ganttPeriodOf(noDates, ganttDescendantDates([point]), 'descendants')).toEqual({
      start: { on: '2026-11-01', source: 'descendants' },
      end: null,
    });
    const child = ganttPeriodOf(noDates, sprint, 'sprint');
    expect(ganttPeriodOf(noDates, ganttDescendantDates([child, null, point]), 'descendants')).toEqual({
      start: { on: '2026-11-01', source: 'descendants' },
      end: { on: '2026-11-15', source: 'descendants' },
    });
  });

  test('補った終了が開始より前でも、端の由来を保ったまま表示範囲を求める', () => {
    const period = ganttPeriodOf({ ...noDates, start_on: '2026-11-17' }, sprint, 'sprint');
    expect(period).toEqual({
      start: { on: '2026-11-17', source: 'own' },
      end: { on: '2026-11-15', source: 'sprint' },
    });
    expect(ganttBoundsOf(period)).toEqual({ start_on: '2026-11-15', end_on: '2026-11-17' });
  });
});
