// Stripe の webhook のイベントの処理（Issue #1902）。受ける type は checkout.session.completed、customer.subscription.created、
// customer.subscription.updated（削除は別の Issue）。受け口（stripe-webhook.ts）が署名、記録、重複の飛ばしをするので、ここは中身だけを見る。
// - checkout.session.completed: サブスクリプションのモードで、client_reference_id の組織に顧客とサブスクリプションの ID を結ぶ。契約は書かない
// - customer.subscription.created / updated: metadata.organization_id の組織に顧客を結び（結ばれていなければ）、サブスクリプションの ID を
//   記録し（まだ無ければ）、記録した ID と違うサブスクリプションは反映しない。status が active か trialing のとき、
//   Price から決めたプランと周期を契約へ反映し（人数と添付ファイルの上限はプランの値、お試しは終わる）、書いたら組織の変更の履歴に1行残す。
//   ほかの status は契約を書かず、順序の印だけを進める（後から届く古い active で契約を戻さない）
// livemode がキーの種類（sk_live_ か、それ以外）と合わないイベントは処理しない。
// 結果は3つ。
// - 処理を終える（void）: 形が崩れている、対象外、古いイベント、個別の契約・自分用の組織。再送しても同じなので、ログに出して返す
// - 保留（deferred）: 運用者が直せば反映できるもの（キーが無い、Price を引けない、停止中、顧客かサブスクリプションが別に結ばれている）。
//   受け口が記録だけして、直した後の再送で処理し直す。運用者は stripe_events の is_handled = 0 の行で見つける
// - 投げる: D1 の一時的な失敗など、再送で直りうるとき（Stripe が自動で再送する）
// ログ（組織の ID、イベントの ID、結果だけ）に本文、顧客のメール、キーを出さない
import { now } from '../../shared/clock.ts';
import {
  advanceStripeSubscriptionEventAt,
  appendStripeChangeLog,
  commonDb,
  isStripeCustomerId,
  isStripeSubscriptionId,
  linkStripeCustomer,
  recordStripeSubscription,
  stripeCustomerOf,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { readOrganizationWithContractById, writeOrganizationPlan } from '../operations/organization-plan-write.ts';
import { stripePlanOfPrice, stripeSecret } from './stripe-config.ts';
import { isOrganizationId, type StripeEvent, type StripeEventHandler } from './stripe-webhook.ts';

// toISOString が 24 文字の形（年が 4 桁）で返せる最後の UNIX 秒（列の CHECK と同じ形）
const MAX_EVENT_SECONDS = Math.floor(Date.parse('9999-12-31T23:59:59.999Z') / 1000);

type Outcome = void | 'deferred';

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

// 運用者が直せば反映できる結果。warn に出して保留にする（受け口が記録だけして、再送で処理し直す）
function defer(event: StripeEvent, result: string, fields: Fields = {}): 'deferred' {
  log('warn', event, result, fields);
  return 'deferred';
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// STRIPE_SECRET_KEY が sk_live_（制限つきの rk_live_ を含む）ならライブモードのイベントだけ、それ以外はテストモードのイベントだけを処理する。
// キーが無いとどちらか決められないので undefined（呼び出し側が保留にする）
function livemodeMatches(env: Env, object: Record<string, unknown>): boolean | undefined {
  const key = stripeSecret(env, 'STRIPE_SECRET_KEY');
  if (key === undefined) return undefined;
  const live = key.startsWith('sk_live_') || key.startsWith('rk_live_');
  return live ? object.livemode === true : object.livemode !== true;
}

async function handleCheckoutCompleted(event: StripeEvent, env: Env): Promise<Outcome> {
  const object = recordOf(event.data.object);
  if (object === undefined) return log('info', event, 'ignored_object');
  const livemode = livemodeMatches(env, object);
  if (livemode === undefined) return defer(event, 'no_secret_key');
  if (!livemode) return log('info', event, 'ignored_livemode');
  if (object.mode !== 'subscription') return log('info', event, 'ignored_mode');
  const organizationId = object.client_reference_id;
  if (!isOrganizationId(organizationId)) return log('info', event, 'ignored_no_organization');
  // Checkout を作るときに両方へ同じ組織の ID を入れる。metadata が別の組織を指すなら、ここで作った Checkout ではない
  const metadataOrganizationId = recordOf(object.metadata)?.organization_id;
  if (metadataOrganizationId !== undefined && metadataOrganizationId !== organizationId) {
    return log('warn', event, 'organization_mismatch', { organizationId });
  }
  const customerId = object.customer;
  if (!isStripeCustomerId(customerId)) return log('warn', event, 'invalid_customer', { organizationId });
  const link = await linkStripeCustomer(env, { organizationId, customerId, at: now() });
  if (link === 'organization_not_found') return log('warn', event, link, { organizationId });
  if (link !== 'linked' && link !== 'already_linked') return defer(event, link, { organizationId });
  const subscriptionId = object.subscription;
  if (!isStripeSubscriptionId(subscriptionId)) return log('warn', event, 'invalid_subscription', { organizationId });
  const recorded = await recordStripeSubscription(env, { organizationId, customerId, subscriptionId, at: now() });
  // 別のサブスクリプションを記録済み（2つ目の購入）か、同じ ID が別の組織にある。運用者が確かめる
  if (!recorded) return defer(event, 'other_subscription', { organizationId });
  log('info', event, 'subscription_recorded', { organizationId });
}

async function handleSubscription(event: StripeEvent, env: Env): Promise<Outcome> {
  const object = recordOf(event.data.object);
  if (object === undefined) return log('info', event, 'ignored_object');
  const livemode = livemodeMatches(env, object);
  if (livemode === undefined) return defer(event, 'no_secret_key');
  if (!livemode) return log('info', event, 'ignored_livemode');
  const organizationId = recordOf(object.metadata)?.organization_id;
  if (!isOrganizationId(organizationId)) return log('info', event, 'ignored_no_organization');
  const customerId = object.customer;
  if (!isStripeCustomerId(customerId)) return log('warn', event, 'invalid_customer', { organizationId });
  const subscriptionId = object.id;
  if (!isStripeSubscriptionId(subscriptionId)) return log('warn', event, 'invalid_subscription', { organizationId });
  // イベントの created（UNIX 秒）が順序の印。無い、整数でない、ISO にできない値は反映しない
  const created = event.created;
  if (typeof created !== 'number' || !Number.isSafeInteger(created) || created < 0 || created > MAX_EVENT_SECONDS) {
    return log('warn', event, 'invalid_created', { organizationId });
  }
  const eventAt = new Date(created * 1000).toISOString();

  // 組織が結ばれた顧客と違う顧客のイベントは反映しない。結ばれていなければ結ぶ
  const link = await linkStripeCustomer(env, { organizationId, customerId, at: now() });
  if (link === 'organization_not_found') return log('warn', event, link, { organizationId });
  if (link !== 'linked' && link !== 'already_linked') return defer(event, link, { organizationId });
  // 組織のサブスクリプションは1つ。まだ記録が無ければこのサブスクリプションを記録し（Checkout の完了より先に届いたとき）、
  // 記録した ID と違うサブスクリプション（2つ目の購入、ダッシュボードで作ったもの）は反映しない
  const recorded = (await stripeCustomerOf(env, organizationId))?.subscriptionId ?? null;
  if (recorded !== subscriptionId) {
    const taken =
      recorded !== null ||
      !(await recordStripeSubscription(env, { organizationId, customerId, subscriptionId, at: now() }));
    if (taken) return defer(event, 'other_subscription', { organizationId });
  }

  // 停止の扱いは別の Issue。支払いが済んでいる状態（active、trialing）だけを契約へ反映し、ほかは順序の印だけを進める
  if (object.status !== 'active' && object.status !== 'trialing') {
    await advanceStripeSubscriptionEventAt(env, { organizationId, customerId, subscriptionId, eventAt, at: now() });
    return log('info', event, 'ignored_status', { organizationId });
  }
  const items = recordOf(object.items);
  const first: unknown = Array.isArray(items?.data) ? (items.data as unknown[])[0] : undefined;
  const priceId = recordOf(recordOf(first)?.price)?.id;
  const terms = typeof priceId === 'string' ? stripePlanOfPrice(env, priceId) : null;
  // 設定（STRIPE_PRICES）から外した Price か、足し忘れた Price。直してから再送すれば反映できる
  if (terms === null) return defer(event, 'unknown_price', { organizationId });

  let current;
  try {
    current = await readOrganizationWithContractById(commonDb(env), organizationId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404)
      return log('warn', event, 'organization_not_found', { organizationId });
    throw error;
  }
  // 停止中は書かない。再開した後の再送で反映できる
  if (current.suspended_at !== null) return defer(event, 'organization_suspended', { organizationId });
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
      { kind: 'stripe', customerId, subscriptionId, eventAt },
    );
  } catch (error) {
    // 読んだ後に停止された（再開した後の再送で反映できる）、消す予定日を過ぎた（再送しても直らない）。
    // ほかの失敗（同時の変更の 409 など）は再送で直りうるので投げる
    if (error instanceof ApiError && error.code === 'organization_suspended') {
      return defer(event, error.code, { organizationId });
    }
    if (error instanceof ApiError && error.code === 'purge_due')
      return log('warn', event, error.code, { organizationId });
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
