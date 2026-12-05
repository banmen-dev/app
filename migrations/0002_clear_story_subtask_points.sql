-- Migration number: 0002 	 2026-12-06T12:00:00.000Z
-- #1933: ポイントはストーリーと親のないサブタスクが持つ形にした。ストーリーの下のサブタスクに前の版で振ったポイントを空にする
-- （残すと、ボードや一覧の行に数えない値が出て、直すには空にするしかないため）。表と列は変えない。
-- 完了の記録は、終了したスプリントの行（ベロシティを終了の後から動かさない）を除き、ストーリーの下のサブタスクの行のポイントを空にする
-- （ストーリーを完了にすると、ストーリーの記録がポイントを持つので、配下の分と二重に数えないため）。変更の履歴は残さない

UPDATE tasks SET points = NULL WHERE story_id IS NOT NULL AND points IS NOT NULL;

UPDATE completions SET points = NULL
WHERE task_id IS NOT NULL
  AND points IS NOT NULL
  AND task_id IN (SELECT id FROM tasks WHERE story_id IS NOT NULL)
  AND (sprint_id IS NULL OR sprint_id NOT IN (SELECT id FROM sprints WHERE status = 'closed'));
