import { resolveItemAsset } from './ro-asset-resolver.mjs';

// G8L-211 W2 M8: inventory / equipment queries and the item catalogs (B13 query part) moved verbatim from dashboard.mjs.

// dashboard.mjs imports it and calls configureCharacterQuery once at boot to hand over what it owns (item names, SQL runner,
// the equipment restriction rule); it only runs while serving requests. The catalogs and catalogEntry need nothing injected,
// so dashboard's inventoryItemFacts may call catalogEntry from boot on.
let localizedItemName, sql, equipmentRestriction;
export function configureCharacterQuery(deps) {
  ({ localizedItemName, sql, equipmentRestriction } = deps);
}
export { catalogEntry, queryEquipment, queryEquipmentForCharacters, queryInventory, mergeLiveInventory, liveEquipment, findInventoryEntry,
  inventoryRequestMatches };

const equipmentCatalog = {
  1201: { aegisName: 'Knife_', name: '短劍 [3]' },
  1202: { aegisName: 'Knife_', name: '短劍 [4]' },
  1243: { aegisName: 'Knife_', name: '初學者笨拙短劍' },
  1381: { aegisName: 'N_Battle_Axe', name: '新手專用戰斧' },
  1545: { aegisName: 'N_Mace', name: '新手專用鐵錘' },
  1639: { aegisName: 'N_Rod', name: '新手專用手杖 [3]' },
  1702: { aegisName: 'Bow_', name: '弓 [3]' },
  1742: { aegisName: 'N_Composite_Bow', name: '新手專用坎普茲弓 [3]' },
  2101: { aegisName: 'Guard_', name: '鐵盾' },
  2102: { aegisName: 'Guard_', name: '鐵盾 [1]' },
  2112: { aegisName: 'Novice_Guard', name: '新手鐵盾' },
  2301: { aegisName: 'Cotton_Shirt', name: '棉襯衫' },
  2302: { aegisName: 'Cotton_Shirt', name: '棉襯衫 [1]' },
  2352: { aegisName: 'Novice_Plate', name: '新手忍服' },
  2414: { aegisName: 'Novice_Boots', name: '新手便鞋' },
  2510: { aegisName: 'Novice_Hood', name: '新手斗篷' },
  2456: { aegisName: 'Para_Team_Boots1', name: '伊甸園短靴 I' },
  2560: { aegisName: 'Para_Team_Manteau', name: '伊甸園斗篷' },
  5055: { aegisName: 'Novice_Egg_Cap', name: '新手蛋殼帽' },
  5583: { aegisName: 'Para_Team_Hat', name: '伊甸園圓帽' },
  13100: { aegisName: 'Six_Shooter', name: '六輪發手槍' },
  13101: { aegisName: 'Six_Shooter', name: '六輪發手槍 [1]' },
  15009: { aegisName: 'Para_Team_Uniform1', name: '伊甸園制服 I' },
  18730: { aegisName: 'Cryptura_Academy_Hat', name: '克里圖拉學院帽' },
  13041: { aegisName: 'Knife_', name: '新手專用笨拙短劍' },
  13415: { aegisName: 'N_Falchion', name: '新手專用圓月刀' },
};
const inventoryCatalog = {
  501: { aegisName: 'Red_Potion', name: '紅色藥水', category: 'consumable' },
  507: { aegisName: 'Red_Herb', name: '紅色藥草', category: 'consumable' },
  511: { aegisName: 'Green_Herb', name: '綠色藥草', category: 'consumable' },
  512: { aegisName: 'Apple', name: '蘋果', category: 'consumable' },
  569: { aegisName: 'Novice_Potion', name: '新手藥水', category: 'consumable' },
  515: { aegisName: 'Carrot', name: '紅蘿蔔', category: 'consumable' },
  517: { aegisName: 'Meat', name: '肉', category: 'consumable' },
  582: { aegisName: 'Orange', name: '柳橙', category: 'consumable' },
  601: { aegisName: 'Wing_Of_Fly', name: '蒼蠅翅膀', category: 'consumable' },
  602: { aegisName: 'Wing_Of_Butterfly', name: '蝴蝶翅膀', category: 'consumable' },
  705: { aegisName: 'Clover', name: '三葉幸運草', category: 'etc' },
  909: { aegisName: 'Jellopy', name: '傑勒比結晶', category: 'etc' },
  904: { aegisName: 'Scorpion_Tail', name: '蠍子尾巴', category: 'etc' },
  914: { aegisName: 'Fluff', name: '柔毛', category: 'etc' },
  915: { aegisName: 'Chrysalis', name: '蛹殼', category: 'etc' },
  916: { aegisName: 'Feather_Of_Birds', name: '羽毛', category: 'etc' },
  917: { aegisName: 'Talon', name: '鳥指甲', category: 'etc' },
  919: { aegisName: 'Animal_Skin', name: '動物外皮', category: 'etc' },
  924: { aegisName: 'Powder_Of_Butterfly', name: '蝴蝶粉末', category: 'etc' },
  935: { aegisName: 'Shell', name: '硬殼', category: 'etc' },
  938: { aegisName: 'Sticky_Mucus', name: '黏稠液體', category: 'etc' },
  943: { aegisName: 'Solid_Shell', name: '堅硬外皮', category: 'etc' },
  949: { aegisName: 'Feather', name: '羽毛', category: 'etc' },
  1002: { aegisName: 'Iron_Ore', name: '鐵礦石', category: 'etc' },
  1010: { aegisName: 'Phracon', name: '強化武器金屬-級數一', category: 'etc' },
  1201: { aegisName: 'Knife_', name: '短劍 [3]', category: 'equipment' },
  1202: { aegisName: 'Knife_', name: '短劍 [4]', category: 'equipment' },
  1243: {
    aegisName: 'Knife_',
    name: '初學者笨拙短劍',
    category: 'equipment',
  },
  1381: {
    aegisName: 'N_Battle_Axe',
    name: '新手專用戰斧',
    category: 'equipment',
  },
  1545: { aegisName: 'N_Mace', name: '新手專用鐵錘', category: 'equipment' },
  1639: { aegisName: 'N_Rod', name: '新手專用手杖 [3]', category: 'equipment' },
  1702: { aegisName: 'Bow_', name: '弓 [3]', category: 'equipment' },
  1742: {
    aegisName: 'N_Composite_Bow',
    name: '新手專用坎普茲弓 [3]',
    category: 'equipment',
  },
  2101: { aegisName: 'Guard_', name: '鐵盾', category: 'equipment' },
  2102: { aegisName: 'Guard_', name: '鐵盾 [1]', category: 'equipment' },
  2112: { aegisName: 'Novice_Guard', name: '新手鐵盾', category: 'equipment' },
  2301: { aegisName: 'Cotton_Shirt', name: '棉襯衫', category: 'equipment' },
  2302: { aegisName: 'Cotton_Shirt', name: '棉襯衫 [1]', category: 'equipment' },
  2352: { aegisName: 'Novice_Plate', name: '新手忍服', category: 'equipment' },
  2414: { aegisName: 'Novice_Boots', name: '新手便鞋', category: 'equipment' },
  2510: { aegisName: 'Novice_Hood', name: '新手斗篷', category: 'equipment' },
  2456: { aegisName: 'Para_Team_Boots1', name: '伊甸園短靴 I', category: 'equipment' },
  2560: { aegisName: 'Para_Team_Manteau', name: '伊甸園斗篷', category: 'equipment' },
  5055: {
    aegisName: 'Novice_Egg_Cap',
    name: '新手蛋殼帽',
    category: 'equipment',
  },
  6593: {
    aegisName: 'Cryptura_Hair_Coupon',
    name: '克里圖拉髮型券',
    category: 'etc',
  },
  5583: { aegisName: 'Para_Team_Hat', name: '伊甸園圓帽', category: 'equipment' },
  18730: {
    aegisName: 'Cryptura_Academy_Hat',
    name: '克里圖拉學院帽',
    category: 'equipment',
  },
  7060: {
    aegisName: 'Warp_Free_Ticket',
    name: '卡普拉傳送點 免費利用券',
    category: 'etc',
  },
  12004: {
    aegisName: 'Arrow_Container',
    name: '箭矢筒',
    category: 'consumable',
  },
  12008: {
    aegisName: 'Fire_Arrow_Container',
    name: '火箭矢筒',
    category: 'consumable',
  },
  12009: {
    aegisName: 'Silver_Arrow_Container',
    name: '銀箭矢筒',
    category: 'consumable',
  },
  13100: { aegisName: 'Six_Shooter', name: '六輪發手槍', category: 'equipment' },
  13101: { aegisName: 'Six_Shooter', name: '六輪發手槍 [1]', category: 'equipment' },
  13200: { aegisName: 'Bullet', name: '子彈', category: 'equipment' },
  15009: { aegisName: 'Para_Team_Uniform1', name: '伊甸園制服 I', category: 'equipment' },
  22508: { aegisName: 'Para_Team_Mark_', name: '伊甸園徽章', category: 'consumable' },
  23484: { aegisName: 'Firstaid_Box_5', name: '急救箱', category: 'consumable' },
  13041: {
    aegisName: 'Knife_',
    name: '新手專用笨拙短劍',
    category: 'equipment',
  },
  13415: {
    aegisName: 'N_Falchion',
    name: '新手專用圓月刀',
    category: 'equipment',
  },
  4006: { aegisName: 'Lunatic_Card', name: '瘋兔卡片', category: 'card' },
};
function indexedCatalogEntry(itemId) {
  const resolved = resolveItemAsset(itemId);
  // Classification comes from the authoritative rAthena equipment index, which
  // also covers items that have no asset-verified icon yet. Only fully unknown
  // items (no classification and no asset) are treated as absent.
  const classified =
    resolved.category === 'equipment' || resolved.equipment === true;
  if (resolved.assetStatus === 'missing' && !classified) return null;
  return {
    aegisName: resolved.aegisName ?? null,
    name: resolved.name,
    category: resolved.category ?? (classified ? 'equipment' : 'etc'),
    slots: Number(resolved.slots ?? 0),
    equipLocations: resolved.equipLocations ?? [],
  };
}
function catalogEntry(itemId) {
  return inventoryCatalog[itemId] ?? equipmentCatalog[itemId] ?? indexedCatalogEntry(itemId);
}

