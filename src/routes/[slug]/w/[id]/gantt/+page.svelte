<script lang="ts">
  import { tick } from 'svelte';
  import { goto, invalidate, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import GanttChart from '../../../../../lib/components/GanttChart.svelte';
  import LoadFailed from '../../../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../../../lib/components/PageHead.svelte';
  import { focusIsFree, focusPageHeading } from '../../../../../lib/focus-heading.ts';
  import { DAYS_PER_WEEK, ganttWindow } from '../../../../../lib/gantt-display.ts';
  import type { GanttEditing } from '../../../../../lib/gantt-edit.ts';
  import { showToast } from '../../../../../lib/toast.svelte.ts';
  import { t } from '../../../../../lib/vocabulary.svelte.ts';
  import { addDays } from '../../../../../shared/due.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let retrying = $state(false);
  let chart = $state<ReturnType<typeof GanttChart>>();
  const base = $derived(resolve('/[slug]/w/[id]/gantt', { slug: page.params.slug ?? '', id: page.params.id ?? '' }));

  const edit = $derived<GanttEditing | undefined>(
    data.workspace && data.workspace.closedAt === null && data.gantt
      ? {
          slug: page.params.slug ?? '',
          workspaceId: data.workspace.id,
          loadedAt: data.gantt.loadedAt,
          // ガントの絞り込みやグループ化を加える画面は、木のすべての行を対象にするときだけ許す。
          canMove: !data.ganttStale,
          reload: reloadTree,
          onstale: () => void invalidateAll(),
        }
      : undefined,
  );

  async function reloadTree() {
    try {
      await invalidate('app:backlog-tree');
    } catch {
      showToast(t('taskListReloadFailed'), 'alert');
    }
  }

  async function retry(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (retrying) return;
    const trigger = event.currentTarget;
    const hadFocus = document.activeElement === trigger;
    retrying = true;
    try {
      await reloadTree();
      await tick();
      if (hadFocus && !trigger.isConnected && focusIsFree()) focusPageHeading();
    } finally {
      retrying = false;
    }
  }

  async function showToday() {
    if (page.url.searchParams.has('week')) await goto(base, { reset: false });
    chart?.scrollToAnchor();
  }

  function weekHref(delta: number) {
    if (data.gantt === null) return null;
    const { window, view } = data.gantt;
    const anchor = addDays(window.anchor, delta * DAYS_PER_WEEK);
    return ganttWindow(anchor, view.week_start) === null ? null : `${base}?week=${anchor}`;
  }
</script>

<svelte:head>
  {#if data.workspace && data.gantt}
    <title>{t('pageTitle', { page: t('ganttTitle'), app: t('appName') })}</title>
  {/if}
</svelte:head>

{#if data.workspace && data.gantt}
  {@const { view, window, requested } = data.gantt}
  {@const previous = weekHref(-1)}
  {@const next = weekHref(1)}
  <PageHead title={t('ganttTitle')} narrowEyebrow={data.workspace.name} focusable />
  <div>
    {#if data.ganttStale}
      <div class="callout is-warn">
        <span role="alert">{t('ganttRefreshFailed')}</span>
        <button type="button" class="btn is-sm" aria-disabled={retrying} onclick={retry}>
          {t(retrying ? 'retrying' : 'retry')}
        </button>
      </div>
    {/if}
    <div class="gantt-toolbar" data-sveltekit-reset="false">
      <!-- eslint-disable svelte/no-navigation-without-resolve -- 各リンクは resolve した経路に表示週のクエリだけを足す -->
      {#if previous}<a class="btn is-sm" href={previous}>{t('ganttPrevious')}</a>{:else}
        <button class="btn is-sm" type="button" disabled>{t('ganttPrevious')}</button>
      {/if}
      <button class="btn is-sm" type="button" onclick={showToday}>{t('ganttToday')}</button>
      {#if next}<a class="btn is-sm" href={next}>{t('ganttNext')}</a>{:else}
        <button class="btn is-sm" type="button" disabled>{t('ganttNext')}</button>
      {/if}
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
      <span class="field-hint" role="status">{t('ganttRange', { start: window.from, end: window.to })}</span>
    </div>
    {#key base}
      <GanttChart
        bind:this={chart}
        {view}
        {edit}
        visibleWindow={window}
        href={requested === null ? base : `${base}?week=${encodeURIComponent(requested)}`}
      />
    {/key}
  </div>
{:else if data.workspace}
  <LoadFailed inShell />
{/if}
