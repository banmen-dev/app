<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import GanttChart from '../../../../../lib/components/GanttChart.svelte';
  import LoadFailed from '../../../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../../../lib/components/PageHead.svelte';
  import { GANTT_SCALES, ganttWindow, shiftGanttAnchor, type GanttScale } from '../../../../../lib/gantt-display.ts';
  import { t } from '../../../../../lib/vocabulary.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let chart = $state<ReturnType<typeof GanttChart>>();
  const base = $derived(resolve('/[slug]/w/[id]/gantt', { slug: page.params.slug ?? '', id: page.params.id ?? '' }));
  const scaleLabels = { day: 'ganttScaleDay', week: 'ganttScaleWeek', month: 'ganttScaleMonth' } as const;

  function chartHref(anchor: string | null, scale: GanttScale, selectScale = false) {
    const query = new URLSearchParams(page.url.search);
    for (const key of ['task', 'story', 'epic_id']) query.delete(key);
    if (anchor === null) query.delete('week');
    else query.set('week', anchor);
    if (selectScale || scale !== 'week' || query.get('scale') === 'week') query.set('scale', scale);
    else query.delete('scale');
    return query.size === 0 ? base : `${base}?${query}`;
  }

  async function showToday() {
    if (data.gantt && page.url.searchParams.has('week')) {
      await goto(chartHref(null, data.gantt.scale), { reset: false });
    }
    chart?.scrollToAnchor();
  }

  function shiftHref(delta: -1 | 1) {
    if (data.gantt === null) return null;
    const { window, view, scale } = data.gantt;
    const anchor = shiftGanttAnchor(window.anchor, scale, delta);
    return anchor && ganttWindow(anchor, view.week_start, scale) ? chartHref(anchor, scale) : null;
  }
</script>

<svelte:head>
  {#if data.workspace && data.gantt}
    <title>{t('pageTitle', { page: t('ganttTitle'), app: t('appName') })}</title>
  {/if}
</svelte:head>

{#if data.workspace && data.gantt}
  {@const { view, window, scale, requested } = data.gantt}
  {@const previous = shiftHref(-1)}
  {@const next = shiftHref(1)}
  {@const previousLabel = t(scale === 'month' ? 'ganttPreviousMonth' : 'ganttPrevious')}
  {@const nextLabel = t(scale === 'month' ? 'ganttNextMonth' : 'ganttNext')}
  <PageHead title={t('ganttTitle')} narrowEyebrow={data.workspace.name} focusable />
  <div>
    <div class="gantt-toolbar" data-sveltekit-reset="false">
      <!-- eslint-disable svelte/no-navigation-without-resolve -- 各リンクは resolve した経路に表示週のクエリだけを足す -->
      {#if previous}<a class="btn is-sm" href={previous}>{previousLabel}</a>{:else}
        <button class="btn is-sm" type="button" disabled>{previousLabel}</button>
      {/if}
      <button class="btn is-sm" type="button" onclick={showToday}>{t('ganttToday')}</button>
      {#if next}<a class="btn is-sm" href={next}>{nextLabel}</a>{:else}
        <button class="btn is-sm" type="button" disabled>{nextLabel}</button>
      {/if}
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
      <div class="segmented" role="radiogroup" aria-label={t('ganttScale')}>
        {#each GANTT_SCALES as option (option)}
          <label>
            <input
              type="radio"
              name="gantt-scale"
              value={option}
              checked={scale === option}
              onchange={() => goto(chartHref(requested, option, true), { reset: false })}
            />
            <span>{t(scaleLabels[option])}</span>
          </label>
        {/each}
      </div>
      <span class="field-hint" role="status">{t('ganttRange', { start: window.from, end: window.to })}</span>
    </div>
    {#key base}
      <GanttChart bind:this={chart} {view} visibleWindow={window} {scale} href={chartHref(requested, scale)} />
    {/key}
  </div>
{:else if data.workspace}
  <LoadFailed inShell />
{/if}