const equipSlots = [
  [1024, 'costumeHeadTop'],
  [2048, 'costumeHeadMid'],
  [4096, 'costumeHeadLow'],
  [8192, 'costumeGarment'],
  [256, 'headTop'],
  [512, 'headMid'],
  [1, 'headLow'],
  [2, 'rightHand'],
  [4, 'garment'],
  [8, 'accessoryRight'],
  [16, 'armor'],
  [32, 'leftHand'],
  [64, 'shoes'],
  [128, 'accessoryLeft'],
];
function equipmentSlot(mask) {
  return (
    equipSlots.find(([bit]) => (Number(mask) & bit) !== 0)?.[1] ?? 'unknown'
  );
}
async function queryEquipment(charId) {
  const output = await sql(
    `SELECT nameid,equip,amount,refine FROM inventory WHERE char_id=${Number(charId)} AND equip<>0 ORDER BY equip,nameid;`,
  );
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t'),
      itemId = Number(row[0]),
      known = equipmentCatalog[itemId] ?? indexedCatalogEntry(itemId);
    return {
      itemId,
      equipMask: Number(row[1]),
      slot: equipmentSlot(row[1]),
      amount: Number(row[2]),
      refine: Number(row[3]),
      aegisName: known?.aegisName ?? null,
      name: localizedItemName(itemId, known?.name),
    };
  });
}

