<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { navigating } from '$app/state';
  import { requestFeedbackDialog } from '../feedback-draft.svelte.ts';
  import { modalState } from '../toast.svelte.ts';
  import { isWorkspaceId } from '../nav.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';

  let {
    current,
    slug,
    workspaceId,
    organizationSwitcher,
    menu,
    oncreate,
    createSheetId,
  }: {
    current: string;
    slug: string;
    workspaceId?: string;
    organizationSwitcher?: Snippet;
    menu: Snippet;
    oncreate?: (trigger: HTMLButtonElement) => void;
    createSheetId?: string;
  } = $props();

  const menuId = $props.id();
  let dialog: HTMLDialogElement;
  let trigger: HTMLButtonElement;
  let open = $state(false);
  let pressedOutside = false;
  let releasedOutside = false;
  const tabs = $derived([
    { key: 'pageToday', icon: 'house', href: resolve('/[slug]', { slug }) },
    { key: 'favorites', icon: 'star', href: resolve('/[slug]/favorites', { slug }) },
    ...(isWorkspaceId(workspaceId)
      ? [
          {
            key: 'backlog' as const,
            icon: 'board' as const,
            href: resolve('/[slug]/w/[id]', { slug, id: workspaceId }),
          },
        ]
      : []),
  ] as const);

  // 押したタブへの移動を待つ間（行き先のデータの読み込み中）、選んだ印を先に移す。
  // aria-current は着いた画面に付けたままにし、見た目だけを先に替える。
  // 行き先がタブで無い画面なら、着くまで今のタブの印を残す。
  const selectedHref = $derived.by(() => {
    const to = navigating.to?.url.pathname;
    return to && tabs.some((tab) => tab.href === to) ? to : current;
  });

  function close(): void {
    open = false;
    dialog.close();
    trigger.focus();
  }

  function show(): void {
    dialog.showModal();
    open = true;
  }

  // メニューを閉じてから、フィードバックのダイアログを開く。閉じたらメニューのボタンへフォーカスを返す
  function sendFeedback(): void {
    close();
    requestFeedbackDialog(trigger);
  }

  // ショートカットとトーストにも、モーダルが開いていることを伝える。
  $effect(() => {
    if (!open) return;
    untrack(() => modalState.openCount++);
    return () => untrack(() => modalState.openCount--);
  });
  $effect(() => {
    void current;
    void slug;
    untrack(() => {
      if (open) close();
    });
  });
</script>

<div class="mobile-navigation">
  <nav class="mobile-tabs" aria-label={t('mobileTabs')}>
    {#each tabs as tab (tab.key)}
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- tabs の href はすべて resolve 済み -->
      <a
        class="mobile-tab"
        href={tab.href}
        aria-label={t(tab.key)}
        aria-current={current === tab.href ? 'page' : undefined}
        data-selected={selectedHref === tab.href ? '' : undefined}
      >
        <Icon name={tab.icon} />
        <span class="mobile-tab-label">{t(tab.key)}</span>
      </a>
    {/each}
    <button
      class="mobile-tab"
      type="button"
      bind:this={trigger}
      aria-label={t('mobileMenu')}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={menuId}
      onclick={show}
    >
      <span class="mobile-menu-arrows" aria-hidden="true"><Icon name="chevron" /><Icon name="chevron" /></span>
      <!-- 見える名前は短くし、読み上げの名前（すべてのメニュー）がこの語を含むようにする（WCAG 2.5.3） -->
      <span class="mobile-tab-label">{t('menu')}</span>
    </button>
  </nav>
  <div class="mobile-create-slot">
    {#if isWorkspaceId(workspaceId) && oncreate}
      <button
        class="mobile-create"
        id={createSheetId ? `${createSheetId}-trigger` : undefined}
        type="button"
        aria-label={t('createSheet')}
        aria-haspopup="dialog"
        aria-controls={createSheetId}
        onclick={(event) => oncreate?.(event.currentTarget)}
      >
        <Icon name="plus" />
      </button>
    {/if}
  </div>
</div>

<!-- showModal が背景を inert にし、Tab を中に閉じ込める。外で押し始め、離したときだけ閉じる。 -->
<dialog
  class="mobile-menu"
  id={menuId}
  aria-label={t('mobileMenu')}
  bind:this={dialog}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onclose={() => {
    if (!dialog.open) {
      // close() は同期で復帰済み。遅れて届く close で遷移後のフォーカスを奪わない。
      if (open) trigger.focus();
      open = false;
    }
  }}
  onpointerdown={(event) => {
    pressedOutside = event.target === dialog;
  }}
  onpointerup={(event) => {
    releasedOutside = event.target === dialog;
  }}
  onclick={(event) => {
    const outside = pressedOutside && releasedOutside && event.target === dialog;
    pressedOutside = false;
    releasedOutside = false;
    if (outside || (event.target instanceof Element && event.target.closest('a[href]'))) close();
  }}
>
  <div class="mobile-menu-sheet">
    <div class="mobile-menu-head">
      <h2>{t('menu')}</h2>
      <button class="icon-btn" type="button" aria-label={t('close')} onclick={close}><Icon name="x" /></button>
    </div>
    {@render organizationSwitcher?.()}
    {@render menu()}
    <div class="mobile-menu-foot">
      <button class="nav-item" type="button" aria-haspopup="dialog" onclick={sendFeedback}>
        <Icon name="message" /><span class="nav-item-label">{t('feedbackOpen')}</span>
      </button>
    </div>
  </div>
</dialog>
