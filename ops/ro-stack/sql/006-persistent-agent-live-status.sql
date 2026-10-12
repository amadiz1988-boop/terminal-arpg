-- Persistent Agent live-status READ MODEL (Web observability only).
--
-- Additive + idempotent. This table is written by the map-server Persistent
-- Agent from authoritative rAthena state (battle_status / map / x / y /
-- inventory / zeny) so the Dashboard can display a bounded live snapshot.
--
-- It is NOT game authority:
--   * nothing in the gameplay path ever reads this table;
--   * it never drives damage, HP, SP, movement, Zeny, inventory, combat,
--     supply, recovery or ownership;
--   * the browser never writes it (Dashboard read-only).
-- rAthena remains the single authority for every field exposed here.

CREATE TABLE IF NOT EXISTS `persistent_agent_live_status` (
  `char_id` int unsigned NOT NULL,
  `account_id` int unsigned NOT NULL,
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `resident` tinyint unsigned NOT NULL DEFAULT 0,
  `hp` int unsigned NOT NULL DEFAULT 0,
  `max_hp` int unsigned NOT NULL DEFAULT 0,
  `sp` int unsigned NOT NULL DEFAULT 0,
  `max_sp` int unsigned NOT NULL DEFAULT 0,
  `zeny` int NOT NULL DEFAULT 0,
  `map` varchar(32) NULL,
  `x` smallint NOT NULL DEFAULT 0,
  `y` smallint NOT NULL DEFAULT 0,
  `runtime_phase` varchar(24) NOT NULL DEFAULT 'IDLE',
  `supply_item_id` int unsigned NOT NULL DEFAULT 0,
  `supply_item_amount` int unsigned NOT NULL DEFAULT 0,
  `control_owner` varchar(24) NULL,
  `ownership_state` varchar(24) NULL,
  `runtime_state` varchar(24) NULL,
  `agent_mode` varchar(24) NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`char_id`)
) ENGINE=InnoDB;
