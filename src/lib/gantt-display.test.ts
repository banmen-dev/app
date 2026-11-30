import { describe, expect, it } from 'vitest';
import type { GanttDateSource, GanttEndpoint } from '../shared/gantt.ts';
import { ganttAxis, ganttPlacement, ganttWindow } from './gantt-display.ts';

const endpoint = (on: string, source: GanttDateSource = 'own'): GanttEndpoint => ({ on, source });

describe('ガントチャートの暦と位置', () => {
  it('週の始まりを合わせ、年と月をまたいだ各月の幅を暦の日数から求める', () => {
    const window = ganttWindow('2026-12-29', 1)!;
    expect(window).toEqual({ from: '2026-12-21', to: '2027-01-31', anchor: '2026-12-29' });
    const axis = ganttAxis(window);
    expect(axis.days).toBe(42);
    expect(axis.weeks.slice(0, 3)).toEqual([
      { date: '2026-12-21', offset: 0 },
      { date: '2026-12-28', offset: 7 },
      { date: '2027-01-04', offset: 14 },
    ]);
    expect(axis.months).toEqual([
      { date: '2026-12-21', offset: 0, span: 11 },
      { date: '2027-01-01', offset: 11, span: 31 },
    ]);
    expect(ganttWindow('2026-12-29', 0)?.from).toBe('2026-12-20');
    expect(ganttWindow('9999-12-31', 1)).toBeNull();
    expect(ganttWindow('2027-02-30', 1)).toBeNull();
  });

  const window = ganttWindow('2028-03-01', 1)!;

  it('閏日を含め、表示期間からはみ出すバーを切り詰め、残った補完の端だけを示す', () => {
    expect(
      ganttPlacement(
        {
          start: endpoint('2028-02-01', 'descendants'),
          end: endpoint('2028-03-01', 'descendants'),
        },
        window,
      ),
    ).toEqual({ offset: 0, span: 10, leftFilled: false, rightFilled: true });
    expect(
      ganttPlacement(
        {
          start: endpoint('2028-02-29'),
          end: endpoint('2028-04-10', 'sprint'),
        },
        window,
      ),
    ).toEqual({ offset: 8, span: 34, leftFilled: false, rightFilled: false });
    expect(ganttPlacement({ start: null, end: endpoint('2028-02-20') }, window)).toBeNull();
    expect(ganttPlacement(null, window)).toBeNull();
  });

  it('片方だけの日付も、同日の両端も、その日の1列に置く', () => {
    expect(ganttPlacement({ start: null, end: endpoint('2028-02-29') }, window)).toEqual({
      offset: 8,
      span: 1,
      leftFilled: false,
      rightFilled: false,
    });
    expect(ganttPlacement({ start: endpoint('2028-02-29', 'sprint'), end: endpoint('2028-02-29') }, window)).toEqual({
      offset: 8,
      span: 1,
      leftFilled: true,
      rightFilled: false,
    });
  });

  it('補った開始日が実際の期日より後なら、補完の印はバーの右端に付ける', () => {
    expect(ganttPlacement({ start: endpoint('2028-03-01', 'sprint'), end: endpoint('2028-02-29') }, window)).toEqual({
      offset: 8,
      span: 2,
      leftFilled: false,
      rightFilled: true,
    });
  });
});
