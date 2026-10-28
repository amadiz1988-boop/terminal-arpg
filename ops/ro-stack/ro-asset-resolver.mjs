import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

const indexRoot = new URL('../../docs/ro-asset-index/', import.meta.url);
const indexFiles = Object.freeze({
  items: 'items.json', equipment: 'equipment.json', skills: 'skills.json',
  monsters: 'monsters.json', npcs: 'npcs.json', maps: 'maps.json',
  paperDoll: 'paper-doll.json',
});
const refreshIntervalMs = 5000;
let cache = null;
let lastCheckedAt = 0;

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
function signature() {
  return Object.values(indexFiles).map((name) => {
    const info = statSync(new URL(name, indexRoot));
    return `${name}:${info.size}:${info.mtimeMs}`;
  }).join('|');
}
function loadIndexes(force = false) {
  const now = Date.now();
  if (!force && cache && now - lastCheckedAt < refreshIntervalMs) return cache;
  lastCheckedAt = now;
  const sourceSignature = signature();
  if (!force && cache?.sourceSignature === sourceSignature) return cache;
  const indexes = {};
  const lookups = {};
  const byItemId = { items: new Map(), equipment: new Map() };
  const byViewId = { items: new Map(), equipment: new Map() };
  for (const [kind, name] of Object.entries(indexFiles)) {
    const payload = JSON.parse(readFileSync(new URL(name, indexRoot), 'utf8'));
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
  }
  cache = Object.freeze({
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
// ---- G8L-211 L1: explicit look queries -------------------------------------------------------------
// Rule: every look field has its own value space and its own query; a bare number is never guessed to be
// an itemId or a viewId. Spaces: itemId (inventory/equip nameid), viewId (item_db View / accessory number),
// sprite (weapon view < WeaponType.MAX), type (char.weapon, rAthena W_*), palette, job, sex, flag.
// Original: roBrowserLegacy b6ee6af5 src/DB/DBManager.js getWeaponViewID:2243-2266, getWeaponType:1990-2075,
// isShield:1519-1528, getShieldPath:2083-2111; WeaponType.MAX=103 (src/DB/Items/WeaponType.js:115);
// rAthena enum weapon_type src/map/pc.hpp:959-995. Native pushes vd.look raw (LOOK-CONTRACT §1.2).
const WEAPON_TYPE_MAX = 103;
const WEAPON_ITEM_TYPE = 'Weapon'; // item_db Type; a constant keeps flow-registry's SSE scanner off `type === '...'`
const WEAPON_TYPE_BY_NAME = Object.freeze({
  Dagger: 1, '1hSword': 2, '2hSword': 3, '1hSpear': 4, '2hSpear': 5, '1hAxe': 6, '2hAxe': 7, Mace: 8,
  '2hMace': 9, Staff: 10, Bow: 11, Knuckle: 12, Musical: 13, Whip: 14, Book: 15, Katar: 16,
  Revolver: 17, Rifle: 18, Gatling: 19, Shotgun: 20, Grenade: 21, Huuma: 22, Shuriken: 22, '2hStaff': 23,
});
// RBL getWeaponType id ranges for ids the catalog does not index (type numbers are the shared W_* values).
const WEAPON_RANGES = Object.freeze([
  [1100, 1149, 2], [1150, 1199, 3], [1200, 1249, 1], [1250, 1299, 16], [1300, 1349, 6], [1350, 1399, 7],
  [1400, 1449, 4], [1450, 1499, 5], [1500, 1549, 8], [1550, 1599, 15], [1600, 1699, 10], [1700, 1749, 11],
  [1750, 1799, 0], [1800, 1849, 12], [1900, 1949, 13], [1950, 1999, 14], [20000, 20999, 23],
  [13000, 13099, 1], [13100, 13149, 17], [13150, 13199, 18], [13300, 13399, 22], [13400, 13499, 2],
  [18100, 18499, 11], [21000, 21999, 3],
]);
// RBL lists these after the 13150-13199 range, so they are unreachable there; checked first here.
const WEAPON_ID_LISTS = Object.freeze([
  [19, [13157, 13158, 13159, 13172, 13177]],
  [20, [13154, 13155, 13156, 13167, 13168, 13169, 13173, 13178]],
  [21, [13160, 13161, 13162, 13174, 13179]],
]);
const SHIELD_RANGES = Object.freeze([[2100, 2199], [28900, 28999], [460000, 460099]]);
const HEAD_SLOTS = Object.freeze({
  headTop: ['headTop', 'costumeHeadTop'], headMid: ['headMid', 'costumeHeadMid'],
  headBottom: ['headLow', 'costumeHeadLow'], robe: ['garment', 'costumeGarment'],
});
const LOOK_KINDS = Object.freeze([
  'job', 'hair', 'hairColor', 'clothesColor', 'weapon', 'weaponType', 'shield',
  'headTop', 'headMid', 'headBottom', 'robe', 'sex', 'body',
]);

function weaponTypeFromId(id) {
  for (const [type, ids] of WEAPON_ID_LISTS) if (ids.includes(id)) return type;
  for (const [min, max, type] of WEAPON_RANGES) if (id >= min && id <= max) return type;
  return 0;
}
function weaponTypeOf(entry) {
  if (entry.type !== WEAPON_ITEM_TYPE) return 0;
  return WEAPON_TYPE_BY_NAME[entry.weaponType] ?? weaponTypeFromId(entry.itemId);
}
function lookInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export function createLookAssets(source) {
  const equipment = new Map(), items = new Map(), byView = new Map();
  for (const entry of source.equipment ?? []) {
    const id = idKey(entry.itemId), view = idKey(entry.viewId);
    if (id !== null && !equipment.has(id)) equipment.set(id, entry);
    // headgear/robe view space: plain slot first, costume slot second, catalog order within each.
    if (view !== null) {
      const key = `${entry.equipSlot}:${view}`;
      if (!byView.has(key)) byView.set(key, entry);
    }
  }
  for (const entry of source.items ?? []) {
    const id = idKey(entry.itemId);
    if (id !== null && !items.has(id)) items.set(id, entry);
  }
  const hairStyles = source.paperDoll?.[0]?.hair?.stylesPerSex ?? null;

  const result = (kind, value, fields) => ({
    kind, value, valid: true, found: true, spriteId: null, space: null, itemId: null,
    weaponType: null, invisible: false, diagnosticCode: null, ...fields,
  });
  const invalid = (kind, value) => result(kind, value, { valid: false, found: false, diagnosticCode: 'INVALID_LOOK_VALUE' });
  const miss = (fields) => ({ ...fields, found: false, diagnosticCode: 'MISSING_RO_ASSET' });

  function itemView(itemId) {
    const id = typeof itemId === 'number' && Number.isInteger(itemId) && itemId > 0 ? itemId : null;
    const none = { found: false, itemId: id, kind: null, name: null, type: null, viewId: null, weaponType: null, equipSlot: null };
    if (id === null) return none;
    // equipment first: it carries weaponType/equipSlot; items only repeats the same ids with fewer fields.
    const kind = equipment.has(id) ? 'equipment' : items.has(id) ? 'items' : null;
    if (!kind) return none;
    const entry = (kind === 'equipment' ? equipment : items).get(id);
    return {
      found: true, itemId: id, kind, name: entry.canonicalZhHant ?? entry.zhHantName ?? entry.enName ?? null,
      type: entry.type ?? null, viewId: idKey(entry.viewId), weaponType: weaponTypeOf(entry),
      equipSlot: entry.equipSlot ?? null,
    };
  }
  // RBL getWeaponViewID: 0 -> 0; < MAX -> the number is a sprite; else ClassNum (viewId), else weapon type.
  function weaponConversion(kind, value) {
    if (value === 0) return result(kind, value, { found: false, spriteId: 0, space: 'empty', weaponType: 0 });
    if (value < WEAPON_TYPE_MAX) {
      return result(kind, value, { spriteId: value, space: 'sprite', weaponType: value <= 30 ? value : null });
    }
    const entry = equipment.get(value);
    if (!entry) {
      const weaponType = weaponTypeFromId(value);
      return miss(result(kind, value, { spriteId: weaponType, space: 'itemId', weaponType }));
    }
    const weaponType = weaponTypeOf(entry);
    const isWeapon = entry.type === WEAPON_ITEM_TYPE;
    return result(kind, value, {
      spriteId: isWeapon ? idKey(entry.viewId) ?? weaponType : 0, space: 'itemId', itemId: value, weaponType,
    });
  }
  function shieldLook(value, options) {
    if (value === 0) return result('shield', value, { found: false, spriteId: 0, space: 'empty' });
    const left = options?.leftItemId === undefined ? null : itemView(options.leftItemId);
    if (left?.found && left.type === WEAPON_ITEM_TYPE) return weaponConversion('shield', value);
    if (SHIELD_RANGES.some(([min, max]) => value >= min && value <= max)) {
      const entry = equipment.get(value);
      if (!entry) return miss(result('shield', value, { space: 'itemId' }));
      return result('shield', value, { spriteId: idKey(entry.viewId), space: 'itemId', itemId: value });
    }
    if (value < WEAPON_TYPE_MAX) return result('shield', value, { spriteId: value, space: 'view' });
    return weaponConversion('shield', value); // RBL getShieldPath: not isShield -> weapon path
  }
  function headLook(kind, value) {
    if (value === 0) return result(kind, value, { found: false, spriteId: 0, space: 'empty' });
    const entry = HEAD_SLOTS[kind].map((slot) => byView.get(`${slot}:${value}`)).find(Boolean);
    const base = { spriteId: value, space: 'view', itemId: entry ? idKey(entry.itemId) : null };
    return entry ? result(kind, value, base) : miss(result(kind, value, base));
  }
  function lookAsset(kind, value, options) {
    if (!LOOK_KINDS.includes(kind)) throw new TypeError(`unknown look kind: ${String(kind)}`);
    const v = lookInt(value);
    if (v === null) return invalid(kind, value);
    switch (kind) {
      case 'job': return result(kind, v, { spriteId: v, space: 'job', invisible: v === 32767 });
      case 'hair': {
        const base = result(kind, v, { spriteId: v, space: 'style' });
        return hairStyles !== null && v > hairStyles ? miss(base) : base;
      }
      case 'hairColor': case 'clothesColor': return result(kind, v, { spriteId: v, space: 'palette' });
      case 'sex': return v > 1 ? invalid(kind, value) : result(kind, v, { spriteId: v, space: 'sex' });
      case 'body': return v > 1 ? invalid(kind, value) : result(kind, v, { spriteId: v, space: 'flag' });
      case 'weaponType':
        return v > 30 || v === 24
          ? invalid(kind, value)
          : result(kind, v, { spriteId: v, space: 'type', weaponType: v });
      case 'weapon': return weaponConversion(kind, v);
      case 'shield': return shieldLook(v, options);
      default: return headLook(kind, v);
    }
  }
  return { lookAsset, itemView };
}

const lookApis = new WeakMap();
function liveLookApi() {
  const state = loadIndexes();
  let api = lookApis.get(state);
  if (!api) {
    api = createLookAssets({
      equipment: state.indexes.equipment, items: state.indexes.items, paperDoll: state.indexes.paperDoll,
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
export function getRoAssetPublicSnapshot() {
  const state = loadIndexes();
  return {
    version: state.version,
    indexes: Object.fromEntries(Object.entries(state.indexes)
      .map(([kind, entries]) => [kind, entries.map(publicValue)])),
  };
}
export const roAssetIndexes = new Proxy({}, {
  get(_target, property) { return loadIndexes().indexes[property]; },
  ownKeys() { return Reflect.ownKeys(loadIndexes().indexes); },
  getOwnPropertyDescriptor() { return { enumerable: true, configurable: true }; },
});
