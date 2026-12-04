// 組織の停止の理由（organizations.suspension_cause。Issue #1907、docs/data-model.md）。DB の列挙と同じ値。
// operator は運用者の停止、trial はお試しの期限切れ、billing は Stripe のサブスクリプションの解約。
// 停止していなければ NULL。マイグレーションの前から止まっていた行も NULL のまま（運用者が止めたものと同じに扱う）
export const suspensionCauses = ['operator', 'trial', 'billing'] as const;
export type SuspensionCause = (typeof suspensionCauses)[number];

// 買って支払いが反映されたら自動で再開してよい理由（どちらも、払えば解ける停止）
export const autoResumableCauses = ['trial', 'billing'] as const satisfies readonly SuspensionCause[];

// 買い直しで自動で再開できる停止か。停止中で、理由が trial か billing で、解約で消す予定日（purge_on）が空のとき。
// operator と NULL（理由の無い停止）と、消す予定日のある停止（運用者の解約）は再開しない
export function isAutoResumableSuspension(organization: {
  suspended_at: string | null;
  suspension_cause: string | null;
  purge_on: string | null;
}): boolean {
  return (
    organization.suspended_at !== null &&
    organization.purge_on === null &&
    (autoResumableCauses as readonly (string | null)[]).includes(organization.suspension_cause)
  );
}
