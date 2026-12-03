// Stripe-Signature ヘッダーの検証（Issue #1901）。入れ物: 中身は実装の書き手が書く
/* eslint-disable @typescript-eslint/no-unused-vars -- 入れ物。実装の書き手が中身を書くときに外す */
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export async function verifyStripeSignature(
  _payload: string,
  _header: string | null | undefined,
  _secret: string,
  _now: Date,
): Promise<boolean> {
  throw new Error('未実装');
}
