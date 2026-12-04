// 請求のフラグと Price の対応（src/server/billing/stripe-config.ts、Issue #1901）。
// フラグは STRIPE_BILLING_ENABLED が "true" のときだけオン。Price は STRIPE_PRICES（JSON の文字列）から引き、形が合わなければ null
import { describe, expect, test } from 'vitest';
import { stripeBillingEnabled, stripePriceId } from '../src/server/billing/stripe-config.ts';
import { stripeEnv } from './stripe-helpers.ts';

describe('stripeBillingEnabled', () => {
  test('完了条件: "true" のときだけオン', () => {
    expect(stripeBillingEnabled(stripeEnv({ STRIPE_BILLING_ENABLED: 'true' }))).toBe(true);
  });

  test.each([
    ['"false"', 'false'],
    ['空', ''],
    ['"TRUE"', 'TRUE'],
    ['"True"', 'True'],
    ['"1"', '1'],
    ['"yes"', 'yes'],
    ['前に空白', ' true'],
    ['後ろに空白', 'true '],
    ['未設定', undefined],
  ])('断る場合: %s はオフ', (_, value) => {
    expect(stripeBillingEnabled(stripeEnv({ STRIPE_BILLING_ENABLED: value }))).toBe(false);
  });

  test('シークレットの有無はフラグに関わらない（キーが無くてもフラグは "true" ならオン）', () => {
    expect(stripeBillingEnabled(stripeEnv({ STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined }))).toBe(
      true,
    );
  });
});

describe('stripePriceId', () => {
  test.each([
    ['team', 'monthly', 'price_FAKEteamMonthly'],
    ['team', 'yearly', 'price_FAKEteamYearly'],
    ['business', 'monthly', 'price_FAKEbusinessMonthly'],
    ['business', 'yearly', 'price_FAKEbusinessYearly'],
  ] as const)('完了条件: %s の %s は対応の Price', (plan, interval, expected) => {
    expect(stripePriceId(stripeEnv(), plan, interval)).toBe(expected);
  });

  const prices = (value: unknown) => stripeEnv({ STRIPE_PRICES: JSON.stringify(value) });

  test.each([
    ['未設定', stripeEnv({ STRIPE_PRICES: undefined })],
    ['空', stripeEnv({ STRIPE_PRICES: '' })],
    ['JSON でない', stripeEnv({ STRIPE_PRICES: '{team:monthly=price_x}' })],
    ['途中で切れた JSON', stripeEnv({ STRIPE_PRICES: '{"team:monthly":"price_FAKE' })],
    ['JSON の null', prices(null)],
    ['JSON の配列', prices(['price_FAKEteamMonthly'])],
    ['JSON の文字列', prices('price_FAKEteamMonthly')],
    ['JSON の数', prices(1)],
    ['キーが無い', prices({ 'team:yearly': 'price_FAKEteamYearly' })],
    ['値が数', prices({ 'team:monthly': 100 })],
    ['値が null', prices({ 'team:monthly': null })],
    ['値が price_ で始まらない', prices({ 'team:monthly': 'prod_FAKEteam' })],
    ['値が大文字の PRICE_', prices({ 'team:monthly': 'PRICE_FAKEteam' })],
    ['値が空', prices({ 'team:monthly': '' })],
    ['値が入れ子', prices({ 'team:monthly': { id: 'price_FAKEteam' } })],
    ['キーの区切りが違う', prices({ team_monthly: 'price_FAKEteam' })],
    ['入れ子で持つ', prices({ team: { monthly: 'price_FAKEteam' } })],
  ])('断る場合: %s は null（例外にしない）', (_, env) => {
    expect(stripePriceId(env, 'team', 'monthly')).toBeNull();
  });

  test('すり抜け: プロトタイプの名前のキーは Price にならない', () => {
    const env = stripeEnv({ STRIPE_PRICES: '{"__proto__":{"team:monthly":"price_FAKEproto"}}' });
    expect(stripePriceId(env, 'team', 'monthly')).toBeNull();
  });
});
