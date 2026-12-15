// G8L-211 L1: explicit look-asset queries. Every look field names its own value space; a bare number is
// never guessed to be an itemId or a viewId. Weapon conversion mirrors roBrowserLegacy DB.getWeaponViewID
// (b6ee6af5 DBManager.js:2243-2266; WeaponType.MAX=103), shield/headgear spaces follow LOOK-CONTRACT §1.
import { describe, expect, it } from 'vitest';
import * as resolver from '../../ops/ro-stack/ro-asset-resolver.mjs';

type Look = {
  kind: string; value: unknown; valid: boolean; found: boolean; spriteId: number | null; space: string | null;
  itemId?: number | null; weaponType?: number | null; invisible?: boolean; diagnosticCode: string | null; clientView?: 'tw' | 'kr';
};
type ItemView = {
  found: boolean; itemId: number; kind: string | null; type?: string | null; viewId: number | null;
  weaponType: number | null; equipSlot?: string | null;
};
type Api = {
  lookAsset(kind: string, value: unknown, options?: { leftItemId?: number }): Look;
  itemView(itemId: unknown): ItemView;
};
const api = resolver as unknown as Api & {
  createLookAssets(source: Record<string, unknown[]>): Api;
};

// Synthetic catalog for the branches the live catalog cannot reach (weapon ClassNum, unindexed ranges).
const synthetic = {
  equipment: [
    { itemId: 1999001, type: 'Weapon', weaponType: '1hSword', viewId: 77, equipSlot: 'rightHand' },
    { itemId: 1999002, type: 'Weapon', weaponType: '2hStaff', viewId: null, equipSlot: 'rightHand' },
    { itemId: 2150, type: 'Armor', viewId: 4, equipSlot: 'leftHand' },
    { itemId: 77, type: 'Armor', viewId: 9, equipSlot: 'headTop' },
    { itemId: 500, type: 'Armor', viewId: 5000, equipSlot: 'headTop' },
    { itemId: 5000, type: 'Armor', viewId: 12, equipSlot: 'headTop' },
    { itemId: 1999003, type: 'Weapon', weaponType: 'Staff', viewId: null, equipSlot: 'rightHand' },
    { itemId: 9001, type: 'Armor', viewId: 1500, equipSlot: 'costumeHeadTop' },
    { itemId: 1300, type: 'Armor', viewId: null, equipSlot: 'headTop' },
    { itemId: 3001, type: 'Armor', viewId: 6, equipSlot: 'headTop' },
    { itemId: 4001, type: 'Armor', viewId: 5, equipSlot: 'headTop' },
    { itemId: 4001, type: 'Armor', viewId: 8, equipSlot: 'headTop' },
  ],
  items: [{ itemId: 501, type: 'Healing', viewId: null }, { itemId: 3001, type: 'Armor', viewId: 7 }],
  paperDoll: [{ hair: { stylesPerSex: 42 } }],
};
const syn = api.createLookAssets(synthetic);

