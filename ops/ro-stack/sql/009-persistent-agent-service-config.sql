-- P2H-NATIVE-NPC-WEB-BRIDGE follow-up: canonical reset-service descriptor.
--
-- The map-server publishes its validated server-side Reset Girl service
-- configuration here (identity, location, native cost) so the Web can precheck
-- the player's Zeny before starting navigation. The browser never hardcodes the
-- cost; it reads this row. The native npc/custom/resetnpc.txt script remains the
-- final authority for the Zeny check and the actual ResetStatus.
--
-- Singleton row, additive + idempotent, applied after 008. A deployment without
-- this table only disables the Web Zeny precheck (the native path still works).

CREATE TABLE IF NOT EXISTS `persistent_agent_service_config` (
  `config_id` tinyint unsigned NOT NULL DEFAULT 1,
  `reset_npc` varchar(64) NOT NULL DEFAULT '',
  `reset_npc_map` varchar(32) NOT NULL DEFAULT '',
  `reset_stat_cost` int unsigned NOT NULL DEFAULT 0,
  `reset_cost_currency` varchar(16) NOT NULL DEFAULT 'zeny',
  `revision` bigint unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`config_id`)
) ENGINE=InnoDB;
