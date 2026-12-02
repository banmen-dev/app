<script lang="ts">
  import { tick } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import {
    blockText,
    carriedText,
    conflictBlockOf,
    convertedToOf,
    convertTargets,
    convertWord,
    isMiddleKind,
    lostLines,
    readConvertFacts,
    sendConvert,
    type ConvertBlock,
    type ConvertChoice,
    type ConvertFacts,
    type ConvertOutcome,
    type ConvertTo,
    type ItemKind,
  } from '../convert-kind.ts';
  import type { IssueType } from '../../shared/story.ts';
  import { t } from '../vocabulary.svelte.ts';
  import Dialog from './Dialog.svelte';
  import Icon from './Icon.svelte';

  // 種類を変える確認（design/kit.js の convertKind）。タスク、ストーリー、エピックの引き出しの「⋯」と、バックログの行の「⋯」から開く。
  // 変える先の種類をラジオで選び（元の種類は除く。先頭が既定）、引き継ぐものと URL の扱いを出す。
  // 開いたら詳細（task-detail、story-get、epic-get）を読み直して、変えられる人か、送る前に分かる理由（完了している、配下がある、
  // 取り込んだ、スプリントに入っている）を今の値に差し替える。読んでいる間は主ボタンを押しても送らない（aria-disabled）。
  // 読めなければ、そのまま開く（サーバーが今の状態で判定する）。
  // 変えられないと分かったら、選択肢を選べなくして理由を添える（TreeDeleteDialog の押せない選択肢と同じ形）。送って断られた理由
  // （409 の details.reason。コメント、添付、決まった欄の値、置く先のエピックの完了、本文の上限）は、ダイアログの中の role="alert" に出し、
  // 以後その理由で選べなくする。置く先のエピックが完了していても、サブタスクからエピックへの行き先は選べる。
  // 送っている間は、主ボタンを押しても無視し、ダイアログも閉じられない。
  // 結果は onfinish で親に渡す。変えられた（converted。already は、別の人が先に変えていた）、元が見つからない（gone）、
  // 終了したワークスペース（closed）は、親が閉じて木を読み直す。権限が無い（403）、通信や 5xx は、ダイアログの中に理由を出す
  type Source = { kind: ItemKind; id: string; title: string; issueType?: IssueType };
  let {
    slug,
    workspaceId,
    onfinish,
  }: {
    slug: string;
    workspaceId: string;
    onfinish: (outcome: ConvertOutcome) => void;
  } = $props();

  let open = $state(false);
  let dialog = $state<ReturnType<typeof Dialog>>();
  let source = $state<Source | null>(null);
  let choice = $state<ConvertChoice | null>(null);
  let facts = $state<ConvertFacts | null>(null);
  let sentBlock = $state<ConvertBlock | null>(null);
  let forbidden = $state(false);
  let loading = $state(false);
  let submitting = $state(false);
  let submitError = $state<string | null>(null);
  let generation = 0;
  let cancelButton = $state<HTMLButtonElement>();

  const ids = $props.id();
  const legendId = `${ids}-target`;
  const reasonId = `${ids}-reason`;
  const chooseAgainId = `${ids}-choose-again`;
  const outcomeHintId = `${ids}-outcome`;
  const alertId = `${ids}-alert`;
  const heading = $derived(source?.title ?? '');
  const sourceWord = $derived(source === null ? null : convertWord(source.kind, facts?.issueType ?? source.issueType));
  const targets = $derived(sourceWord === null ? [] : convertTargets[sourceWord]);
  const allowed = $derived(!forbidden && (facts === null || facts.allowed));
  // 選べない理由。読んで分かった理由と、送って断られた理由
  const block = $derived<ConvertBlock | null>(sentBlock ?? facts?.block ?? null);

  // 行き先ごとに選べないか。置く先のエピックの完了は、サブタスクをストーリー・バグ・タスクに変えるときだけ。それ以外の理由は、どの行き先も選べない
  function blocked(target: ConvertChoice): boolean {
    if (!allowed) return true;
    if (block === null) return false;
    // サブタスクの移動先になるエピックの完了は、ストーリー・バグ・タスクへの変更だけを止める。
    return block === 'parent_completed' && source?.kind === 'task' ? isMiddleKind(target) : true;
  }

  const usable = $derived(targets.filter((target) => !blocked(target)));
  const noneUsable = $derived(source !== null && usable.length === 0);
  const chosen = $derived(choice === null ? (usable[0] ?? null) : usable.includes(choice) ? choice : null);
  const chooseAgain = $derived(source !== null && !loading && !noneUsable && chosen === null);
  const sameLevel = $derived(source?.kind === 'story' && chosen !== null && isMiddleKind(chosen));
  const reasonText = $derived(
    source === null
      ? null
      : facts !== null && !facts.allowed
        ? t('convertKindForbidden', { leader: t('leader') })
        : facts?.block == null
          ? null
          : blockText(facts.block, source.kind),
  );

  $effect(() => {
    return () => {
      generation++;
      submitting = false;
      open = false;
    };
  });

  export function show(next: Source, trigger?: HTMLElement | null): void {
    generation++;
    const mine = generation;
    source = next;
    choice = null;
    facts = null;
    sentBlock = null;
    forbidden = false;
    submitting = false;
    submitError = null;
    loading = true;
    dialog?.show(trigger);
    void refresh(next, mine);
  }

  // 詳細を読み直す。消えていれば（先に変えた、削除した）閉じて親に渡す。読めなければ今の値のまま
  async function refresh(current: Source, mine: number): Promise<void> {
    loading = true;
    try {
      const result = await readConvertFacts(current.kind, slug, workspaceId, current.id);
      if (mine !== generation || !open) return;
      if (result.ok) {
        facts = result.data;
        sentBlock = null;
        if (!result.data.allowed) forbidden = true;
        await tick();
        if (
          mine === generation &&
          open &&
          (document.activeElement === null || document.activeElement === document.body)
        ) {
          cancelButton?.focus();
        }
      } else if (result.status === 401) {
        await invalidateAll();
      } else if (result.status === 404 || result.status === 400) {
        finishMissing(current, convertedToOf(result.error?.details));
      }
    } finally {
      if (mine === generation) loading = false;
    }
  }

  // 元が見つからない。別の人が先に変えていれば先へ、そうでなければ見つからないとして渡す
  function finishMissing(current: Source, to: ConvertTo | undefined): void {
    open = false;
    onfinish(
      to === undefined
        ? { type: 'gone' }
        : { type: 'converted', from: { kind: current.kind, id: current.id }, to, already: true },
    );
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (source === null || submitting || loading || chosen === null || noneUsable) return;
    const current = source;
    const target = chosen;
    choice = target;
    const mine = generation;
    submitting = true;
    submitError = null;
    try {
      const result = await sendConvert(
        current.kind,
        slug,
        workspaceId,
        current.id,
        target,
        facts?.issueType ?? current.issueType,
      );
      if (mine !== generation) return;
      if (result.ok) {
        open = false;
        onfinish({
          type: 'converted',
          from: { kind: current.kind, id: current.id, issueType: facts?.issueType ?? current.issueType },
          to: result.data,
          already: false,
        });
      } else if (result.status === 401) {
        await invalidateAll();
      } else if (result.status === 404) {
        finishMissing(current, convertedToOf(result.error?.details));
      } else if (result.status === 403 && result.error?.code === 'forbidden') {
        forbidden = true;
        submitError = t('convertKindForbidden', { leader: t('leader') });
      } else if (result.status === 409 && result.error?.code === 'workspace_closed') {
        open = false;
        onfinish({ type: 'closed' });
      } else if (result.status === 409) {
        const reason = conflictBlockOf(current.kind, result.error?.details);
        if (reason === 'changed') {
          // 先に変えた要求があった。先が引ければ開き、引けなければ今の状態を読み直す
          const to = convertedToOf(result.error?.details);
          if (to !== undefined) {
            finishMissing(current, to);
          } else {
            submitError = t('convertFailed');
            void refresh(current, mine);
          }
        } else if (reason !== undefined) {
          sentBlock = reason;
          submitError = blockText(reason, current.kind);
        } else {
          submitError = t('convertFailed');
        }
      } else {
        submitError = t('convertFailed');
      }
    } finally {
      if (mine === generation) submitting = false;
    }
  }

  const status = $derived(
    submitting
      ? t('convertKindSubmitting')
      : loading
        ? t('convertKindLoading')
        : chooseAgain
          ? t('convertKindChooseAgain')
          : '',
  );
  const lost = $derived(sourceWord === null || chosen === null ? [] : lostLines(sourceWord, chosen));
