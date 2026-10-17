// G8L-211 P-IR-0: one 補給中 check for Fly Wing / Butterfly Wing (classic script, exposes
// globalThis.SupplyTravelGuard). The button layer loads it as a page script; dashboard.mjs imports
// the same file for the server layer, so both layers give the same answer.
// Input is the raw pushed runtime phase: the title bar's first 補給中 condition (app.js
// afkStatusSupplyPhases), never the title text, which holds 補給中 for a minimum time after supply ends.
// Native #67 refuses the whole travel item group with the same SUPPLY_IN_PROGRESS code as a backstop.
(function (root) {
  const SUPPLY_TRAVEL_PHASES = Object.freeze(['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM']);
  // rAthena 601 Fly Wing, 602 Butterfly Wing.
  const SUPPLY_TRAVEL_ITEM_IDS = Object.freeze([601, 602]);
  const SUPPLY_TRAVEL_BLOCKED_TEXT = '補給中，完成後再操作';
  const isSupplyTravelBlocked = phase => SUPPLY_TRAVEL_PHASES.includes(phase);
  const isSupplyTravelItemBlocked = (itemId, phase) =>
    SUPPLY_TRAVEL_ITEM_IDS.includes(Number(itemId)) && isSupplyTravelBlocked(phase);
  root.SupplyTravelGuard = Object.freeze({ SUPPLY_TRAVEL_PHASES, SUPPLY_TRAVEL_ITEM_IDS, SUPPLY_TRAVEL_BLOCKED_TEXT,
    isSupplyTravelBlocked, isSupplyTravelItemBlocked });
})(globalThis);
