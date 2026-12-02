import { tick } from 'svelte';
import { focusPageHeading } from './focus-heading.ts';
import { convertWord, type ConvertOutcome, type ConvertTo } from './convert-kind.ts';
import { showToast } from './toast.svelte.ts';
import { t } from './vocabulary.svelte.ts';

// 種類を変えた後の画面の後始末。ダイアログ（ConvertKindDialog）の結果を、引き出しの枠（+layout.svelte）とバックログの画面が同じ流れで扱う。
// 流れは、知らせる → 開いていた引き出しを閉じる（close）→ 木を読み直す（reload）→ 変えた先の行へフォーカスを移す。
// 変えた先の行が木に無い（絞り込みに当たらない、畳んだ枝の中）ときは、画面の見出しへ移す。
// 終了したワークスペース（closed）は、親が枠ごと読み直す（stale）。取り消しのボタンは出さない（種類を変えたタスクの復元は断る決まり）
export async function finishConvert(
  outcome: ConvertOutcome,
  hooks: { close?: () => Promise<unknown> | void; reload: () => Promise<unknown> | void; stale: () => void },
): Promise<void> {
  if (outcome.type === 'closed') {
    showToast(t('workspaceClosedReadOnly', { workspace: t('workspace') }), 'alert');
    hooks.stale();
    return;
  }
  if (outcome.type === 'gone') {
    showToast(t('convertGone'), 'alert');
    await hooks.close?.();
    await hooks.reload();
    await tick();
    focusPageHeading();
    return;
  }
  showToast(
    outcome.already
      ? t('convertKindChanged')
      : t('convertKindDone', {
          from: t(convertWord(outcome.from.kind, outcome.from.issueType)),
          to: t(convertWord(outcome.to.kind, outcome.to.issueType)),
        }),
    'check',
  );
  await hooks.close?.();
  await hooks.reload();
  await tick();
  focusConverted(outcome.to);
}

const rowAttribute = { task: 'data-task-id', story: 'data-story-id', epic: 'data-epic-id' } as const;

// 変えた先の行の題へフォーカスを移す。畳んだ枝の中や、木に無ければ見出しへ
export function focusConverted(to: ConvertTo): void {
  const row = document.querySelector<HTMLElement>(`[${rowAttribute[to.kind]}="${CSS.escape(to.id)}"]`);
  if (row !== null && row.closest('[hidden]') === null) {
    row.focus();
    if (document.activeElement === row) return;
  }
  focusPageHeading();
}
