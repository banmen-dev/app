-- 本人の休み。組織は users を通して確かめる（docs/data-model.md の「ユーザーの稼働」）。
CREATE TABLE user_time_off (
  user_id TEXT NOT NULL REFERENCES users (id),
  off_on TEXT NOT NULL CHECK (off_on IS date(off_on) AND off_on >= '0001-01-01'),
  kind TEXT NOT NULL CHECK (kind IN ('full', 'half')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, off_on)
);