describe('weapon: three value spaces, one conversion (RBL getWeaponViewID)', () => {
  const rows: [string, string, unknown, Partial<Look>][] = [
    // value space 1: weapon type (char.weapon). 0-30 are types and pass through unchanged.
    ['type: dagger', 'weaponType', 1, { spriteId: 1, space: 'type', valid: true }],
    ['type: 1hSword', 'weaponType', 2, { spriteId: 2 }],
    ['type: bare hands', 'weaponType', 0, { spriteId: 0 }],
    ['type: 2hStaff', 'weaponType', 23, { spriteId: 23 }],
    ['type: dual dagger+sword', 'weaponType', 28, { spriteId: 28 }],
    ['type: 24 (LAST) is no type', 'weaponType', 24, { valid: false, spriteId: null }],
    ['type: out of range', 'weaponType', 31, { valid: false, spriteId: null, diagnosticCode: 'INVALID_LOOK_VALUE' }],
    // value space 2: view_id (tuple). < 103 is a sprite number used as is.
    ['view: 50 (Broad_Sword sprite)', 'weapon', 50, { spriteId: 50, space: 'sprite' }],
    ['view: 102 is the last sprite', 'weapon', 102, { spriteId: 102, space: 'sprite' }],
    ['view: 30 is the last type number', 'weapon', 30, { spriteId: 30, weaponType: 30 }],
    ['view: 31 is a sprite, not a type', 'weapon', 31, { spriteId: 31, weaponType: null }],
    ['view: 0 is empty hand', 'weapon', 0, { spriteId: 0, space: 'empty' }],
    // value space 3: itemId (nameid fallback). >= 103 is an itemId, never a viewId of another entry.
    ['itemId: 1201 Knife -> dagger type', 'weapon', 1201, { spriteId: 1, space: 'itemId', itemId: 1201, weaponType: 1 }],
    ['itemId: 103 boundary is itemId space', 'weapon', 103, { space: 'itemId', spriteId: 0 }],
    // collisions: 2107 / 1222 / 1750 are also viewIds of costumes 420058 / 20046 / 31503.
    ['collision 1222: weapon itemId, SHORTSWORD range fallback', 'weapon', 1222, { spriteId: 1, itemId: 1222, space: 'itemId', weaponType: 1 }],
    ['collision 1750: arrow is not a weapon', 'weapon', 1750, { spriteId: 0, itemId: 1750, weaponType: 0 }],
    ['collision 2107: shield id in weapon slot is no weapon', 'weapon', 2107, { spriteId: 0, itemId: 2107, weaponType: 0 }],
    // not numbers
    ['string is refused, not coerced', 'weapon', '1201', { valid: false, spriteId: null, diagnosticCode: 'INVALID_LOOK_VALUE' }],
    ['negative is refused', 'weapon', -1, { valid: false, spriteId: null }],
    ['fraction is refused', 'weapon', 1.5, { valid: false, spriteId: null }],
    ['NaN is refused', 'weapon', Number.NaN, { valid: false, spriteId: null }],
  ];
  it.each(rows)('%s', (_name, kind, value, expected) => {
    expect(api.lookAsset(kind, value)).toMatchObject(expected);
  });

  const synRows: [string, unknown, Partial<Look>][] = [
    ['ClassNum step wins over type', 1999001, { spriteId: 77, space: 'itemId', itemId: 1999001, weaponType: 2 }],
    ['indexed weaponType, no view', 1999002, { spriteId: 23, weaponType: 23 }],
    ['unindexed id uses RBL range table (bow 1700-1749)', 1725, { spriteId: 11, itemId: null, found: false, weaponType: 11 }],
    ['unindexed id outside every range -> bare sprite 0', 999999, { spriteId: 0, found: false }],
    ['unindexed 2hStaff range 20000-20999', 20500, { spriteId: 23, weaponType: 23 }],
    ['unindexed gatling list', 13157, { spriteId: 19 }],
    ['unindexed shotgun list', 13154, { spriteId: 20 }],
    ['unindexed grenade list', 13160, { spriteId: 21 }],
    ['indexed Staff name', 1999003, { spriteId: 10, weaponType: 10 }],
    ['viewId of another entry is not used (9001 has view 1500; 1500 is a mace id)', 1500, { spriteId: 8, itemId: null, found: false }],
    ['non-weapon entry inside a weapon range stays 0', 1300, { spriteId: 0, itemId: 1300, weaponType: 0 }],
    ['range edge 1100', 1100, { spriteId: 2, weaponType: 2 }],
    ['range edge 1149', 1149, { spriteId: 2, weaponType: 2 }],
    ['range edge 1150', 1150, { spriteId: 3, weaponType: 3 }],
    ['range edge 1199', 1199, { spriteId: 3, weaponType: 3 }],
    ['range edge 1200', 1200, { spriteId: 1, weaponType: 1 }],
    ['range edge 1249', 1249, { spriteId: 1, weaponType: 1 }],
    ['range edge 1250', 1250, { spriteId: 16, weaponType: 16 }],
    ['range edge 20000', 20000, { spriteId: 23, weaponType: 23 }],
    ['range edge 20999', 20999, { spriteId: 23, weaponType: 23 }],
    ['range edge 21000', 21000, { spriteId: 3, weaponType: 3 }],
    ['range edge 21999', 21999, { spriteId: 3, weaponType: 3 }],
    ['range edge 1099', 1099, { spriteId: 0, weaponType: 0 }],
    ['range edge 1800', 1800, { spriteId: 12, weaponType: 12 }],
    ['range edge 1849', 1849, { spriteId: 12, weaponType: 12 }],
    ['range edge 1850', 1850, { spriteId: 0, weaponType: 0 }],
    ['range edge 18100', 18100, { spriteId: 11, weaponType: 11 }],
    ['range edge 18499', 18499, { spriteId: 11, weaponType: 11 }],
    ['range edge 13100', 13100, { spriteId: 17, weaponType: 17 }],
    ['range edge 13149', 13149, { spriteId: 17, weaponType: 17 }],
  ];
  it.each(synRows)('synthetic: %s', (_name, value, expected) => {
    expect(syn.lookAsset('weapon', value)).toMatchObject(expected);
  });

  it('never resolves a weapon value through another entry viewId', () => {
    // 77 is below WeaponType.MAX so it is a sprite number, even though an armor with itemId 77 exists.
    expect(syn.lookAsset('weapon', 77)).toMatchObject({ spriteId: 77, space: 'sprite', itemId: null });
    // equipment itemId 500 has viewId 5000 and itemId 5000 exists: 500 stays its own entry
    expect(syn.itemView(500)).toMatchObject({ itemId: 500, viewId: 5000 });
  });
  it('catalog order and table rules for itemView', () => {
    // equipment wins over items, first duplicate wins, non-weapons have weaponType 0
    expect(syn.itemView(3001)).toMatchObject({ kind: 'equipment', viewId: 6 });
    expect(syn.itemView(4001)).toMatchObject({ viewId: 5 });
    expect(syn.itemView(1300)).toMatchObject({ type: 'Armor', weaponType: 0 });
    expect(syn.itemView(0)).toMatchObject({ found: false, itemId: null });
  });
});

