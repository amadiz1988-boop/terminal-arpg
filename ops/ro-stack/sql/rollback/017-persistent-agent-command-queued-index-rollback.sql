-- G8L-211 N5-0 rollback: remove the queued-command index. Idempotent, online.
-- Rows are untouched; the poll goes back to a full scan (slower, still correct).
ALTER TABLE `persistent_agent_command`
  DROP KEY IF EXISTS `ix_agent_command_queued`,
  ALGORITHM=INPLACE, LOCK=NONE;
