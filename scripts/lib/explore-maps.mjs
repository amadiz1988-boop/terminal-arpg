// G8L-211 asset-speed (12/06 user: "其他城鎮都沒有小地圖"): the one list of maps the explore view (Odin eye) can stand on besides the farm maps,
// shared by both per-map generators (scripts/gen-odin-map-cells.mjs, scripts/build-ro-original-minimaps.mjs through the map-cell index's
// selection): every town, every map without monsters a town's warp portals lead to (and on from there), and every interior without monsters.
// Inputs are rAthena's own: the map inventory (docs/openkore-reference/world-map-inventory.json, built from the server's map_index, mapflags
// and spawn scripts: category TOWN / INTERIOR, hasMonsterSpawn, configuredForLoad) and the warp graph of the active warp scripts
// (ops/ro-stack/persistent-agent/map-route.mjs loadWarpGraph: npc/scripts_warps.conf, npc/re/scripts_warps.conf).
export const INVENTORY_PATH = 'docs/openkore-reference/world-map-inventory.json';

// records: the inventory's rows; graph: Map<map, [{ to }]> (loadWarpGraph). Sorted map ids.
export function exploreReachableMaps({ records, graph }) {
  const loaded = new Map(records.filter(row => row.configuredForLoad === true).map(row => [row.id, row]));
  const quiet = id => loaded.get(id)?.hasMonsterSpawn === false;
  const towns = [...loaded.values()].filter(row => row.category === 'TOWN').map(row => row.id);
  const seen = new Set(towns), queue = [...towns];
  while (queue.length) {
    for (const warp of graph.get(queue.shift()) ?? []) if (!seen.has(warp.to) && quiet(warp.to)) { seen.add(warp.to); queue.push(warp.to); }
  }
  for (const row of loaded.values()) if (row.category === 'INTERIOR' && quiet(row.id)) seen.add(row.id);
  return [...seen].sort((a, b) => (a < b ? -1 : 1)); // map ids are unique: no equal case
}
