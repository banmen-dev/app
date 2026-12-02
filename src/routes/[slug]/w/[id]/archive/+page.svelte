<script lang="ts">
  import IssueTypeIcon from '../../../../../lib/components/IssueTypeIcon.svelte';
  import IssueKey from '../../../../../lib/components/IssueKey.svelte';
  import { tick } from 'svelte';
  import { invalidate } from '$app/navigation';
  import { page } from '$app/state';
  import { callOperation } from '../../../../../lib/api.ts';
  import Avatar from '../../../../../lib/components/Avatar.svelte';
  import EmptyState from '../../../../../lib/components/EmptyState.svelte';
  import Icon from '../../../../../lib/components/Icon.svelte';
  import LoadFailed from '../../../../../lib/components/LoadFailed.svelte';
  import PageHead from '../../../../../lib/components/PageHead.svelte';
  import { formatLocalDateTime } from '../../../../../lib/format.ts';
  import { isUnauthenticated, loginUrl } from '../../../../../lib/login-redirect.ts';
  import { showToast } from '../../../../../lib/toast.svelte.ts';
  import { t } from '../../../../../lib/vocabulary.svelte.ts';
  import {
    archiveRestoreConflictReasonOf,
    archiveToInbox,
    type ArchiveTask,
  } from '../../../../../shared/operations/task/index.ts';
  import type { PageProps } from './$types';

  // アーカイブの画面（design/archive.html）。自分たちで扱わない取り込んだタスクを並べ、行の「受信箱へ戻す」で戻せる（メンバーなら誰でも）。
  // 戻したタスクは届いた日時を戻した日時にして受信箱の先頭に並び、ポイント、期日、詳細、コメントは残っている。アーカイブしたタスクは、受信箱、バックログ、
  // スプリント、今日やること、検索、積載量には出ない。終了したワークスペースでは、戻す操作を出さない。
  // 戻した後は一覧を読み直す。戻す間は、ほかの操作を押しても無視する。
  // アーカイブに無いタスクが混じったとき（409）と、タスクが見つからないとき（404）は、何も戻さずに読み直す
  let { data }: PageProps = $props();

  const workspace = $derived(data.workspace);
  const archive = $derived(data.archive);
  const slug = $derived(page.params.slug ?? '');
  const canWrite = $derived(workspace !== null && workspace.closedAt === null);
  const tasks = $derived(archive?.tasks ?? []);

  let working = $state(false);
  let heading = $state<HTMLElement>();

  async function restore(task: ArchiveTask): Promise<void> {
    if (working || workspace === null) return;
    working = true;
    try {
      const result = await callOperation(archiveToInbox, { workspace_id: workspace.id, task_ids: [task.id] }, { slug });
      if (!result.ok && isUnauthenticated(result)) {
        window.location.assign(loginUrl(page.url));
        return;
      }
      if (result.ok) {
        showToast(t('archiveRestored', { title: task.title, inbox: t('inbox') }), 'check');
      } else if (result.error?.code === 'workspace_closed') {
        showToast(t('archiveRestoreClosed', { workspace: t('workspace') }), 'alert');
        await invalidate('app:workspace');
      } else if (
        result.error?.code === 'conflict' &&
        archiveRestoreConflictReasonOf(result.error.details) !== undefined
      ) {
        showToast(t('archiveRestoreStale', { archive: t('archive') }), 'alert');
      } else if (result.status === 404) showToast(t('archiveRestoreNotFound', { task: t('task') }), 'alert');
      else showToast(t('archiveRestoreFailed'), 'alert');
      await invalidate('app:archive');
    } finally {
      working = false;
    }
    // 押した行が消えて、フォーカスが body に落ちたら見出しへ移す
    await tick();
    if (document.activeElement === document.body || document.activeElement === null) {
      heading ??= document.querySelector<HTMLElement>('h1') ?? undefined;
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    }
  }
</script>

<svelte:head>
  {#if workspace && archive !== null}
    <title>
      {t('pageTitle', {
        page: t('archivePageName', { archive: t('archive'), name: workspace.name }),
        app: t('appName'),
      })}
    </title>
  {/if}
</svelte:head>

{#if workspace && archive === null}
  <LoadFailed inShell />
{:else if workspace && archive !== null}
  <PageHead
    title={t('archive')}
    narrowEyebrow={workspace.name}
    tallies={[{ icon: 'archive', label: t('archiveTallyArchived', { archive: t('archive') }), count: archive.total }]}
  />
  <p class="action-note">
    {t('archiveNote', {
      task: t('task'),
      workspace: t('workspace'),
      capacity: t('capacity'),
      today: t('pageToday'),
    })}
  </p>
  {#if tasks.length === 0}
    <EmptyState
      icon="archive"
      title={t('archiveEmptyTitle', { archive: t('archive') })}
      text={t('archiveEmptyText', { inbox: t('inbox'), backlog: t('backlog'), task: t('task') })}
    />
  {:else}
    <div class="book" role="list" aria-label={t('archiveListLabel', { archive: t('archive'), task: t('task') })}>
      {#each tasks as task (task.id)}
        <div class="entry" role="listitem" data-row-id={task.id}>
          <span aria-hidden="true"></span>
          <div class="entry-main">
            <span class="entry-title issue-type-title">
              <IssueTypeIcon type="subtask" /><IssueKey value={task.issue_key} /><span>{task.title}</span>
            </span>
            <span class="entry-meta">
              {#if /^https?:\/\//i.test(task.source_url)}
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 取り込み元の絶対 URL（http か https のものだけリンクにする） -->
                <a class="source-key is-wrap" href={task.source_url} target="_blank" rel="noopener noreferrer">
                  <Icon name="link" />
                  {task.source_key}
                </a>
              {:else}
                <span class="source-key is-wrap"><Icon name="link" /> {task.source_key}</span>
              {/if}
              <span>{task.connection_name}</span>
              {#if task.archived_at !== null}
                <span>
                  {task.archived_by === null
                    ? t('archivedAt', { date: formatLocalDateTime(task.archived_at), archive: t('archive') })
                    : t('archivedBy', {
                        name: task.archived_by.name,
                        date: formatLocalDateTime(task.archived_at),
                        archive: t('archive'),
                      })}
                </span>
              {/if}
              {#if task.is_source_done}
                <span class="chip is-ok"><Icon name="check" />{t('inboxSourceDone')}</span>
              {/if}
              {#if task.repository}
                <span>{task.repository.name}</span>
              {/if}
            </span>
          </div>
          <div class="entry-end">
            {#if task.assignee === null}
              <Avatar userId={null} />
            {:else}
              <Avatar userId={task.assignee.id} name={task.assignee.name} />
            {/if}
            {#if canWrite}
              <button
                class="btn is-sm"
                type="button"
                aria-disabled={working}
                aria-label={t('archiveBackLabel', { title: task.title, inbox: t('inbox') })}
                onclick={() => restore(task)}
              >
                {t('archiveBack', { inbox: t('inbox') })}
              </button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
    {#if archive.total > tasks.length}
      <p class="action-note">{t('archiveLimitNote', { shown: tasks.length, total: archive.total })}</p>
    {/if}
  {/if}
{/if}
