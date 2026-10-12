-- P2F-HEADLESS-WEB-READ-MODEL: authoritative SERVER_AGENT read model.
--
-- These tables are a READ MODEL only. The map-server Persistent Agent writes
-- them from authoritative rAthena state; the Web only reads them. They never
-- drive gameplay and are never read back by gameplay code.
--
-- Additive + idempotent (CREATE TABLE IF NOT EXISTS), applied after 006.
-- Inventory identity is the rAthena inventory array index while the entity is
-- resident, together with `inventory_generation` (monotonic per character,
-- bumped whenever the authoritative inventory contents change). No second
-- inventory id namespace (OpenKore binId/itemKey) is introduced here.

CREATE TABLE IF NOT EXISTS `persistent_agent_live_character` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `inventory_generation` bigint unsigned NOT NULL DEFAULT 0,
  `base_level` smallint unsigned NOT NULL DEFAULT 0,
  `job_level` smallint unsigned NOT NULL DEFAULT 0,
  `class_id` smallint unsigned NOT NULL DEFAULT 0,
  `base_exp` bigint unsigned NOT NULL DEFAULT 0,
  `job_exp` bigint unsigned NOT NULL DEFAULT 0,
  `str` smallint NOT NULL DEFAULT 0,
  `agi` smallint NOT NULL DEFAULT 0,
  `vit` smallint NOT NULL DEFAULT 0,
  `int` smallint NOT NULL DEFAULT 0,
  `dex` smallint NOT NULL DEFAULT 0,
  `luk` smallint NOT NULL DEFAULT 0,
  `status_point` int unsigned NOT NULL DEFAULT 0,
  `skill_point` int unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `persistent_agent_live_inventory` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `inventory_index` smallint unsigned NOT NULL,
  `inventory_generation` bigint unsigned NOT NULL DEFAULT 0,
  `item_id` int unsigned NOT NULL,
  `amount` int NOT NULL DEFAULT 0,
  `equip_mask` int unsigned NOT NULL DEFAULT 0,
  `identified` tinyint unsigned NOT NULL DEFAULT 0,
  `refine` tinyint unsigned NOT NULL DEFAULT 0,
  `card0` int unsigned NOT NULL DEFAULT 0,
  `card1` int unsigned NOT NULL DEFAULT 0,
  `card2` int unsigned NOT NULL DEFAULT 0,
  `card3` int unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`,`inventory_index`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `persistent_agent_live_skill` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `skill_id` smallint unsigned NOT NULL,
  `level` tinyint unsigned NOT NULL DEFAULT 0,
  `upgradable` tinyint unsigned NOT NULL DEFAULT 0,
  `handle` varchar(32) NOT NULL DEFAULT '',
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`,`skill_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `persistent_agent_live_entity` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `entity_kind` varchar(8) NOT NULL,
  `entity_id` int unsigned NOT NULL,
  `class_id` smallint unsigned NOT NULL DEFAULT 0,
  `x` smallint NOT NULL DEFAULT 0,
  `y` smallint NOT NULL DEFAULT 0,
  `hp` int unsigned NOT NULL DEFAULT 0,
  `max_hp` int unsigned NOT NULL DEFAULT 0,
  `name` varchar(64) NOT NULL DEFAULT '',
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`,`entity_kind`,`entity_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `persistent_agent_live_quest` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `quest_id` int NOT NULL,
  `state` int NOT NULL DEFAULT 0,
  `mob_id` int NOT NULL DEFAULT 0,
  `goal` int NOT NULL DEFAULT 0,
  `count1` int NOT NULL DEFAULT 0,
  `count2` int NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`,`quest_id`)
) ENGINE=InnoDB;
