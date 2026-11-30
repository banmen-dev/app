<script lang="ts">
  import type { GanttView } from '../../shared/operations/task/gantt-view.ts';
  import {
    DAYS_PER_WEEK,
    ganttRangePlacement,
    type ganttAxis,
    type GanttScale,
    type GanttWindow,
  } from '../gantt-display.ts';
  import { t } from '../vocabulary.svelte.ts';

  let {
    axis,
    scale,
    visibleWindow,
    sprints,
    holidays,
    shortDate,
  }: {
    axis: ReturnType<typeof ganttAxis>;
    scale: GanttScale;
    visibleWindow: GanttWindow;
    sprints: GanttView['sprints'];
    holidays: ReadonlyMap<string, string>;
    shortDate: (date: string) => string;
  } = $props();

  const statuses = { planned: 'ganttSprintPlanned', active: 'sprintActive', closed: 'ganttSprintClosed' } as const;
  const weekdays = ['weekday0', 'weekday1', 'weekday2', 'weekday3', 'weekday4', 'weekday5', 'weekday6'] as const;
</script>

<div class="gantt-bg" aria-hidden="true">
  {#each axis.dates as day (day.date)}
    <i
      class="gantt-col"
      class:is-tick={scale !== 'month' || day.offset % DAYS_PER_WEEK === 0}
      class:is-weekend={day.weekday === 0 || day.weekday === 6}
      class:is-holiday={holidays.has(day.date)}
      style:--from={day.offset}
      data-date={day.date}
    ></i>
  {/each}
</div>
<div class="gantt-axis" aria-hidden="true">
  <div class="gantt-axis-row">
    {#each axis.months as month (month.date)}
      <span class="gantt-cell" style:--from={month.offset} style:--span={month.span}>
        <span>
          {t('ganttMonth', { year: month.date.slice(0, 4), month: String(Number(month.date.slice(5, 7))) })}
        </span>
      </span>
    {/each}
  </div>
  <div class="gantt-axis-row">
    {#each sprints as sprint (sprint.id)}
      {@const placement = ganttRangePlacement(sprint.start_on, sprint.end_on, visibleWindow)}
      {@const period = t('ganttBarRange', { start: shortDate(sprint.start_on), end: shortDate(sprint.end_on) })}
      {@const status = t(statuses[sprint.status])}
      {#if placement}
        <span
          class="gantt-cell gantt-band"
          class:is-active={sprint.status === 'active'}
          style:--from={placement.offset}
          style:--span={placement.span}
          title={t('ganttSprintDetails', {
            status,
            name: sprint.name ?? t('sprint'),
            period: t('ganttRange', { start: sprint.start_on, end: sprint.end_on }),
          })}
        >
          <span>
            {status}
            {sprint.name ?? period}{#if sprint.name}<span class="gantt-band-term">{period}</span>{/if}
          </span>
        </span>
      {/if}
    {/each}
  </div>
  <div class="gantt-axis-row">
    {#each axis.ticks as tick (tick.date)}
      <span
        class="gantt-cell"
        style:--from={tick.offset}
        style:--span={tick.span}
        title={scale === 'day' ? holidays.get(tick.date) : undefined}
      >
        {#if scale === 'day'}
          <b>{Number(tick.date.slice(8))}</b>{t(holidays.has(tick.date) ? 'ganttHolidayTick' : weekdays[tick.weekday]!)}
        {:else}
          {scale === 'week' ? shortDate(tick.date) : Number(tick.date.slice(8))}
        {/if}
      </span>
    {/each}
  </div>
</div>
