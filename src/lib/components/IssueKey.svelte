<script lang="ts">
  import { t } from '../vocabulary.svelte.ts';

  let { id, value }: { id?: string; value?: string | null } = $props();
</script>

{#if value != null}
  <span {id} class="source-key" data-issue-key={value}>
    <span class="visually-hidden">{t('issueKeyLabel')} </span>{value}
  </span>
{/if}
