<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { onDestroy, tick, untrack } from 'svelte';
  import { notificationList, notificationRead, notificationReadAll } from '../../../shared/operations/notification.ts';
  import type { OutputOf } from '../../../shared/operations/define.ts';
  import { callOperation } from '../../../lib/api.ts';
  import EmptyState from '../../../lib/components/EmptyState.svelte';
  import Icon from '../../../lib/components/Icon.svelte';
  import IssueKey from '../../../lib/components/IssueKey.svelte';
  import IssueTypeIcon from '../../../lib/components/IssueTypeIcon.svelte';
  import PageHead from '../../../lib/components/PageHead.svelte';
  import { taskDetailHref, taskLinkAttrs } from '../../../lib/drawer.svelte.ts';
  import { formatCount } from '../../../lib/format.ts';
  import { formatDateTime } from '../../../lib/format-datetime.ts';
  import { displayIssueType } from '../../../lib/issue-type-icon.ts';
  import { isUnauthenticated, loginUrl } from '../../../lib/login-redirect.ts';
  import { getNotificationCount } from '../../../lib/notification-count.svelte.ts';
  import { t } from '../../../lib/vocabulary.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  type Listing = OutputOf<typeof notificationList>;
  let rows = $state<Listing['notifications']>([]);
  let next = $state<Listing['next']>(null);
  const notifications = getNotificationCount();
  const unreadCount = $derived(notifications()?.count ?? null);
  let unreadOnly = $state(false);
  let loading = $state(true);
  let failed = $state(false);
  let moreFailed = $state(false);
  const reading = $derived(notifications()?.pendingWrite != null);
  let readFailureScope = $state.raw<ReturnType<typeof notifications>>(null);
  const readFailed = $derived(readFailureScope !== null && readFailureScope === notifications());
  let readAllDone = $state(false);
  let ended = $state(false);
  let endNote = $state<HTMLElement>();
  let generation = 0;
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });
  const ids = $props.id();
  const slug = $derived(data.slug);
  const visible = $derived(unreadOnly ? rows.filter((row) => row.read_at === null) : rows);

  function login(result: Parameters<typeof isUnauthenticated>[0]): boolean {
    if (!isUnauthenticated(result)) return false;
    window.location.assign(loginUrl(page.url));
    return true;
  }

  async function load(more = false): Promise<void> {
    const token = generation;
    const before = more ? next : null;
    if (more && (loading || before === null)) return;
    const applyCount = notifications()?.observe();
    loading = true;
    if (more) moreFailed = false;
    else failed = false;
    try {
      const result = await callOperation(
        notificationList,
        { unread_only: unreadOnly, ...(before === null ? {} : { before }) },
        { slug },
      );
      if (token !== generation || login(result)) return;
      if (!result.ok) {
        if (more) moreFailed = true;
        else failed = true;
        return;
      }
      const seen = new Set(more ? rows.map((row) => row.id) : []);
      rows = [...(more ? rows : []), ...result.data.notifications.filter((row) => !seen.has(row.id))];
      next = result.data.next;
      applyCount?.(result.data.unread_count);
      ended = more && next === null;
      if (ended) {
        await tick();
        if (token === generation) endNote?.focus();
      }
    } finally {
      if (token === generation) loading = false;
    }
  }

  $effect(() => {
    void slug;
    void unreadOnly;
    const count = notifications();
    const token = ++generation;
    rows = [];
    next = null;
    ended = false;
    moreFailed = false;
    readAllDone = false;
    untrack(() => void load());
    // 絞り込みや再訪を先に表示する。表示中の一覧だけ、先に送った既読が終わった後でもう一度読む。
    const pending = untrack(() => count?.pendingWrite);
    void pending?.then(() => {
      if (token !== generation) return;
      generation++;
      void load();
    });
    return () => {
      generation++;
    };
  });

  async function read(id: string | null): Promise<void> {
    if (loading) return;
    const token = generation;
    const count = notifications();
    if (!count) return;
    const finish = count.beginWrite();
    if (!finish) return;
    readFailureScope = null;
    readAllDone = false;
    try {
      const result =
        id === null
          ? await callOperation(notificationReadAll, {}, { slug })
          : await callOperation(notificationRead, { id }, { slug });
      if (!result.ok) {
        if (!destroyed && count === notifications() && !login(result)) readFailureScope = count;
        return;
      }
      count.afterWrite(result.data.unread_count);
      if (token !== generation) return;
      readAllDone = id === null;
      const focused = document.activeElement;
      rows = rows.map((row) =>
        row.id === id || (id === null && row.read_at === null) ? { ...row, read_at: result.data.read_at } : row,
      );
      if (id === null && unreadOnly && result.data.unread_count === 0) {
        next = null;
        moreFailed = false;
        ended = false;
      }
      // 保存でフォーカス先が消えたら、次の未読の操作、なければ見出しへ戻す。
      await tick();
      if (
        token === generation &&
        focused !== null &&
        !focused.isConnected &&
        document.activeElement === document.body
      ) {
        (
          document.querySelector<HTMLElement>('[data-notification-read]') ??
          document.querySelector<HTMLElement>('#content h1')
        )?.focus();
      }
    } finally {
      finish();
    }
  }

  function issueEventText(kind: string): string | null {
    switch (kind) {
      case 'assigned':
        return t('notificationAssigned');
      case 'comment':
        return t('notificationComment');
      case 'source_done':
        return t('inboxSourceDone');
      case 'source_reopened':
        return t('notificationSourceReopened');
      case 'source_missing':
        return t('notificationSourceMissing');
      default:
        return null;
    }
  }

  function text(row: Listing['notifications'][number]): string {
    switch (row.kind) {
      case 'attachment_quota_warning':
        return t('notificationQuotaWarning', {
          used: t('notificationBytes', { size: formatCount(row.payload.used_bytes) }),
          quota: t('notificationBytes', { size: formatCount(row.payload.quota_bytes) }),
        });
      case 'connection_failed':
        return t('notificationConnectionFailed');
      case 'credential_expiring':
        return row.payload.expires_on === undefined
          ? t('notificationCredentialExpiring')
          : t('notificationCredentialExpiresOn', { date: row.payload.expires_on });
      case 'party_assigned':
        return t('notificationPartyAssigned');
      case 'reward_changed':
        return t('notificationRewardChanged');
      case 'thanked':
        return t('notificationThanked');
      default:
        return issueEventText(row.kind) ?? t('notificationUnknown');
    }
  }
