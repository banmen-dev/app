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
  import Icon from './Icon.svelte';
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
  let hours = $state<number | null>();
  let monthDraft = $state<string>();
  let monthEdited = $state(false);
  let kept = $state.raw<typeof value>(null);
  let saving = $state(false);
  let retrying = $state(false);
  let problem = $state<'hours' | 'month' | 'monthStarted' | 'save' | null>(null);
  let status = $state('');
  let retryFailed = $state(false);
  let hoursField = $state<HTMLInputElement>();
  let monthField = $state<HTMLInputElement>();
  let retryButton = $state<HTMLButtonElement>();
  let sectionContent = $state<HTMLElement>();
  let alive = true;
  const displayed = $derived(value ?? kept);
  const month = $derived(monthDraft ?? displayed?.next_month ?? '');
  const monthProblem = $derived(problem === 'month' || problem === 'monthStarted');
  const points = $derived(t('points'));

  $effect.pre(() => {
    if (value !== null) kept = value;
  });

  $effect(() =>
    ondirty(canWrite && (hours != null || (monthEdited && monthDraft !== displayed?.next_month) || saving)),
  );
  $effect(() => () => {
    alive = false;
    ondirty(false);
  });

  async function reload(): Promise<void> {
    if (retrying) return;
    retrying = true;
    retryFailed = false;
    try {
      await onreload();
    } finally {
      retrying = false;
    }
  }

  async function retry(): Promise<void> {
    await reload();
    if (value === null) {
      retryFailed = true;
      return;
    }
    await tick();
    sectionContent?.focus();
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!canWrite || value === null || saving) return;
    const previous = value;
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
        monthEdited = false;
        const saved = result.data;
        kept = {
          ...previous,
          history: [saved, ...previous.history.filter((rate) => rate.effective_month !== saved.effective_month)].sort(
            (left, right) => right.effective_month.localeCompare(left.effective_month),
          ),
        };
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
          problem = 'monthStarted';
          await reload();
          await tick();
          (value === null ? retryButton : monthField)?.focus();
          return;
        }
        await reload();
      }
      problem = 'save';
      if (result.error?.code === 'workspace_closed' || result.status === 403 || result.status === 404) onstale();
    } finally {
      saving = false;
    }
  }
</script>

<Setting
  title={t('pointRateTitle', { points })}
  description={t('pointRateDescription', { points, capacity: t('capacity') })}
>
  {#if value === null}
    <p class="field-error" role="alert">{t('pointRateLoadFailed')}</p>
    <div>
      <button class="btn is-sm" type="button" aria-disabled={retrying} bind:this={retryButton} onclick={retry}>
        {t('retry')}
      </button>
    </div>
    <p class="field-hint" role="status">{retrying ? t('retrying') : retryFailed ? t('retryFailed') : ''}</p>
  {/if}
  {#if displayed !== null}
    <p tabindex="-1" bind:this={sectionContent}>
      {displayed.current === null
        ? value === null
          ? t('pointRateStale')
          : t('pointRateNoCurrent')
        : t(value === null ? 'pointRateLastKnown' : 'pointRateCurrent', {
            points,
            hours: displayed.current.hours_per_point,
          })}
    </p>
    {#if canWrite}
      <form class="form" novalidate onsubmit={save}>
        <div class="form-row is-start">
          <div class="field" class:is-invalid={problem === 'hours'}>
            <label class="field-label" for="{id}-hours">{t('pointRateHours', { points })}</label>
            <input
              class="input"
              id="{id}-hours"
              type="number"
              step="any"
              required
              readonly={saving || value === null}
              bind:this={hoursField}
              bind:value={hours}
              aria-invalid={problem === 'hours'}
              aria-describedby={problem === 'hours' ? `${id}-error` : undefined}
              oninput={() => {
                if (hoursField?.value === '' && !monthEdited) monthDraft = undefined;
                else monthDraft ??= month;
                problem = null;
                status = '';
              }}
            />
          </div>
          <div class="field" class:is-invalid={monthProblem}>
            <label class="field-label" for="{id}-month">{t('pointRateMonth')}</label>
            <input
              class="input"
              id="{id}-month"
              type="month"
              min={displayed.next_month}
              value={month}
              required
              readonly={saving || value === null}
              bind:this={monthField}
              aria-invalid={monthProblem}
              aria-describedby={monthProblem ? `${id}-month-hint ${id}-error` : `${id}-month-hint`}
              oninput={(event) => {
                monthEdited = true;
                monthDraft = event.currentTarget.value;
                problem = null;
                status = '';
              }}
            />
            <p class="field-hint" id="{id}-month-hint">{t('pointRateMonthHint', { month: displayed.next_month })}</p>
          </div>
        </div>
        {#if problem !== null && problem !== 'save'}
          <p class="field-error" id="{id}-error" role="alert">
            <Icon name="alert" />
            {problem === 'hours'
              ? t('pointRateHoursInvalid')
              : problem === 'month'
                ? t('pointRateMonthInvalid', { month: displayed.next_month })
                : t('pointRateMonthStarted', { month: displayed.next_month })}
          </p>
        {/if}
        <div class="form-actions">
          <button class="btn is-primary" type="submit" aria-disabled={saving || value === null}>
            {t('pointRateSave')}
          </button>
        </div>
      </form>
    {/if}
    {#if problem === 'save'}
      <p class="field-error" role="alert"><Icon name="alert" />{t('pointRateSaveFailed')}</p>
    {/if}
    <p class="field-hint" class:visually-hidden={!saving && status === ''} role="status">
      {status || (saving ? t('pointRateSaving') : '')}
    </p>
    {#if displayed.history.length > 0}
      {#if value === null && displayed.current !== null}
        <p class="field-hint">{t('pointRateStale')}</p>
      {/if}
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th scope="col">{t('pointRateHistoryMonth')}</th>
              <th scope="col" class="is-num">{t('pointRateHours', { points })}</th>
            </tr>
          </thead>
          <tbody>
            {#each displayed.history as rate (rate.effective_month)}
              <tr>
                <td class="mono">
                  {rate.effective_month}
                  {#if value !== null && rate.effective_month > displayed.current_month}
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
</Setting>
