// 手で並べ替える並び（position）で、作る行や移す行の新しい位置を決める。
// 並びは position、id の順（同じ値の行は id の順）。読み取りは各操作が、移す先の中から移す行を除いて行う
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import type { MoveConflictReason } from '../../shared/operations/task/task-move.ts';
import { ApiError } from '../errors.ts';

export type Positioned = { id: string; position: string };

// 一度に振り直す同じ値の行の上限。読むのは上限より1行多くまでで、超えたら振り直さず 409 で断る（batch() を際限なく大きくしない）。
// 同じ値は同時に作った行にしかできないので、ふつうは数行
export const MAX_TIES = 40;

// 移動を 409 の conflict で断る。理由は details.reason に載せる
export function moveConflict(reason: MoveConflictReason): ApiError {
  return new ApiError(409, 'conflict', { reason });
}

// 新しい位置と、同じ値の行の振り直し。振り直す行は、読んだときの値（from）のままなら to に書く
export type MovePlan = { position: string; renumber: { id: string; from: string; to: string }[] };

// 先頭。first は移す先の最初の行
export function placeFirst(first: Positioned | undefined): MovePlan {
  return { position: generateKeyBetween(null, first?.position ?? null), renumber: [] };
}

// 末尾。last は移す先の最後の行
export function placeLast(last: Positioned | undefined): MovePlan {
  return { position: generateKeyBetween(last?.position ?? null, null), renumber: [] };
}

// 直前の行（after）の直後。ties は after と同じ値で id が after より後ろの行（id の順）、next は after より大きい値の最初の行。
// ties があると、after と ties の間に入れる値が無い（同時に作った行は同じ値になりうる）。そのときは、移す行と ties を
// after と next の間に並べて振り直す（先頭の値が移す行、残りが ties の順）
export function placeAfter(after: Positioned, ties: readonly Positioned[], next: Positioned | undefined): MovePlan {
  if (ties.length > MAX_TIES) throw moveConflict('ties');
  const upper = next?.position ?? null;
  if (ties.length === 0) return { position: generateKeyBetween(after.position, upper), renumber: [] };
  const keys = generateNKeysBetween(after.position, upper, ties.length + 1);
  return {
    position: keys[0]!,
    renumber: ties.map((row, index) => ({ id: row.id, from: row.position, to: keys[index + 1]! })),
  };
}

// 作成時に照合する範囲。ここに別の行が増えたり、同じ値の行が動いたりすると、読んだ計画で別の行を追い越してしまう。
export function createPositionWindow(after: Positioned, plan: MovePlan) {
  return {
    lastPosition: plan.renumber.at(-1)?.to ?? plan.position,
    expected: JSON.stringify([[after.position, after.id], ...plan.renumber.map((row) => [row.from, row.id])]),
  };
}
