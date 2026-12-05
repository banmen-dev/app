<script lang="ts">
  import { page } from '$app/state';
  import { onDestroy, tick, untrack } from 'svelte';
  import type { OutputOf } from '../../shared/operations/define.ts';
  import { userTimeOffDelete, userTimeOffList, userTimeOffSet } from '../../shared/operations/organization/index.ts';
  import type { DictionaryKey } from '../../shared/vocabulary.ts';
  import { callOperation, type ApiResult } from '../api.ts';
  import { isUnauthenticated, loginUrl } from '../login-redirect.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';
  import Setting from './Setting.svelte';

  type List = OutputOf<typeof userTimeOffList>;
  let { slug, initial }: { slug: string; initial: List | null } = $props();

  const id = $props.id();
  const kinds = { full: 'meTimeOffFull', half: 'meTimeOffHalf' } as const;
  let list = $state(untrack(() => initial));
  let date = $state('');
  let kind = $state<keyof typeof kinds>('full');
  let dateInput = $state<HTMLInputElement>();
  let busy = $state(false);
  let error = $state<DictionaryKey | null>(untrack(() => (initial === null ? 'meTimeOffReadFailed' : null)));
  let status = $state<DictionaryKey | null>(null);
  let active = true;
  onDestroy(() => (active = false));

  function merge(rows: List['time_off']): List['time_off'] {
    const byDate = new Map([...(list?.time_off ?? []), ...rows].map((row) => [row.off_on, row]));
    return [...byDate.values()].sort((a, b) => b.off_on.localeCompare(a.off_on));
  }

  async function run<T>(
    request: () => Promise<ApiResult<T>>,
    onSuccess: (data: T) => void,
    failure: DictionaryKey,
    pending: DictionaryKey,
  ): Promise<void> {
    if (busy) return;
    busy = true;
    error = null;
    status = pending;
    const result = await request();
    busy = false;
    if (!active) return;
    status = null;
    if (isUnauthenticated(result)) {
      window.location.assign(loginUrl(page.url));
    } else if (result.ok) {
      onSuccess(result.data);
    } else {
      error = failure;
    }
  }

  async function restoreFocus(trigger: EventTarget | null): Promise<void> {
    if (document.activeElement !== trigger) return;
    await tick();
    if (active && document.activeElement === document.body) dateInput?.focus();
  }

  function read(event: MouseEvent): void {
    const trigger = event.currentTarget;
    const before = list?.next_before;
    void run(
      () => callOperation(userTimeOffList, { before }, { slug }),
      (data) => {
        list = { ...data, time_off: merge(data.time_off) };
        void restoreFocus(trigger);
      },
      'meTimeOffReadFailed',
      'loading',
    );
  }

  function save(event: SubmitEvent): void {
    event.preventDefault();
    if (!date) return;
    void run(
      () => callOperation(userTimeOffSet, { off_on: date, kind }, { slug }),
      (row) => {
        list = { ...list, time_off: merge([row]) };
        date = '';
        status = 'meTimeOffAdded';
      },
      'meTimeOffAddFailed',
      'meTimeOffAdding',
    );
  }

  function remove(off_on: string, event: MouseEvent): void {
    const trigger = event.currentTarget;
    void run(
      () => callOperation(userTimeOffDelete, { off_on }, { slug }),
      () => {
        if (list === null) return;
        list.time_off = list.time_off.filter((row) => row.off_on !== off_on);
        status = 'meTimeOffRemoved';
        void restoreFocus(trigger);
      },
      'meTimeOffRemoveFailed',
      'meTimeOffRemoving',
    );
  }
</script>

{#snippet feedback()}
  <div>
    <div role="alert">
      {#if error}<p class="field-error">{t(error)}</p>{/if}
    </div>
    <div role="status">
      {#if status}{t(status)}{/if}
    </div>
  </div>
{/snippet}

<Setting title={t('meTimeOffTitle')} description={t('meTimeOffDesc', { workspace: t('workspace') })}>
  {#if list === null}
    <div class="form-actions">
      <button class="btn" type="button" aria-disabled={busy} onclick={read}>{t('retry')}</button>
      {@render feedback()}
    </div>
  {:else}
    {#if list.time_off.length > 0}
      <ul class="party-list" role="list" aria-label={t('meTimeOffList')}>
        {#each list.time_off as row (row.off_on)}
          <li>
            <time class="mono" datetime={row.off_on}>{row.off_on}</time>
            <span class="tag">{t(kinds[row.kind])}</span>
            <button
              class="icon-btn is-danger party-list-end"
              type="button"
              aria-disabled={busy}
              aria-label={t('meTimeOffRemove', { date: row.off_on })}
              onclick={(event) => remove(row.off_on, event)}
            >
              <Icon name="trash" />
            </button>
          </li>
        {/each}
      </ul>
    {:else if list.next_before === undefined}
      <p class="action-note">{t('meTimeOffEmpty')}</p>
    {/if}
    {#if list.next_before !== undefined}
      <div class="form-actions">
        <button class="btn" type="button" aria-disabled={busy} onclick={read}>{t('meTimeOffReadMore')}</button>
      </div>
    {/if}
    <form class="form" aria-label={t('meTimeOffTitle')} onsubmit={save}>
      <div class="form-row">
        <label class="field">
          <span class="field-label">{t('meTimeOffDate')}</span>
          <input
            class="input"
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            required
            readonly={busy}
            bind:value={date}
            bind:this={dateInput}
          />
        </label>
        <div class="field">
          <span class="field-label" id="{id}-kind">{t('meTimeOffKind')}</span>
          <div class="segmented" role="radiogroup" aria-labelledby="{id}-kind">
            <label>
              <input type="radio" name="{id}-kind" value="full" bind:group={kind} disabled={busy} />
              <span>{t(kinds.full)}</span>
            </label>
            <label>
              <input type="radio" name="{id}-kind" value="half" bind:group={kind} disabled={busy} />
              <span>{t(kinds.half)}</span>
            </label>
          </div>
        </div>
      </div>
      <div class="form-actions">
        <button class="btn is-primary" type="submit" aria-disabled={busy}>{t('meTimeOffAdd')}</button>
        {@render feedback()}
      </div>
    </form>
  {/if}
</Setting>
