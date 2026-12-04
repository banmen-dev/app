// プランの変更を Stripe Checkout で行うときの、画面の呼び分けの判定（billing-checkout.ts。Issue #1902）
import { describe, expect, test } from 'vitest';
import type { ErrorCode } from '../shared/errors.ts';
import { dictionary } from '../shared/vocabulary.ts';
import { checkoutReturnOf, checkoutStartResultOf } from './billing-checkout.ts';

const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_FAKE1902';

const failure = (status: number, code: ErrorCode = 'internal', details?: unknown) => ({
  ok: false as const,
  status,
  error: { code, message: '', details },
});

describe('Checkout の作成を送った結果', () => {
  test('通って Stripe の Checkout の URL が返れば、そこへ移る', () => {
    expect(checkoutStartResultOf({ ok: true, data: { url: CHECKOUT_URL } })).toEqual({ redirect: CHECKOUT_URL });
  });

  test('返った URL が https://checkout.stripe.com/ で始まらなければ移らず、開いたまま失敗を出す', () => {
    for (const url of [
      'https://evil.example/c/pay/cs_test_FAKE',
      'http://checkout.stripe.com/c/pay/cs_test_FAKE',
      'https://checkout.stripe.com.evil.example/c/pay',
      'https://checkout.stripe.com@evil.example/',
      'javascript:alert(1)',
      '/fake/relative',
      '',
    ]) {
      expect(checkoutStartResultOf({ ok: true, data: { url } }), url).toEqual({ stay: 'failed' });
    }
  });

  test('409 はサブスクリプションがあれば subscription_exists、個別の契約なら custom_contract、ほかは state_changed で閉じる', () => {
    expect(checkoutStartResultOf(failure(409, 'conflict', { reason: 'subscription_exists' }))).toEqual({
      close: 'subscription_exists',
    });
    expect(checkoutStartResultOf(failure(409, 'conflict', { reason: 'custom_contract' }))).toEqual({
      close: 'custom_contract',
    });
    expect(checkoutStartResultOf(failure(409, 'conflict', { reason: 'personal_organization' }))).toEqual({
      close: 'state_changed',
    });
    expect(checkoutStartResultOf(failure(409, 'conflict'))).toEqual({ close: 'state_changed' });
    expect(checkoutStartResultOf(failure(409, 'conflict', { reason: 'unknown_reason' }))).toEqual({
      close: 'state_changed',
    });
  });

  test('404 と 403 は閉じて unavailable、401 はログインへ', () => {
    expect(checkoutStartResultOf(failure(404, 'not_found'))).toEqual({ close: 'unavailable' });
    expect(checkoutStartResultOf(failure(403, 'organization_suspended'))).toEqual({ close: 'unavailable' });
    expect(checkoutStartResultOf(failure(401, 'unauthenticated'))).toEqual({ close: 'unauthenticated' });
  });

  test('503（Stripe の失敗）、5xx、通信の切れは開いたまま失敗を出す（Checkout はまだ何も書いていない）', () => {
    expect(checkoutStartResultOf(failure(503, 'unavailable'))).toEqual({ stay: 'failed' });
    expect(checkoutStartResultOf(failure(500))).toEqual({ stay: 'failed' });
    expect(checkoutStartResultOf({ ok: false, status: 0, error: null })).toEqual({ stay: 'failed' });
  });

  test('429 は開いたまま、待ってから試す案内を出す（すぐに押し直しても通らない）', () => {
    expect(checkoutStartResultOf(failure(429, 'rate_limited'))).toEqual({ stay: 'rate_limited' });
  });
});

describe('Checkout から戻ったときの ?checkout=', () => {
  test('success と cancel を読む（文字列でも URLSearchParams でも）', () => {
    expect(checkoutReturnOf('?checkout=success')).toBe('success');
    expect(checkoutReturnOf('?checkout=cancel')).toBe('cancel');
    expect(checkoutReturnOf(new URLSearchParams('checkout=success&x=1'))).toBe('success');
    expect(checkoutReturnOf('?tab=plan&checkout=cancel')).toBe('cancel');
  });

  test('無い、空、ほかの値、大文字は null', () => {
    for (const search of ['', '?', '?checkout=', '?checkout=SUCCESS', '?checkout=done', '?other=success']) {
      expect(checkoutReturnOf(search), search).toBeNull();
    }
  });
});

describe('言葉の辞書', () => {
  test('組織の変更の履歴で Stripe の変更をした人を「Stripe」と出す', () => {
    expect((dictionary as Record<string, string>).orgHistoryActorStripe).toBe('Stripe');
  });
});
