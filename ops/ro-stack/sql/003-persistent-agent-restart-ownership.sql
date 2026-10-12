ALTER TABLE `persistent_agent_state`
  ADD COLUMN IF NOT EXISTS `runtime_instance_id` char(36) NULL AFTER `last_error_code`,
  ADD COLUMN IF NOT EXISTS `runtime_state` varchar(24) NOT NULL DEFAULT 'INACTIVE' AFTER `runtime_instance_id`,
  ADD COLUMN IF NOT EXISTS `clean_shutdown_at` datetime(3) NULL AFTER `runtime_state`;

UPDATE `persistent_agent_state`
SET `state_version`=2,
    `runtime_instance_id`=NULL,
    `runtime_state`='INACTIVE',
    `clean_shutdown_at`=NULL
WHERE `state_version`<2;

ALTER TABLE `persistent_agent_state`
  MODIFY COLUMN `state_version` smallint unsigned NOT NULL DEFAULT 2;

