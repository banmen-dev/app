-- Migration number: 0001 	 2026-12-06T00:00:00.000Z
-- #1931 でまとめ直したスキーマ。前の 0001〜0062 を当てた後の表、索引、ビュー、トリガーと同じ形に、
-- ストーリーをスプリントに入れる列、ポイント、見積もり時間、塊の中の順位、作業ログ（work_logs）を足した。
-- 列と制約の説明は docs/data-model.md にある。前のファイルの経緯は git の履歴（#1931 の PR の前）で読む。
-- 主キーに NOT NULL を書くのは、SQLite の通常の表では PRIMARY KEY が NULL を拒まないため

CREATE TABLE accounts (
  id TEXT NOT NULL PRIMARY KEY,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE account_profiles (
  account_id TEXT NOT NULL PRIMARY KEY REFERENCES accounts (id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100 AND instr(name, char(0)) = 0),
  title TEXT NOT NULL CHECK (length(title) <= 100 AND instr(title, char(0)) = 0),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (length(updated_at) = 24 AND updated_at GLOB '????-??-??T??:??:??.???Z')
);

CREATE TABLE account_logins (
  login_provider TEXT NOT NULL,
  login_subject TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  login_name TEXT NOT NULL,
  display_name TEXT,
  avatar_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (login_provider, login_subject)
);
CREATE INDEX account_logins_account_id ON account_logins (account_id);

CREATE TABLE password_credentials (
  login_subject TEXT NOT NULL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND email GLOB '?*@?*'),
  password_hash TEXT NOT NULL CHECK (password_hash GLOB 'pbkdf2-sha256$[1-9]*$?*$?*'),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  password_changed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT NOT NULL PRIMARY KEY CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  api_token_seen_at TEXT
    CHECK (api_token_seen_at IS NULL OR (
    typeof(api_token_seen_at) = 'text'
    AND length(api_token_seen_at) = 24
    AND strftime('%Y-%m-%dT%H:%M:%fZ', api_token_seen_at) IS NOT NULL
    AND strftime('%Y-%m-%dT%H:%M:%fZ', api_token_seen_at) = api_token_seen_at
  ))
);
CREATE INDEX sessions_account_id ON sessions (account_id);

CREATE TABLE api_tokens (
  token_hash TEXT NOT NULL PRIMARY KEY CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  authenticated_at TEXT
    CHECK (authenticated_at IS NULL OR authenticated_at GLOB '????-??-??T??:??:??*Z')
);
CREATE INDEX api_tokens_account_id ON api_tokens (account_id);

CREATE TABLE account_consents (
  account_id TEXT NOT NULL REFERENCES accounts (id),
  terms_version TEXT NOT NULL CHECK (terms_version GLOB '????-??-??'),
  privacy_version TEXT NOT NULL CHECK (privacy_version GLOB '????-??-??'),
  consented_at TEXT NOT NULL,
  PRIMARY KEY (account_id, terms_version, privacy_version, consented_at)
);
CREATE INDEX account_consents_account_consented_at ON account_consents (account_id, consented_at);

CREATE TABLE oauth_states (
  state TEXT NOT NULL PRIMARY KEY,
  login_provider TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  nonce TEXT,
  claim_token_hash TEXT CHECK (length(claim_token_hash) = 64 AND claim_token_hash NOT GLOB '*[^0-9a-f]*'),
  -- 自分のサイトのパスだけ。//evil.example や /\evil.example は別のサイトへの移動になる。
  -- 印字できる ASCII に限るのは、ブラウザが URL のタブと改行を取り除き、/<タブ>/evil.example が //evil.example になるため
    return_to TEXT CHECK (
    return_to GLOB '/*' AND return_to NOT GLOB '//*' AND return_to NOT GLOB '/\*' AND return_to NOT GLOB '*[^ -~]*'
  ),
  expires_at TEXT NOT NULL,
  is_signup INTEGER NOT NULL DEFAULT 0 CHECK (is_signup IN (0, 1))
);

