// Life Director V1: level-fit hunt map selection. Pure; no I/O.
//
// Inputs are projections of existing shared data, never a second map list:
// - options come from the shared world-map teleport catalog
//   (ops/ro-stack/persistent-agent/world-map-teleport-catalog.mjs), which the
//   worker builds with the same modules as Player Web, joined with the
//   monster level range of public/ro/data/map-info.json;
// - only farm-selectable maps with a safe landing are eligible, so a resident
//   can never pick a map a player could not pick.
// Rules (research section 20.2):
// - fit: the map's representative levels overlap [level - 10, level + 5];
// - preferred level = level - 3, shifted 3 levels at most by the risk trait;
// - dungeons cost 2 extra levels for a cautious resident (risk < 0.35);
// - ties: the previous map wins (continuity) unless the resident is curious
//   (curiosity >= 0.65), then shorter route, then map id (deterministic).
// The map is re-chosen only when a HUNT starts, resumes or recovers from a
// death; never while a hunt is running.

export const HUNT_FIT_BELOW = 10;
export const HUNT_FIT_ABOVE = 5;
// One portal hop costs this much route cost; the release registry uses the
// same scale (20 per edge), so both sources rank maps alike.
export const ROUTE_COST_PER_HOP = 20;
export const ROUTE_COST_UNREACHABLE = 200;

// G8L-80: route cost must start from the resident's own save town. The
// release registry's standardRouteCost starts from prontera for every map,
// so a payon resident saw a geffen field as close as a payon field. Hops come
// from the shared planner (map-route.mjs planWebRelocation), injected so this
// module stays pure; no second route engine.
export function homeRouteCosts({ graph, homeMap, maps, plan }) {
  const out = new Map();
  for (const map of maps ?? []) {
    if (map === homeMap) { out.set(map, 0); continue; }
    const result = plan(graph, homeMap, map);
    out.set(map, Number.isSafeInteger(result?.hops) && result.route ? result.hops * ROUTE_COST_PER_HOP : ROUTE_COST_UNREACHABLE);
  }
  return out;
}

// homeCosts (from homeRouteCosts) wins over the registry's prontera-based cost.
export function huntOptionsFromCatalog(catalogRows, mapInfo, releaseRegistry = null, homeCosts = null) {
  const rows = catalogRows instanceof Map ? [...catalogRows.values()] : [...(catalogRows ?? [])];
  const summaries = mapInfo?.maps ?? {};
  const routeCost = new Map((releaseRegistry?.maps ?? [])
    .filter((m) => Number.isFinite(m.standardRouteCost)).map((m) => [m.map, m.standardRouteCost]));
  const out = [];
  for (const row of rows) {
    if (row?.kind !== 'farm' || !row.farmSelectionAvailable || !row.landing) continue;
    const summary = summaries[row.map] ?? row.summary ?? null;
    const range = summary?.levelRange;
    if (!range || !Number.isFinite(range.min) || !Number.isFinite(range.max)) continue;
    out.push({
      map: row.map,
      levelRange: { min: range.min, max: range.max },
      landing: { x: row.landing.x, y: row.landing.y },
      dungeon: Boolean(summary?.dungeon),
      routeCost: homeCosts?.get(row.map) ?? routeCost.get(row.map) ?? null,
    });
  }
  return out;
}

export function selectHuntMap({ baseLevel, options, temperament = {}, previousMap = null }) {
  if (!Number.isSafeInteger(baseLevel) || baseLevel <= 0)
    return { choice: null, reasons: ['HUNT_MAP_LEVEL_UNKNOWN'] };
  const risk = temperament.risk ?? 0.5;
  const curious = (temperament.curiosity ?? 0.5) >= 0.65;
  const preferred = baseLevel - 3 + Math.round((risk - 0.5) * 6);
  const low = baseLevel - HUNT_FIT_BELOW, high = baseLevel + HUNT_FIT_ABOVE;
  const scored = [];
  for (const option of options ?? []) {
    const { min, max } = option.levelRange;
    if (max < low || min > high) continue;
    const center = (min + max) / 2;
    const dungeonPenalty = option.dungeon && risk < 0.35 ? 2 : 0;
    scored.push({ option, distance: Math.abs(center - preferred) + dungeonPenalty });
  }
  if (!scored.length) return { choice: null, reasons: ['HUNT_MAP_NO_LEVEL_FIT'] };
  const sameMapFirst = (a, b) => {
    const pa = a.option.map === previousMap, pb = b.option.map === previousMap;
    if (pa === pb) return 0;
    return (curious ? pa : pb) ? 1 : -1;
  };
  scored.sort((a, b) => a.distance - b.distance || sameMapFirst(a, b) ||
    (a.option.routeCost ?? Infinity) - (b.option.routeCost ?? Infinity) ||
    a.option.map.localeCompare(b.option.map));
  const best = scored[0].option;
  const reasons = ['HUNT_MAP_LEVEL_FIT', `HUNT_MAP:${best.map}`];
  if (previousMap && best.map === previousMap) reasons.push('HUNT_MAP_KEPT');
  else if (previousMap) reasons.push('HUNT_MAP_CHANGED');
  return { choice: { map: best.map, anchor: { x: best.landing.x, y: best.landing.y } }, reasons };
}

// Safety window only (layer 1): legal options within the level fit range.
// Autonomous preference (experience, motive, day plan) ranks inside it.
export function legalHuntOptions(options, baseLevel) {
  if (!Number.isSafeInteger(baseLevel) || baseLevel <= 0) return [];
  const low = baseLevel - HUNT_FIT_BELOW, high = baseLevel + HUNT_FIT_ABOVE;
  return (options ?? []).filter((o) => !(o.levelRange.max < low || o.levelRange.min > high));
}
