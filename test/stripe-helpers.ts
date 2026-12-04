// Stripe の土台（Issue #1901）のテストで共有する値と関数。キーとシークレットはテスト用の架空の値で、本物の Stripe のものではない
import { testEnv } from './operations/world.ts';

export const FAKE_STRIPE_SECRET_KEY = 'sk_test_FAKE0000000000000000000000000000unit';
export const FAKE_STRIPE_WEBHOOK_SECRET = 'whsec_FAKE00000000000000000000000000unit';
export const FAKE_STRIPE_PRICES = JSON.stringify({
  'small:monthly': 'price_FAKEsmallMonthly',
  'small:yearly': 'price_FAKEsmallYearly',
  'team:monthly': 'price_FAKEteamMonthly',
  'team:yearly': 'price_FAKEteamYearly',
  'business:monthly': 'price_FAKEbusinessMonthly',
  'business:yearly': 'price_FAKEbusinessYearly',
  'pro:monthly': 'price_FAKEproMonthly',
  'pro:yearly': 'price_FAKEproYearly',
});

// 組織の管理者に開くカスタマーポータルの設定（プランと支払いの周期の変更、支払い方法の更新）の架空の ID（Issue #1903）
export const FAKE_STRIPE_PORTAL_ADMIN_CONFIGURATION = 'bpc_FAKE1903admin';

const STRIPE_KEYS = [
  'STRIPE_BILLING_ENABLED',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PRICES',
  'STRIPE_PORTAL_ADMIN_CONFIGURATION',
] as const;
type StripeKey = (typeof STRIPE_KEYS)[number];

// 請求をオンにし、架空のキーとシークレットを持つ env。上書きに undefined を渡すと、その値を env から外す（未設定）。
// 組織の管理者用のカスタマーポータルの設定（STRIPE_PORTAL_ADMIN_CONFIGURATION）は、既定では外す（渡したときだけ置く）
export function stripeEnv(overrides: Partial<Record<StripeKey, string | undefined>> = {}): Env {
  const values: Record<StripeKey, string | undefined> = {
    STRIPE_BILLING_ENABLED: 'true',
    STRIPE_SECRET_KEY: FAKE_STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: FAKE_STRIPE_WEBHOOK_SECRET,
    STRIPE_PRICES: FAKE_STRIPE_PRICES,
    STRIPE_PORTAL_ADMIN_CONFIGURATION: undefined,
    ...overrides,
  };
  const env = Object.assign({}, testEnv) as unknown as Record<string, unknown>;
  for (const key of STRIPE_KEYS) {
    const value = values[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env as unknown as Env;
}

// HMAC-SHA256(secret, message) の小文字の hex。Web Crypto で作る（実装の関数は使わない）
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Stripe と同じ形の Stripe-Signature（`t=<秒>,v1=<hex>`）。t は文字列のまま署名に使う
export async function stripeSignature(
  payload: string,
  t: number | string,
  secret: string = FAKE_STRIPE_WEBHOOK_SECRET,
): Promise<string> {
  return `t=${t},v1=${await hmacSha256Hex(secret, `${t}.${payload}`)}`;
}

export const unixSeconds = (at: Date) => Math.floor(at.getTime() / 1000);
