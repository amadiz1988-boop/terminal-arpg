// Life Director: shared world data for residents (G8L-78).
//
// Legal hunt options come from the same world-map teleport catalog Player Web
// uses (world-map-teleport-context.mjs); route cost starts from each
// resident's save town through the shared planner (map-route.mjs). Built once
// per process; per-home options are cached.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadWorldMapTeleportContext } from '../ro-stack/persistent-agent/world-map-teleport-context.mjs';
import { planWebRelocation } from '../ro-stack/persistent-agent/map-route.mjs';
import { homeRouteCosts, huntOptionsFromCatalog } from './hunt-map.mjs';

export async function createWorld({ root, rathenaRoot, publicRoot = join(root, 'public') }) {
  const context = await loadWorldMapTeleportContext({ root, rathenaRoot, publicRoot });
  const registry = JSON.parse(await readFile(join(root, 'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json'), 'utf8'));
  const farmMaps = [...context.catalog.values()].filter((r) => r.kind === 'farm' && r.farmSelectionAvailable).map((r) => r.map);
  const byHome = new Map();
  return Object.freeze({
    mapNames: context.mapNames,
    farmMapCount: farmMaps.length,
    huntOptions(homeMap) {
      const home = String(homeMap ?? '');
      if (!byHome.has(home)) {
        const costs = /^[a-z0-9_]{1,31}$/.test(home)
          ? homeRouteCosts({ graph: context.graph, homeMap: home, maps: farmMaps, plan: planWebRelocation })
          : null;
        byHome.set(home, huntOptionsFromCatalog(context.catalog, context.mapInfo, registry, costs));
      }
      return byHome.get(home);
    },
  });
}
