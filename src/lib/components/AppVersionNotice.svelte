<script lang="ts">
  import { appVersionMismatch } from '../app-version.ts';
  import { t } from '../vocabulary.svelte.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';

  let confirmation = $state<ReturnType<typeof ConfirmDialog>>();
  let noticeHeight = $state(0);
  const warningId = $props.id();

  $effect(() => {
    if (!$appVersionMismatch) return;
    const style = document.documentElement.style;
    style.setProperty('--app-version-notice-height', `${noticeHeight}px`);
    return () => style.removeProperty('--app-version-notice-height');
  });

  async function confirmReload(event: MouseEvent & { currentTarget: HTMLButtonElement }): Promise<void> {
    if (await confirmation?.ask(event.currentTarget)) location.reload();
  }
</script>

{#if $appVersionMismatch}
  <div class="callout is-warn app-version-notice" bind:offsetHeight={noticeHeight}>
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
