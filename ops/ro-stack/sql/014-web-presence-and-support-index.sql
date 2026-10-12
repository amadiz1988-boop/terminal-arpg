-- G8L-76 PROJECT_SCHEMA_RESTORE_V1, 2026-09-29.
-- The current Dashboard writes web_account_activity presence columns
-- (last_web_activity_at, last_presence_state, presence_updated_at) and filters
-- web_sessions by effective_char_id, but the DDL that created them was dropped
-- from dashboard.mjs after 044e38d7 (presence) and fb306008 (index). Production
-- already has them; a fresh database did not. Statements below are copied from
-- those commits. The CREATE TABLE statements mirror dashboard.mjs so this file
-- runs in any order relative to Dashboard startup. Additive and idempotent.
CREATE TABLE IF NOT EXISTS web_account_activity (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  last_web_login_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  INDEX last_login_idx (last_web_login_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
ALTER TABLE web_account_activity
  ADD COLUMN IF NOT EXISTS last_web_activity_at BIGINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_presence_state VARCHAR(16) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS presence_updated_at BIGINT UNSIGNED NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  INDEX account_idx (account_id), INDEX expiry_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
ALTER TABLE web_sessions
  ADD COLUMN IF NOT EXISTS effective_char_id INT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS effective_char_idx (effective_char_id);
