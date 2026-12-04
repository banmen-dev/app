import { createApp } from './app.ts';
import { stripeEventHandlers } from './billing/stripe-handlers.ts';
import { runScheduled } from './scheduled/index.ts';

// Stripe の webhook の処理を載せる（フラグ STRIPE_BILLING_ENABLED がオフの間は、受け口が 404 で何も処理しない）
const app = createApp(undefined, { stripeHandlers: stripeEventHandlers() });

export default {
  fetch: app.fetch,
  // 定期処理の入口。cron の式から処理を引く（scheduled/index.ts）
  scheduled: (controller, env) => runScheduled(controller, env),
} satisfies ExportedHandler<Env>;
