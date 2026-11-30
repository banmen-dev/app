import { describe, expect, test } from 'vitest';
import { ganttBarChange, ganttDragDays, type GanttBarPeriod } from './gantt-bar-dates.ts';

const before = { start_on: '2028-02-28', due_on: '2028-03-02' };
const period: GanttBarPeriod = {
  start: { on: before.start_on, source: 'own' },
  end: { on: before.due_on, source: 'own' },
};

describe('ガントのバーの日付', () => {
  test('日、週、月の1日幅で同じ方向に半日を丸める', () => {
    for (const width of [32, 16, 8, 11.25]) {
      expect(ganttDragDays(width * 0.49, width)).toBe(0);
      expect(ganttDragDays(-width * 0.49, width)).toBe(0);
      expect(ganttDragDays(width * 0.5, width)).toBe(1);
      expect(ganttDragDays(-width * 0.5, width)).toBe(-1);
    }
  });

  test('うるう日と月の境を越えても両端を同じ日数で移す', () => {
    expect(ganttBarChange(period, before, 'move', 2)).toMatchObject({
      dates: { start_on: '2028-03-01', due_on: '2028-03-04' },
      expected: before,
    });
    expect(ganttBarChange(period, before, 'move', 0)).toBeNull();
  });

  test('両端は反対の端で止まり、つかんだ端だけを変える', () => {
    expect(ganttBarChange(period, before, 'start', 8)).toMatchObject({
      dates: { start_on: '2028-03-02' },
      expected: { start_on: '2028-02-28' },
    });
    expect(ganttBarChange(period, before, 'end', -8)).toMatchObject({
      dates: { due_on: '2028-02-28' },
      expected: { due_on: '2028-03-02' },
    });
  });

  test('補った端と取り込み元の期日を実際に保存されている値で照合する', () => {
    const filled = { ...period, start: { ...period.start, source: 'sprint' } } satisfies GanttBarPeriod;
    const stored = { start_on: null, due_on: null };
    expect(ganttBarChange(filled, stored, 'move', 1)).toEqual({
      dates: { start_on: '2028-02-29', due_on: '2028-03-03' },
      expected: stored,
      period: { start: { on: '2028-02-29', source: 'own' }, end: { on: '2028-03-03', source: 'own' } },
    });
    expect(ganttBarChange(filled, stored, 'end', 1)?.period.start).toEqual(filled.start);
  });

  test('補った端が逆転しているときは片端だけで順序を直せる', () => {
    const reversed = {
      start: { on: period.end.on, source: 'descendants' },
      end: period.start,
    } satisfies GanttBarPeriod;
    const stored = { start_on: null, due_on: before.start_on };
    expect(ganttBarChange(reversed, stored, 'move', 1)).toBeNull();
    expect(ganttBarChange(reversed, stored, 'start', 1)?.dates).toEqual({ start_on: '2028-02-28' });
  });

  test('4桁で表せる暦日の端で止める', () => {
    const limit = { start_on: '9999-12-30', due_on: '9999-12-31' };
    expect(
      ganttBarChange(
        { start: { on: limit.start_on, source: 'own' }, end: { on: limit.due_on, source: 'own' } },
        limit,
        'move',
        2,
      ),
    ).toBeNull();
  });
});
