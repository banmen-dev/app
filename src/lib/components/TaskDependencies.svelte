<script lang="ts">
  import { tick } from 'svelte';
  import { backlogQueryProblem } from '../../shared/backlog-filter.ts';
  import {
    taskDependencyAdd,
    taskDependencyCandidates,
    taskDependencyRemove,
    type TaskDependencies,
  } from '../../shared/operations/task/task-dependency.ts';
  import { callOperation } from '../api.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Dialog from './Dialog.svelte';
  import Icon from './Icon.svelte';

  let {
    slug,
    workspaceId,
    taskId,
    dependencies,
    writable,
    onrefresh,
    onstale,
  }: {
    slug: string;
    workspaceId: string;
    taskId: string;
    dependencies: TaskDependencies;
    writable: boolean;
    onrefresh: () => Promise<boolean>;
    onstale: () => void;
  } = $props();

  const ids = $props.id();
  let dialog: ReturnType<typeof Dialog>;
  let picker = $state<HTMLButtonElement>();
  let open = $state(false);
  let busy = $state(false);
  let loading = $state(false);
  let searchVersion = 0;
  let query = $state('');
  let choice = $state('');
  let candidates = $state<TaskDependencies['prerequisites']>([]);
  let submittedQuery = '';
  let next = $state<string | null>(null);
  const candidatesByTitle = $derived(Map.groupBy(candidates, (candidate) => candidate.title));
  let searchError = $state('');
  let invalidQuery = $state(false);
  let pickerError = $state('');
  let sectionError = $state('');

  function show(trigger: HTMLElement): void {
    query = '';
    pickerError = '';
    dialog.show(trigger);
    void search();
  }

  async function search(before?: string): Promise<void> {
    if (busy) return;
    const version = ++searchVersion;
    if (before === undefined) {
      submittedQuery = query.trim();
      choice = '';
      candidates = [];
      next = null;
    }
    const problem = backlogQueryProblem(submittedQuery);
    pickerError = '';
    invalidQuery = problem !== null;
    searchError = problem === null ? '' : t('taskDependencyQueryInvalid');
    if (problem !== null) {
      loading = false;
      return;
    }

    loading = true;
    const result = await callOperation(
      taskDependencyCandidates,
      { workspace_id: workspaceId, task_id: taskId, query: submittedQuery, before },
      { slug },
    );
    if (version !== searchVersion || !open) return;
    loading = false;
    if (result.ok) {
      candidates = [...candidates, ...result.data.tasks];
      next = result.data.next;
    } else {
      searchError = t('taskDependencySearchFailed');
    }
  }

  function reasonOf(details: unknown): string {
    const reason = details && typeof details === 'object' && 'reason' in details ? details.reason : null;
    switch (reason) {
      case 'cycle':
        return t('taskDependencyCycle');
      case 'self':
        return t('taskDependencySelf');
      case 'limit':
        return t('taskDependencyLimit');
      default:
        return t('taskDependencySaveFailed');
    }
  }

  async function change(add: boolean, waitingId: string, prerequisiteId: string, trigger?: HTMLElement): Promise<void> {
    if (!writable || busy) return;
    busy = true;
    sectionError = '';
    pickerError = '';
    const result = await callOperation(
      add ? taskDependencyAdd : taskDependencyRemove,
      { workspace_id: workspaceId, task_id: waitingId, prerequisite_task_id: prerequisiteId },
      { slug },
    );
    if (!result.ok) {
      const message = result.status === 404 ? t('taskDependencyGone') : reasonOf(result.error?.details);
      if (add) pickerError = message;
      else sectionError = message;
      if (result.error?.code === 'workspace_closed') onstale();
      if (result.status === 404) await onrefresh();
      busy = false;
      return;
    }

    const returnFocus = trigger !== undefined && document.activeElement === trigger;
    if (!(await onrefresh())) sectionError = t('taskDependencyRefreshFailed');
    busy = false;
    if (add) open = false;
    await tick();
    if (returnFocus && document.activeElement === document.body) picker?.focus();
  }

  async function retry(): Promise<void> {
    if (busy) return;
    busy = true;
    if (await onrefresh()) sectionError = '';
    busy = false;
  }
</script>

