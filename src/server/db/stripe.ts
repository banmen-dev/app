// Stripe の顧客と受けたイベントの共通の表（stripe_customers、stripe_events。Issue #1901）。
// どちらも共通の表だけを触り、組織の中の表とは同じ batch() に混ぜない。組織の ID は、呼び出し側が確かめた値を渡す
import { sql } from 'kysely';
import { commonDb } from './entries.ts';
import { previousStatementChanged } from './previous-statement.ts';

export type StripeCustomerLink = { organizationId: string; customerId: string; at: Date };
export type StripeCustomerLinkResult =
  'linked' | 'already_linked' | 'customer_taken' | 'organization_linked_elsewhere' | 'organization_not_found';

const STRIPE_CUSTOMER_ID = /^cus_[A-Za-z0-9]+$/;
const STRIPE_SUBSCRIPTION_ID = /^sub_[A-Za-z0-9]+$/;

// Stripe から届いた値の形を確かめる（列の CHECK と同じ形）
export const isStripeCustomerId = (value: unknown): value is string =>
  typeof value === 'string' && STRIPE_CUSTOMER_ID.test(value);
export const isStripeSubscriptionId = (value: unknown): value is string =>
  typeof value === 'string' && STRIPE_SUBSCRIPTION_ID.test(value);

// 受けたイベントの ID があるか。ID はそのままの値で比べる（=）
export async function hasStripeEvent(env: Env, id: string): Promise<boolean> {
  return (await stripeEventState(env, id)) !== 'none';
}

// 受けたイベントの状態。none は未記録、handled は処理を呼んだ、ignored は処理を持たない type で記録だけした
export async function stripeEventState(env: Env, id: string): Promise<'none' | 'handled' | 'ignored'> {
  const db = commonDb(env);
  const row = await db.first(
    db.statement((q) => q.selectFrom('stripe_events').select('is_handled').where('id', '=', id)),
  );
  if (row === undefined) return 'none';
  return row.is_handled === 1 ? 'handled' : 'ignored';
}

// 初めての ID だけ記録する。同じ ID の2回目は行を変えず duplicate。handled を省くと処理を呼んだ記録（1）にする
export async function recordStripeEvent(
  env: Env,
  event: { id: string; type: string; at: Date; handled?: boolean },
): Promise<'recorded' | 'duplicate'> {
  const db = commonDb(env);
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('stripe_events')
        .values({
          id: event.id,
          type: event.type,
          is_handled: event.handled === false ? 0 : 1,
          received_at: event.at.toISOString(),
        })
        .onConflict((oc) => oc.doNothing()),
    ),
  ]);
  return result.changes === 0 ? 'duplicate' : 'recorded';
}

// 記録だけした行（処理を持たない type だったもの）を、後から足した処理を呼んだ後に処理済みにする
export async function markStripeEventHandled(env: Env, id: string): Promise<void> {
  const db = commonDb(env);
  await db.batch([db.statement((q) => q.updateTable('stripe_events').set({ is_handled: 1 }).where('id', '=', id))]);
}

// 組織と Stripe の顧客を1対1で結ぶ。結果は内部の分岐に使う値で、利用者への応答にそのまま出さない
// （customer_taken は別の組織の顧客があることを伝えてしまう。別の組織の ID は無いときと同じ 404 にする決まり）。同じ組で2回目は already_linked、顧客が別の組織に結ばれていれば customer_taken、
// 組織が別の顧客に結ばれていれば organization_linked_elsewhere（どちらも何も変えない）。
// 読んでから書く間に別のリクエストが先に結んだときは、一意の制約で書かれず（changes が 0）、読み直して結果を決める
// 組織が無ければ（消された組織の古い ID など）organization_not_found。顧客の ID が cus_ の形でなければ RangeError を投げる
// （呼び出し側の誤りで、Stripe から届いた値は先に形を確かめる）。組織と顧客の両方が別に結ばれているときは organization_linked_elsewhere
export async function linkStripeCustomer(env: Env, link: StripeCustomerLink): Promise<StripeCustomerLinkResult> {
  if (!STRIPE_CUSTOMER_ID.test(link.customerId)) throw new RangeError('Stripe の顧客の ID の形が合わない');
  const settled = await settledLink(env, link);
  if (settled !== undefined) return settled;
  // 無い組織に INSERT すると外部キーの例外になるので、先に確かめる（消す手順は停止から日を置いてから流すので、確かめてから書く間に消えることは考えない）
  if (!(await organizationExists(env, link.organizationId))) return 'organization_not_found';
  const db = commonDb(env);
  const at = link.at.toISOString();
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('stripe_customers')
        .values({
          organization_id: link.organizationId,
          stripe_customer_id: link.customerId,
          stripe_subscription_id: null,
          created_at: at,
          updated_at: at,
        })
        .onConflict((oc) => oc.doNothing()),
    ),
  ]);
  if (result.changes > 0) return 'linked';
  // 先に結ばれていた。読み直すと必ず何かが見つかる
  return (await settledLink(env, link)) ?? 'customer_taken';
}

