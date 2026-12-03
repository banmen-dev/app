<script lang="ts">
  import { displayIssueType, issueIconWord } from '../issue-type-icon.ts';
  import IssueTypeIcon from './IssueTypeIcon.svelte';
  import { onDestroy, tick, untrack } from 'svelte';
  import { MediaQuery, SvelteMap, type SvelteSet } from 'svelte/reactivity';
  import { epicGet } from '../../shared/operations/epic/index.ts';
  import { storyGet } from '../../shared/operations/story/index.ts';
  import { taskCreateConflictReasonOf } from '../../shared/operations/task/index.ts';
  import type { GanttView } from '../../shared/operations/task/gantt-view.ts';
  import { callOperation } from '../api.ts';
  import { BacklogDnd } from '../backlog-dnd.svelte.ts';
  import { ROOT, resolveDrop, type DragItem, type Drop, type DropRow } from '../backlog-drop.ts';
  import { backlogDraftKinds, readBacklogDraftKind, writeDraftKind, type BacklogDraftKind } from '../draft-kind.ts';
  import { focusIsFree, focusPageHeading } from '../focus-heading.ts';
  import { ganttDetailHref, type GanttRow } from '../gantt-display.ts';
  import {
    GANTT_INSERT_DRAFT_ID,
    GANTT_ROOT_DRAFT_ID,
    createGanttRow,
    ganttFollowingRowStatus,
    ganttTitleProblem,
    ganttTreeIndex,
    moveGanttRow,
    type GanttEditing,
    type GanttTableRow,
    type GanttSection,
  } from '../gantt-edit.ts';
  import {
    ganttGaps,
    type GanttFollowingRow,
    type GanttGap,
    type GanttInsertKind,
    type GanttInsertPosition,
  } from '../gantt-insert.ts';
  import { moveFailureMessage } from '../move-failure.ts';
  import { focusRestored, focusSkipped, removeFromList } from '../task-removal.ts';
  import { showToast } from '../toast.svelte.ts';
  import { trackStoryOrder, trackTaskOrder } from '../task-order.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Avatar from './Avatar.svelte';
  import DraftDue from './DraftDue.svelte';
  import DraftRow, { DraftRowState } from './DraftRow.svelte';
  import GanttAssignee from './GanttAssignee.svelte';
  import Icon from './Icon.svelte';
  import MoveParentDialog from './MoveParentDialog.svelte';
  import RowMenu, { type RowMenuItem } from './RowMenu.svelte';
  import TreeDeleteDialog from './TreeDeleteDialog.svelte';

  let {
    view,
    rows,
    sections,
    canDraft,
    canDraftAtRoot,
    href,
    edit,
    collapsed,
    heights,
    insertBefore = $bindable(),
  }: {
    view: GanttView;
    rows: GanttTableRow[];
    sections: GanttSection<GanttTableRow>[];
    canDraft: boolean;
    canDraftAtRoot: boolean;
    href: string;
    edit?: GanttEditing;
    collapsed: SvelteSet<string>;
    heights: SvelteMap<string, number>;
    insertBefore?: string | null;
  } = $props();

  const descriptionId = $props.id();

  function toggle(id: string) {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
  }

  const narrow = new MediaQuery('(max-width: 760px)');
  const medium = new MediaQuery('(max-width: 1000px)');
  const compact = $derived(narrow.current || (edit !== undefined && medium.current));
  type CreateDraft<Kind extends BacklogDraftKind = BacklogDraftKind> = {
    kind: Kind;
    due: string | null;
    draft: DraftRowState;
  };
  let root = $state<CreateDraft>();
  let rootTrigger = $state<HTMLButtonElement>();
  let rootCell = $state<HTMLTableCellElement>();
  let rememberedRootKind = readBacklogDraftKind();
  // 折り畳みで行を外しても入力と送信状態を残す。入れ物の変更を描画の依存にはしない。
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const storyDrafts = new Map<string, DraftRowState>();

  function storyDraft(id: string) {
    let draft = storyDrafts.get(id);
    if (draft === undefined) {
      draft = new DraftRowState();
      storyDrafts.set(id, draft);
    }
    return draft;
  }
  let rememberedInsertKind = readBacklogDraftKind();
  const gaps = $derived(edit?.canMove ? ganttGaps(rows, collapsed) : undefined);
  const nextGap = $derived.by(() => {
    const below = new SvelteMap<string, GanttGap>();
    let issueId: string | undefined;
    for (const row of rows) {
      const gap = gaps?.get(row.id);
      if (gap) {
        below.set(gap.aboveId, gap);
        if (issueId && below.get(issueId) === undefined) below.set(issueId, gap);
      }
      if (row.kind !== 'task') issueId = row.kind === 'story' ? row.id : undefined;
    }
    return below;
  });
  let insertion = $state<
    CreateDraft<GanttInsertKind> & {
      aboveId: string;
      belowId: string | null;
      positions: GanttInsertPosition[];
      trigger: HTMLButtonElement;
      triggerRow: string;
      workspaceId: string | undefined;
      following?: GanttFollowingRow;
      leftWhileSending?: boolean;
    }
  >();
  const rootBlocked = $derived(
    edit?.stale ? t('ganttRefreshFailed') : insertion?.draft.sending ? t('treeAddSending') : undefined,
  );
  let insertInput = $state<ReturnType<typeof DraftRow>>();
  let insertCell = $state<HTMLTableCellElement>();

  function chooseKind(form: CreateDraft, kind: BacklogDraftKind) {
    form.kind = kind;
    form.draft.error = null;
    rememberedRootKind = kind;
    if (kind !== 'task') rememberedInsertKind = kind;
    writeDraftKind(kind);
  }

  async function openRootDraft() {
    if (rootBlocked) return;
    clearInsertion(false);
    root = { kind: rememberedRootKind, due: null, draft: new DraftRowState() };
    await tick();
    insertInput?.focus();
    if (narrow.current) rootCell?.scrollIntoView({ block: 'nearest' });
  }

  async function rootKeydown(event: KeyboardEvent) {
    if (!root || event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    if (root.draft.sending) return;
    root = undefined;
    await tick();
    rootTrigger?.focus();
  }

  async function addAtRoot(title: string) {
    const current = root;
    if (!current) return t('ganttRefreshFailed');
    const error = await add(current.kind, title, null, current.due);
    if (error === null) current.due = null;
    return error;
  }

  async function openInsertion(gap: GanttGap, trigger: HTMLButtonElement, triggerRow: string) {
    if (insertion?.draft.sending || root?.draft.sending) return;
    root = undefined;
    const remembered = readBacklogDraftKind();
    const preferred = remembered === 'task' ? rememberedInsertKind : remembered;
    const kind = gap.positions.find((position) => position.kind === preferred)?.kind ?? gap.positions[0]!.kind;
    insertion = {
      ...gap,
      kind,
      due: null,
      draft: new DraftRowState(),
      trigger,
      triggerRow,
      workspaceId: edit?.workspaceId,
    };
    insertBefore = gap.belowId;
    await tick();
    insertInput?.focus();
    showInsertion();
  }

  function showInsertion() {
    if (narrow.current) insertCell?.scrollIntoView({ block: 'nearest' });
  }

  function closeInsertion(returnFocus = false) {
    if (!insertion) return;
    if (insertion.draft.sending) {
      if (!returnFocus) insertion.leftWhileSending = true;
      return;
    }
    clearInsertion(returnFocus);
  }

  function clearInsertion(returnFocus: boolean) {
    if (!insertion) return;
    const { trigger, triggerRow } = insertion;
    insertion = undefined;
    insertBefore = undefined;
    if (!returnFocus) return;
    if (trigger.isConnected && trigger.getClientRects().length > 0) {
      trigger.focus();
    } else {
      const menu = document.querySelector<HTMLButtonElement>(`[data-row-id="${CSS.escape(triggerRow)}"] .row-menu-btn`);
      if (menu) menu.focus();
      else focusPageHeading();
    }
  }

  $effect(() => {
    const workspaceId = edit?.workspaceId;
    if (!canDraft || (insertion && insertion.workspaceId !== workspaceId)) {
      insertion = undefined;
      insertBefore = undefined;
    } else if (insertion?.leftWhileSending && !insertion.draft.sending && insertion.draft.error === null) {
      untrack(() => closeInsertion());
    }
  });

  $effect(() => {
    if (!canDraftAtRoot) root = undefined;
  });

  function insertionKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    closeInsertion(true);
  }

  let pointerDown = false;
  function insertionFocusout(event: FocusEvent) {
    // 行を押す途中で起票欄を外すと、クリックより先に押した行が動く。
    if (!pointerDown && event.relatedTarget instanceof Node && !insertCell?.contains(event.relatedTarget)) {
      closeInsertion();
    }
  }

  function insertionClick(event: MouseEvent) {
    // メニューの項目を選ぶと、そのクリックの中で起票欄が開く。
    if (event.target instanceof Element && !event.target.closest('[data-gantt-insert-trigger], [role="menuitem"]')) {
      if (!insertCell?.contains(event.target)) closeInsertion();
    }
  }

  async function insert(title: string) {
    const editing = edit;
    const current = insertion;
    const position = current?.positions.find(({ kind }) => kind === current.kind);
    if (!editing?.canMove) return t('ganttRefreshFailed');
    if (!current || !position) return t('ganttInsertPositionGone');
    const followingStatus = current.following ? await ganttFollowingRowStatus(editing, current.following) : null;
    if (!alive || insertion !== current || !edit?.canMove) return t('ganttRefreshFailed');
    const result =
      followingStatus === null
        ? await createGanttRow(editing, position.kind, title, null, position, current.due)
        : undefined;
    if (!alive || insertion !== current) return null;

    if (!result?.ok) {
      const status = result?.status ?? followingStatus;
      if (status === 401) editing.onstale();
      if (result?.error?.code === 'workspace_closed') {
        showToast(t('workspaceClosedReadOnly', { workspace: t('workspace') }), 'alert');
        editing.onstale();
        return null;
      }
      if (status !== 404 && status !== 409) {
        return t(position.kind === 'epic' ? 'epicCreateFailed' : 'storyCreateFailed');
      }
      if (!(await editing.reload(false))) return t('ganttRefreshFailed');
      if (insertion === current) {
        const before = current.belowId ? gaps?.get(current.belowId) : undefined;
        const gap =
          before && before.following.parentId === current.following?.parentId ? before : nextGap.get(current.aboveId);
        // 位置を読み直しても、入力していた種類と親を保てる隙間だけを使う。
        const target = gap?.positions.some(
          ({ kind, parentId }) => kind === position.kind && parentId === position.parentId,
        )
          ? gap
          : undefined;
        current.positions = target?.positions ?? [];
        if (target) {
          current.aboveId = target.aboveId;
          current.belowId = target.belowId;
          current.following = target.following;
          insertBefore = target.belowId;
        }
      }
      return t(current.positions.length === 0 ? 'ganttInsertPositionGone' : 'ganttInsertChanged');
    }

    current.due = null;
    const createdId =
      'epic' in result.data ? result.data.epic.id : 'story' in result.data ? result.data.story.id : undefined;
    const refreshed = await editing.reload(false);
    if (insertion !== current) return null;
    if (!refreshed || !createdId) {
      showToast(t('ganttCreateReloadFailed'), 'alert');
      clearInsertion(!current.leftWhileSending);
      return null;
    }
    const at = rows.findIndex(({ id }) => id === createdId);
    if (at < 0) {
      showToast(t('ganttInsertOutsideWindow'), 'check');
      current.positions = current.positions.map((choice) =>
        choice.parentId === position.parentId && (choice.kind === 'epic') === (position.kind === 'epic')
          ? { ...choice, afterId: createdId }
          : choice,
      );
      return null;
    }

    const below = rows[at + 1]?.id ?? null;
    current.aboveId = createdId;
    current.belowId = below;
    const gap = below === null ? undefined : gaps?.get(below);
    current.following = gap?.following;
    current.positions = gap?.positions.some(({ kind }) => kind === position.kind)
      ? gap.positions
      : current.positions
          .filter(
            (choice) =>
              choice.parentId === position.parentId && (choice.kind === 'epic') === (position.kind === 'epic'),
          )
          .map((choice) => ({ ...choice, afterId: createdId }));
    // 新しい課題のサブタスク欄がある場合も、起票欄は作成した行のすぐ下に置く。
    insertBefore =
      position.kind !== 'epic' && !collapsed.has(createdId) && rows[at]?.completed_at === null
        ? `draft:${createdId}`
        : below;
    await tick();
    if (!current.leftWhileSending) showInsertion();
    return null;
  }

  let moving = $state(false);
  let readingDelete = false;
  let alive = true;
  onDestroy(() => (alive = false));
  let taskParentDialog = $state<ReturnType<typeof MoveParentDialog<GanttRow>>>();
  let storyParentDialog = $state<ReturnType<typeof MoveParentDialog<GanttRow>>>();
  let deleteDialog = $state<ReturnType<typeof TreeDeleteDialog>>();
  let deletedKind: 'epic' | 'story';
  const index = $derived(ganttTreeIndex(view));
  const epicChoices = $derived(view.parent_choices?.epics ?? []);
  const storyChoices = $derived(view.parent_choices?.stories ?? []);
  const epicChoicesById = $derived(new SvelteMap(epicChoices.map((epic) => [epic.id, epic])));
  const storiesById = $derived(new SvelteMap(storyChoices.map((story) => [story.id, story])));
  const openEpics = $derived(epicChoices.filter((epic) => !epic.completed));
  const openStories = $derived(
    storyChoices
      .filter((story) => !story.completed)
      .map((story) => ({
        id: story.id,
        title: story.title,
        issue_type: story.issue_type,
        group: story.epic_id === null ? null : (epicChoicesById.get(story.epic_id) ?? null),
      })),
  );
  const completedStoryReason = () => t('ganttMoveParentDone', { story: t('issue'), done: t('done') });
  const completedEpicReason = () => t('ganttMoveEpicDone', { epic: t('epic'), story: t('story'), done: t('done') });
  const storyCreateReason = () => t('ganttCreateParentDone', { story: t('issue'), task: t('task'), done: t('done') });
  const dnd = new BacklogDnd({
    index: () => index,
    enabled: () => edit?.canMove === true && !moving,
    onDrop: (drop) => applyDrop(drop),
    onStale: () => showToast(t('moveReloaded'), 'alert'),
    onBlockedDrop(item, target) {
      const current = index;
      if (item.kind === 'story') {
        const parent =
          target.kind === 'epic' ? target.id : target.kind === 'story' ? current.storyParent.get(target.id) : undefined;
        if (parent && parent !== current.storyParent.get(item.id) && !current.openEpic.has(parent)) {
          showToast(completedEpicReason(), 'alert');
        }
        return;
      }
      if (item.kind !== 'task') return;
      const parent =
        target.kind === 'story' ? target.id : target.kind === 'task' ? current.taskParent.get(target.id) : undefined;
      if (
        parent &&
        parent !== current.taskParent.get(item.id) &&
        storyChoices.some((choice) => choice.id === parent && choice.completed)
      ) {
        showToast(completedStoryReason(), 'alert');
      }
    },
  });

  $effect(() => {
    void view;
    void edit?.canMove;
    untrack(() => dnd.reset());
  });

  function measureDraft(id: string) {
    return (node: HTMLElement) => {
      const update = () => heights.set(id, node.getBoundingClientRect().height);
      const observer = new ResizeObserver(update);
      observer.observe(node);
      update();
      return () => {
        observer.disconnect();
        heights.delete(id);
      };
    };
  }

  const rootDrop = $derived<DropRow | undefined>(
    dnd.item?.kind === 'task'
      ? { kind: 'slot', parent: 'task-root' }
      : dnd.item?.kind === 'story'
        ? { kind: 'slot', parent: 'story-root' }
        : undefined,
  );

  function parentOf(row: DragItem) {
    if (row.kind === 'epic') return ROOT;
    return (row.kind === 'task' ? index.taskParent : index.storyParent).get(row.id) ?? ROOT;
  }

  function siblingsOf(row: DragItem) {
    const parent = parentOf(row);
    if (row.kind === 'epic') return index.model.epics;
    return (row.kind === 'task' ? index.model.taskLists : index.storyIds)[parent] ?? [];
  }

  async function saveMove(row: DragItem, parentId: string | null, afterId?: string | null, trigger?: HTMLElement) {
    const editing = edit;
    if (!editing?.canMove || moving) return;
    if (
      row.kind === 'story' &&
      (parentId ?? ROOT) !== parentOf(row) &&
      parentOf(row) !== ROOT &&
      !index.openEpic.has(parentOf(row))
    ) {
      showToast(completedEpicReason(), 'alert');
      return;
    }
    moving = true;
    const title = rows.find(({ id }) => id === row.id)?.title;
    try {
      const result = await moveGanttRow(editing, row, parentId, afterId);
      if (!alive) return;
      if (result.ok) {
        if ((parentId ?? ROOT) !== parentOf(row) && parentId !== null) {
          collapsed.delete(parentId);
          if (row.kind === 'task') {
            const epicId = storiesById.get(parentId)?.epic_id;
            if (epicId) collapsed.delete(epicId);
          }
        }
        if (title !== undefined) showToast(t('ganttMoved', { title }), 'check');
        await editing.reload();
      } else if (result.status === 401 || result.error?.code === 'workspace_closed') {
        if (result.status !== 401) showToast(moveFailureMessage(result, row.kind), 'alert');
        editing.onstale();
      } else {
        showToast(moveFailureMessage(result, row.kind), 'alert');
        await editing.reload();
      }
      await tick();
      if (alive && trigger && focusIsFree()) {
        if (trigger.isConnected) trigger.focus();
        else focusPageHeading();
      }
    } finally {
      moving = false;
    }
  }

  function applyDrop({ move, mark }: Drop, trigger?: HTMLElement) {
    // 表示の期間外にある兄弟も、その行の前へ落とすために直前の ID を使う。
    const targetId = mark.operation === 'before' && 'id' in mark.row ? mark.row.id : undefined;
    const target = targetId === undefined ? undefined : rows.find(({ id }) => id === targetId);
    void saveMove(move, move.parentId, target?.previous_id === undefined ? move.afterId : target.previous_id, trigger);
  }

  function nudge(row: GanttRow, neighbor: string, edge: 'before' | 'after', trigger: HTMLElement): void {
    const drop = resolveDrop(index, row, { kind: row.kind, id: neighbor }, edge);
    if (drop) applyDrop(drop, trigger);
  }

  function menuItems(row: GanttRow): RowMenuItem[] {
    if (edit?.stale) return [];
    const items: RowMenuItem[] = [];
    if (row.kind === 'story' && row.completed_at !== null) {
      items.push({
        key: 'add-task',
        label: t('treeAddTask', { task: t('task') }),
        icon: 'plus',
        reason: storyCreateReason(),
        onselect: () => {},
      });
    }
    if (row.kind !== 'task') {
      const above = gaps?.get(row.id);
      const below = nextGap.get(row.id);
      for (const [gap, key, label] of [
        [above, 'add-above', 'ganttAddAbove'],
        [below, 'add-below', 'ganttAddBelow'],
      ] as const) {
        if (gap)
          items.push({
            key,
            label: t(label),
            icon: 'plus',
            disabled: insertion?.draft.sending || root?.draft.sending,
            onselect: (trigger) => void openInsertion(gap, trigger, row.id),
          });
      }
    }
    if (edit?.canMove && (row.kind !== 'task' || row.completed_at === null)) {
      const siblings = siblingsOf(row);
      const at = siblings.indexOf(row.id);
      const up = siblings[at - 1];
      const down = siblings[at + 1];
      items.push(
        {
          key: 'up',
          label: t('moveUp'),
          icon: 'up',
          disabled: moving || up === undefined,
          onselect: (trigger) => nudge(row, up!, 'before', trigger),
        },
        {
          key: 'down',
          label: t('moveDown'),
          icon: 'down',
          disabled: moving || down === undefined,
          onselect: (trigger) => nudge(row, down!, 'after', trigger),
        },
      );
      if (row.kind !== 'epic') {
        const current = parentOf(row);
        const task = row.kind === 'task';
        const blocked = !task && current !== ROOT && !index.openEpic.has(current);
        items.push({
          key: 'parent',
          label: t('moveParent'),
          icon: 'swap',
          disabled: moving || (current === ROOT && (task ? openStories.length : openEpics.length) === 0),
          reason: blocked
            ? completedEpicReason()
            : task && current === ROOT && openStories.length === 0 && storyChoices.length > 0
              ? completedStoryReason()
              : undefined,
          onselect: (trigger) => (task ? taskParentDialog : storyParentDialog)?.show(trigger, row, current || null),
        });
      }
    }
    if (row.can_delete) {
      items.push({
        key: 'delete',
        label: t(`${row.kind}Delete`, {
          [row.kind]: row.kind === 'story' ? t(issueIconWord(row.issue_type ?? 'story')) : t(row.kind),
        }),
        icon: 'trash',
        danger: true,
        onselect: (trigger, keyboard) => void remove(row, trigger, keyboard),
      });
    }
    return items;
  }

  async function add(kind: BacklogDraftKind, title: string, storyId: string | null, due?: string | null) {
    const failure = kind === 'epic' ? 'epicCreateFailed' : kind === 'task' ? 'taskCreateFailed' : 'storyCreateFailed';
    const editing = edit;
    if (!editing) return t(failure);
    if (editing.stale) return t('ganttRefreshFailed');
    const result = await createGanttRow(editing, kind, title, storyId, undefined, due);
    if (!alive) return null;
    if (result.ok) {
      const refreshed = await editing.reload(false);
      if (!alive) return null;
      if (!refreshed) {
        showToast(t('ganttCreateReloadFailed'), 'alert');
      } else if (storyId === null) {
        showToast(t('createSheetCreated', { kind: t(kind), title }), 'check');
      }
      return null;
    }
    if (result.status === 401) editing.onstale();
    if (result.error?.code === 'workspace_closed') {
      editing.onstale();
      return t('workspaceClosedReadOnly', { workspace: t('workspace') });
    }
    if (result.status === 409 && taskCreateConflictReasonOf(result.error?.details) === 'subtask_cannot_have_children') {
      await editing.reload();
      return t('subtaskCannotHaveChildren', { task: t('task') });
    }
    if (storyId !== null && result.status === 409 && result.error?.code === 'conflict') {
      showToast(storyCreateReason(), 'alert');
      await editing.reload();
      if (alive && focusIsFree()) focusPageHeading();
      return storyCreateReason();
    }
    return t(failure);
  }

  async function remove(row: GanttRow, trigger: HTMLElement, keyboard: boolean) {
    const editing = edit;
    if (!editing || editing.stale || readingDelete) return;
    const options = { slug: editing.slug };
    const workspace_id = editing.workspaceId;
    readingDelete = true;
    try {
      if (row.kind === 'task') {
        await removeFromList({
          slug: editing.slug,
          workspaceId: workspace_id,
          taskId: row.id,
          title: row.title,
          keyboard,
          reload: async () => {
            await editing.reload();
          },
          onstale: editing.onstale,
          onskipped: focusSkipped,
          onrestored: async (id, focus) => {
            await editing.reload();
            await focusRestored(id, focus && alive);
          },
        });
        return;
      }
      const result =
        row.kind === 'epic'
          ? await callOperation(epicGet, { workspace_id, epic_id: row.id }, options)
          : await callOperation(storyGet, { workspace_id, story_id: row.id }, options);
      if (!alive) return;
      if (!result.ok || !result.data.can_delete) {
        if (!result.ok && result.status === 401) editing.onstale();
        else showToast(result.ok ? t('taskDeleteForbidden', { leader: t('leader') }) : t('taskDeleteFailed'), 'alert');
        return;
      }
      const data = result.data;
      const children = data.children;
      deletedKind = row.kind;
      deleteDialog?.show(
        {
          kind: row.kind,
          issueType: row.kind === 'story' ? row.issue_type : undefined,
          id: row.id,
          title: row.title,
          stories: 'stories' in children ? children.stories : 0,
          tasks: children.tasks,
          canDeleteChildren: data.can_delete_children,
          cleared: row.kind === 'epic' && 'completed_at' in data && data.completed_at != null,
        },
        trigger,
      );
    } finally {
      readingDelete = false;
    }
  }
