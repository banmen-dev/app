-- Stripe の顧客と、受けた webhook のイベント（共通の表。Issue #1901、docs/data-model.md）。足すだけの変更。
-- 入れ物: テストの書き手が表の形だけを置いた。CHECK（接頭辞と ISO の日時）と一意は実装の書き手が足す
CREATE TABLE stripe_customers (
  organization_id TEXT NOT NULL PRIMARY KEY REFERENCES organizations (id),
  stripe_customer_id TEXT NOT NULL,
  stripe_subscription_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE stripe_events (
  id TEXT NOT NULL PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
