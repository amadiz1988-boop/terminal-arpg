#!/usr/bin/env node
// G8L-211 會生活的城鎮：加一座城。從 Native 的 NPC 腳本自動產 scripts/town-life/<地圖>.json：站著的人、門（傳送點）、範圍、抵達點。之後 gen-town-life.mjs --write <地圖> 排劇本。
//   node scripts/new-town-life.mjs <地圖> <Native 根目錄> --arrival x,y [--main x,y（玩家聚集的地方）]
// 不為哪一座城寫特例：要調的（seed、quiet、doors、dates…）直接改產出來的 json，欄位說明見 g8l_hub.json 與 gen-town-life.mjs layout()。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MonsterTable from '../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js';
import { STEP } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { readCells } from './gen-town-life.mjs';

const UNSEEN = new Set([-1, 45, 111, 139, 722, 1905, 2337]), NAMES = new Map(Object.entries(MonsterTable).map(([id, name]) => [name.toUpperCase(), Number(id)])); // 看不見的：傳送點、空氣、公會旗
// Native 開著哪些腳本（npc/re/scripts_main.conf，import、delnpc 照 rAthena map_config_read）
export function scripts(root, conf = 'npc/re/scripts_main.conf', on = new Set()) {
  if (existsSync(join(root, conf))) for (const raw of readFileSync(join(root, conf), 'latin1').split(/\r?\n/)) {
    const m = raw.split('//')[0].match(/^\s*(\w+)\s*:\s*(\S+)/); if (!m) continue;
    if (m[1] === 'npc') on.add(m[2]); else if (m[1] === 'delnpc') on.delete(m[2]); else if (m[1] === 'import') scripts(root, m[2], on);
  }
  return on;
}
export function placed(root, map) { // → { npcs: [[外觀, x, y]], warps: [[x, y]] }
  const npcs = new Map(), warps = new Map();
  for (const file of scripts(root)) {
    if (!existsSync(join(root, file))) continue;
    for (const line of readFileSync(join(root, file), 'latin1').split(/\r?\n/)) {
      const m = line.match(/^([\w@-]+),(\d+),(\d+),\d+\t(script|shop|cashshop|itemshop|pointshop|duplicate\([^)]*\)|warp)\t[^\t]+\t([^\t{,]+)/); if (!m || m[1] !== map) continue;
      const x = Number(m[2]), y = Number(m[3]), id = /^-?\d+$/.test(m[5]) ? Number(m[5]) : NAMES.get(m[5].trim().toUpperCase());
      if (m[4] === 'warp') warps.set(`${x},${y}`, [x, y]); else if (id > 0 && !UNSEEN.has(id) && !/HIDDEN|INVISIBLE|CLEAR_NPC|GUILD_FLAG/.test(m[5])) npcs.set(`${x},${y}`, [id, x, y]);
    }
  }
  return { npcs: [...npcs.values()].toSorted((a, b) => a[2] - b[2] || a[1] - b[1]), warps: [...warps.values()] };
}
// 傳送點 → 門：往哪個方向走進去（那一邊 3 格內就是牆，反方向至少 4 格是路）。找不到就不當門
export function door([x, y], walkable) {
  let best = null; for (const k of [4, 2, 6, 0]) { const [dx, dy] = STEP[k]; let open = 0, shut = 0; for (let n = 1; n <= 5; n++) if (walkable(x - dx * n, y - dy * n)) open++; for (let n = 1; n <= 5; n++) if (!walkable(x + dx * n, y + dy * n)) shut++; if (open >= 4 && shut >= 2 && (!best || open + shut > best[0])) best = [open + shut, x, y, dx, dy]; }
  return best?.slice(1) ?? null;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const arg = name => { const k = process.argv.indexOf(name); return k < 0 ? null : process.argv[k + 1]; }, [map, root] = process.argv.slice(2), cell = v => v.split(',').map(Number);
  if (!map || !root || !arg('--arrival')) { console.error('node scripts/new-town-life.mjs <地圖> <Native 根目錄> --arrival x,y [--main x,y（玩家聚集的地方）]'); process.exit(2); }
  const walkable = readCells(map), arrival = cell(arg('--arrival')), { npcs, warps } = placed(root, map), seen = new Set(), queue = [arrival]; if (!walkable(...arrival)) throw Error('抵達點站不住');
  let [x0, y0, x1, y1] = [...arrival, ...arrival]; for (const [x, y] of queue) for (const [dx, dy] of STEP) { const a = x + dx, b = y + dy, k = b * 1000 + a; if (seen.has(k) || !walkable(a, b)) continue; seen.add(k); queue.push([a, b]); x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
  const doors = warps.map(w => door(w, walkable)).filter(d => d && seen.has((d[1] - d[3] * 2) * 1000 + d[0] - d[2] * 2)), file = join(import.meta.dirname, 'town-life', `${map}.json`);
  const row = v => JSON.stringify(v), town = { seed: 1, minutes: 6, main: [...cell(arg('--main') ?? arg('--arrival')), 20], arrival, box: [x0, y0, x1 - x0 + 1, y1 - y0 + 1], doors, npcs };
  writeFileSync(file, `{\n "//": "scripts/new-town-life.mjs 產的；欄位說明見 g8l_hub.json",\n${Object.entries(town).map(([k, v]) => ` ${row(k)}: ${row(v)}`).join(',\n')}\n}\n`);
  console.log(`${map}：範圍 ${x1 - x0 + 1}×${y1 - y0 + 1}、走得到 ${seen.size} 格、站著 ${npcs.length} 人、傳送點 ${warps.length} 個（當門的 ${doors.length} 個）→ ${file}`);
}