async function queryEquipmentForCharacters(charIds) {
  const ids = [...new Set(charIds.map(Number).filter(Number.isSafeInteger))];
  const byCharacter = new Map(ids.map((charId) => [charId, []]));
  if (!ids.length) return byCharacter;
  const output = await sql(
    `SELECT char_id,nameid,equip,amount,refine FROM inventory WHERE char_id IN (${ids.join(',')}) AND equip<>0 ORDER BY char_id,equip,nameid;`,
  );
  if (!output) return byCharacter;
  for (const line of output.split(/\r?\n/)) {
    const row = line.split('\t');
    const charId = Number(row[0]);
    const itemId = Number(row[1]);
    const known = equipmentCatalog[itemId] ?? indexedCatalogEntry(itemId);
    byCharacter.get(charId)?.push({
      itemId,
      equipMask: Number(row[2]),
      slot: equipmentSlot(row[2]),
      amount: Number(row[3]),
      refine: Number(row[4]),
      aegisName: known?.aegisName ?? null,
      name: localizedItemName(itemId, known?.name),
    });
  }
  return byCharacter;
}
async function queryInventory(charId) {
  const output = await sql(
    `SELECT nameid,amount,equip,identify,refine,card0,card1,card2,card3 FROM inventory WHERE char_id=${Number(charId)} ORDER BY nameid;`,
  );
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t'),
      itemId = Number(row[0]),
      known = catalogEntry(itemId),
      resolved = resolveItemAsset(itemId);
    return {
      itemId,
      amount: Number(row[1]),
      equipped: Number(row[2]) !== 0,
      identified: row[3] === '1',
      refine: Number(row[4]),
      slots: Number(resolved?.slots ?? 0),
      cardIds: row.slice(5, 9).map(Number).filter(Number.isFinite),
      aegisName: known?.aegisName ?? null,
      name: localizedItemName(itemId, known?.name),
      category: known?.category ?? 'etc',
    };
  });
}

