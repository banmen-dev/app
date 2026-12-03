<script lang="ts">
  import { page } from '$app/state';
  import { onDestroy, tick, untrack } from 'svelte';
  import type { OutputOf } from '../../shared/operations/define.ts';
  import {
    capacityOverrideDelete,
    capacityOverrideSet,
    capacityPeriodUpdate,
    capacitySettings,
    capacitySettingsUpdate,
  } from '../../shared/operations/organization/index.ts';
  import type { DictionaryKey } from '../../shared/vocabulary.ts';
  import { callOperation, type ApiResult } from '../api.ts';
  import { isUnauthenticated, loginUrl } from '../login-redirect.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Setting from './Setting.svelte';

  type Settings = OutputOf<typeof capacitySettings>;
  type Form = 'daily' | 'period' | 'override';
  type Section = Form | 'more';
  let { slug, initial }: { slug: string; initial: Settings | null } = $props();

  const id = $props.id();
  const days = ['weekday0', 'weekday1', 'weekday2', 'weekday3', 'weekday4', 'weekday5', 'weekday6'] as const;
  let settings = $state(untrack(() => initial));
  let hours = $state<number | undefined>(untrack(() => initial?.next.daily_hours));
  let tolerance = $state<number | undefined>(untrack(() => initial?.next.tolerance_percent));
  let weekdays = $state(untrack(() => initial?.next.working_weekdays ?? 0));
  let start = $state(untrack(() => initial?.work_start_on ?? ''));
  let end = $state(untrack(() => initial?.work_end_on ?? ''));
  let month = $state(untrack(() => initial?.current_month ?? ''));
  let overrideHours = $state<number | undefined>(undefined);
  let dailyHoursInput: HTMLInputElement | undefined = $state();
  let monthInput: HTMLInputElement | undefined = $state();
  let busy = $state<Section | 'read' | null>(null);
  let readAllOverrides = $state(false);
  let feedback = $state<{ section: Section; error?: DictionaryKey; status?: DictionaryKey } | null>(null);
  let active = true;
  onDestroy(() => (active = false));

  function dayNames(mask: number): string {
    return days
      .filter((_, index) => mask & (1 << index))
      .map((key) => t(key))
      .join('・');
  }

  function needsLogin(result: ApiResult<unknown>): boolean {
    if (!isUnauthenticated(result)) return false;
    window.location.assign(loginUrl(page.url));
    return true;
  }

  async function reload(event: MouseEvent): Promise<void> {
    if (busy !== null) return;
    const trigger = event.currentTarget;
    busy = 'read';
    const result = await callOperation(capacitySettings, {}, { slug });
    busy = null;
    if (!active || needsLogin(result)) return;
    if (!result.ok) {
      feedback = { section: feedback?.section ?? 'daily', error: 'meCapacityReadFailed' };
      return;
    }
    const restoreFocus = document.activeElement === trigger;
    const data = result.data;
    settings = data;
    hours = data.next.daily_hours;
    tolerance = data.next.tolerance_percent;
    weekdays = data.next.working_weekdays;
    start = data.work_start_on ?? '';
    end = data.work_end_on ?? '';
    month = data.current_month;
    overrideHours = undefined;
    readAllOverrides = false;
    feedback = null;
    if (restoreFocus) {
      await tick();
      if (active && document.activeElement === document.body) dailyHoursInput?.focus();
    }
  }

  function mergeOverrides(rows: Settings['overrides']): void {
    if (settings === null) return;
    const byMonth = new Map([...settings.overrides, ...rows].map((row) => [row.month, row]));
    settings.overrides = Array.from(byMonth.values()).sort((a, b) => b.month.localeCompare(a.month));
  }

  async function loadMoreOverrides(): Promise<void> {
    const before = settings?.next_overrides_before;
    if (busy !== null || before === undefined) return;
    busy = 'more';
    feedback = null;
    const result = await callOperation(capacitySettings, { overrides_before: before }, { slug });
    busy = null;
    if (!active || needsLogin(result) || settings === null) return;
    if (!result.ok) {
      feedback = { section: 'more', error: 'historyMoreFailed' };
      return;
    }
    mergeOverrides(result.data.overrides);
    settings.next_overrides_before = result.data.next_overrides_before;
    readAllOverrides = result.data.next_overrides_before === undefined;
    if (!readAllOverrides) feedback = { section: 'more', status: 'meCapacityMoreLoaded' };
  }

  async function write<T>(
    section: Form,
    operation: () => Promise<ApiResult<T>>,
    apply: (data: T) => void,
    status: DictionaryKey = 'meCapacitySaved',
  ): Promise<void> {
    if (busy !== null) return;
    const focused = document.activeElement;
    busy = section;
    feedback = null;
    const result = await operation();
    busy = null;
    if (!active || needsLogin(result)) return;
    if (!result.ok) {
      feedback = {
        section,
        error: result.status === 409 ? 'meCapacityMonthChanged' : 'meCapacityWriteFailed',
      };
    } else {
      apply(result.data);
      feedback = { section, status };
    }
    // 入力欄から Enter で保存すると、送信中に欄が無効になってフォーカスが外れる。
    if (focused instanceof HTMLInputElement) {
      await tick();
      if (active && focused.isConnected && document.activeElement === document.body) focused.focus();
    }
  }

  function saveDaily(event: SubmitEvent): void {
    event.preventDefault();
    if (busy !== null || settings === null || hours === undefined || tolerance === undefined) return;
    if (weekdays === 0) {
      feedback = { section: 'daily', error: 'meCapacitySelectDay' };
      return;
    }
    const input = {
      daily_hours: hours,
      tolerance_percent: tolerance,
      working_weekdays: weekdays,
      effective_month: settings.next_month,
    };
    void write(
      'daily',
      () => callOperation(capacitySettingsUpdate, input, { slug }),
      (row) => {
        if (settings === null) return;
        settings.next = row;
        settings.history = [row, ...settings.history.filter((item) => item.effective_month !== row.effective_month)];
      },
    );
  }

  function savePeriod(event: SubmitEvent): void {
    event.preventDefault();
    if (busy !== null) return;
    if (start && end && start > end) {
      feedback = { section: 'period', error: 'meCapacityDateOrder' };
      return;
    }
    void write(
      'period',
      () => callOperation(capacityPeriodUpdate, { work_start_on: start || null, work_end_on: end || null }, { slug }),
      (period) => {
        start = period.work_start_on ?? '';
        end = period.work_end_on ?? '';
      },
    );
  }

  function saveOverride(event: SubmitEvent): void {
    event.preventDefault();
    if (busy !== null || settings === null || overrideHours === undefined) return;
    if (month < settings.current_month) {
      feedback = { section: 'override', error: 'meCapacityOverridePast' };
      return;
    }
    const input = { month, hours: overrideHours };
    void write(
      'override',
      () => callOperation(capacityOverrideSet, input, { slug }),
      (row) => mergeOverrides([row]),
    );
  }

  function removeOverride(month: string, event: MouseEvent): void {
    const trigger = event.currentTarget;
    void write(
      'override',
      () => callOperation(capacityOverrideDelete, { month }, { slug }),
      (row) => {
        if (settings === null) return;
        const restoreFocus = document.activeElement === trigger;
        settings.overrides = settings.overrides.filter((item) => item.month !== row.month);
        if (restoreFocus) {
          void tick().then(() => {
            if (active && document.activeElement === document.body) monthInput?.focus();
          });
        }
      },
      'meCapacityOverrideRemoved',
    );
  }