</script>

<Dialog bind:this={dialog} bind:open dismissible={!submitting} title={t('convertKindTitle', { title: heading })}>
  <form class="form" id="{ids}-form" onsubmit={submit} novalidate>
    {#if source !== null}
      <div class="field">
        <span class="field-label" id={legendId}>{t('convertKindField')}</span>
        <div
          class="choice-list"
          role="radiogroup"
          aria-labelledby={legendId}
          aria-busy={loading}
          aria-describedby={chooseAgain ? chooseAgainId : undefined}
        >
          {#each targets as target (target)}
            <label class="choice">
              <input
                type="radio"
                name="{ids}-kind"
                value={target}
                checked={chosen === target}
                disabled={loading || submitting || blocked(target)}
                aria-describedby={blocked(target)
                  ? reasonText !== null
                    ? reasonId
                    : submitError !== null
                      ? alertId
                      : undefined
                  : undefined}
                onchange={() => (choice = target)}
              />
              <div><b>{t(target)}</b></div>
            </label>
          {/each}
        </div>
        {#if loading}
          <span class="field-hint" aria-hidden="true">{t('convertKindLoading')}</span>
        {:else if reasonText !== null}
          <span class="field-hint" id={reasonId}>{reasonText}</span>
        {/if}
        {#if chooseAgain}
          <span class="field-hint" id={chooseAgainId}>{t('convertKindChooseAgain')}</span>
        {/if}
      </div>
      <div class="field">
        <span class="field-label">{t('convertKindCarried')}</span>
        <span class="field-hint">{carriedText()}</span>
      </div>
      {#if chosen !== null}
        <div class="field">
          <span class="field-label">{t('convertKindLost')}</span>
          {#each lost as line (line)}
            <span class="field-hint">{line}</span>
          {:else}
            <span class="field-hint">{t('convertKindLostNone')}</span>
          {/each}
        </div>
        <p class="field-hint" id={outcomeHintId}>{t(sameLevel ? 'convertKindSameLevelHint' : 'convertKindHint')}</p>
      {/if}
    {/if}
    {#if submitError !== null}
      <div class="callout is-danger" role="alert" id={alertId}><Icon name="alert" /><span>{submitError}</span></div>
    {/if}
    <span class="visually-hidden" role="status">{status}</span>
  </form>
  {#snippet footer(close)}
    <button class="btn is-quiet" type="button" aria-disabled={submitting} onclick={close} bind:this={cancelButton}>
      {t('cancel')}
    </button>
    <button
      class="btn is-primary"
      type="submit"
      form="{ids}-form"
      aria-disabled={submitting || loading || noneUsable || chosen === null}
      aria-describedby={chooseAgain
        ? chooseAgainId
        : chosen !== null
          ? outcomeHintId
          : reasonText !== null
            ? reasonId
            : submitError !== null
              ? alertId
              : undefined}
    >
      {submitting ? t('convertKindSubmitting') : t('convertKindSubmit')}
    </button>
  {/snippet}
</Dialog>
