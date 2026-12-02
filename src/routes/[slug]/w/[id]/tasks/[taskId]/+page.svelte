<script lang="ts">
  import { tick } from 'svelte';
  import { afterNavigate, beforeNavigate, goto, invalidate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import TaskDrawer from '../../../../../../lib/components/TaskDrawer.svelte';
  import {
    consumeOverlayHandoff,
    openTaskTab,
    setTaskOpenMode,
    type TaskOpenMode,
  } from '../../../../../../lib/drawer.svelte.ts';
  import {
    convertedHref,
    convertWord,
    type ConvertOutcome,
    type ConvertTo,
  } from '../../../../../../lib/convert-kind.ts';
  import { finishConvert } from '../../../../../../lib/convert-finish.ts';
  import { focusFirstTaskRow, focusIsFree, focusPageHeading } from '../../../../../../lib/focus-heading.ts';
  import { focusToastAction, resumeToast, showToast } from '../../../../../../lib/toast.svelte.ts';
  import { invalidateAfterNavigation } from '../../../../../../lib/navigation-settled.ts';
  import { t } from '../../../../../../lib/vocabulary.svelte.ts';
  import type { PageData } from './$types';

  // タスクだけの URL。一覧を重ねず、TaskDrawer の中身をページ全体で出す。
  // 閉じる先は、アプリ内で来たとき（一覧のリンクを押した、goto で来た）は履歴を戻って直前の画面（一覧のスクロール位置も戻る）、
  // 直接開いた（再読み込みを含む）ときはバックログ。引き出しから「ページ全体」を選んだときは、履歴を置き換えて来るので、
  // 前の履歴が一覧ではない。このときは戻り先の URL へ置き換えて移る
  let { data }: { data: PageData } = $props();
  const workspace = $derived(data.workspace);
  let returnTo: string | null = null;
  let canGoBack = false;
  let afterReturn: (() => Promise<void>) | null = null;

  afterNavigate(({ from, type }) => {
    // 直接開いた（type は enter）ときは `from` が null
    if (!from?.url || from.params?.taskId) return;
    const handoff = consumeOverlayHandoff();
    const url = new URL(from.url);
    const hadTask = url.searchParams.has('task');
    url.searchParams.delete('task');
    returnTo = url.pathname + url.search + url.hash;
    canGoBack = !handoff && !hadTask && (type === 'link' || type === 'goto');
  });

  // history.back() が終わったら（このページは外れて消えるが、この関数は残る）、閉じた後の仕上げをする
  beforeNavigate((navigation) => {
    if (afterReturn === null || navigation.type !== 'popstate') return;
    const run = afterReturn;
    afterReturn = null;
    void navigation.complete.then(run, () => {});
  });

  function backlog(): string {
    return resolve('/[slug]/w/[id]', { slug: data.slug, id: page.params.id ?? '' });
  }

  async function leave(after: () => Promise<void>): Promise<void> {
    if (canGoBack) {
      afterReturn = after;
      history.back();
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- アプリ内で来た解決済みの URL か resolve したバックログ
    await goto(returnTo ?? backlog(), { replace: true });
    await after();
  }

  async function close(removed = false, toastId: number | null = null): Promise<void> {
    const id = page.params.taskId ?? '';
    await leave(async () => {
      try {
        if (removed) await invalidate('app:backlog-tree');
        await tick();
      } catch (error) {
        // 読み直しが落ちても、止めておいた数えを戻す（戻さないとトーストが消えなくなる）
        if (toastId !== null) resumeToast(toastId);
        throw error;
      }
      const row = !removed && document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(id)}"]`);
      if (row) row.focus();
      else if (toastId === null || focusIsFree()) focusPageHeading();
      // キーボードで削除したときは、見出しへ移した後に「取り消す」へフォーカスを移す。待つ間に別の所へ移った人からは奪わず、数えを戻す
      if (toastId !== null) {
        if (document.activeElement === document.body || document.activeElement?.matches('h1')) {
          await focusToastAction(toastId);
        } else resumeToast(toastId);
      }
    });
  }

  // 「取り消す」で戻した（引き出しと同じ）。木を読み直し、押したボタンにフォーカスがあり、待つ間に利用者が別へ移っていなければ、
  // 戻したタスクの題のリンクへ（無ければ見出しへ）移す
  async function restored(restoredId: string, focus: boolean): Promise<void> {
    await invalidate('app:backlog-tree');
    await tick();
    if (focus && focusIsFree()) focusFirstTaskRow([restoredId]);
  }

  // フォーカスがある「取り消す」のトーストを Esc で閉じた。消した行の次の行、無ければ前の行、無ければ見出しへ移す
  function skipped(near: { prev: string | null; next: string | null } | null): void {
    void tick().then(() => focusFirstTaskRow([near?.next ?? null, near?.prev ?? null]));
  }

  // 種類を変えた。タスクの画面は変えた後に無いので、変えた先の引き出しをバックログの上に開く（タスクを変えると先はストーリーかエピック）
  // ほかの人が先に変えていたときも同じ。終了したワークスペースは、枠ごと読み直す
  async function converted(outcome: ConvertOutcome): Promise<void> {
    if (outcome.type === 'converted') {
      showToast(
        outcome.already
          ? t('convertKindChanged')
          : t('convertKindDone', {
              from: t(convertWord(outcome.from.kind, outcome.from.issueType)),
              to: t(convertWord(outcome.to.kind, outcome.to.issueType)),
            }),
        'check',
      );
      await redirectTo(outcome.to);
      return;
    }
    await finishConvert(outcome, {
      close: () => close(true),
      reload: () => invalidate('app:backlog-tree'),
      stale: () => void invalidate('app:workspace'),
    });
  }

  // 開いた URL のタスクは別の種類に変わっていた。変えた先の画面か引き出しへ差し替える（履歴は積まない）
  async function redirectTo(to: ConvertTo): Promise<void> {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- convertedHref が resolve した経路に、変えた先の問い合わせを足したもの
    await goto(convertedHref(data.slug, page.params.id ?? '', to), { replace: true });
  }

  // 帯で形を替える（書きかけの確認は TaskDrawer が済ませている）。移れなかったとき（新しいタブを開けなかった）は false を返し、
  // ページ全体も既定もそのままにする
  function changeMode(mode: TaskOpenMode): boolean {
    const id = page.params.taskId ?? '';
    if (mode === 'tab') {
      if (!openTaskTab(page.url.pathname)) return false;
      setTaskOpenMode(mode);
      void close();
      return true;
    }
    setTaskOpenMode(mode);
    // 戻り先の画面に詳細を重ねる。戻り先は履歴の 1 つ前なので、戻ってから置き換えて、同じ画面が履歴に 2 つ並ばないようにする
    void leave(async () => {
      const url = new URL(location.href);
      url.searchParams.set('task', id);
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- 戻り先の解決済み URL にタスクの問い合わせだけを足す
      await goto(url, { replace: true, reset: false });
    });
    return true;
  }
</script>

<svelte:head>
  <title>{t('pageTitle', { page: t('detail'), app: t('appName') })}</title>
</svelte:head>

{#if workspace}
  {#key page.params.taskId}
    <TaskDrawer
      mode="page"
      onmode={changeMode}
      slug={data.slug}
      workspaceId={workspace.id}
      taskId={page.params.taskId ?? ''}
      currentUserId={data.organization?.me.id ?? null}
      canWrite={workspace.closedAt === null}
      workspaceClosed={workspace.closedAt !== null}
      definitionOfDone={workspace.definitionOfDone}
      onclose={() => void close()}
      onchanged={() => void invalidateAfterNavigation(['app:backlog-tree'])}
      onstale={() => void invalidate('app:workspace')}
      onremoved={(toastId) => void close(true, toastId)}
      onrestored={restored}
      onskipped={skipped}
      onconverted={(outcome) => void converted(outcome)}
      onredirect={(to) => void redirectTo(to)}
    />
  {/key}
{/if}
