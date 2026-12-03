// Stripe の請求のフラグと Price の対応（Issue #1901）。入れ物: 中身は実装の書き手が書く
/* eslint-disable @typescript-eslint/no-unused-vars -- 入れ物。実装の書き手が中身を書くときに外す */
export type StripePlan = 'team' | 'business';
export type StripeInterval = 'monthly' | 'yearly';

export function stripeBillingEnabled(_env: Env): boolean {
  throw new Error('未実装');
}

export function stripePriceId(_env: Env, _plan: StripePlan, _interval: StripeInterval): string | null {
  throw new Error('未実装');
}
