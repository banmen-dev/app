<script lang="ts">
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';

  // ガントの表示期間の前後と「今日」の塊（design/kit.js の ganttStepNav）。前後は矢印だけを見せ、名前は aria-label と title で伝える。
  // 前後の行き先が無い端では、リンクの代わりに押せないボタンを置く
  let {
    previous,
    next,
    previousLabel,
    nextLabel,
    onToday,
  }: {
    previous: string | null;
    next: string | null;
    previousLabel: string;
    nextLabel: string;
    onToday: () => void;
  } = $props();
</script>

<div class="step-nav" role="group" aria-label={t('ganttPeriod')}>
  <!-- eslint-disable svelte/no-navigation-without-resolve -- 呼ぶ側が resolve した経路に表示週のクエリだけを足して渡す -->
  {#if previous}
    <a class="step-nav-btn is-previous" href={previous} aria-label={previousLabel} title={previousLabel}>
      <Icon name="chevron" />
    </a>
  {:else}
    <button class="step-nav-btn is-previous" type="button" disabled aria-label={previousLabel} title={previousLabel}>
      <Icon name="chevron" />
    </button>
  {/if}
  <button class="step-nav-btn" type="button" onclick={onToday}>{t('ganttToday')}</button>
  {#if next}
    <a class="step-nav-btn" href={next} aria-label={nextLabel} title={nextLabel}><Icon name="chevron" /></a>
  {:else}
    <button class="step-nav-btn" type="button" disabled aria-label={nextLabel} title={nextLabel}>
      <Icon name="chevron" />
    </button>
  {/if}
  <!-- eslint-enable svelte/no-navigation-without-resolve -->
</div>
