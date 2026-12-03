<script lang="ts">
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import type { OutputOf } from '../../shared/operations/define.ts';
  import {
    hoursPerPoint,
    pointRateMonth,
    workspacePointRateList,
    workspacePointRateSet,
  } from '../../shared/operations/workspace/workspace-point-rate.ts';
  import { callOperation } from '../api.ts';
  import { isUnauthenticated, loginUrl } from '../login-redirect.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Setting from './Setting.svelte';

  let {
    slug,
    workspaceId,
    value,
    canWrite,
    ondirty,
    onreload,
    onstale,
  }: {
    slug: string;
    workspaceId: string;
    value: OutputOf<typeof workspacePointRateList> | null;
    canWrite: boolean;
    ondirty: (dirty: boolean) => void;
    onreload: () => Promise<void>;
    onstale: () => void;
  } = $props();

  const id = $props.id();
  let hours = $state<number>();
  let monthDraft = $state<string>();
  let saving = $state(false);
  let retrying = $state(false);
  let problem = $state<'hours' | 'month' | 'save' | null>(null);
  let status = $state('');
  let hoursField = $state<HTMLInputElement>();
  let monthField = $state<HTMLInputElement>();
  let retryButton = $state<HTMLButtonElement>();
  let sectionContent = $state<HTMLElement>();
  let alive = true;
  const month = $derived(monthDraft ?? value?.next_month ?? '');

  $effect(() => ondirty(canWrite && (hours !== undefined || monthDraft !== undefined || saving)));
  $effect(() => () => {
    alive = false;
    ondirty(false);
  });

  async function reload(): Promise<void> {
    if (retrying) return;
    retrying = true;
    try {
      await onreload();
    } finally {
      retrying = false;
    }
  }

  async function retry(): Promise<void> {
    await reload();
    if (value === null) {
      status = t('retryFailed');
      return;
    }
    status = '';
    await tick();
    sectionContent?.focus();
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!canWrite || value === null || saving) return;
    const validHours = hoursPerPoint.safeParse(hours);
    const validMonth = pointRateMonth.safeParse(month);
    status = '';
    if (!validHours.success) {
      problem = 'hours';
      hoursField?.focus();
      return;
    }
    if (!validMonth.success || validMonth.data < value.next_month) {
      problem = 'month';
      monthField?.focus();
      return;
    }

    problem = null;
    saving = true;
    try {
      const result = await callOperation(
        workspacePointRateSet,
        { workspace_id: workspaceId, effective_month: validMonth.data, hours_per_point: validHours.data },
        { slug },
      );
      if (!alive) return;
      if (isUnauthenticated(result)) {
        window.location.assign(loginUrl(page.url));
        return;
      }
      if (result.ok) {
        hours = undefined;
        monthDraft = undefined;
        status = t('pointRateSaved');
        await reload();
        if (value === null) {
          await tick();
          retryButton?.focus();
        }
        return;
      }
      if (result.status === 409 && result.error?.code === 'conflict') {
        const details = result.error?.details;
        if (
          typeof details === 'object' &&
          details !== null &&
          'reason' in details &&
          details.reason === 'point_rate_month_started'
        ) {
          problem = 'month';
          await reload();
          await tick();
          (value === null ? retryButton : monthField)?.focus();
          return;
        }
      }
      problem = 'save';
      if (result.error?.code === 'workspace_closed' || result.status === 403 || result.status === 404) onstale();
    } finally {
      saving = false;
    }
  }
</script>

<Setting title={t('pointRateTitle')} description={t('pointRateDescription')}>
  {#if value === null}
    <p class="field-error" role="alert">{t('pointRateLoadFailed')}</p>
    <div>
      <button class="btn is-sm" type="button" aria-disabled={retrying} bind:this={retryButton} onclick={retry}>
        {t('retry')}
      </button>
    </div>
    <p class="field-hint" role="status">{retrying ? t('retrying') : ''}</p>
  {:else}
    <p tabindex="-1" bind:this={sectionContent}>
      {value.current === null
        ? t('pointRateNoCurrent')
        : t('pointRateCurrent', { hours: value.current.hours_per_point })}
    </p>
    {#if canWrite}
      <form class="form" novalidate onsubmit={save}>
        <div class="form-row is-start">
          <div class="field" class:is-invalid={problem === 'hours'}>
            <label class="field-label" for="{id}-hours">{t('pointRateHours')}</label>
            <input
              class="input"
              id="{id}-hours"
              type="number"
              step="any"
              required
              readonly={saving}
              bind:this={hoursField}
              bind:value={hours}
              aria-invalid={problem === 'hours'}
              aria-describedby={problem === 'hours' ? `${id}-error` : undefined}
              oninput={() => {
                monthDraft ??= month;
                problem = null;
              }}
            />
          </div>
          <div class="field" class:is-invalid={problem === 'month'}>
            <label class="field-label" for="{id}-month">{t('pointRateMonth')}</label>
            <input
              class="input"
              id="{id}-month"
              type="month"
              min={value.next_month}
              value={month}
              required
              readonly={saving}
              bind:this={monthField}
              aria-invalid={problem === 'month'}
              aria-describedby={problem === 'month' ? `${id}-month-hint ${id}-error` : `${id}-month-hint`}
              oninput={(event) => {
                monthDraft = event.currentTarget.value;
                problem = null;
              }}
            />
            <p class="field-hint" id="{id}-month-hint">{t('pointRateMonthHint', { month: value.next_month })}</p>
          </div>
        </div>
        {#if problem !== null}
          <p class="field-error" id="{id}-error" role="alert">
            {problem === 'hours'
              ? t('pointRateHoursInvalid')
              : problem === 'month'
                ? t('pointRateMonthInvalid', { month: value.next_month })
                : t('pointRateSaveFailed')}
          </p>
        {/if}
        <div class="form-actions">
          <button class="btn is-primary" type="submit" aria-disabled={saving}>{t('pointRateSave')}</button>
        </div>
      </form>
    {/if}
    {#if value.history.length > 0}
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th scope="col">{t('pointRateMonth')}</th>
              <th scope="col" class="is-num">{t('pointRateHours')}</th>
            </tr>
          </thead>
          <tbody>
            {#each value.history as rate (rate.effective_month)}
              <tr>
                <td class="mono">
                  {rate.effective_month}
                  {#if rate.effective_month > value.current_month}
                    <span class="field-hint">{t('pointRateScheduled')}</span>
                  {/if}
                </td>
                <td class="is-num">{t('pointRateHoursValue', { hours: rate.hours_per_point })}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
  <p class="field-hint" class:visually-hidden={!saving && status === ''} role="status">
    {status || (saving ? t('pointRateSaving') : '')}
  </p>
</Setting>
