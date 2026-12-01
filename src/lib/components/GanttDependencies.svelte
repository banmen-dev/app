<script lang="ts">
  import { tick } from 'svelte';
  import type { GanttDependency } from '../../shared/operations/task/gantt-view.ts';
  import { ganttDependencyKey, ganttDependencyRoute, type GanttDependencyLabel } from '../gantt-dependency.ts';
  import type { GanttDependencyDrag } from '../gantt-dependency-drag.svelte.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Dialog from './Dialog.svelte';
  import Icon from './Icon.svelte';

  let {
    body,
    labels,
    axisDays,
    updateLayout,
    drag,
    busy,
    onRemove,
    onFocusAfterRemove,
  }: {
    body?: HTMLElement;
    labels: readonly GanttDependencyLabel[];
    axisDays: number;
    updateLayout: () => void;
    drag: GanttDependencyDrag;
    busy: boolean;
    onRemove?: (edge: GanttDependency) => Promise<boolean>;
    onFocusAfterRemove: () => void;
  } = $props();

  type Anchor = { left: number; right: number; y: number; reversed?: boolean; point?: boolean };
  let anchors = $state.raw(new Map<string, Anchor>());
  let width = $state(0);
  let dialog: ReturnType<typeof Dialog>;
  let open = $state(false);
  let selected = $state<{ title?: string; items: GanttDependencyLabel[] }>({ items: [] });

  const sourceId = $derived(drag.preview?.prerequisiteId);
  const targetId = $derived(drag.preview?.targetId);
  const needed = $derived(
    new Set([
      ...labels.flatMap(({ first, waiting }) => [first.id, waiting.id]),
      ...(sourceId ? [sourceId] : []),
      ...(targetId ? [targetId] : []),
    ]),
  );

  function measure(parent: HTMLElement, ids: ReadonlySet<string>, days: number) {
    const bounds = parent.getBoundingClientRect();
    width = bounds.width;
    const next: [string, Anchor][] = [];
    for (const node of parent.querySelectorAll<HTMLElement>('[data-gantt-task], [data-gantt-point]')) {
      const id = node.dataset.ganttTask ?? node.dataset.ganttPoint;
      if (id === undefined || !ids.has(id)) continue;
      const rect = node.getBoundingClientRect();
      const y = rect.top + rect.height / 2 - bounds.top;
      if (node.dataset.ganttPoint) {
        const x = (Number(node.style.getPropertyValue('--from')) + 0.5) * (bounds.width / days);
        next.push([id, { left: x, right: x, y, point: true }]);
      } else {
        next.push([
          id,
          {
            left: rect.left - bounds.left,
            right: rect.right - bounds.left,
            y,
            reversed: node.hasAttribute('data-gantt-reversed'),
          },
        ]);
      }
    }
    anchors = new Map(next);
  }

  $effect(() => {
    updateLayout();
    const parent = body;
    const ids = needed;
    const days = axisDays;
    if (!parent || ids.size === 0) {
      anchors = new Map();
      return;
    }
    let disposed = false;
    void tick().then(() => {
      if (!disposed) measure(parent, ids, days);
    });
    return () => {
      disposed = true;
    };
  });

  $effect(() => {
    const parent = body;
    const ids = needed;
    const days = axisDays;
    if (!parent || ids.size === 0) return;
    const observer = new ResizeObserver(() => measure(parent, ids, days));
    observer.observe(parent);
    return () => observer.disconnect();
  });

  function route(from: Anchor, to: Anchor, width: number) {
    return ganttDependencyRoute(
      { x: from.reversed ? from.left : from.right, y: from.y },
      { x: to.reversed ? to.right : to.left, y: to.y },
      width,
      from.reversed ? -1 : 1,
      to.reversed ? -1 : 1,
    );
  }

  const layout = $derived.by(() => {
    const lines = [];
    const hidden: { id: string; label: GanttDependencyLabel }[] = [];
    for (const label of labels) {
      const from = anchors.get(label.first.id);
      const to = anchors.get(label.waiting.id);
      if (from && to) {
        lines.push({
          ...label,
          ...route(from, to, width),
        });
      } else if (from || to) {
        hidden.push({ id: from ? label.first.id : label.waiting.id, label });
      }
    }
    return { lines, hidden: Map.groupBy(hidden, ({ id }) => id) };
  });

  const previewPath = $derived.by(() => {
    const preview = drag.preview;
    const from = preview && anchors.get(preview.prerequisiteId);
    const to = preview?.targetId && anchors.get(preview.targetId);
    if (!preview || !from) return undefined;
    return route(from, to || { left: preview.point.x, right: preview.point.x, y: preview.point.y }, width).path;
  });

  function relation({ first, waiting }: GanttDependencyLabel) {
    return t('ganttDependencyRelation', { first: first.title, waiting: waiting.title });
  }

  function select(items: GanttDependencyLabel[], trigger: HTMLElement | SVGElement, title?: string) {
    selected = { title, items };
    dialog.show(trigger);
  }

  async function remove(edge: GanttDependency) {
    if (!(await onRemove?.(edge))) return;
    open = false;
    await tick();
    onFocusAfterRemove();
  }
