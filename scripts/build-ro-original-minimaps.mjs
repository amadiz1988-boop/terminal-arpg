// The original client's minimap pictures (data/texture/유저인터페이스/map/<map>.bmp) as the minimap library the LOG minimap
// (original-minimap.js) and the explore minimap (odin-minimap.mjs) draw: /ro/client/minimaps/<map>.png + manifest.json.
//   RO_CLIENT_FULL=<ro-client-full (MANIFEST.csv + extract/raw)> node scripts/build-ro-original-minimaps.mjs [--stage <private-dir>]
// Which maps (12/06 asset-speed, the one list both per-map generators share): the map-cell index's selection (public/ro/data/odin-map-cells/
// index.json, scripts/gen-odin-map-cells.mjs: farm rows, towns, and the explore maps of scripts/lib/explore-maps.mjs), plus the earlier release
// classes (the standard farm registry, the special transport backlog, the acceptance samples). A map whose client has no minimap picture is
// listed ORIGINAL_ASSET_MISSING, and the minimaps draw no picture for it, as Legacy's MiniMap does when its bmp does not load
// (roBrowserLegacy UI/Components/MiniMap/MiniMapCommon.js:217-229; odin-minimap.mjs draws only the arrow then).
// Append only: an entry already AVAILABLE keeps its picture and bytes (its PNG is deployed under that hash); only maps without one are read from
// the client. PNG: the bitmap's exact RGB, the magenta key (255, 0, 255) transparent (as the earlier System.Drawing MakeTransparent conversion).
// Output: public/ro/client/minimaps/<map>.png (.gitignore'd) and, with --stage, <dir>/public/ro/client/minimaps/<map>.png for the private asset
// release; manifest.json and docs/ro-asset-index/maps.json (tracked).
import { assertDeployablePath } from '../ops/ro-stack/local-ingest-policy.mjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { clientFile, readClientManifest } from './lib/odin-rbl-assets.mjs';
import { decodeBmp } from './lib/odin-fx-codecs.mjs';
import { rblKey } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const repo = resolve(import.meta.dirname, '..');
const clientRoot = process.env.RO_CLIENT_FULL;
const at = process.argv.indexOf('--stage');
const stage = at > 0 ? resolve(process.argv[at + 1]) : null;
if (!clientRoot || !existsSync(join(clientRoot, 'MANIFEST.csv'))) throw new Error('RO_CLIENT_FULL is required (the unpacked client with MANIFEST.csv)');
const outputRoot = join(repo, 'public', 'ro', 'client', 'minimaps');
const manifestPath = join(outputRoot, 'manifest.json');
const mapIndexPath = join(repo, 'docs', 'ro-asset-index', 'maps.json');
for (const root of [repo, outputRoot, ...(stage ? [stage] : [])]) assertDeployablePath(root);
const json = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
const hashBytes = (bytes) => createHash('sha256').update(bytes).digest('hex');
// 유저인터페이스 in cp949, as the client's GRF names it (the manifest keys hold those bytes read as latin1, odin-rbl-assets.mjs).
const INTERFACE = '\xc0\xaf\xc0\xfa\xc0\xce\xc5\xcd\xc6\xe4\xc0\xcc\xbd\xba';
const acceptanceMaps = ['prontera', 'prt_fild05', 'prt_fild08', 'pay_dun00'];

const releaseRegistry = json(join(repo, 'ops', 'ro-stack', 'persistent-agent', 'standard-farm-map-release-registry.json'));
const standardMaps = releaseRegistry.maps
  .filter((entry) => entry.farmSelectionAvailable === true && entry.availabilityReason === 'STANDARD_ROUTE_READY')
  .map((entry) => entry.map);
const specialTransportMaps = (releaseRegistry.specialTransportBacklog ?? []).map((entry) => entry.MAP).filter(Boolean);
const exploreMaps = json(join(repo, 'public', 'ro', 'data', 'odin-map-cells', 'index.json')).selection.maps;
if (standardMaps.length !== 136) throw new Error(`Expected 136 standard release maps, received ${standardMaps.length}`);
if (specialTransportMaps.length !== 24) throw new Error(`Expected 24 special transport maps, received ${specialTransportMaps.length}`);
const requestedMaps = [...new Set([...standardMaps, ...specialTransportMaps, ...acceptanceMaps, ...exploreMaps])].sort();

