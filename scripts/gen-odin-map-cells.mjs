// G8L-211: per-map walkable cells for the Odin eye's Legacy PathFinding, from Native's map_cache (the data path.cpp searches on).
// node scripts/gen-odin-map-cells.mjs --check [--native-root <native>] [--out <dir>]   verify pins and every output byte
// node scripts/gen-odin-map-cells.mjs --write --native-root <native> [--select]          regenerate (--select recomputes the map list)
// node scripts/gen-odin-map-cells.mjs --verify-maps --native-root <server>               a deployed server: the recorded maps' cells only
// <native> is an origin/main snapshot with db/import/map_cache.dat built by tools/shared-service-hub/build.py (same as Web ci.yml).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { INVENTORY_PATH, exploreReachableMaps } from './lib/explore-maps.mjs';
import { DECKS } from '../ops/ro-stack/view-spots.mjs';
import { CODE_TYPES, ENTRY_BYTES, HEADER_BYTES, LIMITS, MAGIC, STORED, TYPE, cellCode, fnv1a } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';

const repo = resolve(import.meta.dirname, '..');
export const DEFAULT_OUT = join(repo, 'public/ro/data/odin-map-cells');
// rAthena map_readallmaps (src/map/map.cpp:3937-3940, 3984-3986): import first, then re/ (RENEWAL, src/config/renewal.hpp:24), then db/;
// the first cache holding a map wins. re/ and db/ are tracked files: pin their bytes. import/ is built by build.py with Python's zlib,
// whose compressed bytes depend on the zlib build, so it is pinned by its decoded content (name, size, every cell). re/ also carries the
// view spots (Native tools/view-spot, the g8lv_ copies of four fields already packed here): pinned decoded without them.
export const PINS = Object.freeze([
  { path: 'db/import/map_cache.dat', pin: 'decoded', sha256: 'f7de9736b88a1c120efaa934f0bd2e4a3f210c33109d52ef5a022cb8b3bc8976' },
  { path: 'db/re/map_cache.dat', pin: 'decoded', sha256: '2fe94edb75ee5e5248159e4afca7d95444e49a5167f99fcbb771fb8740530265' },
  { path: 'db/map_cache.dat', pin: 'file', sha256: '00d277d00e70f476ceef9608f0b45a2a85bfc5ebf1fabf92f46e86f63648282e' },
]);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// doc/map_cache.txt; the main header is 8 bytes on disk (uint32 + uint16 + padding, map.cpp:164-175, build.py '<IH2x').
export function parseMapCacheFile(bytes) {
  const maps = [];
  const count = bytes.readUInt16LE(4);
  let offset = 8;
  for (let i = 0; i < count; i++) {
    if (offset + 20 > bytes.length) throw Error('map_cache truncated');
    const name = bytes.subarray(offset, offset + 12).toString('latin1').split('\0')[0];
    const width = bytes.readInt16LE(offset + 12), height = bytes.readInt16LE(offset + 14), length = bytes.readInt32LE(offset + 16);
    const start = offset + 20, end = start + length;
    if (!name || width <= 0 || height <= 0 || length <= 0 || end > bytes.length) throw Error(`map_cache entry ${i} invalid`);
    maps.push({ name, width, height, compressed: bytes.subarray(start, end) });
    offset = end;
  }
  return maps;
}

function decodedDigest(maps) {
  const hash = createHash('sha256');
  for (const map of maps) {
    if (map.name.startsWith('g8lv_')) continue;
    const head = Buffer.alloc(4); head.writeUInt16LE(map.width, 0); head.writeUInt16LE(map.height, 2);
    hash.update(map.name).update('\0').update(head).update(inflateSync(map.compressed));
  }
  return hash.digest('hex');
}

// Pinned caches in rAthena's lookup order; throws on any pin drift unless pinned is false (--verify-maps).
export function loadPinnedCaches(nativeRoot, pins = PINS, { pinned = true } = {}) {
  const merged = new Map(), sources = [];
  for (const pin of pins) {
    const bytes = readFileSync(join(nativeRoot, pin.path)), maps = parseMapCacheFile(bytes);
    const actual = pin.pin === 'file' ? sha256(bytes) : decodedDigest(maps);
    if (pinned && actual !== pin.sha256) throw Error(`PIN_MISMATCH ${pin.path} ${pin.pin} expected ${pin.sha256} actual ${actual}`);
    sources.push({ path: pin.path, pin: pin.pin, sha256: pin.sha256 });
    for (const map of maps) if (!merged.has(map.name)) merged.set(map.name, { ...map, source: pin.path });
  }
  for (const { targetMap, scene, own } of Object.values(DECKS)) if (own && merged.has(targetMap)) merged.set(scene, { ...merged.get(targetMap), name: scene });
  return { merged, sources };
}

