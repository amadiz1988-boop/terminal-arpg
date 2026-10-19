// G8L-211 P-IR-0: one 補給中 check for Fly Wing / Butterfly Wing (classic script, exposes
// globalThis.SupplyTravelGuard). The button layer loads it as a page script; dashboard.mjs imports
// the same file for the server layer, so both layers give the same answer.
// Inputs are the raw pushed runtime phase (app.js afkStatusSupplyPhases) and supplyPhase, the same two
// conditions the title bar uses for 補給中 (afkStatusLabel), never the title text, which holds 補給中 for a
// minimum time after supply ends. A frame with f.supply but no f.phase leaves phase at AUTO_FARM, so
// supplyPhase must count too. The server's supplyPhase comes from the push read model, which applies the
// browser's StateDelta.supplyOverlay to the same frames in the same order (same data). DEATH/STUCK supply stages show 待機中 on the title bar but stay blocked when
// the phase itself is a supply phase (Native refuses there as well).
// Native #67 refuses the whole travel item group with the same SUPPLY_IN_PROGRESS code as a backstop.
// P-ASYNC-1 (I-27): town travel and character reset use the same check. The World Tree hub is the exception
// (user 12:05: returning to the World Tree may interrupt supply); Native refuses town (non-hub) and reset as well.
// P-ASYNC-1 fix1 (review rv-276 MINOR-2): 補給中 is whether Native's supply flow owns the character, not a phase string.
// Native pushes it as the state frame field `supplyOwns` (pa_journey::supply_flow_owns, journey-supply addendum v4 §3.7:
// flags only, 0 SQL; the field ships with the Native PR that adds persistent_agent_journey.hpp). The read models keep
// it as supplyFlowOwns; while it is a boolean it decides alone. Until Native pushes it, the phase check below is the
// fallback (SUPPLY_PHASE_FALLBACK, removed in P-ASYNC-4, whose deploy needs N-STOPFIRST-b and so the same header).
(function (root) {
  const SUPPLY_TRAVEL_PHASES = Object.freeze(['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM']);
  // rAthena 601 Fly Wing, 602 Butterfly Wing.
  const SUPPLY_TRAVEL_ITEM_IDS = Object.freeze([601, 602]);
  const SUPPLY_TRAVEL_BLOCKED_TEXT = '補給中，完成後再操作';
  const SUPPLY_TRAVEL_SUPPLY_LEG_PHASES = Object.freeze(['AUTO_FARM', 'IDLE', ...SUPPLY_TRAVEL_PHASES]);
  const SUPPLY_PHASE_FALLBACK = Object.freeze({ removeIn: 'P-ASYNC-4', field: 'supplyOwns', native: 'pa_journey::supply_flow_owns' });
  const isSupplyTravelBlocked = (phase, supplyPhase, supplyFlowOwns) => typeof supplyFlowOwns === 'boolean' ? supplyFlowOwns
    : SUPPLY_TRAVEL_PHASES.includes(phase) ||
      Boolean(supplyPhase && supplyPhase !== 'IDLE' && SUPPLY_TRAVEL_SUPPLY_LEG_PHASES.includes(phase) &&
        !/DEATH|STUCK|RESPAWNING|DEAD/.test(supplyPhase));
  const isSupplyTravelItemBlocked = (itemId, phase, supplyPhase, supplyFlowOwns) =>
    SUPPLY_TRAVEL_ITEM_IDS.includes(Number(itemId)) && isSupplyTravelBlocked(phase, supplyPhase, supplyFlowOwns);
  const SUPPLY_TRAVEL_HUB_MAP = 'g8l_hub';
  const isSupplyTownTravelBlocked = (mapId, phase, supplyPhase, supplyFlowOwns) =>
    String(mapId ?? '').trim() !== SUPPLY_TRAVEL_HUB_MAP && isSupplyTravelBlocked(phase, supplyPhase, supplyFlowOwns);
  // The button layer asks with the pushed `derived` block (never the title text): a town map id = town travel, none = character reset.
  const refusedByPush = (derived, townMapId = null) => townMapId === null
    ? isSupplyTravelBlocked(derived?.runtimePhase, derived?.supplyPhase, derived?.supplyFlowOwns)
    : isSupplyTownTravelBlocked(townMapId, derived?.runtimePhase, derived?.supplyPhase, derived?.supplyFlowOwns);
  root.SupplyTravelGuard = Object.freeze({ SUPPLY_TRAVEL_PHASES, SUPPLY_TRAVEL_ITEM_IDS, SUPPLY_TRAVEL_BLOCKED_TEXT,
    SUPPLY_TRAVEL_HUB_MAP, SUPPLY_PHASE_FALLBACK, isSupplyTravelBlocked, isSupplyTravelItemBlocked, isSupplyTownTravelBlocked, refusedByPush });
})(globalThis);