const previous = existsSync(manifestPath) ? json(manifestPath) : { entries: [] };
const kept = new Map(previous.entries.filter((entry) => entry.availability === 'AVAILABLE').map((entry) => [entry.map, entry]));
const manifest = readClientManifest(clientRoot);
const standardSet = new Set(standardMaps), specialSet = new Set(specialTransportMaps), acceptanceSet = new Set(acceptanceMaps);
const entries = [];
for (const map of requestedMaps) {
  if (!/^[a-z0-9_@-]{1,24}$/.test(map)) throw new Error(`unsafe map id ${map}`);
  const releaseClass = standardSet.has(map) ? 'STANDARD_FARM_MAP_RELEASE' : specialSet.has(map) ? 'SPECIAL_TRANSPORT_HOLD'
    : acceptanceSet.has(map) ? 'VISUAL_ACCEPTANCE_SAMPLE' : 'EXPLORE_REACHABLE';
  if (kept.has(map)) { entries.push({ ...kept.get(map), releaseClass }); continue; }
  const row = manifest.rows.get(rblKey(`data/texture/${INTERFACE}/map/${map}.bmp`));
  if (!row) {
    entries.push({ map, releaseClass, sourceAsset: null, sourceArchive: null, sourceFormat: 'BMP', sourceVersion: 'Ragnarok.exe 2.0.0.1',
      sourceHash: null, webAsset: null, width: null, height: null, outputHash: null, availability: 'ORIGINAL_ASSET_MISSING' });
    continue;
  }
  const bmp = readFileSync(clientFile(clientRoot, row));
  const sourceHash = hashBytes(bmp);
  if (sourceHash !== row.sha256) throw new Error(`client file differs from its manifest row: ${row.path}`);
  const { width, height, rgba } = decodeBmp(bmp);
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] === 255 && rgba[i + 1] === 0 && rgba[i + 2] === 255) rgba[i + 3] = 0;
  const png = await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
  const outputHash = hashBytes(png);
  for (const root of [outputRoot, ...(stage ? [join(stage, 'public', 'ro', 'client', 'minimaps')] : [])]) {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, `${map}.png`), png);
  }
  entries.push({ map, releaseClass, sourceAsset: row.path.replaceAll('\\', '/'), sourceArchive: row.source, sourceFormat: 'BMP',
    sourceVersion: 'Ragnarok.exe 2.0.0.1', sourceHash, archiveHash: null, webAsset: `/ro/client/minimaps/${map}.png?v=${outputHash.slice(0, 16)}`,
    width, height, outputHash, availability: 'AVAILABLE', conversion: 'BMP to PNG; exact RGB preserved; magenta key made transparent' });
}

const summarize = (maps) => {
  const wanted = new Set(maps), selected = entries.filter((entry) => wanted.has(entry.map));
  const available = selected.filter((entry) => entry.availability === 'AVAILABLE').length;
  return { count: selected.length, available, missing: selected.length - available };
};
writeFileSync(manifestPath, `${JSON.stringify({
  ...previous,
  schemaVersion: 1,
  taskId: 'RO_ORIGINAL_COLOR_MINIMAP_V1',
  generatedAt: new Date().toISOString(),
  sourceClientFull: { manifestSha256: manifest.sha256 },
  coverage: {
    standardFarmRelease: summarize(standardMaps),
    specialTransportHold: summarize(specialTransportMaps),
    acceptanceSamples: summarize(acceptanceMaps),
    exploreReachable: summarize(exploreMaps),
  },
  entries,
}, null, 2)}\n`);

const existingIndex = existsSync(mapIndexPath) ? json(mapIndexPath) : { schemaVersion: 1, kind: 'maps', entries: [] };
const byMap = new Map((existingIndex.entries ?? []).map((entry) => [entry.mapId, entry]));
for (const entry of entries) {
  if (kept.has(entry.map) && byMap.has(entry.map)) continue; // its row was written with its picture
  const current = byMap.get(entry.map) ?? { mapId: entry.map, internalName: entry.map, aliases: [entry.map],
    translationStatus: 'english-fallback', verificationGrade: 'D', provenance: [] };
  const available = entry.availability === 'AVAILABLE';
  if (available) current.assetStatus = 'ready';
  else current.assetStatus ??= 'missing';
  current.miniMap = available
    ? { sourceType: 'client', container: entry.sourceArchive, sourcePath: entry.sourceAsset, sourceSha256: entry.sourceHash, archiveSha256: null,
      sourceWidth: entry.width, sourceHeight: entry.height, assetRole: 'map-minimap', conversion: entry.conversion,
      webPath: entry.webAsset.replace(/\?.*$/, ''), webSha256: entry.outputHash, modified: true, verified: true, availability: entry.availability }
    : { sourceType: 'client', container: null, sourcePath: null, assetRole: 'map-minimap', verified: false, availability: entry.availability };
  current.provenance = [...(current.provenance ?? []).filter((item) => item.sourceType !== 'client-map-minimap-v1'),
    { tier: 1, sourceType: 'client-map-minimap-v1', sourcePath: available ? `${entry.sourceArchive}:${entry.sourceAsset}` : null, verifiedAt: '2026-12-06' }];
  byMap.set(entry.map, current);
}
writeFileSync(mapIndexPath, `${JSON.stringify({ ...existingIndex, schemaVersion: existingIndex.schemaVersion ?? 1, kind: 'maps',
  entries: [...byMap.values()].sort((left, right) => left.mapId.localeCompare(right.mapId)) }, null, 2)}\n`);

console.log(JSON.stringify({ result: 'RO_ORIGINAL_MINIMAP_PIPELINE_PASS', requested: requestedMaps.length, added: entries.length - kept.size,
  coverage: summarize(requestedMaps) }));
