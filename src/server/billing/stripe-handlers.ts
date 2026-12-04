// Stripe の webhook のイベントの処理（Issue #1902、#1907）。受ける type は checkout.session.completed、customer.subscription.created、
// customer.subscription.updated、customer.subscription.deleted。受け口（stripe-webhook.ts）が署名、記録、重複の飛ばしをするので、ここは中身だけを見る。
// - checkout.session.completed: サブスクリプションのモードで、client_reference_id の組織に顧客とサブスクリプションの ID を結ぶ。契約は書かない
// - customer.subscription.created / updated: metadata.organization_id の組織に顧客を結び（結ばれていなければ）、サブスクリプションの ID を
//   記録し（まだ無ければ）、記録した ID と違うサブスクリプションは反映しない。status が active か trialing のとき、
//   Price から決めたプランと周期を契約へ反映し（人数と添付ファイルの上限はプランの値、お試しは終わる）、書いたら組織の変更の履歴に1行残す。
//   ほかの status は契約を書かず、順序の印だけを進める（後から届く古い active で契約を戻さない）。
//   停止中の組織は、自動で再開できる停止（お試しの期限切れか解約で、消す予定日が無い）なら、契約と一緒に再開する。ほかの停止は書かず保留にする
// - customer.subscription.deleted: 記録したサブスクリプションなら、記録を空にし、組織を一時的に止める（suspension_cause は billing）。
//   個別の契約と自分用の組織は止めない。運用者が先に止めた組織は、記録を空にするだけで停止はそのまま。結んでいない顧客と
//   記録と違うサブスクリプションは、ログだけ出して処理を終える（解約のイベントで結ばない）
// livemode がキーの種類（sk_live_ か、それ以外）と合わないイベントは処理しない。
// 結果は3つ。
// - 処理を終える（void）: 形が崩れている、対象外、古いイベント、個別の契約・自分用の組織。再送しても同じなので、ログに出して返す
// - 保留（deferred）: 運用者が直せば反映できるもの（キーが無い、Price を引けない、自動で再開しない停止、顧客かサブスクリプションが別に結ばれている）。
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
  endStripeSubscription,
  recordStripeSubscription,
  stripeSubscriptionRecordOf,
  type StripeChangeLog,
} from '../db/index.ts';
import { ApiError } from '../errors.ts';
import { isAutoResumableSuspension } from '../../shared/suspension-cause.ts';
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
    'customer.subscription.deleted': handleSubscriptionDeleted,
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

// イベントの created（UNIX 秒）が順序の印。無い、整数でない、ISO にできない値は undefined（反映しない）
function eventAtOf(event: StripeEvent): string | undefined {
  const created = event.created;
  if (typeof created !== 'number' || !Number.isSafeInteger(created) || created < 0 || created > MAX_EVENT_SECONDS) {
    return undefined;
  }
  return new Date(created * 1000).toISOString();
}

// 組織に結んだ顧客の行に、サブスクリプションを記録する。書けなければ、記録が空のままで、イベントが順序の印以前のとき
// （解約で記録を空にした後に遅れて届いた、終わったサブスクリプションのイベント）は stale、それ以外（別のサブスクリプションを
// 記録済み、同じ ID が別の組織にある）は other
async function recordSubscription(
  env: Env,
  record: { organizationId: string; customerId: string; subscriptionId: string; eventAt: string },
): Promise<'recorded' | 'stale' | 'other'> {
  if (await recordStripeSubscription(env, { ...record, at: now() })) return 'recorded';
  const latest = await stripeSubscriptionRecordOf(env, record.organizationId);
  if (latest?.subscriptionId === record.subscriptionId) return 'recorded';
  if (latest?.subscriptionId === null && latest.eventAt !== null && record.eventAt <= latest.eventAt) return 'stale';
  return 'other';
}

// 契約か停止を書けたのに履歴を書けなかったとき。投げると再送で同じ状態になるだけで、履歴は戻らない。
// 欠けた行を補えるよう、組織の ID、イベントの ID、変更の前後の値（プラン、周期、上限、日付だけ）、日時を残す。例外の文言は出さない
function logHistoryFailed(
  event: StripeEvent,
  organizationId: string,
  entries: readonly StripeChangeLog[],
  at: Date,
  error: unknown,
): void {
  console.error(
    JSON.stringify({
      level: 'error',
      source: 'stripe_handler',
      eventId: event.id,
      type: event.type,
      result: 'history_failed',
      reason: '契約か停止は書けたが、変更の履歴を書けなかった',
      organizationId,
      changes: entries.map((entry) => ({ action: entry.action ?? 'update', changes: entry.changes })),
      at: at.toISOString(),
      error: error instanceof Error ? error.name : typeof error,
    }),
  );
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
  const eventAt = eventAtOf(event);
  if (eventAt === undefined) return log('warn', event, 'invalid_created', { organizationId });
  const recorded = await recordSubscription(env, { organizationId, customerId, subscriptionId, eventAt });
  // 解約で記録を空にした後に遅れて届いた、終わったサブスクリプションの完了。記録しない
  if (recorded === 'stale') return log('info', event, 'ignored_stale', { organizationId });
  // 別のサブスクリプションを記録済み（2つ目の購入）か、同じ ID が別の組織にある。運用者が確かめる
  if (recorded === 'other') return defer(event, 'other_subscription', { organizationId });
  log('info', event, 'subscription_recorded', { organizationId });
}

