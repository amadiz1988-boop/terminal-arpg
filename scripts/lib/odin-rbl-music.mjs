// G8L-211 開眼換原版 BGM: the tracks Legacy asks for on the eye's maps. Legacy plays BGM.play((mapInfo && mapInfo.mp3) || '01.mp3') once a map has loaded
// (Renderer/MapRenderer.js:607) and Audio/BGM.js:84 loads it as `BGM/<name>`. Which track a map has is the client's data/mp3nametable.txt, read the way
// scripts/gen-map-bgm-table.mjs reads it (DBManager.js:560-566): the page already holds that table (map-bgm.generated.js), so the tree carries only the
// mp3 rows, and the bytes of each are the deployed /ro/client/bgm/ files (shared, odin-rbl-assets buildRecord).
import { readFileSync } from 'node:fs';
import { mapTracks, parseNameTable, SOURCE } from '../gen-map-bgm-table.mjs';
import { clientFile, sha256 } from './odin-rbl-assets.mjs';

export const FALLBACK = '01.mp3'; // MapRenderer.js:607

// The keys (Legacy's names, lower case) of every track the covered maps play, and the fallback; the mp3 the client does not hold are named in `absent`.
export function musicNames({ maps, manifest, clientRoot }) {
  const table = manifest.rows.get(SOURCE.path);
  if (!table) throw new Error(`the client has no ${SOURCE.path}`);
  const bytes = readFileSync(clientFile(clientRoot, table));
  if (sha256(bytes) !== SOURCE.sha256) throw new Error(`${SOURCE.path} is not the pinned one (${SOURCE.sha256})`);
  const tracks = mapTracks(parseNameTable(bytes));
  const wanted = new Set([FALLBACK]);
  for (const map of maps) {
    const track = tracks[`${map}.rsw`];
    // Legacy would play the fallback for a map without a row (and for an empty one, MapRenderer.js:607), so the fallback is already in.
    if (track) wanted.add(track.toLowerCase());
  }
  const found = [], absent = [];
  for (const track of [...wanted].sort()) (manifest.rows.has(`bgm/${track}`) ? found : absent).push(`bgm/${track}`);
  return { found, absent };
}
