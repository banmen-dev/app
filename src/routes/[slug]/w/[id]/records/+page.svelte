<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { navigating, page } from '$app/state';
  import EmptyState from '../../../../../lib/components/EmptyState.svelte';
  import LoadFailed from '../../../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../../../lib/components/PageHead.svelte';
  import { formatCount, formatLocalDateTime } from '../../../../../lib/format.ts';
  import { sprintLabel } from '../../../../../lib/sprint-label.ts';
  import { t } from '../../../../../lib/vocabulary.svelte.ts';
  import { COMPLETION_PAGE_SIZE, completionMonth } from '../../../../../shared/operations/task/completion-list.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const completions = $derived(data.completions);
  const categoryNames = $derived(new Map(completions?.categories.map((category) => [category.id, category])));
  const noCategory = $derived(t('categoryNone', { category: t('category') }));
  const noValue = $derived(t('recordsNoValue'));
  const loading = $derived(navigating.to?.url.pathname === page.url.pathname);
  const pageOffset = $derived((data.currentPage - 1) * COMPLETION_PAGE_SIZE);
  let invalidMonth = $state(false);

  function categoryName(id: string | null) {
    const category = id === null ? undefined : categoryNames.get(id);
    if (!category) return noCategory;
    return category.deleted_at === null ? category.name : t('recordsDeletedCategory', { name: category.name });
  }

  function changeFilter(key: 'month' | 'by' | 'category' | 'page', value: string) {
    const pending = navigating.to?.url;
    const url = new URL(pending?.pathname === page.url.pathname ? pending.href : page.url.href);
    if (key !== 'page') url.searchParams.delete('page');
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    if (url.href === pending?.href) return;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 現在の経路のクエリーだけを変える
    return goto(url, { reset: key === 'page' });
  }

  function changeMonth(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    invalidMonth = input.value !== '' && !completionMonth.safeParse(input.value).success;
    if (invalidMonth) return;
    const selected = input.value;
    if (selected === completions?.month) return;
    // 今月の指定を消しても表示月が同じとき、value の差し替えは走らない。
    if (selected === '' && completions) input.value = completions.month;
    void changeFilter('month', selected);
  }
</script>

