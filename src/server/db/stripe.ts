// Stripe の顧客と受けたイベントの共通の表（stripe_customers、stripe_events。Issue #1901）。
// どちらも共通の表だけを触り、組織の中の表とは同じ batch() に混ぜない。組織の ID は、呼び出し側が確かめた値を渡す
import { commonDb } from './entries.ts';

export type StripeCustomerLink = { organizationId: string; customerId: string; at: Date };
export type StripeCustomerLinkResult = 'linked' | 'already_linked' | 'customer_taken' | 'organization_linked_elsewhere';

// 処理を終えたイベントの ID があるか。ID はそのままの値で比べる（=）
export async function hasStripeEvent(env: Env, id: string): Promise<boolean> {
  const db = commonDb(env);
  const row = await db.first(db.statement((q) => q.selectFrom('stripe_events').select('id').where('id', '=', id)));
  return row !== undefined;
}

// 初めての ID だけ記録する。同じ ID の2回目は行を変えず duplicate
export async function recordStripeEvent(
  env: Env,
  event: { id: string; type: string; at: Date },
): Promise<'recorded' | 'duplicate'> {
  const db = commonDb(env);
  const [result] = await db.batch([
    db.statement((q) =>
      q
        .insertInto('stripe_events')
        .values({ id: event.id, type: event.type, received_at: event.at.toISOString() })
        .onConflict((oc) => oc.doNothing()),
    ),
  ]);
  return result.changes === 0 ? 'duplicate' : 'recorded';
}

// 組織と Stripe の顧客を1対1で結ぶ。同じ組で2回目は already_linked、顧客が別の組織に結ばれていれば customer_taken、
// 組織が別の顧客に結ばれていれば organization_linked_elsewhere（どちらも何も変えない）。
// 読んでから書く間に別のリクエストが先に結んだときは、一意の制約で書かれず（changes が 0）、読み直して結果を決める
export async function linkStripeCustomer(env: Env, link: StripeCustomerLink): Promise<StripeCustomerLinkResult> {
  const settled = await settledLink(env, link);
  if (settled !== undefined) return settled;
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
