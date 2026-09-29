// Reads AUTO_FARM policy values from canonical Native source so the tool never
// carries a second copy of runtime thresholds.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const DEFAULT_NATIVE_ROOT = 'C:/Users/Administrator/source/ghost-island-rathena';
const ENGAGEMENT_HEADER = 'src/map/persistent_agent_farm_engagement_policy.hpp';
const SUPPLY_HEADER = 'src/map/persistent_agent_m1_supply_policy.hpp';
const AGENT_SOURCE = 'src/map/persistent_agent.cpp';

function constant(text, name) {
  const match = text.match(new RegExp('constexpr\\s+int(?:32|64)(?:_t)?\\s+' + name + '\\s*=\\s*(\\d+)'));
  return match ? Number(match[1]) : null;
}

export function parseEngagementPolicy(text) {
  const exclusion = text.match(/persistent_farm_exclusion_ms[\s\S]*?NO_PROGRESS\s*\?\s*(\d+)\s*:\s*(\d+)/);
  const endNames = [...text.matchAll(/PersistentFarmTargetEnd::[A-Z_]+:\s*return\s*"([A-Z_]+)"/g)]
    .map((match) => match[1]);
  const invalidateNames = [...text.matchAll(/PersistentFarmInvalidateReason::[A-Z_]+:\s*return\s*"([A-Z_]+)"/g)]
    .map((match) => match[1]);
  return {
    noProgressDefaultMs: constant(text, 'PERSISTENT_FARM_NO_PROGRESS_DEFAULT_MS'),
    noProgressMinMs: constant(text, 'PERSISTENT_FARM_NO_PROGRESS_MIN_MS'),
    noProgressMaxMs: constant(text, 'PERSISTENT_FARM_NO_PROGRESS_MAX_MS'),
    observationPauseMs: constant(text, 'PERSISTENT_FARM_OBSERVATION_PAUSE_MS'),
    noProgressExclusionMs: exclusion ? Number(exclusion[1]) : null,
    otherExclusionMs: exclusion ? Number(exclusion[2]) : null,
    targetEndReasons: endNames,
    invalidateReasons: invalidateNames,
  };
}

// m1_supply_need() voids its weight and slot arguments: Supply is triggered only
// by a combat-continuity consumable shortage. Weight/slot pressure belongs to the
// separate M1_INVENTORY_MAINTENANCE_V1 path (storage/sell) and pickup stops at
// the configured weight ceiling while combat continues.
export function parseSupplyPolicy(supplyText, agentText = '') {
  const need = supplyText.match(/inline\s+M1SupplyNeed\s+m1_supply_need\([\s\S]*?\n}/);
  const body = need ? need[0] : '';
  const voidsWeight = /\(void\)\s*weight_percent;/.test(body) && /\(void\)\s*weight_trigger_percent;/.test(body);
  const voidsSlots = /\(void\)\s*slots;/.test(body) && /\(void\)\s*slot_trigger;/.test(body);
  const retry = supplyText.match(/m1_supply_retry_allowed[\s\S]*?completed_attempts\s*<\s*(\d+)/);
  const stopPickup = agentText.match(/m1_stop_pickup_weight_percent\s*=\s*(\d+)/);
  const maintenance = /m1_inventory_maintenance_need/.test(supplyText);
  return {
    supplyTriggeredByWeight: need ? !voidsWeight : null,
    supplyTriggeredBySlots: need ? !voidsSlots : null,
    currentWeightPolicy: need ? (voidsWeight ? 'NOT_TRIGGERED_BY_DESIGN' : 'SUPPLY_TRIGGER') : 'UNKNOWN',
    currentSlotPolicy: need ? (voidsSlots ? 'NOT_TRIGGERED_BY_DESIGN' : 'SUPPLY_TRIGGER') : 'UNKNOWN',
    inventoryMaintenancePathPresent: maintenance,
    inventoryMaintenanceRequires: maintenance
      ? ['storageEnabled or sellEnabled', 'disposable item', 'weightTriggerPercent or inventorySlotTrigger']
      : [],
    supplyMaxAttempts: retry ? Number(retry[1]) : null,
    stopPickupWeightPercent: stopPickup ? Number(stopPickup[1]) : null,
  };
}

async function readHashed(root, relative) {
  const path = join(root, relative);
  const text = await readFile(path, 'utf8');
  return { path, text, sha256: createHash('sha256').update(text).digest('hex') };
}

export async function loadFarmPolicy(nativeRoot = process.env.RO_RATHENA_ROOT ?? DEFAULT_NATIVE_ROOT) {
  try {
    const [engagement, supply, agent] = await Promise.all([
      readHashed(nativeRoot, ENGAGEMENT_HEADER),
      readHashed(nativeRoot, SUPPLY_HEADER),
      readHashed(nativeRoot, AGENT_SOURCE),
    ]);
    return {
      available: true,
      nativeRoot,
      sources: [engagement, supply, agent].map(({ path, sha256 }) => ({ path, sha256 })),
      engagement: parseEngagementPolicy(engagement.text),
      supply: parseSupplyPolicy(supply.text, agent.text),
      // The Production map-server may override the ceiling through its own
      // environment. This process cannot read that environment; report it.
      runtimeOverrideVisible: false,
    };
  } catch (error) {
    return { available: false, nativeRoot, reason: 'NATIVE_POLICY_SOURCE_UNAVAILABLE',
      error: error?.message ?? String(error) };
  }
}
