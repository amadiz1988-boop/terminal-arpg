-- G8L-198: rAthena PA is the authority for EXP requirements and level caps.
-- NULL distinguishes an old writer from an authoritative zero. No backfill.
ALTER TABLE `persistent_agent_live_character`
  ADD COLUMN IF NOT EXISTS `base_exp_next` bigint unsigned NULL,
  ADD COLUMN IF NOT EXISTS `job_exp_next` bigint unsigned NULL,
  ADD COLUMN IF NOT EXISTS `base_level_maxed` tinyint(1) NULL,
  ADD COLUMN IF NOT EXISTS `job_level_maxed` tinyint(1) NULL;
