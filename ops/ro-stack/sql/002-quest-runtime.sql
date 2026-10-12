CREATE TABLE IF NOT EXISTS `web_quest_runtime` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `state_json` longtext NOT NULL,
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `state_version` smallint unsigned NOT NULL DEFAULT 2,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`),
  UNIQUE KEY `uq_web_quest_runtime_account` (`account_id`),
  KEY `ix_web_quest_runtime_updated` (`updated_at`)
) ENGINE=InnoDB;

ALTER TABLE `web_quest_runtime`
  MODIFY `state_version` smallint unsigned NOT NULL DEFAULT 2;

CREATE TABLE IF NOT EXISTS `web_quest_commit` (
  `idempotency_key` varchar(128) NOT NULL,
  `char_id` int unsigned NOT NULL,
  `commit_type` varchar(32) NOT NULL,
  `payload_hash` char(64) NOT NULL,
  `expected_revision` bigint unsigned NOT NULL,
  `commit_status` varchar(16) NOT NULL,
  `claim_token` char(36) NULL,
  `result_json` longtext NULL,
  `error_code` varchar(64) NULL,
  `requested_at` datetime(3) NOT NULL,
  `started_at` datetime(3) NULL,
  `completed_at` datetime(3) NULL,
  PRIMARY KEY (`idempotency_key`, `char_id`),
  KEY `ix_web_quest_commit_status` (`char_id`, `commit_status`, `requested_at`)
) ENGINE=InnoDB;
