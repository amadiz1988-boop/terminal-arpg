import {createLookAssets} from './dashboard/ro-look-assets.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

import { runtimeDocUrl } from './gacha-media.mjs';

const indexFiles = Object.freeze({
  items: runtimeDocUrl('items'), equipment: runtimeDocUrl('equipment'), skills: runtimeDocUrl('skills'),
  monsters: runtimeDocUrl('monsters'), npcs: runtimeDocUrl('npcs'), maps: runtimeDocUrl('maps'),
  paperDoll: runtimeDocUrl('paperDoll'),
});
let cache = null;

function normalized(value) {
  return String(value ?? '').trim().toLocaleLowerCase('zh-Hant');
}
function normalizedLooseItemName(value) {
  return normalized(value).replace(/[\s_'’-]+/gu, '');
}
function valuesFor(entry) {
  return [
    entry.itemId, entry.skillId, entry.mobId, entry.npcId, entry.navigationId,
    entry.classId, entry.viewId, entry.npcKey, entry.mapId, entry.key,
    entry.aegisName, entry.internalName, entry.scriptName, entry.zhHantName,
    entry.canonicalZhHant, entry.enName, ...(entry.aliases ?? []),
  ].filter((value) => value !== null && value !== undefined);
}
// G8L-211: items/equipment carry two numeric id spaces that must never share a key space: itemId
// (the primary key; what inventory, auction and merchant rows carry) and viewId (a sprite number that
// often equals ANOTHER entry's itemId). Names/aliases live in the string lookup; ids live in
// byItemId/byViewId. A numeric query only ever reads byItemId.
const itemKinds = new Set(['items', 'equipment']);
function nameValuesFor(kind, entry) {
  return itemKinds.has(kind) ? valuesFor({ ...entry, itemId: null, viewId: null }) : valuesFor(entry);
}
function idKey(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  const text = String(value ?? '').trim();
  return /^\d+$/u.test(text) ? Number(text) : null;
}
const itemIconFile = runtimeDocUrl('itemIcons'), gachaRecordFile = runtimeDocUrl('gachaRecord');
function signature() {
  return [...Object.values(indexFiles), itemIconFile, gachaRecordFile].map((name) => {
    const info = statSync(name);
    return `${name}:${info.size}:${info.mtimeMs}`;
  }).join('|');
}
// G8L-211 PK-W5: built once; a deploy of new index files takes effect on reloadRoAssetIndexes() (POST /api/internal/config-reload).
function loadIndexes(force = false) {
  if (!force && cache) return cache;
  const sourceSignature = signature();
  const indexes = {};
  const lookups = {};
  const byItemId = { items: new Map(), equipment: new Map() };
  const byViewId = { items: new Map(), equipment: new Map() };
  for (const [kind, name] of Object.entries(indexFiles)) {
    const payload = JSON.parse(readFileSync(name, 'utf8'));
    const entries = payload.entries ?? [];
    const lookup = new Map();
    for (const entry of entries) {
      for (const value of nameValuesFor(kind, entry)) {
        const key = normalized(value);
        if (key && !lookup.has(key)) lookup.set(key, entry);
      }
      if (itemKinds.has(kind)) {
        const id = idKey(entry.itemId), view = idKey(entry.viewId);
        if (id !== null && !byItemId[kind].has(id)) byItemId[kind].set(id, entry);
        if (view !== null && !byViewId[kind].has(view)) byViewId[kind].set(view, entry);
      }
    }
    indexes[kind] = entries;
    lookups[kind] = lookup;
    // G8L-211 A3: equipment.json's generated client view index is a top-level key (not an item row), served as its own one-element index.
    if (kind === 'equipment') indexes.lookViews = payload.clientViewIndex ? [payload.clientViewIndex] : [];
  }
  // Legacy DBManager.js:2895-2900: item ID and file key are separate lookups.
  const icons = JSON.parse(readFileSync(itemIconFile, 'utf8'));
  const assets = new Map(icons.assets);
  const paths = new Map(icons.entries.flatMap(({ itemId, key, custom }) => {
    const png = assets.get(key)?.png;
    if (png?.owner) return [[itemId, png.owner]];
    const fallback = custom ?? png?.shared;
    if (fallback) return [[itemId, `/api/gacha/assets/${fallback}`]];
    return png ? [[itemId, `/ro/client/rbl/item/${png.sha256}.png`]] : [];
  }));
  // G8L-211 C18: the private pictures by URL -> the hash of their bytes (rbl-client-static.mjs points at them with it).
  const privateVersions = new Map(JSON.parse(readFileSync(gachaRecordFile, 'utf8')).files.map(f => [`/api/gacha/assets/${f.path}`, f.sha256.slice(0, 16)]));
  // Legacy DBManager.js:2895-2900: the display name is the same iteminfo row as the icon, so one ID index serves both.
  const itemNames = new Map(icons.entries.filter(e => e.nameSource === 'tw').map(e => [e.itemId, e.name]));
  const pngShas = new Set(icons.assets.filter(([, asset]) => !asset.png.shared && !asset.png.owner).map(([, asset]) => asset.png.sha256));
  cache = Object.freeze({
    itemIcons: { paths, assets, pngShas, privateVersions },
    itemNames,
    sourceSignature,
    version: createHash('sha256').update(sourceSignature).digest('hex').slice(0, 16),
    loadedAt: new Date().toISOString(),
    indexes: Object.freeze(indexes),
    lookups: Object.freeze(lookups),
    byItemId, byViewId,
  });
  return cache;
}
function findEntry(kind, query) {
  const state = loadIndexes();
  if (query && typeof query === 'object') {
    const priority = [
      'itemId', 'skillId', 'mobId', 'npcId', 'mapId', 'classId', 'viewId',
      'key', 'npcKey', 'aegisName', 'internalName', 'scriptName', 'name',
      'zhHantName', 'canonicalZhHant', 'enName',
    ];
    // A real itemId is authoritative for items/equipment: a miss must not fall through to viewId.
    const hasItemId = itemKinds.has(kind) && idKey(query.itemId) > 0;
    for (const field of priority) {
      if (hasItemId && field === 'viewId') continue;
      const match = itemKinds.has(kind) && (field === 'itemId' || field === 'viewId')
        ? state[field === 'itemId' ? 'byItemId' : 'byViewId'][kind].get(idKey(query[field])) ?? null
        : findEntry(kind, query[field]);
      if (match) return match;
    }
    return null;
  }
  if (itemKinds.has(kind)) {
    const id = idKey(query);
    if (id !== null) return state.byItemId[kind].get(id) ?? null;
  }
  return state.lookups[kind].get(normalized(query)) ?? null;
}
function assetFor(kind, entry) {
  let asset = null;
  if (kind === 'items' || kind === 'equipment') asset = entry.icon ?? null;
  if (kind === 'skills') asset = entry.icon ?? null;
  if (kind === 'monsters') asset = entry.thumbnail ?? entry.sprite ?? null;
  if (kind === 'npcs') asset = entry.sprite ?? null;
  if (kind === 'maps') asset = entry.miniMap ?? entry.worldMap ?? null;
  if (kind === 'paperDoll') asset = entry.body ?? null;
  return typeof asset === 'string' ? { webPath: asset } : asset;
}
function missing(kind, query) {
  return {
    kind, query, name: null, asset: null, source: null, fallback: true,
    translationStatus: 'missing', assetStatus: 'missing', verificationGrade: 'X',
    verification: 'X', diagnosticCode: 'MISSING_RO_ASSET',
  };
}
function resolve(kind, query) {
  const entry = findEntry(kind, query);
  if (!entry) return missing(kind, query);
  const translationStatus = entry.translationStatus ?? 'missing';
  const assetStatus = entry.assetStatus ?? 'missing';
  return {
    ...entry, kind,
    name: entry.canonicalZhHant ?? entry.zhHantName ?? entry.enName ?? null,
    asset: assetFor(kind, entry), source: entry.provenance?.[0] ?? null,
    fallback: translationStatus === 'english-fallback' || assetStatus !== 'ready',
    translationStatus, assetStatus, verification: entry.verificationGrade ?? 'X',
    diagnosticCode: assetStatus === 'missing' ? 'MISSING_RO_ASSET' : null,
  };
}

// Name-fallback index, built once per loaded index state. The previous linear
// scan normalized every catalog value per inventory row and blocked the event
// loop for seconds on unknown item ids.
const itemNameIndexes = new WeakMap();
function itemNameIndex(state) {
  let index = itemNameIndexes.get(state);
  if (index) return index;
  const exact = new Map(), loose = new Map();
  const add = (map, key, candidate) => {
    if (!key) return;
    const list = map.get(key);
    if (!list) map.set(key, [candidate]);
    else if (list[list.length - 1] !== candidate) list.push(candidate);
  };
  let order = 0;
  for (const kind of ['items', 'equipment']) {
    for (const entry of state.indexes[kind]) {
      const candidate = { kind, entry, order: order++ };
      for (const value of nameValuesFor(kind, entry)) {
        add(exact, normalized(value), candidate);
        add(loose, normalizedLooseItemName(value), candidate);
      }
    }
  }
  index = { exact, loose };
  itemNameIndexes.set(state, index);
  return index;
}
function itemNameCandidates(state, normalizedBase, looseBase) {
  const index = itemNameIndex(state);
  const merged = new Map();
  for (const candidate of [...(index.exact.get(normalizedBase) ?? []), ...(index.loose.get(looseBase) ?? [])])
    merged.set(candidate.order, candidate);
  return [...merged.values()].sort((a, b) => a.order - b.order)
    .map(({ kind, entry }) => ({ kind, entry }));
}

// Cross-kind lookup: a real itemId is compared across items AND equipment first and is final; only
// a query without one may be answered by viewId/name keys.
function findItemEntry(query) {
  const state = loadIndexes();
  const isObject = query && typeof query === 'object';
  const id = idKey(isObject ? query.itemId : query);
  if (id !== null && (id > 0 || !isObject)) {
    for (const kind of ['items', 'equipment']) {
      const entry = state.byItemId[kind].get(id);
      if (entry) return { kind, entry };
    }
    return { kind: null, entry: null };
  }
  for (const kind of ['items', 'equipment']) {
    const entry = findEntry(kind, query);
    if (entry) return { kind, entry };
  }
  return { kind: null, entry: null };
}

export function resolveItemAsset(query) {
  const runtimeName = query && typeof query === 'object'
    ? String(query.name ?? '').trim()
    : String(query ?? '').trim();
  const slotMatch = runtimeName.match(/^(.*?)\s+\[(\d+)\]\s*$/u);
  const baseName = slotMatch?.[1]?.trim() ?? runtimeName;
  const requestedSlots = slotMatch ? Number(slotMatch[2]) : null;
  let { kind, entry } = findItemEntry(query);
  if (!entry && baseName) {
    const normalizedBase = normalized(baseName);
    const looseBase = normalizedLooseItemName(baseName);
    const state = loadIndexes();
    const candidates = itemNameCandidates(state, normalizedBase, looseBase);
    const selected = requestedSlots === null
      ? candidates[0]
      : candidates.find(({ entry: candidate }) => Number(candidate.slots ?? 0) === requestedSlots)
        ?? candidates[0];
    kind = selected?.kind ?? null;
    entry = selected?.entry ?? null;
  }
  let result = entry ? resolve(kind, entry.itemId) : missing('items', query);
  if (result.translationStatus === 'english-fallback' && /[\u3400-\u9fff]/u.test(runtimeName)) {
    result = { ...result, name: runtimeName, translationStatus: 'runtime-zh-hant', fallback: false };
  }
  return requestedSlots === null || !result.name
    ? result
    : { ...result, name: `${result.name} [${requestedSlots}]` };
}
// G8L-211: browser and Node share the same value-space queries.
export {createLookAssets} from './dashboard/ro-look-assets.mjs';

const lookApis = new WeakMap();
function liveLookApi() {
  const state = loadIndexes();
  let api = lookApis.get(state);
  if (!api) {
    api = createLookAssets({
      equipment: state.indexes.equipment, items: state.indexes.items, paperDoll: state.indexes.paperDoll, lookViews: state.indexes.lookViews,
    });
    lookApis.set(state, api);
  }
  return api;
}
export const lookAsset = (kind, value, options) => liveLookApi().lookAsset(kind, value, options);
export const itemView = (itemId) => liveLookApi().itemView(itemId);

export const resolveEquipmentAsset = (query) => resolve('equipment', query);
export const resolveSkillAsset = (query) => resolve('skills', query);
export const resolveMonsterAsset = (query) => resolve('monsters', query);
export function resolveMonsterDisplayName(query) {
  return resolve('monsters', query)?.name ?? null;
}
export const resolveNpcAsset = (query) => resolve('npcs', query);
export const resolveMapAsset = (query) => resolve('maps', query);
export const resolvePaperDollAsset = (query) => resolve('paperDoll', query);
export function reloadRoAssetIndexes() { return loadIndexes(true).version; }
export function getRoAssetIndexVersion() { return loadIndexes().version; }
export function getRoAssetIndexSnapshot() {
  const state = loadIndexes();
  return { version: state.version, loadedAt: state.loadedAt, indexes: state.indexes };
}
function publicValue(value) {
  if (Array.isArray(value)) return value.map(publicValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => ![
      'provenance', 'iconSource', 'sourcePath', 'sourceSha256', 'actSha256',
      'sprSha256', 'outputSha256', 'container', 'conversion', 'verifiedAt',
    ].includes(key))
    .map(([key, nested]) => [key, publicValue(nested)]));
}
// Legacy FileManager.js:246-300: the server maps the resource key to bytes; browsers receive only drawable paths.
export const getItemIconFiles = () => loadIndexes().itemIcons;
export const resolveItemIcon = itemId => getItemIconFiles().paths.get(idKey(itemId)) ?? null;
// Names are served per request (only the IDs a screen lacks), never as one table: the full set is ~190 KiB gzip.
export const getItemNames = (ids, limit = 200) => {
  const table = loadIndexes().itemNames, names = {};
  for (const raw of ids.slice(0, limit)) {
    const id = idKey(raw), hit = id === null ? null : table.get(id);
    if (hit) names[id] = hit; // TW zh-Hant only; Korean names stay in the index as nameKr and never leave the server
  }
  return { names };
};
// G8L-211 item description: zh-Hant lines (Legacy identifiedDescriptionName, ^RRGGBB kept) by ID, read on first use and served per
// request. The table is ~865 KiB gzip, so it is never shipped whole; a request carries at most 20 IDs (one open popup asks for one).
let descCache = null;
export const getItemDescriptions = (ids, limit = 20) => {
  const file = runtimeDocUrl('itemDescriptions'), info = statSync(file), stamp = `${info.size}:${info.mtimeMs}`;
  if (descCache?.stamp !== stamp) descCache = { stamp, table: new Map(JSON.parse(readFileSync(file, 'utf8')).entries) };
  const descriptions = {};
  for (const raw of ids.slice(0, limit)) {
    const id = idKey(raw), hit = id === null ? null : descCache.table.get(id);
    if (hit) descriptions[id] = hit;
  }
  return { descriptions };
};
export function getRoAssetPublicSnapshot() {
  const state = loadIndexes();
  return {
    version: state.version,
    itemIconIds: [...state.itemIcons.paths.keys()], // FileManager.js:199-238: keep the file table on the serving side.
    indexes: Object.fromEntries(Object.entries(state.indexes)
      .map(([kind, entries]) => [kind, entries.map(publicValue)])),
  };
}
export const roAssetIndexes = new Proxy({}, {
  get(_target, property) { return loadIndexes().indexes[property]; },
  ownKeys() { return Reflect.ownKeys(loadIndexes().indexes); },
  getOwnPropertyDescriptor() { return { enumerable: true, configurable: true }; },
});
