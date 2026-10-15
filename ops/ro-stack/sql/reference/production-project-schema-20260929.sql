-- Source target updated for G8L-105 MONSTER_ZENY enum; no fresh Production capture or ALTER execution.
/*M!999999\- enable the sandbox mode */ 

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `account_external_identity` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int(10) unsigned NOT NULL,
  `provider` varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `provider_user_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `display_name` varchar(128) NOT NULL,
  `avatar_url` varchar(512) DEFAULT NULL,
  `linked_at` bigint(20) unsigned NOT NULL,
  `last_login_at` bigint(20) unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_external_provider_user` (`provider`,`provider_user_id`),
  UNIQUE KEY `uq_external_account_provider` (`account_id`,`provider`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `character_meta` (
  `char_id` int(10) unsigned NOT NULL,
  `character_origin` enum('PLAYER','ADMIN','SYSTEM','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  `character_role` enum('PRODUCTION','CANARY','TEST','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  `updated_at` bigint(20) unsigned NOT NULL,
  `updated_by` bigint(20) unsigned DEFAULT NULL,
  PRIMARY KEY (`char_id`),
  KEY `character_meta_origin` (`character_origin`),
  KEY `character_meta_role` (`character_role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `character_meta_audit` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `char_id` int(10) unsigned NOT NULL,
  `field` enum('character_origin','character_role') NOT NULL,
  `old_value` varchar(32) DEFAULT NULL,
  `new_value` varchar(32) NOT NULL,
  `changed_at` bigint(20) unsigned NOT NULL,
  `changed_by` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`id`),
  KEY `character_meta_audit_char` (`char_id`,`changed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_combat_event` (
  `cursor` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `event_id` varchar(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `runtime_instance_id` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `producer_sequence` bigint(20) unsigned NOT NULL,
  `execution_epoch` bigint(20) unsigned NOT NULL,
  `occurred_at` datetime(3) NOT NULL,
  `event_type` enum('COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY') NOT NULL,
  `map` varchar(31) NOT NULL,
  `source` varchar(48) NOT NULL,
  `is_test` tinyint(3) unsigned NOT NULL,
  `facts` longtext NOT NULL CHECK (json_valid(`facts`) and octet_length(`facts`) <= 4096),
  PRIMARY KEY (`cursor`),
  UNIQUE KEY `combat_event_id` (`event_id`),
  KEY `combat_owner_cursor` (`account_id`,`char_id`,`cursor`),
  KEY `combat_age` (`occurred_at`,`cursor`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_command` (
  `command_id` char(36) NOT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `action` varchar(48) NOT NULL,
  `payload` longtext NOT NULL,
  `payload_hash` char(64) NOT NULL,
  `expected_revision` bigint(20) unsigned NOT NULL,
  `command_status` varchar(16) NOT NULL,
  `reason_code` varchar(64) DEFAULT NULL,
  `resulting_revision` bigint(20) unsigned DEFAULT NULL,
  `requested_at` datetime(3) NOT NULL,
  `accepted_at` datetime(3) DEFAULT NULL,
  `confirmed_at` datetime(3) DEFAULT NULL,
  `result_json` longtext DEFAULT NULL,
  PRIMARY KEY (`command_id`),
  KEY `ix_agent_command_pending` (`char_id`,`command_status`,`requested_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_character` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `inventory_generation` bigint(20) unsigned NOT NULL DEFAULT 0,
  `base_level` smallint(5) unsigned NOT NULL DEFAULT 0,
  `job_level` smallint(5) unsigned NOT NULL DEFAULT 0,
  `class_id` smallint(5) unsigned NOT NULL DEFAULT 0,
  `base_exp` bigint(20) unsigned NOT NULL DEFAULT 0,
  `job_exp` bigint(20) unsigned NOT NULL DEFAULT 0,
  `str` smallint(6) NOT NULL DEFAULT 0,
  `agi` smallint(6) NOT NULL DEFAULT 0,
  `vit` smallint(6) NOT NULL DEFAULT 0,
  `int` smallint(6) NOT NULL DEFAULT 0,
  `dex` smallint(6) NOT NULL DEFAULT 0,
  `luk` smallint(6) NOT NULL DEFAULT 0,
  `status_point` int(10) unsigned NOT NULL DEFAULT 0,
  `skill_point` int(10) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_dialog` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `active` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `npc_id` int(11) NOT NULL DEFAULT 0,
  `npc_name` varchar(64) NOT NULL DEFAULT '',
  `npc_map` varchar(32) NOT NULL DEFAULT '',
  `phase` varchar(32) NOT NULL DEFAULT 'NONE',
  `message` text DEFAULT NULL,
  `menu_options` text DEFAULT NULL,
  `menu_count` int(11) NOT NULL DEFAULT 0,
  `can_next` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `can_close` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `waiting_for_input` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_entity` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `entity_kind` varchar(8) NOT NULL,
  `entity_id` int(10) unsigned NOT NULL,
  `class_id` smallint(5) unsigned NOT NULL DEFAULT 0,
  `x` smallint(6) NOT NULL DEFAULT 0,
  `y` smallint(6) NOT NULL DEFAULT 0,
  `hp` int(10) unsigned NOT NULL DEFAULT 0,
  `max_hp` int(10) unsigned NOT NULL DEFAULT 0,
  `name` varchar(64) NOT NULL DEFAULT '',
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`,`entity_kind`,`entity_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_inventory` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `inventory_index` smallint(5) unsigned NOT NULL,
  `inventory_generation` bigint(20) unsigned NOT NULL DEFAULT 0,
  `item_id` int(10) unsigned NOT NULL,
  `amount` int(11) NOT NULL DEFAULT 0,
  `equip_mask` int(10) unsigned NOT NULL DEFAULT 0,
  `identified` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `refine` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `card0` int(10) unsigned NOT NULL DEFAULT 0,
  `card1` int(10) unsigned NOT NULL DEFAULT 0,
  `card2` int(10) unsigned NOT NULL DEFAULT 0,
  `card3` int(10) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `identity_json` longtext DEFAULT NULL,
  PRIMARY KEY (`char_id`,`inventory_index`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_quest` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `quest_id` int(11) NOT NULL,
  `state` int(11) NOT NULL DEFAULT 0,
  `mob_id` int(11) NOT NULL DEFAULT 0,
  `goal` int(11) NOT NULL DEFAULT 0,
  `count1` int(11) NOT NULL DEFAULT 0,
  `count2` int(11) NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`,`quest_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_quest_sequence` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `sequence_id` varchar(64) NOT NULL,
  `root_step_index` int(10) unsigned NOT NULL DEFAULT 0,
  `step_index` int(10) unsigned NOT NULL DEFAULT 0,
  `frame_depth` int(10) unsigned NOT NULL DEFAULT 0,
  `status` varchar(24) NOT NULL,
  `blocked_reason` varchar(64) NOT NULL DEFAULT '',
  `checkpoint_at` bigint(20) unsigned NOT NULL DEFAULT 0,
  `last_transition_at` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_refine` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL,
  `inventory_generation` bigint(20) unsigned NOT NULL,
  `catalog_json` longtext NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_shop` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL,
  `inventory_generation` bigint(20) unsigned NOT NULL,
  `catalog_json` longtext NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_skill` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `skill_id` smallint(5) unsigned NOT NULL,
  `level` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `upgradable` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `handle` varchar(32) NOT NULL DEFAULT '',
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`,`skill_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_status` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `resident` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `hp` int(10) unsigned NOT NULL DEFAULT 0,
  `max_hp` int(10) unsigned NOT NULL DEFAULT 0,
  `sp` int(10) unsigned NOT NULL DEFAULT 0,
  `max_sp` int(10) unsigned NOT NULL DEFAULT 0,
  `zeny` int(11) NOT NULL DEFAULT 0,
  `map` varchar(32) DEFAULT NULL,
  `x` smallint(6) NOT NULL DEFAULT 0,
  `y` smallint(6) NOT NULL DEFAULT 0,
  `runtime_phase` varchar(64) NOT NULL DEFAULT 'IDLE',
  `supply_item_id` int(10) unsigned NOT NULL DEFAULT 0,
  `supply_item_amount` int(10) unsigned NOT NULL DEFAULT 0,
  `control_owner` varchar(24) DEFAULT NULL,
  `ownership_state` varchar(24) DEFAULT NULL,
  `runtime_state` varchar(24) DEFAULT NULL,
  `agent_mode` varchar(24) DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `inventory_slots` int(10) unsigned DEFAULT NULL,
  `inventory_max_slots` int(10) unsigned DEFAULT NULL,
  `weight` int(10) unsigned DEFAULT NULL,
  `max_weight` int(10) unsigned DEFAULT NULL,
  `supply_required` tinyint(1) DEFAULT NULL,
  `supply_reason` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_live_storage` (
  `account_id` int(10) unsigned NOT NULL,
  `stor_id` tinyint(3) unsigned NOT NULL,
  `storage_generation` bigint(20) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL,
  `capacity` smallint(5) unsigned NOT NULL,
  `used_slots` smallint(5) unsigned NOT NULL,
  `available` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `snapshot_json` longtext NOT NULL,
  `active_command_id` varchar(128) DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL,
  PRIMARY KEY (`account_id`,`stor_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_quest_checkpoint` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `task_id` bigint(20) unsigned NOT NULL DEFAULT 0,
  `sequence_id` varchar(64) NOT NULL,
  `status` varchar(24) NOT NULL,
  `blocked_reason` varchar(64) NOT NULL DEFAULT '',
  `checkpoint_json` longtext NOT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`),
  KEY `ix_pa_quest_checkpoint_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_rollout_allowlist` (
  `allowlist_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int(10) unsigned NOT NULL DEFAULT 0,
  `char_id` int(10) unsigned NOT NULL DEFAULT 0,
  `course_key` varchar(64) NOT NULL DEFAULT 'eden_course_a_v1',
  `enabled` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`allowlist_id`),
  UNIQUE KEY `uq_persistent_agent_rollout_identity` (`account_id`,`char_id`,`course_key`),
  KEY `ix_persistent_agent_rollout_account` (`account_id`,`course_key`,`enabled`),
  KEY `ix_persistent_agent_rollout_char` (`char_id`,`course_key`,`enabled`),
  CONSTRAINT `ck_persistent_agent_rollout_identity` CHECK (`account_id` > 0 or `char_id` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_rollout_event` (
  `event_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int(10) unsigned NOT NULL DEFAULT 0,
  `char_id` int(10) unsigned NOT NULL DEFAULT 0,
  `event_type` varchar(48) NOT NULL,
  `error_code` varchar(64) DEFAULT NULL,
  `command_id` char(36) DEFAULT NULL,
  `duration_ms` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`event_id`),
  KEY `ix_persistent_agent_rollout_event_type` (`event_type`,`created_at`),
  KEY `ix_persistent_agent_rollout_event_char` (`char_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_rollout_policy` (
  `policy_id` tinyint(3) unsigned NOT NULL,
  `global_enabled` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `eden_course_a_enabled` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `emergency_disabled` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`policy_id`),
  CONSTRAINT `ck_persistent_agent_rollout_singleton` CHECK (`policy_id` = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_service_config` (
  `config_id` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `reset_npc` varchar(64) NOT NULL DEFAULT '',
  `reset_npc_map` varchar(32) NOT NULL DEFAULT '',
  `reset_stat_cost` int(10) unsigned NOT NULL DEFAULT 0,
  `reset_cost_currency` varchar(16) NOT NULL DEFAULT 'zeny',
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`config_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_agent_state` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `agent_enabled` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `control_owner` varchar(24) NOT NULL DEFAULT 'OPENKORE',
  `ownership_state` varchar(24) NOT NULL DEFAULT 'OPENKORE',
  `agent_mode` varchar(24) NOT NULL DEFAULT 'PERSISTENT_IDLE',
  `task_type` varchar(24) DEFAULT NULL,
  `task_id` bigint(20) unsigned DEFAULT NULL,
  `task_phase` varchar(32) DEFAULT NULL,
  `target_map` varchar(32) DEFAULT NULL,
  `target_rules` longtext DEFAULT NULL,
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `state_version` smallint(5) unsigned NOT NULL DEFAULT 2,
  `last_command_id` char(36) DEFAULT NULL,
  `last_error_code` varchar(64) DEFAULT NULL,
  `runtime_instance_id` char(36) DEFAULT NULL,
  `runtime_state` varchar(24) NOT NULL DEFAULT 'INACTIVE',
  `clean_shutdown_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`),
  UNIQUE KEY `uq_persistent_agent_account` (`account_id`),
  KEY `ix_persistent_agent_boot` (`agent_enabled`,`control_owner`,`ownership_state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_life_event` (
  `event_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `session_id` char(36) NOT NULL,
  `sequence` int(10) unsigned NOT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `occurred_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `event_type` varchar(32) NOT NULL,
  `map` varchar(32) DEFAULT NULL,
  `facts` longtext DEFAULT NULL,
  `importance` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `source` varchar(48) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`event_id`),
  UNIQUE KEY `uq_persistent_life_event_identity` (`session_id`,`sequence`),
  KEY `ix_persistent_life_event_char` (`char_id`,`occurred_at`),
  KEY `ix_persistent_life_event_type` (`event_type`,`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `persistent_life_session` (
  `session_id` char(36) NOT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'ACTIVE',
  `started_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `ended_at` datetime(3) DEFAULT NULL,
  `start_map` varchar(32) DEFAULT NULL,
  `end_map` varchar(32) DEFAULT NULL,
  `event_count` int(10) unsigned NOT NULL DEFAULT 0,
  `start_revision` bigint(20) unsigned DEFAULT NULL,
  `end_revision` bigint(20) unsigned DEFAULT NULL,
  `interrupted_reason` varchar(64) DEFAULT NULL,
  `seen_at` datetime(3) DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`session_id`),
  KEY `ix_persistent_life_session_char` (`char_id`,`started_at`),
  KEY `ix_persistent_life_session_status` (`status`,`char_id`),
  KEY `ix_persistent_life_session_unseen` (`char_id`,`status`,`seen_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_accounts` (
  `account_id` int(10) unsigned NOT NULL,
  `password_salt` char(32) NOT NULL,
  `password_hash` char(128) NOT NULL,
  `migrated_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_account_activity` (
  `account_id` int(10) unsigned NOT NULL,
  `last_web_login_at` bigint(20) unsigned NOT NULL,
  `updated_at` bigint(20) unsigned NOT NULL,
  `last_web_activity_at` bigint(20) unsigned NOT NULL DEFAULT 0,
  `last_presence_state` varchar(16) NOT NULL DEFAULT '',
  `presence_updated_at` bigint(20) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY (`account_id`),
  KEY `last_login_idx` (`last_web_login_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_account_flags` (
  `account_id` int(10) unsigned NOT NULL,
  `is_test` tinyint(1) unsigned NOT NULL DEFAULT 0,
  `updated_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_account_roles` (
  `account_id` bigint(20) unsigned NOT NULL,
  `account_role` enum('PLAYER','ADMIN') NOT NULL DEFAULT 'PLAYER',
  `updated_at` bigint(20) unsigned NOT NULL,
  `updated_by` varchar(64) NOT NULL DEFAULT 'system',
  PRIMARY KEY (`account_id`),
  KEY `web_account_roles_role` (`account_role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_admin_quarantine_recovery_events` (
  `event_id` char(36) NOT NULL,
  `actor_admin_id` varchar(128) DEFAULT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `command_id` char(36) DEFAULT NULL,
  `action` varchar(48) NOT NULL,
  `result` varchar(64) NOT NULL,
  `before_state_json` longtext DEFAULT NULL,
  `after_state_json` longtext DEFAULT NULL,
  `occurred_at` bigint(20) unsigned NOT NULL,
  `source` varchar(32) NOT NULL DEFAULT 'ADMIN_BROWSER',
  `request_id` char(36) DEFAULT NULL,
  PRIMARY KEY (`event_id`),
  KEY `recovery_char_time_idx` (`char_id`,`occurred_at`),
  KEY `recovery_command_idx` (`command_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_admin_sessions` (
  `session_hash` char(64) NOT NULL,
  `session_id` char(36) NOT NULL,
  `actor_admin_id` varchar(128) NOT NULL,
  `auth_method` varchar(48) NOT NULL,
  `created_from` varchar(64) NOT NULL,
  `created_at` bigint(20) unsigned NOT NULL,
  `expires_at` bigint(20) unsigned NOT NULL,
  `revoked_at` bigint(20) unsigned DEFAULT NULL,
  PRIMARY KEY (`session_hash`),
  UNIQUE KEY `session_id` (`session_id`),
  KEY `admin_session_actor_idx` (`actor_admin_id`),
  KEY `admin_session_expiry_idx` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_automation` (
  `account_id` int(10) unsigned NOT NULL,
  `desired_running` tinyint(1) unsigned NOT NULL DEFAULT 0,
  `updated_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`account_id`),
  KEY `desired_idx` (`desired_running`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_character_grants` (
  `char_id` int(10) unsigned NOT NULL,
  `grant_key` varchar(64) NOT NULL,
  `granted_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`char_id`,`grant_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_oauth_state` (
  `state_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `browser_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `session_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `provider` varchar(32) NOT NULL,
  `intent` enum('LOGIN','LINK') NOT NULL,
  `account_id` int(10) unsigned DEFAULT NULL,
  `redirect_uri` varchar(512) NOT NULL,
  `created_at` bigint(20) unsigned NOT NULL,
  `expires_at` bigint(20) unsigned NOT NULL,
  `consumed_at` bigint(20) unsigned DEFAULT NULL,
  PRIMARY KEY (`state_hash`),
  KEY `ix_oauth_state_expiry` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_preferences` (
  `account_id` int(10) unsigned NOT NULL,
  `music_enabled` tinyint(1) unsigned NOT NULL DEFAULT 1,
  `sound_enabled` tinyint(1) unsigned NOT NULL DEFAULT 1,
  `music_volume` tinyint(3) unsigned NOT NULL DEFAULT 40,
  `sound_volume` tinyint(3) unsigned NOT NULL DEFAULT 70,
  `damage_floats_enabled` tinyint(1) unsigned NOT NULL DEFAULT 1,
  `damage_float_size` tinyint(3) unsigned NOT NULL DEFAULT 14,
  `damage_float_scale` smallint(5) unsigned NOT NULL DEFAULT 500,
  `damage_float_opacity` tinyint(3) unsigned NOT NULL DEFAULT 100,
  `damage_float_weight` smallint(5) unsigned NOT NULL DEFAULT 800,
  `damage_float_font` varchar(16) NOT NULL DEFAULT 'classic',
  `damage_float_position_x` tinyint(3) unsigned NOT NULL DEFAULT 72,
  `damage_float_position_y` tinyint(3) unsigned NOT NULL DEFAULT 72,
  `damage_float_arc` smallint(5) unsigned NOT NULL DEFAULT 100,
  `pet_companion_enabled` tinyint(1) unsigned NOT NULL DEFAULT 1,
  `pet_companion_species` varchar(32) NOT NULL DEFAULT 'bulbasaur',
  `pet_companion_size` smallint(5) unsigned NOT NULL DEFAULT 72,
  `pet_activity_level` varchar(8) NOT NULL DEFAULT 'normal',
  `pet_idle_sleep_enabled` tinyint(1) unsigned NOT NULL DEFAULT 1,
  `pet_reduce_activity_in_log` tinyint(1) unsigned NOT NULL DEFAULT 1,
  `show_pet_in_profile` tinyint(1) unsigned NOT NULL DEFAULT 0,
  `show_pet_in_ranking` tinyint(1) unsigned NOT NULL DEFAULT 0,
  `updated_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_quest_commit` (
  `idempotency_key` varchar(128) NOT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `commit_type` varchar(32) NOT NULL,
  `payload_hash` char(64) NOT NULL,
  `expected_revision` bigint(20) unsigned NOT NULL,
  `commit_status` varchar(16) NOT NULL,
  `claim_token` char(36) DEFAULT NULL,
  `result_json` longtext DEFAULT NULL,
  `error_code` varchar(64) DEFAULT NULL,
  `requested_at` datetime(3) NOT NULL,
  `started_at` datetime(3) DEFAULT NULL,
  `completed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`idempotency_key`,`char_id`),
  KEY `ix_web_quest_commit_status` (`char_id`,`commit_status`,`requested_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_quest_runtime` (
  `char_id` int(10) unsigned NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `state_json` longtext NOT NULL,
  `revision` bigint(20) unsigned NOT NULL DEFAULT 0,
  `state_version` smallint(5) unsigned NOT NULL DEFAULT 2,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`char_id`),
  UNIQUE KEY `uq_web_quest_runtime_account` (`account_id`),
  KEY `ix_web_quest_runtime_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_rate_limit_locks` (
  `limit_name` varchar(32) NOT NULL,
  `touched_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`limit_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_registration_events` (
  `event_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `client_hash` char(64) NOT NULL,
  `created_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`event_id`),
  KEY `client_time_idx` (`client_hash`,`created_at`),
  KEY `created_idx` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_sessions` (
  `token_hash` char(64) NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `created_at` bigint(20) unsigned NOT NULL,
  `expires_at` bigint(20) unsigned NOT NULL,
  `support_session_id` char(36) DEFAULT NULL,
  `actor_admin_id` varchar(128) DEFAULT NULL,
  `effective_char_id` int(10) unsigned DEFAULT NULL,
  `support_reason` varchar(256) DEFAULT NULL,
  `support_mode` enum('OBSERVE_ONLY','PLAYER_ACTIONS') DEFAULT NULL,
  `created_from` varchar(64) DEFAULT NULL,
  `support_revoked_at` bigint(20) unsigned DEFAULT NULL,
  PRIMARY KEY (`token_hash`),
  UNIQUE KEY `support_session_idx` (`support_session_id`),
  KEY `account_idx` (`account_id`),
  KEY `expiry_idx` (`expires_at`),
  KEY `effective_char_idx` (`effective_char_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_support_session_action_events` (
  `event_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `support_session_id` char(36) NOT NULL,
  `actor_admin_id` varchar(128) NOT NULL,
  `effective_account_id` int(10) unsigned NOT NULL,
  `effective_char_id` int(10) unsigned NOT NULL,
  `action_key` varchar(96) NOT NULL,
  `resource` varchar(192) NOT NULL,
  `command_id` varchar(96) DEFAULT NULL,
  `result` varchar(32) NOT NULL,
  `error_code` varchar(96) DEFAULT NULL,
  `trace_id` varchar(96) DEFAULT NULL,
  `occurred_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`event_id`),
  KEY `support_action_event_idx` (`support_session_id`,`occurred_at`),
  KEY `action_result_idx` (`action_key`,`result`,`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_support_session_events` (
  `event_id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `event_type` enum('SUPPORT_SESSION_CREATED','SUPPORT_SESSION_USED','SUPPORT_SESSION_REVOKED','SUPPORT_SESSION_EXPIRED') NOT NULL,
  `support_session_id` char(36) NOT NULL,
  `actor_admin_id` varchar(128) NOT NULL,
  `effective_account_id` int(10) unsigned NOT NULL,
  `effective_char_id` int(10) unsigned NOT NULL,
  `reason` varchar(256) NOT NULL,
  `support_mode` enum('OBSERVE_ONLY','PLAYER_ACTIONS') NOT NULL,
  `created_from` varchar(64) NOT NULL,
  `trace_id` varchar(96) DEFAULT NULL,
  `occurred_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`event_id`),
  KEY `support_session_event_idx` (`support_session_id`,`occurred_at`),
  KEY `event_type_idx` (`event_type`,`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE IF NOT EXISTS `web_voice_messages` (
  `voice_id` char(36) NOT NULL,
  `account_id` int(10) unsigned NOT NULL,
  `char_id` int(10) unsigned NOT NULL,
  `map_name` varchar(32) NOT NULL,
  `mime_type` varchar(32) NOT NULL,
  `file_ext` varchar(8) NOT NULL,
  `byte_size` int(10) unsigned NOT NULL,
  `duration_ms` int(10) unsigned NOT NULL,
  `created_at` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`voice_id`),
  KEY `created_idx` (`created_at`),
  KEY `account_idx` (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*M!100616 SET NOTE_VERBOSITY=@OLD_NOTE_VERBOSITY */;