// Raw rAthena gat values of one map, row-major (x + y * width), as map_readfromcache decodes them.
export function rawCells(entry) {
  const cells = inflateSync(entry.compressed);
  if (cells.length !== entry.width * entry.height) throw Error(`${entry.name}: decoded ${cells.length} != ${entry.width}x${entry.height}`);
  return cells;
}

export function encodePack(entry) {
  const { width, height } = entry, cells = rawCells(entry), b = LIMITS.block;
  const blocksX = Math.ceil(width / b), blocksY = Math.ceil(height / b);
  const header = Buffer.alloc(HEADER_BYTES + blocksX * blocksY * ENTRY_BYTES), runs = [];
  header.writeUInt32LE(MAGIC, 0); header.writeUInt16LE(width, 4); header.writeUInt16LE(height, 6); header.writeUInt8(b, 8);
  header.writeUInt16LE(blocksX, 10); header.writeUInt16LE(blocksY, 12);
  let payload = 0, stored = 0;
  for (let by = 0; by < blocksY; by++) for (let bx = 0; bx < blocksX; bx++) {
    const bw = Math.min(b, width - bx * b), bh = Math.min(b, height - by * b), codes = new Uint8Array(bw * bh);
    for (let row = 0; row < bh; row++) {
      const start = bx * b + (by * b + row) * width;
      codes.set(cells.subarray(start, start + bw).map(cellCode), row * bw);
    }
    const at = HEADER_BYTES + (by * blocksX + bx) * ENTRY_BYTES;
    if (codes.every((code) => code === codes[0])) { header.writeUInt8(codes[0], at); continue; }
    const out = [];
    for (let i = 0; i < codes.length;) {
      let run = 1;
      while (codes[i + run] === codes[i] && run < 64) run++;
      out.push(codes[i] << 6 | run - 1); i += run;
    }
    header.writeUInt8(STORED, at); header.writeUInt32LE(payload, at + 4); header.writeUInt32LE(out.length, at + 8);
    header.writeUInt32LE(fnv1a(codes), at + 12);
    runs.push(Buffer.from(out)); payload += out.length; stored++;
  }
  const bytes = Buffer.concat([header, ...runs]);
  if (bytes.length > LIMITS.packBytes) throw Error(`${entry.name}: pack ${bytes.length} > ${LIMITS.packBytes}`);
  return { bytes, blocksX, blocksY, stored };
}

const sortedJson = (value) => JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v, 2) + '\n';

// Same selection the Odin ground pack and world map use: every map a player can stand on (farm rows + towns incl. g8l_hub), and every map the
// explore view reaches without a fight (scripts/lib/explore-maps.mjs: towns, the monster-free maps their warps lead to, interiors).
export async function selectMaps(nativeRoot, merged) {
  const agent = (name) => import(pathToFileURL(join(repo, 'ops/ro-stack/persistent-agent', name)).href);
  const [{ buildWorldMapTeleportCatalog, parseTownMapFlags, readBlockedWorldMaps }, { buildPlayerWorldMapProjection }, { loadWarpGraph }] =
    await Promise.all([agent('world-map-teleport-catalog.mjs'), agent('player-world-map-projection.mjs'), agent('map-route.mjs')]);
  const readJson = (file) => JSON.parse(readFileSync(join(repo, file), 'utf8').replace(/^﻿/, ''));
  const publicRoot = join(repo, 'public'), mapInfo = readJson('public/ro/data/map-info.json');
  const mapNames = readJson('public/ro/data/map-names.json').entries;
  const sourceIndex = readJson('ops/ro-stack/persistent-agent/world-map-teleport-source.json');
  const mapCache = new Map([...merged].map(([name, e]) => [name, { width: e.width, height: e.height, compressed: e.compressed }]));
  const nativeText = (name) => readFile(join(nativeRoot, name), 'utf8');
  const flags = async (files, parse) => new Set((await Promise.all(files.map(async (f) => [...parse(await nativeText(f))]))).flat());
  const townFlagMaps = await flags(['npc/mapflag/town.txt', 'npc/re/mapflag/town.txt'], parseTownMapFlags);
  const blockedFlagMaps = await readBlockedWorldMaps(nativeRoot);
  const graph = await loadWarpGraph(nativeRoot);
  const catalog = await buildWorldMapTeleportCatalog({ mapInfo, mapCache, graph, publicRoot, townFlagMaps, blockedFlagMaps, mapNames, sourceIndex });
  const savedPointSources = await Promise.all(['npc/kafras/kafras.txt', 'npc/re/kafras/kafras.txt']
    .map(async (path) => ({ path, text: await nativeText(path) })));
  const projection = buildPlayerWorldMapProjection({ mapInfo, catalog, mapCache, graph, townFlagMaps, mapNames, sourceIndex, savedPointSources });
  const explore = exploreReachableMaps({ records: readJson(INVENTORY_PATH).records, graph }); // a map outside map_cache fails buildOutputs
  return [...new Set([...projection.rows.keys(), ...explore, ...Object.values(DECKS).map(deck => deck.scene)])].sort((a, b) => (a < b ? -1 : 1)); // map ids are unique: no equal case
}

