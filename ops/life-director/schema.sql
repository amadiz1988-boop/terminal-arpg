-- Life Director V1 state and decision records. Source-only; apply through the
-- governed release. Decision state only: no world truth lives here.
CREATE TABLE IF NOT EXISTS `life_director_state` (
  `char_id` INT UNSIGNED NOT NULL,
  `account_id` INT UNSIGNED NOT NULL,
  `state_json` LONGTEXT NOT NULL CHECK (JSON_VALID(`state_json`)),
  `revision` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `life_director_decision` (
  `decision_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `char_id` INT UNSIGNED NOT NULL,
  `authority_epoch` BIGINT UNSIGNED NOT NULL,
  `outcome` VARCHAR(16) NOT NULL,
  `goal` VARCHAR(16) NULL,
  `reason_codes` VARCHAR(512) NOT NULL,
  `command_id` VARCHAR(64) NULL,
  `command_action` VARCHAR(48) NULL,
  `reply_source` VARCHAR(16) NULL,
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`decision_id`),
  KEY `decision_owner` (`char_id`,`decision_id`),
  KEY `decision_age` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Daily reflection (decision C): one narrated or factual diary per resident
-- per game day, with the facts it was checked against and tomorrow's plan
-- (intent). Hidden parameters (temperament, mood) are never stored here.
CREATE TABLE IF NOT EXISTS `life_director_diary` (
  `char_id` INT UNSIGNED NOT NULL,
  `game_day` INT UNSIGNED NOT NULL,
  `diary_text` VARCHAR(400) NOT NULL,
  `diary_source` VARCHAR(16) NOT NULL,
  `cited_fact_ids` VARCHAR(255) NOT NULL,
  `facts_json` LONGTEXT NOT NULL CHECK (JSON_VALID(`facts_json`)),
  `plan_json` LONGTEXT NOT NULL CHECK (JSON_VALID(`plan_json`)),
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`char_id`,`game_day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