<svelte:head>
  {#if data.workspace && completions}
    <title
      >{t('pageTitle', {
        page: t('recordsPageName', { name: data.workspace.name, records: t('pageRecords') }),
        app: t('appName'),
      })}</title
    >
  {/if}
</svelte:head>

{#if data.workspace && completions}
  <PageHead
    title={t('pageRecords')}
    narrowEyebrow={data.workspace.name}
    tallies={loading
      ? []
      : [
          { icon: 'check', label: t('recordsCount'), count: completions.totals.count },
          { label: t('points'), count: completions.totals.points },
        ]}
  />

  <div class="toolbar">
    <input
      class="select"
      type="month"
      min="0001-01"
      max="9999-12"
      aria-label={t('recordsMonth')}
      placeholder="YYYY-MM"
      aria-invalid={invalidMonth || undefined}
      aria-describedby={invalidMonth ? 'records-month-error' : undefined}
      oninput={() => (invalidMonth = false)}
      value={completions.month}
      onblur={changeMonth}
      onkeydown={(event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        changeMonth(event);
      }}
    />
    <div class="segmented" role="radiogroup" aria-label={t('recordsMonthKind')}>
      <label>
        <input
          type="radio"
          name="records-month-kind"
          checked={data.monthKind === 'completed'}
          onchange={() => changeFilter('by', '')}
        />
        <span>{t('recordsCompletedMonth')}</span>
      </label>
      <label>
        <input
          type="radio"
          name="records-month-kind"
          checked={data.monthKind === 'billing'}
          onchange={() => changeFilter('by', 'billing')}
        />
        <span>{t('recordsBillingMonth')}</span>
      </label>
    </div>
    <select
      class="select"
      aria-label={t('category')}
      value={data.category ?? ''}
      onchange={(event) => changeFilter('category', event.currentTarget.value)}
    >
      <option value="">{t('recordsAllCategories', { category: t('category') })}</option>
      {#each completions.categories as category (category.id)}
        <option value={category.id}>{categoryName(category.id)}</option>
      {/each}
      <option value="none">{noCategory}</option>
    </select>
    {#if invalidMonth}
      <span class="toolbar-note field-error" id="records-month-error" role="alert">{t('recordsMonthInvalid')}</span>
    {/if}
  </div>

  <div class={loading ? 'props-note' : 'visually-hidden'} role="status">{loading ? t('loading') : ''}</div>
  {#if !loading}
    <div class="table-wrap">
      <table class="table" aria-label={t('recordsCategoryTotals', { category: t('category') })}>
        <thead>
          <tr>
            <th scope="col">{t('category')}</th>
            <th scope="col" class="is-num">{t('recordsCount')}</th>
            <th scope="col" class="is-num">{t('points')}</th>
          </tr>
        </thead>
        <tbody>
          {#each completions.by_category as group (group.category_id)}
            <tr>
              <th scope="row" class="is-name wrap-anywhere">{categoryName(group.category_id)}</th>
              <td class="is-num">{formatCount(group.count)}</td>
              <td class="is-num">{formatCount(group.points)}</td>
            </tr>
          {/each}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{t('recordsTotal')}</th>
            <td class="is-num"><strong>{formatCount(completions.totals.count)}</strong></td>
            <td class="is-num"><strong>{formatCount(completions.totals.points)}</strong></td>
          </tr>
        </tfoot>
      </table>
    </div>

    {#if completions.records.length === 0}
      <EmptyState icon="check" title={t(completions.totals.count === 0 ? 'recordsEmpty' : 'recordsPageEmpty')} />
    {:else}
      <div class="table-wrap">
        <table class="table is-stacked" aria-label={t('pageRecords')}>
          <thead>
            <tr>
              <th scope="col">{t('recordsCompletedAt')}</th>
              <th scope="col">{t('recordsItem', { story: t('story'), task: t('task') })}</th>
              <th scope="col">{t('recordsCompletedBy')}</th>
              <th scope="col">{t('assignee')}</th>
              <th scope="col" class="is-num">{t('points')}</th>
              <th scope="col">{t('sprint')}</th>
              <th scope="col">{t('category')}</th>
              <th scope="col">{t('recordsBillingMonth')}</th>
            </tr>
          </thead>
          <tbody>
            {#each completions.records as record (record.id)}
              <tr>
                <td class="mono" data-label={t('recordsCompletedAt')}>
                  <time datetime={record.completed_at}>{formatLocalDateTime(record.completed_at)}</time>
                </td>
                <td class="is-wrap">
                  <!-- ストーリーの完了の記録（#1933）は印を添えて、サブタスクの記録と見分ける -->
                  {#if record.kind === 'story'}<span class="tag">{t('story')}</span>{/if}
                  {record.task_title}
                </td>
                <td class="is-name wrap-anywhere" data-label={t('recordsCompletedBy')}>
                  {record.completed_by_name ?? noValue}{record.completed_by_left ? t('leftMember') : ''}
                </td>
                <td class="is-name wrap-anywhere" data-label={t('assignee')}>
                  {record.assignee_name ?? t('unassigned')}{record.assignee_left ? t('leftMember') : ''}
                </td>
                <td class="is-num" data-label={t('points')}>
                  {record.points === null ? noValue : formatCount(record.points)}
                </td>
                <td class="is-wrap" data-label={t('sprint')}>
                  {record.sprint ? sprintLabel(record.sprint, t) : noValue}
                </td>
                <td class="is-name wrap-anywhere" data-label={t('category')}>{categoryName(record.category_id)}</td>
                <td class="mono" data-label={t('recordsBillingMonth')}>{record.billing_month ?? noValue}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="action-note">
        {t('recordsNote', {
          assignee: t('assignee'),
          points: t('points'),
          sprint: t('sprint'),
          category: t('category'),
        })}
      </p>
    {/if}
    {#if data.currentPage > 1 || completions.totals.count > COMPLETION_PAGE_SIZE}
      <div class="toolbar">
        {#if completions.records.length > 0}
          <span class="props-note">
            {t('recordsPageRange', {
              total: formatCount(completions.totals.count),
              first: formatCount(pageOffset + 1),
              last: formatCount(pageOffset + completions.records.length),
            })}
          </span>
        {/if}
        <div class="toolbar-end">
          {#if data.currentPage > 1}
            <button class="btn" type="button" onclick={() => changeFilter('page', String(data.currentPage - 1))}>
              {t('recordsPreviousPage')}
            </button>
          {/if}
          {#if pageOffset + COMPLETION_PAGE_SIZE < completions.totals.count}
            <button class="btn" type="button" onclick={() => changeFilter('page', String(data.currentPage + 1))}>
              {t('recordsNextPage')}
            </button>
          {/if}
        </div>
      </div>
    {/if}
  {/if}
{:else if data.workspace}
  <LoadFailed inShell>
    {#snippet extra()}
      {#if page.url.search}
        <a
          class="btn is-sm"
          href={resolve('/[slug]/w/[id]/records', { slug: page.params.slug ?? '', id: page.params.id ?? '' })}
        >
          {t('recordsClearFilters')}
        </a>
      {/if}
    {/snippet}
  </LoadFailed>
{/if}