// customer.subscription.created / updated / deleted が持つ、組織、顧客、サブスクリプションの ID、イベントの時刻。
// 処理を終える・保留にする場合は outcome に結果を入れて返す
type SubscriptionEvent = {
  organizationId: string;
  customerId: string;
  subscriptionId: string;
  eventAt: string;
  object: Record<string, unknown>;
};

function subscriptionEventOf(event: StripeEvent, env: Env): { outcome: Outcome } | { parsed: SubscriptionEvent } {
  const object = recordOf(event.data.object);
  if (object === undefined) return { outcome: log('info', event, 'ignored_object') };
  const livemode = livemodeMatches(env, object);
  if (livemode === undefined) return { outcome: defer(event, 'no_secret_key') };
  if (!livemode) return { outcome: log('info', event, 'ignored_livemode') };
  const organizationId = recordOf(object.metadata)?.organization_id;
  if (!isOrganizationId(organizationId)) return { outcome: log('info', event, 'ignored_no_organization') };
  const customerId = object.customer;
  if (!isStripeCustomerId(customerId)) return { outcome: log('warn', event, 'invalid_customer', { organizationId }) };
  const subscriptionId = object.id;
  if (!isStripeSubscriptionId(subscriptionId)) {
    return { outcome: log('warn', event, 'invalid_subscription', { organizationId }) };
  }
  // イベントの created（UNIX 秒）が順序の印。無い、整数でない、ISO にできない値は反映しない
  const eventAt = eventAtOf(event);
  if (eventAt === undefined) return { outcome: log('warn', event, 'invalid_created', { organizationId }) };
  return { parsed: { organizationId, customerId, subscriptionId, eventAt, object } };
}

async function handleSubscription(event: StripeEvent, env: Env): Promise<Outcome> {
  const checked = subscriptionEventOf(event, env);
  if ('outcome' in checked) return checked.outcome;
  const { organizationId, customerId, subscriptionId, eventAt, object } = checked.parsed;

  // 組織が結ばれた顧客と違う顧客のイベントは反映しない。結ばれていなければ結ぶ
  const link = await linkStripeCustomer(env, { organizationId, customerId, at: now() });
  if (link === 'organization_not_found') return log('warn', event, link, { organizationId });
  if (link !== 'linked' && link !== 'already_linked') return defer(event, link, { organizationId });
  // 組織のサブスクリプションは1つ。まだ記録が無ければこのサブスクリプションを記録し（Checkout の完了より先に届いたとき）、
  // 記録した ID と違うサブスクリプション（2つ目の購入、ダッシュボードで作ったもの）は反映しない
  const recorded = (await stripeSubscriptionRecordOf(env, organizationId))?.subscriptionId ?? null;
  if (recorded !== subscriptionId) {
    const result =
      recorded !== null
        ? 'other'
        : await recordSubscription(env, { organizationId, customerId, subscriptionId, eventAt });
    // 解約で記録を空にした後に遅れて届いた、終わったサブスクリプションのイベント。再送しても同じなので処理を終える
    if (result === 'stale') return log('info', event, 'ignored_stale', { organizationId });
    if (result === 'other') return defer(event, 'other_subscription', { organizationId });
  }

  // 支払いが済んでいる状態（active、trialing）だけを契約へ反映し、ほかは順序の印だけを進める。
  // 支払いの失敗が続いた組織は、Stripe の設定で解約になり（deleted）、そこで止める。past_due と unpaid では止めない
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
  // 停止中は、自動で再開できる停止（お試しの期限切れか解約で、消す予定日が無い）だけ、契約と一緒に再開する。
  // 運用者の停止、理由の無い停止、消す予定日のある停止は書かない。運用者が再開した後の再送で反映できる
  if (current.suspended_at !== null && !isAutoResumableSuspension(current)) {
    return defer(event, 'organization_suspended', { organizationId });
  }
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
    // 読んだ後に停止された、読んだ後に停止の理由か消す予定日が変わった（運用者が直した後の再送で反映できる）、
    // 消す予定日を過ぎた（再送しても直らない）。ほかの失敗（同時の変更の 409 など）は再送で直りうるので投げる
    if (error instanceof ApiError && error.code === 'organization_suspended') {
      // 読んだ後に停止の日時だけが変わった（お試しの期限切れの定期処理が先に止めた、など）で、今も自動で再開できる停止か、
      // 停止が解けていれば、再送で書ける。投げて Stripe に再送させる。理由が運用者に変わったなどは保留
      const latest = await readOrganizationWithContractById(commonDb(env), organizationId).catch(() => undefined);
      if (latest !== undefined && (latest.suspended_at === null || isAutoResumableSuspension(latest))) throw error;
      return defer(event, error.code, { organizationId });
    }
    if (error instanceof ApiError && error.code === 'purge_due')
      return log('warn', event, error.code, { organizationId });
    throw error;
  }
  if (result.stale === true) return log('info', event, 'ignored_stale', { organizationId });
  if (result.changes === null) return log('info', event, 'unchanged', { organizationId });
  // 履歴は、契約の変更の1行（変えた列があるとき）と、再開した1行を、同じ batch() で書く
  const entries: StripeChangeLog[] = [
    ...(Object.keys(result.changes).length === 0 ? [] : [{ changes: result.changes, at }]),
    ...(result.resumed === undefined
      ? []
      : [
          {
            action: 'resume' as const,
            changes: {
              suspended_at: [result.resumed.suspended_at, null] as const,
              purge_on: [null, null] as const,
              suspension_cause: [result.resumed.suspension_cause, null] as const,
            },
            // 契約の変更の行より 1ms 後にする（同じミリ秒だと、履歴の並びが id の乱数の部分で決まり、毎回入れ替わりうる）
            at: new Date(at.getTime() + 1),
          },
        ]),
  ];
  try {
    await appendStripeChangeLog(env, organizationId, entries);
  } catch (error) {
    // 契約は書けているので投げない
    logHistoryFailed(event, organizationId, entries, at, error);
    return;
  }
  if (result.resumed !== undefined) log('info', event, 'resumed', { organizationId });
  log('info', event, 'plan_applied', { organizationId });
}

