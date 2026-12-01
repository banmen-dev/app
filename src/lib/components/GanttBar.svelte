<script lang="ts">
  import type { GanttBarPeriod } from '../gantt-bar-dates.ts';
  import type { GanttBarDrag } from '../gantt-bar-drag.svelte.ts';
  import { ganttPlacement, type GanttRow, type GanttWindow } from '../gantt-display.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';

  let {
    row,
    period,
    description,
    visibleWindow,
    axisDays,
    labelDays,
    shortDate,
    today,
    drag,
    busy,
    connect = false,
    connectTarget = false,
  }: {
    row: GanttRow;
    period: GanttBarPeriod;
    description: string;
    visibleWindow: GanttWindow;
    axisDays: number;
    labelDays: number;
    shortDate: (date: string) => string;
    today: string;
    drag?: GanttBarDrag;
    busy: boolean;
    connect?: boolean;
    connectTarget?: boolean;
  } = $props();

  const done = $derived(row.completed_at !== null);
  const editable = $derived(drag !== undefined && !done);
  const preview = $derived(drag?.previewOf(row.id));
  const shown = $derived(preview?.period ?? period);
  const placement = $derived(ganttPlacement(shown, visibleWindow));
  const reversed = $derived(shown.start.on > shown.end.on);
  const first = $derived(reversed ? shown.end.on : shown.start.on);
  const last = $derived(reversed ? shown.start.on : shown.end.on);
  const range = $derived(t('ganttBarRange', { start: shortDate(first), end: shortDate(last) }));
  const overdue = $derived(!done && row.due_on !== null && row.due_on < today);
  const canResizeStart = $derived(first >= visibleWindow.from);
  const canResizeEnd = $derived(last <= visibleWindow.to);
  const showConnect = $derived(connect && row.kind === 'task' && (reversed ? canResizeStart : canResizeEnd));
  const before = $derived({
    start_on: period.start.source === 'own' ? period.start.on : null,
    due_on: row.own_due_on === undefined ? row.due_on : row.own_due_on,
  });

  function attach(node: HTMLElement) {
    if (!editable) return;
    return drag?.register(node, () => ({ target: row, period, before, enabled: editable && !busy }));
  }
</script>

{#if placement}
  {@const { offset, span, leftFilled, rightFilled } = placement}
  <span
    class="gantt-bar is-{row.kind}"
    class:is-single-day={span === 1}
    class:is-done={done}
    class:is-overdue={overdue}
    class:is-start-filled={leftFilled}
    class:is-end-filled={rightFilled}
    class:is-editable={editable && !busy}
    class:is-resize-only={period.start.on > period.end.on}
    class:is-dragging={preview?.phase === 'dragging'}
    class:is-saving={preview?.phase === 'saving'}
    class:has-connect={showConnect}
    class:is-connect-target={connectTarget}
    style:--from={offset}
    style:--span={span}
    title={editable && period.start.on > period.end.on ? `${description}。 ${t('ganttDragReversed')}` : description}
    data-gantt-bar={row.id}
    data-gantt-reversed={reversed || undefined}
    data-gantt-task={row.kind === 'task' ? row.id : undefined}
    aria-hidden="true"
    {@attach attach}
  >
    {#if done}<Icon name="check" />{:else if overdue}<Icon name="alert" />{/if}
    {#if span >= labelDays}<span>{range}</span>{/if}
    {#if editable}
      {#if canResizeStart}
        <i class="gantt-bar-edge" data-gantt-edge="start" title={t('ganttDragStart')}></i>
      {/if}
      {#if canResizeEnd}
        <i class="gantt-bar-edge" data-gantt-edge="end" title={t('ganttDragEnd')}></i>
      {/if}
    {/if}
    {#if showConnect}
      <i class="gantt-dependency-grip" data-gantt-connect={row.id} title={t('ganttDependencyConnect')}></i>
    {/if}
  </span>
  {#if span < labelDays}
    <span
      class="gantt-short-label"
      aria-hidden="true"
      class:is-before={axisDays - offset - span < labelDays}
      style:--from={offset}
      style:--span={span}
    >
      {range}
    </span>
  {/if}
{/if}
