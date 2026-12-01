<script lang="ts">
  import { appVersionMismatch } from '../app-version.ts';
  import { t } from '../vocabulary.svelte.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';

  let confirmation = $state<ReturnType<typeof ConfirmDialog>>();
  const warningId = $props.id();

  async function confirmReload(event: MouseEvent & { currentTarget: HTMLButtonElement }): Promise<void> {
    if (await confirmation?.ask(event.currentTarget)) location.reload();
  }
</script>

{#if $appVersionMismatch}
  <div class="callout is-warn app-version-notice">
    <span role="alert">{t('appVersionMismatch')}</span>
    <div class="callout-actions">
      <button class="btn is-sm" type="button" aria-haspopup="dialog" onclick={confirmReload}>{t('reloadPage')}</button>
    </div>
  </div>
  <ConfirmDialog
    bind:this={confirmation}
    title={t('appVersionReloadTitle')}
    descriptionId={warningId}
    confirmLabel={t('reloadPage')}
    cancelLabel={t('cancel')}
  >
    <p id={warningId}>{t('appVersionReloadWarning')}</p>
  </ConfirmDialog>
{/if}
