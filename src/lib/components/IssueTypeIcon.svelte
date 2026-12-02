<script lang="ts">
  import { issueTypeIcons, issueIconWord, type IssueIconType } from '../issue-type-icon.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';

  let {
    id,
    type,
    label = 'accessible',
  }: {
    id?: string;
    type: IssueIconType;
    label?: 'accessible' | 'visible' | 'hidden';
  } = $props();

  const name = $derived(t(issueIconWord(type)));
</script>

<span
  {id}
  class="issue-type-icon"
  class:is-epic={type === 'epic'}
  role={label === 'accessible' ? 'img' : undefined}
  aria-label={label === 'accessible' ? name : undefined}
  aria-hidden={label === 'hidden' ? 'true' : undefined}
  title={label === 'accessible' ? name : undefined}
>
  <Icon name={issueTypeIcons[type]} />
  {#if label === 'visible'}<span>{name}</span>{/if}
</span>
