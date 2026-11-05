// Licensed payloads NEVER enter Git. Explicit paths only; --check regenerates and verifies every staged byte.
// node scripts/generate-odin-ground-pack.mjs --write|--check --client-root <extracted-client>
//   --native-root <pinned-native-snapshot> --stage <new-private-stage> --record <record.json> --python <python>
// node scripts/generate-odin-ground-pack.mjs --parse <file.gnd> (public parser diagnostic)
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildWorldMapTeleportCatalog, parseTownMapFlags, parseBlockedWorldMapFlags } from '../ops/ro-stack/persistent-agent/world-map-teleport-catalog.mjs';
import { buildPlayerWorldMapProjection } from '../ops/ro-stack/persistent-agent/player-world-map-projection.mjs';
import { loadWarpGraph } from '../ops/ro-stack/persistent-agent/map-route.mjs';
import { parseMapCache } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
import { RUNTIME_ROOT, aliasMap, assetKey, compactGround, jsonBytes, parseGround, parseManifest, readAsset, resolveGroundSource, selectAsset, sha256, verifyAltitude } from './lib/odin-ground-pack.mjs';

const repo = resolve(import.meta.dirname, '..');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
export async function loadGroundMapSelection(nativeRoot) {
  const publicRoot = join(repo, 'public');
  const mapInfo = readJson(join(publicRoot, 'ro/data/map-info.json'));
  const mapNames = readJson(join(publicRoot, 'ro/data/map-names.json')).entries;
  const sourceIndex = readJson(join(repo, 'ops/ro-stack/persistent-agent/world-map-teleport-source.json'));
  const mapCache = new Map(), cacheHashes = [];
  for (const name of ['db/import/map_cache.dat', 'db/re/map_cache.dat', 'db/map_cache.dat']) {
    const bytes = readFileSync(join(nativeRoot, name));
    cacheHashes.push({ path: name, sha256: sha256(bytes) });
    for (const [id, entry] of parseMapCache(bytes)) if (!mapCache.has(id)) mapCache.set(id, entry);
  }
  const nativeText = (name) => readFile(join(nativeRoot, name), 'utf8');
  const townFlagMaps = new Set((await Promise.all(['npc/mapflag/town.txt', 'npc/re/mapflag/town.txt']
    .map(async (name) => [...parseTownMapFlags(await nativeText(name))]))).flat());
  const blockedFlagMaps = new Set((await Promise.all(['npc/mapflag/nowarpto.txt', 'npc/re/mapflag/nowarpto.txt',
    'npc/mapflag/gvg.txt', 'npc/re/mapflag/gvg.txt', 'npc/mapflag/battleground.txt']
    .map(async (name) => [...parseBlockedWorldMapFlags(await nativeText(name))]))).flat());
  const graph = await loadWarpGraph(nativeRoot);
  const catalog = await buildWorldMapTeleportCatalog({ mapInfo, mapCache, graph, publicRoot, townFlagMaps, blockedFlagMaps, mapNames, sourceIndex });
  const savedPointSources = await Promise.all(['npc/kafras/kafras.txt', 'npc/re/kafras/kafras.txt']
    .map(async (path) => ({ path, text: await nativeText(path) })));
  const projection = buildPlayerWorldMapProjection({ mapInfo, catalog, mapCache, graph, townFlagMaps, mapNames, sourceIndex, savedPointSources });
  const maps = [...projection.farmRows.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  if (!maps.length) throw Error('World-map projection has no farm maps');
  const dimensions = Object.fromEntries([...mapCache].map(([map, { width, height }]) => [map, { width, height }]));
  return { maps, dimensions: Object.fromEntries(maps.map((map) => [map, dimensions[map]])),
    authority: 'buildWorldMapTeleportCatalog + buildPlayerWorldMapProjection.farmRows',
    selectionSha256: sha256(jsonBytes({ maps, catalog: [...catalog], cacheHashes,
      mapInfo, sourceIndex, graph: [...graph], savedPointSources })) };
}

export function putImmutable(root, name, bytes, check = false) {
  const target = join(root, name);
  const inside = relative(resolve(root), resolve(target));
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw Error('Output path escapes stage root');
  if (existsSync(target)) {
    if (!lstatSync(target).isFile() || lstatSync(target).isSymbolicLink() || !readFileSync(target).equals(bytes))
      throw Error(`Immutable output drift (will not overwrite): ${name}`);
    return;
  }
  if (check) throw Error(`Missing staged output: ${name}`);
  mkdirSync(dirname(target), { recursive: true });
  const rel = relative(realpathSync(root), realpathSync(dirname(target)));
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('Stage directory escapes root');
  writeFileSync(target, bytes, { flag: 'wx' });
}

export async function generateGroundPack(options) {
  const selection = await loadGroundMapSelection(options['--native-root']);
  const manifestBytes = readFileSync(join(options['--client-root'], 'MANIFEST.csv'));
  const { byKey, rowCount } = parseManifest(manifestBytes);
  const groundRows = [], missing = [], textureSources = new Map(), provenance = new Map();
  const lookup = (logical) => selectAsset(byKey, assetKey(Buffer.from(logical)));
  const checked = (row) => { provenance.set(row.key, row); return readAsset(options['--client-root'], row); };
  for (const map of selection.maps) {
    if (!/^[a-z0-9_]{1,31}$/.test(map)) throw Error('Unsafe projection map id');
    const sourceMap = resolveGroundSource(map, (id) => Boolean(lookup(`data\\${id}.gnd`)), selection.dimensions);
    if (!sourceMap) throw Error(`Missing GND without authorized alias: ${map}`);
    const gnd = lookup(`data\\${sourceMap}.gnd`), gat = lookup(`data\\${sourceMap}.gat`);
    if (sourceMap !== map) missing.push({ map, reason: 'GND_NOT_IN_CLIENT_MANIFEST',
      fallback: 'borrowed-ground', sourceMap, note: `借用：${map}←${sourceMap}（使用者 11/04 指示）` });
    if (!gat) throw Error(`Missing GAT for ${sourceMap}`);
    const ground = parseGround(checked(gnd).bytes);
    verifyAltitude(checked(gat).bytes, ground);
    groundRows.push({ map, sourceMap, gnd, gat });
    for (const up of new Set(ground.surfaces)) {
      if (up < 0) continue;
      const key = ground.textureKeys[ground.tiles[up][0]];
      if (!textureSources.has(key)) {
        const row = selectAsset(byKey, key);
        if (!row) throw Error(`Missing texture in ${map}`);
        const { file } = checked(row); textureSources.set(key, { row, file });
      }
    }
  }
  const unique = [...new Map([...textureSources.values()].map((v) => [v.row.sha256, v])).values()]
    .sort((a, b) => a.row.sha256.localeCompare(b.row.sha256, 'en'));
  const outputs = new Map(), convertedHashes = new Map(); let pillow = null;
  for (let i = 0; i < unique.length; i += 64) {
    const jobs = unique.slice(i, i + 64).map(({ row, file }) => ({ file, sha256: row.sha256 }));
    const result = spawnSync(options['--python'], ['-I', join(import.meta.dirname, 'convert-odin-ground-textures.py')],
      { input: JSON.stringify(jobs), encoding: 'utf8', maxBuffer: 64 * 2 ** 20, timeout: 120000, windowsHide: true });
    if (result.status !== 0) throw Error(`Pillow conversion failed: ${result.error?.message ?? result.stderr}`);
    for (const line of result.stdout.trim().split(/\r?\n/)) {
      const image = JSON.parse(line), bytes = Buffer.from(image.data, 'base64'), hash = sha256(bytes);
      const path = `${RUNTIME_ROOT}/textures/${hash}.webp`;
      outputs.set(path, bytes); pillow = image.pillow;
      convertedHashes.set(image.sourceSha256, { path: path.replace(/^public/, ''), width: image.width, height: image.height });
    }
    console.error(`textures ${Math.min(i + 64, unique.length)}/${unique.length}`);
  }
  const converted = new Map([...textureSources].map(([key, { row }]) => [key, convertedHashes.get(row.sha256)]));
  const maps = []; let maxLayoutBytes = 0;
  for (const { map, sourceMap, gnd } of groundRows) {
    const layout = compactGround(parseGround(checked(gnd).bytes), converted);
    const bytes = jsonBytes(layout), hash = sha256(bytes), path = `${RUNTIME_ROOT}/layouts/${hash}.json`;
    if (bytes.length > 8 * 2 ** 20) throw Error(`Layout exceeds 8MiB: ${map}`);
    outputs.set(path, bytes); maxLayoutBytes = Math.max(maxLayoutBytes, bytes.length);
    maps.push({ map, sourceMap, ...(sourceMap !== map ? { note: `借用：${map}←${sourceMap}（使用者 11/04 指示）` } : {}),
      path: path.replace(/^public/, ''), bytes: bytes.length, sha256: hash,
      width: layout.width, height: layout.height, textureCount: layout.textures.length,
      textureRgbaBytes: layout.textures.reduce((n, t) => n + t.width * t.height * 4, 0),
      gndSha256: gnd.sha256 });
  }
  const files = [...outputs].sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256(bytes) }));
  const record = { schema: 'odin-ground-private-assets/1', format: 1,
    source: 'Licensed client GND top surfaces and original textures; payloads excluded from Git. No models, heights, lightmaps or tile colors.',
    selection, aliasMap, client: { manifestSha256: sha256(manifestBytes), manifestRows: rowCount },
    codec: { library: 'Pillow', version: pillow, format: 'WebP', quality: 82, method: 4, exact: true },
    requestedCount: selection.maps.length, mapCount: maps.length, missing,
    fileCount: files.length, totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    textureFileCount: files.filter((f) => f.path.endsWith('.webp')).length,
    maxLayoutBytes, maps, files,
    textureSources: [...textureSources.values()].map(({ row }) => ({ logical: row.logical,
      sourceSha256: row.sha256, ...convertedHashes.get(row.sha256) })).sort((a, b) => a.logical.localeCompare(b.logical, 'en')),
    inputs: [...provenance.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'))
      .map(({ logical, source, bytes, sha256 }) => ({ logical, source, bytes, sha256 })) };
  return { record, outputs };
}

