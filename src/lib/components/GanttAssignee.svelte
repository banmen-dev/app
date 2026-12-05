<script lang="ts">
  import { untrack } from 'svelte';
  import type { GanttRow } from '../gantt-display.ts';
  import type { GanttEditing } from '../gantt-edit.ts';
  import { taskAttributes } from '../task-attributes.svelte.ts';
  import { t } from '../vocabulary.svelte.ts';
  import AttrChip from './AttrChip.svelte';
  import Avatar from './Avatar.svelte';

  let { row, edit }: { row: GanttRow; edit: GanttEditing } = $props();
  const session = $derived(taskAttributes(edit.slug, edit.workspaceId, row.id));

  $effect(() =>
    session.attach({
      stale: () => edit.onstale(),
      rejected: async (_, reason) => {
        if (reason === 'completed' || reason === 'gone') await edit.reload();
      },
      saved: async () => {
        await edit.reload();
      },
    }),
  );
  $effect(() => {
    const assignee = row.assignee;
    const at = edit.loadedAt;
    const editor = session;
    untrack(() => editor.observeAssignee(assignee, at));
  });

  const selected = $derived(session.assignee.shown ?? row.assignee?.id ?? '');
  const options = $derived.by(() => {
    const entries = [{ value: '', text: t('unassigned') }];
    for (const { id, name } of session.candidates ?? []) entries.push({ value: id, text: name });
    const current = row.assignee;
    if (current && !entries.some(({ value }) => value === current.id)) {
      entries.push({
        value: current.id,
        text: session.candidates === null ? current.name : `${current.name}${t('leftMember')}`,
      });
    }
    return entries;
  });
  const text = $derived(
    selected === '' ? t('assignee') : (options.find(({ value }) => value === selected)?.text ?? t('assignee')),
  );

  // チップの左のアバター。名前が分からない担当（保存中に候補を読み直せなかった）には出さない（頭文字が「担」になるため）。
  // 候補を読んだうえで候補に居ない今の担当は、抜けた人として薄く出す
  const avatar = $derived.by(() => {
    if (selected === '') return null;
    const current = row.assignee;
    if (current?.id === selected) {
      const candidates = session.candidates;
      return { name: current.name, left: candidates !== null && !candidates.some(({ id }) => id === selected) };
    }
    const candidate = session.candidates?.find(({ id }) => id === selected);
    return candidate ? { name: candidate.name, left: false } : null;
  });

  function load(): void {
    void session.loadCandidates();
  }
</script>

<AttrChip
  attr={t('assignee')}
  {text}
  unset={selected === ''}
  {options}
  current={selected}
  onselect={(value) => {
    if (!edit.stale) session.assignee.choose(value, true);
  }}
  onopen={load}
  retry={session.candidatesFailed ? load : undefined}
  retrying={session.candidatesLoading}
  failedNote={t('assigneeCandidatesFailed', { assignee: t('assignee') })}
  busy={session.candidatesLoading}
  locked={edit.stale
    ? t('ganttRefreshFailed')
    : row.completed_at === null
      ? undefined
      : t('taskAssigneeDone', { task: t('task'), done: t('done'), assignee: t('assignee') })}
>
  {#snippet lead()}
    {#if avatar}<Avatar userId={selected} name={avatar.name} left={avatar.left} decorative />{/if}
  {/snippet}
</AttrChip>
