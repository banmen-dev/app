CREATE TABLE task_dependencies (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  prerequisite_task_id TEXT NOT NULL REFERENCES tasks(id),
  task_id TEXT NOT NULL REFERENCES tasks(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, prerequisite_task_id, task_id),
  CHECK (prerequisite_task_id <> task_id)
);

CREATE INDEX task_dependencies_waiting ON task_dependencies(task_id, workspace_id);
CREATE INDEX task_dependencies_prerequisite_fk ON task_dependencies(prerequisite_task_id, workspace_id);
CREATE INDEX task_dependencies_created_by_fk ON task_dependencies(created_by);

-- 配下まとめての削除や、旧版からの削除でも関係を外す。アーカイブや削除の取り消しでは書き換えない。
CREATE TRIGGER task_dependencies_after_task_delete
AFTER UPDATE OF deleted_at ON tasks
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM task_dependencies
  WHERE workspace_id = NEW.workspace_id AND prerequisite_task_id = NEW.id;
  DELETE FROM task_dependencies
  WHERE workspace_id = NEW.workspace_id AND task_id = NEW.id;
END;