export function buildOutputs(merged, sources, maps) {
  const files = new Map(), index = {};
  for (const name of maps) {
    if (!/^[a-z0-9_@-]{1,24}$/.test(name)) throw Error(`unsafe map id ${name}`);
    const entry = merged.get(name);
    if (!entry) throw Error(`${name}: not in any pinned map_cache`);
    const pack = encodePack(entry);
    files.set(`${name}.bin`, pack.bytes);
    index[name] = { source: entry.source, width: entry.width, height: entry.height, blocksX: pack.blocksX, blocksY: pack.blocksY,
      storedBlocks: pack.stored, uniformBlocks: pack.blocksX * pack.blocksY - pack.stored, bytes: pack.bytes.length, sha256: sha256(pack.bytes) };
  }
  files.set('index.json', Buffer.from(sortedJson({ schemaVersion: 1, generator: 'scripts/gen-odin-map-cells.mjs', format: 'OMC1',
    blockSize: LIMITS.block, legacyTypes: { ...TYPE }, codeTypes: [...CODE_TYPES], sources,
    selection: { authority: 'buildPlayerWorldMapProjection(...).rows (farmRows + townRows), same inputs as generate-odin-ground-pack.mjs, + exploreReachableMaps (scripts/lib/explore-maps.mjs)', maps },
    maps: index })));
  return files;
}

export async function run(argv, log = console.log) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const mode = argv.includes('--write') ? 'write' : argv.includes('--check') ? 'check' : argv.includes('--verify-maps') ? 'verify' : null;
  if (!mode) throw Error('usage: --check | --write [--select] | --verify-maps --native-root <dir> [--out <dir>]');
  const nativeRoot = arg('--native-root') ?? process.env.G108_NATIVE_ROOT ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
  if (!nativeRoot) throw Error('NATIVE_ROOT_REQUIRED: pass --native-root or set G108_NATIVE_ROOT');
  const out = resolve(arg('--out') ?? DEFAULT_OUT);
  const { merged, sources } = loadPinnedCaches(nativeRoot, PINS, { pinned: mode !== 'verify' });
  const recorded = existsSync(join(out, 'index.json')) ? JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).selection.maps : null;
  const maps = mode === 'write' && (argv.includes('--select') || !recorded) ? await selectMaps(nativeRoot, merged) : recorded;
  if (!maps) throw Error(`MISSING_INDEX ${join(out, 'index.json')}`);
  if (mode === 'verify') {
    // A server's import cache merges other maps (krm-rollover-admission.mjs:788-796), so its file pin never matches; each recorded
    // map is compared by what the packs carry instead: size and every cell's Legacy code, from the first cache in rAthena order.
    const drift = maps.filter((name) => !merged.has(name) || !encodePack(merged.get(name)).bytes.equals(readFileSync(join(out, `${name}.bin`))));
    if (drift.length) throw Error(`MAP_DRIFT ${drift.length}: ${drift.slice(0, 10).join(', ')}`);
    log(`odin-map-cells verify-maps OK: ${maps.length} maps`);
    return;
  }
  const files = buildOutputs(merged, sources, maps);
  const present = existsSync(out) ? readdirSync(out) : [];
  if (mode === 'check') {
    const drift = [];
    for (const [name, bytes] of files) if (!present.includes(name) || !readFileSync(join(out, name)).equals(bytes)) drift.push(name);
    for (const name of present) if (!files.has(name)) drift.push(`unexpected ${name}`);
    if (drift.length) throw Error(`STALE ${drift.length}: ${drift.slice(0, 10).join(', ')}`);
    log(`odin-map-cells check OK: ${maps.length} maps, ${files.size} files`);
    return;
  }
  mkdirSync(out, { recursive: true });
  // Packs are rewritten whole; anything else in the directory is left alone.
  for (const name of present) if (name.endsWith('.bin')) rmSync(join(out, name));
  for (const [name, bytes] of files) writeFileSync(join(out, name), bytes);
  log(`odin-map-cells wrote ${maps.length} maps, ${[...files.values()].reduce((n, b) => n + b.length, 0)} bytes`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
