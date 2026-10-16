-- C3-OPS-CONTROL-PLANE: admin authorization, character metadata, audit trail.
--
-- Additive + idempotent (CREATE TABLE IF NOT EXISTS), applied after 009.
-- This migration does NOT modify the rAthena `char` table nor the rAthena
-- `login` table. Everything is keyed by existing account_id / char_id so
-- upstream rAthena compatibility is preserved.
--
-- No account is promoted by default. The first ADMIN must be granted explicitly
-- by an operator; there is no self-promotion path in the Web:
--   INSERT INTO web_account_roles (account_id, account_role, updated_at, updated_by)
--   VALUES (<account_id>, 'ADMIN', UNIX_TIMESTAMP()*1000, 'bootstrap')
--   ON DUPLICATE KEY UPDATE account_role='ADMIN',
--     updated_at=VALUES(updated_at), updated_by=VALUES(updated_by);

CREATE TABLE IF NOT EXISTS `web_account_roles` (
  `account_id` BIGINT UNSIGNED NOT NULL,
  `account_role` ENUM('PLAYER','ADMIN') NOT NULL DEFAULT 'PLAYER',
  `updated_at` BIGINT UNSIGNED NOT NULL,
  `updated_by` VARCHAR(64) NOT NULL DEFAULT 'system',
  PRIMARY KEY (`account_id`),
  KEY `web_account_roles_role` (`account_role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- character_origin and character_role are independent axes and MUST NOT be
-- inferred from AID, CID, name, SERVER_AGENT allowlist, or residency. Existing
-- characters are UNKNOWN by absence of a row; the read path COALESCEs a missing
-- row to UNKNOWN / UNKNOWN.

CREATE TABLE IF NOT EXISTS `character_meta` (
  `char_id` INT UNSIGNED NOT NULL,
  `character_origin` ENUM('PLAYER','ADMIN','SYSTEM','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  `character_role` ENUM('PRODUCTION','CANARY','TEST','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  `updated_at` BIGINT UNSIGNED NOT NULL,
  `updated_by` BIGINT UNSIGNED NULL,
  PRIMARY KEY (`char_id`),
  KEY `character_meta_origin` (`character_origin`),
  KEY `character_meta_role` (`character_role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `character_meta_audit` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `char_id` INT UNSIGNED NOT NULL,
  `field` ENUM('character_origin','character_role') NOT NULL,
  `old_value` VARCHAR(32) NULL,
  `new_value` VARCHAR(32) NOT NULL,
  `changed_at` BIGINT UNSIGNED NOT NULL,
  `changed_by` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`id`),
  KEY `character_meta_audit_char` (`char_id`,`changed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
