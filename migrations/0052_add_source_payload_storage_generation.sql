-- 広げる変更。応答の無効化を共通 DB に記録し、組織 DB では消去済みの世代への書き込みを防ぐ。
ALTER TABLE organizations ADD COLUMN source_payload_generation INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(source_payload_generation) = 'integer' AND source_payload_generation BETWEEN 0 AND 9007199254740991);
ALTER TABLE organizations ADD COLUMN source_payload_cleanup_due_at TEXT
  CHECK (source_payload_cleanup_due_at IS NULL OR
    source_payload_cleanup_due_at IS strftime('%Y-%m-%dT%H:%M:%fZ', source_payload_cleanup_due_at));

CREATE INDEX organizations_source_payload_cleanup_due
  ON organizations (source_payload_cleanup_due_at, id) WHERE source_payload_cleanup_due_at IS NOT NULL;

CREATE TRIGGER organizations_source_payload_disabled
AFTER UPDATE OF stores_source_payload ON organizations
WHEN OLD.stores_source_payload = 1 AND NEW.stores_source_payload = 0
BEGIN
  UPDATE organizations SET
    source_payload_generation = OLD.source_payload_generation + 1,
    source_payload_cleanup_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

ALTER TABLE task_source_payloads ADD COLUMN storage_generation INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(storage_generation) = 'integer' AND storage_generation BETWEEN 0 AND 9007199254740991);

CREATE TABLE source_payload_cleanup_generations (
  organization_id TEXT NOT NULL PRIMARY KEY,
  minimum_generation INTEGER NOT NULL
    CHECK (typeof(minimum_generation) = 'integer' AND minimum_generation BETWEEN 0 AND 9007199254740991)
);
