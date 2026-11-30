<script lang="ts">
  import { untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { daysBetween } from '../../shared/due.ts';
  import type { GanttEndpoint, GanttPeriod } from '../../shared/gantt.ts';
  import type { GanttView } from '../../shared/operations/task/gantt-view.ts';
  import {
    DAYS_PER_WEEK,
    GANTT_SCALE_LAYOUT,
    ganttAxis,
    ganttPlacement,
    ganttRows,
    ganttSprintText,
    type GanttRow,
    type GanttScale,
    type GanttWindow,
  } from '../gantt-display.ts';
  import { trackStoryOrder, trackTaskOrder } from '../task-order.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Avatar from './Avatar.svelte';
  import GanttCalendar from './GanttCalendar.svelte';
  import Icon from './Icon.svelte';

  let {
    view,
    visibleWindow,
    scale,
    href,
  }: {
    view: GanttView;
    visibleWindow: GanttWindow;
    scale: GanttScale;
    href: string;
  } = $props();

  const collapsed = new SvelteSet<string>();
  const rows = $derived(
    ganttRows(view, collapsed).map((row) => ({
      ...row,
      done: row.completed_at !== null,
      overdue: row.completed_at === null && row.due_on !== null && row.due_on < view.today,
      placement: ganttPlacement(row.period, visibleWindow),
      description: periodDescription(row.period),
    })),
  );
  const axis = $derived(ganttAxis(visibleWindow, scale));
  const scaleLayout = $derived(GANTT_SCALE_LAYOUT[scale]);
  // 開いたままの画面が休日を返す前の版の API に接続したときも、木と期間を描く。
  const holidays = $derived(
    new Map((view.holidays ?? []).map(({ holiday_on, name }) => [holiday_on, name || t('ganttHoliday')])),
  );
  const todayOffset = $derived(daysBetween(visibleWindow.from, view.today));
  const from = $derived(visibleWindow.from);
  const anchor = $derived(visibleWindow.anchor);
  const descriptionId = $props.id();
  let scroller = $state<HTMLDivElement>();
  let timeline = $state<HTMLDivElement>();

  function center(offset: number, weeks: number) {
    if (!scroller || !timeline) return;
    const column = timeline.getBoundingClientRect().width / (weeks * DAYS_PER_WEEK);
    scroller.scrollLeft = (offset + 0.5) * column - scroller.clientWidth / 2;
  }

  export function scrollToAnchor() {
    center(daysBetween(from, anchor), scaleLayout.weeks);
  }

  $effect(() => {
    // 表示する範囲と目盛りが変わったときだけ横位置を戻す。
    const offset = daysBetween(from, anchor);
    const layout = scaleLayout;
    if (scroller && timeline) untrack(() => center(offset, layout.weeks));
  });

  function toggle(id: string) {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
  }

  function shortDate(date: string) {
    return t('ganttShortDate', { month: String(Number(date.slice(5, 7))), day: String(Number(date.slice(8))) });
  }

  function endpointText(endpoint: GanttEndpoint) {
    if (endpoint.source === 'sprint') return t('ganttFromSprint', { date: endpoint.on, sprint: t('sprint') });
    if (endpoint.source === 'descendants') return t('ganttFromChildren', { date: endpoint.on });
    return endpoint.on;
  }

  function periodDescription(period: GanttPeriod | null) {
    if (period?.start && period.end) {
      return t('ganttRange', { start: endpointText(period.start), end: endpointText(period.end) });
    }
    if (period?.start) return t('ganttStartsOn', { date: endpointText(period.start) });
    if (period?.end) return t('ganttEndsOn', { date: endpointText(period.end) });
    return t('ganttNoPeriod');
  }

  function detailHref(row: GanttRow) {
    const separator = href.includes('?') ? '&' : '?';
    const parameter = row.kind === 'epic' ? 'epic_id' : row.kind;
    return `${href}${separator}${parameter}=${encodeURIComponent(row.id)}`;
  }
</script>

{#snippet assignee(row: GanttRow)}
  {#if row.assignee}
    <Avatar userId={row.assignee.id} name={row.assignee.name} />
  {:else}
    <span class="visually-hidden">{t('unassigned')}</span>
  {/if}
{/snippet}

{#snippet state(done: boolean, overdue: boolean)}
  {#if done}
    <Icon name="check" /> {t('done')}
  {:else if overdue}
    <span class="chip is-danger"><Icon name="alert" />{t('overdue')}</span>
  {:else}
    {t('ganttOpen')}
  {/if}
{/snippet}

{#if holidays.size > 0 || view.sprints.length > 0}
  <details class="table-details gantt-calendar-details">
    <summary>{t('ganttCalendarDetails', { sprint: t('sprint') })}</summary>
    {#if holidays.size > 0}
      <span class="field-hint" aria-hidden="true">{t('ganttHoliday')}</span>
      <ul class="wrap-anywhere" aria-label={t('ganttHoliday')}>
        {#each holidays as [date, name] (date)}
          <li>{date} {name}</li>
        {/each}
      </ul>
    {/if}
    {#if view.sprints.length > 0}
      <span class="field-hint" aria-hidden="true">{t('sprint')}</span>
      <ul class="wrap-anywhere" aria-label={t('sprint')}>
        {#each view.sprints as sprint (sprint.id)}
          <li>{ganttSprintText(sprint).description}</li>
        {/each}
      </ul>
    {/if}
  </details>
{/if}

<div
  class="gantt is-weekly has-calendar"
  data-scale={scale}
  style:--gantt-days={axis.days}
  style:--gantt-min-day={scaleLayout.dayWidth}
>
  <table class="gantt-table" aria-label={t('ganttTitle')} {@attach trackTaskOrder} {@attach trackStoryOrder}>
    <colgroup><col class="is-title" /><col class="is-who" /><col class="is-state" /></colgroup>
    <thead>
      <tr>
        <th scope="col" class="gantt-title">{t('ganttRowTitle')}</th>
        <th scope="col" class="gantt-who">{t('assignee')}</th>
        <th scope="col" class="gantt-state">{t('ganttState')}</th>
      </tr>
    </thead>
    <tbody>
      {#each rows as row (row.id)}
        <tr>
          <th scope="row" class="gantt-title">
            <span class="gantt-title-in" style:--row-indent={`calc(${row.depth} * var(--space-4))`}>
              {#if row.hasChildren}
                <button
                  class="tree-caret"
                  type="button"
                  aria-expanded={!collapsed.has(row.id)}
                  aria-label={t(collapsed.has(row.id) ? 'ganttExpand' : 'ganttCollapse', { title: row.title })}
                  onclick={() => toggle(row.id)}
                >
                  <Icon name="chevron" />
                </button>
              {:else}
                <span class="gantt-caret-gap" aria-hidden="true"></span>
              {/if}
              {#if row.kind !== 'task'}
                <span class="kind is-{row.kind}" title={t(row.kind)}>
                  <Icon name={row.kind === 'epic' ? 'flag' : 'check'} />
                </span>
              {/if}
              <!-- eslint-disable svelte/no-navigation-without-resolve -- href は画面で resolve した経路に引き出しのクエリを足す -->
              <a
                href={detailHref(row)}
                title={row.title}
                aria-describedby={`${descriptionId}-${row.id}`}
                data-task-id={row.kind === 'task' ? row.id : undefined}
                data-story-id={row.kind === 'story' ? row.id : undefined}
                data-epic-id={row.kind === 'epic' ? row.id : undefined}
                data-sveltekit-reset="false"
              >
                <span>{row.title}</span>
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            </span>
            <span class="gantt-compact-meta">{@render assignee(row)}{@render state(row.done, row.overdue)}</span>
            <span class="visually-hidden" id={`${descriptionId}-${row.id}`}>
              {row.kind === 'task'
                ? row.description
                : t('ganttKindAndPeriod', { kind: t(row.kind), period: row.description })}
            </span>
          </th>
          <td class="gantt-who">{@render assignee(row)}</td>
          <td class="gantt-state">{@render state(row.done, row.overdue)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (横に送れる時間軸にキーボードで入る) -->
  <div class="gantt-scroll" role="group" tabindex="0" aria-label={t('ganttAxis')} bind:this={scroller}>
    <div class="gantt-time" bind:this={timeline}>
      <GanttCalendar {axis} {scale} {visibleWindow} sprints={view.sprints} {holidays} {shortDate} />
      <div class="gantt-body" aria-hidden="true">
        {#each rows as row (row.id)}
          <div class="gantt-lane">
            {#if row.placement && row.period}
              {@const { start, end } = row.period}
              {@const { offset, span, leftFilled, rightFilled } = row.placement}
              {@const labelBefore = axis.days - offset - span < scaleLayout.labelDays}
              {#if start && end}
                {@const [firstDate, lastDate] = start.on <= end.on ? [start.on, end.on] : [end.on, start.on]}
                {@const range = t('ganttBarRange', { start: shortDate(firstDate), end: shortDate(lastDate) })}
                <span
                  class="gantt-bar is-{row.kind}"
                  class:is-single-day={span === 1}
                  class:is-done={row.done}
                  class:is-overdue={row.overdue}
                  class:is-start-filled={leftFilled}
                  class:is-end-filled={rightFilled}
                  style:--from={offset}
                  style:--span={span}
                  title={row.description}
                >
                  {#if row.done}<Icon name="check" />{:else if row.overdue}<Icon name="alert" />{/if}
                  {#if span >= scaleLayout.labelDays}<span>{range}</span>{/if}
                </span>
                {#if span < scaleLayout.labelDays}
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
                  class:is-overdue={row.overdue}
                  style:--from={offset}
                  title={row.description}
                >
                  {#if row.done}<Icon name="check" />{:else if row.overdue}<Icon name="alert" />{/if}
                  <span>{t(end ? 'ganttEndMark' : 'ganttStartMark', { date: shortDate((end ?? start)!.on) })}</span>
                </span>
              {/if}
            {/if}
          </div>
        {/each}
      </div>
      {#if todayOffset >= 0 && todayOffset < axis.days}
        <i class="gantt-today" style:--from={todayOffset} aria-hidden="true"></i>
        <span class="gantt-today-label" style:--from={todayOffset} title={view.today}>{t('ganttToday')}</span>
      {/if}
    </div>
  </div>
</div>
{#if rows.length === 0}
  <p class="gantt-undated">{t('ganttEmpty')}</p>
{/if}
<p class="gantt-undated">{t('ganttUndated', { count: String(view.undated_count) })}</p>
<ul class="gantt-legend">
  <li><span class="gantt-key is-weekend" aria-hidden="true"></span>{t('ganttWeekend')}</li>
  <li>
    <span class="gantt-key is-holiday" aria-hidden="true"><i class="gantt-holiday-mark"></i></span>{t('ganttHoliday')}
  </li>
  <li><span class="gantt-key is-start-filled" aria-hidden="true"></span>{t('ganttFilledKey')}</li>
  <li><span class="gantt-key is-mark" aria-hidden="true"></span>{t('ganttPointKey')}</li>
</ul>
