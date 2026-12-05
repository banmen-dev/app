<script lang="ts">
  import IssueTypeIcon from './IssueTypeIcon.svelte';
  import { untrack } from 'svelte';
  import { daysBetween } from '../../shared/due.ts';
  import type { GanttEndpoint, GanttPeriod } from '../../shared/gantt.ts';
  import type { MyGantt } from '../../shared/operations/organization/my-gantt.ts';
  import {
    GANTT_SCALE_LAYOUT,
    ganttAxis,
    ganttPlacement,
    type GanttScale,
    type GanttWindow,
  } from '../gantt-display.ts';
  import { t } from '../vocabulary.svelte.ts';
  import GanttCalendar from './GanttCalendar.svelte';
  import Icon from './Icon.svelte';

  let {
    view,
    today,
    window,
    scale,
    href,
  }: {
    view: MyGantt;
    today: string;
    window: GanttWindow;
    scale: GanttScale;
    href: string;
  } = $props();

  const axis = $derived(ganttAxis(window, scale));
  const layout = $derived(GANTT_SCALE_LAYOUT[scale]);
  const holidays = $derived(
    new Map(view.holidays.map(({ holiday_on, name }) => [holiday_on, name || t('ganttHoliday')])),
  );
  const from = $derived(window.from);
  const anchor = $derived(window.anchor);
  const days = $derived(axis.days);
  const todayOffset = $derived(daysBetween(window.from, today));
  const descriptionId = $props.id();
  let scroller = $state<HTMLDivElement>();
  let timeline = $state<HTMLDivElement>();

  function center(offset: number, days: number) {
    if (!scroller || !timeline) return;
    const column = timeline.getBoundingClientRect().width / days;
    scroller.scrollLeft = (offset + 0.5) * column - scroller.clientWidth / 2;
  }

  export function scrollToAnchor() {
    center(daysBetween(from, anchor), days);
  }

  $effect(() => {
    const offset = daysBetween(from, anchor);
    const columns = days;
    void scale;
    if (scroller && timeline) untrack(() => center(offset, columns));
  });

  function shortDate(date: string) {
    return t('ganttShortDate', { month: String(Number(date.slice(5, 7))), day: String(Number(date.slice(8))) });
  }

  function endpointText(endpoint: GanttEndpoint) {
    return endpoint.source === 'sprint'
      ? t('ganttFromSprint', { date: endpoint.on, sprint: t('sprint') })
      : endpoint.on;
  }

  function periodDescription(period: GanttPeriod | null) {
    if (period?.start && period.end)
      return t('ganttRange', { start: endpointText(period.start), end: endpointText(period.end) });
    if (period?.start) return t('ganttStartsOn', { date: endpointText(period.start) });
    if (period?.end) return t('ganttEndsOn', { date: endpointText(period.end) });
    return t('ganttNoPeriod');
  }

  function taskHref(id: string) {
    return href + (href.includes('?') ? '&' : '?') + 'task=' + encodeURIComponent(id);
  }

  function overdue(task: MyGantt['workspaces'][number]['tasks'][number]) {
    return task.completed_at === null && task.due_on !== null && task.due_on < today;
  }
</script>

