<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { tick } from 'svelte';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import MyGanttChart from '../../../lib/components/MyGanttChart.svelte';
  import { callOperation, type ApiResult } from '../../../lib/api.ts';
  import Icon from '../../../lib/components/Icon.svelte';
  import EmptyState from '../../../lib/components/EmptyState.svelte';
  import TaskDrawer from '../../../lib/components/TaskDrawer.svelte';
  import type { OutputOf } from '../../../shared/operations/define.ts';
  import { workspaceInfo } from '../../../shared/operations/workspace/index.ts';
  import {
    drawerState,
    clearOverlayHandoff,
    markOverlayHandoff,
    openTaskTab,
    setTaskOpenMode,
    taskPageHref,
    type TaskOpenMode,
  } from '../../../lib/drawer.svelte.ts';
  import { onTaskAttributeSaved } from '../../../lib/task-attributes.svelte.ts';
  import { focusToastAction, resumeToast } from '../../../lib/toast.svelte.ts';
  import { openWorkspaces } from '../../../lib/home-workspaces.ts';
  import { focusPageHeading } from '../../../lib/focus-heading.ts';
  import { invalidateAfterNavigation } from '../../../lib/navigation-settled.ts';
  import LoadFailed from '../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../lib/components/PageHead.svelte';
  import { GANTT_SCALES, ganttWindow, shiftGanttAnchor, type GanttScale } from '../../../lib/gantt-display.ts';
  import { t } from '../../../lib/vocabulary.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let chart = $state<ReturnType<typeof MyGanttChart>>();
  const slug = $derived(data.slug);
  const firstWorkspace = $derived(openWorkspaces(data.organization?.workspaces ?? [])[0]);
  const base = $derived(resolve('/[slug]/gantt', { slug }));
  const scaleLabels = { day: 'ganttScaleDay', week: 'ganttScaleWeek', month: 'ganttScaleMonth' } as const;

  const taskId = $derived(page.url.searchParams.get('task'));
  const selectedWorkspace = $derived(
    data.gantt?.view.workspaces.find(({ tasks }) => tasks.some(({ id }) => id === taskId)),
  );
  const selectedWorkspaceId = $derived(selectedWorkspace?.id);
  let openedTask = $state<{ slug: string; taskId: string; workspaceId: string }>();
  $effect(() => {
    if (taskId === null) openedTask = undefined;
    else if (selectedWorkspaceId) openedTask = { slug, taskId, workspaceId: selectedWorkspaceId };
  });
  // 担当の変更などで一覧の行が外れても、開いている引き出しは閉じるまで保つ。
  const workspaceId = $derived(
    selectedWorkspaceId ??
      (openedTask?.slug === slug && openedTask.taskId === taskId ? openedTask.workspaceId : undefined),
  );
  const overlayMode = $derived(drawerState.mode === 'center' ? 'center' : 'side');
  let workspaceReadRevision = $state(0);
  let workspaceRead = $state.raw<{
    slug: string;
    id: string;
    result: ApiResult<OutputOf<typeof workspaceInfo>>;
  }>();
  const workspaceResult = $derived(
    workspaceRead?.slug === slug && workspaceRead.id === workspaceId ? workspaceRead.result : undefined,
  );
  $effect(() => {
    const id = workspaceId;
    const activeSlug = slug;
    void workspaceReadRevision;
    if (id === undefined) {
      workspaceRead = undefined;
      return;
    }

    let current = true;
    void callOperation(workspaceInfo, { workspace_id: id }, { slug: activeSlug }).then((result) => {
      if (!current) return;
      // 読み直しの間や一時的な通信の失敗では、編集中の引き出しを保つ。
      const temporary = !result.ok && (result.status === 0 || result.status >= 500);
      if (temporary && workspaceRead?.slug === activeSlug && workspaceRead.id === id && workspaceRead.result.ok) return;
      workspaceRead = { slug: activeSlug, id, result };
    });
    return () => {
      current = false;
    };
  });
  $effect(() => {
    const activeSlug = slug;
    return onTaskAttributeSaved((saved) => {
      if (saved.slug === activeSlug) void invalidateAfterNavigation(['app:backlog-tree'], () => slug === activeSlug);
    });
  });

  let previousTask: string | null = null;
  $effect(() => {
    const previous = previousTask;
    previousTask = taskId;
    if (previous === null || taskId !== null || page.route.id !== '/[slug]/gantt') return;
    void tick().then(() => {
      const row = document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(previous)}"]`);
      if (row) row.focus();
      else focusPageHeading();
    });
  });

  function closeTask() {
    const query = new SvelteURLSearchParams(page.url.search);
    query.delete('task');
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- base は resolve 済みの経路
    return goto(query.size === 0 ? base : `${base}?${query}`, { reset: false, replace: true });
  }

  function reload() {
    return invalidateAfterNavigation(['app:backlog-tree']);
  }

  let retrying = $state(false);
  async function retry() {
    if (retrying) return;
    retrying = true;
    try {
      await reload();
    } finally {
      retrying = false;
    }
  }

  async function removed(toastId: number | null) {
    let focused = false;
    try {
      await closeTask();
      await reload();
      if (toastId !== null && (document.activeElement === document.body || document.activeElement?.matches('h1'))) {
        focused = await focusToastAction(toastId);
      }
    } finally {
      if (toastId !== null && !focused) resumeToast(toastId);
    }
  }

  function changeMode(mode: TaskOpenMode): boolean {
    if (!taskId || !workspaceId) return false;
    const href = taskPageHref(data.slug, workspaceId, taskId);
    if (mode === 'tab' && !openTaskTab(href)) return false;
    setTaskOpenMode(mode);
    if (mode === 'tab') void closeTask();
    if (mode === 'page') {
      markOverlayHandoff();
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- taskPageHref はタスク詳細の経路を組み立てる
      void goto(href, { replace: true }).finally(() => {
        if (!page.params.taskId) clearOverlayHandoff();
      });
    }
    return true;
  }

  function chartHref(anchor: string | null, scale: GanttScale, selectScale = false) {
    // 現在の URL を変更せず、表示用のクエリだけを組み立てる。
    const query = new SvelteURLSearchParams(page.url.search);
    query.delete('task');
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

  async function showToday() {
    if (data.gantt && page.url.searchParams.has('week')) {
      await navigateChart(null, data.gantt.scale);
    }
    chart?.scrollToAnchor();
  }

  function shiftHref(delta: -1 | 1) {
    if (data.gantt === null) return null;
    const { window, scale } = data.gantt;
    const anchor = shiftGanttAnchor(window.anchor, scale, delta);
    return anchor && ganttWindow(anchor, 1, scale) ? chartHref(anchor, scale) : null;
  }
</script>

<svelte:head>
  {#if data.organization && data.gantt}
    <title>{t('pageTitle', { page: t('myGanttTitle'), app: t('appName') })}</title>
  {/if}
</svelte:head>

{#if data.organization && data.gantt}
  {@const { view, today, window, scale, requested } = data.gantt}
  {@const previous = shiftHref(-1)}
  {@const next = shiftHref(1)}
  {@const previousLabel = t(scale === 'month' ? 'ganttPreviousMonth' : 'ganttPrevious')}
  {@const nextLabel = t(scale === 'month' ? 'ganttNextMonth' : 'ganttNext')}
  <PageHead title={t('myGanttTitle')} narrowEyebrow={data.organization.organization.name} focusable />
  {#if data.ganttStale}
    <div class="callout is-warn">
      <span role="alert">{t('ganttRefreshFailed')}</span>
      <button type="button" class="btn is-sm" aria-disabled={retrying} onclick={retry}>
        {t(retrying ? 'retrying' : 'retry')}
      </button>
    </div>
  {/if}
  {#if !view.has_tasks}
    {#snippet openBacklog()}
      {#if firstWorkspace}
        <a class="btn is-sm" href={resolve('/[slug]/w/[id]', { slug, id: firstWorkspace.id })}>
          {t('todayEmptyAction', { backlog: t('backlog') })}
        </a>
      {/if}
    {/snippet}
    <EmptyState
      icon="calendar"
      title={t('myGanttEmpty', { task: t('task') })}
      text={t('myGanttEmptyText', { workspace: t('workspace'), task: t('task') })}
      actions={firstWorkspace ? openBacklog : undefined}
    />
  {:else}
    <div>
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
        <MyGanttChart bind:this={chart} {view} {today} {window} {scale} href={chartHref(requested, scale)} />
      {/key}
    </div>
  {/if}
{:else if data.organization}
  <LoadFailed inShell />
{/if}

{#if data.organization && taskId && workspaceId && workspaceResult}
  {#key `${slug}/${workspaceId}/${taskId}/${overlayMode}`}
    {#if workspaceResult.ok}
      <TaskDrawer
        {taskId}
        {workspaceId}
        {slug}
        currentUserId={data.organization.me.id}
        canWrite={workspaceResult.data.closed_at === null}
        workspaceClosed={workspaceResult.data.closed_at !== null}
        definitionOfDone={workspaceResult.data.definition_of_done_md}
        mode={overlayMode}
        onmode={changeMode}
        onclose={() => void closeTask()}
        onchanged={() => void reload()}
        onstale={() => {
          workspaceReadRevision++;
          void reload();
        }}
        onremoved={removed}
        onconverted={async () => {
          await closeTask();
          await reload();
        }}
        onredirect={async () => {
          await closeTask();
          await reload();
        }}
      />
    {:else}
      <div class="callout is-danger" role="alert">
        <Icon name="alert" />
        {t('taskDrawerLoadFailed', { task: t('task') })}
        <button class="btn is-sm" type="button" onclick={() => workspaceReadRevision++}>{t('retry')}</button>
        <button class="btn is-sm" type="button" onclick={closeTask}>{t('close')}</button>
      </div>
    {/if}
  {/key}
{/if}
