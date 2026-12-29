// G8L-289 時裝圖鑑：每件時裝穿在哪幾格（1 頭上、2 頭中、3 頭下、4 披風）。圖鑑要列出沒有名稱資料的時裝，也要先知道換上會占哪幾格。
// Usage: node scripts/generate-wardrobe-slots.mjs --native <ghost-island-rathena root> [--check]
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const OUT = new URL('../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs', import.meta.url);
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
// One line per set of slots: the item numbers in order, each as the step from the one before (base 36).
export function pack(slots) {
  const groups = {};
  for (const [id, bits] of slots) (groups[bits] ??= []).push(id);
  return Object.fromEntries(Object.entries(groups).map(([bits, ids]) => [bits, ids.map((id, at) => (id - (ids[at - 1] ?? 0)).toString(36)).join(' ')]));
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
`;

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).at(-1))) {
  const root = process.argv[process.argv.indexOf('--native') + 1];
  if (!process.argv.includes('--native') || !root) throw Error('--native <ghost-island-rathena root>');
  const text = render(readSlots(FILES.map(file => join(root, file)).filter(existsSync).map(file => readFileSync(file, 'utf8'))));
  if (process.argv.includes('--check')) { if (readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') !== text) throw Error('WARDROBE_SLOTS_STALE'); }
  else writeFileSync(OUT, text);
  console.log(`WARDROBE_SLOTS ${/COSTUME_COUNT = (\d+)/.exec(text)[1]}`);
}
