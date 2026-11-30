-- 開始日（#1741）。エピック、ストーリー、タスクに、手を付け始める日を期日（due_on）と並べて持たせる。ガントチャートのバーの始まりになる。
-- 日付は YYYY-MM-DD（due_on と同じ CHECK）。空にできる列を足すだけの広げる変更で、前の版のコードはこの列を読み書きしない。
-- 既にある行は空のままにする（埋めない）。開始日と期日の前後（開始日が期日以前）は、書く文の条件と入力の検査で守る（取り込み元の期限とは比べない）。

ALTER TABLE epics ADD COLUMN start_on TEXT CHECK (start_on IS date(start_on));
ALTER TABLE stories ADD COLUMN start_on TEXT CHECK (start_on IS date(start_on));
ALTER TABLE tasks ADD COLUMN start_on TEXT CHECK (start_on IS date(start_on));
