-- 課題 ID の接頭辞と連番（docs/data-model.md の「課題 ID の採番」）。
ALTER TABLE workspaces ADD COLUMN issue_prefix TEXT
  CHECK (
    issue_prefix IS NULL
    OR (length(issue_prefix) BETWEEN 2 AND 10
        AND instr(issue_prefix, char(0)) = 0
        AND issue_prefix NOT GLOB '*[^A-Z]*')
  );
ALTER TABLE workspaces ADD COLUMN issue_number_next INTEGER NOT NULL DEFAULT 1
  CHECK (issue_number_next >= 1);
CREATE UNIQUE INDEX workspaces_issue_prefix ON workspaces (organization_id, issue_prefix)
  WHERE issue_prefix IS NOT NULL;

ALTER TABLE epics ADD COLUMN issue_number INTEGER CHECK (issue_number > 0);
CREATE INDEX epics_issue_number ON epics (workspace_id, issue_number) WHERE issue_number IS NOT NULL;
ALTER TABLE stories ADD COLUMN issue_number INTEGER CHECK (issue_number > 0);
CREATE INDEX stories_issue_number ON stories (workspace_id, issue_number) WHERE issue_number IS NOT NULL;
ALTER TABLE tasks ADD COLUMN issue_number INTEGER CHECK (issue_number > 0);
CREATE INDEX tasks_issue_number ON tasks (workspace_id, issue_number) WHERE issue_number IS NOT NULL;

-- 既に使われている ID が変わらないよう、設定済みの接頭辞は変更できない。
CREATE TRIGGER workspaces_issue_prefix_immutable
BEFORE UPDATE OF issue_prefix ON workspaces
WHEN OLD.issue_prefix IS NOT NULL AND NEW.issue_prefix IS NOT OLD.issue_prefix
BEGIN
  SELECT RAISE(ABORT, 'workspaces.issue_prefix is immutable');
END;

-- 3つの保存先に同じ手順で番号だけを書くためのビュー。課題の作成には使わない。
CREATE VIEW workspace_issue_rows AS
  SELECT 'epic' AS kind, id, workspace_id, created_at, issue_number FROM epics
  UNION ALL
  SELECT 'story', id, workspace_id, created_at, issue_number FROM stories
  UNION ALL
  SELECT 'task', id, workspace_id, created_at, issue_number FROM tasks;

CREATE TRIGGER workspace_issue_rows_set_number
INSTEAD OF INSERT ON workspace_issue_rows
BEGIN
  UPDATE epics SET issue_number = NEW.issue_number
  WHERE NEW.kind = 'epic' AND workspace_id = NEW.workspace_id AND id = NEW.id AND issue_number IS NOT NEW.issue_number;
  UPDATE stories SET issue_number = NEW.issue_number
  WHERE NEW.kind = 'story' AND workspace_id = NEW.workspace_id AND id = NEW.id AND issue_number IS NOT NEW.issue_number;
  UPDATE tasks SET issue_number = NEW.issue_number
  WHERE NEW.kind = 'task' AND workspace_id = NEW.workspace_id AND id = NEW.id AND issue_number IS NOT NEW.issue_number;
END;