<section aria-label={t('taskDependencies')}>
  <h3 class="section-title">{t('taskDependencies')}</h3>
  {#each [{ label: t('taskDependencyPrerequisites'), tasks: dependencies.prerequisites, prerequisite: true }, { label: t('taskDependencyDependents'), tasks: dependencies.dependents, prerequisite: false }] as group (group.label)}
    <h4 class="field-label">{group.label}</h4>
    {#if group.tasks.length === 0}
      <p class="props-note">{t('taskDependencyNone')}</p>
    {:else}
      <ul class="party-list">
        {#each group.tasks as item (item.id)}
          {@const removeLabel = t('taskDependencyRemoveLabel', { title: item.title, relation: group.label })}
          <li>
            <span class="party-list-text">{item.title}</span>
            <span class="chip" class:is-done={item.completed_at !== null}>
              {item.completed_at === null ? t('taskDependencyIncomplete') : t('done')}
            </span>
            {#if writable}
              <button
                class="icon-btn party-list-end"
                type="button"
                aria-disabled={busy}
                aria-label={removeLabel}
                title={removeLabel}
                onclick={(event) =>
                  void change(
                    false,
                    group.prerequisite ? taskId : item.id,
                    group.prerequisite ? item.id : taskId,
                    event.currentTarget,
                  )}
              >
                <Icon name="x" />
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
  {#if writable}
    <button
      class="btn is-sm"
      type="button"
      bind:this={picker}
      aria-disabled={busy}
      onclick={(event) => {
        if (!busy) show(event.currentTarget);
      }}
    >
      {t('taskDependencyChoose')}
    </button>
  {/if}
  {#if sectionError}
    <p class="field-error" role="alert">{sectionError}</p>
    <button class="btn is-quiet is-sm" type="button" aria-disabled={busy} onclick={retry}>{t('retry')}</button>
  {/if}
</section>

<Dialog bind:this={dialog} bind:open dismissible={!busy} title={t('taskDependencyChoose')}>
  <form
    class="form"
    onsubmit={(event) => {
      event.preventDefault();
      void search();
    }}
  >
    <div class="field">
      <label class="field-label" for={`${ids}-query`}>{t('taskDependencySearch')}</label>
      <input
        class="input"
        id={`${ids}-query`}
        type="search"
        bind:value={query}
        disabled={busy}
        aria-invalid={invalidQuery}
        aria-describedby={searchError ? `${ids}-error` : undefined}
        oninput={() => {
          if (invalidQuery) {
            invalidQuery = false;
            searchError = '';
          }
        }}
      />
    </div>
    <div class="form-actions">
      <button class="btn is-sm" type="submit" disabled={busy}>{t('taskDependencySearchButton')}</button>
    </div>
  </form>
  {#if searchError}
    <p class="field-error" id={`${ids}-error`} role="alert">{searchError}</p>
  {:else if loading}
    <p class="props-note" role="status">{t('loading')}</p>
  {:else if candidates.length === 0}
    <p class="props-note" role="status">{t('taskDependencyNoCandidates')}</p>
  {/if}
  {#if candidates.length > 0}
    <div class="field">
      <label class="field-label" for={`${ids}-candidate`}>{t('taskDependencyCandidate')}</label>
      <select
        class="select"
        id={`${ids}-candidate`}
        bind:value={choice}
        onchange={() => (pickerError = '')}
        disabled={busy}
        aria-describedby={pickerError ? `${ids}-choice-error` : undefined}
      >
        <option value="">{t('taskDependencySelect')}</option>
        {#each candidates as candidate (candidate.id)}
          <option value={candidate.id}>
            {t('taskDependencyOption', {
              title:
                (candidatesByTitle.get(candidate.title)?.length ?? 0) > 1
                  ? t('taskDependencyDuplicateTitle', { title: candidate.title, id: candidate.id.slice(-8) })
                  : candidate.title,
              status: candidate.completed_at === null ? t('taskDependencyIncomplete') : t('done'),
            })}
          </option>
        {/each}
      </select>
    </div>
  {/if}
  {#if next !== null}
    <button
      class="btn"
      type="button"
      aria-disabled={busy || loading}
      onclick={() => {
        if (next !== null && !loading) void search(next);
      }}
    >
      {t('taskDependencyMore')}
    </button>
  {/if}
  {#if pickerError}
    <p class="field-error" id={`${ids}-choice-error`} role="alert">{pickerError}</p>
  {/if}
  {#snippet footer(close)}
    <button class="btn is-quiet" type="button" onclick={close} disabled={busy}>{t('cancel')}</button>
    <button
      class="btn is-primary"
      type="button"
      aria-disabled={!choice || busy || loading}
      onclick={() => {
        if (choice && !loading) void change(true, taskId, choice);
      }}
    >
      {t('taskDependencyAdd')}
    </button>
  {/snippet}
</Dialog>
