-- Persistent Life V1 foundation: durable session history + factual Event Ledger.
-- Additive only. Does not replace, copy or mutate any existing table.
-- Authority: rAthena / SERVER_AGENT remain the world authority; this schema is
-- factual memory only and never a controller or narrative source.

CREATE TABLE IF NOT EXISTS `persistent_life_session` (
  `session_id` char(36) NOT NULL,
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'ACTIVE',
  `started_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `ended_at` datetime(3) NULL,
  `start_map` varchar(32) NULL,
  `end_map` varchar(32) NULL,
  `event_count` int unsigned NOT NULL DEFAULT 0,
  `start_revision` bigint unsigned NULL,
  `end_revision` bigint unsigned NULL,
  `interrupted_reason` varchar(64) NULL,
  `seen_at` datetime(3) NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`session_id`),
  KEY `ix_persistent_life_session_char` (`char_id`,`started_at`),
  KEY `ix_persistent_life_session_status` (`status`,`char_id`),
  KEY `ix_persistent_life_session_unseen` (`char_id`,`status`,`seen_at`)
) ENGINE=InnoDB;

-- Idempotency boundary (V1): the pair (`session_id`,`sequence`) is the
-- deterministic source-event identity. One PA runtime epoch emits each
-- authoritative transition exactly once and advances `sequence` monotonically.
-- `INSERT IGNORE` makes a replayed write idempotent. Cross-epoch replay is not
-- deduplicated; a new epoch starts a new session instead.
CREATE TABLE IF NOT EXISTS `persistent_life_event` (
  `event_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `session_id` char(36) NOT NULL,
  `sequence` int unsigned NOT NULL,
  `char_id` int unsigned NOT NULL,
  `occurred_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `event_type` varchar(32) NOT NULL,
  `map` varchar(32) NULL,
  `facts` longtext NULL,
  `importance` tinyint unsigned NOT NULL DEFAULT 0,
  `source` varchar(48) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`event_id`),
  UNIQUE KEY `uq_persistent_life_event_identity` (`session_id`,`sequence`),
  KEY `ix_persistent_life_event_char` (`char_id`,`occurred_at`),
  KEY `ix_persistent_life_event_type` (`event_type`,`occurred_at`)
) ENGINE=InnoDB;

-- Backfill: any session left ACTIVE by an unclean shutdown is INTERRUPTED, so a
-- player API never presents an abandoned session as if it were still running.
UPDATE `persistent_life_session`
  SET `status`='INTERRUPTED',
      `ended_at`=COALESCE(`ended_at`,`updated_at`),
      `interrupted_reason`=COALESCE(`interrupted_reason`,'SERVER_RESTART')
  WHERE `status`='ACTIVE';
