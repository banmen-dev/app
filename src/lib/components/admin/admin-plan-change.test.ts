// 組織の管理者のプランの変更のダイアログ（AdminPlanDialog.svelte）が、開いたときに選ぶ契約と、送った結果の振り分け
import { describe, expect, test } from 'vitest';
import type { ErrorCode } from '../../../shared/errors.ts';
import { initialSelection, planChangeResultOf } from './admin-plan-change.ts';

describe('開いたときの選択', () => {
  test('定額プランの契約は、今の契約と周期を選ぶ', () => {
    expect(initialSelection({ plan: 'business', billing_interval: 'yearly' }, 30)).toEqual({
      plan: 'business',
      interval: 'yearly',
    });
  });

  test('未契約は、今の人数の上限を満たす最小の定額プランを月払いで選ぶ', () => {
    expect(initialSelection(null, 3)).toEqual({ plan: 'small', interval: 'monthly' });
    expect(initialSelection(null, 15)).toEqual({ plan: 'team', interval: 'monthly' });
    expect(initialSelection(null, 16)).toEqual({ plan: 'business', interval: 'monthly' });
  });

  test('50 人を超える上限と、個別の契約はプロを選び、個別の周期を残す', () => {
    expect(initialSelection(null, 80)).toEqual({ plan: 'pro', interval: 'monthly' });
    expect(initialSelection({ plan: 'custom', billing_interval: 'yearly' }, 80)).toEqual({
      plan: 'pro',
      interval: 'yearly',
    });
  });
});

describe('送った結果', () => {
  const failure = (status: number, code: ErrorCode = 'internal', details?: unknown) => ({
    ok: false as const,
    status,
    error: { code, message: '', details },
  });

  test('通ったら閉じて done', () => {
    expect(planChangeResultOf({ ok: true, data: {} })).toEqual({ close: 'done' });
  });

  test('409 は個別の契約なら custom_contract、ほかは state_changed で閉じる', () => {
    expect(planChangeResultOf(failure(409, 'conflict', { reason: 'custom_contract' }))).toEqual({
      close: 'custom_contract',
    });
    expect(planChangeResultOf(failure(409, 'conflict'))).toEqual({ close: 'state_changed' });
    expect(planChangeResultOf(failure(409, 'conflict', { reason: 'personal_organization' }))).toEqual({
      close: 'state_changed',
    });
  });

  test('409 の checkout_required（請求を始めているが支払いの画面をまだ出せない）は、別の人が変えたとせず checkout_required で閉じる', () => {
    expect(planChangeResultOf(failure(409, 'conflict', { reason: 'checkout_required' }))).toEqual({
      close: 'checkout_required',
    });
  });

  test('404 と 403 は閉じて unavailable、401 はログインへ', () => {
    expect(planChangeResultOf(failure(404, 'not_found'))).toEqual({ close: 'unavailable' });
    expect(planChangeResultOf(failure(403, 'organization_suspended'))).toEqual({ close: 'unavailable' });
    expect(planChangeResultOf(failure(401, 'unauthenticated'))).toEqual({ close: 'unauthenticated' });
  });

  test('5xx と通信の切れは書かれたか分からないので開いたまま、ほかの失敗も開いたまま', () => {
    expect(planChangeResultOf(failure(500))).toEqual({ stay: 'unknown' });
    expect(planChangeResultOf({ ok: false, status: 0, error: null })).toEqual({ stay: 'unknown' });
    expect(planChangeResultOf(failure(429, 'rate_limited'))).toEqual({ stay: 'failed' });
  });
});
