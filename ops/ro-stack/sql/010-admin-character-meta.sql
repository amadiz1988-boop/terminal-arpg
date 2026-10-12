-- Reconstructed 2026-09-29 (G8L-76 PROJECT_SCHEMA_RESTORE_V1).
-- Migration 010 was applied to Production but never committed. Definitions
-- are copied exactly from the structure-only Production snapshot
-- ops/ro-stack/sql/reference/production-project-schema-20260929.sql.
-- web_account_roles is UNUSED / NON-AUTHORITATIVE at runtime (dashboard.mjs C6);
-- it is kept so a fresh database matches Production.
-- character_meta / character_meta_audit back the ADMIN character origin/role
-- controls in dashboard.mjs. Additive and idempotent.
CREATE TABLE IF NOT EXISTS `web_account_roles` (
  `account_id` bigint(20) unsigned NOT NULL,
  `account_role` enum('PLAYER','ADMIN') NOT NULL DEFAULT 'PLAYER',
  `updated_at` bigint(20) unsigned NOT NULL,
  `updated_by` varchar(64) NOT NULL DEFAULT 'system',
  PRIMARY KEY (`account_id`),
  KEY `web_account_roles_role` (`account_role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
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
