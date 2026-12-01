// G8L-211 A3: regenerate the client view index (headgear + robe view ids the client can draw) as the top-level `clientViewIndex` key of
// docs/ro-asset-index/equipment.json from the TW client (priority) and the KR client (fills what TW lacks).
// Replaces the hand-listed byView that only knew the ~2.9k catalog entries (select-character headgear 575/583 and robe 3,100/3,268 missed).
//
// 借鏡來源: see scripts/lib/look-view-index.mjs header (roBrowserLegacy DBManager.js:604-664 lazyInit accname/spriterobename -> HatTable/RobeTable,
//   getHatPath :1447, getRobePath :1461). Lua tables are executed, not regexed: scripts/lib/ro-lua51.mjs runLuaTables, same call as
//   scripts/build-look-universe.mjs:212-227 extractClient (G1).
//
// Usage: node scripts/build-look-view-index.mjs --client <ro-client-full root> [--write | --check]
//        node scripts/build-look-view-index.mjs --check          (offline: committed index is well formed; CI has no client)
//   --client  root holding MANIFEST.csv + extract/raw (TW) and kr-feb2026/raw (KR).
//   --write   rewrite the clientViewIndex key in equipment.json; other bytes untouched.
//   --check   with --client: regenerate and compare with the committed file (exit 1 = stale); without: offline validation only.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildViewIndex, deriveViews, spliceIndex, validateIndex, VIEW_INDEX_KEY } from './lib/look-view-index.mjs';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const EQUIPMENT_PATH = join(repo, 'docs/ro-asset-index/equipment.json');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const TABLES = { hat: ['accessoryid.lub', 'accname.lub', 'AccNameTable'], robe: ['spriterobeid.lub', 'spriterobename.lub', 'RobeNameTable'] };
const TW_DATAINFO = 'data\\luafiles514\\lua files\\datainfo\\';
const KR_DATAINFO = 'kr-feb2026/raw/data/luafiles514/lua files/datainfo/';

export async function extractClientViews(clientRoot) {
  const { runLuaTables } = await import('./lib/ro-lua51.mjs');
  const { manifestSource } = await import('./lib/ro-hateffect-source.mjs');
  const tw = manifestSource({ origin: 'tw', manifest: join(clientRoot, 'MANIFEST.csv'), raw: join(clientRoot, 'extract/raw') });
  const sources = {}, views = { tw: {}, kr: {} };
  for (const [name, [idFile, nameFile, table]] of Object.entries(TABLES)) {
    const read = {
      tw: (f) => { const hit = tw.read(TW_DATAINFO + f); if (!hit) throw Error(`TW client file missing: ${f}`); return hit.bytes; },
      kr: (f) => readFileSync(join(clientRoot, KR_DATAINFO, f)),
    };
    for (const origin of ['tw', 'kr']) {
      const files = [idFile, nameFile].map((f) => { const bytes = read[origin](f); sources[`${origin}:datainfo/${f}`] = sha256(bytes); return bytes; });
      // Legacy loadLuaTable: run id file then name file in one globals map, keep the named table's numeric keys with string values.
      views[origin][name] = [...runLuaTables(files).get(table)].filter(([k, v]) => Number.isInteger(k) && typeof v === 'string').map(([k]) => k);
    }
  }
  return { views: deriveViews(views), sources };
}

const argv = process.argv.slice(2), opt = (n) => { const i = argv.indexOf(`--${n}`); return i < 0 ? undefined : argv[i + 1]; };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = argv.includes('--write'), check = argv.includes('--check'), client = opt('client');
  if (write === check) { console.error('exactly one of --write / --check required'); process.exit(2); }
  const text = readFileSync(EQUIPMENT_PATH, 'utf8');
  if (!client) {
    if (write) { console.error('--write needs --client <ro-client-full root>'); process.exit(2); }
    const problems = validateIndex(JSON.parse(text)[VIEW_INDEX_KEY]);
    if (problems.length) { console.error(`view index invalid: ${problems.join('; ')}`); process.exit(1); }
    console.log('look view index well formed (offline; add --client to compare with the client)');
  } else {
    const { views, sources } = await extractClientViews(resolve(client));
    const next = spliceIndex(text, buildViewIndex(views, sources));
    if (write) { if (next !== text) writeFileSync(EQUIPMENT_PATH, next); console.log(`wrote view index: head ${views.head.tw.length}+${views.head.krOnly.length} robe ${views.robe.tw.length}+${views.robe.krOnly.length}`); }
    else if (next !== text) { console.error('stale: equipment.json view index differs from the client (rerun with --write)'); process.exit(1); }
    else console.log('look view index up to date');
  }
}
