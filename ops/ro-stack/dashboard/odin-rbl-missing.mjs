// G8L-211：Legacy 舞台要不到的檔（從 odin-rbl-stage.mjs 原樣搬出，那支檔已到行數上限）。
import MemoryManager from './vendor/rbl/Core/MemoryManager.js';

// Missing pieces (R3 work order 5): every load Legacy asks ends in MemoryManager.set(filename, data, error) (Core/MemoryManager.js:93-101: an
// error or no data runs the item's onerror, the layer is skipped); a failure is counted by what it was, once per file, and handed to diagnose.
// Legacy's names are cp949 bytes read as latin1 (DBManager.js paths); first match wins, so the body and head folders come before the weapons'.
const KINDS = [
  ['body', /^data\/sprite\/\xc0\xce\xb0\xa3\xc1\xb7\/\xb8\xf6\xc5\xeb\//i], // 인간족/몸통
  ['head', /^data\/sprite\/\xc0\xce\xb0\xa3\xc1\xb7\/\xb8\xd3\xb8\xae\xc5\xeb\//i], // 인간족/머리통
  ['shield', /^data\/sprite\/\xb9\xe6\xc6\xd0\//i], // 방패
  ['weapon', /^data\/sprite\/\xc0\xce\xb0\xa3\xc1\xb7\//i], // 인간족/<job>/ (the weapon sprites)
  ['hat', /^data\/sprite\/\xbe\xc7\xbc\xbc\xbb\xe7\xb8\xae\//i], // 악세사리
  ['robe', /^data\/sprite\/\xb7\xce\xba\xea\//i], // 로브
  ['monster', /^data\/sprite\/\xb8\xf3\xbd\xba\xc5\xcd\//i], // 몬스터
  ['npc', /^data\/sprite\/npc\//i], // G8L-211 H4: NPC bodies (DB.getBodyPath data/sprite/npc/)
  ['homun', /^data\/sprite\/homun\//i], // G8L-211 M1: homunculus bodies (DB.getBodyPath data/sprite/homun/)
  ['item', /^data\/sprite\/\xbe\xc6\xc0\xcc\xc5\xdb\//i], // 아이템 (G8L-211 H3: DB.getItemPath, ground items)
  ['palette', /^data\/palette\//i],
  ['map', /^data\/([^/]+\.(rsw|gnd|gat)$|texture\/|model\/)/i],
];
export const missingKind = file => KINDS.find(([, test]) => test.test(String(file).replaceAll('\\', '/')))?.[0] ?? 'other';
export const missing = { counts: {}, seen: new Set(), report: null };
export function countMissing(kind, file) {
  if (missing.seen.has(file)) return;
  missing.seen.add(file);
  missing.counts[kind] = (missing.counts[kind] ?? 0) + 1;
  try { missing.report?.(kind, file); } catch { /* the count never stops a frame */ }
}
let memoryWatched = false;
export function watchMissing() {
  if (memoryWatched) return;
  memoryWatched = true;
  const set = MemoryManager.set;
  MemoryManager.set = (filename, data, error) => {
    if (error || !data) countMissing(missingKind(filename), filename);
    return set(filename, data, error);
  };
}
