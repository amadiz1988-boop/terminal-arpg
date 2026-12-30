// G8L-289 時裝圖鑑畫面的計算：分類、排序、只畫看得到的格子、換上以後的樣子。這裡不碰 DOM，也不送指令；畫面在 wardrobe-ui.mjs。
import {costumeIds, costumeSlots} from './wardrobe-slots.generated.mjs';
import {costumeLook} from './wardrobe-looks.generated.mjs';
import {costumeSource} from './wardrobe-sources.generated.mjs';
import {wearCells} from './wardrobe-model.mjs';
import {itemsOfPage, parsePages, pageOf, bitOf, WARDROBE_WORN} from './wardrobe-contract.mjs';

// 分類是一張表：加一種（變身、髮型）只加一列，版面不用改。一件占兩格以上的都算套裝。
export const CATEGORIES = Object.freeze([
  {id: 'top', label: '頭飾', slot: 1}, {id: 'mid', label: '臉飾', slot: 2}, {id: 'low', label: '嘴飾', slot: 3}, {id: 'back', label: '背飾', slot: 4}, {id: 'set', label: '套裝', slot: 0},
].map(Object.freeze));
export const SORTS = Object.freeze([{id: 'new', label: '最新'}, {id: 'number', label: '編號'}, {id: 'name', label: '名稱'}].map(Object.freeze));
export function categoryOf(itemId) {
  const slots = costumeSlots(itemId);
  return slots.length ? CATEGORIES.find(({slot}) => slot === (slots.length > 1 ? 0 : slots[0])).id : null;
}
let all = null;
function everyOf(category) {
  if (!all) { all = new Map(CATEGORIES.map(({id}) => [id, []])); for (const id of costumeIds()) all.get(categoryOf(id)).push(id); }
  return all.get(category) ?? [];
}

// 圖鑑裡算數的：轉蛋抽得到的，加上已經有的（以前拿到、現在抽不到的也算）。清單、篩選的件數、收集進度都從這裡來。
export const bookItems = owned => costumeIds().filter(id => owned.has(id) || costumeSource(id));
// 篩選。更衣頁只有自己的，所以沒有「全部」和「未取得」。
export const PICKS = Object.freeze([{id: 'all', label: '全部', book: true}, {id: 'own', label: '已擁有'}, {id: 'lack', label: '未取得', book: true}, {id: 'recent', label: '最近使用'}, {id: 'star', label: '收藏'}].map(Object.freeze));
export const picksOf = book => PICKS.filter(one => book || !one.book);
const PICKED = {all: () => true, own: (id, {owned}) => owned.has(id), lack: (id, {owned}) => !owned.has(id), recent: (id, {recent}) => recent.includes(id), star: (id, {stars}) => stars.has(id)};
export const pickRows = (rows, pick, state) => rows.filter(id => PICKED[pick](id, state));

// 這一類要列出來的道具編號。owned：Set；fresh：這次打開才看到的；recent：最近穿過的，新的在前。圖鑑分頁連沒有的也列，有的在前面。
export function listItems({owned, stars, fresh, recent = [], worn = [], category, book = false, pick = book ? 'all' : 'own', sort = 'new', nameOf = String}) {
  const on = new Set(worn), rows = (book ? everyOf(category).filter(id => owned.has(id) || costumeSource(id)) : [...owned].filter(id => categoryOf(id) === category));
  const shown = pickRows(rows, pick, {owned, stars, recent}), names = sort === 'name' ? new Map(shown.map(id => [id, nameOf(id)])) : null;
  if (pick === 'recent') return shown.sort((a, b) => recent.indexOf(a) - recent.indexOf(b));
  const by = sort === 'number' ? (a, b) => a - b : names ? (a, b) => names.get(a).localeCompare(names.get(b), 'zh-Hant') || a - b : (a, b) => fresh.has(b) - fresh.has(a) || b - a;
  return shown.sort((a, b) => owned.has(b) - owned.has(a) || (book ? 0 : on.has(b) - on.has(a) || stars.has(b) - stars.has(a)) || by(a, b));
}

// 從這一身換到那一身要送的：[[格, 編號], …]，0 是脫下。占好幾格的只送一次。
export function wearSteps(from, to) {
  const steps = []; let worn = [...from];
  for (let at = 0; at < WARDROBE_WORN; at += 1) { const id = to[at]; if (id && worn[at] !== id) { steps.push([at + 1, id]); worn = wearCells(worn, at + 1, id, costumeSlots); } }
  for (let at = 0; at < WARDROBE_WORN; at += 1) if (worn[at] && !to[at]) { steps.push([at + 1, 0]); worn = wearCells(worn, at + 1, 0, costumeSlots); }
  return steps;
}
// 只記在這台裝置上的小清單（最近穿過的、找過的字）：新的在前，不重複，最多 max 個。
export const pushFront = (rows, values, max) => [...new Set([...values, ...rows])].slice(0, max);

// 捲到哪裡畫到哪裡：上下各多畫 extra 列。
export function visibleRange({top, height, rowHeight, columns, count, extra = 2}) {
  const rows = Math.ceil(count / columns), first = Math.max(0, Math.min(rows, Math.floor(top / rowHeight) - extra)), last = Math.min(rows, Math.ceil((top + height) / rowHeight) + extra);
  return {from: first * columns, to: Math.min(count, Math.max(first, last) * columns), rows};
}

// 畫面上的樣子：伺服器推來的外觀，穿著的時裝蓋上去（和 Native costume_wardrobe_look 同一套：占好幾格的只畫在最上面那格）。
// 空的格照伺服器的（底下穿的一般裝備）；bare：剛脫下、伺服器的新外觀還沒到的格，先當作沒有。藏起來、現在不能穿的照伺服器的。
const LOOK_FIELD = ['headTop', 'headMid', 'headBottom', 'robe'];
export function wornLook(look, {worn, blocked = [], show = true, bare = null}) {
  if (!look || typeof look !== 'object' || Array.isArray(look) || !show) return look;
  const next = {...look};
  LOOK_FIELD.forEach((field, at) => {
    const id = worn[at]; if (!id && bare?.has(at + 1)) next[field] = 0;
    if (!id || blocked.includes(at + 1)) return;
    next[field] = worn.slice(0, at).includes(id) ? 0 : costumeLook(id);
  });
  return next;
}

// 哪些是這台裝置上次關掉圖鑑以後才有的（「新」標）。只是標示，記在這台裝置上；第一次打開不標。
export function readSeen(text) {
  let rows = null; try { rows = parsePages(JSON.parse(text)); } catch { return null; }
  return rows && new Set(rows.flatMap(([page, bits]) => itemsOfPage(page, bits)));
}
export function writeSeen(items) {
  const pages = new Map();
  for (const id of items) pages.set(pageOf(id), (pages.get(pageOf(id)) ?? 0n) | bitOf(id));
  return JSON.stringify([...pages].map(([page, bits]) => [page, bits.toString(16).padStart(16, '0')]));
}
