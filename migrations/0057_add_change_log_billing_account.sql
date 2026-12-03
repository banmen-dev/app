-- 請求管理者が担当組織のプランを変えた操作を、組織の変更の履歴に残す列（docs/data-model.md の change_logs の billing_account_id）。
-- 請求専用の人は組織の users に行を持たないので、actor_user_id ではなく共通の DB の accounts の ID を持つ。
-- 共通の表と組織の中の表を分けておくため、外部キーは張らない（operator と同じ、ただの記録）。足すだけの変更で、既存の行は空のまま
ALTER TABLE change_logs ADD COLUMN billing_account_id TEXT;
