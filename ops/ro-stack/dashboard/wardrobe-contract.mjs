// G8L-289 時裝圖鑑：網頁和伺服器共用的格式。純函式，不碰畫面、網路、計時器。
// Native 契約：docs/contracts/g8l289-wardrobe-commands.md（七個指令、f.cw、WARDROBE 開頁快照）。
export const WARDROBE_KIND = 'WARDROBE';
export const WARDROBE_ACTIONS = Object.freeze(['costume_register', 'wardrobe_wear', 'wardrobe_save', 'wardrobe_apply', 'wardrobe_star', 'costume_display', 'wardrobe_off_seen']);
export const WARDROBE_SLOTS = 16;   // 一個方案存 16 格；1～4 開放，5～16 留給變身和美容
export const WARDROBE_WORN = 4;
export const WARDROBE_CABINETS = 7;
export const PAGE_BITS = 63;        // 一頁 63 件：道具編號 ÷ 63 是頁，餘數是第幾個位元
export const SLOT_NAMES = Object.freeze({1: '頭上', 2: '頭中', 3: '頭下', 4: '披風'});
const MAX_ITEM = 4294967295, MAX_INVENTORY = 200;
const SLOT_MASKS = Object.freeze([1024, 2048, 4096, 8192]); // 時裝的頭上、頭中、頭下、披風（Native 的裝備位元）

const whole = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const itemOf = value => whole(value, 1, MAX_ITEM);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// 這件穿在哪幾格（道具資料的 equipMask）；[] 是沒有資料，或不是時裝。
export const slotsOfMask = mask => SLOT_MASKS.flatMap((bit, at) => ((Number(mask) & bit) !== 0 ? [at + 1] : []));

// 剛好是 Native 的嚴格內容；null＝這裡就退回，不寫資料庫。
export function wardrobePayload(action, body) {
  if (!isObject(body)) return null;
  const {itemId, inventoryIndex, dropEnchant, slot, cabinet, costumeOnly, discard, star, show} = body;
  switch (action) {
    case 'costume_register':
      return itemOf(itemId) && whole(inventoryIndex, 0, MAX_INVENTORY - 1) && (dropEnchant === undefined || typeof dropEnchant === 'boolean')
        ? {itemId, inventoryIndex, ...(dropEnchant === undefined ? {} : {dropEnchant})} : null;
    case 'wardrobe_wear': return whole(slot, 1, WARDROBE_SLOTS) && whole(itemId, 0, MAX_ITEM) ? {slot, itemId} : null;
    case 'wardrobe_save': return whole(cabinet, 1, WARDROBE_CABINETS) ? {cabinet} : null;
    case 'wardrobe_apply':
      return whole(cabinet, 1, WARDROBE_CABINETS) && typeof costumeOnly === 'boolean' && typeof discard === 'boolean' ? {cabinet, costumeOnly, discard} : null;
    case 'wardrobe_star': return itemOf(itemId) && typeof star === 'boolean' ? {itemId, star} : null;
    case 'costume_display': return typeof show === 'boolean' ? {show} : null;
    case 'wardrobe_off_seen': return {};
    default: return null;
  }
}

const HEX = /^[0-9a-f]{16}$/;
const CAP = 1n << BigInt(PAGE_BITS);
// [[頁, 16 位十六進位]] → [[頁, BigInt]]；有一列看不懂就整包不收（null）。
export function parsePages(rows) {
  if (!Array.isArray(rows)) return null;
  const out = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2 || !whole(row[0], 0, Math.floor(MAX_ITEM / PAGE_BITS)) || typeof row[1] !== 'string' || !HEX.test(row[1])) return null;
    const bits = BigInt(`0x${row[1]}`);
    if (bits >= CAP) return null;
    out.push([row[0], bits]);
  }
  return out;
}
export const pageOf = itemId => Math.floor(itemId / PAGE_BITS);
export const bitOf = itemId => 1n << BigInt(itemId % PAGE_BITS);
export function itemsOfPage(page, bits) {
  const out = [];
  for (let at = 0, rest = bits; rest !== 0n; at += 1, rest >>= 1n) if (rest & 1n) out.push(page * PAGE_BITS + at);
  return out;
}

// 取得的先後（舊到新）：三個字一件，85 進位；`~` 開頭的是「從這裡起是哪一天拿到的」，先不顯示。寫法照 Native src/common/costume_order.hpp。
export const ORDER_MARK = 3;
const ORDER_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$()*+-./:;=>?@[]^_{|}', ORDER_VALUE = new Map([...ORDER_DIGITS].map((char, at) => [char, at]));
export const parseOrder = text => (typeof text === 'string' && text.length % ORDER_MARK === 0 && [...text].every((char, at) => ORDER_VALUE.has(char) || (char === '~' && at % ORDER_MARK === 0)) ? text : null);
// 先後只是附帶的：壞掉或沒有就當空的（照編號排）並記一筆，圖鑑照開。
const orderOrNone = value => { const order = parseOrder(value); if (order === null) console.warn('Wardrobe order unreadable', typeof value, value?.length); return order ?? ''; };
export function orderItems(text) {
  const out = [];
  for (let at = 0; at < text.length; at += ORDER_MARK) if (text[at] !== '~') out.push([0, 1, 2].reduce((id, next) => id * 85 + ORDER_VALUE.get(text[at + next]), 0));
  return out;
}

// 一整套：16 個道具編號，0 是空的。
export const parseSet = set => (Array.isArray(set) && set.length === WARDROBE_SLOTS && set.every(id => whole(id, 0, MAX_ITEM)) ? [...set] : null);
// 有變的格 [[格, 道具]]。
export const parseCells = rows => (Array.isArray(rows) && rows.every(row => Array.isArray(row) && row.length === 2 && whole(row[0], 1, WARDROBE_SLOTS) && whole(row[1], 0, MAX_ITEM))
  ? rows.map(row => [...row]) : null);
const parseSlots = rows => (Array.isArray(rows) && rows.every(slot => whole(slot, 1, WARDROBE_SLOTS)) ? [...rows] : null);

// 開頁快照裡的 wardrobe；null＝不能用（呼叫的人當成漏了，請玩家重開）。
export function parseWardrobe(value) {
  if (!isObject(value)) return null;
  const owned = parsePages(value.owned), order = orderOrNone(value.order), worn = parseSet(value.worn), blocked = parseSlots(value.blocked);
  if (!owned || !worn || !blocked || !whole(value.src, 0, WARDROBE_CABINETS) || !whole(value.starMax, 0, 1000) ||
      typeof value.dirty !== 'boolean' || typeof value.show !== 'boolean' ||
      !Array.isArray(value.stars) || !value.stars.every(itemOf) || !Array.isArray(value.cabinets)) return null;
  const cabinets = [];
  for (const row of value.cabinets) {
    const set = Array.isArray(row) && row.length === 2 && whole(row[0], 1, WARDROBE_CABINETS) ? parseSet(row[1]) : null;
    if (!set) return null;
    cabinets.push([row[0], set]);
  }
  return {owned, order, worn, blocked, cabinets, src: value.src, dirty: value.dirty, stars: [...value.stars], starMax: value.starMax, show: value.show};
}
