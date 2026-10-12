CREATE TABLE IF NOT EXISTS `persistent_agent_state` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `agent_enabled` tinyint unsigned NOT NULL DEFAULT 0,
  `control_owner` varchar(24) NOT NULL DEFAULT 'OPENKORE',
  `ownership_state` varchar(24) NOT NULL DEFAULT 'OPENKORE',
  `agent_mode` varchar(24) NOT NULL DEFAULT 'PERSISTENT_IDLE',
  `task_type` varchar(24) NULL,
  `task_id` bigint unsigned NULL,
  `task_phase` varchar(32) NULL,
  `target_map` varchar(32) NULL,
  `target_rules` longtext NULL,
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `state_version` smallint unsigned NOT NULL DEFAULT 2,
  `last_command_id` char(36) NULL,
  `last_error_code` varchar(64) NULL,
  `runtime_instance_id` char(36) NULL,
  `runtime_state` varchar(24) NOT NULL DEFAULT 'INACTIVE',
  `clean_shutdown_at` datetime(3) NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`),
  UNIQUE KEY `uq_persistent_agent_account` (`account_id`),
  KEY `ix_persistent_agent_boot` (`agent_enabled`, `control_owner`, `ownership_state`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `persistent_agent_command` (
  `command_id` char(36) NOT NULL,
  `char_id` int unsigned NOT NULL,
  `action` varchar(24) NOT NULL,
  `payload` longtext NOT NULL,
  `payload_hash` char(64) NOT NULL,
  `expected_revision` bigint unsigned NOT NULL,
  `command_status` varchar(16) NOT NULL,
  `reason_code` varchar(64) NULL,
  `resulting_revision` bigint unsigned NULL,
  `requested_at` datetime(3) NOT NULL,
  `accepted_at` datetime(3) NULL,
  `confirmed_at` datetime(3) NULL,
  PRIMARY KEY (`command_id`),
  KEY `ix_agent_command_pending` (`char_id`, `command_status`, `requested_at`)
) ENGINE=InnoDB;