function mergeLiveInventory(items, derived, jobId = 0) {
  const liveItems = derived?.inventory ?? [];
  if (!liveItems.length)
    return items.map((item) => {
      const equipRestriction = equipmentRestriction(
        item.itemId,
        jobId,
        item.identified,
      );
      return {
        ...item,
        binId: null,
        inventoryIndex: null,
        inventoryGeneration: null,
        usable: false,
        equippable: item.category === 'equipment',
        canEquip: item.category === 'equipment' && !equipRestriction,
        equipRestriction,
        mergeable: item.category === 'card' && resolveItemAsset(item.itemId)?.equipLocations?.length !== 0,
      };
    });
  const stored = [...items];
  return liveItems.map((live) => {
    const index = stored.findIndex((item) => item.itemId === live.itemId),
      fallback = index >= 0 ? stored.splice(index, 1)[0] : null,
      known = catalogEntry(live.itemId),
      category =
        known?.category ??
        (live.mergeable
          ? 'card'
          : live.equippable
            ? 'equipment'
            : live.usable
              ? 'consumable'
              : 'etc');
    const identified = live.identified ?? fallback?.identified ?? true,
      equipRestriction = equipmentRestriction(live.itemId, jobId, identified);
    return {
      itemId: Number(live.itemId),
      itemKey: String(live.itemKey ?? ''),
      amount: Number(live.amount),
      equipped: Boolean(live.equipped),
      equipMask: Number(live.equipMask ?? 0),
      equipTarget: Number(live.equipTarget ?? 0),
      itemType: Number(live.itemType ?? -1),
      weaponType: String(live.weaponType ?? ''),
      identified,
      refine: Number(live.refine ?? fallback?.refine ?? 0),
      slots: Number(live.slotCount ?? fallback?.slots ?? 0),
      cardIds: Array.isArray(live.cardIds)
        ? live.cardIds.map((cardId) => Number(cardId)).filter(Number.isFinite)
        : fallback?.cardIds ?? [],
      aegisName: known?.aegisName ?? fallback?.aegisName ?? null,
      name: localizedItemName(
        live.itemId,
        known?.name ?? live.name ?? fallback?.name,
      ),
      category,
      binId: live.binId == null ? null : Number(live.binId),
      inventoryIndex: Number.isInteger(live.inventoryIndex)
        ? live.inventoryIndex
        : null,
      inventoryGeneration:
        live.inventoryGeneration != null
          ? Number(live.inventoryGeneration)
          : null,
      usable: Boolean(live.usable),
      equippable: Boolean(live.equippable),
      canEquip: Boolean(live.equippable) && !equipRestriction,
      equipRestriction,
      mergeable: Boolean(live.mergeable),
    };
  });
}

function liveEquipment(items) {
  return items
    .filter((item) => item.equipped && item.category === 'equipment')
    .map((item) => ({
      binId: item.binId,
      itemKey: item.itemKey,
      inventoryIndex: item.inventoryIndex ?? null,
      inventoryGeneration: item.inventoryGeneration ?? null,
      itemId: item.itemId,
      equipMask: item.equipMask,
      equipTarget: item.equipTarget,
      slot: equipmentSlot(item.equipMask || item.equipTarget),
      amount: item.amount,
      refine: item.refine,
      aegisName: item.aegisName,
      name: item.name,
    }));
}

function findInventoryEntry(entries, key, bin, index) {
  if (!Array.isArray(entries)) return null;
  if (/^[a-f0-9]+$/i.test(key))
    return entries.find((entry) => entry.itemKey === key) ?? null;
  if (Number.isInteger(index) && index >= 0)
    return entries.find((entry) => entry.inventoryIndex === index) ?? null;
  return entries.find((entry) => entry.binId === bin) ?? null;
}

function inventoryRequestMatches(item, input, prefix = '') {
  if (!item) return false;
  const fields = ['itemId', 'inventoryIndex', 'binId', 'itemKey'];
  const sameItem = fields.every(field => {
    const key = prefix ? prefix + field[0].toUpperCase() + field.slice(1) : field;
    const identityComponent = input[key];
    if (identityComponent == null || identityComponent === '') return true;
    if (field === 'itemKey') return String(item[field] ?? '') === String(identityComponent);
    return Number.isSafeInteger(Number(identityComponent)) && Number(item[field]) === Number(identityComponent);
  });
  if (!sameItem || !prefix) return sameItem;
  // What the card picker froze for the target (G8L-211 R3 F1). A snapshot without a generation cannot contradict it; Native still checks.
  const filledCards = cards => (Array.isArray(cards) ? cards.map(Number) : []).join(',').replace(/(^|,)0(,0)*$/, '');
  return (input.targetRefine == null || Number(item.refine ?? 0) === Number(input.targetRefine))
    && (input.targetCardIds == null || filledCards(item.cardIds) === filledCards(input.targetCardIds))
    && (input.targetInventoryGeneration == null || item.inventoryGeneration == null
      || Number(item.inventoryGeneration) === Number(input.targetInventoryGeneration));
}
