<script lang="ts">
  import { untrack } from 'svelte';
  import type { GanttRow } from '../gantt-display.ts';
  import type { GanttEditing } from '../gantt-edit.ts';
  import { assigneeOptions, assigneePeople } from '../gantt-assignee.ts';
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
  const people = $derived(assigneePeople(session.candidates, row.assignee));
  const person = (id: string) => people.find((entry) => entry.id === id);
  const options = $derived(
    assigneeOptions(people, edit.meId, {
      unassigned: t('unassigned'),
      me: (name) => t('assigneeMe', { name }),
      left: (name) => `${name}${t('leftMember')}`,
    }),
  );
  // 名前が分からない担当（保存中に候補を読み直せなかった）は、頭文字のアバターを作れないので空のアバターにし、名前を「担当」で伝える。
  // アバターは title を持たせない（untitled）。ボタンの title（名前か押せない理由）をアバターの title が隠すため
  const chosen = $derived(selected === '' ? undefined : person(selected));
  const text = $derived(
    selected === ''
      ? t('unassigned')
      : chosen === undefined
        ? t('assignee')
        : chosen.left
          ? `${chosen.name}${t('leftMember')}`
          : chosen.name,
  );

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
  searchable
  iconOnly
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
    {#if chosen}
      <Avatar userId={selected} name={chosen.name} left={chosen.left} decorative untitled />
    {:else}
      <!-- 担当なしと、名前が分からない担当は、空のアバター（.avatar.is-none）にする -->
      <Avatar userId={null} decorative untitled />
    {/if}
  {/snippet}
  {#snippet optionLead(value: string)}
    {@const entry = value === '' ? undefined : person(value)}
    {#if entry}
      <Avatar userId={value} name={entry.name} left={entry.left} decorative untitled />
    {:else}
      <Avatar userId={null} decorative untitled />
    {/if}
  {/snippet}
</AttrChip>
