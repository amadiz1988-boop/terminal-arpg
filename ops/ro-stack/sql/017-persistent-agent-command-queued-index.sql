-- G8L-211 N5-0: persistent_agent_command queued-command index.
-- Native process_commands polls with
--   SELECT ... FROM persistent_agent_command WHERE command_status='QUEUED'
--   AND action IN (...) ORDER BY requested_at, command_id LIMIT 32
-- every tick. Both existing secondary indexes start with char_id, so the poll
-- scans the whole table (~230k rows, 160-173 ms on Production). This index leads
-- with command_status and carries the ORDER BY columns, so the poll reads only
-- the QUEUED rows, already ordered. No Native or Dashboard change is needed.
-- Additive, idempotent (IF NOT EXISTS), online (INPLACE, no table lock).
-- Rollback: sql/rollback/017-persistent-agent-command-queued-index-rollback.sql
ALTER TABLE `persistent_agent_command`
  ADD KEY IF NOT EXISTS `ix_agent_command_queued` (`command_status`, `requested_at`, `command_id`),
  ALGORITHM=INPLACE, LOCK=NONE;
