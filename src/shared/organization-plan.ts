// 組織の契約（organization_contracts）のプラン、支払いの周期、追加容量と、契約から決まる人数と添付ファイルの上限。
// 基本プランと追加容量は docs/business.md、契約と上限の保存方法は docs/data-model.md の organization_contracts。
// DB の列挙（organization_contracts.plan と billing_interval）と同じ値を持つ
const GIB = 1024 ** 3;

// custom は人数と標準容量を個別に決める契約。51人以上には限らない
export const organizationPlans = ['personal', 'small', 'team', 'business', 'pro', 'custom'] as const;
export type OrganizationPlan = (typeof organizationPlans)[number];

// チーム用の組織が選べるプラン。自分用の組織（kind が personal）はパーソナルに固定で、運用者はプランを選ばない
export const teamPlans = ['small', 'team', 'business', 'pro', 'custom'] as const;
export type TeamPlan = (typeof teamPlans)[number];

// 会員が自分で作るチーム用の組織のお試しの日数。null はお試しの期限を付けない（ベータの間。2026-12-03 に人が決めた）。
// null の間は、1アカウントにつき自分で作れるチーム用の組織を1つまでにする（自分用は別に数える）。
// 正式の開始で 30 に戻す（docs/business.md の「契約と支払いの管理」）。戻すときは、組織を作る画面の案内の文（辞書の
// onboardingTeamCreateNote などの「期限なし」の文）も30日のお試しの文に戻す。お試しがあるときの上限は期限のある組織だけを数えるので、
// 戻すときにベータで作った期限の無い組織を持つ会員がお試しをもう1つ作れる。戻す前に数え方（kind = 'team' も数えるか）を決める
export const SELF_SERVICE_TRIAL_DAYS: number | null = null;

export const billingIntervals = ['monthly', 'yearly'] as const;
export type BillingInterval = (typeof billingIntervals)[number];

// プランごとの標準の人数と添付ファイルの容量（バイト）。ワークスペースの個数の上限は種類で決める（organization-kind.ts の WORKSPACE_LIMITS）
export const PLAN_LIMITS = {
  personal: { member_limit: 1, attachment_quota_bytes: 1 * GIB },
  small: { member_limit: 3, attachment_quota_bytes: 10 * GIB },
  team: { member_limit: 15, attachment_quota_bytes: 30 * GIB },
  business: { member_limit: 30, attachment_quota_bytes: 100 * GIB },
  pro: { member_limit: 50, attachment_quota_bytes: 100 * GIB },
} as const satisfies Record<
  Exclude<OrganizationPlan, 'custom'>,
  { member_limit: number; attachment_quota_bytes: number }
>;

// 未契約の組織は、人数上限を満たす最初の定額プランか個別から始める。teamPlans は上限の昇順。
export function initialTeamPlan(memberLimit: number): TeamPlan {
  return teamPlans.find((plan) => plan !== 'custom' && PLAN_LIMITS[plan].member_limit >= memberLimit) ?? 'custom';
}

// 追加容量の1口あたりの容量（バイト）
export const EXTRA_10GB_BYTES = 10 * GIB;
export const EXTRA_50GB_BYTES = 50 * GIB;

export type ContractLimitsInput = {
  plan: OrganizationPlan;
  custom_member_limit?: number | null;
  custom_attachment_quota_bytes?: number | null;
  extra_10gb_units: number;
  extra_50gb_units: number;
};

// 契約から決まる人数と添付ファイルの上限。添付ファイルは、プランの標準の容量に追加容量の口数を足す。
// 運用者が契約を書くときに organizations.member_limit と attachment_quota_bytes へ写す（docs/data-model.md の organization_contracts）
export function contractLimits(contract: ContractLimitsInput): {
  member_limit: number;
  attachment_quota_bytes: number;
} {
  const base =
    contract.plan === 'custom'
      ? { member_limit: contract.custom_member_limit, attachment_quota_bytes: contract.custom_attachment_quota_bytes }
      : PLAN_LIMITS[contract.plan];
  if (base.member_limit == null || base.attachment_quota_bytes == null) throw new Error('個別契約の標準値が無い');
  return {
    member_limit: base.member_limit,
    attachment_quota_bytes:
      base.attachment_quota_bytes +
      contract.extra_10gb_units * EXTRA_10GB_BYTES +
      contract.extra_50gb_units * EXTRA_50GB_BYTES,
  };
}
