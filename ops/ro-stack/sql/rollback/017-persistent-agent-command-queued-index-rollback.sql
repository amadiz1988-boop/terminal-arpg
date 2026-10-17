-- G8L-211 N5-0 rollback: remove the queued-command index. Idempotent, online.
-- Rows are untouched; the poll goes back to a full scan (slower, still correct).
-- Fail fast instead of queueing behind an open transaction (Production lock_wait_timeout is 86400 s).
SET SESSION lock_wait_timeout=5;
ALTER TABLE `persistent_agent_command`
  DROP KEY IF EXISTS `ix_agent_command_queued`,
  ALGORITHM=INPLACE, LOCK=NONE;