</script>

{#if layout.lines.length > 0 || previewPath}
  <svg class="gantt-dependency-layer" role="group" aria-label={t('taskDependencies')}>
    {#each layout.lines as line (ganttDependencyKey(line.edge))}
      {@const label = line.conflict
        ? t('ganttDependencyWarnLabel', { relation: relation(line), warning: t('ganttDependencyConflict') })
        : relation(line)}
      <g
        class="gantt-dependency-line"
        class:is-conflict={line.conflict}
        role="button"
        tabindex="0"
        aria-label={label}
        onclick={(event) => select([line], event.currentTarget)}
        onkeydown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          select([line], event.currentTarget);
        }}
      >
        <title>{label}</title>
        <path class="gantt-dependency-hit" d={line.path} />
        <path class="gantt-dependency-stroke" d={line.path} />
        <path class="gantt-dependency-arrow" d={line.arrowPath} />
      </g>
    {/each}
    {#if previewPath}<path class="gantt-dependency-preview" d={previewPath} />{/if}
  </svg>
{/if}

{#each layout.lines as line (ganttDependencyKey(line.edge))}
  {#if line.conflict}
    <span
      class="gantt-dependency-warning"
      style:--dependency-x={`${line.warning.x}px`}
      style:--dependency-y={`${line.warning.y}px`}
      aria-hidden="true"
    >
      <Icon name="alert" />
    </span>
  {/if}
{/each}

{#each layout.hidden as [id, entries] (id)}
  {@const items = entries.map(({ label }) => label)}
  {@const item = items[0]!}
  {@const row = item.first.id === id ? item.first : item.waiting}
  {@const anchor = anchors.get(id)!}
  <button
    type="button"
    class="gantt-dependency-hidden"
    class:is-conflict={items.some(({ conflict }) => conflict)}
    class:is-after={anchor.left < 44 && width - anchor.right >= 44}
    style:--dependency-left={`${anchor.left - (anchor.point ? 8 : 0)}px`}
    style:--dependency-right={`${anchor.right + (anchor.point ? 8 : 0)}px`}
    style:--dependency-y={`${anchor.y}px`}
    aria-label={t('ganttDependencyHidden', { title: row.title })}
    title={t('ganttDependencyHidden', { title: row.title })}
    onclick={(event) => select(items, event.currentTarget, row.title)}
  >
    <Icon name={items.some(({ conflict }) => conflict) ? 'alert' : 'link'} />
  </button>
{/each}

<Dialog bind:this={dialog} bind:open dismissible={!busy} title={selected.title ?? t('taskDependencies')}>
  <ul class="gantt-dependency-details">
    {#each selected.items as item (ganttDependencyKey(item.edge))}
      <li class="wrap-anywhere">
        <span>{relation(item)}</span>
        {#if item.conflict}
          <span class="gantt-dependency-warning-text"><Icon name="alert" />{t('ganttDependencyConflict')}</span>
        {/if}
      </li>
    {/each}
  </ul>
  {#snippet footer()}
    {#if onRemove && selected.title === undefined && selected.items[0]}
      {@const edge = selected.items[0].edge}
      <button type="button" class="btn" disabled={busy} onclick={() => void remove(edge)}>
        {t('ganttDependencyRemove')}
      </button>
    {/if}
  {/snippet}
</Dialog>
