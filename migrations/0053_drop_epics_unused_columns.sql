-- epics から使わなくなった列 reward_tier、canceled_at、canceled_by を消す（縮める変更。#1776）。報酬の仕組み（#1434）と
-- エピックの中止を外したので、v0.30.0 からのコードは3列を読みも書きもしない。本番の版とその1つ前の版も同じなので、
-- 戻した古いコードも消えた列に触れない。
-- 列を消すには表の作り直しが要る（canceled_at と canceled_by は CHECK、外部キー、索引 epics_canceled_by に出る）。
-- 一緒に CHECK (completed_at IS NULL OR canceled_at IS NULL) と索引 epics_canceled_by も落とす。ほかの列、制約、索引は今のまま写す。
-- start_on は 0050 が ALTER TABLE で末尾に足した列で、ここで due_on の後に並べ直す（INSERT は列の名前で写す）。
PRAGMA defer_foreign_keys = true;

CREATE TABLE epics_new (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  title TEXT NOT NULL,
  body_md TEXT CHECK (length(body_md) <= 100000),
  category_id TEXT REFERENCES categories (id),
  due_on TEXT CHECK (due_on IS date(due_on)),
  start_on TEXT CHECK (start_on IS date(start_on)),
  link_url TEXT CHECK (link_url LIKE 'http://%' OR link_url LIKE 'https://%'),
  requester_user_id TEXT NOT NULL REFERENCES users (id),
  created_by TEXT NOT NULL REFERENCES users (id),
  completed_at TEXT,
  completed_by TEXT REFERENCES users (id),
  position TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO epics_new (
  id, workspace_id, title, body_md, category_id, due_on, start_on, link_url, requester_user_id, created_by,
  completed_at, completed_by, position, deleted_at, created_at, updated_at
)
SELECT
  id, workspace_id, title, body_md, category_id, due_on, start_on, link_url, requester_user_id, created_by,
  completed_at, completed_by, position, deleted_at, created_at, updated_at
FROM epics;

DROP TABLE epics;
ALTER TABLE epics_new RENAME TO epics;

CREATE INDEX epics_workspace ON epics (workspace_id, position) WHERE deleted_at IS NULL;
CREATE INDEX epics_requester_user ON epics (requester_user_id);
CREATE INDEX epics_created_by ON epics (created_by);
CREATE INDEX epics_completed_by ON epics (completed_by) WHERE completed_by IS NOT NULL;
CREATE INDEX epics_workspace_fk ON epics (workspace_id, deleted_at, position);
CREATE INDEX epics_category_fk ON epics (category_id) WHERE category_id IS NOT NULL;

PRAGMA defer_foreign_keys = false;
