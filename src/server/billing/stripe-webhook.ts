// Stripe の webhook の受け口（POST /api/billing/stripe/webhook、Issue #1901）。入れ物: 中身は実装の書き手が書く
/* eslint-disable @typescript-eslint/no-unused-vars -- 入れ物。実装の書き手が中身を書くときに外す */
import type { Hono } from 'hono';
import type { AppEnv } from '../app-env.ts';

export type StripeEvent = { id: string; type: string; data: { object: unknown }; created?: number };

export type StripeEventHandler = (event: StripeEvent, env: Env) => Promise<void>;

export type StripeWebhookOptions = {
  handlers?: Partial<Record<string, StripeEventHandler>>;
  now?: () => Date;
};

export function stripeWebhookRoutes(_options?: StripeWebhookOptions): Hono<AppEnv> {
  throw new Error('未実装');
}