CREATE TABLE rate_limits (
  key TEXT NOT NULL PRIMARY KEY,
  window_start_at TEXT NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE organizations (
  id TEXT NOT NULL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (
    slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*' AND length(slug) BETWEEN 2 AND 40
  ),
  name TEXT NOT NULL,
  suspended_at TEXT,
  purge_on TEXT CHECK (purge_on IS date(purge_on)),
  member_limit INTEGER NOT NULL DEFAULT 15 CHECK (member_limit > 0),
  attachment_quota_bytes INTEGER NOT NULL DEFAULT 32212254720,
  attachment_quota_warned_at TEXT,
  stores_source_payload INTEGER NOT NULL DEFAULT 0 CHECK (stores_source_payload IN (0, 1)),
  created_by_operator TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_account_id TEXT REFERENCES accounts (id),
  trial_ends_on TEXT CHECK (trial_ends_on IS date(trial_ends_on)),
  kind TEXT NOT NULL DEFAULT 'team' CHECK (kind IN ('team', 'personal')),
  attachment_quota_warning_pending_at TEXT
    CHECK (attachment_quota_warning_pending_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', attachment_quota_warning_pending_at) IS attachment_quota_warning_pending_at),
  attachment_quota_check_pending_at TEXT
    CHECK (attachment_quota_check_pending_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', attachment_quota_check_pending_at) IS attachment_quota_check_pending_at),
  attachment_quota_check_generation INTEGER NOT NULL DEFAULT 0
    CHECK (attachment_quota_check_generation BETWEEN 0 AND 9007199254740991),
  source_payload_generation INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(source_payload_generation) = 'integer' AND source_payload_generation BETWEEN 0 AND 9007199254740991),
  source_payload_cleanup_due_at TEXT
    CHECK (source_payload_cleanup_due_at IS NULL OR
    source_payload_cleanup_due_at IS strftime('%Y-%m-%dT%H:%M:%fZ', source_payload_cleanup_due_at)),
  suspension_cause TEXT CHECK (suspension_cause IS NULL OR suspension_cause IN ('operator', 'trial', 'billing'))
);
CREATE INDEX organizations_created_by_account_id
  ON organizations (created_by_account_id)
  WHERE created_by_account_id IS NOT NULL;
CREATE UNIQUE INDEX organizations_personal_owner
  ON organizations (created_by_account_id)
  WHERE kind = 'personal';
CREATE INDEX organizations_source_payload_cleanup_due
  ON organizations (source_payload_cleanup_due_at, id) WHERE source_payload_cleanup_due_at IS NOT NULL;

CREATE TABLE billing_administrators (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  account_id TEXT NOT NULL REFERENCES accounts (id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'declined', 'revoked')),
  invited_by TEXT NOT NULL REFERENCES accounts (id),
  is_bootstrap INTEGER NOT NULL DEFAULT 0 CHECK (is_bootstrap IN (0, 1)),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (length(updated_at) = 24 AND updated_at GLOB '????-??-??T??:??:??.???Z'),
  UNIQUE (organization_id, account_id)
);
CREATE INDEX billing_administrators_account ON billing_administrators (account_id, status);
CREATE INDEX billing_administrators_invited_by ON billing_administrators (invited_by);

CREATE TABLE billing_admin_events (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  actor_account_id TEXT NOT NULL REFERENCES accounts (id),
  target_account_id TEXT NOT NULL REFERENCES accounts (id),
  action TEXT NOT NULL CHECK (action IN ('invited', 'accepted', 'declined', 'removed')),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z')
);
CREATE INDEX billing_admin_events_organization ON billing_admin_events (organization_id, created_at DESC, id DESC);
CREATE INDEX billing_admin_events_actor ON billing_admin_events (actor_account_id);
CREATE INDEX billing_admin_events_target ON billing_admin_events (target_account_id);

CREATE TABLE organization_contracts (
  organization_id TEXT NOT NULL PRIMARY KEY REFERENCES organizations (id),
  plan TEXT NOT NULL CHECK (plan IN ('personal', 'small', 'team', 'business', 'pro', 'custom')),
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('monthly', 'yearly')),
  extra_10gb_units INTEGER NOT NULL DEFAULT 0 CHECK (extra_10gb_units >= 0),
  extra_50gb_units INTEGER NOT NULL DEFAULT 0 CHECK (extra_50gb_units >= 0),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (length(updated_at) = 24 AND updated_at GLOB '????-??-??T??:??:??.???Z'),
  custom_member_limit INTEGER CHECK (custom_member_limit IS NULL OR
    (typeof(custom_member_limit) = 'integer' AND custom_member_limit BETWEEN 1 AND 10000)),
  custom_attachment_quota_bytes INTEGER CHECK (custom_attachment_quota_bytes IS NULL OR
    (typeof(custom_attachment_quota_bytes) = 'integer'
    AND custom_attachment_quota_bytes BETWEEN 1073741824 AND 109951162777600
    AND custom_attachment_quota_bytes % 1073741824 = 0))
);

CREATE TABLE stripe_customers (
  organization_id TEXT NOT NULL PRIMARY KEY REFERENCES organizations (id),
  stripe_customer_id TEXT NOT NULL UNIQUE CHECK (stripe_customer_id GLOB 'cus_*' AND length(stripe_customer_id) > 4),
  stripe_subscription_id TEXT CHECK (
    stripe_subscription_id IS NULL OR (stripe_subscription_id GLOB 'sub_*' AND length(stripe_subscription_id) > 4)
  ),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at TEXT NOT NULL CHECK (length(updated_at) = 24 AND updated_at GLOB '????-??-??T??:??:??.???Z'),
  subscription_event_at TEXT CHECK (
    subscription_event_at IS NULL OR (length(subscription_event_at) = 24 AND subscription_event_at GLOB '????-??-??T??:??:??.???Z')
  )
);
CREATE UNIQUE INDEX stripe_customers_subscription ON stripe_customers (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE TABLE stripe_events (
  id TEXT NOT NULL PRIMARY KEY CHECK (id GLOB 'evt_*' AND length(id) > 4 AND length(id) <= 255),
  type TEXT NOT NULL CHECK (type <> '' AND length(type) <= 255),
  is_handled INTEGER NOT NULL DEFAULT 1 CHECK (is_handled IN (0, 1)),
  received_at TEXT NOT NULL CHECK (length(received_at) = 24 AND received_at GLOB '????-??-??T??:??:??.???Z')
);

CREATE TABLE users (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  account_id TEXT REFERENCES accounts (id),
  login_provider TEXT NOT NULL,
  login_subject TEXT,
  login_email TEXT,
  claim_token_hash TEXT UNIQUE CHECK (length(claim_token_hash) = 64 AND claim_token_hash NOT GLOB '*[^0-9a-f]*'),
  claim_expires_at TEXT,
  name TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  work_start_on TEXT CHECK (work_start_on IS date(work_start_on)),
  work_end_on TEXT CHECK (work_end_on IS date(work_end_on)),
  disabled_at TEXT,
  last_seen_at TEXT,
  theme TEXT CHECK (theme IN ('simple', 'simple_light', 'simple_dark', 'medieval', 'modern')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  credentials_not_before TEXT
    CHECK (credentials_not_before IS NULL OR
    (length(credentials_not_before) = 24 AND credentials_not_before GLOB '????-??-??T??:??:??.???Z')),
  CHECK ((login_subject IS NULL) = (login_email IS NOT NULL)),
  CHECK (
    (login_email IS NULL) = (claim_token_hash IS NULL)
    AND (login_email IS NULL) = (claim_expires_at IS NULL)
  ),
  CHECK (
    login_email IS NULL OR (login_provider IN ('google', 'password') AND login_email = lower(trim(login_email)))
  )
);
CREATE UNIQUE INDEX users_organization_login ON users (organization_id, login_provider, login_subject);
CREATE UNIQUE INDEX users_organization_account ON users (organization_id, account_id) WHERE account_id IS NOT NULL;
CREATE INDEX users_login ON users (login_provider, login_subject);
CREATE INDEX users_account_fk ON users (account_id) WHERE account_id IS NOT NULL;

CREATE TABLE user_avatars (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES users (id),
  id TEXT NOT NULL UNIQUE,
  organization_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE CHECK (object_key = organization_id || '/avatars/' || user_id || '/' || id),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (typeof(size_bytes) = 'integer' AND size_bytes BETWEEN 1 AND 524288),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24 AND created_at GLOB '????-??-??T??:??:??.???Z')
);

CREATE TABLE organization_holidays (
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  holiday_on TEXT NOT NULL CHECK (holiday_on IS date(holiday_on) AND holiday_on BETWEEN '2000-01-01' AND '2099-12-31'),
  name TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 40),
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, holiday_on)
);
CREATE INDEX organization_holidays_created_by ON organization_holidays (created_by);

