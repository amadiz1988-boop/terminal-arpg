-- Life Director V1 state and decision records. Source-only; apply through the
-- governed release. Decision state only: no world truth lives here.

-- Kill switch and shared LLM usage. Without the row, or with enabled=0, the
-- worker writes nothing (fail closed). Enabling is an explicit admin action.
CREATE TABLE IF NOT EXISTS `life_director_control` (
  `id` TINYINT UNSIGNED NOT NULL,
  `enabled` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `usage_json` LONGTEXT NOT NULL DEFAULT '{"calls":[]}' CHECK (JSON_VALID(`usage_json`)),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Characters the Director may run. A resident also needs a
-- persistent_agent_control_authority row with WORLD_OWNED or AUTONOMOUS;
-- this table alone grants nothing. profile_json holds farm rules and home
-- town until the shared canonical farm rules module (G8L-79) replaces them.
CREATE TABLE IF NOT EXISTS `life_director_resident` (
  `char_id` INT UNSIGNED NOT NULL,
  `enabled` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `profile_json` LONGTEXT NOT NULL CHECK (JSON_VALID(`profile_json`)),
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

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
-- Intent panel (G8L-85): the character's plan, thoughts and mood as text.
-- Written by Life Director only; Player Web reads kind, text and time.
-- source_reason is for debugging and never returned to Player Web.
CREATE TABLE IF NOT EXISTS `life_director_thought` (
  `thought_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `char_id` INT UNSIGNED NOT NULL,
  `occurred_at` DATETIME(3) NOT NULL,
  `kind` VARCHAR(8) NOT NULL,
  `text` VARCHAR(160) NOT NULL,
  `source_reason` VARCHAR(64) NOT NULL DEFAULT '',
  PRIMARY KEY (`thought_id`),
  KEY `thought_owner` (`char_id`,`thought_id`)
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