</script>

<svelte:head><title>{t('pageTitle', { page: t('pageNotifications'), app: t('appName') })}</title></svelte:head>

<PageHead
  title={t('pageNotifications')}
  tallies={unreadCount === null ? [] : [{ icon: 'bell', label: t('notificationUnread'), count: unreadCount }]}
  focusable
/>

<div class="toolbar">
  <div class="segmented" role="radiogroup" aria-label={t('notificationFilter')}>
    <label>
      <input type="radio" name="{ids}-filter" value={false} bind:group={unreadOnly} /><span>
        {t('notificationAll')}
      </span>
    </label>
    <label>
      <input type="radio" name="{ids}-filter" value={true} bind:group={unreadOnly} /><span>
        {t('notificationUnreadOnly')}
      </span>
    </label>
  </div>
  {#if unreadCount !== null && unreadCount > 0}
    <button class="btn is-sm" type="button" aria-disabled={reading || loading} onclick={() => read(null)}>
      {t('notificationReadAll')}
    </button>
  {/if}
</div>

<span class="visually-hidden" role="status">
  {loading ? t('loading') : reading ? t('notificationReading') : readAllDone ? t('notificationReadAllDone') : ''}
</span>
{#if failed || moreFailed}
  <div class="callout is-warn" role="alert">
    <Icon name="alert" /><span>{t('notificationLoadFailed')}</span>
    <button
      class="btn is-sm"
      type="button"
      aria-disabled={loading || reading}
      onclick={() => {
        if (!loading && !reading) void load(moreFailed);
      }}
    >
      {t('retry')}
    </button>
  </div>
{/if}
{#if readFailed}<div class="callout is-warn" role="alert">
    <Icon name="alert" /><span>{t('notificationReadFailed')}</span>
  </div>{/if}

{#if visible.length > 0}
  <ul class="feed">
    {#each visible as row (row.id)}
      {@const issueEvent = issueEventText(row.kind)}
      <li class:is-unread={row.read_at === null}>
        <span class="feed-icon"><Icon name={row.kind === 'attachment_quota_warning' ? 'clip' : 'bell'} /></span>
        <span class="feed-main">
          {#if row.issue != null}
            {@const href = resolve('/[slug]/w/[id]', { slug, id: row.issue.workspace_id })}
            {@const id = encodeURIComponent(row.issue.id)}
            {@const kind = row.issue.kind}
            {@const issueTypeId = `${row.id}-issue-type`}
            {@const issueKeyId = `${row.id}-issue-key`}
            <span class="feed-text issue-type-title">
              <IssueTypeIcon id={issueTypeId} type={displayIssueType(kind, row.issue.issue_type)} />
              <IssueKey id={issueKeyId} value={row.issue.issue_key} />
              <!-- eslint-disable svelte/no-navigation-without-resolve -- resolve した経路に課題を開く問い合わせを足す -->
              <a
                class="entry-title"
                aria-describedby={row.issue.issue_key == null ? issueTypeId : `${issueTypeId} ${issueKeyId}`}
                href={kind === 'task'
                  ? taskDetailHref(`${href}?task=${id}`)
                  : `${href}?${kind === 'epic' ? 'epic_id' : 'story'}=${id}`}
                {...kind === 'task' ? taskLinkAttrs(false) : {}}
              >
                {row.issue.title}
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            </span>
            <span class="feed-at">{issueEvent ?? text(row)}</span>
          {:else if issueEvent !== null}
            <span class="feed-text">{issueEvent}</span>
            <span class="feed-at">{t('notificationIssueUnavailable')}</span>
          {:else}
            <span class="feed-text">{text(row)}</span>
          {/if}
          <span class="feed-at">
            {formatDateTime(row.created_at)}{#if row.read_at === null}・{t('notificationUnread')}{/if}
          </span>
          {#if row.kind === 'attachment_quota_warning' && data.organization?.me.is_admin}
            <span>
              <a class="btn is-sm is-quiet" href={resolve('/[slug]/admin', { slug })}>{t('notificationOpenAdmin')}</a>
            </span>
          {/if}
        </span>
        {#if row.read_at === null}
          <button
            class="btn is-sm is-quiet"
            type="button"
            data-notification-read
            aria-disabled={reading || loading}
            onclick={() => read(row.id)}
          >
            {t('notificationRead')}
          </button>
        {/if}
      </li>
    {/each}
  </ul>
{:else if loading}
  <EmptyState icon="clock" title={t('loading')} />
{:else if !failed}
  <EmptyState
    icon="bell"
    title={t(unreadOnly ? (next !== null ? 'notificationPageRead' : 'notificationUnreadEmpty') : 'notificationEmpty')}
  />
{/if}

{#if next !== null}
  <div class="form-actions">
    <button
      class="btn is-sm"
      type="button"
      aria-disabled={loading || reading}
      onclick={() => {
        if (!reading) void load(true);
      }}
    >
      {loading ? t('loading') : t('notificationMore')}
    </button>
  </div>
{:else if ended}
  <p class="action-note" tabindex="-1" bind:this={endNote}>{t('notificationEnd')}</p>
{/if}
