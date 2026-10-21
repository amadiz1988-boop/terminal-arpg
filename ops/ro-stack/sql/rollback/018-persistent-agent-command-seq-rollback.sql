-- G8L-211 P-ASYNC-Q rollback: remove command_seq and its keys, supply_config_revision and control_authority.
-- Rows are untouched. ORDER MATTERS: a map-server that started with command_seq present selects and orders by it on
-- every pickup, so stop the map-server first, run this, then start it (it then falls back to requested_at,command_id).
-- Do not run it while N-POLICY / N-RELEASE are deployed (they write the state columns).
-- Fail fast instead of queueing behind an open transaction (Production lock_wait_timeout is 86400 s).
SET SESSION lock_wait_timeout=5;
ALTER TABLE `persistent_agent_command`
  DROP KEY IF EXISTS `ix_agent_command_queued_seq`,
  DROP KEY IF EXISTS `uk_agent_command_seq`,
  DROP COLUMN IF EXISTS `command_seq`,
  ALGORITHM=INPLACE, LOCK=SHARED;
ALTER TABLE `persistent_agent_state`
  DROP COLUMN IF EXISTS `supply_config_revision`,
  DROP COLUMN IF EXISTS `control_authority`;
