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
  // 一覧の人。名前は表示の名前（自分の「（自分）」を付ける前）、left は抜けた人（候補を読んだうえで候補に居ない今の担当）
  const people = $derived.by(() => {
    const entries = (session.candidates ?? []).map(({ id, name }) => ({ id, name, left: false }));
    const current = row.assignee;
    if (current && !entries.some(({ id }) => id === current.id)) {
      entries.push({ id: current.id, name: current.name, left: session.candidates !== null });
    }
    return entries;
  });
  const person = (id: string) => people.find((entry) => entry.id === id);
  // 担当なし、自分、ほかの人（候補の順）の順に並べる（Jira の担当の一覧と同じ並び）
  const options = $derived.by(() => {
    const entries = [{ value: '', text: t('unassigned') }];
    const me = edit.meId === null ? undefined : person(edit.meId);
    if (me !== undefined) entries.push({ value: me.id, text: t('assigneeMe', { name: me.name }) });
    for (const { id, name, left } of people) {
      if (id === edit.meId) continue;
      entries.push({ value: id, text: left ? `${name}${t('leftMember')}` : name });
    }
    return entries;
  });
  // 名前が分からない担当（保存中に候補を読み直せなかった）は、頭文字のアバターを作れないので空のアバターにし、名前を「担当」で伝える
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
      <Avatar userId={selected} name={chosen.name} left={chosen.left} decorative />
    {:else}
      <!-- 担当なしと、名前が分からない担当は、空のアバター（.avatar.is-none）にする -->
      <Avatar userId={null} decorative />
    {/if}
  {/snippet}
  {#snippet optionLead(value: string)}
    {@const entry = value === '' ? undefined : person(value)}
    {#if entry}
      <Avatar userId={value} name={entry.name} left={entry.left} decorative />
    {:else}
      <Avatar userId={null} decorative />
    {/if}
  {/snippet}
</AttrChip>
