// Stripe の顧客と受けたイベントの共通の表（stripe_customers、stripe_events。Issue #1901）。入れ物: 中身は実装の書き手が書く
/* eslint-disable @typescript-eslint/no-unused-vars -- 入れ物。実装の書き手が中身を書くときに外す */
export type StripeCustomerLink = { organizationId: string; customerId: string; at: Date };
export type StripeCustomerLinkResult = 'linked' | 'already_linked' | 'customer_taken' | 'organization_linked_elsewhere';

export async function hasStripeEvent(_env: Env, _id: string): Promise<boolean> {
  throw new Error('未実装');
}

export async function recordStripeEvent(
  _env: Env,
  _event: { id: string; type: string; at: Date },
): Promise<'recorded' | 'duplicate'> {
  throw new Error('未実装');
}

export async function linkStripeCustomer(_env: Env, _link: StripeCustomerLink): Promise<StripeCustomerLinkResult> {
  throw new Error('未実装');
}

export async function organizationIdOfStripeCustomer(_env: Env, _customerId: string): Promise<string | null> {
  throw new Error('未実装');
}

export async function stripeCustomerOf(
  _env: Env,
  _organizationId: string,
): Promise<{ customerId: string; subscriptionId: string | null } | null> {
  throw new Error('未実装');
}
