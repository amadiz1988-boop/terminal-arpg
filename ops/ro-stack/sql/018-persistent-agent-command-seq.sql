-- G8L-211 P-ASYNC-Q (design v3.2 §2.8-2): send-order sequence for persistent_agent_command, plus the two
-- persistent_agent_state columns that N-POLICY / N-RELEASE need.
-- command_seq: AUTO_INCREMENT, assigned when the Dashboard's INSERT runs. The Dashboard sends one character's
-- commands one after another (its write queue), so for one character command_seq = send order. Native (#82,
-- N-STOPFIRST-a) picks up QUEUED commands ORDER BY command_seq when the column exists; it checks for the column
-- once when the map-server starts, so the order switches at the next map-server start after this migration.
-- Existing rows get numbers in primary-key order (random command_id); only rows still QUEUED during the migration
-- could be picked up in a different order, so run it in a quiet window.
-- supply_config_revision (N-POLICY) and control_authority (N-RELEASE): nothing reads or writes them yet.
-- Lock: adding an AUTO_INCREMENT column rebuilds the table and MariaDB refuses LOCK=NONE for it, so the command
-- table is read-only while it runs (INSERTs, including command accepts, wait; measured by
-- scripts/test-command-seq-migration.mjs). The state columns are INSTANT. Production lock_wait_timeout is 86400 s:
-- the SET below makes the DDL fail fast (ERROR 1205, table unchanged) when a transaction holds the table, instead of
-- queueing every accept behind it. apply-command-seq.mjs --lock-wait rewrites this value.
-- Idempotent (IF NOT EXISTS). Rollback: sql/rollback/018-persistent-agent-command-seq-rollback.sql
SET SESSION lock_wait_timeout=5;
ALTER TABLE `persistent_agent_state`
  ADD COLUMN IF NOT EXISTS `supply_config_revision` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `control_authority` VARCHAR(16) NOT NULL DEFAULT 'PLAYER_DIRECTED',
  ALGORITHM=INSTANT;
ALTER TABLE `persistent_agent_command`
  ADD COLUMN IF NOT EXISTS `command_seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ADD UNIQUE KEY IF NOT EXISTS `uk_agent_command_seq` (`command_seq`),
  ADD KEY IF NOT EXISTS `ix_agent_command_queued_seq` (`command_status`, `command_seq`),
  ALGORITHM=INPLACE, LOCK=SHARED;
