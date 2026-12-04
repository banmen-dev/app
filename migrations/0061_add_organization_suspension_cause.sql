-- 組織の停止の理由（Issue #1907、docs/data-model.md）。足すだけの変更。
-- 'operator' は運用者の停止、'trial' はお試しの期限切れ、'billing' は Stripe のサブスクリプションの解約。
-- 既に停止中の行は NULL のまま（運用者が止めたものと同じに扱い、自動で再開しない）
ALTER TABLE organizations ADD COLUMN suspension_cause TEXT CHECK (suspension_cause IS NULL OR suspension_cause IN ('operator', 'trial', 'billing'));