// すでに結ばれている行から、結果を決める。どちらにも結ばれていなければ undefined（結べる）
async function settledLink(env: Env, link: StripeCustomerLink): Promise<StripeCustomerLinkResult | undefined> {
  const db = commonDb(env);
  const byOrganization = await db.first(
    db.statement((q) =>
      q.selectFrom('stripe_customers').select('stripe_customer_id').where('organization_id', '=', link.organizationId),
    ),
  );
  if (byOrganization !== undefined) {
    return byOrganization.stripe_customer_id === link.customerId ? 'already_linked' : 'organization_linked_elsewhere';
  }
  const byCustomer = await db.first(
    db.statement((q) =>
      q.selectFrom('stripe_customers').select('organization_id').where('stripe_customer_id', '=', link.customerId),
    ),
  );
  return byCustomer === undefined ? undefined : 'customer_taken';
}

// 組織に結んだ顧客の行に、サブスクリプションの ID を記録する（Checkout の完了とサブスクリプションのイベント。Issue #1902）。
// 顧客が組織に結ばれていて、まだ ID が無いか同じ ID の行だけを更新する（別のサブスクリプションの ID で上書きしない）。
// 記録が空の行には、順序の印（subscription_event_at）が空か、eventAt より古いときだけ書く（解約で記録を空にした後に、遅れて届いた
// 終わったサブスクリプションのイベントで記録し直さない。Issue #1907）。同じ ID が既に記録されている行は、印に関わらず書いてよい。
// 同じ ID が別の組織の行にあれば、一意の索引に当たらないよう何も書かない。書かなかったら false。
// ID の形が sub_ でなければ RangeError（呼び出し側が先に形を確かめる）
export async function recordStripeSubscription(
  env: Env,
  // eventAt は、記録させたイベントの created（ISO）。記録が空の行には、順序の印（subscription_event_at）より新しいときだけ書く（Issue #1907）
  record: { organizationId: string; customerId: string; subscriptionId: string; eventAt: string; at: Date },
): Promise<boolean> {
  if (!STRIPE_SUBSCRIPTION_ID.test(record.subscriptionId))
    throw new RangeError('Stripe のサブスクリプションの ID の形が合わない');
  const db = commonDb(env);
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .updateTable('stripe_customers')
        .set({ stripe_subscription_id: record.subscriptionId, updated_at: record.at.toISOString() })
        .where('organization_id', '=', record.organizationId)
        .where('stripe_customer_id', '=', record.customerId)
        .where((eb) =>
          eb.or([
            eb.and([
              eb('stripe_subscription_id', 'is', null),
              eb.or([eb('subscription_event_at', 'is', null), eb('subscription_event_at', '<', record.eventAt)]),
            ]),
            eb('stripe_subscription_id', '=', record.subscriptionId),
          ]),
        )
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('stripe_customers as other')
                .select('other.organization_id')
                .where('other.stripe_subscription_id', '=', record.subscriptionId)
                .where('other.organization_id', '<>', record.organizationId),
            ),
          ),
        ),
    ),
  ]);
  return result.changes > 0;
}

// 契約に反映しないサブスクリプションのイベント（status が active でも trialing でもない）でも、順序の印
// （subscription_event_at）だけを進める（Issue #1902）。後から届く古い active のイベントで契約を戻さないため。
// 組織に結んだ顧客と、記録したサブスクリプションの ID が合う行で、印が空かこのイベント以下のときだけ書く
export async function advanceStripeSubscriptionEventAt(
  env: Env,
  mark: { organizationId: string; customerId: string; subscriptionId: string; eventAt: string; at: Date },
): Promise<boolean> {
  const db = commonDb(env);
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .updateTable('stripe_customers')
        .set({ subscription_event_at: mark.eventAt, updated_at: mark.at.toISOString() })
        .where('organization_id', '=', mark.organizationId)
        .where('stripe_customer_id', '=', mark.customerId)
        .where('stripe_subscription_id', '=', mark.subscriptionId)
        .where((eb) =>
          eb.or([eb('subscription_event_at', 'is', null), eb('subscription_event_at', '<=', mark.eventAt)]),
        ),
    ),
  ]);
  return result.changes > 0;
}

