// G8L-211 (map effects, 12/03 "all map effects must be complete or players freeze in maps that have them"): the effect objects a map's RSW places
// and the files their EffectTable rows need. Legacy reads them the same way: Loaders/World.js:231-238 (an RSW effect object: id, pos, delay, param),
// Renderer/MapRenderer.js:530-541 (each goes to Renderer/Map/Effects.add), Renderer/Map/Effects.js:66-71 (spam calls EffectManager.spam with
// mapEffect.id, persistent), Renderer/EffectManager.js:616-642 (an id that is not in EffectDB is dropped; otherwise every row of EffectDB[id] is
// spammed). The files of a row follow scripts/lib/odin-fx-pack.mjs collectRequests (STR/SPR/3D/CYLINDER...), except WATERFALL, which loads its own textures.
import { readFileSync } from 'node:fs';
import { clientFile } from './odin-rbl-assets.mjs';
import { legacyWorldEffects } from './rbl-ground-legacy.mjs';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';

// Renderer/Effects/WaterfallEffect.js:26 TEXTURE_COUNT, :32 PARTICLE_TEXTURE, :44-50 textureFiles, :95-105 getStyle (dark variants use set 3, the others set 1).
export function waterfallPaths(rows) {
  const paths = new Set();
  for (const row of rows) {
    if (row?.type !== 'WATERFALL') continue;
    const set = String(row.variant ?? '').includes('dark') ? 3 : 1;
    for (let i = 1; i <= 3; i++) paths.add(`data/texture/effect/waterfall${set}${i}.tga`);
    paths.add('data/texture/effect/freeze_a_small.bmp');
  }
  return [...paths].sort();
}

// { ids: sorted numbers every map in `maps` places, byMap: { map: [ids] } } from the maps' own RSW (read through Legacy's loader).
// A map the client has no RSW for is skipped (mapNames lists it as uncovered).
export function mapEffectIds({ maps, aliases = {}, manifest, clientRoot, read = null }) {
  const byMap = {}, all = new Set();
  for (const map of maps) {
    const row = manifest.rows.get(rblKey(`data/${aliases[`${map}.rsw`] ?? `${map}.rsw`}`));
    if (!row) continue;
    const ids = [...new Set(legacyWorldEffects(read ? read(row) : readFileSync(clientFile(clientRoot, row))).map(effect => effect.id))].sort((a, b) => a - b);
    if (!ids.length) continue;
    byMap[map] = ids;
    for (const id of ids) all.add(id);
  }
  return { ids: [...all].sort((a, b) => a - b), byMap };
}
