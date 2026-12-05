<script lang="ts">
  import { tick } from 'svelte';
  import { goto, invalidate, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import { callOperation } from '../../../../../lib/api.ts';
  import BoardFilterBar from '../../../../../lib/components/BoardFilterBar.svelte';
  import GanttChart from '../../../../../lib/components/GanttChart.svelte';
  import Icon from '../../../../../lib/components/Icon.svelte';
  import LoadFailed from '../../../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../../../lib/components/PageHead.svelte';
  import { focusIsFree, focusPageHeading } from '../../../../../lib/focus-heading.ts';
  import type { GanttBarTarget } from '../../../../../lib/gantt-bar-drag.svelte.ts';
  import { updateGanttBar } from '../../../../../lib/gantt-bar-save.ts';
  import {
    GANTT_SCALES,
    ganttRows,
    ganttWindow,
    shiftGanttAnchor,
    type GanttScale,
  } from '../../../../../lib/gantt-display.ts';
  import type { GanttEditing } from '../../../../../lib/gantt-edit.ts';
  import {
    GANTT_GROUPS,
    emptyGanttFilter,
    filteredGanttTree,
    ganttChoicesOf,
    ganttFilterHref,
    ganttFilterOf,
    ganttFilterQuery,
    ganttMatches,
    isGanttFiltering,
    type GanttFilter,
  } from '../../../../../lib/gantt-filter.ts';
  import { invalidateAfterNavigation } from '../../../../../lib/navigation-settled.ts';
  import { taskDependencyMessage } from '../../../../../lib/task-dependency-message.ts';
  import { showToast } from '../../../../../lib/toast.svelte.ts';
  import { t } from '../../../../../lib/vocabulary.svelte.ts';
  import type { GanttDates } from '../../../../../shared/gantt.ts';
  import type { GanttDependency } from '../../../../../shared/operations/task/gantt-view.ts';
  import { taskDependencyAdd, taskDependencyRemove } from '../../../../../shared/operations/task/task-dependency.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let retrying = $state(false);
  let filterBar = $state<{ focusSearch: () => void }>();
  let chart = $state<ReturnType<typeof GanttChart>>();
  let savingDependency = $state(false);
  let pendingBarSaves = $state(0);
  let barSaveQueue = Promise.resolve();
  const base = $derived(resolve('/[slug]/w/[id]/gantt', { slug: page.params.slug ?? '', id: page.params.id ?? '' }));
  const scaleLabels = { day: 'ganttScaleDay', week: 'ganttScaleWeek', month: 'ganttScaleMonth' } as const;

  // 引き出しや目盛りだけを変えたときは、木の開閉と入力を保つ。
  const filterQuery = $derived(ganttFilterQuery(ganttFilterOf(page.url.searchParams)).toString());
  const filter = $derived(ganttFilterOf(new URLSearchParams(filterQuery)));
  const allRows = $derived(data.gantt ? ganttRows(data.gantt.view, new Set()) : []);
  const choices = $derived(ganttChoicesOf(allRows, filter, (number) => t('ganttFilterUnavailable', { number })));
  const filteredTree = $derived(isGanttFiltering(filter) ? filteredGanttTree(allRows, filter) : allRows);
  const tasks = $derived(filter.group ? allRows.filter((row) => row.kind === 'task') : allRows);
  const shown = $derived(filter.group ? tasks.filter((row) => ganttMatches(row, filter)).length : filteredTree.length);

  function changeFilter(next: GanttFilter) {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 現在の経路の絞り込みのクエリだけを替える
    return goto(ganttFilterHref(page.url, next), { replace: true, reset: false });
  }

  async function clearFilter(clearGroup = false) {
    await changeFilter({ ...emptyGanttFilter, group: clearGroup ? undefined : filter.group });
    await tick();
    filterBar?.focusSearch();
  }

  function chartHref(anchor: string | null, scale: GanttScale, selectScale = false) {
    // 現在の URL を変更せず、表示用のクエリだけを組み立てる。
    const query = new SvelteURLSearchParams(page.url.search);
    for (const key of ['task', 'story', 'epic_id']) query.delete(key);
    if (anchor === null) query.delete('week');
    else query.set('week', anchor);
    if (selectScale || scale !== 'week' || query.get('scale') === 'week') query.set('scale', scale);
    else query.delete('scale');
    return query.size === 0 ? base : `${base}?${query}`;
  }

  function navigateChart(anchor: string | null, scale: GanttScale, selectScale = false) {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- chartHref は resolve 済みの経路にクエリを足す
    return goto(chartHref(anchor, scale, selectScale), { reset: false });
  }

  const edit = $derived<GanttEditing | undefined>(
    data.workspace && data.workspace.closedAt === null && data.gantt
      ? {
          slug: page.params.slug ?? '',
          workspaceId: data.workspace.id,
          loadedAt: data.gantt.loadedAt,
          stale: data.ganttStale,
          canMove: !data.ganttStale && !isGanttFiltering(filter) && !filter.group,
          reload: reloadTree,
          onstale: () => void invalidateAll(),
        }
      : undefined,
  );

  async function reloadTree(notifyOnError = true) {
    try {
      await invalidate('app:backlog-tree');
      return data.gantt !== null && !data.ganttStale;
    } catch {
      if (notifyOnError) showToast(t('taskListReloadFailed'), 'alert');
      return false;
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
    if (data.gantt && page.url.searchParams.has('week')) {
      await navigateChart(null, data.gantt.scale);
    }
    chart?.scrollToAnchor();
  }

  function changeBar(target: GanttBarTarget, dates: Partial<GanttDates>, expected: Partial<GanttDates>) {
    const workspace = data.workspace;
    if (!workspace || workspace.closedAt !== null || !page.params.slug) return;
    const slug = page.params.slug;
    const workspaceId = workspace.id;
    const stillInWorkspace = () => page.params.slug === slug && page.params.id === workspaceId;

    async function save(undo: boolean) {
      const result = await updateGanttBar(slug, workspaceId, target, undo ? expected : dates, undo ? dates : expected);
      if (!result.ok && result.error?.code === 'workspace_closed') {
        showToast(t('workspaceClosedReadOnly', { workspace: t('workspace') }), 'alert');
      } else if (!result.ok && result.error?.code === 'conflict') {
        showToast(t(undo ? 'ganttDatesUndoConflict' : 'ganttDatesConflict'), 'alert');
      } else if (!result.ok) {
        showToast(t(undo ? 'ganttDatesUndoFailed' : 'ganttDatesSaveFailed'), 'alert');
      }
      await invalidateAfterNavigation(
        !result.ok && result.error?.code === 'workspace_closed' ? ['app:workspace'] : ['app:backlog-tree'],
        stillInWorkspace,
      ).catch(() => showToast(t('taskListReloadFailed'), 'alert'));
      if (result.ok) {
        if (undo) showToast(t('ganttDatesUndone'), 'check');
        else {
          showToast(t('ganttDatesSaved', { title: target.title }), 'check', {
            label: t('taskRestoreAction'),
            ariaLabel: t('ganttDatesUndo', { title: target.title }),
            run: (focused) => {
              if (focused && stillInWorkspace()) chart?.focusTimeAxis();
              enqueue(true);
            },
          });
        }
      }
    }

    function enqueue(undo: boolean) {
      pendingBarSaves++;
      barSaveQueue = barSaveQueue
        .then(() => save(undo))
        .catch(() => showToast(t(undo ? 'ganttDatesUndoFailed' : 'ganttDatesSaveFailed'), 'alert'))
        .then(() => {
          pendingBarSaves--;
        });
    }

    enqueue(false);
  }

  async function changeDependency(edge: GanttDependency, add: boolean) {
    const workspace = data.workspace;
    const slug = page.params.slug;
    if (!workspace || workspace.closedAt !== null || !slug || data.ganttStale || savingDependency) return false;
    const workspaceId = workspace.id;
    const stillInWorkspace = () => page.params.slug === slug && page.params.id === workspaceId;
    savingDependency = true;
    try {
      const result = await callOperation(
        add ? taskDependencyAdd : taskDependencyRemove,
        {
          workspace_id: workspaceId,
          ...edge,
        },
        { slug },
      );
      if (!stillInWorkspace()) return false;
      if (!result.ok) showToast(taskDependencyMessage(result.status, result.error), 'alert');
      const closed = !result.ok && result.error?.code === 'workspace_closed';
      if (result.ok || result.status === 404 || closed) {
        let failed = false;
        await invalidateAfterNavigation(closed ? ['app:workspace'] : ['app:backlog-tree'], stillInWorkspace).catch(
          () => {
            failed = true;
          },
        );
        if (stillInWorkspace() && (failed || data.ganttStale)) {
          showToast(t(result.ok ? 'taskDependencyRefreshFailed' : 'taskListReloadFailed'), 'alert');
        }
      }
      // 相手が消えていた場合も、読み直した後に古い関係の詳細を閉じる。
      return result.ok || (!add && result.status === 404);
    } finally {
      savingDependency = false;
    }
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
    {#if data.ganttStale}
      <div class="callout is-warn">
        <span role="alert">{t('ganttRefreshFailed')}</span>
        <button type="button" class="btn is-sm" aria-disabled={retrying} onclick={retry}>
          {t(retrying ? 'retrying' : 'retry')}
        </button>
      </div>
    {/if}
    {#key base}
      <BoardFilterBar
        bind:this={filterBar}
        {filter}
        {choices}
        {shown}
        total={tasks.length}
        subject={t('ganttTitle')}
        groupOptions={GANTT_GROUPS}
        extraFilter={{
          label: t('ganttHideDone', { done: t('done') }),
          checked: filter.hideDone,
          toggle: () => void changeFilter({ ...filter, hideDone: !filter.hideDone }),
        }}
        countAsRows
        showSprintTotals={false}
        onchange={(next) => void changeFilter(next)}
        onclear={() => void clearFilter()}
      />
    {/key}
    <div class="gantt-toolbar" data-sveltekit-reset="false">
      <!-- eslint-disable svelte/no-navigation-without-resolve -- 各リンクは resolve した経路に表示週のクエリだけを足す -->
      <div class="step-nav" role="group" aria-label={t('ganttPeriod')}>
        {#if previous}<a
            class="step-nav-btn is-previous"
            href={previous}
            aria-label={previousLabel}
            title={previousLabel}
          >
            <Icon name="chevron" />
          </a>{:else}
          <button
            class="step-nav-btn is-previous"
            type="button"
            disabled
            aria-label={previousLabel}
            title={previousLabel}
          >
            <Icon name="chevron" />
          </button>
        {/if}
        <button class="step-nav-btn" type="button" onclick={showToday}>{t('ganttToday')}</button>
        {#if next}<a class="step-nav-btn" href={next} aria-label={nextLabel} title={nextLabel}>
            <Icon name="chevron" />
          </a>{:else}
          <button class="step-nav-btn" type="button" disabled aria-label={nextLabel} title={nextLabel}>
            <Icon name="chevron" />
          </button>
        {/if}
      </div>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
      <div class="segmented" role="radiogroup" aria-label={t('ganttScale')}>
        {#each GANTT_SCALES as option (option)}
          <label>
            <input
              type="radio"
              name="gantt-scale"
              value={option}
              checked={scale === option}
              onchange={() => navigateChart(requested, option, true)}
            />
            <span>{t(scaleLabels[option])}</span>
          </label>
        {/each}
      </div>
      <span class="field-hint" role="status">{t('ganttRange', { start: window.from, end: window.to })}</span>
    </div>
    {#key base}
      <GanttChart
        bind:this={chart}
        {view}
        {allRows}
        {filter}
        {filteredTree}
        onClearFilter={() => void clearFilter(!isGanttFiltering(filter))}
        {edit}
        visibleWindow={window}
        {scale}
        href={chartHref(requested, scale)}
        onBarChange={data.workspace.closedAt === null && !data.ganttStale ? changeBar : undefined}
        savingBar={pendingBarSaves > 0}
        onDependencyChange={data.workspace.closedAt === null && !data.ganttStale ? changeDependency : undefined}
        {savingDependency}
      />
    {/key}
  </div>
{:else if data.workspace}
  <LoadFailed inShell />
{/if}
