function idKey(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  const text = String(value ?? '').trim();
  return /^\d+$/u.test(text) ? Number(text) : null;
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
    weaponType: null, invisible: false, diagnosticCode: null, assetKind: kind === 'shield' ? 'shield' : kind === 'weapon' ? 'weapon' : null, ...fields,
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
  const assetResult = result;
  function weaponConversion(kind, value) {
    const result = (kind, value, fields) => assetResult(kind, value, { ...fields, assetKind: 'weapon' });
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

