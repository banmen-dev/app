import { describe, expect, it } from 'vitest';
import type { GanttDateSource, GanttEndpoint } from '../shared/gantt.ts';
import {
  GANTT_SCALES,
  ganttAxis,
  ganttPlacement,
  ganttRangePlacement,
  ganttScale,
  ganttSprintText,
  ganttWindow,
  shiftGanttAnchor,
} from './gantt-display.ts';

const endpoint = (on: string, source: GanttDateSource = 'own'): GanttEndpoint => ({ on, source });

describe('ガントチャートの暦と位置', () => {
  it('週の始まりを合わせ、年と月をまたいだ各月の幅を暦の日数から求める', () => {
    const window = ganttWindow('2026-12-29', 1)!;
    expect(window).toEqual({ from: '2026-12-21', to: '2027-01-31', anchor: '2026-12-29' });
    const axis = ganttAxis(window, 'week');
    expect(axis.days).toBe(42);
    expect(axis.ticks.slice(0, 3)).toEqual([
      { date: '2026-12-21', offset: 0, span: 7, weekday: 1 },
      { date: '2026-12-28', offset: 7, span: 7, weekday: 1 },
      { date: '2027-01-04', offset: 14, span: 7, weekday: 1 },
    ]);
    expect(axis.months).toEqual([
      { date: '2026-12-21', offset: 0, span: 11 },
      { date: '2027-01-01', offset: 11, span: 31 },
    ]);
    expect(ganttWindow('2026-12-29', 0)?.from).toBe('2026-12-20');
    expect(ganttWindow('9999-12-31', 1)).toBeNull();
    expect(ganttWindow('2027-02-30', 1)).toBeNull();
  });

  it.each(GANTT_SCALES)('%s の目盛りでも、週の途中の開始と終了を暦日で置く', (scale) => {
    const window = ganttWindow('2028-03-01', 0, scale)!;
    const axis = ganttAxis(window, scale);
    expect(axis.days).toBe(scale === 'month' ? 126 : 42);
    expect(axis.ticks).toHaveLength(scale === 'day' ? 42 : axis.days / 7);
    expect(axis.ticks[0]).toEqual({
      date: '2028-02-20',
      offset: 0,
      span: scale === 'day' ? 1 : 7,
      weekday: 0,
    });
    expect(axis.dates[6]).toEqual({ date: '2028-02-26', offset: 6, weekday: 6 });
    expect(ganttPlacement({ start: endpoint('2028-02-29'), end: endpoint('2028-03-01') }, window)).toEqual({
      offset: 9,
      span: 2,
      leftFilled: false,
      rightFilled: false,
    });
    expect(ganttRangePlacement('2028-02-01', '2028-02-21', window)).toEqual({ offset: 0, span: 2 });
  });

  it('URL の不明な目盛りは週を選び、月送りでは月末を越えない', () => {
    expect(ganttScale(null)).toBe('week');
    expect(ganttScale('invalid')).toBe('week');
    expect(shiftGanttAnchor('2028-01-31', 'month', 1)).toBe('2028-02-29');
    expect(shiftGanttAnchor('2028-01-31', 'month', -1)).toBe('2027-12-31');
    expect(shiftGanttAnchor('2028-01-31', 'day', 1)).toBe('2028-02-07');
    expect(ganttWindow('9999-11-01', 1, 'month')).toBeNull();
  });

  it('スプリントの名前が無くても、状態と正確な期間を読める', () => {
    const sprint = { id: 'sprint', name: null, start_on: '2028-02-29', end_on: '2028-03-13' };
    expect(ganttSprintText({ ...sprint, status: 'planned' })).toEqual({
      status: '予定',
      description: '予定 スプリント 2028-02-29から2028-03-13',
    });
    expect(ganttSprintText({ ...sprint, status: 'closed', name: '準備' }).description).toBe(
      '終了 準備 2028-02-29から2028-03-13',
    );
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
