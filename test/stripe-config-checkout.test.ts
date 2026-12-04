// Price の ID の逆引き（stripePlanOfPrice）と、画面がプランの変更を Checkout で行うかの判定（stripeCheckoutEnabled）。Issue #1902
import { describe, expect, test } from 'vitest';
import { stripeCheckoutEnabled, stripePlanOfPrice } from '../src/server/billing/stripe-config.ts';
import { FAKE_STRIPE_PRICES, stripeEnv } from './stripe-helpers.ts';

describe('stripePlanOfPrice', () => {
  test('STRIPE_PRICES の8つの Price（定額プランと周期）を、プランと周期に逆に引く', () => {
    const env = stripeEnv();
    expect(stripePlanOfPrice(env, 'price_FAKEsmallMonthly')).toEqual({ plan: 'small', interval: 'monthly' });
    expect(stripePlanOfPrice(env, 'price_FAKEsmallYearly')).toEqual({ plan: 'small', interval: 'yearly' });
    expect(stripePlanOfPrice(env, 'price_FAKEproMonthly')).toEqual({ plan: 'pro', interval: 'monthly' });
    expect(stripePlanOfPrice(env, 'price_FAKEproYearly')).toEqual({ plan: 'pro', interval: 'yearly' });
    expect(stripePlanOfPrice(env, 'price_FAKEteamMonthly')).toEqual({ plan: 'team', interval: 'monthly' });
    expect(stripePlanOfPrice(env, 'price_FAKEteamYearly')).toEqual({ plan: 'team', interval: 'yearly' });
    expect(stripePlanOfPrice(env, 'price_FAKEbusinessMonthly')).toEqual({ plan: 'business', interval: 'monthly' });
    expect(stripePlanOfPrice(env, 'price_FAKEbusinessYearly')).toEqual({ plan: 'business', interval: 'yearly' });
  });

  test('知らない Price、空、大文字小文字の違う値は null', () => {
    const env = stripeEnv();
    for (const price of [
      'price_FAKEunknown',
      '',
      'PRICE_FAKEteamMonthly',
      'price_faketeammonthly',
      ' price_FAKEteamMonthly',
    ]) {
      expect(stripePlanOfPrice(env, price), price).toBeNull();
    }
  });

  test('STRIPE_PRICES が無い、空、JSON でない、配列なら null（例外にしない）', () => {
    for (const prices of [undefined, '', 'not json', '[]', 'null', '"price_FAKEteamMonthly"']) {
      expect(
        stripePlanOfPrice(stripeEnv({ STRIPE_PRICES: prices }), 'price_FAKEteamMonthly'),
        String(prices),
      ).toBeNull();
    }
  });

  test('知らないキー（個別、パーソナル、形の崩れたキー）に置いた Price と、price_ で始まらない値は引かない', () => {
    const env = stripeEnv({
      STRIPE_PRICES: JSON.stringify({
        'custom:monthly': 'price_FAKEcustom',
        'personal:yearly': 'price_FAKEpersonal',
        'team:weekly': 'price_FAKEweekly',
        team: 'price_FAKEbare',
        ['__proto__']: 'price_FAKEproto',
        'business:monthly': 'FAKEnotPrice',
      }),
    });
    for (const price of [
      'price_FAKEcustom',
      'price_FAKEpersonal',
      'price_FAKEweekly',
      'price_FAKEbare',
      'price_FAKEproto',
      'FAKEnotPrice',
    ]) {
      expect(stripePlanOfPrice(env, price), price).toBeNull();
    }
  });

  test('同じ Price が2つのキーに置かれていたら、どちらとも決められないので null', () => {
    const env = stripeEnv({
      STRIPE_PRICES: JSON.stringify({
        'team:monthly': 'price_FAKEshared',
        'business:monthly': 'price_FAKEshared',
        'team:yearly': 'price_FAKEteamYearly',
      }),
    });
    expect(stripePlanOfPrice(env, 'price_FAKEshared')).toBeNull();
    expect(stripePlanOfPrice(env, 'price_FAKEteamYearly')).toEqual({ plan: 'team', interval: 'yearly' });
  });

  test('フラグがオフでも逆引きはする（反映するかは呼び出し側が決める）', () => {
    expect(stripePlanOfPrice(stripeEnv({ STRIPE_BILLING_ENABLED: 'false' }), 'price_FAKEteamYearly')).toEqual({
      plan: 'team',
      interval: 'yearly',
    });
  });
});

describe('stripeCheckoutEnabled', () => {
  test('フラグがオンで、キーと署名の鍵があり、8つの Price が揃えば true', () => {
    expect(stripeCheckoutEnabled(stripeEnv())).toBe(true);
  });

  test('フラグがオフ（"false"、"TRUE"、"1"、空、未設定）なら false', () => {
    for (const flag of ['false', 'TRUE', '1', '', undefined]) {
      expect(stripeCheckoutEnabled(stripeEnv({ STRIPE_BILLING_ENABLED: flag })), String(flag)).toBe(false);
    }
  });

  test('キーが無い、空、空白だけなら false', () => {
    for (const key of [undefined, '', '   ']) {
      expect(stripeCheckoutEnabled(stripeEnv({ STRIPE_SECRET_KEY: key })), String(key)).toBe(false);
    }
  });

  test('Price の対応が1つでも欠ける、形が崩れていれば false', () => {
    const prices = JSON.parse(FAKE_STRIPE_PRICES) as Record<string, string>;
    for (const key of Object.keys(prices)) {
      const rest = { ...prices };
      delete rest[key];
      expect(stripeCheckoutEnabled(stripeEnv({ STRIPE_PRICES: JSON.stringify(rest) })), key).toBe(false);
      expect(
        stripeCheckoutEnabled(stripeEnv({ STRIPE_PRICES: JSON.stringify({ ...prices, [key]: 'not-a-price' }) })),
        key,
      ).toBe(false);
    }
    for (const raw of [undefined, '', '{}', 'not json']) {
      expect(stripeCheckoutEnabled(stripeEnv({ STRIPE_PRICES: raw })), String(raw)).toBe(false);
    }
  });

  test('webhook の署名の鍵が無い、空、空白だけなら false（払った結果を受けられず、契約に反映されない）', () => {
    for (const secret of [undefined, '', '   ']) {
      expect(stripeCheckoutEnabled(stripeEnv({ STRIPE_WEBHOOK_SECRET: secret })), String(secret)).toBe(false);
    }
  });
});
