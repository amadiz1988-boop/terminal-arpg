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
(function (root) {
  const SUPPLY_TRAVEL_PHASES = Object.freeze(['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM']);
  // rAthena 601 Fly Wing, 602 Butterfly Wing.
  const SUPPLY_TRAVEL_ITEM_IDS = Object.freeze([601, 602]);
  const SUPPLY_TRAVEL_BLOCKED_TEXT = '補給中，完成後再操作';
  const SUPPLY_TRAVEL_SUPPLY_LEG_PHASES = Object.freeze(['AUTO_FARM', 'IDLE', ...SUPPLY_TRAVEL_PHASES]);
  const isSupplyTravelBlocked = (phase, supplyPhase) => SUPPLY_TRAVEL_PHASES.includes(phase) ||
    Boolean(supplyPhase && supplyPhase !== 'IDLE' && SUPPLY_TRAVEL_SUPPLY_LEG_PHASES.includes(phase) &&
      !/DEATH|STUCK|RESPAWNING|DEAD/.test(supplyPhase));
  const isSupplyTravelItemBlocked = (itemId, phase, supplyPhase) =>
    SUPPLY_TRAVEL_ITEM_IDS.includes(Number(itemId)) && isSupplyTravelBlocked(phase, supplyPhase);
  root.SupplyTravelGuard = Object.freeze({ SUPPLY_TRAVEL_PHASES, SUPPLY_TRAVEL_ITEM_IDS, SUPPLY_TRAVEL_BLOCKED_TEXT,
    isSupplyTravelBlocked, isSupplyTravelItemBlocked });
})(globalThis);
