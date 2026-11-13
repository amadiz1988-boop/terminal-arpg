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
import { RUNTIME_ROOT, aliasMap, assetKey, bakeGroundLight, bakeGroundWeight, compactGround, jsonBytes, legacyRemovesMagenta, lightImages, parseGround, parseManifest, parseWorldLight, readAsset, resolveGroundSource, selectAsset, sha256, verifyAltitude, weightImage } from './lib/odin-ground-pack.mjs';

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
  return packGround(options, await loadGroundMapSelection(options['--native-root']));
}

// The pack of one map selection. run is the codec process (Pillow, by its glue script); a test gives its own selection and codec.
export function packGround(options, selection, run = spawnSync) {
  const manifestBytes = readFileSync(join(options['--client-root'], 'MANIFEST.csv'));
  const { byKey, rowCount } = parseManifest(manifestBytes);
  const groundRows = [], missing = [], textureUse = new Map(), textureSources = new Map(), provenance = new Map();
  const lookup = (logical) => selectAsset(byKey, assetKey(Buffer.from(logical)));
  const checked = (row) => { provenance.set(row.key, row); return readAsset(options['--client-root'], row); };
  for (const map of selection.maps) {
    if (!/^[a-z0-9_]{1,31}$/.test(map)) throw Error('Unsafe projection map id');
    const sourceMap = resolveGroundSource(map, (id) => Boolean(lookup(`data\\${id}.gnd`)), selection.dimensions);
    if (!sourceMap) throw Error(`Missing GND without authorized alias: ${map}`);
    const gnd = lookup(`data\\${sourceMap}.gnd`), gat = lookup(`data\\${sourceMap}.gat`), rsw = lookup(`data\\${sourceMap}.rsw`);
    if (sourceMap !== map) missing.push({ map, reason: 'GND_NOT_IN_CLIENT_MANIFEST',
      fallback: 'borrowed-ground', sourceMap, note: `借用：${map}←${sourceMap}（使用者 11/04 指示）` });
    if (!gat) throw Error(`Missing GAT for ${sourceMap}`);
    if (!rsw) throw Error(`Missing RSW for ${sourceMap}`);
    const ground = parseGround(checked(gnd).bytes);
    verifyAltitude(checked(gat).bytes, ground);
    groundRows.push({ map, sourceMap, gnd, gat, rsw });
    for (const up of new Set(ground.surfaces)) {
      if (up < 0) continue;
      const key = ground.textureKeys[ground.tiles[up][0]];
      // Each texture once, under the first map that uses it: that map names it if the client has no such file.
      textureUse.set(key, textureUse.get(key) ?? map);
    }
  }
  for (const [key, map] of textureUse) {
    const row = selectAsset(byKey, key);
    if (!row) throw Error(`Missing texture in ${map}`);
    const { file } = checked(row); textureSources.set(key, { row, file, magenta: legacyRemovesMagenta(key) });
  }
  // One conversion per file: the same bytes under two names must be loaded alike (both blobs or both Targa), or the one file would be two textures.
  const bySha = new Map();
  for (const source of textureSources.values()) {
    const seen = bySha.get(source.row.sha256);
    if (seen && seen.magenta !== source.magenta) throw Error(`Texture loaded both with and without Legacy's magenta removal: ${source.row.logical}`);
    bySha.set(source.row.sha256, source);
  }
  const unique = [...bySha.values()].sort((a, b) => a.row.sha256.localeCompare(b.row.sha256, 'en'));
  const outputs = new Map(), convertedHashes = new Map(); let pillow = null;
  for (let i = 0; i < unique.length; i += 64) {
    const jobs = unique.slice(i, i + 64).map(({ row, file, magenta }) => ({ file, sha256: row.sha256, magenta }));
    const result = run(options['--python'], ['-I', join(import.meta.dirname, 'convert-odin-ground-textures.py')],
      { input: JSON.stringify(jobs), encoding: 'utf8', maxBuffer: 64 * 2 ** 20, timeout: 120000, windowsHide: true });
    if (result.status !== 0) throw Error(`Pillow conversion failed: ${result.error?.message ?? result.stderr}`);
    for (const line of result.stdout.trim().split(/\r?\n/)) {
      const image = JSON.parse(line), bytes = Buffer.from(image.data, 'base64'), hash = sha256(bytes);
      const path = `${RUNTIME_ROOT}/textures/${hash}.webp`;
      outputs.set(path, bytes); pillow = image.pillow;
      // alpha: the texture has holes, its own or its magenta taken out (the glue refuses partial alpha); the page keeps the light off them (Ground.fs:37-38 discard).
      convertedHashes.set(image.sourceSha256, { path: path.replace(/^public/, ''), width: image.width, height: image.height, ...(image.alpha ? { alpha: true } : {}) });
    }
    console.error(`textures ${Math.min(i + 64, unique.length)}/${unique.length}`);
  }
  const converted = new Map([...textureSources].map(([key, { row }]) => [key, convertedHashes.get(row.sha256)]));
  const maps = [], lightHashes = new Map(); let maxLayoutBytes = 0, maxGlowRgbaBytes = 0;
  // A picture is its pixels and its shape: the same bytes in another shape (two maps without coloured light, one 100x200 and one 200x100) are another picture.
  const lightKey = (width, height, hash) => `${width}x${height}:${hash}`;
  // Lossless, and proven so by the codec glue: the page reads these bytes back as numbers, not as a picture.
  function encodeLight(images) {
    const todo = new Map();
    for (const { rgba, width, height } of Object.values(images)) {
      const hash = sha256(rgba), key = lightKey(width, height, hash);
      if (!lightHashes.has(key)) todo.set(key, { rgba: rgba.toString('base64'), sha256: hash, width, height });
    }
    if (todo.size) {
      const result = run(options['--python'], ['-I', join(import.meta.dirname, 'convert-odin-ground-light.py')],
        { input: JSON.stringify([...todo.values()]), encoding: 'utf8', maxBuffer: 256 * 2 ** 20, timeout: 600000, windowsHide: true });
      if (result.status !== 0) throw Error(`Pillow light conversion failed: ${result.error?.message ?? result.stderr}`);
      for (const line of result.stdout.trim().split(/\r?\n/)) {
        const image = JSON.parse(line), bytes = Buffer.from(image.data, 'base64'), path = `${RUNTIME_ROOT}/light/${sha256(bytes)}.webp`;
        outputs.set(path, bytes); pillow = image.pillow;
        lightHashes.set(lightKey(image.width, image.height, image.sourceSha256), { path: path.replace(/^public/, ''), width: image.width, height: image.height });
      }
    }
    return Object.fromEntries(Object.entries(images).map(([name, { rgba, width, height }]) => [name, lightHashes.get(lightKey(width, height, sha256(rgba)))]));
  }
  for (const { map, sourceMap, gnd, rsw } of groundRows) {
    const groundBytes = checked(gnd).bytes, ground = parseGround(groundBytes);
    const layout = compactGround(ground, converted);
    // A borrowed map is its source's GND and RSW again: the same pictures by hash, so the same files and no second encode.
    const rswLight = parseWorldLight(checked(rsw).bytes);
    // The slope's light weight per GND corner, from the heights and this map's light direction (the floor is still drawn flat).
    const images = { ...lightImages(bakeGroundLight(groundBytes, ground), ground.width, ground.height), weight: weightImage(bakeGroundWeight(groundBytes, ground, rswLight)) };
    layout.light = { ...encodeLight(images), rsw: rswLight };
    console.error(`light ${maps.length + 1}/${groundRows.length}`);
    // The glow picture's RGBA, the largest light picture (not the page's state().lightBytes, which counts what it keeps as numbers).
    const glowRgbaBytes = layout.light.glow.width * layout.light.glow.height * 4;
    maxGlowRgbaBytes = Math.max(maxGlowRgbaBytes, glowRgbaBytes);
    const bytes = jsonBytes(layout), hash = sha256(bytes), path = `${RUNTIME_ROOT}/layouts/${hash}.json`;
    if (bytes.length > 8 * 2 ** 20) throw Error(`Layout exceeds 8MiB: ${map}`);
    outputs.set(path, bytes); maxLayoutBytes = Math.max(maxLayoutBytes, bytes.length);
    maps.push({ map, sourceMap, ...(sourceMap !== map ? { note: `借用：${map}←${sourceMap}（使用者 11/04 指示）` } : {}),
      path: path.replace(/^public/, ''), bytes: bytes.length, sha256: hash,
      width: layout.width, height: layout.height, textureCount: layout.textures.length,
      textureRgbaBytes: layout.textures.reduce((n, t) => n + t.width * t.height * 4, 0),
      gndSha256: gnd.sha256, rswSha256: rsw.sha256, glowRgbaBytes,
      light: [layout.light.glow.path, layout.light.shadow.path, layout.light.color.path, layout.light.weight.path] });
  }
  const files = [...outputs].sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256(bytes) }));
  const record = { schema: 'odin-ground-private-assets/1', format: 1,
    source: 'Licensed client GND top surfaces, their lightmaps and tile colors, RSW light and original textures, and the GND heights only as light weights baked per corner; payloads excluded from Git. No models; the floor is drawn flat.',
    selection, aliasMap, client: { manifestSha256: sha256(manifestBytes), manifestRows: rowCount },
    codec: { library: 'Pillow', version: pillow, format: 'WebP', quality: 82, method: 4, exact: true },
    lightCodec: { library: 'Pillow', version: pillow, format: 'WebP', lossless: true, quality: 75, method: 4, exact: true, verified: 'decoded bytes equal the input' },
    requestedCount: selection.maps.length, mapCount: maps.length, missing,
    fileCount: files.length, totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    textureFileCount: files.filter((f) => f.path.includes('/textures/')).length,
    lightFileCount: files.filter((f) => f.path.includes('/light/')).length,
    maxLayoutBytes, maxGlowRgbaBytes, maps, files,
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