describe('itemView(itemId): itemId space only', () => {
  it('returns the entry whose itemId it is, including the collision samples', () => {
    expect(api.itemView(2107)).toMatchObject({ found: true, itemId: 2107, kind: 'equipment', type: 'Armor' });
    expect(api.itemView(1222)).toMatchObject({ found: true, itemId: 1222, type: 'Weapon', weaponType: 1 });
    expect(api.itemView(1750)).toMatchObject({ found: true, itemId: 1750, type: 'Ammo', weaponType: 0 });
    expect(api.itemView(2101)).toMatchObject({ found: true, itemId: 2101, viewId: 1, equipSlot: 'leftHand' });
    expect(api.itemView(1201)).toMatchObject({ itemId: 1201, weaponType: 1, viewId: null });
  });
  it('falls back from equipment to items and reports a miss without guessing a viewId', () => {
    expect(syn.itemView(501)).toMatchObject({ found: true, kind: 'items', itemId: 501 });
    // 9 is the viewId of itemId 77 in the synthetic catalog; as an itemId it is unknown
    expect(syn.itemView(9)).toMatchObject({ found: false, itemId: 9, kind: null, viewId: null });
    expect(api.itemView(420058)).toMatchObject({ found: true, itemId: 420058, viewId: 2107 });
  });
  it('refuses non-integer input', () => {
    for (const bad of ['2107', 2107.5, -1, null, undefined, {}]) {
      expect(api.itemView(bad)).toMatchObject({ found: false });
    }
  });
});

