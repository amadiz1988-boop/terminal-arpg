-- P2H-NATIVE-NPC-WEB-BRIDGE: native NPC dialog read model.
--
-- This table is a READ MODEL only. The map-server Persistent Agent writes it
-- from the exact strings the native rAthena script VM emits (mes / select /
-- menu / next / close) for a headless SERVER_AGENT character; the Web only
-- reads it. It never drives dialog flow, cost, stat resets or any other
-- outcome. The native npc script remains the sole authority.
--
-- Additive + idempotent (CREATE TABLE IF NOT EXISTS), applied after 007. A
-- deployment without this table keeps the P2F/P2G read model enabled and only
-- loses the dialog projection.
--
-- `menu_options` is the raw colon-separated option string the script emitted
-- (including any colour codes). A UI presents it and returns only the chosen
-- index over the generic dialog command; it never reconstructs NPC rules.

CREATE TABLE IF NOT EXISTS `persistent_agent_live_dialog` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `active` tinyint unsigned NOT NULL DEFAULT 0,
  `npc_id` int NOT NULL DEFAULT 0,
  `npc_name` varchar(64) NOT NULL DEFAULT '',
  `npc_map` varchar(32) NOT NULL DEFAULT '',
  `phase` varchar(32) NOT NULL DEFAULT 'NONE',
  `message` text,
  `menu_options` text,
  `menu_count` int NOT NULL DEFAULT 0,
  `can_next` tinyint unsigned NOT NULL DEFAULT 0,
  `can_close` tinyint unsigned NOT NULL DEFAULT 0,
  `waiting_for_input` tinyint unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB;