export function writeRuntimeIndex(record, file, check = false) {
  const maps = {};
  for (const row of record.maps) {
    if (!/^[a-z0-9_]{1,31}$/.test(row.map) || !/^\/ro\/client\/ground\/layouts\/[a-f\d]{64}\.json$/.test(row.path) || Object.hasOwn(maps, row.map))
      throw Error('Invalid runtime ground mapping');
    maps[row.map] = row.path;
  }
  const text = `${JSON.stringify({ version: 1, maps }, null, 1)}\n`;
  if (check) {
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) throw Error('Ground runtime index drift');
  } else { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); }
}

export async function main(args) {
  if (args[0] === '--index-only') {
    if (args.length !== 6 || !['--write', '--check'].includes(args[1]) || args[2] !== '--record' || args[4] !== '--index')
      throw Error('Usage: --index-only --write|--check --record <record> --index <index>');
    writeRuntimeIndex(readJson(args[3]), args[5], args[1] === '--check');
    console.log('PASS runtime index'); return;
  }
  if (args[0] === '--parse' && args.length === 2) {
    console.log(JSON.stringify(parseGround(readFileSync(args[1])))); return;
  }
  const mode = args[0];
  if (!['--write', '--check'].includes(mode)) throw Error('Usage: --parse <gnd> OR --write|--check --client-root <dir> --native-root <dir> --stage <dir> --record <json> --python <executable>');
  const options = {}, allowed = new Set(['--client-root', '--native-root', '--stage', '--record', '--python']);
  for (let i = 1; i < args.length; i += 2) {
    if (!allowed.has(args[i]) || !args[i + 1] || args[i + 1].startsWith('--') || options[args[i]]) throw Error(`Invalid argument: ${args[i]}`);
    options[args[i]] = args[i + 1];
  }
  for (const name of allowed) if (!options[name]) throw Error(`Required argument: ${name}`);
  const { record, outputs } = await generateGroundPack(options);
  const text = `${JSON.stringify(record, null, 1)}\n`, recordFile = options['--record'];
  if (mode === '--check' && (!existsSync(recordFile) || readFileSync(recordFile, 'utf8') !== text)) throw Error('Ground record drift');
  for (const [path, bytes] of outputs) putImmutable(options['--stage'], path, bytes, mode === '--check');
  if (mode === '--write') { mkdirSync(dirname(recordFile), { recursive: true }); writeFileSync(recordFile, text); }
  writeRuntimeIndex(record, join(repo, 'public/ro/data/odin-ground-index.json'), mode === '--check');
  console.log(JSON.stringify({ result: 'PASS', requested: record.requestedCount, maps: record.mapCount,
    missing: record.missing, files: record.fileCount, bytes: record.totalBytes,
    textures: record.textureFileCount, maxLayoutBytes: record.maxLayoutBytes, recordSha256: sha256(Buffer.from(text)) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