// 解約（サブスクリプションの終わり）。カスタマーポータルの「期間の終わりに解約」でも、ダッシュボードの即時の解約でも、
// 支払いの失敗が続いたときの解約の設定でも、サブスクリプションが終わった時点で届く。cancel_at_period_end が真の updated
// （解約の予約）と、past_due と unpaid の updated では止めない
async function handleSubscriptionDeleted(event: StripeEvent, env: Env): Promise<Outcome> {
  const checked = subscriptionEventOf(event, env);
  if ('outcome' in checked) return checked.outcome;
  const { organizationId, customerId, subscriptionId, eventAt, object } = checked.parsed;

  // 解約のイベントでは顧客を結ばない。結ばれた顧客と違う、結ばれていないものは何もせず終える
  const record = await stripeSubscriptionRecordOf(env, organizationId);
  if (record === null || record.customerId !== customerId) return log('warn', event, 'not_linked', { organizationId });
  // 記録したサブスクリプションと違う（2つ目の購入の返金、記録が空、買い直した後に届いた前の解約）。止める必要が無い
  if (record.subscriptionId !== subscriptionId) return log('info', event, 'other_subscription', { organizationId });

  const at = now();
  // 支払いが一度も済まずに期限が切れた（incomplete_expired）サブスクリプションは、記録を空にするだけで止めない。
  // 払ったことの無い組織（お試しの途中など）を、この終わりで止めないため
  const suspend = object.status !== 'incomplete_expired';
  const ended = await endStripeSubscription(env, { organizationId, customerId, subscriptionId, eventAt, at, suspend });
  // 読んだ後に記録が変わった。止めない（変えた方のイベントが決める）
  if (!ended.ended) return log('info', event, 'other_subscription', { organizationId });
  if (!suspend) return log('info', event, 'subscription_expired', { organizationId });
  // 運用者が先に止めた、個別の契約、自分用の組織は、記録を空にしただけ。請求が止まったことを運用者が後から見つけられるよう warn に出す
  if (!ended.suspended) return log('warn', event, 'subscription_ended', { organizationId });

  const entries: StripeChangeLog[] = [
    {
      action: 'suspend',
      changes: {
        suspended_at: [null, at.toISOString()],
        purge_on: [null, null],
        suspension_cause: [null, 'billing'],
      },
      at,
    },
  ];
  // 停止は書けている。履歴を書けなくても止めたことが分かるよう、先に出す
  log('info', event, 'suspended', { organizationId });
  try {
    await appendStripeChangeLog(env, organizationId, entries);
  } catch (error) {
    // 停止は書けているので投げない
    logHistoryFailed(event, organizationId, entries, at, error);
  }
}
