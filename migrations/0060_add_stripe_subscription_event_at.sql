-- Stripe のサブスクリプションのイベントを契約へ反映した順序（Issue #1902、docs/data-model.md）。足すだけの変更。
-- subscription_event_at は、最後に反映したサブスクリプションのイベントの created（UNIX 秒）を ISO にした値。反映する前は空。
-- これより新しいイベントだけを反映し、順序が入れ替わって届いた古いイベントで新しい契約を上書きしない
ALTER TABLE stripe_customers ADD COLUMN subscription_event_at TEXT CHECK (
  subscription_event_at IS NULL OR (length(subscription_event_at) = 24 AND subscription_event_at GLOB '????-??-??T??:??:??.???Z')
);
