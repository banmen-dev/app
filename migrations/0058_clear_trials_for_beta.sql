-- ベータの間はお試しの期限を設けない（2026-12-03 に人が決めた。docs/business.md の「契約と支払いの管理」）。
-- 停止していないお試し中の組織の期限を外し、期限で止まらないようにする（毎時の定期処理は期限のある組織だけを止める）。
-- 期限を過ぎて既に止まった組織は変えない（停止の理由が期限か運用者かを列から分けられないので、運用者が再開する。再開で期限も空になる）。
-- 新しく作る組織に期限を付けないのはコード（SELF_SERVICE_TRIAL_DAYS）が決める。正式の開始でお試しを戻しても、ここで外した期限は戻さない
UPDATE organizations SET trial_ends_on = NULL WHERE trial_ends_on IS NOT NULL AND suspended_at IS NULL;