</script>

<svelte:window
  onpointerdown={() => (pointerDown = true)}
  onpointerup={() => (pointerDown = false)}
  onpointercancel={() => (pointerDown = false)}
  onblur={() => (pointerDown = false)}
  onkeydown={(event) => {
    if (event.key === 'Tab') pointerDown = false;
  }}
  onclick={insertionClick}
/>

{#snippet assignee(row: GanttRow)}
  {#if edit && row.kind === 'task'}
    <GanttAssignee {row} {edit} />
  {:else if row.assignee}
    <Avatar userId={row.assignee.id} name={row.assignee.name} />
  {:else}
    <span class="visually-hidden">{t('unassigned')}</span>
  {/if}
{/snippet}

{#snippet menu(row: GanttRow)}
  {#if edit}
    {@const items = menuItems(row)}
    {#if items.length > 0}<RowMenu title={row.title} {items} />{/if}
  {/if}
{/snippet}

{#snippet state(done: boolean, overdue: boolean)}
  {#if done}
    <Icon name="check" /> {t('done')}
  {:else if overdue}
    <span class="chip is-danger"><Icon name="alert" />{t('overdue')}</span>
  {:else}
    {t('ganttOpen')}
  {/if}
{/snippet}

{#snippet createForm(
  form: CreateDraft,
  kinds: readonly BacklogDraftKind[],
  label: string,
  inactive: boolean,
  create: (title: string) => Promise<string | null>,
  focusAfterSubmit: () => boolean,
)}
  <DraftRow
    bind:this={insertInput}
    draft={form.draft}
    {inactive}
    {label}
    placeholder={t('ganttInsertPlaceholder')}
    hint={form.kind === 'story' ? t('storyTitleDraftHint', { example: t('storyTitleExample') }) : undefined}
    submitLabel={t('ganttCreate')}
    {focusAfterSubmit}
    problem={(title) => ganttTitleProblem(form.kind, title)}
    {create}
  >
    {#snippet lead(locked)}
      <select
        class="select"
        aria-label={t('treeAddKind')}
        value={form.kind}
        disabled={locked}
        onchange={(event) => {
          const kind = kinds.find((choice) => choice === event.currentTarget.value);
          if (kind) chooseKind(form, kind);
        }}
      >
        {#each kinds.length === 0 ? [form.kind] : kinds as kind (kind)}
          <option value={kind}>{t(kind)}</option>
        {/each}
      </select>
    {/snippet}
    {#snippet attrs(sending)}
      <div class="draft-attrs">
        <DraftDue
          bind:due={form.due}
          clock={{ today: view.today, weekStart: view.week_start }}
          locked={sending ? t('treeAddSending') : inactive ? t('ganttRefreshFailed') : undefined}
        />
      </div>
    {/snippet}
  </DraftRow>
{/snippet}

<table
  class="gantt-table"
  aria-label={t('ganttTitle')}
  aria-busy={moving}
  {@attach trackTaskOrder}
  {@attach trackStoryOrder}
>
  <colgroup><col class="is-title" /><col class="is-who" /><col class="is-state" /></colgroup>
  <thead>
    <tr>
      <th scope="col" class="gantt-title">{t('ganttRowTitle')}</th>
      <th scope="col" class="gantt-who">{t('assignee')}</th>
      <th scope="col" class="gantt-state">{t('ganttState')}</th>
    </tr>
  </thead>
  {#each sections as section (section.id)}
    <tbody aria-label={section.label} {@attach edit?.canMove ? () => dnd.monitor() : undefined}>
      {#if section.label !== undefined}
        <tr class="gantt-group">
          <th scope="rowgroup" colspan={compact ? 1 : 3} title={section.label}>{section.label}</th>
        </tr>
      {/if}
      {#each section.rows as row (row.id)}
        {#if row.kind === 'insert' && insertion}
          <tr class="gantt-draft gantt-insert-draft" {@attach measureDraft(GANTT_INSERT_DRAFT_ID)}>
            <td
              colspan={compact ? 1 : 3}
              bind:this={insertCell}
              onkeydown={insertionKeydown}
              onfocusout={insertionFocusout}
              onfocusin={() => {
                if (insertion) insertion.leftWhileSending = false;
              }}
            >
              {@render createForm(
                insertion,
                insertion.positions.map(({ kind }) => kind),
                t('ganttInsert'),
                !edit?.canMove || insertion.positions.length === 0,
                insert,
                () => insertion?.leftWhileSending !== true,
              )}
            </td>
          </tr>
        {:else if row.kind === 'draft'}
          <tr class="gantt-draft" {@attach measureDraft(row.id)}>
            <td colspan={compact ? 1 : 3} style:--row-indent={`calc(${row.story.depth + 1} * var(--space-4))`}>
              <DraftRow
                draft={storyDraft(row.story.id)}
                inactive={edit?.stale}
                label={t('treeAddTask', { task: t('task') })}
                name={t('treeAddTaskUnder', { task: t('task'), title: row.story.title })}
                placeholder={compact ? t('ganttDraftPlaceholder') : undefined}
                problem={(title) => ganttTitleProblem('task', title)}
                create={(title) => add('task', title, row.story.id)}
              />
            </td>
          </tr>
        {:else if row.kind !== 'insert'}
          {@const gap = gaps?.get(row.id)}
          <tr
            class:is-dragging={dnd.isDragging(row.kind, row.id)}
            data-row-id={row.id}
            style:--row-indent={`calc(${row.depth} * var(--space-4) + var(--space-2))`}
            data-drop={dnd.markOf(row)}
            {@attach edit?.canMove ? dnd.target(row) : undefined}
          >
            <th scope="row" class="gantt-title">
              {#if gap && !dnd.item && insertBefore !== row.id}
                <button
                  class="gantt-gap"
                  data-gantt-insert-trigger
                  type="button"
                  tabindex="-1"
                  aria-label={t('ganttAddAboveRow', { title: row.title })}
                  aria-disabled={insertion?.draft.sending || root?.draft.sending}
                  onclick={(event) => void openInsertion(gap, event.currentTarget, row.id)}
                >
                  <span><Icon name="plus" /></span>
                </button>
              {/if}
              <span class="gantt-title-in" style:--row-indent={`calc(${row.depth} * var(--space-4))`}>
                {#if edit?.canMove && (row.kind !== 'task' || !row.done)}
                  <span class="grip" aria-hidden="true" {@attach dnd.handle(row)}><Icon name="grip" /></span>
                {/if}
                {#if row.hasChildren || (canDraft && row.kind === 'story' && !row.done)}
                  <button
                    class="tree-caret"
                    type="button"
                    aria-expanded={!collapsed.has(row.id)}
                    aria-label={t(collapsed.has(row.id) ? 'ganttExpand' : 'ganttCollapse', { title: row.title })}
                    onclick={() => toggle(row.id)}
                  >
                    <Icon name="chevron" />
                  </button>
                {:else}
                  <span class="gantt-caret-gap" aria-hidden="true"></span>
                {/if}
                <IssueTypeIcon
                  id={`${descriptionId}-${row.id}-issue-type`}
                  type={displayIssueType(row.kind, row.issue_type)}
                />
                <!-- eslint-disable svelte/no-navigation-without-resolve -- href は画面で resolve した経路に引き出しのクエリを足す -->
                <a
                  href={ganttDetailHref(href, row)}
                  title={row.title}
                  aria-describedby={`${descriptionId}-${row.id}`}
                  data-task-id={row.kind === 'task' ? row.id : undefined}
                  data-story-id={row.kind === 'story' ? row.id : undefined}
                  data-epic-id={row.kind === 'epic' ? row.id : undefined}
                  data-sveltekit-reset="false"
                >
                  <span>{row.title}</span>
                </a>
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
                {#if !compact}{@render menu(row)}{/if}
              </span>
              {#if compact}
                <span class="gantt-compact-meta">
                  {#if edit}
                    <span class="gantt-compact-assignee">{@render assignee(row)}</span>
                    <span class="gantt-compact-state">{@render state(row.done, row.overdue)}</span>
                    <span class="gantt-compact-menu">{@render menu(row)}</span>
                  {:else}
                    {@render assignee(row)}{@render state(row.done, row.overdue)}
                  {/if}
                </span>
              {/if}
              <span class="visually-hidden" id={`${descriptionId}-${row.id}`}>
                {t('ganttKindAndPeriod', {
                  kind: t(issueIconWord(displayIssueType(row.kind, row.issue_type))),
                  period: row.description,
                })}
              </span>
            </th>
            <td class="gantt-who">
              {#if !compact}{@render assignee(row)}{/if}
            </td>
            <td class="gantt-state">
              {#if !compact}{@render state(row.done, row.overdue)}{/if}
            </td>
          </tr>
        {/if}
      {/each}
    </tbody>
  {/each}
  {#if edit && canDraftAtRoot}
    <tfoot>
      <tr
        class="gantt-draft gantt-root-draft"
        class:gantt-insert-draft={root !== undefined}
        data-drop={rootDrop ? dnd.markOf(rootDrop) : undefined}
        {@attach measureDraft(GANTT_ROOT_DRAFT_ID)}
        {@attach rootDrop ? dnd.target(rootDrop) : undefined}
      >
        <td colspan={compact ? 1 : 3} bind:this={rootCell} onkeydown={rootKeydown}>
          {#if root}
            {@render createForm(
              root,
              backlogDraftKinds,
              t('ganttRootCreate'),
              edit.stale,
              addAtRoot,
              () => rootCell?.contains(document.activeElement) === true,
            )}
          {:else}
            <button
              class="btn is-sm is-quiet gantt-root-create"
              type="button"
              bind:this={rootTrigger}
              aria-label={t('ganttRootCreate')}
              aria-expanded="false"
              aria-disabled={rootBlocked !== undefined}
              aria-describedby={rootBlocked ? `${descriptionId}-root-blocked` : undefined}
              onclick={openRootDraft}
            >
              <Icon name="plus" />{t('ganttCreate')}
            </button>
            {#if rootBlocked}
              <p class="field-hint" id={`${descriptionId}-root-blocked`}>{rootBlocked}</p>
            {/if}
          {/if}
        </td>
      </tr>
    </tfoot>
  {/if}
</table>

{#if edit}
  {#if edit.canMove}
    <MoveParentDialog
      bind:this={taskParentDialog}
      lazyOptions
      parents={openStories}
      restriction={storyChoices.length > openStories.length ? completedStoryReason() : undefined}
      onmove={(row, parent) =>
        void saveMove(
          { kind: 'task', id: row.id },
          parent,
          undefined,
          document.activeElement instanceof HTMLElement ? document.activeElement : undefined,
        )}
    />
    <MoveParentDialog
      bind:this={storyParentDialog}
      lazyOptions
      parents={openEpics}
      restriction={openEpics.length < epicChoices.length ? completedEpicReason() : undefined}
      onmove={(row, parent) =>
        void saveMove(
          { kind: 'story', id: row.id },
          parent,
          undefined,
          document.activeElement instanceof HTMLElement ? document.activeElement : undefined,
        )}
    />
  {/if}
  <TreeDeleteDialog
    bind:this={deleteDialog}
    slug={edit.slug}
    workspaceId={edit.workspaceId}
    onfinish={(outcome) => {
      if (outcome === 'closed') edit?.onstale();
      else {
        if (outcome === 'deleted') showToast(t(`${deletedKind}Deleted`, { [deletedKind]: t(deletedKind) }), 'check');
        void edit?.reload().then(() => {
          if (alive && focusIsFree()) focusPageHeading();
        });
      }
    }}
  />
{/if}
