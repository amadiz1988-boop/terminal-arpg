// Shared assembly of the world-map teleport catalog inputs.
//
// Same inputs, same order as dashboard.mjs (world-map teleport catalog block):
// rAthena town / nowarpto / restricted / gvg / battleground map flags, the
// canonical teleport source index, the rAthena map cache, the live warp graph
// and Traditional Chinese map names. Any process that needs the catalog
// (Dashboard, Life Director) must use this module so both see the same legal
// destinations and landings.
//
// Technical debt tracked in Linear G8L-79: dashboard.mjs still carries its own
// copy of parseRathenaMapCache and of this assembly; it must switch to this
// module in a coordinated A/F change. Until then keep both byte-for-byte
// equivalent in behavior.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildWorldMapTeleportCatalog, parseBlockedWorldMapFlags, parseTownMapFlags } from './world-map-teleport-catalog.mjs';
import { loadWarpGraph } from './map-route.mjs';

export function parseRathenaMapCache(bytes) {
  const maps = new Map();
  if (bytes.length < 8) return maps;
  const mapCount = bytes.readUInt16LE(4);
  let offset = 8;
  for (let index = 0; index < mapCount; index += 1) {
    if (offset + 20 > bytes.length) break;
    const name = bytes.subarray(offset, offset + 12).toString('ascii').replace(/\0.*$/, '');
    const width = bytes.readInt16LE(offset + 12);
    const height = bytes.readInt16LE(offset + 14);
    const compressedLength = bytes.readInt32LE(offset + 16);
    const compressedStart = offset + 20;
    const compressedEnd = compressedStart + compressedLength;
    if (!name || width <= 0 || height <= 0 || compressedLength <= 0 || compressedEnd > bytes.length) break;
    maps.set(name, { width, height, compressed: bytes.subarray(compressedStart, compressedEnd) });
    offset = compressedEnd;
  }
  return maps;
}

export async function loadRathenaMapCache(rathenaRoot) {
  const maps = new Map();
  for (const path of [
    join(rathenaRoot, 'db', 'import', 'map_cache.dat'),
    join(rathenaRoot, 'db', 're', 'map_cache.dat'),
    join(rathenaRoot, 'db', 'map_cache.dat'),
  ]) {
    try {
      for (const [name, map] of parseRathenaMapCache(await readFile(path)))
        if (!maps.has(name)) maps.set(name, map);
    } catch { /* An optional cache may be absent; continue to the next source. */ }
  }
  return maps;
}

const BLOCKED_FLAG_FILES = Object.freeze([
  'npc/mapflag/nowarpto.txt', 'npc/re/mapflag/nowarpto.txt',
  'npc/mapflag/restricted.txt', 'npc/re/mapflag/restricted.txt',
  'npc/mapflag/gvg.txt', 'npc/re/mapflag/gvg.txt',
  'npc/mapflag/battleground.txt',
]);

// root: terminal-arpg checkout; rathenaRoot: the rAthena runtime tree the
// map-server loads; publicRoot defaults to <root>/public.
export async function loadWorldMapTeleportContext({ root, rathenaRoot, publicRoot = join(root, 'public') }) {
  const text = (path) => readFile(join(rathenaRoot, path), 'utf8').catch(() => '');
  const mapInfo = JSON.parse(await readFile(join(publicRoot, 'ro', 'data', 'map-info.json'), 'utf8'));
  const mapNames = JSON.parse(await readFile(join(publicRoot, 'ro/data/map-names.json'), 'utf8')).entries;
  const graph = await loadWarpGraph(rathenaRoot).catch(() => new Map());
  const townFlagMaps = new Set([
    ...parseTownMapFlags(await text('npc/mapflag/town.txt')),
    ...parseTownMapFlags(await text('npc/re/mapflag/town.txt')),
  ]);
  const blockedFlagMaps = new Set((await Promise.all(BLOCKED_FLAG_FILES.map(async (path) =>
    [...parseBlockedWorldMapFlags(await text(path))]))).flat());
  const catalog = await buildWorldMapTeleportCatalog({
    mapInfo,
    sourceIndex: JSON.parse(await readFile(join(root, 'ops/ro-stack/persistent-agent/world-map-teleport-source.json'), 'utf8')),
    mapCache: await loadRathenaMapCache(rathenaRoot),
    graph,
    publicRoot,
    townFlagMaps,
    blockedFlagMaps,
    mapNames,
  });
  return { mapInfo, mapNames, graph, catalog };
}
