-- G8L-112 auction and mail V1 schema, 11 tables. Prepared 2026-10-14, NOT EXECUTED.
-- Part 1 (8 g8l_* tables) is copied verbatim from Native sql-files/upgrades/upgrade_20261008_g8l_auction.sql (branch feat/G8L-112-auction-native).
-- Part 2 (3 web_auction_* tables) is copied verbatim from ops/ro-stack/auction-web-schema.sql.
-- Additive and idempotent (CREATE TABLE IF NOT EXISTS). Apply only through the governed release with a backup; no Dashboard startup runs it.

-- Times are UNIX seconds supplied by map-server; all state changes are conditional updates.
-- Durable, item-scoped safety hold. No automatic release: correction and release
-- belong to a separately authorized administrator repair, never to a player retry.
CREATE TABLE IF NOT EXISTS `g8l_auction_item_hold` (
  `unique_id` BIGINT UNSIGNED NOT NULL,
  `detected_at` BIGINT UNSIGNED NOT NULL,
  `reason` VARCHAR(32) NOT NULL,
  PRIMARY KEY (`unique_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_auction_listing` (
  `listing_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `seller_account_id` INT UNSIGNED NOT NULL,
  `seller_char_id` INT UNSIGNED NOT NULL,
  `seller_name` VARCHAR(30) NOT NULL,
  `nameid` INT UNSIGNED NOT NULL,
  `amount` INT UNSIGNED NOT NULL,
  `refine` TINYINT UNSIGNED NOT NULL,
  `unique_id` BIGINT UNSIGNED NOT NULL,
  `item_json` TEXT NOT NULL,
  `unit_price` BIGINT UNSIGNED NOT NULL,
  `total_price` BIGINT UNSIGNED NOT NULL,
  `listing_fee` BIGINT UNSIGNED NOT NULL,
  `state` VARCHAR(16) NOT NULL,
  `version` BIGINT UNSIGNED NOT NULL,
  `create_command_id` CHAR(36) NOT NULL,
  `reserve_command_id` CHAR(36) NULL,
  `buyer_account_id` INT UNSIGNED NOT NULL DEFAULT 0,
  `buyer_char_id` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` BIGINT UNSIGNED NOT NULL,
  `expires_at` BIGINT UNSIGNED NOT NULL,
  `settled_at` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`listing_id`),
  UNIQUE KEY `listing_create_command` (`create_command_id`),
  KEY `listing_state_expiry` (`state`,`expires_at`),
  KEY `listing_seller_state` (`seller_char_id`,`state`),
  KEY `listing_item_state` (`nameid`,`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_auction_order` (
  `order_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `buyer_account_id` INT UNSIGNED NOT NULL,
  `buyer_char_id` INT UNSIGNED NOT NULL,
  `buyer_name` VARCHAR(30) NOT NULL,
  `nameid` INT UNSIGNED NOT NULL,
  `category` VARCHAR(20) NOT NULL,
  `unit_price` BIGINT UNSIGNED NOT NULL,
  `quantity_total` INT UNSIGNED NOT NULL,
  `quantity_filled` INT UNSIGNED NOT NULL DEFAULT 0,
  `quantity_reserved` INT UNSIGNED NOT NULL DEFAULT 0,
  `deposit_remaining` BIGINT UNSIGNED NOT NULL,
  `listing_fee` BIGINT UNSIGNED NOT NULL,
  `state` VARCHAR(16) NOT NULL,
  `version` BIGINT UNSIGNED NOT NULL,
  `create_command_id` CHAR(36) NOT NULL,
  `created_at` BIGINT UNSIGNED NOT NULL,
  `expires_at` BIGINT UNSIGNED NOT NULL,
  `settled_at` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`order_id`),
  UNIQUE KEY `order_create_command` (`create_command_id`),
  KEY `order_state_expiry` (`state`,`expires_at`),
  KEY `order_buyer_state` (`buyer_char_id`,`state`),
  KEY `order_item_state` (`nameid`,`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_auction_order_fill` (
  `fill_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NOT NULL,
  `command_id` CHAR(36) NOT NULL,
  `seller_account_id` INT UNSIGNED NOT NULL,
  `seller_char_id` INT UNSIGNED NOT NULL,
  `quantity` INT UNSIGNED NOT NULL,
  `payment` BIGINT UNSIGNED NOT NULL,
  `tax` BIGINT UNSIGNED NOT NULL,
  `item_json` TEXT NOT NULL,
  `state` VARCHAR(16) NOT NULL,
  `created_at` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`fill_id`),
  UNIQUE KEY `fill_command` (`command_id`),
  KEY `fill_order_state` (`order_id`,`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_mail` (
  `mail_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `dest_char_id` INT UNSIGNED NOT NULL,
  `sender_kind` VARCHAR(8) NOT NULL,
  `sender_name` VARCHAR(30) NOT NULL,
  `title` VARCHAR(64) NOT NULL,
  `body` TEXT NOT NULL,
  `is_read` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `is_starred` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` BIGINT UNSIGNED NOT NULL,
  `source_ref` VARCHAR(80) NULL,
  PRIMARY KEY (`mail_id`),
  UNIQUE KEY `mail_source_ref` (`source_ref`),
  KEY `mail_dest` (`dest_char_id`,`mail_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_mail_attachment` (
  `attachment_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `mail_id` BIGINT UNSIGNED NOT NULL,
  `kind` VARCHAR(8) NOT NULL,
  `nameid` INT UNSIGNED NOT NULL DEFAULT 0,
  `amount` INT UNSIGNED NOT NULL DEFAULT 0,
  `unique_id` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `item_json` TEXT NULL,
  `zeny` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `state` VARCHAR(12) NOT NULL,
  `claim_command_id` CHAR(36) NULL,
  `version` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`attachment_id`),
  UNIQUE KEY `attachment_mail_kind` (`mail_id`,`kind`),
  KEY `attachment_state` (`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_ledger` (
  `entry_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `command_id` CHAR(36) NOT NULL,
  `operation` VARCHAR(24) NOT NULL,
  `from_kind` VARCHAR(12) NOT NULL,
  `from_ref` VARCHAR(40) NOT NULL,
  `to_kind` VARCHAR(12) NOT NULL,
  `to_ref` VARCHAR(40) NOT NULL,
  `nameid` INT UNSIGNED NOT NULL DEFAULT 0,
  `unique_id` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `amount` INT UNSIGNED NOT NULL DEFAULT 0,
  `zeny` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`entry_id`),
  KEY `ledger_command` (`command_id`),
  KEY `ledger_unique` (`unique_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `g8l_boundary_intent` (
  `command_id` CHAR(36) NOT NULL,
  `account_id` INT UNSIGNED NOT NULL,
  `char_id` INT UNSIGNED NOT NULL,
  `operation` VARCHAR(24) NOT NULL,
  `target_ref` VARCHAR(40) NOT NULL,
  `before_json` TEXT NOT NULL,
  `after_json` TEXT NOT NULL,
  `state` VARCHAR(12) NOT NULL,
  `created_at` BIGINT UNSIGNED NOT NULL,
  `updated_at` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`command_id`),
  KEY `intent_char_state` (`char_id`,`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS web_auction_player (
  char_id INT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS web_auction_watch (
  char_id INT UNSIGNED NOT NULL,
  kind VARCHAR(8) NOT NULL,
  target_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY(char_id,kind,target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS web_auction_text_request (
  char_id INT UNSIGNED NOT NULL,
  request_id CHAR(36) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  kind VARCHAR(8) NOT NULL,
  day_key INT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  receipt_json TEXT NOT NULL,
  PRIMARY KEY(char_id,request_id),
  KEY text_quota(char_id,kind,day_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
