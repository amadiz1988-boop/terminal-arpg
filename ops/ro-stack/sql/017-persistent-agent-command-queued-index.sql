-- G8L-211 N5-0: persistent_agent_command queued-command index.
-- Native process_commands polls with
--   SELECT ... FROM persistent_agent_command WHERE command_status='QUEUED'
--   AND action IN (...) ORDER BY requested_at, command_id LIMIT 32
-- every tick. Both existing secondary indexes start with char_id, so the poll
-- scans the whole table (~230k rows, 160-173 ms on Production). This index leads
-- with command_status and carries the ORDER BY columns, so the poll reads only
-- the QUEUED rows, already ordered. No Native or Dashboard change is needed.
-- Additive, idempotent (IF NOT EXISTS), online (INPLACE, no table lock).
-- The DDL still needs a short exclusive metadata lock at start and end, and Production lock_wait_timeout is 86400 s:
-- the SET below makes it fail fast (ERROR 1205, table unchanged) when a transaction holds the table, instead of
-- queueing every poll and insert behind it for hours. apply-command-queued-index.mjs --lock-wait rewrites this value.
-- KRM history rollback: this index makes KRM classifySchema report sql-4 AMBIGUOUS; run the rollback first.
-- Rollback: sql/rollback/017-persistent-agent-command-queued-index-rollback.sql
SET SESSION lock_wait_timeout=5;
ALTER TABLE `persistent_agent_command`
  ADD KEY IF NOT EXISTS `ix_agent_command_queued` (`command_status`, `requested_at`, `command_id`),
  ALGORITHM=INPLACE, LOCK=NONE;
