<script lang="ts">
  import IssueTypeIcon from './IssueTypeIcon.svelte';
  import { displayIssueType } from '../issue-type-icon.ts';
  import { untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { BOARD_FILTER_NONE } from '../board-filter.ts';
  import { daysBetween } from '../../shared/due.ts';
  import type { GanttDates, GanttEndpoint, GanttPeriod } from '../../shared/gantt.ts';
  import {
    GANTT_UNDATED_LIMIT,
    type GanttDependency,
    type GanttView,
  } from '../../shared/operations/task/gantt-view.ts';
  import {
    DAYS_PER_WEEK,
    GANTT_SCALE_LAYOUT,
    ganttAxis,
    ganttPlacement,
    ganttDetailHref,
    type GanttRow,
    ganttSprintText,
    type GanttScale,
    type GanttWindow,
  } from '../gantt-display.ts';
  import { GanttBarDrag, type GanttBarTarget } from '../gantt-bar-drag.svelte.ts';
  import {
    GANTT_INSERT_DRAFT_ID,
    GANTT_ROOT_DRAFT_ID,
    type GanttDisplayRow,
    type GanttEditing,
    type GanttSection,
  } from '../gantt-edit.ts';
  import {
    ganttMatches,
    groupedGanttTasks,
    isGanttFiltering,
    visibleGanttTree,
    type GanttFilter,
  } from '../gantt-filter.ts';
  import { GanttDependencyDrag } from '../gantt-dependency-drag.svelte.ts';
  import { ganttDependencyLabels } from '../gantt-dependency.ts';
  import { t } from '../vocabulary.svelte.ts';
  import GanttBar from './GanttBar.svelte';
  import GanttCalendar from './GanttCalendar.svelte';
  import GanttDependencies from './GanttDependencies.svelte';
  import GanttTreeTable from './GanttTreeTable.svelte';
  import Icon from './Icon.svelte';

  let {
    view,
    allRows,
    filteredTree,
    filter,
    onClearFilter,
    visibleWindow,
    scale,
    href,
    edit,
    onBarChange,
    savingBar = false,
    onDependencyChange,
    savingDependency = false,
  }: {
    view: GanttView;
    allRows: GanttRow[];
    filteredTree: GanttRow[];
    filter: GanttFilter;
    onClearFilter: () => void;
    visibleWindow: GanttWindow;
    scale: GanttScale;
    href: string;
    edit?: GanttEditing;
    onBarChange?: (target: GanttBarTarget, dates: Partial<GanttDates>, expected: Partial<GanttDates>) => void;
    savingBar?: boolean;
    onDependencyChange?: (edge: GanttDependency, add: boolean) => Promise<boolean>;
    savingDependency?: boolean;
  } = $props();

  const treeCollapsed = new SvelteSet<string>();
  const filtering = $derived(isGanttFiltering(filter));
  const arranged = $derived(filtering || filter.group !== undefined);
  const filteredCollapsed = $derived.by(() => {
    // 条件を切り替えたら、一致する子が見えるように開く。
    void filter;
    return new SvelteSet<string>();
  });
  const collapsed = $derived(filtering ? filteredCollapsed : treeCollapsed);
  const canDraft = $derived(edit !== undefined && !arranged);
  const canDraftAtRoot = $derived(edit !== undefined && filter.group === undefined);

  function displayRow(row: GanttRow) {
    return {
      ...row,
      done: row.completed_at !== null,
      overdue: row.completed_at === null && row.due_on !== null && row.due_on < view.today,
      placement: ganttPlacement(row.period, visibleWindow),
      description: periodDescription(row.period),
    };
  }

  const rows = $derived(filter.group ? [] : visibleGanttTree(filteredTree, collapsed).map(displayRow));
  let insertBefore = $state<string | null>();
  const sections = $derived.by<GanttSection<ReturnType<typeof displayRow>>[]>(() => {
    if (!filter.group) {
      if (canDraft && insertBefore !== undefined) {
        const at = rows.findIndex(({ id }) => id === insertBefore);
        const display: GanttDisplayRow<ReturnType<typeof displayRow>> = { kind: 'insert', id: GANTT_INSERT_DRAFT_ID };
        return [{ id: 'tree', rows: at < 0 ? [...rows, display] : [...rows.slice(0, at), display, ...rows.slice(at)] }];
      }
      return [{ id: 'tree', rows }];
    }
    const group = filter.group;
    return groupedGanttTasks(allRows, filter, group).map(({ id, label, rows }) => ({
      id,
      label:
        id === BOARD_FILTER_NONE
          ? group === 'assignee'
            ? t('unassigned')
            : t('categoryNone', { category: t('category') })
          : label,
      rows: rows.map(displayRow),
    }));
  });
  const undatedIssueTypeId = $props.id();
  const undated = $derived(allRows.filter((row) => row.period === null && (!filtering || ganttMatches(row, filter))));
  const undatedCount = $derived(filtering ? undated.length : view.undated_count);
  const undatedLabel = $derived(
    t(filtering ? 'ganttFilteredUndated' : 'ganttUndated', { count: String(undatedCount) }),
  );
  // 一覧を開いている間は、最後の行に日付を入れても件数をその場で確認できる。
  let showUndated = $state(false);

  const axis = $derived(ganttAxis(visibleWindow, scale));
  const scaleLayout = $derived(GANTT_SCALE_LAYOUT[scale]);
  // 開いたままの画面が休日を返す前の版の API に接続したときも、木と期間を描く。
  const holidays = $derived(
    new Map((view.holidays ?? []).map(({ holiday_on, name }) => [holiday_on, name || t('ganttHoliday')])),
  );
  const todayOffset = $derived(daysBetween(visibleWindow.from, view.today));
  const from = $derived(visibleWindow.from);
  const anchor = $derived(visibleWindow.anchor);
  let scroller = $state<HTMLDivElement>();
  let timeline = $state<HTMLDivElement>();
  let body = $state<HTMLDivElement>();
  const dependencies = $derived(ganttDependencyLabels(view.dependencies ?? [], allRows));

  const barDrag = new GanttBarDrag({
    timeline: () => timeline,
    scroller: () => scroller,
    days: () => axis.days,
    onDrop: (target, dates, expected) => onBarChange?.(target, dates, expected),
  });

  const dragTip = $derived(barDrag.tip);
  const canConnect = $derived(onDependencyChange !== undefined && !savingDependency && !dragTip);
  const dependencyDrag = new GanttDependencyDrag(
    () => canConnect,
    (edge) => void onDependencyChange?.(edge, true),
  );

  function dependencyLayout() {
    // 行の並び、可変高の下書き、日付を動かしているバーの位置を DOM 更新後に読み直す。
    void sections;
    void dragTip;
    for (const height of heights.values()) void height;
  }

  $effect(() => {
    // 表示期間や読み取った木が替わったら、つかんでいたバーを離す。
    void view;
    void visibleWindow;
    void scale;
    void collapsed.size;
    void filter;
    void onBarChange;
    void onDependencyChange;
    untrack(() => {
      barDrag.reset();
      dependencyDrag.reset();
    });
  });

  $effect(() => {
    if (!savingBar) untrack(() => barDrag.clearPending());
  });

  const heights = new SvelteMap<string, number>();

  function draftHeight(id: string): string | undefined {
    const height = heights.get(id);
    return height === undefined ? undefined : `${height}px`;
  }

  function center(offset: number, weeks: number) {
    if (!scroller || !timeline) return;
    const column = timeline.getBoundingClientRect().width / (weeks * DAYS_PER_WEEK);
    scroller.scrollLeft = (offset + 0.5) * column - scroller.clientWidth / 2;
  }

  export function focusTimeAxis() {
    scroller?.focus({ preventScroll: true });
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
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key !== 'Escape') return;
    barDrag.reset();
    dependencyDrag.reset();
  }}
