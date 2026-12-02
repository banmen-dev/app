-- 稼働の基準の履歴と月の上書き（docs/data-model.md の「ユーザーの稼働」）。
CREATE TABLE user_capacity_settings (
  user_id TEXT NOT NULL REFERENCES users (id),
  effective_month TEXT NOT NULL CHECK (effective_month || '-01' IS date(effective_month || '-01')),
  daily_hours REAL NOT NULL CHECK (daily_hours BETWEEN 0 AND 24),
  tolerance_percent REAL NOT NULL CHECK (tolerance_percent BETWEEN 0 AND 100),
  working_weekdays INTEGER NOT NULL CHECK (typeof(working_weekdays) = 'integer' AND working_weekdays BETWEEN 1 AND 127),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, effective_month)
);

CREATE TABLE user_monthly_overrides (
  user_id TEXT NOT NULL REFERENCES users (id),
  month TEXT NOT NULL CHECK (month || '-01' IS date(month || '-01')),
  hours REAL NOT NULL CHECK (hours BETWEEN 0 AND 1.7976931348623157e308),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, month)
);
