// Stripe の API を呼ぶ client（Issue #1901）。入れ物: 中身は実装の書き手が書く
/* eslint-disable @typescript-eslint/no-unused-vars -- 入れ物。実装の書き手が中身を書くときに外す */
export type StripeMethod = 'GET' | 'POST' | 'DELETE';

export type StripeClient = {
  request<T>(
    method: StripeMethod,
    path: string,
    params?: Record<string, string>,
    options?: { idempotencyKey?: string },
  ): Promise<T>;
};

export class StripeApiError extends Error {
  readonly status: number;
  readonly type: string | null;
  readonly code: string | null;

  constructor(status: number, type: string | null, code: string | null) {
    super('未実装');
    this.name = 'StripeApiError';
    this.status = status;
    this.type = type;
    this.code = code;
  }
}

export function stripeClient(_env: Env, _fetcher?: typeof fetch): StripeClient | null {
  throw new Error('未実装');
}
