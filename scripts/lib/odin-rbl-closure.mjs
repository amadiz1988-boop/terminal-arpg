// G8L-211 (town ground): the client files a map's RSW and GND refer to, read from those files' own tables (the way Legacy's MapLoader asks for
// them, Loaders/MapLoader.js:311-317 model + ground textures, :394-406 water + ground textures, :499-514 model textures), never listed by hand.
// Legacy 00018f7's own loaders run: GND/RSW from the pinned fixture (rbl-ground-legacy.mjs), the RSM loader from vendor/rbl itself.
import { readFileSync } from 'node:fs';
import { legacyMap } from './rbl-ground-legacy.mjs';
import { clientFile } from './odin-rbl-assets.mjs';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';

// The towns of the work order (prontera, geffen, payon, morocc, izlude are in the client; g8l_hub is a map of ours that has no client file).
export const TOWN_MAPS = Object.freeze(['prontera', 'geffen', 'payon', 'morocc', 'izlude']);

// Loaders/Model.js reads SEEK_CUR from self like Ground.js does (Utils/BinaryReader.js:24-27).
const hadSelf = 'self' in globalThis;
if (!hadSelf) globalThis.self = globalThis;
const { default: Model } = await import('../../ops/ro-stack/dashboard/vendor/rbl/Loaders/Model.js');
if (!hadSelf) delete globalThis.self;

const exact = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const WATER_DIR = 'data/texture/\xbf\xf6\xc5\xcd/water'; // data\texture\<워터 in cp949>/water<type><NN>.jpg (MapLoader.js:398)

// { names: keys Legacy asks for (sorted), models: [keys] } of one map; read(key) answers the client bytes or null when the client has none.
export function mapReferences(map, read) {
  const names = new Set([`data/${map}.rsw`, `data/${map}.gnd`, `data/${map}.gat`]);
  const { models: placed, gnd, water, compiled } = legacyMap(read(`data/${map}.rsw`), read(`data/${map}.gnd`));
  for (const texture of gnd.textures) names.add(rblKey(`data/texture/${texture}`));
  if (compiled.waterVertCount) {
    for (let i = 0; i < 32; i++) names.add(rblKey(`${WATER_DIR}${water.type}${i < 10 ? '0' + i : i}.jpg`));
  }
  const models = [...new Set(placed.map(model => rblKey(`data/model/${model.filename}`)))];
  for (const key of models) {
    names.add(key);
    const bytes = read(key);
    if (!bytes) continue; // not in the client: Legacy skips a model it cannot fetch
    for (const texture of new Model(exact(bytes)).textures) names.add(rblKey(`data/texture/${texture}`));
  }
  return { names: [...names].sort(), models };
}

// The towns' closure against the client: { found: keys the client holds, absent: keys it does not (a 404 in the original client too) }.
export function townNames({ maps = TOWN_MAPS, manifest, clientRoot }) {
  const read = key => { const row = manifest.rows.get(key); return row ? readFileSync(clientFile(clientRoot, row)) : null; };
  const found = new Set(), absent = new Set();
  for (const map of maps) {
    for (const key of mapReferences(map, read).names) (manifest.rows.has(key) ? found : absent).add(key);
  }
  const order = (a, b) => (a < b ? -1 : 1);
  return { found: [...found].sort(order), absent: [...absent].sort(order) };
}