describe('shield / headgear / robe spaces', () => {
  const rows: [string, string, unknown, Partial<Look>][] = [
    ['shield 0 draws nothing', 'shield', 0, { spriteId: 0, space: 'empty' }],
    ['shield view 1 stays a shield (not short sword)', 'shield', 1, { spriteId: 1, space: 'view' }],
    ['shield itemId 2101 (Guard) -> its viewId', 'shield', 2101, { spriteId: 1, space: 'itemId', itemId: 2101 }],
    ['collision 2107: shield itemId -> mirror shield entry, not costume 420058', 'shield', 2107, { space: 'itemId', itemId: 2107 }],
    // G8L-211 A3 migration (was found:false): no catalog entry has a top slot for view 2107, but the TW client's accname names it and
    // Legacy getHatPath draws a hat view iff `id in HatTable` (one table for top/mid/low, DBManager.js:1447-1452). Source: equipment.json clientViewIndex.
    ['head_top 2107 has no catalog entry but the client names the view (clientViewIndex, tw)', 'headTop', 2107, { spriteId: 2107, space: 'view', found: true, itemId: null, diagnosticCode: null, clientView: 'tw' }],
    ['head_bottom 2107 is costume 420058', 'headBottom', 2107, { spriteId: 2107, space: 'view', found: true, itemId: 420058 }],
    ['head_top 1222 is costume 20046 (view space)', 'headTop', 1222, { spriteId: 1222, found: true, itemId: 20046 }],
    ['head_bottom 1750 is costume 31503', 'headBottom', 1750, { spriteId: 1750, found: true, itemId: 31503 }],
    ['head_top 4 -> plain headgear 2207', 'headTop', 4, { spriteId: 4, found: true, itemId: 2207 }],
    ['head_bottom 49 -> plain head_low 2262', 'headBottom', 49, { spriteId: 49, found: true, itemId: 2262, diagnosticCode: null }],
    ['head_mid 63 -> plain head_mid 2276', 'headMid', 63, { spriteId: 63, found: true, itemId: 2276 }],
    ['head 0 = nothing', 'headMid', 0, { spriteId: 0, space: 'empty', found: false }],
    ['robe 0 = nothing', 'robe', 0, { spriteId: 0, space: 'empty' }],
  ];
  it.each(rows)('%s', (_name, kind, value, expected) => {
    expect(api.lookAsset(kind, value)).toMatchObject(expected);
  });
  it('shield branches on the synthetic catalog', () => {
    expect(syn.lookAsset('shield', 2150)).toMatchObject({ spriteId: 4, space: 'itemId', itemId: 2150 });
    expect(syn.lookAsset('shield', 2199)).toMatchObject({ space: 'itemId', found: false, spriteId: null });
    // dual wield: left hand holds a weapon, value goes through the weapon conversion
    expect(syn.lookAsset('shield', 1999001, { leftItemId: 1999001 })).toMatchObject({ spriteId: 77, space: 'itemId' });
    expect(syn.lookAsset('shield', 50, { leftItemId: 1999001 })).toMatchObject({ spriteId: 50, space: 'sprite' });
    // a small value with a shield left item is a shield view
    expect(syn.lookAsset('shield', 4, { leftItemId: 2150 })).toMatchObject({ spriteId: 4, space: 'view' });
    // a non-shield id >= 103 in the left hand is a weapon id (RBL getShieldPath: not isShield -> weapon path)
    expect(syn.lookAsset('shield', 1999002)).toMatchObject({ spriteId: 23, space: 'itemId' });
  });
  it('shield id ranges follow RBL isShield (2100-2199, 28900-28999, 460000-460099)', () => {
    for (const id of [2100, 2199, 28900, 28999, 460000, 460099]) {
      expect(syn.lookAsset('shield', id)).toMatchObject({ space: 'itemId', spriteId: null });
    }
    // just outside the ranges the value is a weapon id (unindexed, no range type -> bare sprite 0)
    for (const id of [2099, 2200, 28899, 29000, 459999, 460100]) {
      expect(syn.lookAsset('shield', id)).toMatchObject({ space: 'itemId', spriteId: 0 });
    }
  });
});

describe('palette / style / job / sex / body fields pass through their own space', () => {
  const rows: [string, string, unknown, Partial<Look>][] = [
    ['job', 'job', 4001, { spriteId: 4001, invisible: false, space: 'job' }],
    ['job invisible (GM hide 32767)', 'job', 32767, { invisible: true, spriteId: 32767 }],
    ['hair style in range', 'hair', 7, { spriteId: 7, found: true }],
    ['hair style at catalog edge', 'hair', 42, { spriteId: 42, found: true }],
    ['hair style beyond catalog', 'hair', 43, { spriteId: 43, found: false }],
    ['hair 0 = none', 'hair', 0, { spriteId: 0, found: true }],
    ['hair colour palette', 'hairColor', 3, { spriteId: 3, space: 'palette' }],
    ['clothes colour palette', 'clothesColor', 2, { spriteId: 2, space: 'palette' }],
    ['sex female', 'sex', 0, { spriteId: 0, space: 'sex' }],
    ['sex male', 'sex', 1, { spriteId: 1 }],
    ['sex invalid', 'sex', 2, { valid: false }],
    ['body flag', 'body', 1, { spriteId: 1, space: 'flag' }],
    ['body invalid', 'body', 5, { valid: false }],
    ['body 2 invalid', 'body', 2, { valid: false }],
    ['palette refuses string', 'hairColor', '3', { valid: false, diagnosticCode: 'INVALID_LOOK_VALUE' }],
  ];
  it.each(rows)('%s', (_name, kind, value, expected) => {
    expect(api.lookAsset(kind, value)).toMatchObject(expected);
  });
  it('an unknown kind is a programming error, not a guess', () => {
    expect(() => api.lookAsset('headgear', 5)).toThrow(/unknown look kind/u);
    expect(() => api.lookAsset('viewId', 5)).toThrow(/unknown look kind/u);
  });
});

