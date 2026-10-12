CREATE TABLE IF NOT EXISTS `persistent_agent_rollout_policy` (
  `policy_id` tinyint unsigned NOT NULL,
  `global_enabled` tinyint unsigned NOT NULL DEFAULT 0,
  `eden_course_a_enabled` tinyint unsigned NOT NULL DEFAULT 0,
  `eden_haunted_cave_enabled` tinyint unsigned NOT NULL DEFAULT 0,
  `emergency_disabled` tinyint unsigned NOT NULL DEFAULT 0,
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`policy_id`),
  CONSTRAINT `ck_persistent_agent_rollout_singleton` CHECK (`policy_id` = 1)
) ENGINE=InnoDB;

ALTER TABLE `persistent_agent_rollout_policy`
  ADD COLUMN IF NOT EXISTS `eden_haunted_cave_enabled` tinyint unsigned NOT NULL DEFAULT 0
  AFTER `eden_course_a_enabled`;

INSERT IGNORE INTO `persistent_agent_rollout_policy`
  (`policy_id`,`global_enabled`,`eden_course_a_enabled`,`eden_haunted_cave_enabled`,`emergency_disabled`,`revision`)
VALUES (1,0,0,0,0,0);

CREATE TABLE IF NOT EXISTS `persistent_agent_rollout_allowlist` (
  `allowlist_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int unsigned NOT NULL DEFAULT 0,
  `char_id` int unsigned NOT NULL DEFAULT 0,
  `course_key` varchar(64) NOT NULL DEFAULT 'eden_course_a_v1',
  `enabled` tinyint unsigned NOT NULL DEFAULT 1,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`allowlist_id`),
  UNIQUE KEY `uq_persistent_agent_rollout_identity` (`account_id`,`char_id`,`course_key`),
  KEY `ix_persistent_agent_rollout_account` (`account_id`,`course_key`,`enabled`),
  KEY `ix_persistent_agent_rollout_char` (`char_id`,`course_key`,`enabled`),
  CONSTRAINT `ck_persistent_agent_rollout_identity` CHECK (`account_id` > 0 OR `char_id` > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `persistent_agent_rollout_event` (
  `event_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int unsigned NOT NULL DEFAULT 0,
  `char_id` int unsigned NOT NULL DEFAULT 0,
  `event_type` varchar(48) NOT NULL,
  `error_code` varchar(64) NULL,
  `command_id` char(36) NULL,
  `duration_ms` bigint unsigned NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`event_id`),
  KEY `ix_persistent_agent_rollout_event_type` (`event_type`,`created_at`),
  KEY `ix_persistent_agent_rollout_event_char` (`char_id`,`created_at`)
) ENGINE=InnoDB;