/>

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
  class:has-edit={edit !== undefined}
  data-scale={scale}
  style:--gantt-days={axis.days}
  style:--gantt-min-day={scaleLayout.dayWidth}
>
  <GanttTreeTable
    {view}
    {rows}
    {sections}
    {canDraft}
    {canDraftAtRoot}
    {href}
    {edit}
    {collapsed}
    {heights}
    bind:insertBefore
  />
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (横に送れる時間軸にキーボードで入る) -->
  <div class="gantt-scroll" role="group" tabindex="0" aria-label={t('ganttAxis')} bind:this={scroller}>
    <div class="gantt-time" bind:this={timeline}>
      <GanttCalendar {axis} {scale} {visibleWindow} sprints={view.sprints} {holidays} {shortDate} />
      <div
        class="gantt-body"
        bind:this={body}
        {@attach onBarChange ? barDrag.monitor : undefined}
        {@attach onDependencyChange ? dependencyDrag.monitor : undefined}
      >
        {#each sections as section (section.id)}
          {#if section.label !== undefined}<div class="gantt-lane gantt-group"></div>{/if}
          {#each section.rows as row (row.id)}
            <div class="gantt-lane" style:height={row.kind === 'insert' ? draftHeight(row.id) : undefined}>
              {#if row.kind !== 'insert' && row.placement && row.period}
                {@const { start, end } = row.period}
                {@const { offset, span } = row.placement}
                {@const labelBefore = axis.days - offset - span < scaleLayout.labelDays}
                {#if start && end}
                  <GanttBar
                    {row}
                    period={{ start, end }}
                    description={row.description}
                    {visibleWindow}
                    axisDays={axis.days}
                    labelDays={scaleLayout.labelDays}
                    {shortDate}
                    today={view.today}
                    drag={onBarChange ? barDrag : undefined}
                    busy={savingBar || dependencyDrag.preview !== undefined}
                    connect={onDependencyChange !== undefined && !savingDependency}
                    connectTarget={dependencyDrag.preview?.targetId === row.id}
                  />
                {:else if start ?? end}
                  <span
                    class="gantt-mark"
                    aria-hidden="true"
                    data-gantt-point={row.kind === 'task' ? row.id : undefined}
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
        {/each}
        {#if canDraftAtRoot}
          <div class="gantt-lane" style:height={draftHeight(GANTT_ROOT_DRAFT_ID)}></div>
        {/if}
        <GanttDependencies
          {body}
          labels={dependencies}
          axisDays={axis.days}
          updateLayout={dependencyLayout}
          drag={dependencyDrag}
          busy={savingDependency}
          onFocusAfterRemove={focusTimeAxis}
          onRemove={onDependencyChange && ((edge) => onDependencyChange?.(edge, false) ?? Promise.resolve(false))}
        />
      </div>
      {#if todayOffset >= 0 && todayOffset < axis.days}
        <i class="gantt-today" style:--from={todayOffset} aria-hidden="true"></i>
        <span class="gantt-today-label" style:--from={todayOffset} title={view.today}>{t('ganttToday')}</span>
      {/if}
    </div>
  </div>
  <span class="visually-hidden" role="status">
    {#if savingBar}{t('ganttDatesSaving')}{:else if savingDependency}{t('ganttDependencySaving')}{/if}
  </span>
  {#if dragTip}
    <span
      class="gantt-tip gantt-drag-tip"
      aria-hidden="true"
      style:--tip-left={`${dragTip.tipLeft}px`}
      style:--tip-top={`${dragTip.tipTop}px`}
    >
      {#if dragTip.phase === 'saving'}{t('ganttDatesSaving')}{:else}
        {t('ganttDragDates', { start: dragTip.period.start.on, end: dragTip.period.end.on })}
      {/if}
    </span>
  {/if}
</div>
{#if sections.every((section) => section.rows.length === 0)}
  {#if arranged}
    <div class="gantt-undated">
      <span role="status">{t(filtering ? 'ganttFilterEmpty' : 'ganttGroupEmpty', { task: t('task') })}</span>
      <button class="btn is-sm" type="button" onclick={onClearFilter}>
        {t(filtering ? 'filterClear' : 'ganttGroupClear')}
      </button>
    </div>
  {:else}
    <p class="gantt-undated">{t('ganttEmpty')}</p>
  {/if}
{/if}
{#if undatedCount > 0 || showUndated}
  <details class="table-details gantt-calendar-details" bind:open={showUndated}>
    <summary>{undatedLabel}</summary>
    {#if showUndated && undated.length > 0}
      <ul class="wrap-anywhere">
        {#each undated as row (row.id)}
          {@const issueTypeId = `${undatedIssueTypeId}-${row.id}`}
          <li>
            <span class="issue-type-title">
              <IssueTypeIcon id={issueTypeId} type={displayIssueType(row.kind, row.issue_type)} />
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 画面で解決した経路に引き出しのクエリを足す -->
              <a href={ganttDetailHref(href, row)} aria-describedby={issueTypeId} data-sveltekit-reset="false">
                {row.title}
              </a>
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </details>
  {#if undatedCount > 0}<p class="gantt-undated field-hint">{t('ganttUndatedHint')}</p>{/if}
{:else}
  <p class="gantt-undated">{undatedLabel}</p>
{/if}
{#if view.undated_count > GANTT_UNDATED_LIMIT}
  <p class="gantt-undated field-hint">
    {t('ganttUndatedLimit', { limit: String(GANTT_UNDATED_LIMIT), backlog: t('backlog') })}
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
  {#if onBarChange}
    <li class="gantt-drag-hint">{t('ganttDragFilledHint')}</li>
  {/if}
</ul>