-- 初回設定では、種類変更の末端から元をたどり、最初の作成日時でまとめて順位を付ける。
-- 変換元の行自体は課題として数えない。
CREATE TRIGGER workspaces_issue_prefix_backfill
AFTER UPDATE OF issue_prefix ON workspaces
WHEN OLD.issue_prefix IS NULL AND NEW.issue_prefix IS NOT NULL
BEGIN
  INSERT INTO workspace_issue_rows (kind, id, workspace_id, issue_number)
  SELECT kind, id, NEW.id, ROW_NUMBER() OVER (ORDER BY julianday(created_at), root_id)
  FROM (
    WITH RECURSIVE items(kind, id, created_at) AS MATERIALIZED (
      SELECT kind, id, created_at FROM workspace_issue_rows WHERE workspace_id = NEW.id
    ),
    lineage(kind, id, root_kind, root_id, created_at, depth) AS (
      SELECT kind, id, kind, id, created_at, 0
      FROM items AS current
      WHERE NOT EXISTS (
        SELECT 1 FROM kind_conversions AS moved
        WHERE moved.workspace_id = NEW.id
          AND moved.from_kind = current.kind AND moved.from_id = current.id
      )
      UNION ALL
      SELECT lineage.kind, lineage.id, previous.kind, previous.id, previous.created_at, lineage.depth + 1
      FROM lineage
      JOIN kind_conversions AS moved
        ON moved.workspace_id = NEW.id
        AND moved.to_kind = lineage.root_kind AND moved.to_id = lineage.root_id
      JOIN items AS previous ON previous.kind = moved.from_kind AND previous.id = moved.from_id
    )
    SELECT kind, id, root_id, created_at,
      ROW_NUMBER() OVER (PARTITION BY kind, id ORDER BY depth DESC) AS rank
    FROM lineage
  ) AS origins
  WHERE rank = 1;

  UPDATE workspaces
  SET issue_number_next = 1 + (
    SELECT COUNT(*) FROM workspace_issue_rows WHERE workspace_id = NEW.id AND issue_number IS NOT NULL
  )
  WHERE id = NEW.id AND organization_id = NEW.organization_id;
END;

-- 挿入（取り込みを含む）のトランザクション内で採番する。種類変更では元の番号が挿入される。

CREATE TRIGGER epics_allocate_issue_number
AFTER INSERT ON epics
WHEN NEW.issue_number IS NULL
  AND EXISTS (SELECT 1 FROM workspaces WHERE id = NEW.workspace_id AND issue_prefix IS NOT NULL)
BEGIN
  UPDATE workspaces
  SET issue_number_next = issue_number_next + 1
  WHERE id = NEW.workspace_id;
  UPDATE epics
  SET issue_number = (SELECT issue_number_next - 1 FROM workspaces WHERE id = NEW.workspace_id)
  WHERE workspace_id = NEW.workspace_id AND id = NEW.id;
END;

CREATE TRIGGER stories_allocate_issue_number
AFTER INSERT ON stories
WHEN NEW.issue_number IS NULL
  AND EXISTS (SELECT 1 FROM workspaces WHERE id = NEW.workspace_id AND issue_prefix IS NOT NULL)
BEGIN
  UPDATE workspaces
  SET issue_number_next = issue_number_next + 1
  WHERE id = NEW.workspace_id;
  UPDATE stories
  SET issue_number = (SELECT issue_number_next - 1 FROM workspaces WHERE id = NEW.workspace_id)
  WHERE workspace_id = NEW.workspace_id AND id = NEW.id;
END;

CREATE TRIGGER tasks_allocate_issue_number
AFTER INSERT ON tasks
WHEN NEW.issue_number IS NULL
  AND EXISTS (SELECT 1 FROM workspaces WHERE id = NEW.workspace_id AND issue_prefix IS NOT NULL)
BEGIN
  UPDATE workspaces
  SET issue_number_next = issue_number_next + 1
  WHERE id = NEW.workspace_id;
  UPDATE tasks
  SET issue_number = (SELECT issue_number_next - 1 FROM workspaces WHERE id = NEW.workspace_id)
  WHERE workspace_id = NEW.workspace_id AND id = NEW.id;
END;

-- コードだけを旧版に戻したときにも、種類変更は元の番号を保つ。
-- 旧版が先の行の挿入で進めた番号は、ほかの課題に再利用しない。
CREATE TRIGGER kind_conversions_preserve_issue_number
AFTER INSERT ON kind_conversions
BEGIN
  INSERT INTO workspace_issue_rows (kind, id, workspace_id, issue_number)
  SELECT NEW.to_kind, NEW.to_id, NEW.workspace_id, issue_number
  FROM workspace_issue_rows
  WHERE workspace_id = NEW.workspace_id AND kind = NEW.from_kind AND id = NEW.from_id AND issue_number IS NOT NULL;
END;
