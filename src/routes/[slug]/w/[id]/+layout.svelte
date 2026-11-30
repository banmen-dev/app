<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import { goto, invalidate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Icon from '../../../../lib/components/Icon.svelte';
  import LoadFailed from '../../../../lib/components/LoadFailed.svelte';
  import NotFoundPage from '../../../../lib/components/NotFoundPage.svelte';
  import { finishConvert } from '../../../../lib/convert-finish.ts';
  import { convertedHref, convertQueryKey, type ConvertOutcome, type ConvertTo } from '../../../../lib/convert-kind.ts';
  import EpicDrawer from '../../../../lib/components/EpicDrawer.svelte';
  import StoryDrawer from '../../../../lib/components/StoryDrawer.svelte';
  import { onTaskAttributeSaved } from '../../../../lib/task-attributes.svelte.ts';
  import TaskDrawer from '../../../../lib/components/TaskDrawer.svelte';
  import {
    adjacentTaskIds,
    drawerState,
    storyOrder,
    taskOrder,
    clearOverlayHandoff,
    markOverlayHandoff,
    openTaskTab,
    setTaskOpenMode,
    taskPageHref,
    type AdjacentTasks,
    type TaskOpenMode,
  } from '../../../../lib/drawer.svelte.ts';
  import { focusFirstTaskRow, focusIsFree, focusPageHeading } from '../../../../lib/focus-heading.ts';
  import { formatLocalDate } from '../../../../lib/format.ts';
  import { focusToastAction, resumeToast } from '../../../../lib/toast.svelte.ts';
  import { invalidateAfterNavigation } from '../../../../lib/navigation-settled.ts';
  import { settleListReload } from '../../../../lib/task-reload-failure.svelte.ts';
  import { epicFinishedOf, parentChoicesOf, storyTreeOf } from '../../../../lib/story-drawer.ts';
  import { t } from '../../../../lib/vocabulary.svelte.ts';
  import type { LayoutData } from './$types';

  // ワークスペースの枠。
  // 左のメニューのワークスペースの節と、上の帯の「所属せず管理者として開いています」の印は、組織の枠が page.data から出す。
  // 存在しない ID と別の組織の ID（404）は、同じ「見つからない」。所属していない一般のユーザー（403）も、
  // 読み直しても直らないので「入れない」の案内にする（組織の枠の 403 とは違い、ここでは「もう一度試す」を出さない）。
  // ほかの失敗（通信、5xx）は読み込みの失敗。
  // 終了したワークスペースには、読み取り専用の帯を出す（部品は components.css の .callout）
  // タスクの詳細の引き出しは、URL の `?task=<ID>` が付いている間、ワークスペースのどの画面の上にも置く（タスクが替わったら、置き直す）。
  // 閉じるときは、開いている画面の URL から `task` だけを外し（履歴は積まない）、開いた行のリンクへフォーカスを戻す。行が無ければ（消えた、
  // 画面にまだ無い）画面の見出しへ移す。保存した欄は、木だけを読み直して行に反映する（`app:backlog-tree`）。引き出しが読み直すのは、
  // 木かこの枠（`app:workspace`）だけで、組織の枠は読み直さない（組織の枠の失敗で、引き出しと書きかけが消えないため）。
  // 終了したワークスペースでは、引き出しを読み取り専用で開く
  // ページ全体（tasks/[taskId]）は、ルートが TaskDrawer を置くので、ここでは引き出しを重ねない
  // 引き出しの帯に、前後のタスクへ移るボタンを出す。順は開いた画面が置く（バックログ、計画、スプリント。画面の見えている行の順で、端で止まる）。
  // 移るときは `?task=` を置き換え（履歴は積まない）、引き出しは置き直される。閉じたときのフォーカスは、最後に表示したタスクの行へ戻る（下の shownTaskId）
  // スプリントだけは ?story をボードの絞り込み専用にし、詳細を開かない。タスクを閉じても絞り込みは残す。
  // ストーリーの引き出し（StoryDrawer）は、URL の `?story=<ID>` が付いている間、同じ形で置く。タスクの引き出しと同時には開かない
  // （行のリンクが、もう一方の問い合わせを外す。両方が付いた URL は、タスクの方だけを開く）。開き方は横か真ん中だけ（ページ全体は無い）。
  // 閉じるときは `story` だけを外し、開いた行の題（data-story-id）へフォーカスを戻す。前後のストーリーへは、バックログが置いた木のストーリーの順（storyOrder）で移る。
  // 期日の印の今日と親に選べるエピックは、バックログが読んだ木（page.data.tree）から渡す。木が無い画面では、引き出しは親を移すを出さない。
  // 完了の状態は、引き出しが story-get から読む（絞り込みで木から外れたストーリーでも、木の無い画面でも出る）
  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  const workspace = $derived(data.workspace);
  // バックログは保存した欄だけを反映する。それ以外の画面は、従来どおり読み直す。
  // 引き出しが閉じてから返った応答も、今いる画面に反映する。
  // 引き出しの保存の後の読み直しは、どれも invalidateAfterNavigation で、画面の移動（閉じる、前後へ移る、リンク、戻る／進む）の
  // 途中なら決着してから始める（移動の途中に始めた読み直しは SvelteKit が捨てるため。#1331）
  $effect(() => {
    const slug = data.slug;
    const workspaceId = workspace?.id;
    return onTaskAttributeSaved((saved) => {
      if (saved.slug === slug && saved.workspaceId === workspaceId && page.route.id !== '/[slug]/w/[id]') {
        // 待つ間に別の組織かワークスペースへ移ったら、読み直さない。バックログへ移ったときは読み直す
        // （バックログの画面は通知の時点でいなかったので、保存した欄を受け取っていない）
        void invalidateAfterNavigation(['app:backlog-tree'], () => data.slug === slug && workspace?.id === workspaceId);
      }
    });
  });
  const isAdmin = $derived(data.organization?.me.is_admin === true);
  const status = $derived(data.workspaceFailure?.status);
  const code = $derived(data.workspaceFailure?.code);
  const unavailable = $derived((status === 404 && code === 'not_found') || (status === 403 && code === 'forbidden'));
  const taskId = $derived(page.params.taskId ? null : page.url.searchParams.get('task'));
  // スプリントでは ?story= はボードの絞り込み。ほかの画面では従来の詳細の引き出し。
  const sprintStoryFilter = $derived(page.route.id === '/[slug]/w/[id]/board');
  const storyId = $derived(
    page.params.taskId || taskId !== null || sprintStoryFilter ? null : page.url.searchParams.get('story'),
  );
  // エピックの引き出しも、タスクとストーリーの引き出しと同時には開かない（付いていれば、そちらを開く）
  const epicId = $derived(
    page.params.taskId || taskId !== null || storyId !== null ? null : page.url.searchParams.get('epic_id'),
  );
  let modeRevision = $state(0);
  const overlayMode = $derived(drawerState.mode === 'center' ? 'center' : 'side');

  // 帯で形を替える（書きかけの確認は TaskDrawer が済ませている）。移れなかったとき（新しいタブを開けなかった）は false を返し、
  // 引き出しも既定もそのままにする
  function changeMode(mode: TaskOpenMode): boolean {
    if (!taskId) return true;
    if (mode === 'tab') {
      if (!openTaskTab(taskPageHref(data.slug, workspace!.id, taskId))) return false;
      setTaskOpenMode(mode);
      void withoutTask();
      return true;
    }
    setTaskOpenMode(mode);
    if (mode === 'page') {
      // 一覧の上の引き出しからページ全体へ移っても履歴は足さない。足すと、ページ全体を閉じたとき引き出しが開いた状態の一覧に戻る
      markOverlayHandoff();
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- 同じワークスペース内の詳細の URL
      void goto(taskPageHref(data.slug, workspace!.id, taskId), { replace: true }).finally(() => {
        // 移れていれば（URL がページ全体）、ページ側の afterNavigate が印を読む。移れなかったときだけ外す
        if (!location.pathname.includes('/tasks/')) clearOverlayHandoff();
      });
    } else modeRevision += 1;
    return true;
  }
  const canWrite = $derived(workspace !== null && workspace.closedAt === null);
  // 前後のタスク。開いた画面が置いた、今見えている行の順（task-order.ts）の中の隣。順に無い（画面が順を置かない、完了して外れた）ときは渡さない
  const adjacent = $derived(taskId === null ? null : adjacentTaskIds(taskOrder.ids, taskId));

  // 前後のタスクへ移る（書きかけの確認は TaskDrawer が済ませている）。`?task=` だけを置き換え、ほかのクエリは残す。履歴は積まない
  function stepTo(id: string): Promise<void> {
    const query = new SvelteURLSearchParams(page.url.search);
    query.set('task', id);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の画面の経路（page.url.pathname）に、残すクエリと task だけを足している
    return goto(`${page.url.pathname}?${query}`, { replace: true, reset: false });
  }

  // 今の URL から `task` を外した画面。開いた画面（バックログ、メンバーなど）のまま、ほかのクエリも残す。
  // ほかの画面は story も外す（閉じた途端にストーリーの引き出しを開かない）。スプリントの story 絞り込みは残す。
  const withoutTask = () => {
    const rest = new SvelteURLSearchParams(page.url.search);
    rest.delete('task');
    if (!sprintStoryFilter) rest.delete('story');
    rest.delete('epic_id');
    const query = rest.size > 0 ? `?${rest}` : '';
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の画面の経路（page.url.pathname）に、残すクエリだけを足している
    return goto(page.url.pathname + query, {
      replace: true,
      reset: false,
    });
  };

  // 閉じたら、開いた行の題（data-task-id を持つリンクか、バックログの完了した行の題のボタン）へフォーカスを戻す。
  // 行が無ければ（消えた、画面にまだ無い）画面の見出しへ移す。
  // 閉じるボタンと Esc だけでなく、戻る／進むで `?task=` が外れて閉じたときも同じ。タスクが消えて閉じたときは、
  // 木を読み直した後に見出しへ移す（removed）ので、ここでは移さない
  let shownTaskId: string | null = null;
  let focusAfterReload = false;
  $effect(() => {
    const previous = shownTaskId;
    shownTaskId = taskId;
    if (previous === null || taskId !== null) return;
    // 引き出しからページ全体へ移ったときも taskId は null になる。ページ全体の TaskDrawer が置いたフォーカスを奪わない
    if (page.params.taskId) return;
    // ストーリーの引き出しへ移ったときも。ストーリーの引き出しが置いたフォーカスを奪わない
    if (storyId !== null) return;
    if (focusAfterReload) {
      focusAfterReload = false;
      return;
    }
    void tick().then(() => {
      const row = document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(previous)}"]`);
      if (row) row.focus();
      else focusPageHeading();
    });
  });

  // タスクが消えた（削除した、見つからない）。閉じて、木を読み直し、フォーカスを見出しへ移す（戻る先の行が無いため）
  // toastId は、キーボードで削除したときの「取り消す」のトースト。見出しへ移した後に、そのボタンへフォーカスを移す
  // （10秒で消えるのをキーボードだけの人が取り逃さないため。フォーカスがある間はトーストが消えない）
  // cause が gone（先に消えていた 404）のときは、このセッションは何も消していないので、読み直しの失敗の印は stale にする
  async function removed(toastId: number | null, cause: 'deleted' | 'archived' | 'gone'): Promise<void> {
    focusAfterReload = true;
    // 待つ間に別のワークスペースへ移っても、印は消したワークスペースに付ける
    const workspaceId = workspace?.id ?? null;
    try {
      await withoutTask();
      await invalidate('app:backlog-tree');
      await tick();
      // 木が読めなかった（画面が読み込みの失敗に替わる）ときは、消したことは済んでいると画面に残す。読めたら印を下ろす（行の「⋯」と同じ。#979）
      if (workspaceId !== null) settleListReload(page.data, cause === 'gone' ? 'stale' : cause, workspaceId);
    } catch (error) {
      // 読み直しが落ちても、止めておいた数えを戻す（戻さないとトーストが消えなくなる）
      if (toastId !== null) resumeToast(toastId);
      throw error;
    }
    // キーボードで消した後、待つ間に別の所へフォーカスを移した人からは奪わない（数えは戻す）
    if (toastId !== null && !focusIsFree()) {
      resumeToast(toastId);
      return;
    }
    focusPageHeading();
    if (toastId !== null) await focusToastAction(toastId);
  }

  // 「取り消す」で戻した。木を読み直し、押したボタンにフォーカスがあり、待つ間に利用者が別へ移っていなければ、
  // 戻したタスクの題のリンクへ（無ければ見出しへ）移す
  async function restored(restoredId: string, focus: boolean): Promise<void> {
    const workspaceId = workspace?.id ?? null;
    await invalidate('app:backlog-tree');
    await tick();
    if (workspaceId !== null) settleListReload(page.data, 'restored', workspaceId);
    if (focus && focusIsFree()) focusFirstTaskRow([restoredId]);
  }

  // フォーカスがある「取り消す」のトーストを Esc で閉じた。消した行の次の行、無ければ前の行、無ければ見出しへ移す
  function skipped(near: AdjacentTasks | null): void {
    void tick().then(() => focusFirstTaskRow([near?.next ?? null, near?.prev ?? null]));
  }

  // ---- 種類の変更 ----
  // 引き出しの「種類を変える」で変えた。引き出しを閉じ（フォーカスの戻し先は探さず、変えた先の行へ移す）、木を読み直して、トーストで知らせる。
  // 終了したワークスペース（closed）は、枠ごと読み直す
  function convertedFrom(kind: 'task' | 'story' | 'epic', close: () => Promise<unknown>) {
    return async (outcome: ConvertOutcome): Promise<void> => {
      if (outcome.type !== 'closed') {
        if (kind === 'task') focusAfterReload = true;
        else if (kind === 'story') focusStoryAfterReload = true;
        else focusEpicAfterReload = true;
      }
      await finishConvert(outcome, {
        close,
        reload: () => invalidate('app:backlog-tree'),
        stale: () => void invalidate('app:workspace'),
      });
    };
  }

  // 変える前の URL（`?task=`、`?story=`、`?epic_id=`）を開いた。変えた先の種類と ID の引き出しへ差し替える（履歴は積まない）。
  // ほかのクエリは残す。先がさらに変えられていたら、その引き出しがまた同じ流れで差し替える
  function redirectTo(to: ConvertTo): Promise<void> {
    // エピックの画面の上は、画面そのものが変えた後に無いので、どの先でも先の画面（ストーリーならバックログの引き出し）へ移る。
    // スプリントの画面（`?story=` は絞り込み）は、先がストーリーのときだけバックログへ移る（引き出しを重ねられないため）
    if (page.params.epicId !== undefined || (sprintStoryFilter && to.kind === 'story')) {
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- convertedHref が組んだ、変えた先の経路
      return goto(convertedHref(data.slug, page.params.id ?? '', to), { replace: true });
    }
    const query = new SvelteURLSearchParams(page.url.search);
    // スプリントの `?story=` は絞り込みなので残す
    for (const key of Object.values(convertQueryKey)) {
      if (!(sprintStoryFilter && key === 'story')) query.delete(key);
    }
    query.set(convertQueryKey[to.kind], to.id);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の画面の経路（page.url.pathname）に、残すクエリと変えた先の問い合わせだけを足している
    return goto(`${page.url.pathname}?${query}`, { replace: true, reset: false });
  }

  // ---- ストーリーの引き出し ----
  // 絞り込みで木から外れても（検索中に題を直した直後など）前後のボタンが消えないよう、順に載っていた間の前後を覚えておく。
  // 別のストーリーを開き直したとき（URL から直接開いた、順に無い）は覚えがないので、ボタンを出さない
  // 覚えた前後は $effect で更新する（$derived の中で書かない。閉じると読み手がいなくなり、$derived は再評価されないため）
  let remembered = $state.raw<{ id: string; adjacent: { prev: string | null; next: string | null } } | null>(null);
  const foundAdjacent = $derived(storyId === null ? null : adjacentTaskIds(storyOrder.ids, storyId));
  $effect(() => {
    if (storyId === null) remembered = null;
    else if (foundAdjacent !== null) remembered = { id: storyId, adjacent: foundAdjacent };
  });
  const storyAdjacent = $derived(
    foundAdjacent ?? (storyId !== null && remembered?.id === storyId ? remembered.adjacent : null),
  );
  // 期日の印の今日と週の始まり、親に選べるエピック。バックログの画面が読んだ木から取る
  const storyTree = $derived(storyTreeOf(page.data));
  const storyClock = $derived(storyTree === null ? null : { today: storyTree.today, weekStart: storyTree.week_start });
  const storyParents = $derived(parentChoicesOf(storyTree));

  // 帯で形を替える（書きかけの確認は StoryDrawer が済ませている）。ストーリーの引き出しは横と真ん中だけ
  function changeStoryMode(mode: TaskOpenMode): boolean {
    setTaskOpenMode(mode);
    modeRevision += 1;
    return true;
  }

  // 前後のストーリーへ移る。`?story=` だけを置き換え、ほかのクエリは残す。履歴は積まない
  function stepToStory(id: string): Promise<void> {
    const query = new SvelteURLSearchParams(page.url.search);
    query.set('story', id);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の画面の経路（page.url.pathname）に、残すクエリと story だけを足している
    return goto(`${page.url.pathname}?${query}`, { replace: true, reset: false });
  }

  // 今の URL から `story` だけを外した画面
  const withoutStory = () => {
    const rest = new SvelteURLSearchParams(page.url.search);
    rest.delete('story');
    rest.delete('epic_id');
    const query = rest.size > 0 ? `?${rest}` : '';
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の画面の経路（page.url.pathname）に、残すクエリだけを足している
    return goto(page.url.pathname + query, { replace: true, reset: false });
  };

  // 閉じたら、開いた行の題（data-story-id を持つリンク）へフォーカスを戻す。行が無ければ（畳んだ枝の中も含む）画面の見出しへ移す。
  // 戻る／進むで `?story=` が外れて閉じたときも同じ。ストーリーが消えて閉じたときは、木を読み直した後に見出しへ移す（removedStory）。
  // タスクの引き出しへ移ったときは、タスクの引き出しが置いたフォーカスを奪わない
  let shownStoryId: string | null = null;
  let focusStoryAfterReload = false;
  $effect(() => {
    const previous = shownStoryId;
    shownStoryId = storyId;
    if (previous === null || storyId !== null) return;
    if (taskId !== null) return;
    if (focusStoryAfterReload) {
      focusStoryAfterReload = false;
      return;
    }
    void tick().then(() => {
      const row = document.querySelector<HTMLElement>(`[data-story-id="${CSS.escape(previous)}"]`);
      // 畳んだ行（hidden の枝）の中の題は、focus() が効かずフォーカスが失われる。畳んでいれば見出しへ移す
      if (row && !row.closest('[hidden]')) row.focus();
      else focusPageHeading();
    });
  });

  // ストーリーが消えた（削除した、見つからない）。閉じて、木を読み直し、フォーカスを見出しへ移す（戻る先の行が無いため）
  async function removedStory(): Promise<void> {
    focusStoryAfterReload = true;
    await withoutStory();
    await invalidate('app:backlog-tree');
    await tick();
    focusPageHeading();
  }
  // ---- エピックの引き出し ----
  // 期日の印の今日と週の始まり、クリアの状態は、バックログの画面が読んだ木から取る（無い画面では印を出さない）
  const epicFinished = $derived(epicId === null ? false : epicFinishedOf(storyTree, epicId));

  // 帯で形を替える（書きかけの確認は EpicDrawer が済ませている）。エピックの引き出しは横と真ん中だけ
  function changeEpicMode(mode: TaskOpenMode): boolean {
    setTaskOpenMode(mode);
    modeRevision += 1;
    return true;
  }

  // 今の URL から `epic` だけを外した画面
  const withoutEpic = () => {
    const rest = new SvelteURLSearchParams(page.url.search);
    rest.delete('epic_id');
    const query = rest.size > 0 ? `?${rest}` : '';
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- 今の画面の経路（page.url.pathname）に、残すクエリだけを足している
    return goto(page.url.pathname + query, { replace: true, reset: false });
  };

  // エピックの引き出しを閉じる。エピックの画面の上で開いていたら、その画面は変えた後に無いのでバックログへ戻る
  function closeEpic(): Promise<unknown> {
    if (page.params.epicId !== undefined) {
      return goto(resolve('/[slug]/w/[id]', { slug: data.slug, id: page.params.id ?? '' }), { refreshAll: true });
    }
    return withoutEpic();
  }

  // 木とエピックの画面の値を読み直す（欄を保存した）。引き出しの書きかけを失わないため、枠は読み直さない。
  // 保存の応答が閉じる移動と重なっても、移動が終わってから読み直す（エピックの画面が読み直しの失敗を知らせるため）
  async function reloadEpic(): Promise<void> {
    await invalidateAfterNavigation(['app:backlog-tree', 'app:epic-detail']);
  }

  // 閉じたら、開いた題（data-epic-id を持つリンクかボタン）へフォーカスを戻す。無ければ（畳んだ枝の中も含む）画面の見出しへ移す。
  // 戻る／進むで `?epic_id=` が外れて閉じたときも同じ。エピックが消えて閉じたときは、読み直した後に見出しへ移す（removedEpic）
  let shownEpicId: string | null = null;
  let focusEpicAfterReload = false;
  $effect(() => {
    const previous = shownEpicId;
    shownEpicId = epicId;
    if (previous === null || epicId !== null) return;
    if (taskId !== null || storyId !== null) return;
    if (focusEpicAfterReload) {
      focusEpicAfterReload = false;
      return;
    }
    void tick().then(() => {
      const row = document.querySelector<HTMLElement>(`[data-epic-id="${CSS.escape(previous)}"]`);
      if (row && !row.closest('[hidden]')) row.focus();
      else focusPageHeading();
    });
  });

  // エピックが消えた（削除した、見つからない）。エピックの画面の上で開いていたら、その画面は無いのでバックログへ戻る。
  // そうでなければ、閉じて木を読み直し、フォーカスを見出しへ移す（戻る先の行が無いため）
  async function removedEpic(): Promise<void> {
    focusEpicAfterReload = true;
    if (page.params.epicId !== undefined) {
      await goto(resolve('/[slug]/w/[id]', { slug: data.slug, id: page.params.id ?? '' }), { refreshAll: true });
    } else {
      await withoutEpic();
      await invalidate('app:backlog-tree');
    }
    await tick();
    focusPageHeading();
  }