CREATE TABLE delegatees (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  deleted_at TEXT CHECK (deleted_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', deleted_at) IS deleted_at),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at)
);
CREATE INDEX delegatees_organization ON delegatees (organization_id);
CREATE INDEX delegatees_organization_name ON delegatees (organization_id, name) WHERE deleted_at IS NULL;

CREATE TABLE source_payload_cleanup_generations (
  organization_id TEXT NOT NULL PRIMARY KEY,
  minimum_generation INTEGER NOT NULL
    CHECK (typeof(minimum_generation) = 'integer' AND minimum_generation BETWEEN 0 AND 9007199254740991)
);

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

CREATE TABLE user_time_off (
  user_id TEXT NOT NULL REFERENCES users (id),
  off_on TEXT NOT NULL CHECK (off_on IS date(off_on) AND off_on >= '0001-01-01'),
  kind TEXT NOT NULL CHECK (kind IN ('full', 'half')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, off_on)
);

CREATE TABLE workspaces (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  timezone TEXT NOT NULL,
  week_start INTEGER NOT NULL DEFAULT 1 CHECK (week_start BETWEEN 0 AND 6),
  definition_of_done_md TEXT CHECK (length(definition_of_done_md) <= 100000),
  closed_at TEXT,
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sprint_name_template TEXT CHECK (sprint_name_template IS NULL OR length(sprint_name_template) <= 100),
  sprint_number_next INTEGER NOT NULL DEFAULT 1 CHECK (sprint_number_next >= 1),
  deleted_at TEXT CHECK (deleted_at IS NULL OR closed_at IS NOT NULL),
  issue_prefix TEXT
    CHECK (
    issue_prefix IS NULL
    OR (length(issue_prefix) BETWEEN 2 AND 10
    AND instr(issue_prefix, char(0)) = 0
    AND issue_prefix NOT GLOB '*[^A-Z]*')
  ),
  issue_number_next INTEGER NOT NULL DEFAULT 1
    CHECK (issue_number_next >= 1)
);
CREATE INDEX workspaces_organization_id ON workspaces (organization_id);
CREATE INDEX workspaces_created_by ON workspaces (created_by);
CREATE UNIQUE INDEX workspaces_issue_prefix ON workspaces (organization_id, issue_prefix)
  WHERE issue_prefix IS NOT NULL;

CREATE TABLE workspace_point_rates (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  effective_month TEXT NOT NULL CHECK (effective_month || '-01' IS date(effective_month || '-01')),
  hours_per_point REAL NOT NULL CHECK (hours_per_point > 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, effective_month)
);

CREATE TABLE memberships (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  user_id TEXT NOT NULL REFERENCES users (id),
  role TEXT NOT NULL CHECK (role IN ('leader', 'member')),
  joined_on TEXT NOT NULL CHECK (joined_on IS date(joined_on)),
  left_on TEXT CHECK (left_on IS date(left_on)),
  joined_at TEXT NOT NULL,
  left_at TEXT,
  CHECK ((left_on IS NULL) = (left_at IS NULL)),
  CHECK (left_on >= joined_on)
);
CREATE UNIQUE INDEX memberships_current ON memberships (workspace_id, user_id) WHERE left_at IS NULL;
CREATE INDEX memberships_user_left ON memberships (user_id, left_at);
CREATE INDEX memberships_workspace_fk ON memberships (workspace_id, left_at, user_id);

CREATE TABLE invitations (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  login_provider TEXT NOT NULL,
  login_subject TEXT,
  login_email TEXT,
  claim_token_hash TEXT UNIQUE CHECK (length(claim_token_hash) = 64 AND claim_token_hash NOT GLOB '*[^0-9a-f]*'),
  claim_expires_at TEXT,
  login_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('leader', 'member')),
  invited_by TEXT NOT NULL REFERENCES users (id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
  responded_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((login_subject IS NULL) = (login_email IS NOT NULL)),
  CHECK (
    (login_email IS NULL) = (claim_token_hash IS NULL)
    AND (login_email IS NULL) = (claim_expires_at IS NULL)
  ),
  CHECK (
    login_email IS NULL OR (login_provider IN ('google', 'password') AND login_email = lower(trim(login_email)))
  )
);
CREATE UNIQUE INDEX invitations_pending_subject ON invitations (workspace_id, login_provider, login_subject)
  WHERE status = 'pending';
CREATE UNIQUE INDEX invitations_pending_email ON invitations (workspace_id, login_provider, login_email)
  WHERE status = 'pending' AND login_subject IS NULL;
CREATE INDEX invitations_login_pending ON invitations (login_provider, login_subject) WHERE status = 'pending';
CREATE INDEX invitations_invited_by ON invitations (invited_by);
CREATE INDEX invitations_workspace_fk ON invitations (workspace_id);

CREATE TABLE board_columns (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  name TEXT,
  is_done INTEGER NOT NULL DEFAULT 0 CHECK (is_done IN (0, 1)),
  position TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  wip_limit INTEGER CHECK (wip_limit IS NULL OR (wip_limit BETWEEN 1 AND 99 AND is_done = 0)),
  CHECK (is_done = 1 OR name IS NOT NULL)
);
CREATE UNIQUE INDEX board_columns_done ON board_columns (workspace_id) WHERE is_done = 1;
CREATE INDEX board_columns_workspace ON board_columns (workspace_id, position) WHERE deleted_at IS NULL;
CREATE INDEX board_columns_workspace_fk ON board_columns (workspace_id, deleted_at, position);

CREATE TABLE detail_fields (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  name TEXT NOT NULL,
  position TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX detail_fields_workspace ON detail_fields (workspace_id, position) WHERE deleted_at IS NULL;
CREATE INDEX detail_fields_workspace_fk ON detail_fields (workspace_id, deleted_at, position);

CREATE TABLE categories (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  name TEXT NOT NULL,
  is_billed_monthly INTEGER NOT NULL DEFAULT 0 CHECK (is_billed_monthly IN (0, 1)),
  position TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX categories_workspace ON categories (workspace_id, position) WHERE deleted_at IS NULL;
CREATE INDEX categories_workspace_fk ON categories (workspace_id, deleted_at, position);

CREATE TABLE repositories (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  name TEXT NOT NULL,
  provider TEXT,
  source_container_id TEXT,
  source_container_name TEXT,
  position TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (provider IS NULL) = (source_container_id IS NULL)
    AND (provider IS NULL) = (source_container_name IS NULL)
  )
);
CREATE UNIQUE INDEX repositories_source ON repositories (workspace_id, provider, source_container_id)
  WHERE deleted_at IS NULL AND provider IS NOT NULL;
CREATE INDEX repositories_workspace ON repositories (workspace_id, position) WHERE deleted_at IS NULL;
CREATE INDEX repositories_workspace_fk ON repositories (workspace_id, deleted_at, position);

CREATE TABLE connections (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  owner_user_id TEXT NOT NULL REFERENCES users (id),
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'error', 'stopped')),
  stopped_reason TEXT CHECK (
    stopped_reason IS NULL
    OR stopped_reason IN ('auth_failed', 'owner', 'leader', 'member_left', 'workspace_closed', 'user_disabled')
  ),
  scope_mode TEXT NOT NULL DEFAULT 'include' CHECK (scope_mode IN ('include', 'exclude')),
  ignore_source_due INTEGER NOT NULL DEFAULT 0 CHECK (ignore_source_due IN (0, 1)),
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  credential_ciphertext TEXT,
  credential_key_version INTEGER,
  credential_last4 TEXT,
  sync_state_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sync_state_json)),
  reconcile_state_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(reconcile_state_json)),
  last_success_at TEXT,
  last_reconciled_at TEXT,
  last_error_message TEXT,
  last_error_at TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_manual_sync_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ignore_source_due_generation INTEGER NOT NULL DEFAULT 0,
  CHECK ((status = 'stopped') = (stopped_reason IS NOT NULL)),
  -- 認証情報の3列は組で入り、削除したら全部消える（鍵の入れ替えは credential_key_version で選ぶ）
    CHECK (
    (credential_ciphertext IS NULL) = (credential_key_version IS NULL)
    AND (credential_ciphertext IS NULL) = (credential_last4 IS NULL)
  ),
  CHECK (deleted_at IS NULL OR credential_ciphertext IS NULL)
);
CREATE INDEX connections_workspace ON connections (workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX connections_owner_user_id ON connections (owner_user_id);
CREATE INDEX connections_workspace_fk ON connections (workspace_id, deleted_at);

CREATE TABLE connection_scopes (
  connection_id TEXT NOT NULL REFERENCES connections (id),
  scope_kind TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  PRIMARY KEY (connection_id, scope_kind, source_id)
);

CREATE TABLE connection_status_mappings (
  connection_id TEXT NOT NULL REFERENCES connections (id),
  source_status TEXT NOT NULL,
  column_id TEXT NOT NULL REFERENCES board_columns (id),
  PRIMARY KEY (connection_id, source_status)
);
CREATE INDEX connection_status_mappings_column_id ON connection_status_mappings (column_id);

CREATE TABLE epics (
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
  updated_at TEXT NOT NULL,
  issue_number INTEGER CHECK (issue_number > 0)
);
CREATE INDEX epics_workspace ON epics (workspace_id, position) WHERE deleted_at IS NULL;
CREATE INDEX epics_requester_user ON epics (requester_user_id);
CREATE INDEX epics_created_by ON epics (created_by);
CREATE INDEX epics_completed_by ON epics (completed_by) WHERE completed_by IS NOT NULL;
CREATE INDEX epics_workspace_fk ON epics (workspace_id, deleted_at, position);
CREATE INDEX epics_category_fk ON epics (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX epics_issue_number ON epics (workspace_id, issue_number) WHERE issue_number IS NOT NULL;

CREATE TABLE stories (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  epic_id TEXT REFERENCES epics (id),
  title TEXT NOT NULL,
  acceptance_criteria_md TEXT CHECK (length(acceptance_criteria_md) <= 100000),
  body_md TEXT CHECK (length(body_md) <= 100000),
  category_id TEXT REFERENCES categories (id),
  due_on TEXT CHECK (due_on IS date(due_on)),
  link_url TEXT CHECK (link_url LIKE 'http://%' OR link_url LIKE 'https://%'),
  created_by TEXT NOT NULL REFERENCES users (id),
  completed_at TEXT,
  completed_by TEXT REFERENCES users (id),
  position TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  start_on TEXT CHECK (start_on IS date(start_on)),
  issue_type TEXT NOT NULL DEFAULT 'story'
    CHECK (issue_type IN ('story', 'bug', 'task')),
  issue_number INTEGER CHECK (issue_number > 0),
  -- 入っているスプリント。配下のサブタスクの tasks.sprint_id は、同じ batch() で書く写し（#1930）
  sprint_id TEXT REFERENCES sprints (id),
  points INTEGER CHECK (points IN (0, 1, 2, 3, 5, 8, 13)),
  -- 見積もり時間（分。0〜100000 の整数）。配下にサブタスクがあれば、読む側がサブタスクの合計を使う
  estimate_minutes INTEGER CHECK (estimate_minutes IS NULL OR (typeof(estimate_minutes) = 'integer' AND estimate_minutes BETWEEN 0 AND 100000)),
  -- バックログとスプリントの塊の中の並び。親のないサブタスクの tasks.plan_position と同じ尺度で比べる
  plan_position TEXT
);
CREATE INDEX stories_workspace_epic ON stories (workspace_id, epic_id, position) WHERE deleted_at IS NULL;
CREATE INDEX stories_created_by ON stories (created_by);
CREATE INDEX stories_completed_by ON stories (completed_by) WHERE completed_by IS NOT NULL;
CREATE INDEX stories_workspace_fk ON stories (workspace_id, epic_id, deleted_at, position);
CREATE INDEX stories_category_fk ON stories (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX stories_epic_fk ON stories (epic_id) WHERE epic_id IS NOT NULL;
CREATE INDEX stories_issue_number ON stories (workspace_id, issue_number) WHERE issue_number IS NOT NULL;
CREATE INDEX stories_sprint_fk ON stories (sprint_id) WHERE sprint_id IS NOT NULL;

CREATE TABLE sprints (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  name TEXT,
  goal TEXT,
  start_on TEXT NOT NULL CHECK (start_on IS date(start_on)),
  end_on TEXT NOT NULL CHECK (end_on IS date(end_on)),
  status TEXT NOT NULL CHECK (status IN ('planned', 'active', 'closed')),
  extended_days INTEGER NOT NULL DEFAULT 0,
  is_goal_achieved INTEGER CHECK (is_goal_achieved IN (0, 1)),
  started_at TEXT,
  started_by TEXT REFERENCES users (id),
  closed_at TEXT,
  closed_by TEXT REFERENCES users (id),
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (julianday(end_on) - julianday(start_on) BETWEEN 0 AND 27)
);
CREATE UNIQUE INDEX sprints_active ON sprints (workspace_id) WHERE status = 'active' AND deleted_at IS NULL;
CREATE INDEX sprints_workspace_start ON sprints (workspace_id, start_on) WHERE deleted_at IS NULL;
CREATE INDEX sprints_started_by ON sprints (started_by) WHERE started_by IS NOT NULL;
CREATE INDEX sprints_closed_by ON sprints (closed_by) WHERE closed_by IS NOT NULL;
CREATE INDEX sprints_workspace_fk ON sprints (workspace_id);

CREATE TABLE tasks (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  is_imported INTEGER NOT NULL CHECK (is_imported IN (0, 1)),
  tray TEXT NOT NULL CHECK (tray IN ('inbox', 'backlog', 'archive')),
  title TEXT NOT NULL,
  body_md TEXT CHECK (length(body_md) <= 100000),
  link_url TEXT CHECK (link_url LIKE 'http://%' OR link_url LIKE 'https://%'),
  story_id TEXT REFERENCES stories (id),
  category_id TEXT REFERENCES categories (id),
  repository_id TEXT REFERENCES repositories (id),
  sprint_id TEXT REFERENCES sprints (id),
  column_id TEXT REFERENCES board_columns (id),
  assignee_user_id TEXT REFERENCES users (id),
  points INTEGER CHECK (points IN (0, 1, 2, 3, 5, 8, 13)),
  due_on TEXT CHECK (due_on IS date(due_on)),
  today_on TEXT CHECK (today_on IS date(today_on)),
  completed_at TEXT,
  completed_by TEXT REFERENCES users (id),
  position TEXT NOT NULL,
  column_position TEXT,
  created_by TEXT REFERENCES users (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  delegatee_id TEXT REFERENCES delegatees (id),
  start_on TEXT CHECK (start_on IS date(start_on)),
  issue_number INTEGER CHECK (issue_number > 0),
  -- 見積もり時間（分。0〜100000 の整数）
  estimate_minutes INTEGER CHECK (estimate_minutes IS NULL OR (typeof(estimate_minutes) = 'integer' AND estimate_minutes BETWEEN 0 AND 100000)),
  -- 親のないサブタスクの、バックログとスプリントの塊の中の並び（stories.plan_position と同じ尺度）
  plan_position TEXT,
  CHECK (is_imported = 1 OR tray = 'backlog'),
  CHECK (is_imported = 0 OR link_url IS NULL),
  CHECK (is_imported = 1 OR created_by IS NOT NULL),
  CHECK (tray = 'backlog' OR (sprint_id IS NULL AND column_id IS NULL AND story_id IS NULL)),
  CHECK ((sprint_id IS NULL) = (column_id IS NULL))
);
CREATE INDEX tasks_workspace_tray ON tasks (workspace_id, tray, position) WHERE deleted_at IS NULL;
CREATE INDEX tasks_story ON tasks (story_id, position) WHERE deleted_at IS NULL;
CREATE INDEX tasks_sprint_column ON tasks (sprint_id, column_id, column_position) WHERE deleted_at IS NULL;
CREATE INDEX tasks_completed_by ON tasks (completed_by) WHERE completed_by IS NOT NULL;
CREATE INDEX tasks_created_by ON tasks (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX tasks_assignee_user ON tasks (assignee_user_id, deleted_at, completed_at) WHERE assignee_user_id IS NOT NULL;
CREATE INDEX tasks_story_open ON tasks (story_id, position) WHERE deleted_at IS NULL AND completed_at IS NULL;
CREATE INDEX tasks_delegatee_completed ON tasks (delegatee_id, completed_at) WHERE delegatee_id IS NOT NULL;
CREATE INDEX tasks_workspace_fk ON tasks (workspace_id);
CREATE INDEX tasks_story_fk ON tasks (story_id, deleted_at, completed_at, id) WHERE story_id IS NOT NULL;
CREATE INDEX tasks_sprint_fk ON tasks (sprint_id) WHERE sprint_id IS NOT NULL;
CREATE INDEX tasks_column_fk ON tasks (column_id) WHERE column_id IS NOT NULL;
CREATE INDEX tasks_repository_fk ON tasks (repository_id, story_id, deleted_at, completed_at)
  WHERE repository_id IS NOT NULL;
CREATE INDEX tasks_category_fk ON tasks (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX tasks_issue_number ON tasks (workspace_id, issue_number) WHERE issue_number IS NOT NULL;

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

CREATE TABLE task_sources (
  task_id TEXT NOT NULL PRIMARY KEY REFERENCES tasks (id),
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  connection_id TEXT NOT NULL REFERENCES connections (id),
  provider TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('issue', 'pull_request', 'review_request')),
  source_id TEXT NOT NULL,
  reviewer_source_id TEXT NOT NULL DEFAULT '',
  source_key TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_container_id TEXT NOT NULL,
  source_container_name TEXT NOT NULL,
  source_status TEXT NOT NULL,
  source_due_on TEXT CHECK (source_due_on IS date(source_due_on)),
  source_updated_at TEXT NOT NULL,
  is_source_done INTEGER NOT NULL DEFAULT 0 CHECK (is_source_done IN (0, 1)),
  missing_since_at TEXT,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  review_cycle TEXT,
  review_revision INTEGER NOT NULL DEFAULT 0,
  last_received_at TEXT CHECK (last_received_at IS NULL OR last_received_at IS strftime('%Y-%m-%dT%H:%M:%fZ', last_received_at)),
  -- レビュアーの ID はレビュー依頼のときだけ入る（一意のキーで依頼をレビュアーごとに分けるため）
    CHECK ((source_kind = 'review_request') = (reviewer_source_id <> ''))
);
CREATE UNIQUE INDEX task_sources_identity
  ON task_sources (workspace_id, provider, source_kind, source_id, reviewer_source_id);
CREATE INDEX task_sources_container ON task_sources (workspace_id, source_container_id);
CREATE INDEX task_sources_connection_status ON task_sources (connection_id, source_status);

CREATE TABLE review_request_cycles (
  task_id TEXT NOT NULL REFERENCES tasks(id),
  review_cycle TEXT NOT NULL,
  completion_id TEXT REFERENCES completions(id),
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  PRIMARY KEY (task_id, review_cycle)
);
CREATE INDEX review_request_cycles_completion ON review_request_cycles(completion_id);

CREATE TABLE task_source_payloads (
  task_id TEXT NOT NULL PRIMARY KEY REFERENCES tasks (id),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  is_truncated INTEGER NOT NULL DEFAULT 0 CHECK (is_truncated IN (0, 1)),
  updated_at TEXT NOT NULL,
  storage_generation INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(storage_generation) = 'integer' AND storage_generation BETWEEN 0 AND 9007199254740991)
);

CREATE TABLE task_field_values (
  task_id TEXT NOT NULL REFERENCES tasks (id),
  field_id TEXT NOT NULL REFERENCES detail_fields (id),
  value_md TEXT NOT NULL CHECK (length(value_md) BETWEEN 1 AND 100000),
  updated_by TEXT NOT NULL REFERENCES users (id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (task_id, field_id)
);
CREATE INDEX task_field_values_field_id ON task_field_values (field_id);
CREATE INDEX task_field_values_updated_by ON task_field_values (updated_by);

CREATE TABLE comments (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  author_user_id TEXT NOT NULL REFERENCES users (id),
  body_md TEXT NOT NULL CHECK (length(body_md) <= 100000),
  edited_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT REFERENCES users (id),
  created_at TEXT NOT NULL,
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
  CHECK ((deleted_at IS NULL) = (body_md <> ''))
);
CREATE INDEX comments_task ON comments (task_id, created_at, id);
CREATE INDEX comments_author_user ON comments (author_user_id);
CREATE INDEX comments_deleted_by ON comments (deleted_by) WHERE deleted_by IS NOT NULL;
CREATE INDEX comments_workspace_created ON comments (workspace_id, created_at, id) WHERE body_md <> '';
CREATE INDEX comments_workspace_task_fk ON comments (workspace_id, task_id, created_at, id);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  task_id TEXT REFERENCES tasks (id),
  story_id TEXT REFERENCES stories (id),
  epic_id TEXT REFERENCES epics (id),
  comment_id TEXT REFERENCES comments (id),
  object_key TEXT NOT NULL UNIQUE CHECK (typeof(object_key) = 'text' AND object_key <> ''),
  file_name TEXT NOT NULL CHECK (typeof(file_name) = 'text' AND length(file_name) BETWEEN 1 AND 255),
  content_type TEXT NOT NULL CHECK (typeof(content_type) = 'text' AND content_type <> ''),
  size_bytes INTEGER NOT NULL CHECK (typeof(size_bytes) = 'integer' AND size_bytes BETWEEN 1 AND 52428800),
  uploaded_by TEXT NOT NULL REFERENCES users (id),
  attached_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((task_id IS NOT NULL) + (story_id IS NOT NULL) + (epic_id IS NOT NULL) + (comment_id IS NOT NULL) <= 1),
  CHECK ((attached_at IS NULL) = (task_id IS NULL AND story_id IS NULL AND epic_id IS NULL AND comment_id IS NULL))
);
CREATE INDEX attachments_task_id ON attachments (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX attachments_story_id ON attachments (story_id) WHERE story_id IS NOT NULL;
CREATE INDEX attachments_epic_id ON attachments (epic_id) WHERE epic_id IS NOT NULL;
CREATE INDEX attachments_comment_id ON attachments (comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX attachments_workspace_id ON attachments (workspace_id);
CREATE INDEX attachments_workspace_created_at_unattached ON attachments (workspace_id, created_at) WHERE attached_at IS NULL;
CREATE INDEX attachments_uploaded_by ON attachments (uploaded_by);

CREATE TABLE sprint_entries (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  sprint_id TEXT NOT NULL REFERENCES sprints (id),
  -- ストーリーか親のないサブタスクのどちらか一方を指す。配下のサブタスクは行を持たない（#1930）
  task_id TEXT REFERENCES tasks (id),
  story_id TEXT REFERENCES stories (id),
  added_at TEXT NOT NULL,
  added_by TEXT NOT NULL REFERENCES users (id),
  ended_at TEXT,
  outcome TEXT CHECK (outcome IN ('completed', 'carried_over', 'removed')),
  CHECK ((ended_at IS NULL) = (outcome IS NULL)),
  CHECK ((task_id IS NULL) <> (story_id IS NULL))
);
CREATE UNIQUE INDEX sprint_entries_task_open ON sprint_entries (task_id) WHERE ended_at IS NULL;
CREATE INDEX sprint_entries_workspace_sprint ON sprint_entries (workspace_id, sprint_id);
CREATE INDEX sprint_entries_task ON sprint_entries (task_id);
CREATE INDEX sprint_entries_added_by ON sprint_entries (added_by);
CREATE INDEX sprint_entries_sprint_fk ON sprint_entries (sprint_id);
CREATE UNIQUE INDEX sprint_entries_story_open ON sprint_entries (story_id) WHERE ended_at IS NULL AND story_id IS NOT NULL;
CREATE INDEX sprint_entries_story ON sprint_entries (story_id) WHERE story_id IS NOT NULL;

CREATE TABLE kind_conversions (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  from_kind TEXT NOT NULL CHECK (from_kind IN ('epic', 'story', 'task')),
  from_id TEXT NOT NULL,
  to_kind TEXT NOT NULL CHECK (to_kind IN ('epic', 'story', 'task')),
  to_id TEXT NOT NULL,
  converted_by TEXT NOT NULL REFERENCES users (id),
  converted_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', converted_at) IS converted_at),
  CHECK (from_kind <> to_kind)
);
CREATE UNIQUE INDEX kind_conversions_from ON kind_conversions (workspace_id, from_kind, from_id);
CREATE INDEX kind_conversions_to ON kind_conversions (workspace_id, to_kind, to_id);
CREATE INDEX kind_conversions_converted_by ON kind_conversions (converted_by);

-- 作業ログ（実績時間）。課題（ストーリーかサブタスクのどちらか一方）に、作業した人が日ごとに足す（#1930）
CREATE TABLE work_logs (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  story_id TEXT REFERENCES stories (id),
  task_id TEXT REFERENCES tasks (id),
  user_id TEXT NOT NULL REFERENCES users (id),
  worked_on TEXT NOT NULL CHECK (worked_on IS date(worked_on)),
  minutes INTEGER NOT NULL CHECK (typeof(minutes) = 'integer' AND minutes BETWEEN 1 AND 1440),
  note TEXT CHECK (length(note) <= 100000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((story_id IS NULL) <> (task_id IS NULL))
);
CREATE INDEX work_logs_story ON work_logs (story_id, worked_on) WHERE story_id IS NOT NULL;
CREATE INDEX work_logs_task ON work_logs (task_id, worked_on) WHERE task_id IS NOT NULL;
CREATE INDEX work_logs_user ON work_logs (user_id, worked_on);
CREATE INDEX work_logs_workspace ON work_logs (workspace_id, worked_on);

CREATE TABLE wiki_pages (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id),
  workspace_id TEXT REFERENCES workspaces(id),
  parent_id TEXT REFERENCES wiki_pages(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  version INTEGER NOT NULL CHECK (version >= 1),
  position TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  updated_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) IS updated_at),
  deleted_at TEXT CHECK (deleted_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', deleted_at) IS deleted_at),
  deleted_by TEXT REFERENCES users(id),
  body_md TEXT NOT NULL CHECK (length(body_md) <= 100000),
  CHECK ((organization_id IS NULL) <> (workspace_id IS NULL)),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX wiki_pages_organization_tree ON wiki_pages(organization_id, parent_id, position) WHERE organization_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX wiki_pages_workspace_tree ON wiki_pages(workspace_id, parent_id, position) WHERE workspace_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX wiki_pages_parent ON wiki_pages(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX wiki_pages_organization ON wiki_pages(organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX wiki_pages_workspace ON wiki_pages(workspace_id) WHERE workspace_id IS NOT NULL;
CREATE INDEX wiki_pages_creator ON wiki_pages(created_by);
CREATE INDEX wiki_pages_updater ON wiki_pages(updated_by);
CREATE INDEX wiki_pages_deleter ON wiki_pages(deleted_by) WHERE deleted_by IS NOT NULL;
CREATE INDEX wiki_pages_deleted ON wiki_pages(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE wiki_page_revisions (
  page_id TEXT NOT NULL REFERENCES wiki_pages(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  body_md TEXT NOT NULL CHECK (length(body_md) <= 100000),
  saved_by TEXT NOT NULL REFERENCES users(id),
  saved_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', saved_at) IS saved_at),
  PRIMARY KEY (page_id, version)
);
CREATE INDEX wiki_page_revisions_saver ON wiki_page_revisions(saved_by);

CREATE TABLE completions (
  id TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  -- ストーリーか親のないサブタスクのどちらか一方を指す。配下のサブタスクは行を持たない（#1930）
  task_id TEXT REFERENCES tasks (id),
  completed_at TEXT NOT NULL,
  completed_by TEXT NOT NULL REFERENCES users (id),
  points INTEGER,
  assignee_user_id TEXT REFERENCES users (id),
  sprint_id TEXT REFERENCES sprints (id),
  category_id TEXT REFERENCES categories (id),
  billing_month TEXT CHECK (billing_month || '-01' IS date(billing_month || '-01')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  previous_column_id TEXT REFERENCES board_columns (id),
  story_id TEXT REFERENCES stories (id),
  CHECK ((task_id IS NULL) <> (story_id IS NULL))
);
CREATE INDEX completions_workspace_completed ON completions (workspace_id, completed_at);
CREATE INDEX completions_workspace_billing ON completions (workspace_id, billing_month);
CREATE INDEX completions_sprint ON completions (sprint_id);
CREATE INDEX completions_task ON completions (task_id);
CREATE INDEX completions_completed_by ON completions (completed_by);
CREATE INDEX completions_assignee_user ON completions (assignee_user_id) WHERE assignee_user_id IS NOT NULL;
CREATE INDEX completions_previous_column ON completions (previous_column_id) WHERE previous_column_id IS NOT NULL;
CREATE INDEX completions_category_fk ON completions (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX completions_story ON completions (story_id) WHERE story_id IS NOT NULL;

CREATE TABLE favorites (
  id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  workspace_id TEXT REFERENCES workspaces(id),
  task_id TEXT REFERENCES tasks(id),
  story_id TEXT REFERENCES stories(id),
  epic_id TEXT REFERENCES epics(id),
  wiki_page_id TEXT REFERENCES wiki_pages(id),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  CHECK ((task_id IS NOT NULL) + (story_id IS NOT NULL) + (epic_id IS NOT NULL) + (wiki_page_id IS NOT NULL) = 1),
  CHECK (workspace_id IS NOT NULL OR wiki_page_id IS NOT NULL)
);
CREATE INDEX favorites_user_created ON favorites(user_id, created_at);
CREATE UNIQUE INDEX favorites_user_task ON favorites(user_id, task_id) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX favorites_user_story ON favorites(user_id, story_id) WHERE story_id IS NOT NULL;
CREATE UNIQUE INDEX favorites_user_epic ON favorites(user_id, epic_id) WHERE epic_id IS NOT NULL;
CREATE UNIQUE INDEX favorites_user_wiki_page ON favorites(user_id, wiki_page_id) WHERE wiki_page_id IS NOT NULL;
CREATE INDEX favorites_workspace ON favorites(workspace_id) WHERE workspace_id IS NOT NULL;
CREATE INDEX favorites_task ON favorites(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX favorites_story ON favorites(story_id) WHERE story_id IS NOT NULL;
CREATE INDEX favorites_epic ON favorites(epic_id) WHERE epic_id IS NOT NULL;
CREATE INDEX favorites_wiki_page ON favorites(wiki_page_id) WHERE wiki_page_id IS NOT NULL;

CREATE TABLE notifications (
  id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('source_done', 'source_reopened', 'source_missing', 'connection_failed', 'credential_expiring', 'comment', 'assigned', 'party_assigned', 'reward_changed', 'thanked', 'attachment_quota_warning')),
  task_id TEXT,
  epic_id TEXT,
  connection_id TEXT,
  actor_user_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  read_at TEXT CHECK (read_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', read_at) IS read_at),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at)
);
CREATE INDEX notifications_user_created ON notifications(user_id, created_at);
CREATE INDEX notifications_user_unread ON notifications(user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_actor ON notifications(actor_user_id) WHERE actor_user_id IS NOT NULL;
CREATE INDEX notifications_read ON notifications(read_at) WHERE read_at IS NOT NULL;

CREATE TABLE change_logs (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  workspace_id TEXT REFERENCES workspaces (id),
  actor_user_id TEXT REFERENCES users (id),
  operator TEXT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  changes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(changes_json)),
  created_at TEXT NOT NULL,
  billing_account_id TEXT
);
CREATE INDEX change_logs_entity ON change_logs (entity_type, entity_id, created_at);
CREATE INDEX change_logs_organization ON change_logs (organization_id, created_at);
CREATE INDEX change_logs_workspace ON change_logs (workspace_id, created_at);
CREATE INDEX change_logs_actor_user ON change_logs (actor_user_id) WHERE actor_user_id IS NOT NULL;
CREATE INDEX change_logs_organization_history ON change_logs (organization_id, created_at, id)
  WHERE workspace_id IS NULL OR (entity_type = 'workspace' AND action IN ('create', 'close', 'reopen'));
CREATE INDEX change_logs_recent_activity ON change_logs (workspace_id, created_at, id)
  WHERE entity_type IN ('task', 'story', 'epic') AND action <> 'delete';

CREATE VIEW workspace_issue_rows AS
  SELECT 'epic' AS kind, id, workspace_id, created_at, issue_number FROM epics
  UNION ALL
  SELECT 'story', id, workspace_id, created_at, issue_number FROM stories
  UNION ALL
  SELECT 'task', id, workspace_id, created_at, issue_number FROM tasks;

CREATE TRIGGER task_dependencies_after_task_delete
AFTER UPDATE OF deleted_at ON tasks
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM task_dependencies
  WHERE workspace_id = NEW.workspace_id AND prerequisite_task_id = NEW.id;
  DELETE FROM task_dependencies
  WHERE workspace_id = NEW.workspace_id AND task_id = NEW.id;
END;

CREATE TRIGGER organizations_source_payload_disabled
AFTER UPDATE OF stores_source_payload ON organizations
WHEN OLD.stores_source_payload = 1 AND NEW.stores_source_payload = 0
BEGIN
  UPDATE organizations SET
    source_payload_generation = OLD.source_payload_generation + 1,
    source_payload_cleanup_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER workspaces_issue_prefix_immutable
BEFORE UPDATE OF issue_prefix ON workspaces
WHEN OLD.issue_prefix IS NOT NULL AND NEW.issue_prefix IS NOT OLD.issue_prefix
BEGIN
  SELECT RAISE(ABORT, 'workspaces.issue_prefix is immutable');
END;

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

CREATE TRIGGER kind_conversions_preserve_issue_number
AFTER INSERT ON kind_conversions
BEGIN
  INSERT INTO workspace_issue_rows (kind, id, workspace_id, issue_number)
  SELECT NEW.to_kind, NEW.to_id, NEW.workspace_id, issue_number
  FROM workspace_issue_rows
  WHERE workspace_id = NEW.workspace_id AND kind = NEW.from_kind AND id = NEW.from_id AND issue_number IS NOT NULL;
END;

-- 配下削除でストーリーごとにワークスペース全体を読む計画を避けるため、競合する索引の統計を採る（docs/data-model.md の「#406 の適用と旧版の実行計画」）
ANALYZE tasks_workspace_fk;
ANALYZE stories_workspace_fk;
