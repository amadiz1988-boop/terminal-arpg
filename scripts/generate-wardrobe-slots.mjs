// G8L-289 時裝圖鑑：每件時裝穿在哪幾格（1 頭上、2 頭中、3 頭下、4 披風）、外觀編號是多少、從哪一台轉蛋抽、要幾級才能穿。圖鑑要列出沒有名稱資料的時裝，也要先知道換上會占哪幾格、長什麼樣子。
// Usage: node scripts/generate-wardrobe-slots.mjs --native <ghost-island-rathena root> [--check]
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const OUT = new URL('../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs', import.meta.url);
const LOOKS = new URL('../ops/ro-stack/dashboard/wardrobe-looks.generated.mjs', import.meta.url);
const SOURCES = new URL('../ops/ro-stack/dashboard/wardrobe-sources.generated.mjs', import.meta.url), POOLS = 'conf/gacha_costume_pools.json';
const SLOT = {Costume_Head_Top: 1, Costume_Head_Mid: 2, Costume_Head_Low: 4, Costume_Garment: 8};
const FILES = ['db/re/item_db_equip.yml', 'db/re/item_db_etc.yml', 'db/re/item_db_usable.yml', 'db/import/item_db.yml']; // later files replace fields of the earlier ones

export function readSlots(texts) {
  const bits = new Map();
  for (const text of texts) {
    let id = 0, inside = false;
    for (const line of text.split(/\r?\n/)) {
      const head = /^  - Id: (\d+)/.exec(line);
      if (head) { id = Number(head[1]); inside = false; continue; }
      if (/^    \S/.test(line)) { inside = /^    Locations:/.test(line); continue; }
      const place = inside && /^      (\w+): (true|false)/.exec(line);
      if (!place || !SLOT[place[1]]) continue;
      const had = bits.get(id) ?? 0;
      bits.set(id, place[2] === 'true' ? had | SLOT[place[1]] : had & ~SLOT[place[1]]);
    }
  }
  return new Map([...bits].filter(([, value]) => value).sort(([a], [b]) => a - b));
}
// Item number -> View (the look number Native sends for it).
export function readLooks(texts) {
  const looks = new Map();
  for (const text of texts) {
    let id = 0;
    for (const line of text.split(/\r?\n/)) {
      const head = /^  - Id: (\d+)/.exec(line); if (head) { id = Number(head[1]); continue; }
      const view = /^    View: (\d+)/.exec(line); if (view) looks.set(id, Number(view[1]));
    }
  }
  return looks;
}
// Item number -> the lowest base level that may wear it (only those above 1).
export function readLevels(texts) {
  const levels = new Map();
  for (const text of texts) {
    let id = 0;
    for (const line of text.split(/\r?\n/)) {
      const head = /^  - Id: (\d+)/.exec(line); if (head) { id = Number(head[1]); continue; }
      const level = /^    EquipLevelMin: (\d+)/.exec(line); if (level) levels.set(id, Number(level[1]));
    }
  }
  return levels;
}
const steps = ids => ids.map((id, at) => (id - (ids[at - 1] ?? 0)).toString(36)).join(' ');
// The gacha pools as one row per machine and tier. An item outside every pool has no row: it cannot be drawn.
export function renderSources(slots, levels, {machines}) {
  const rows = Object.entries(machines).flatMap(([machine, pool]) => Object.entries(pool).filter(([, ids]) => Array.isArray(ids))
    .map(([tier, ids]) => [`${machine} ${tier}`, steps(ids.filter(id => slots.has(id)).sort((a, b) => a - b))])).filter(([, packed]) => packed);
  return `// @generated scripts/generate-wardrobe-slots.mjs DO NOT EDIT. Which gacha machine and tier holds each costume (item numbers as base-36 steps), and the level some of them need.
const PACKED = ${JSON.stringify(Object.fromEntries(rows), null, 1)};
const LEVELS = new Map(${JSON.stringify([...levels].filter(([id, level]) => slots.has(id) && level > 1).sort(([a], [b]) => a - b))});
let table = null;
function load() {
  table = new Map();
  for (const [key, packed] of Object.entries(PACKED)) { const [machine, tier] = key.split(' '), source = Object.freeze({machine, tier}); let id = 0; for (const step of packed.split(' ')) table.set(id += parseInt(step, 36), source); }
  return table;
}
// {machine, tier}, or null: no machine has it.
export const costumeSource = itemId => (table ?? load()).get(Number(itemId)) ?? null;
export const costumeLevel = itemId => LEVELS.get(Number(itemId)) ?? 1;
`;
}
// One line per set of slots: the item numbers in order, each as the step from the one before (base 36).
export function pack(slots) {
  const groups = {};
  for (const [id, bits] of slots) (groups[bits] ??= []).push(id);
  return Object.fromEntries(Object.entries(groups).map(([bits, ids]) => [bits, steps(ids)]));
}
export const render = slots => `// @generated scripts/generate-wardrobe-slots.mjs DO NOT EDIT. ${slots.size} costumes; key = slots (1 頭上, 2 頭中, 4 頭下, 8 披風 added up), value = item numbers as base-36 steps.
export const COSTUME_COUNT = ${slots.size};
const PACKED = ${JSON.stringify(pack(slots), null, 1)};
let table = null;
function load() {
  table = new Map();
  for (const [bits, steps] of Object.entries(PACKED)) {
    const own = Object.freeze([1, 2, 3, 4].filter(slot => Number(bits) & (1 << (slot - 1)))); let id = 0;
    for (const step of steps.split(' ')) table.set(id += parseInt(step, 36), own);
  }
  return table;
}
// The slots a costume fills; [] = not a costume.
export const costumeSlots = itemId => (table ?? load()).get(Number(itemId)) ?? [];
// Every costume, by number.
export const costumeIds = () => [...(table ?? load()).keys()].sort((a, b) => a - b);
`;
// In the order of all costumes by number; a costume without a View is 0: worn, it shows nothing.
export const renderLooks = (slots, looks) => `// @generated scripts/generate-wardrobe-slots.mjs DO NOT EDIT. The look number of every costume, in item-number order, base 36.
import {costumeIds} from './wardrobe-slots.generated.mjs';
const PACKED = ${JSON.stringify([...slots.keys()].map(id => (looks.get(id) ?? 0).toString(36)).join(' '))};
let table = null;
export function costumeLook(itemId) {
  if (!table) { const ids = costumeIds(); table = new Map(PACKED.split(' ').map((look, at) => [ids[at], parseInt(look, 36)])); }
  return table.get(Number(itemId)) ?? 0;
}
`;

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).at(-1))) {
  const root = process.argv[process.argv.indexOf('--native') + 1];
  if (!process.argv.includes('--native') || !root) throw Error('--native <ghost-island-rathena root>');
  const texts = FILES.map(file => join(root, file)).filter(existsSync).map(file => readFileSync(file, 'utf8')), slots = readSlots(texts), pools = JSON.parse(readFileSync(join(root, POOLS), 'utf8'));
  for (const [out, text] of [[OUT, render(slots)], [LOOKS, renderLooks(slots, readLooks(texts))], [SOURCES, renderSources(slots, readLevels(texts), pools)]]) {
    if (!process.argv.includes('--check')) writeFileSync(out, text);
    else if (!existsSync(out) || readFileSync(out, 'utf8').replace(/\r\n/g, '\n') !== text) throw Error('WARDROBE_SLOTS_STALE');
  }
  console.log(`WARDROBE_SLOTS ${slots.size}`);
}
