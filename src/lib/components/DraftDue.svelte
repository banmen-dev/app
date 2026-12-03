<script lang="ts">
  import { dueStatus } from '../../shared/due.ts';
  import { formatMonthDay } from '../format.ts';
  import { t } from '../vocabulary.svelte.ts';
  import AttrChip from './AttrChip.svelte';

  let {
    due = $bindable(null),
    clock,
    locked,
  }: { due?: string | null; clock: { today: string; weekStart: number }; locked?: string } = $props();

  const dueView = $derived.by((): { text: string; tone?: 'danger' | 'warn' } | null => {
    if (due === null) return null;
    try {
      const date = formatMonthDay(due);
      const status = dueStatus(due, clock.today, clock.weekStart);
      if (status === 'overdue') return { text: t('dueOverdue', { due: t('due'), date }), tone: 'danger' };
      if (status === 'today') return { text: t('dueToday'), tone: 'warn' };
      if (status === 'this_week') return { text: t('dueThisWeek', { date }), tone: 'warn' };
      return { text: date };
    } catch {
      return { text: due };
    }
  });

  // 日付の欄の値が、決めてよい日付か（打ちかけの年や、読めない入力は決めない）
  function completeDate(input: HTMLInputElement): string | null {
    const value = input.value;
    if (input.validity.badInput || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    return Number(value.slice(0, 4)) < 1000 ? null : value;
  }
  // Esc で窓を閉じる間の blur では決めない（AttrChip が閉じる前にチップへフォーカスを戻すので、欄はまだ DOM にある）
  let cancelling = false;
  // 窓を開いたときの期日。Esc は取り消しなので、開いている間に change で決めた値をこれに戻す
  let dueAtOpen: string | null = null;
  // カレンダーで選んだ日付は change で値だけを決め、窓は閉じない（Chrome は月や日を打っている途中でも完全な日付の change を出すので、
  // 閉じると残りの入力が届かない）。窓を閉じるのは Enter と、欄を離れたときだけ
  function pickDue(input: HTMLInputElement): void {
    if (cancelling) return;
    const value = completeDate(input);
    if (value !== null) due = value;
  }
  // viaEnter は Enter で決めたとき。同じ値でも閉じる。欄を離れたときは、決めた値と同じなら閉じない
  // （開き直して「クリア」へ移るときの blur で窓を閉じると、「クリア」が押せない）
  function commitDue(input: HTMLInputElement, close: () => void, viaEnter = false): void {
    if (!input.isConnected || cancelling) return;
    const value = completeDate(input);
    if (value === null) return;
    if (value === due) {
      if (viaEnter) close();
      return;
    }
    due = value;
    close();
  }
</script>

<AttrChip
  attr={t('due')}
  text={dueView === null ? t('due') : dueView.text}
  unset={dueView === null}
  tone={dueView?.tone}
  options={[]}
  current={due ?? ''}
  onselect={(value) => (due = value === '' ? null : value)}
  onopen={() => (dueAtOpen = due)}
  {locked}
>
  {#snippet panel(close)}
    <div>
      <input
        class="input"
        type="date"
        aria-label={t('due')}
        value={due ?? ''}
        onkeydown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            commitDue(event.currentTarget, close, true);
          } else if (event.key === 'Escape') {
            // 窓を閉じるのは AttrChip。開いてから change で決めた値を戻し、閉じる間の blur で決めないよう、次の描画まで印を立てる
            due = dueAtOpen;
            cancelling = true;
            requestAnimationFrame(() => (cancelling = false));
          }
        }}
        onchange={(event) => pickDue(event.currentTarget)}
        onblur={(event) => commitDue(event.currentTarget, close)}
      />
      {#if due !== null}
        <button
          class="menu-item"
          type="button"
          onclick={() => {
            due = null;
            close();
          }}
        >
          {t('dueClear')}
        </button>
      {/if}
    </div>
  {/snippet}
</AttrChip>