// Stripe でサブスクリプションが終わった（customer.subscription.deleted。Issue #1907）。共通の DB の1回の batch() で、
// 1. stripe_customers の、組織、顧客、サブスクリプションの ID が合う行の記録を空にし、順序の印を「今の値とこのイベントの
//    eventAt の新しい方」にする（印を戻さない。解約のイベントが印より古くても記録は空にする）
// 2. 直前の文が当たったときだけ、organizations の、停止していないチーム用の組織を、at で一時的に止める（suspension_cause は billing、
//    purge_on は空のまま）。個別の契約（organization_contracts.plan = 'custom'）の組織は止めない。契約の行は消さない
// ended は記録を空にできたか（記録した ID が読んだ後に変わっていれば false で、止めない）、suspended は止めたか。
// suspend が false なら 1 だけを書く（支払いが一度も済まずに終わった incomplete_expired のサブスクリプション）
export async function endStripeSubscription(
  env: Env,
  end: {
    organizationId: string;
    customerId: string;
    subscriptionId: string;
    eventAt: string;
    at: Date;
    suspend?: boolean;
  },
): Promise<{ ended: boolean; suspended: boolean }> {
  const db = commonDb(env);
  const stamp = end.at.toISOString();
  const suspend = end.suspend ?? true;
  const [ended, suspended] = await db.batch([
    db.statement((q) =>
      q
        .updateTable('stripe_customers')
        .set({
          stripe_subscription_id: null,
          // 印は新しい方を残す（ISO の日時は文字列の比べで順序が合う）
          subscription_event_at: sql<string>`max(coalesce(subscription_event_at, ${end.eventAt}), ${end.eventAt})`,
          updated_at: stamp,
        })
        .where('organization_id', '=', end.organizationId)
        .where('stripe_customer_id', '=', end.customerId)
        .where('stripe_subscription_id', '=', end.subscriptionId),
    ),
    ...(suspend
      ? [
          db.statement((q) =>
            q
              .updateTable('organizations')
              .where(previousStatementChanged)
              .set({ suspended_at: stamp, suspension_cause: 'billing', updated_at: stamp })
              .where('id', '=', end.organizationId)
              .where('suspended_at', 'is', null)
              .where('kind', '=', 'team')
              .where((eb) =>
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom('organization_contracts')
                      .select('organization_contracts.organization_id')
                      .where('organization_contracts.organization_id', '=', end.organizationId)
                      .where('organization_contracts.plan', '=', 'custom'),
                  ),
                ),
              ),
          ),
        ]
      : []),
  ]);
  return { ended: ended!.changes > 0, suspended: (suspended?.changes ?? 0) > 0 };
}

// 組織に結んだ顧客、記録したサブスクリプションの ID、順序の印（subscription_event_at）。結ばれていなければ null
export async function stripeSubscriptionRecordOf(
  env: Env,
  organizationId: string,
): Promise<{ customerId: string; subscriptionId: string | null; eventAt: string | null } | null> {
  const db = commonDb(env);
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('stripe_customers')
        .select(['stripe_customer_id', 'stripe_subscription_id', 'subscription_event_at'])
        .where('organization_id', '=', organizationId),
    ),
  );
  return row === undefined
    ? null
    : {
        customerId: row.stripe_customer_id,
        subscriptionId: row.stripe_subscription_id,
        eventAt: row.subscription_event_at,
      };
}

export async function organizationIdOfStripeCustomer(env: Env, customerId: string): Promise<string | null> {
  const db = commonDb(env);
  const row = await db.first(
    db.statement((q) =>
      q.selectFrom('stripe_customers').select('organization_id').where('stripe_customer_id', '=', customerId),
    ),
  );
  return row?.organization_id ?? null;
}

export async function stripeCustomerOf(
  env: Env,
  organizationId: string,
): Promise<{ customerId: string; subscriptionId: string | null } | null> {
  const db = commonDb(env);
  const row = await db.first(
    db.statement((q) =>
      q
        .selectFrom('stripe_customers')
        .select(['stripe_customer_id', 'stripe_subscription_id'])
        .where('organization_id', '=', organizationId),
    ),
  );
  return row === undefined ? null : { customerId: row.stripe_customer_id, subscriptionId: row.stripe_subscription_id };
}

async function organizationExists(env: Env, organizationId: string): Promise<boolean> {
  const db = commonDb(env);
  const row = await db.first(
    db.statement((q) => q.selectFrom('organizations').select('id').where('id', '=', organizationId)),
  );
  return row !== undefined;
}
