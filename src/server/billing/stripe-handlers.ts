// Stripe の webhook のイベントの処理（Issue #1902）。受ける type は checkout.session.completed、customer.subscription.created、
// customer.subscription.updated（削除は別の Issue）。受け口（stripe-webhook.ts）が署名、記録、重複の飛ばしをするので、ここは中身だけを見る。
// - checkout.session.completed: サブスクリプションのモードで、client_reference_id の組織に顧客とサブスクリプションの ID を結ぶ。契約は書かない
// - customer.subscription.created / updated: metadata.organization_id の組織に顧客を結び（結ばれていなければ）、status が active か trialing のとき、
//   Price から決めたプランと周期を契約へ反映し（人数と添付ファイルの上限はプランの値、お試しは終わる）、書いたら組織の変更の履歴に1行残す
// livemode がキーの種類（sk_live_ か、それ以外）と合わないイベントは処理しない。
// 結べない、決められない、書いてはいけない組織（停止中、個別の契約、自分用）、古いイベントは、ログ（組織の ID、イベントの ID、結果だけ）に出して返す
// （再送しても直らないので投げない）。投げるのは D1 の一時的な失敗など、再送で直りうるときだけ。
// ログに本文、顧客のメール、キーを出さない
import { now } from '../../shared/clock.ts';
import { appendStripeChangeLog, commonDb, linkStripeCustomer, recordStripeSubscription } from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { readOrganizationWithContractById, writeOrganizationPlan } from '../operations/organization-plan-write.ts';
import { stripePlanOfPrice, stripeSecret } from './stripe-config.ts';
import { isOrganizationId, type StripeEvent, type StripeEventHandler } from './stripe-webhook.ts';

const STRIPE_CUSTOMER_ID = /^cus_[A-Za-z0-9]+$/;
const STRIPE_SUBSCRIPTION_ID = /^sub_[A-Za-z0-9]+$/;
// toISOString が 24 文字の形（年が 4 桁）で返せる最後の UNIX 秒（列の CHECK と同じ形）
const MAX_EVENT_SECONDS = Math.floor(Date.parse('9999-12-31T23:59:59.999Z') / 1000);

export function stripeEventHandlers(): Record<string, StripeEventHandler> {
  return {
    'checkout.session.completed': handleCheckoutCompleted,
    'customer.subscription.created': handleSubscription,
    'customer.subscription.updated': handleSubscription,
  };
}

type Fields = { organizationId?: string };

