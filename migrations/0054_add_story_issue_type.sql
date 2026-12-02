ALTER TABLE stories ADD COLUMN issue_type TEXT NOT NULL DEFAULT 'story'
  CHECK (issue_type IN ('story', 'bug', 'task'));
