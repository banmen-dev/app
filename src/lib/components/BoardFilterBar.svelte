<script lang="ts" generics="Filter extends BoardFilter<BoardFilterKey>">
  import { untrack, type Snippet } from 'svelte';
  import {
    BOARD_FILTER_NONE,
    BOARD_GROUPS,
    BOARD_QUERY_MAX_LENGTH,
    clampQuery,
    isBoardFiltering,
    selectedCount,
    toggleBoardFilter,
    type BoardChoices,
    type BoardFilter,
    type BoardFilterKey,
  } from '../board-filter.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';
  import Popover from './Popover.svelte';

  // ボードの道具の帯（design/sprint.html の .board-toolbar。#1502）。左に絞り込み（role="search"）として、検索の欄、
  // 担当のアバター、フィルターの小窓（ストーリー、エピック、担当、区分のチェック）と「すべてクリア」を並べ、右端に
  // グループの選択と、end（スプリントのボタン）を置く。絞っている間は、帯の下に条件と表示している件数を出す。
  // filter は URL から読んだ絞り込み。値を変えると onchange に次の絞り込みを渡し、画面が URL を書き換える。
  // アバターとチェックはすぐ、検索は入力が 300ms 止まってから（Enter ならすぐ）渡す。IME で変換している間は渡さない。
  // アバターは名前の順に先頭の MAX_AVATARS 人と「担当なし」を出し、残りの人はフィルターの小窓から選ぶ。
  // アバターとフィルターの担当は同じ条件で、どちらで選んでも両方に映る
  let {
    filter,
    choices,
    shown,
    total,
    onchange,
    onclear,
    end,
    subject = t('board'),
    searchPlaceholder = t('titleSearchPlaceholder'),
    groupOptions = BOARD_GROUPS,
    extraFilter,
    countAsRows = false,
    showSprintTotals = true,
  }: {
    filter: Filter;
    choices: BoardChoices;
    // 絞った後に見える件数と全体の件数。ガントでは行数を渡す。
    shown: number;
    total: number;
    onchange: (next: Filter) => void;
    // 「すべてクリア」。外した後のフォーカスは画面が決める
    onclear: () => void;
    end?: Snippet;
    subject?: string;
    searchPlaceholder?: string;
    groupOptions?: readonly NonNullable<Filter['group']>[];
    extraFilter?: { label: string; checked: boolean; toggle: () => void };
    countAsRows?: boolean;
    showSprintTotals?: boolean;
  } = $props();

  const MAX_AVATARS = 5;
  const SEARCH_DELAY_MS = 300;

  // 帯が最後に送った検索の語。URL の値（filter.q）が替わったとき、送った値と同じなら打ち足した文字を消さない
  let lastSent = untrack(() => filter.q);
  let text = $state(untrack(() => filter.q));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let composing = false;
  $effect.pre(() => {
    const loaded = filter.q;
    untrack(() => {
      if (loaded === lastSent) return;
      clearTimeout(timer);
      timer = undefined;
      lastSent = loaded;
      text = loaded;
    });
  });
  $effect(() => () => clearTimeout(timer));

  function sendSearch(): void {
    clearTimeout(timer);
    timer = undefined;
    const q = clampQuery(text);
    if (q === filter.q) return;
    lastSent = q;
    onchange({ ...filter, q });
  }

  function searchInput(event: Event): void {
    clearTimeout(timer);
    timer = undefined;
    if (composing || (event instanceof InputEvent && event.isComposing)) return;
    timer = setTimeout(sendSearch, SEARCH_DELAY_MS);
  }

  function searchKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    sendSearch();
  }

  let searchInputEl = $state<HTMLInputElement>();
  export function focusSearch(): void {
    searchInputEl?.focus();
  }

  function clear(): void {
    clearTimeout(timer);
    timer = undefined;
    text = '';
    lastSent = '';
    onclear();
  }

  function toggle(key: BoardFilterKey, value: string): void {
    onchange(toggleBoardFilter(filter, key, value));
  }

  const count = $derived(selectedCount(filter));
  const activeFilters = $derived(isBoardFiltering(filter) || extraFilter?.checked === true);
  const filtering = $derived(activeFilters || text.trim() !== '');
  const named = $derived(choices.assignee.filter((choice) => choice.id !== BOARD_FILTER_NONE && choice.count > 0));
  // 先頭の人に加え、フィルターの小窓で選んだ先頭の外の人も並べる（選んだことがアバターにも映る）
  const avatars = $derived(named.filter((choice, index) => index < MAX_AVATARS || filter.assignee.includes(choice.id)));
  const hasUnassigned = $derived(
    choices.assignee.some((choice) => choice.id === BOARD_FILTER_NONE && choice.count > 0),
  );

  const labels = $derived<Record<BoardFilterKey, string>>({
    story: t('issue'),
    epic: t('epic'),
    assignee: t('assignee'),
    category: t('category'),
  });
  const noneLabels = $derived<Record<BoardFilterKey, string>>({
    story: t('boardGroupNoParent'),
    epic: t('filterNoEpic', { epic: t('epic') }),
    assignee: t('unassigned'),
    category: t('categoryNone', { category: t('category') }),
  });
  // 小窓の並び（Issue の順）。選べる値が無い条件は出さない
  const groups = $derived(
    (['story', 'epic', 'assignee', 'category'] as const)
      .map((key) => ({ key, choices: choices[key] }))
      .filter((group) => group.choices.length > 0),
  );

  function nameOf(key: BoardFilterKey, value: string): string | undefined {
    if (value === BOARD_FILTER_NONE) return noneLabels[key];
    return choices[key].find((choice) => choice.id === value)?.label;
  }

  // 帯の下の条件は、小窓の選択肢として名前が分かる値を表示する。
  const conditions = $derived([
    ...(filter.q === '' ? [] : [t('boardFilterSearchCondition', { q: filter.q })]),
    ...(extraFilter?.checked ? [extraFilter.label] : []),
    ...(['story', 'epic', 'assignee', 'category'] as const).flatMap((key) => {
      const names = filter[key].map((value) => nameOf(key, value)).filter((name) => name !== undefined);
      return names.length === 0 ? [] : [t('boardFilterCondition', { label: labels[key], values: names.join('、') })];
    }),
  ]);