// 1行の JSON。組織の ID、イベントの ID、type、結果だけを出す
function log(level: 'info' | 'warn' | 'error', event: StripeEvent, result: string, fields: Fields = {}): void {
  console[level](
    JSON.stringify({
      level,
      source: 'stripe_handler',
      eventId: event.id,
      type: event.type,
      result,
      ...(fields.organizationId === undefined ? {} : { organizationId: fields.organizationId }),
    }),
  );
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// STRIPE_SECRET_KEY が sk_live_（制限つきの rk_live_ を含む）ならライブモードのイベントだけ、それ以外はテストモードのイベントだけを処理する
function livemodeMatches(env: Env, object: Record<string, unknown>): boolean {
  const key = stripeSecret(env, 'STRIPE_SECRET_KEY');
  const live = key !== undefined && (key.startsWith('sk_live_') || key.startsWith('rk_live_'));
  return live ? object.livemode === true : object.livemode !== true;
}

async function handleCheckoutCompleted(event: StripeEvent, env: Env): Promise<void> {
  const object = recordOf(event.data.object);
  if (object === undefined) return log('info', event, 'ignored_object');
  if (!livemodeMatches(env, object)) return log('info', event, 'ignored_livemode');
  if (object.mode !== 'subscription') return log('info', event, 'ignored_mode');
  const organizationId = object.client_reference_id;
  if (!isOrganizationId(organizationId)) return log('info', event, 'ignored_no_organization');
  const customerId = object.customer;
  if (typeof customerId !== 'string' || !STRIPE_CUSTOMER_ID.test(customerId)) {
    return log('warn', event, 'invalid_customer', { organizationId });
  }
  const link = await linkStripeCustomer(env, { organizationId, customerId, at: now() });
  if (link !== 'linked' && link !== 'already_linked') return log('warn', event, link, { organizationId });
  const subscriptionId = object.subscription;
  if (typeof subscriptionId !== 'string' || !STRIPE_SUBSCRIPTION_ID.test(subscriptionId)) {
    return log('warn', event, 'invalid_subscription', { organizationId });
  }
  const recorded = await recordStripeSubscription(env, { organizationId, customerId, subscriptionId, at: now() });
  log(recorded ? 'info' : 'warn', event, recorded ? 'subscription_recorded' : 'subscription_taken', { organizationId });
}

async function handleSubscription(event: StripeEvent, env: Env): Promise<void> {
  const object = recordOf(event.data.object);
  if (object === undefined) return log('info', event, 'ignored_object');
  if (!livemodeMatches(env, object)) return log('info', event, 'ignored_livemode');
  const organizationId = recordOf(object.metadata)?.organization_id;
  if (!isOrganizationId(organizationId)) return log('info', event, 'ignored_no_organization');
  const customerId = object.customer;
  if (typeof customerId !== 'string' || !STRIPE_CUSTOMER_ID.test(customerId)) {
    return log('warn', event, 'invalid_customer', { organizationId });
  }
  // 組織が結ばれた顧客と違う顧客のイベントは反映しない。結ばれていなければ結ぶ
  const link = await linkStripeCustomer(env, { organizationId, customerId, at: now() });
  if (link !== 'linked' && link !== 'already_linked') return log('warn', event, link, { organizationId });

  // 停止の扱いは別の Issue。支払いが済んでいる状態（active、trialing）だけを契約へ反映する
  if (object.status !== 'active' && object.status !== 'trialing') {
    return log('info', event, 'ignored_status', { organizationId });
  }
  const items = recordOf(object.items);
  const first: unknown = Array.isArray(items?.data) ? (items.data as unknown[])[0] : undefined;
  const priceId = recordOf(recordOf(first)?.price)?.id;
  const terms = typeof priceId === 'string' ? stripePlanOfPrice(env, priceId) : null;
  if (terms === null) return log('warn', event, 'unknown_price', { organizationId });
  // イベントの created（UNIX 秒）が順序の印。無い、整数でない、ISO にできない値は反映しない
  const created = event.created;
  if (typeof created !== 'number' || !Number.isSafeInteger(created) || created < 0 || created > MAX_EVENT_SECONDS) {
    return log('warn', event, 'invalid_created', { organizationId });
  }
  const eventAt = new Date(created * 1000).toISOString();

  let current;
  try {
    current = await readOrganizationWithContractById(commonDb(env), organizationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404)
      return log('warn', event, 'organization_not_found', { organizationId });
    throw error;
  }
  if (current.suspended_at !== null) return log('warn', event, 'organization_suspended', { organizationId });
  if (current.kind === 'personal') return log('warn', event, 'personal_organization', { organizationId });
  if (current.contract?.plan === 'custom') return log('warn', event, 'custom_contract', { organizationId });

  const at = now();
  let result;
  try {
    result = await writeOrganizationPlan(
      commonDb(env),
      current,
      {
        plan: terms.plan,
        billing_interval: terms.interval,
        custom_member_limit: null,
        custom_attachment_quota_bytes: null,
      },
      // 支払いが済んだ今の契約で上書きするので、前の契約の照合はしない
      null,
      at,
      { kind: 'stripe', customerId, eventAt },
    );
  } catch (error) {
    // 読んだ後に停止された、消す予定日を過ぎた。再送しても直らない。ほかの失敗（同時の変更の 409 など）は再送で直りうるので投げる
    if (error instanceof ApiError && (error.code === 'organization_suspended' || error.code === 'purge_due')) {
      return log('warn', event, error.code, { organizationId });
    }
    throw error;
  }
  if (result.stale === true) return log('info', event, 'ignored_stale', { organizationId });
  if (result.changes === null) return log('info', event, 'unchanged', { organizationId });
  try {
    await appendStripeChangeLog(env, organizationId, { changes: result.changes, at });
  } catch (error) {
    // 契約は書けているので投げない（投げると再送で同じ契約になるだけで、履歴は戻らない）。欠けた行を補えるよう、
    // 組織の ID、イベントの ID、変更の前後の値（プラン、周期、上限、日付だけ）、日時を残す。例外の文言は出さない
    console.error(
      JSON.stringify({
        level: 'error',
        source: 'stripe_handler',
        eventId: event.id,
        type: event.type,
        result: 'history_failed',
        reason: '契約は書けたが、変更の履歴を書けなかった',
        organizationId,
        changes: result.changes,
        at: at.toISOString(),
        error: error instanceof Error ? error.name : typeof error,
      }),
    );
    return;
  }
  log('info', event, 'plan_applied', { organizationId });
}