</script>

{#snippet result(section: Section)}
  <div>
    <div role="alert" id="{id}-{section}-error">
      {#if feedback?.section === section && feedback.error}
        <p class="field-error">{t(feedback.error)}</p>
        {#if feedback.error === 'meCapacityMonthChanged' || feedback.error === 'meCapacityReadFailed'}
          <button class="btn" type="button" aria-disabled={busy !== null} onclick={reload}>
            {t('meCapacityReload')}
          </button>
        {/if}
      {/if}
    </div>
    <div role="status">
      {#if busy === section && section !== 'more'}
        {t('meCapacitySaving')}
      {:else if (busy === 'read' && feedback?.section === section) || (busy === 'more' && section === 'more')}
        {t('meCapacityReading')}
      {:else if section === 'more' && readAllOverrides}
        {t('meCapacityNoMore')}
      {:else if feedback?.section === section && feedback.status}
        {t(feedback.status)}
      {/if}
    </div>
  </div>
{/snippet}

<Setting title={t('meCapacityTitle')} description={t('meCapacityDesc')}>
  {#if settings === null}
    <div class="callout is-danger">
      <p role="alert">{t('meCapacityReadFailed')}</p>
      <button class="btn" type="button" aria-disabled={busy !== null} onclick={reload}>{t('retry')}</button>
      <span role="status">{busy === 'read' ? t('meCapacityReading') : ''}</span>
    </div>
  {:else}
    <p class="action-note">
      {t('meCapacityCurrent', {
        month: settings.current_month,
        hours: settings.current.daily_hours,
        percent: settings.current.tolerance_percent,
        weekdays: dayNames(settings.current.working_weekdays),
      })}
    </p>
    <form class="form" aria-label={t('meCapacityTitle')} onsubmit={saveDaily}>
      <fieldset class="form-fields" disabled={busy !== null}>
        <div class="form-row">
          <label class="field">
            <span class="field-label">{t('meCapacityDailyHours')}</span>
            <input
              class="input"
              type="number"
              min="0"
              max="24"
              step="any"
              required
              bind:this={dailyHoursInput}
              bind:value={hours}
            />
          </label>
          <label class="field">
            <span class="field-label">{t('meCapacityTolerance')}</span>
            <input class="input" type="number" min="0" max="100" step="any" required bind:value={tolerance} />
          </label>
          <label class="field">
            <span class="field-label">{t('meCapacityEffectiveMonth')}</span>
            <input class="input" type="text" value={settings.next_month} readonly />
          </label>
        </div>
        <div class="field">
          <span class="field-label" id="{id}-weekdays">{t('meCapacityWeekdays')}</span>
          <div
            class="weekdays"
            role="group"
            aria-labelledby="{id}-weekdays"
            aria-describedby={feedback?.error === 'meCapacitySelectDay' ? `${id}-daily-error` : undefined}
          >
            {#each days as day, index (day)}
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(weekdays & (1 << index))}
                  aria-label={t('meCapacityWeekday', { day: t(day) })}
                  onchange={() => (weekdays ^= 1 << index)}
                />
                <span>{t(day)}</span>
              </label>
            {/each}
          </div>
        </div>
      </fieldset>
      <div class="form-actions">
        <button class="btn is-primary" type="submit" aria-disabled={busy !== null}>{t('meCapacitySave')}</button>
        {@render result('daily')}
      </div>
    </form>
    {#if settings.history.length > 0}
      <div class="table-wrap">
        <table class="table is-stacked" aria-label={t('meCapacityHistory')}>
          <thead>
            <tr>
              <th scope="col">{t('meCapacityHistoryMonth')}</th>
              <th scope="col" class="is-num">{t('meCapacityDailyHours')}</th>
              <th scope="col" class="is-num">{t('meCapacityTolerance')}</th>
              <th scope="col">{t('meCapacityWeekdays')}</th>
            </tr>
          </thead>
          <tbody>
            {#each settings.history as row (row.effective_month)}
              <tr>
                <td class="mono" data-label={t('meCapacityHistoryMonth')}>{row.effective_month}</td>
                <td class="is-num" data-label={t('meCapacityDailyHours')}>
                  {t('meCapacityHours', { hours: row.daily_hours })}
                </td>
                <td class="is-num" data-label={t('meCapacityTolerance')}>
                  {t('meCapacityPercent', { percent: row.tolerance_percent })}
                </td>
                <td data-label={t('meCapacityWeekdays')}>{dayNames(row.working_weekdays)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</Setting>

{#if settings !== null}
  <Setting title={t('meCapacityPeriodTitle')} description={t('meCapacityPeriodDesc')}>
    <form class="form" aria-label={t('meCapacityPeriodTitle')} onsubmit={savePeriod}>
      <fieldset class="form-fields" disabled={busy !== null}>
        <div class="form-row">
          <label class="field">
            <span class="field-label">{t('meCapacityStart')}</span>
            <input class="input" type="date" min="0001-01-01" max="9999-12-31" bind:value={start} />
          </label>
          <label class="field">
            <span class="field-label">{t('meCapacityEnd')}</span>
            <input
              class="input"
              type="date"
              min="0001-01-01"
              max="9999-12-31"
              aria-invalid={feedback?.error === 'meCapacityDateOrder' || undefined}
              aria-describedby={feedback?.error === 'meCapacityDateOrder' ? `${id}-period-error` : undefined}
              bind:value={end}
            />
          </label>
        </div>
      </fieldset>
      <div class="form-actions">
        <button class="btn is-primary" type="submit" aria-disabled={busy !== null}>{t('meCapacitySave')}</button>
        {@render result('period')}
      </div>
    </form>
  </Setting>

  <Setting title={t('meCapacityOverrideTitle')} description={t('meCapacityOverrideDesc')}>
    {#if settings.overrides.length > 0}
      <ul class="party-list" role="list">
        {#each settings.overrides as row (row.month)}
          <li>
            <span class="mono">{row.month}</span>
            <span class="party-list-text">{t('meCapacityHours', { hours: row.hours })}</span>
            {#if row.month >= settings.current_month}
              <button
                class="btn is-quiet is-danger party-list-end"
                type="button"
                aria-disabled={busy !== null}
                aria-label={t('meCapacityOverrideRemoveLabel', { month: row.month })}
                onclick={(event) => removeOverride(row.month, event)}
              >
                {t('meCapacityOverrideRemove')}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if settings.next_overrides_before !== undefined || readAllOverrides}
      <div class="form-actions">
        <button class="btn" type="button" aria-disabled={busy !== null || readAllOverrides} onclick={loadMoreOverrides}>
          {t('historyMore')}
        </button>
        {@render result('more')}
      </div>
    {/if}
    <form class="form" aria-label={t('meCapacityOverrideTitle')} onsubmit={saveOverride}>
      <fieldset class="form-fields" disabled={busy !== null}>
        <div class="form-row">
          <label class="field">
            <span class="field-label">{t('meCapacityOverrideMonth')}</span>
            <input
              class="input"
              type="month"
              min={settings.current_month}
              max="9999-12"
              pattern="[0-9]{4}-(0[1-9]|1[0-2])"
              placeholder="YYYY-MM"
              required
              bind:this={monthInput}
              bind:value={month}
            />
          </label>
          <label class="field">
            <span class="field-label">{t('meCapacityOverrideHours')}</span>
            <input class="input" type="number" min="0" step="any" required bind:value={overrideHours} />
          </label>
        </div>
      </fieldset>
      <div class="form-actions">
        <button class="btn is-primary" type="submit" aria-disabled={busy !== null}>
          {t('meCapacityOverrideSave')}
        </button>
        {@render result('override')}
      </div>
    </form>
  </Setting>
{/if}
