-- Stripe の顧客と、受けた webhook のイベント（共通の表。Issue #1901、docs/data-model.md）。足すだけの変更。
-- stripe_customers: 組織と Stripe の顧客の1対1の対応。組織の ID は organizations を参照し、顧客の ID も契約の ID（空でないもの）も
-- 1行だけに結ぶ。契約の ID は、契約を結ぶ前は空。ID の形は Stripe の接頭辞（cus_、sub_）で止め、接頭辞だけの値は断る。
-- GLOB は大文字と小文字を区別する
CREATE TABLE stripe_customers (
  organization_id TEXT NOT NULL PRIMARY KEY REFERENCES organizations (id),
  stripe_customer_id TEXT NOT NULL UNIQUE CHECK (stripe_customer_id GLOB 'cus_*' AND length(stripe_customer_id) > 4),
  stripe_subscription_id TEXT CHECK (
    stripe_subscription_id IS NULL OR (stripe_subscription_id GLOB 'sub_*' AND length(stripe_subscription_id) > 4)
  ),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (length(updated_at) = 24 AND updated_at GLOB '????-??-??T??:??:??.???Z')
);

-- 空でない契約の ID は1つの組織だけ。空（NULL）の行は何行でも置ける
CREATE UNIQUE INDEX stripe_customers_subscription ON stripe_customers (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

-- stripe_events: 処理を終えた webhook のイベント。ID（evt_）を1回だけ残し、2回目を飛ばす。本文は持たない
CREATE TABLE stripe_events (
  id TEXT NOT NULL PRIMARY KEY CHECK (id GLOB 'evt_*' AND length(id) > 4),
  type TEXT NOT NULL,
  received_at TEXT NOT NULL CHECK (length(received_at) = 24 AND received_at GLOB '????-??-??T??:??:??.???Z')
);
