// Stripe のカスタマーポータルを開く操作を送った結果の判定（billing-portal.ts）と、ポータルの URL の形（stripe-portal-url.ts。Issue #1903）
import { describe, expect, test } from 'vitest';
import type { ErrorCode } from '../shared/errors.ts';
import { isStripePortalUrl, STRIPE_PORTAL_URL_PREFIX } from '../shared/stripe-portal-url.ts';
import { portalStartResultOf } from './billing-portal.ts';

const PORTAL_URL = 'https://billing.stripe.com/p/session/test_FAKE1903portal';
const NOT_PORTAL = [
  'https://evil.example/p/session/test_FAKE',
  'http://billing.stripe.com/p/session/test_FAKE',
  'https://billing.stripe.com.evil.example/p/session',
  'https://billing.stripe.com@evil.example/',
  'https://checkout.stripe.com/c/pay/cs_test_FAKE',
  'HTTPS://BILLING.STRIPE.COM/p/session/test_FAKE',
  ' https://billing.stripe.com/p/session/test_FAKE',
  'javascript:alert(1)',
  '/fake/relative',
  '',
];

const failure = (status: number, code: ErrorCode = 'internal', details?: unknown) => ({
  ok: false as const,
  status,
  error: { code, message: '', details },
});

describe('ポータルの URL の形', () => {
  test('https://billing.stripe.com/ で始まる文字列だけを通す', () => {
    expect(STRIPE_PORTAL_URL_PREFIX).toBe('https://billing.stripe.com/');
    expect(isStripePortalUrl(PORTAL_URL)).toBe(true);
    for (const url of NOT_PORTAL) expect(isStripePortalUrl(url), url).toBe(false);
    for (const value of [null, undefined, 42, {}, [PORTAL_URL]]) expect(isStripePortalUrl(value)).toBe(false);
  });
});

describe('ポータルを開く操作を送った結果', () => {
  test('通ってポータルの URL が返れば、そこへ移る', () => {
    expect(portalStartResultOf({ ok: true, data: { url: PORTAL_URL } })).toEqual({ redirect: PORTAL_URL });
  });

  test('返った URL が https://billing.stripe.com/ で始まらなければ移らず failed', () => {
    for (const url of NOT_PORTAL) {
      expect(portalStartResultOf({ ok: true, data: { url } }), url).toEqual({ error: 'failed' });
    }
  });

  test('401 の unauthenticated はログインへ（unauthenticated）', () => {
    expect(portalStartResultOf(failure(401, 'unauthenticated'))).toEqual({ error: 'unauthenticated' });
  });

  test('409 は理由に関わらず state_changed（顧客やサブスクリプションが無い）', () => {
    for (const details of [{ reason: 'no_customer' }, { reason: 'no_subscription' }, undefined, { reason: 'x' }]) {
      expect(portalStartResultOf(failure(409, 'conflict', details)), JSON.stringify(details)).toEqual({
        error: 'state_changed',
      });
    }
  });

  test('404 と 403 は unavailable（担当でなくなった、請求が止まっている、組織が停止している）', () => {
    expect(portalStartResultOf(failure(404, 'not_found'))).toEqual({ error: 'unavailable' });
    expect(portalStartResultOf(failure(403, 'forbidden'))).toEqual({ error: 'unavailable' });
    expect(portalStartResultOf(failure(403, 'organization_suspended'))).toEqual({ error: 'unavailable' });
  });

  test('429 は rate_limited', () => {
    expect(portalStartResultOf(failure(429, 'rate_limited'))).toEqual({ error: 'rate_limited' });
  });

  test('503（Stripe の失敗）、500、400、通信の切れは failed', () => {
    expect(portalStartResultOf(failure(503, 'unavailable'))).toEqual({ error: 'failed' });
    expect(portalStartResultOf(failure(500))).toEqual({ error: 'failed' });
    expect(portalStartResultOf(failure(400, 'invalid_input'))).toEqual({ error: 'failed' });
    expect(portalStartResultOf({ ok: false, status: 0, error: null })).toEqual({ error: 'failed' });
  });
});
