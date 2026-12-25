// G8L-236: builds public/ro/data/rainbow-item-drops.json (+ .json.gz, which the client
// fetches; the dashboard static handler sends no Content-Encoding) for the Rainbow Bridge
// item search. Usage:
//   RO_RATHENA_ROOT=<Native checkout> [RO_RATHENA_COMMIT=<sha>] node scripts/build-rainbow-item-drop-index.mjs [--check]
// --check only compares the committed output (JSON and gzip) with a fresh build.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseYamlRecords, readMobDbText, readTwCardRows } from './lib/ro-yaml-records.mjs';
import { auditMapInfo, buildRainbowItemDropIndex, gzipIndex, parseSpawnCounts }
  from './lib/rainbow-item-drop-index.mjs';

const root = process.cwd();
const rathena = process.env.RO_RATHENA_ROOT;
if (!rathena) throw new Error('RO_RATHENA_ROOT is required (accepted Native checkout)');
const detailRoot = join(root, 'public', 'ro', 'data', 'map-info');
const outputPath = join(root, 'public', 'ro', 'data', 'rainbow-item-drops.json');
const read = (path) => readFile(join(rathena, ...path.split('/')), 'utf8');

async function activeRenewalScripts() {
  const scripts = new Set(), visited = new Set();
  async function visit(path) {
    if (visited.has(path)) return;
    visited.add(path);
    for (const raw of (await read(path)).split(/\r?\n/)) {
      const match = raw.trim().match(/^(?:npc|import):\s*(\S+)/);
      if (!match) continue;
      const target = match[1].replaceAll('\\', '/');
      if (extname(target) === '.conf') await visit(target);
      else if (extname(target) === '.txt') scripts.add(target);
    }
  }
  await visit('npc/re/scripts_main.conf');
  return [...scripts];
}
// Import rows replace the matching base fields, as rAthena's YAML loader does. Mob
// Drops and MvpDrops are the separate lists of the shared reader.
function byId(texts, includeDrops) {
  const rows = new Map();
  for (const text of texts) {
    for (const row of parseYamlRecords(text, includeDrops)) {
      const base = rows.get(row.Id);
      rows.set(row.Id, base ? { ...base, ...row,
        Drops: row.Drops?.length ? row.Drops : base.Drops,
        MvpDrops: row.MvpDrops?.length ? row.MvpDrops : base.MvpDrops } : row);
    }
  }
  return rows;
}

const details = await Promise.all((await readdir(detailRoot)).filter((n) => n.endsWith('.json'))
  .map(async (name) => JSON.parse(await readFile(join(detailRoot, name), 'utf8'))));
// G8L-211: re + import chain (db/import/mob_db.yml Footer imports db/import/mob_db_tw.yml, the TW monsters).
const mobById = byId([await readMobDbText((path) => read(path).catch(() => null))], true);
const itemById = byId(await Promise.all(['db/re/item_db_equip.yml', 'db/re/item_db_etc.yml',
  'db/re/item_db_usable.yml', 'db/import/item_db.yml'].map(read)), false);
for (const row of await readTwCardRows(read)) itemById.set(row.Id, row);
const scriptTexts = await Promise.all((await activeRenewalScripts()).map(read));
const drift = auditMapInfo({ details, mobById, spawnCounts: parseSpawnCounts(scriptTexts) });
if (drift.length) {
  console.error(drift.slice(0, 50).join('\n'));
  throw new Error(`MAP_INFO_RATHENA_DRIFT ${drift.length}; rebuild map-info first`);
}
const mobNames = JSON.parse(await readFile(join(root, 'public', 'ro', 'data',
  'monster-names-tw.json'), 'utf8')).names;
const itemNames = new Map(JSON.parse(await readFile(join(root, 'docs', 'ro-asset-index', 'item-icons.json'), 'utf8')).entries
  .filter((entry) => entry.nameSource === 'tw' && /\p{Script=Han}/u.test(entry.name ?? '')).map((entry) => [entry.itemId, entry.name]));
const index = buildRainbowItemDropIndex({ details, itemById, mobById, mobNames, itemNames,
  bossSpawns: parseSpawnCounts(scriptTexts, 'boss_monster'), sources: {
    rathenaCommit: process.env.RO_RATHENA_COMMIT ?? null,
    spawns: 'npc/re/scripts_main.conf active monster rows (via public/ro/data/map-info) + boss_monster rows',
    drops: 'db/re/mob_db.yml + db/import/mob_db.yml (+ its imports) Drops; MvpDrops of MVP monsters as mvpDrops (MVP 獎勵)',
    englishNames: 'db/re/item_db_{equip,etc,usable}.yml + db/import/item_db.yml Name',
    chineseNames: 'public/ro/data/map-info twRO item/monster names, then docs/ro-asset-index/item-icons.json (tw); boss_monster mobs: public/ro/data/monster-names-tw.json; rAthena Name when missing',
  } });
const text = `${JSON.stringify(index)}\n`;
const gzip = gzipIndex(text);
if (process.argv.includes('--check')) {
  const current = await readFile(outputPath, 'utf8').catch(() => '');
  if (current !== text) throw new Error('RAINBOW_ITEM_INDEX_STALE');
  // Deflate bytes may differ between zlib builds, so the gzip is checked by its normalized
  // header and decoded content; byte equality with this build is reported only.
  const currentGzip = await readFile(`${outputPath}.gz`).catch(() => Buffer.alloc(0));
  let decoded = null;
  try { decoded = gunzipSync(currentGzip).toString('utf8'); } catch {}
  if (decoded !== text || !currentGzip.subarray(0, 10).equals(gzip.subarray(0, 10)))
    throw new Error('RAINBOW_ITEM_INDEX_GZIP_STALE');
  console.log(`RAINBOW_ITEM_INDEX_CURRENT gzipBytesIdentical=${currentGzip.equals(gzip)}`);
} else {
  await writeFile(outputPath, text);
  await writeFile(`${outputPath}.gz`, gzip);
}
console.log(`RAINBOW_ITEM_INDEX items=${index.items.length} maps=${Object.keys(index.maps).length} ` +
  `drops=${index.items.reduce((n, i) => n + i.drops.length, 0)} ` +
  `mvpDrops=${index.items.reduce((n, i) => n + (i.mvpDrops?.length ?? 0), 0)} cards=${index.items.filter((i) => i.card).length} ` +
  `mvpMobs=${Object.values(index.mobs).filter((m) => m[2]).length} bytes=${Buffer.byteLength(text)} gzipBytes=${gzip.length}`);