</script>

<div class="toolbar board-toolbar">
  <div class="board-filter" role="search" aria-label={t('boardFilterLabel', { board: subject })}>
    <label class="search">
      <Icon name="search" />
      <input
        type="search"
        bind:this={searchInputEl}
        bind:value={text}
        maxlength={BOARD_QUERY_MAX_LENGTH}
        placeholder={searchPlaceholder}
        aria-label={t('boardSearch', { board: subject })}
        oninput={searchInput}
        oncompositionstart={() => {
          composing = true;
          clearTimeout(timer);
          timer = undefined;
        }}
        oncompositionend={(event) => {
          composing = false;
          searchInput(event);
        }}
        onkeydown={searchKeydown}
      />
    </label>
    {#if avatars.length > 0 || hasUnassigned}
      <div class="avatar-filter" role="group" aria-label={t('boardAssigneeGroup', { assignee: t('assignee') })}>
        {#each avatars as person (person.id)}
          <button
            class="avatar-filter-btn"
            type="button"
            aria-pressed={filter.assignee.includes(person.id)}
            aria-label={person.label}
            title={person.label}
            onclick={() => toggle('assignee', person.id)}
          >
            <Avatar userId={person.id} name={person.label} decorative />
          </button>
        {/each}
        {#if hasUnassigned}
          <button
            class="avatar-filter-btn"
            type="button"
            aria-pressed={filter.assignee.includes(BOARD_FILTER_NONE)}
            aria-label={t('unassigned')}
            title={t('unassigned')}
            onclick={() => toggle('assignee', BOARD_FILTER_NONE)}
          >
            <Avatar userId={null} decorative />
          </button>
        {/if}
        {#if named.length > avatars.length}
          <span class="avatar-filter-more" title={t('boardAssigneeMore', { count: named.length - avatars.length })}>
            <span aria-hidden="true">+{named.length - avatars.length}</span><span class="visually-hidden">
              {t('boardAssigneeMore', { count: named.length - avatars.length })}
            </span>
          </span>
        {/if}
      </div>
    {/if}
    <Popover
      text={count > 0 ? t('boardFiltersCount', { count }) : t('boardFilters')}
      label={count > 0 ? t('boardFiltersLabel', { count }) : t('boardFilters')}
      dialogLabel={t('boardFilterDialog', { board: subject })}
      icon="filter"
      align="start"
      active={count > 0}
    >
      {#if groups.length === 0}
        <p class="popover-text">{t('boardFilterNoChoices')}</p>
      {:else}
        <div class="filter-groups">
          {#each groups as group (group.key)}
            <fieldset class="filter-group">
              <legend class="popover-label">{labels[group.key]}</legend>
              {#each group.choices as choice (choice.id)}
                <label class="filter-option">
                  <input
                    type="checkbox"
                    checked={filter[group.key].includes(choice.id)}
                    onchange={(event) => {
                      const input = event.currentTarget;
                      // 期間に該当しない条件は、外すと選択肢も消える。
                      if (choice.count === 0 && !input.checked) {
                        input.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
                      }
                      toggle(group.key, choice.id);
                    }}
                  />
                  <span class="filter-option-text">
                    {choice.id === BOARD_FILTER_NONE ? noneLabels[group.key] : choice.label}
                  </span>
                  <span class="filter-option-n">
                    <span aria-hidden="true">{choice.count}</span><span class="visually-hidden">
                      {t('boardFilterOptionCount', { count: choice.count })}
                    </span>
                  </span>
                </label>
              {/each}
            </fieldset>
          {/each}
        </div>
      {/if}
    </Popover>
    {#if extraFilter}
      <label class="filter-option">
        <input type="checkbox" checked={extraFilter.checked} onchange={extraFilter.toggle} />
        <span>{extraFilter.label}</span>
      </label>
    {/if}
    {#if filtering}
      <button class="btn is-sm is-quiet" type="button" onclick={clear}>
        <Icon name="x" />{t('boardFilterClearAll')}
      </button>
    {/if}
  </div>
  <!-- グループは絞り込みでなく見せ方の切り替えなので、右端にスプリントのボタンと並べる（狭い幅では1段にまとまる） -->
  <div class="toolbar-end">
    <label class="board-group">
      {t('boardGroup')}
      <select
        class="select"
        value={filter.group ?? ''}
        onchange={(event) => {
          const value = event.currentTarget.value;
          onchange({ ...filter, group: groupOptions.find((group) => group === value) });
        }}
      >
        <option value="">{t('boardGroupNone')}</option>
        {#each groupOptions as group (group)}
          <option value={group}>{group === 'assignee' ? t('boardGroupAssignee') : labels[group]}</option>
        {/each}
      </select>
    </label>
    {#if end}{@render end()}{/if}
  </div>
  {#if activeFilters}
    <p class="toolbar-note board-filter-summary">
      {#each conditions as condition, index (index)}<b>{condition}</b>{/each}
      <span>{t(countAsRows ? 'ganttFilterShown' : 'boardFilterShown', { total, shown })}</span>
      {#if showSprintTotals}
        <span>{t('sprintStoryTotalsNote', { sprint: t('sprint'), points: t('points') })}</span>
      {/if}
    </p>
  {/if}
</div>