{#snippet status(done: boolean, late: boolean)}
  {#if done}<Icon name="check" /> {t('done')}
  {:else if late}<span class="chip is-danger"><Icon name="alert" />{t('overdue')}</span>
  {:else}{t('ganttOpen')}{/if}
{/snippet}

{#if holidays.size > 0}
  <details class="table-details gantt-calendar-details">
    <summary>{t('ganttHoliday')}</summary>
    <ul class="wrap-anywhere">
      {#each holidays as [date, name] (date)}<li>{date} {name}</li>{/each}
    </ul>
  </details>
{/if}

<div
  class="gantt is-weekly has-calendar is-personal"
  data-scale={scale}
  style:--gantt-days={axis.days}
  style:--gantt-min-day={layout.dayWidth}
>
  <table class="gantt-table" aria-label={t('myGanttTitle')}>
    <colgroup><col class="is-title" /><col class="is-state" /></colgroup>
    <thead>
      <tr>
        <th scope="col" class="gantt-title">{t('ganttRowTitle')}</th>
        <th scope="col" class="gantt-state">{t('ganttState')}</th>
      </tr>
    </thead>
    {#each view.workspaces as workspace (workspace.id)}
      <tbody aria-label={workspace.name}>
        <tr class="gantt-group">
          <th scope="rowgroup" colspan="2" title={workspace.name}>{workspace.name}</th>
        </tr>
        {#each workspace.tasks as task (task.id)}
          <tr>
            <th scope="row" class="gantt-title">
              <span class="gantt-title-in" style:--row-indent="var(--space-3)">
                <IssueTypeIcon id={`${descriptionId}-${task.id}-issue-type`} type="subtask" />
                <!-- eslint-disable svelte/no-navigation-without-resolve -- href は画面で resolve 済み -->
                <a
                  href={taskHref(task.id)}
                  data-task-id={task.id}
                  title={task.title}
                  aria-describedby={`${descriptionId}-${task.id}-issue-type ${descriptionId}-${task.id}`}
                  data-sveltekit-reset="false"
                >
                  <span>{task.title}</span>
                </a>
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
              </span>
              <span class="gantt-compact-meta">{@render status(task.completed_at !== null, overdue(task))}</span>
              <span class="visually-hidden" id={`${descriptionId}-${task.id}`}>{periodDescription(task.period)}</span>
            </th>
            <td class="gantt-state">{@render status(task.completed_at !== null, overdue(task))}</td>
          </tr>
        {/each}
      </tbody>
    {/each}
  </table>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (横に送れる時間軸にキーボードで入る) -->
  <div class="gantt-scroll" role="group" tabindex="0" aria-label={t('ganttAxis')} bind:this={scroller}>
    <div class="gantt-time" bind:this={timeline}>
      <GanttCalendar {axis} {scale} visibleWindow={window} {holidays} {shortDate} />
      <div class="gantt-body" aria-hidden="true">
        {#each view.workspaces as workspace (workspace.id)}
          <div class="gantt-lane gantt-group"></div>
          {#each workspace.tasks as task (task.id)}
            {@const placement = ganttPlacement(task.period, window)}
            {@const done = task.completed_at !== null}
            {@const late = overdue(task)}
            <div class="gantt-lane" data-task-lane={task.id}>
              {#if placement && task.period}
                {@const { start, end } = task.period}
                {@const { offset, span, leftFilled, rightFilled } = placement}
                {@const labelBefore = axis.days - offset - span < layout.labelDays}
                {@const description = periodDescription(task.period)}
                {#if start && end}
                  {@const [first, last] = start.on <= end.on ? [start.on, end.on] : [end.on, start.on]}
                  {@const range = t('ganttBarRange', { start: shortDate(first), end: shortDate(last) })}
                  <span
                    class="gantt-bar is-task"
                    class:is-single-day={span === 1}
                    class:is-done={done}
                    class:is-overdue={late}
                    class:is-start-filled={leftFilled}
                    class:is-end-filled={rightFilled}
                    style:--from={offset}
                    style:--span={span}
                    title={description}
                  >
                    {#if done}<Icon name="check" />{:else if late}<Icon name="alert" />{/if}
                    {#if span >= layout.labelDays}<span>{range}</span>{/if}
                  </span>
                  {#if span < layout.labelDays}
                    <span
                      class="gantt-short-label"
                      class:is-before={labelBefore}
                      style:--from={offset}
                      style:--span={span}
                    >
                      {range}
                    </span>
                  {/if}
                {:else if start ?? end}
                  <span
                    class="gantt-mark"
                    class:is-end={end !== null}
                    class:is-label-before={labelBefore}
                    class:is-overdue={late}
                    style:--from={offset}
                    title={description}
                  >
                    {#if done}<Icon name="check" />{:else if late}<Icon name="alert" />{/if}
                    <span>{t(end ? 'ganttEndMark' : 'ganttStartMark', { date: shortDate((end ?? start)!.on) })}</span>
                  </span>
                {/if}
              {/if}
            </div>
          {/each}
        {/each}
      </div>
      {#if todayOffset >= 0 && todayOffset < axis.days}
        <i class="gantt-today" style:--from={todayOffset} aria-hidden="true"></i>
        <span class="gantt-today-label" style:--from={todayOffset} title={today}>{t('ganttToday')}</span>
      {/if}
    </div>
  </div>
</div>
{#if view.workspaces.length === 0}<p class="gantt-undated">{t('ganttEmpty')}</p>{/if}
{#if view.undated_count > 0}
  <p class="gantt-undated">
    {t('ganttUndated', { count: String(view.undated_count) })}
    <span class="field-hint">{t('myGanttUndatedHint')}</span>
  </p>
{/if}
<ul class="gantt-legend is-weekly">
  <li><span class="gantt-key is-weekend" aria-hidden="true"></span>{t('ganttWeekend')}</li>
  <li>
    <span class="gantt-key is-holiday" aria-hidden="true"><i class="gantt-holiday-mark"></i></span>{t('ganttHoliday')}
  </li>
  <li><span class="gantt-key" aria-hidden="true"></span>{t('ganttOpen')}</li>
  <li><span class="gantt-key is-done" aria-hidden="true"><Icon name="check" /></span>{t('done')}</li>
  <li><span class="gantt-key is-overdue" aria-hidden="true"><Icon name="alert" /></span>{t('overdue')}</li>
  <li><span class="gantt-key is-start-filled" aria-hidden="true"></span>{t('ganttFilledKey')}</li>
  <li><span class="gantt-key is-mark" aria-hidden="true"></span>{t('ganttPointKey')}</li>
</ul>