// G8L-211 A3: headgear/robe views come from the client's accname / spriterobename (TW first, KR fills gaps), not only from the catalog.
// Original: Legacy DBManager.js:648-664 lazyInit -> HatTable/RobeTable, getHatPath/getRobePath (b6ee6af5 :1447-1452, :1461-1463) draw iff `id in table`.
// Expected values come from the client Lua tables (E:/codex-task-data/ro-client-full/kr-feb2026/lua-tables/lua-kr.json tw.hat/kr.hat/tw.robe), not from our code.
describe('client view index (equipment.json clientViewIndex -> source.lookViews)', () => {
  const rows: [string, string, number, Partial<Look>][] = [
    // select-character rows that were MISSING_RO_ASSET before and have a RAP1 image (coverage recount: 139 head_top views, 7 robe views)
    ['head_top 74: TW accname, no catalog entry', 'headTop', 74, { found: true, space: 'view', spriteId: 74, itemId: null, clientView: 'tw', diagnosticCode: null }],
    ['head_top 262: TW accname', 'headTop', 262, { found: true, clientView: 'tw' }],
    ['head_mid 288: hat table is shared by top/mid/low', 'headMid', 288, { found: true, clientView: 'tw' }],
    ['head_bottom 22: hat table is shared by top/mid/low', 'headBottom', 22, { found: true, clientView: 'tw' }],
    ['robe 7: TW spriterobename', 'robe', 7, { found: true, spriteId: 7, itemId: null, clientView: 'tw' }],
    ['robe 231: TW spriterobename', 'robe', 231, { found: true, clientView: 'tw' }],
    // KR fills what TW lacks (kr.hat has 1665/2510/2533/2564, tw.hat does not)
    ['head_top 2510: only the KR client names it', 'headTop', 2510, { found: true, clientView: 'kr' }],
    ['head_top 1665: only the KR client names it', 'headTop', 1665, { found: true, clientView: 'kr' }],
    // neither client names it: still missing (client really has no entry)
    ['head_top 2828: no client names it', 'headTop', 2828, { found: false, diagnosticCode: 'MISSING_RO_ASSET', spriteId: 2828 }],
    ['robe 2328: no client names it (13 such robe views)', 'robe', 2328, { found: false, diagnosticCode: 'MISSING_RO_ASSET' }],
    // robe and hat tables are separate: 1665 is a KR hat, not a robe
    ['robe 1665: a hat view is not a robe view', 'robe', 1665, { found: false, diagnosticCode: 'MISSING_RO_ASSET' }],
  ];
  it.each(rows)('%s', (_name, kind, value, expected) => {
    const got = api.lookAsset(kind, value);
    expect(got).toMatchObject(expected);
    if (expected.found === false) expect(got).not.toHaveProperty('clientView');
  });
  const indexed = api.createLookAssets({
    equipment: [{ itemId: 4001, type: 'Armor', viewId: 5, equipSlot: 'headTop' }],
    lookViews: [{ head: { tw: [5, 9], krOnly: [11] }, robe: { tw: [3], krOnly: [4] } }],
  });
  it('catalog entry answers first (carries itemId); the index only answers what the catalog cannot', () => {
    expect(indexed.lookAsset('headTop', 5)).toMatchObject({ found: true, itemId: 4001 });
    expect(indexed.lookAsset('headTop', 5)).not.toHaveProperty('clientView');
    expect(indexed.lookAsset('headTop', 9)).toMatchObject({ found: true, itemId: null, clientView: 'tw' });
    expect(indexed.lookAsset('headTop', 11)).toMatchObject({ found: true, clientView: 'kr' });
    expect(indexed.lookAsset('headTop', 10)).toMatchObject({ found: false, diagnosticCode: 'MISSING_RO_ASSET' });
  });
  it('head and robe tables stay separate; every head slot reads the head table', () => {
    for (const kind of ['headTop', 'headMid', 'headBottom']) expect(indexed.lookAsset(kind, 9)).toMatchObject({ found: true });
    expect(indexed.lookAsset('robe', 9)).toMatchObject({ found: false });
    expect(indexed.lookAsset('robe', 3)).toMatchObject({ found: true, clientView: 'tw' });
    expect(indexed.lookAsset('robe', 4)).toMatchObject({ found: true, clientView: 'kr' });
    expect(indexed.lookAsset('headTop', 3)).toMatchObject({ found: false });
  });
  it('TW wins when both lists carry a view; the index is no item', () => {
    const both = api.createLookAssets({ lookViews: [{ head: { tw: [8], krOnly: [8] } }] });
    expect(both.lookAsset('headTop', 8)).toMatchObject({ clientView: 'tw' });
    expect(indexed.itemView(4001)).toMatchObject({ found: true });
    expect(indexed.itemView(0)).toMatchObject({ found: false });
    expect(indexed.lookAsset('weapon', 5)).toMatchObject({ space: 'sprite' }); // no item/weapon side effect
  });
  it('view 0 stays empty even when the index lists it', () => {
    const zero = api.createLookAssets({ lookViews: [{ head: { tw: [0], krOnly: [] } }] });
    expect(zero.lookAsset('headTop', 0)).toMatchObject({ found: false, space: 'empty' });
  });
});
