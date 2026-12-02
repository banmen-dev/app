<script lang="ts">
  import { tick } from 'svelte';
  import { page } from '$app/state';
  import { workspaceIssuePrefixSet } from '../../shared/operations/workspace/index.ts';
  import { ISSUE_PREFIX_PATTERN } from '../../shared/workspace.ts';
  import { callOperation } from '../api.ts';
  import { isUnauthenticated, loginUrl } from '../login-redirect.ts';
  import { t } from '../vocabulary.svelte.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import Icon from './Icon.svelte';
  import Setting from './Setting.svelte';

  let {
    slug,
    workspaceId,
    value,
    canWrite,
    ondirty,
    onrefresh,
  }: {
    slug: string;
    workspaceId: string;
    value: string | null;
    canWrite: boolean;
    ondirty: (dirty: boolean) => void;
    onrefresh: () => Promise<void>;
  } = $props();

  const id = $props.id();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const confirmId = `${id}-confirm`;
  let draft = $state('');
  let saved = $state<string | null>(null);
  let problem = $state<{ text: string; field: boolean } | null>(null);
  let status = $state('');
  let confirming = $state(false);
  let sending = $state(false);
  let field = $state<HTMLInputElement>();
  let submitButton = $state<HTMLButtonElement>();
  let result = $state<HTMLElement>();
  let confirmDialog = $state<ReturnType<typeof ConfirmDialog>>();
  let alive = true;

  const prefix = $derived(value ?? saved);
  $effect(() => ondirty(canWrite && prefix === null && (draft !== '' || sending)));
  $effect(() => () => {
    alive = false;
    ondirty(false);
  });

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!canWrite || prefix !== null || confirming || sending) return;
    problem = null;
    if (!ISSUE_PREFIX_PATTERN.test(draft)) {
      problem = { text: t('issuePrefixInvalid'), field: true };
      field?.focus();
      return;
    }

    const selected = draft;
    confirming = true;
    const confirmed = await confirmDialog?.ask(submitButton);
    confirming = false;
    if (!confirmed || !alive || !canWrite || prefix !== null) return;

    sending = true;
    status = t('issuePrefixSaving');
    const response = await callOperation(
      workspaceIssuePrefixSet,
      { workspace_id: workspaceId, issue_prefix: selected },
      { slug },
    );
    if (!alive) return;
    sending = false;
    status = '';
    if (response.ok) {
      saved = response.data.issue_prefix;
      status = t('issuePrefixSaved');
      await onrefresh();
      await tick();
      result?.focus();
      return;
    }
    if (isUnauthenticated(response)) {
      window.location.assign(loginUrl(page.url));
      return;
    }
    const details = response.error?.details;
    const reason = typeof details === 'object' && details !== null && 'reason' in details ? details.reason : null;
    if (response.error?.code === 'conflict' && reason === 'issue_prefix_taken') {
      problem = { text: t('issuePrefixTaken'), field: true };
      field?.focus();
      return;
    }
    if (response.error?.code === 'conflict' && reason === 'issue_prefix_already_set') {
      problem = { text: t('issuePrefixAlreadySet'), field: false };
      await onrefresh();
      return;
    }
    if (response.error?.code === 'workspace_closed' || response.status === 403 || response.status === 404) {
      problem = { text: t('issuePrefixUnavailable'), field: false };
      await onrefresh();
      return;
    }
    problem = { text: t('issuePrefixFailed'), field: false };
  }
</script>

<Setting title={t('issuePrefixTitle')} description={t('issuePrefixDescription')}>
  {#if canWrite && prefix === null}
    <form class="form" novalidate onsubmit={save}>
      <div class="field" class:is-invalid={problem?.field === true}>
        <label class="field-label" for={id}>{t('issuePrefixLabel')}</label>
        <input
          class="input"
          {id}
          type="text"
          maxlength="10"
          autocomplete="off"
          spellcheck="false"
          autocapitalize="characters"
          bind:this={field}
          bind:value={draft}
          readonly={sending}
          aria-invalid={problem?.field === true}
          aria-describedby={problem?.field === true ? `${hintId} ${errorId}` : hintId}
          oninput={() => (problem = null)}
        />
        <p class="field-hint" id={hintId}>{t('issuePrefixHint')}</p>
        {#if problem?.field}
          <span class="field-error" id={errorId} role="alert"><Icon name="alert" />{problem.text}</span>
        {/if}
      </div>
      <div class="form-actions">
        <button class="btn is-primary" type="submit" bind:this={submitButton} aria-disabled={sending}>
          {t('issuePrefixReview')}
        </button>
      </div>
    </form>
  {:else}
    <div class="field">
      <span class="field-label" id="{id}-label">{t('issuePrefixLabel')}</span>
      <div class="doc-box is-plain" role="note" aria-labelledby="{id}-label" tabindex="-1" bind:this={result}>
        {prefix ?? t('issuePrefixEmpty')}
      </div>
    </div>
  {/if}
  {#if problem !== null && !problem.field}
    <p class="field-error" role="alert"><Icon name="alert" />{problem.text}</p>
  {/if}
  <p class="field-hint" class:visually-hidden={status === ''} role="status">{status}</p>
</Setting>

<ConfirmDialog
  bind:this={confirmDialog}
  title={t('issuePrefixConfirmTitle')}
  descriptionId={confirmId}
  confirmLabel={t('issuePrefixConfirm')}
  cancelLabel={t('cancel')}
>
  <p class="dialog-text" id={confirmId}>{t('issuePrefixConfirmText', { prefix: draft })}</p>
</ConfirmDialog>