</script>

{#if workspace}
  <!-- 終了していれば、ワークスペースの中のどの画面にも帯を出す。再開するボタンは置かず、管理者には設定の再開操作へのリンクを添える -->
  {#if workspace.closedAt !== null}
    <div class="callout is-info">
      <Icon name="archive" />
      <span>
        {t('workspaceClosedBanner', { date: formatLocalDate(workspace.closedAt) })}
        {#if isAdmin}
          <a href={resolve('/[slug]/w/[id]/settings#workspace-state', { slug: data.slug, id: workspace.id })}>
            {t('workspaceClosedBannerLink', { page: t('pageSettings') })}
          </a>
        {/if}
      </span>
    </div>
  {/if}
  {@render children()}
  {#if taskId !== null}
    {#key `${taskId}:${modeRevision}`}
      <TaskDrawer
        mode={overlayMode}
        onmode={changeMode}
        adjacent={adjacent ?? undefined}
        onstep={stepTo}
        slug={page.params.slug ?? ''}
        workspaceId={workspace.id}
        {taskId}
        currentUserId={data.organization?.me.id ?? null}
        {canWrite}
        workspaceClosed={workspace.closedAt !== null}
        definitionOfDone={workspace.definitionOfDone}
        onclose={() => void withoutTask()}
        onchanged={() => void invalidateAfterNavigation(['app:backlog-tree'])}
        onstale={() => void invalidate('app:workspace')}
        onremoved={(toastId, cause) => void removed(toastId, cause)}
        onrestored={restored}
        onskipped={skipped}
        onconverted={(outcome) => void convertedFrom('task', withoutTask)(outcome)}
        onredirect={(to) => void redirectTo(to)}
      />
    {/key}
  {/if}
  {#if storyId !== null}
    {#key `${storyId}:${modeRevision}`}
      <StoryDrawer
        mode={overlayMode}
        onmode={changeStoryMode}
        adjacent={storyAdjacent ?? undefined}
        onstep={stepToStory}
        slug={page.params.slug ?? ''}
        workspaceId={workspace.id}
        {storyId}
        {canWrite}
        workspaceClosed={workspace.closedAt !== null}
        clock={storyClock}
        parents={storyParents}
        onclose={() => void withoutStory()}
        onchanged={() => invalidateAfterNavigation(['app:backlog-tree'])}
        onstale={() => void invalidate('app:workspace')}
        onremoved={() => void removedStory()}
        onconverted={(outcome) => void convertedFrom('story', withoutStory)(outcome)}
        onredirect={(to) => void redirectTo(to)}
      />
    {/key}
  {/if}
  {#if epicId !== null}
    {#key `${epicId}:${modeRevision}`}
      <EpicDrawer
        mode={overlayMode}
        onmode={changeEpicMode}
        slug={page.params.slug ?? ''}
        workspaceId={workspace.id}
        {epicId}
        {canWrite}
        clock={storyClock}
        finished={epicFinished}
        onclose={() => void withoutEpic()}
        onchanged={reloadEpic}
        onstale={() => void invalidate('app:workspace')}
        onremoved={() => void removedEpic()}
        onconverted={(outcome) => void convertedFrom('epic', closeEpic)(outcome)}
        onredirect={(to) => void redirectTo(to)}
      />
    {/key}
  {/if}
{:else if unavailable}
  <NotFoundPage
    slug={page.params.slug ?? ''}
    title={t('workspaceNotFoundTitle', { workspace: t('workspace') })}
    text={t('workspaceNotFoundText', { workspace: t('workspace') })}
  />
{:else}
  <LoadFailed inShell />
{/if}
