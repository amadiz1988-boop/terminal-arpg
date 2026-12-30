#!/usr/bin/env node
// G8L-211 居民去看風景：城裡的長路離線排好（public/ro/data/town-life/sight.json），手機只查表。登船口旁邊那一小片怎麼站由手機照班次算（odin-sight-plan.mjs）。
//   node scripts/gen-sight-routes.mjs --write    重產（幾秒）；城鎮劇本（gen-town-life.mjs）重產後也要重跑，本地人的位子變了路就變了
//   node scripts/gen-sight-routes.mjs --check    專案裡的檔是不是照現在的設定產的
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { STEP, far, trace, STYLES } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { readCells } from './gen-town-life.mjs';
import { route } from './lib/town-script.mjs';

const DIR = join(import.meta.dirname, '../public/ro/data/town-life'), OUT = join(DIR, 'sight.json'), json = f => JSON.parse(readFileSync(join(DIR, `${f}.json`), 'utf8'));
// 哪幾座城的哪一種船：center＝看船的那一片的中心，mouth＝進出那一片的路口，box＝那一片 [左, 下, 右, 上]，doors＝乘客從哪幾個門進出；沒寫就用居民資料裡最近的兩個門。寫了 doors 的地方（艾音布羅克的登船月台）走路不通城裡，中間是空港的室內：本地人走進最近的門（seats 是走到那個門、空的＝他就在屋裡）、過一會兒從這個門出來
export const PORTS = Object.freeze({
  einbroch: { kind: 'air', center: [86, 260], mouth: [71, 253], box: [66, 250, 100, 270], doors: [{ at: [64, 236], in: [0, -3] }] },
  yuno: { kind: 'air', center: [52, 197], mouth: [52, 188], box: [28, 184, 84, 218] },
  alberta: { kind: 'ship', center: [240, 92], mouth: [226, 100], box: [222, 64, 249, 119] },
});
export function build() {
  const maps = {}, hub = json(HUB_NPCS.map), extra = json('prontera'), travel = json('travel');
  const riders = travel.people.map(r => [...hub.cast, ...extra.cast].find(c => c.id === r.id)).filter(Boolean).map(({ id, walk, kind, ms, spr, act_, gait, beat, pace }) => ({ id, walk, kind, ms, spr, act_, gait, beat, ...(pace && { pace }) }));
  for (const [map, port] of Object.entries(PORTS)) {
    const town = json(map), walk = readCells(map), stood = new Set(town.still.map(([, x, y]) => x * 4096 + y)), cost = (x, y) => (!walk(x, y) || stood.has(x * 4096 + y) ? 0 : STEP.every(([i, j]) => walk(x + i, y + j)) ? 1 : 2); // 盡量不貼牆
    const fits = P => STYLES.some((_, k) => { const p = trace(P, k); return p && p.x.every((x, i) => walk(Math.round(x), Math.round(p.y[i]))); });
    const way = (a, b) => { const P = route(cost, ...a, ...b, 60); if (!P || !fits(P)) return null; return P; };
    const doors = (port.doors ?? town.nodes.flatMap((n, k) => (n.k === 'door' ? town.seats.filter(s => s[2] === k).map(([x, y]) => ({ at: [x, y], in: n.in })) : []))).map(d => ({ ...d, way: way(d.at, port.mouth) })).filter(d => d.way).toSorted((a, b) => len(a.way) - len(b.way)).slice(0, 2);
    const mine = town.cast.map((c, p) => (c.local ? p : -1)).filter(p => p >= 0), used = seatsOf(town), seats = {};
    const homes = town.nodes.flatMap((n, k) => (n.k === 'door' ? town.seats.filter(s => s[2] === k).map(([x, y]) => [x, y, x + n.in[0], y + n.in[1]]) : [])); // 走不通的地方：先走進最近的門
    const inside = s => { const at = town.seats[s].slice(0, 2); if (homes.some(h => h[0] === at[0] && h[1] === at[1])) return []; const L = homes.toSorted((a, b) => far(...at, a[0], a[1]) - far(...at, b[0], b[1])).slice(0, 2).map(h => [way(at, h.slice(0, 2)), h]).filter(v => v[0]).toSorted((a, b) => len(a[0]) - len(b[0])); return L.length ? [...L[0][0], ...L[0][1].slice(2)] : undefined; };
    for (const p of mine) for (const s of used.get(p) ?? []) seats[s] ??= port.doors ? inside(s) : way(town.seats[s].slice(0, 2), port.mouth) ?? undefined;
    maps[map] = { ...port, doors, fans: mine, seats, ...(port.doors && { inside: true }) };
  }
  return { '//': 'scripts/gen-sight-routes.mjs 產；seats：第幾個位子 → 走到 mouth 的折點 [x, y, …]', riders, maps };
}
const len = P => { let s = 0; for (let k = 2; k < P.length; k += 2) s += far(P[k - 2], P[k - 1], P[k], P[k + 1]); return s; };
function seatsOf(town) { // 每一位一天會站到的位子（晴雨兩份都算）
  const out = new Map(); for (const text of [town.script, town.wet].filter(Boolean)) { const b = Buffer.from(text, 'base64'); for (let o = 0; o < b.length; o += 12 + (b[o + 6] | b[o + 7] << 8)) { const S = out.get(b[o]) ?? out.set(b[o], new Set()).get(b[o]); S.add(b[o + 1] | b[o + 2] << 8); let q = o + 12; for (let k = 0; k < b[o + 5]; k++) { S.add(b[q + 2] | b[q + 3] << 8); q += 4; while (b[q] & 31) q++; q++; } } }
  return out;
}
export const text = () => `${JSON.stringify(build())}\n`;
if (process.argv[1] === import.meta.filename) {
  const now = text(); if (process.argv.includes('--write')) { writeFileSync(OUT, now); console.log(`sight.json ${(now.length / 1024).toFixed(1)} KB`); } else if (readFileSync(OUT, 'utf8') !== now) { console.error('sight.json 不是照現在的設定產的：node scripts/gen-sight-routes.mjs --write'); process.exitCode = 1; }
}
