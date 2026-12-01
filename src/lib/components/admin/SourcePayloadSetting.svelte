<script lang="ts">
  import { page } from '$app/state';
  import { sourcePayloadSetting, sourcePayloadSettingUpdate } from '../../../shared/operations/organization/index.ts';
  import { callOperation } from '../../api.ts';
  import { isUnauthenticated, loginUrl } from '../../login-redirect.ts';
  import { t } from '../../vocabulary.svelte.ts';
  import Setting from '../Setting.svelte';
  import SectionBoundary from './SectionBoundary.svelte';
  import { SectionLoad } from './section-load.svelte.ts';

  let { slug }: { slug: string } = $props();

  const currentSlug = $derived(slug);
  const ids = $props.id();
  let savedValue = $state(false);
  let selected = $state(false);
  let status = $state<'idle' | 'saving' | 'saved' | 'failed' | 'unavailable'>('idle');
  const saving = $derived(status === 'saving');
  const locked = $derived(saving || status === 'unavailable');
  // 応答を受け取れなくても更新は済んでいることがある。失敗後は前の保存値も送れるようにする。
  const unchanged = $derived(status !== 'failed' && selected === savedValue);
  const cannotSave = $derived(locked || unchanged);

  function keepSelection(event: MouseEvent | KeyboardEvent): void {
    if (locked) event.preventDefault();
  }

  const section = new SectionLoad(
    () => callOperation(sourcePayloadSetting, {}, { slug: currentSlug }),
    ({ stores_source_payload }) => {
      savedValue = stores_source_payload;
      selected = stores_source_payload;
    },
  );
  section.attach(
    () => currentSlug,
    () => {
      status = 'idle';
    },
  );

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (cannotSave) return;

    const token = section.token();
    status = 'saving';
    const result = await callOperation(
      sourcePayloadSettingUpdate,
      { stores_source_payload: selected },
      { slug: currentSlug },
    );
    if (!section.isCurrent(token)) return;
    if (isUnauthenticated(result)) {
      window.location.assign(loginUrl(page.url));
      return;
    }
    if (!result.ok) {
      status = result.status === 403 || result.status === 404 ? 'unavailable' : 'failed';
      return;
    }

    savedValue = result.data.stores_source_payload;
    selected = savedValue;
    status = 'saved';
  }
</script>

<Setting title={t('sourcePayloadSettingTitle')} description={t('sourcePayloadSettingDesc')}>
  <SectionBoundary
    {section}
    failedTitle={t('sourcePayloadSettingLoadFailed')}
    refreshFailedText={t('sourcePayloadSettingRefreshFailed')}
  >
    <form class="form" onsubmit={save}>
      <div class="choice-list" role="radiogroup" aria-label={t('sourcePayloadSettingLabel')}>
        {#each [false, true] as value (value)}
          <label class="choice">
            <input
              type="radio"
              name={ids}
              checked={selected === value}
              aria-disabled={locked}
              onclick={keepSelection}
              onkeydown={(event) => {
                if (event.key === ' ' || event.key.startsWith('Arrow')) keepSelection(event);
              }}
              aria-labelledby="{ids}-{value}-label"
              aria-describedby="{ids}-{value}-hint"
              onchange={() => {
                if (locked) return;
                selected = value;
                if (status === 'saved') status = 'idle';
              }}
            />
            <div>
              <b id="{ids}-{value}-label">{t(value ? 'sourcePayloadSettingOn' : 'sourcePayloadSettingOff')}</b>
              <span id="{ids}-{value}-hint">
                {t(value ? 'sourcePayloadSettingOnHint' : 'sourcePayloadSettingOffHint')}
              </span>
            </div>
          </label>
        {/each}
      </div>
      <div class="form-actions">
        <button
          class="btn is-primary"
          type="submit"
          aria-disabled={cannotSave}
          aria-busy={saving}
          aria-describedby={status === 'unavailable'
            ? `${ids}-save-error`
            : !saving && unchanged
              ? `${ids}-unchanged`
              : undefined}
        >
          {t('sourcePayloadSettingSave')}
        </button>
        <span class="field-hint" role="status">
          {saving ? t('sourcePayloadSettingSaving') : status === 'saved' ? t('sourcePayloadSettingSaved') : ''}
        </span>
        {#if !locked && unchanged}
          <span id="{ids}-unchanged" class="visually-hidden">{t('sourcePayloadSettingUnchanged')}</span>
        {/if}
        <span id="{ids}-save-error" role="alert">
          {#if status === 'failed' || status === 'unavailable'}
            <span class="field-error">
              {t(status === 'failed' ? 'sourcePayloadSettingSaveFailed' : 'sourcePayloadSettingUnavailable')}
            </span>
          {/if}
        </span>
      </div>
    </form>
  </SectionBoundary>
</Setting>
