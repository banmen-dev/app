<script lang="ts" module>
  import type { IconName } from '../icons.ts';

  export interface RowMenuItem {
    key: string;
    label: string;
    icon: IconName;
    // 押せない理由を示す要素の id（aria-describedby）
    describedby?: string;
    // 端で動かせないなど。フォーカスを失わないよう disabled でなく aria-disabled にし、押しても何もしない
    disabled?: boolean;
    // 押せない理由の文。渡すと aria-disabled にし、title と読み上げ（aria-describedby）で理由を示し、押すとメニューを閉じて理由をトーストで知らせる
    // （指の画面には title が出ないため。ボードの完了したカードの「列を変更」「親を変更」）
    reason?: string;
    // 削除など、戻せない操作。文字を危険の色（.is-danger）にする
    danger?: boolean;
    // 押した項目。trigger は「⋯」のボタン（ダイアログを閉じたときのフォーカスの戻り先）。
    // keyboard は、キーボードで選んだか（click の detail が 0。ポインターの click は 1 以上）
    onselect: (trigger: HTMLButtonElement, keyboard: boolean) => void;
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { showToast } from '../toast.svelte.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Icon from './Icon.svelte';

  // kit.js の rowMenu。行の完了の丸のほかの操作をまとめる「⋯」。広い幅ではホバーと行の中のフォーカスで出し（CSS。opacity だけ）、
  // 760px 以下と pointer: coarse では常に出す。メニューは role="menu"。開くと最初の項目へフォーカスを移し、上下の矢印、Home、End で
  // 項目を移り、Esc で閉じて「⋯」へ戻る。外を押す、Tab、項目を選ぶと閉じる。一覧は position: fixed で、押したボタンの右端に合わせて
  // 下（収まらなければ上）に開く。幅の変化で閉じ、スクロールでは置き直す。
  let { title, items }: { title: string; items: readonly RowMenuItem[] } = $props();
  const ids = $props.id();

  let open = $state(false);
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let list = $state<HTMLUListElement>();
  const label = $derived(t('rowMenuLabel', { title }));

  export function focus(): void {
    button?.focus();
  }

  function itemButtons(): HTMLButtonElement[] {
    return list ? [...list.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')] : [];
  }

  function place(): void {
    if (!button || !list) return;
    list.style.maxHeight = `${innerHeight - 16}px`;
    list.style.overflowY = 'auto';
    const r = button.getBoundingClientRect();
    const w = list.offsetWidth;
    const h = list.offsetHeight;
    const gap = 4;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
    const top = r.bottom + gap + h <= innerHeight ? r.bottom + gap : Math.max(8, r.top - gap - h);
    list.style.left = `${left}px`;
    list.style.top = `${top}px`;
  }

  function close(returnFocus: boolean): void {
    if (!open) return;
    open = false;
    if (returnFocus) button?.focus();
  }

  function toggle(): void {
    if (open) {
      close(false);
      return;
    }
    open = true;
    // 描画の後に置いて、最初の項目へフォーカスを移す
    void tick().then(() => {
      place();
      itemButtons()[0]?.focus();
    });
  }

  function select(item: RowMenuItem, keyboard: boolean): void {
    if (item.reason !== undefined) {
      close(true);
      showToast(item.reason, 'alert');
      return;
    }
    if (item.disabled === true || button === undefined) return;
    const trigger = button;
    close(true);
    item.onselect(trigger, keyboard);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return;
    if (!open) {
      if (event.key === 'ArrowDown' && event.target === button && !event.altKey) {
        event.preventDefault();
        toggle();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      // 出た先へ移るので、フォーカスは戻さない（メニューの中からは「⋯」へ戻してから普通に移る）
      close(list?.contains(event.target as Node) === true);
      return;
    }
    // 開いている間の Alt と矢印は、行やカードを動かさない（行のキーへ届けない。開いたまま動くと、作り直された行で隠れた項目へフォーカスを戻そうとして失う）
    // preventDefault は、Alt と ← → のブラウザの既定（戻る、進む）を止める。カードの keydown に届かなくなった分を、ここで引き受ける
    if (event.altKey && event.key.startsWith('Arrow')) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey) return;
    if (!list?.contains(event.target as Node)) return;
    const buttons = itemButtons();
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  }

  function onClick(event: MouseEvent): void {
    if (open && root && event.target instanceof Node && !root.contains(event.target)) open = false;
  }

  // 幅が変わったら閉じる。フォーカスがメニューの中にあれば「⋯」へ戻す（隠れた項目にフォーカスを残さない）。
  // スマホのアドレスバーの出入りは高さだけが変わるので、閉じない
  let lastWidth = 0;
  function onResize(): void {
    if (innerWidth === lastWidth) {
      // 高さだけが変わるときは、閉じずに置き直す（下端の近くで画面の外へはみ出さないように）
      place();
      return;
    }
    lastWidth = innerWidth;
    close(list?.contains(document.activeElement) === true);
  }

  // 外を押す、幅の変化、スクロールを聞くのは、開いている間だけ（行の数だけリスナーを常に持たない）
  $effect(() => {
    if (!open) return;
    lastWidth = innerWidth;
    addEventListener('click', onClick);
    addEventListener('resize', onResize);
    addEventListener('scroll', onScroll, true);
    return () => {
      removeEventListener('click', onClick);
      removeEventListener('resize', onResize);
      removeEventListener('scroll', onScroll, true);
    };
  });

  function onScroll(event: Event): void {
    if (open && !(event.target instanceof Node && list?.contains(event.target))) place();
  }
</script>

<!-- キーは中のボタンから届く -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<span class="row-menu" bind:this={root} onkeydown={onKeydown}>
  <button
    class="icon-btn row-menu-btn"
    type="button"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label={label}
    title={t('rowMenuTitle')}
    bind:this={button}
    onclick={toggle}
  >
    <Icon name="more" />
  </button>
  <ul class="account-menu-list row-menu-list" role="menu" aria-label={label} hidden={!open} bind:this={list}>
    {#each items as item (item.key)}
      <li role="none">
        <button
          class="menu-item"
          class:is-danger={item.danger === true}
          type="button"
          role="menuitem"
          aria-disabled={item.disabled === true || item.reason !== undefined}
          aria-describedby={[item.reason !== undefined ? `${ids}-${item.key}-reason` : undefined, item.describedby]
            .filter(Boolean)
            .join(' ') || undefined}
          title={item.reason}
          onclick={(event) => select(item, event.detail === 0)}
        >
          <Icon name={item.icon} /><span>{item.label}</span>
        </button>
        {#if item.reason !== undefined}<span class="visually-hidden" id="{ids}-{item.key}-reason">
            {item.reason}
          </span>{/if}
      </li>
    {/each}
  </ul>
</span>
