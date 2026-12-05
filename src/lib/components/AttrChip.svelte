<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { t } from '../vocabulary.svelte.ts';
  import { attrEnterChoice, attrSearchNeedle, filterAttrOptions } from '../attr-chip-search.ts';
  import Icon from './Icon.svelte';

  // kit.js の attrChip。行の属性（ポイント、担当）のチップで、押すと値の一覧（行の「⋯」と同じメニューの形。role="menuitemradio"）が開き、
  // 選ぶと onselect を呼ぶ（保存は呼び出し側）。値が無いときは薄い破線（.is-unset）で属性の名前を出す。
  // 開くと、選んでいる項目（無ければ先頭）へフォーカスを移し、上下の矢印、Home、End で移る。Esc で閉じてチップへフォーカスを戻す。
  // 外を押す、Tab、項目を選ぶと閉じる（選んだ後はチップへ戻す）。メニューは position: fixed で押したボタンの右端に合わせ、収まらなければ上に開く。
  // スクロールでは置き直し、幅の変化では閉じる。
  // 押せるときは、題の後ろに下向きの山形（見本の icon("chevron")）を置く。ロックしたときと iconOnly では置かない。
  // points を真にすると、数を等幅の書体で出す（.attr-chip.is-points）。長い名前は包み（.attr-chip）ごと縮み、題を省略する。
  // 横送り（狭いバックログの .entry-chips、起票のシート）の中でフォーカスしたら、包み（アバターを含む）の全体が見えるまで送る。
  // 一部だけ見えているチップは、ブラウザがフォーカスで送らず、フォーカスの輪が切れるため。端の余白は CSS の scroll-margin-inline
  // locked に理由を渡すと押せない（aria-disabled）。理由は見える注記にはせず、読み上げ（aria-describedby）と title で読める。
  // retry を渡すと、メニューの末尾に「もう一度試す」を出す（候補を読めなかったとき）。onopen は開くたびに呼ぶ（候補を読み直すため）。
  // 「もう一度試す」を押した後の読み直しが終わって retry が残っていれば、また失敗したということ（成功すれば retry は外れる）。
  // 項目の文に「まだ読み込めませんでした」を添える。
  // 読み込み中と失敗は、メニューの隣に開いている間は常に置いた role="status" の領域へ、描いた次のフレームで文字を入れて読み上げに伝える
  // （読み込んでいます、failedNote、まだ読み込めませんでした、空）。領域と文字を同じ描画で入れない。
  // 幅の変化で閉じるとき、フォーカスがメニューか窓の中にあればチップへ戻す（高さだけの変化では閉じない）。
  // searchable を真にすると（ボードのカードとガントの担当）、メニューを絞り込みの欄つきの窓（role="dialog"。モーダルにしない）に入れる。
  // 開くと欄へフォーカスし、打った文字を含む候補だけを残す（大文字と小文字を区別しない）。↓ で候補へ、先頭の候補の ↑ で欄へ戻る。
  // 打った後の Enter で当たった候補を選ぶ。担当なしと人の両方に当たれば人を選ぶ（空の欄の Enter では選ばない）。
  // actions は候補の前に置く操作（「自分に割り当てる」。role="menuitem"）で、選ぶと onselect に値を渡す。絞り込んでいる間は隠す。
  // 窓の中は Tab で欄と候補の間を移れ、外へ出たら閉じる（panel と同じ）
  // iconOnly を真にすると（ガントの担当）、ボタンの中身を lead（アバター）だけにし、値の名前は title と読み上げの名前で伝える。
  // 押せないときの title は「名前 — 理由」にする（見える名前が無いので、理由だけにすると誰の担当か分からない）。
  // optionLead を渡すと、一覧の各行の文字の前に描く（担当のアバター）。値を受け取る
  type Option = { value: string; text: string };
  let {
    attr,
    text,
    unset = false,
    options,
    current,
    onselect,
    locked,
    onopen,
    retry,
    retrying = false,
    failedNote,
    busy = false,
    lead,
    panel,
    tone,
    points = false,
    searchable = false,
    actions = [],
    iconOnly = false,
    optionLead,
  }: {
    attr: string;
    text: string;
    unset?: boolean;
    options: readonly Option[];
    current: string;
    onselect: (value: string) => void;
    locked?: string;
    onopen?: () => void;
    retry?: () => void;
    retrying?: boolean;
    failedNote?: string;
    busy?: boolean;
    lead?: Snippet;
    // 渡すと、メニューの代わりに窓（role="dialog"。モーダルにしない）を開き、中にこの内容（期日の日付の欄など）を置く。close で窓を閉じてチップへ戻る
    panel?: Snippet<[() => void]>;
    // 期日の切れ、今日、今週の色（DueChip と同じ .is-danger、.is-warn）
    tone?: 'danger' | 'warn';
    // ポイントのチップ。数を見本と同じ等幅の書体（.is-points）で出す
    points?: boolean;
    searchable?: boolean;
    actions?: readonly Option[];
    iconOnly?: boolean;
    optionLead?: Snippet<[string]>;
  } = $props();

  const ids = $props.id();
  const label = $derived(t('attrChipLabel', { attr, value: unset ? t('attrChipUnset') : text }));
  const reasonId = `${ids}-reason`;
  let open = $state(false);
  let query = $state('');
  let searchInput = $state<HTMLInputElement>();
  // 窓の形（Tab で中を移れ、外へ出たら閉じる）
  const dialog = $derived(panel !== undefined || searchable);
  const needle = $derived(attrSearchNeedle(query));
  const shownOptions = $derived(filterAttrOptions(options, needle));
  const shownActions = $derived(needle === '' ? actions : []);
  // 読み込み中と失敗の間は、候補が無いとは言えないので出さない
  const searchEmpty = $derived(
    searchable && needle !== '' && shownOptions.length === 0 && !busy && retry === undefined,
  );
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let list = $state<HTMLElement>();
  // 今開いている間に「もう一度試す」を押したか
  let tried = $state(false);
  let announced = $state('');
  const failedAgain = $derived(tried && !retrying && retry !== undefined);
  // 読み直しが成功して「もう一度試す」が外れたら戻す（後の別の失敗を、押していないのに「まだ」と言わない）
  $effect(() => {
    if (retry === undefined) tried = false;
  });
  const retryText = $derived(
    retrying ? t('retrying') : failedAgain ? `${t('retryFailed')}。${t('retry')}` : t('retry'),
  );
  const status = $derived(
    open && panel === undefined
      ? retry !== undefined
        ? retrying
          ? t('retrying')
          : failedAgain
            ? t('retryFailed')
            : (failedNote ?? '')
        : busy
          ? t('loading')
          : searchEmpty
            ? t('attrSearchEmpty')
            : ''
      : '',
  );

  function items(): HTMLElement[] {
    return list ? [...list.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')] : [];
  }

  // 押したボタンの右端に合わせて下に置く。画面の下に収まらなければ上に置く。高さの上限は画面の高さから余白を引いた値
  function place(): void {
    if (!button || !list) return;
    const margin = 8;
    const gap = 4;
    const rect = button.getBoundingClientRect();
    list.style.maxHeight = `${window.innerHeight - 2 * margin}px`;
    list.style.overflowY = 'auto';
    const { width, height } = list.getBoundingClientRect();
    const top =
      rect.bottom + gap + height <= window.innerHeight - margin
        ? rect.bottom + gap
        : Math.max(margin, rect.top - gap - height);
    const left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin));
    list.style.top = `${top}px`;
    list.style.left = `${left}px`;
  }

  async function show(): Promise<void> {
    if (locked !== undefined) return;
    open = true;
    tried = false;
    query = '';
    onopen?.();
    await tick();
    place();
    if (searchable) {
      searchInput?.focus();
      return;
    }
    if (panel !== undefined) {
      list?.querySelector<HTMLElement>('input, button')?.focus();
      return;
    }
    const all = items();
    (all.find((item) => item.getAttribute('aria-checked') === 'true') ?? all[0])?.focus();
  }

  function hide(restoreFocus: boolean): void {
    if (!open) return;
    open = false;
    if (restoreFocus) button?.focus();
  }

  function toggle(): void {
    if (open) hide(true);
    else void show();
  }

  function pick(value: string): void {
    hide(true);
    onselect(value);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return;
    // Alt と ↑ ↓ は行の並べ替え（TaskEntry）のキー。メニューの操作に使わず、そのまま行へ通す
    // 開いている間は、行が動いてメニューだけが取り残されないよう、行へも通さない
    if (event.altKey || event.ctrlKey || event.metaKey) {
      if (open) event.stopPropagation();
      return;
    }
    if (!open) {
      if (event.key === 'ArrowDown' && event.target === button) {
        event.preventDefault();
        void show();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
      return;
    }
    // 窓は中の欄とボタンの間を Tab で移れる。外へ出たときは onFocusOut が閉じる
    if (dialog && event.key === 'Tab') return;
    // 絞り込みの欄のキー。Enter で選ぶ候補は下の attrEnterChoice が決める
    if (event.target === searchInput) {
      // Home と End は文字の位置を動かす。↑ は欄の上に候補が無いので何もしない
      if (event.key === 'Home' || event.key === 'End') return;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        return;
      }
      // 選ぶ候補は attrEnterChoice（空の欄では選ばず、担当なしと人の両方に当たれば人）。「もう一度試す」は値でないので選ばない
      if (event.key === 'Enter') {
        event.preventDefault();
        const target = attrEnterChoice(shownOptions, needle);
        if (target) pick(target.value);
        return;
      }
    }
    if (event.key === 'Tab') {
      // 出た先へ移るので戻さない。メニューの中からは、チップへ戻して、そこから Tab を進める
      const inside = list?.contains(event.target as Node) ?? false;
      open = false;
      if (inside) button?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const all = items();
    if (all.length === 0) return;
    event.preventDefault();
    const at = all.indexOf(event.target as HTMLElement);
    // 絞り込みの窓では、先頭の項目の ↑ で欄へ戻る（打ち直せるように）
    if (searchable && at === 0 && event.key === 'ArrowUp') {
      searchInput?.focus();
      return;
    }
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? all.length - 1
          : at < 0
            ? 0
            : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    all[next]?.focus();
  }

  function onFocusOut(event: FocusEvent): void {
    if (!dialog || !open) return;
    const next = event.relatedTarget;
    if (next === null || (next instanceof Node && root?.contains(next))) return;
    hide(false);
  }

  function onWindowClick(event: MouseEvent): void {
    if (open && root && event.target instanceof Node && !root.contains(event.target)) hide(false);
  }

  // 外へフォーカスが出た（マウスで別の所を押した場合を含む）は onWindowClick に任せ、ここでは何もしない
  $effect(() => {
    if (!open) return;
    const reposition = (event: Event): void => {
      if (event.target instanceof Node && list?.contains(event.target)) return;
      place();
    };
    // 幅が変わったときだけ閉じる（スマホのアドレスバーの出入りは高さだけが変わる。そのときは置き直す）
    let width = window.innerWidth;
    const close = (): void => {
      if (window.innerWidth !== width) {
        // 窓を外してからフォーカスを戻す（外す前に戻すと、日付の欄の blur が打ちかけの日付を保存する）
        const inside = list?.contains(document.activeElement) === true;
        hide(false);
        if (inside) void tick().then(() => button?.focus());
      } else place();
      width = window.innerWidth;
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', close);
    };
  });

  // 状態の文字は、領域を描いた次のフレームで入れる（最初から文字が入っていると読み上げられないことがある）
  $effect(() => {
    const next = status;
    if (!open) {
      announced = '';
      return;
    }
    // いったん空にしてから入れる（失敗が続いて同じ文になっても、読み上げが黙らないように）
    announced = '';
    const frame = requestAnimationFrame(() => {
      announced = next;
    });
    return () => cancelAnimationFrame(frame);
  });

  // 候補が読み終わるなどで中身が替わったら、置き直す
  $effect(() => {
    void options.length;
    void shownOptions.length;
    void failedNote;
    void busy;
    if (!open) return;
    void tick().then(() => {
      place();
      // 「もう一度試す」が消えるなどでフォーカスが落ちたら、選んでいる項目（無ければ先頭）へ戻す（Esc で閉じられるように）
      if (open && list && !list.contains(document.activeElement)) {
        if (searchable) {
          searchInput?.focus();
          return;
        }
        const all = items();
        (all.find((item) => item.getAttribute('aria-checked') === 'true') ?? all[0])?.focus();
      }
    });
  });
</script>

<svelte:window onclick={onWindowClick} />

<!-- キーは中のボタンから届く。包む要素そのものはフォーカスを受けない -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<span
  class="row-menu attr-chip"
  class:is-points={points}
  bind:this={root}
  onkeydown={onKeydown}
  onfocusout={onFocusOut}
>
  <!-- アバター（lead）はボタンの外に置く。頭文字が文字として数えられ、見える名前が aria-label を含まなくなるため。
       iconOnly は見える名前が無いので、アバター（decorative）をボタンの中に置く -->
  {#if !iconOnly}{@render lead?.()}{/if}
  <button
    class={iconOnly ? 'attr-icon-btn' : 'chip chip-btn'}
    class:is-unset={unset && !iconOnly}
    class:is-danger={tone === 'danger'}
    class:is-warn={tone === 'warn'}
    type="button"
    bind:this={button}
    aria-haspopup={locked === undefined ? (dialog ? 'dialog' : 'menu') : undefined}
    aria-expanded={locked === undefined ? open : undefined}
    aria-disabled={locked !== undefined ? 'true' : undefined}
    aria-describedby={locked !== undefined ? reasonId : undefined}
    aria-label={label}
    title={iconOnly && locked !== undefined ? `${text} — ${locked}` : (locked ?? text)}
    onfocus={() => root?.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
    onclick={toggle}
  >
    {#if iconOnly}
      {@render lead?.()}
    {:else}
      <span class="chip-text">{text}</span>
      {#if locked === undefined}<Icon name="chevron" />{/if}
    {/if}
  </button>
  {#if locked !== undefined}
    <span class="visually-hidden" id={reasonId}>{locked}</span>
  {/if}
  {#if open && panel !== undefined}
    <div
      class="account-menu-list row-menu-list attr-panel"
      role="dialog"
      aria-label={t('attrMenuLabel', { attr })}
      bind:this={list}
    >
      {@render panel(() => hide(true))}
    </div>
  {:else if open && searchable}
    <div
      class="account-menu-list row-menu-list attr-panel attr-search"
      role="dialog"
      aria-label={t('attrMenuLabel', { attr })}
      bind:this={list}
    >
      <input
        class="input"
        type="search"
        autocomplete="off"
        aria-label={t('attrSearchLabel', { attr })}
        placeholder={t('attrSearchLabel', { attr })}
        bind:this={searchInput}
        bind:value={query}
      />
      <!-- 当たる候補が無いときは、空のメニューを置かずに文で知らせる（読み上げは状態の領域が伝える） -->
      {#if searchEmpty}
        <p class="action-note">{t('attrSearchEmpty')}</p>
      {/if}
      {#if !searchEmpty}
        <ul class="attr-search-list" role="menu" aria-label={t('attrMenuLabel', { attr })} aria-busy={busy}>
          {@render menuItems()}
        </ul>
      {/if}
    </div>
  {:else if open}
    <ul
      class="account-menu-list row-menu-list"
      role="menu"
      aria-label={t('attrMenuLabel', { attr })}
      aria-busy={busy}
      bind:this={list}
    >
      {@render menuItems()}
    </ul>
  {/if}
  {#if open && panel === undefined}
    <span class="visually-hidden" role="status" data-attr-chip-status>{announced}</span>
  {/if}
</span>

{#snippet menuItems()}
  {#each shownActions as action (action.value)}
    <li role="none">
      <button class="menu-item" type="button" role="menuitem" onclick={() => pick(action.value)}>
        <span>{action.text}</span>
      </button>
    </li>
  {/each}
  {#each shownOptions as option (option.value)}
    <li role="none">
      <button
        class="menu-item"
        type="button"
        role="menuitemradio"
        aria-checked={option.value === current}
        onclick={() => pick(option.value)}
      >
        {#if optionLead}
          <!-- 行の頭のアバターをそろえるため、選んでいる印は右端に置く -->
          {@render optionLead(option.value)}<span>{option.text}</span>
          {#if option.value === current}<span class="menu-item-end"><Icon name="check" /></span>{/if}
        {:else}
          {#if option.value === current}<Icon name="check" />{/if}<span>{option.text}</span>
        {/if}
      </button>
    </li>
  {/each}
  {#if busy && retry === undefined}
    <li role="none">
      <button class="menu-item" type="button" role="menuitem" aria-disabled="true">
        <span>{t('loading')}</span>
      </button>
    </li>
  {/if}
  {#if retry !== undefined}
    <li role="none">
      <button
        class="menu-item"
        type="button"
        role="menuitem"
        aria-disabled={retrying}
        onclick={() => {
          if (retrying) return;
          tried = true;
          retry?.();
        }}
      >
        <span>{failedNote}。{retryText}</span>
      </button>
    </li>
  {/if}
{/snippet}
