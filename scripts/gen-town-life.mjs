#!/usr/bin/env node
// G8L-211 會生活的城鎮：世界樹的地點、小路、名單（public/ro/data/town-life/g8l_hub.json，頁面開了 ?life=new 才抓）。
//   node scripts/gen-town-life.mjs --write --looks <放走路圖 .act/.spr 的資料夾>   重產（換地圖、換人、NPC 搬家都要重跑）
//   node scripts/gen-town-life.mjs --check                                        專案裡的資料是不是現在算出來的（不需要圖檔）
// 可走格：public/ro/data/odin-map-cells（Native map_cache）；站著的人：odin-hub-npcs.mjs（Native npc/custom）。兩樣都在專案裡，CI 能重算。
// 使用者硬規則（12/24）：沒有真正走路圖的 NPC 一律不准走。不靠手寫名單，看圖檔自動判定（canWalk）；不合格就剔除並報錯。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { readBlock, readPack, LIMITS, TYPE } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { STEP, far, heading } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { STILL } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';

globalThis.self ??= globalThis; // 原廠讀檔程式是給瀏覽器用的（Utils/BinaryReader.js:24）
const { default: Action } = await import('../ops/ro-stack/dashboard/vendor/rbl/Loaders/Action.js');
const repo = join(import.meta.dirname, '..');
export const OUT = join(repo, 'public/ro/data/town-life/g8l_hub.json');
const LOOKS = 'docs/project-control/odin-rbl-tw-npc.json', LIFE = join(repo, 'ops/ro-stack/dashboard/odin-town-life.mjs');

// ---- 這座城的設定（換地圖、加人只改這裡）
export const TOWN = {
  map: 'g8l_hub', box: [130, 120, 135, 143], // 用到的範圍：左下角、寬、高
  plaza: [192, 163, 208, 181], arrival: [200, 170], // 使用者要的抵達空地：可以走過，不設停留點；抵達那一格附近繞開
  aside: [[190, 140, 212, 160], [193, 186, 206, 191]], // 帳篷南邊、花屋北邊兩條繞路加價：東西向的人多半走空地，抵達點才看得到
  pub: '酒館',
  // 門：在哪一格、往哪裡走進去（逐棟對過 spl_in01 的門）。小路從門前兩格開始，直直走進門
  doors: { 大屋: [197, 193, 0, 1], 西南屋: [170, 168, 0, 1], 酒館: [156, 210, 0, 1], 北屋: [198, 240, 0, 1], 書庫: [238, 212, 0, 1], 工坊: [228, 164, 0, 1] },
  // 聊天團：成員的外觀編號、熱鬧程度、和哪一團算一起（麥克明斯那兩位就站在第二團旁邊，算同一團，其中一位走了才不會剩一個人）
  groups: { P1: [[19017, 19014, 19009], 1.5], P2: [[19001, 19018, 19005], 1.5], P7: [[19002, 19019], 1.2, 'P2'], P3: [[19012, 19016, 19013], 1.5], P4: [[19004, 19007, 19000], 1.5], P5: [[19003, 19015, 19006], 1.5], P6: [[19011, 19010, 19008], 1.5],
    T18: [[19254, 19177, 19220], 0.5], T38: [[19135, 19282, 19229], 0.5], T43: [[19199, 19126], 0.5], T13: [[19256, 19162], 0.4], C1: [[19264, 19110, 19260, 19231, 19222, 19188, 19197, 19211], 0.4], T32: [[19275, 19216, 19296], 0.3] },
  // 服務 NPC：外觀編號與位置 → 客人站哪（站側邊，不會從鏡頭看過去把人整個擋住）、熱鬧程度。直式手機在抵達點只看得到 x196～204、y161～181，兩側的聊天團都在畫面外；來辦事的人就是抵達點的煙火氣
  shops: { 補給: [83, 195, 174, 197, 174, 12], 裝備: [90, 205, 166, 203, 166, 12], 鍛造: [826, 205, 174, 203, 174, 12], 商會: [90, 195, 178, 196, 176, 9], 卡普拉: [112, 200, 178, 198, 177, 13.5], 藥師: [748, 205, 178, 203, 178, 9] },
  // 看風景的點（大約在哪、熱鬧程度）：環狀土路一圈與中央花圃
  views: { 南路西: [186, 158, 1.4], 南路東: [213, 158, 1.4], 花圃西: [184, 181, 1.3], 花圃東: [215, 181, 1.3], 南口: [200, 148, 1.2], 西南路口: [178, 156, 1], 東南路口: [222, 156, 1], 屋旁花圃西: [180, 160, 0.9], 蘑菇西: [176, 196, 0.8], 蘑菇東: [222, 190, 0.8], 東側步道: [230, 180, 0.8], 東側步道北: [246, 190, 0.5], 東花圃: [226, 205, 0.6], 西側步道: [152, 196, 0.6], 西側步道南: [150, 176, 0.5], 西路口: [165, 203, 0.6], 西樹叢: [166, 186, 0.6], 酒館門口: [159, 207, 0.6], 北邊樹下: [186, 232, 0.6], 北路東: [214, 234, 0.5], 北路西: [172, 232, 0.5], 泉水東: [210, 218, 0.5], 泉水西: [184, 206, 0.5], 南草地: [196, 140, 0.6] },
  // 會動的人。walk：走路版外觀編號；tempo：左右腳各走一步共幾毫秒（天翼原圖 990）；fav：常去（3 倍）。每格幾毫秒＝tempo ÷ 走一輪幾格（圖檔記的步幅），所以腳踩在地上不會滑
  cast: [
    { id: 19001, walk: 19370, home: 'P2', kind: 'shy', tempo: 820, fav: ['書庫', '北邊樹下'] },
    { id: 19005, walk: 19371, home: 'P2', kind: 'quick', tempo: 600, fav: ['工坊', '書庫'] },
    { id: 19009, walk: 19372, home: 'P1', kind: 'chatty', tempo: 720, fav: ['酒館', 'P5'] },
    { id: 19012, walk: 19373, home: 'P3', kind: 'shy', tempo: 820, fav: ['大屋', '西側步道'] },
    { id: 19007, walk: 19374, home: 'P4', kind: 'quick', tempo: 600, fav: ['工坊', '酒館'] },
    { id: 19000, walk: 19375, home: 'P4', kind: 'stroll', tempo: 700, fav: ['酒館', '南路西', '南路東', '東側步道', '北路西'] },
    { id: 19003, walk: 19376, home: 'P5', kind: 'chatty', tempo: 720, fav: ['酒館', 'P1'] },
    { id: 19006, walk: 19377, home: 'P5', kind: 'chatty', tempo: 660, fav: ['北屋', 'P2'] },
    { id: 19010, walk: 19378, home: 'P6', kind: 'stroll', tempo: 700, fav: ['東側步道', '書庫'] },
    { id: 19008, walk: 19379, home: 'P6', kind: 'chatty', tempo: 720, fav: ['大屋', 'C1'] },
    { id: 19002, walk: 19380, home: 'P7', kind: 'stroll', tempo: 700, fav: ['北屋', '南口', '西側步道', '北路東'] },
    { id: 19019, walk: 19381, home: 'P7', kind: 'shy', tempo: 820, fav: ['西南屋', '書庫'] },
    { id: 19357, walk: 19382, kind: 'stroll', tempo: 700, fav: ['南口', '南草地', '工坊'] },
    { id: 19362, walk: 19383, kind: 'chatty', tempo: 560, fav: ['大屋', 'P6'] },
    { id: 19311, walk: 19384, kind: 'cat', tempo: 700, fav: ['酒館門口', 'P1', 'P3', 'P5'] },
  ],
  // 彩蛋：一列一個，規則在 odin-town-plan.mjs。daily 每天幾成、week 一週（7 個遊戲日）幾次；hours 幾點到幾點；who 誰（寫好幾位＝當天抽一位，any＝誰都行）、with 和誰、to 去哪
  eggs: [
    { id: 3, daily: 60, hours: [8, 20], who: [19311], to: ['P1', 'P3', 'P4', 'P5', 'P6'], stay: [40, 70], chorus: 3, say: [[0.25, 2]] },
    { id: 4, daily: 50, hours: [7, 20], who: [19007], cues: [0, 4] },
    { id: 6, daily: 60, hours: [11, 14], who: [19006], to: ['酒館'], pause: 37 },
    { id: 8, daily: 40, hours: [9, 20], who: [19000], with: 19003, duel: true, stay: [16, 30] },
    { id: 11, week: 3, hours: [17, 19], who: [19001], to: ['北邊樹下'], stay: [100, 150], face: 4, say: [[0.45, 9]] },
    { id: 16, week: 2, hours: [9, 19], who: [19005, 19009, 19012, 19007, 19003, 19010, 19008, 19019, 19362], any: true, split: true, lines: [17, 33] },
    { id: 23, daily: 20, hours: [6, 21], rain: true, who: [19000], to: ['南路西', '南路東', '花圃西', '花圃東', '南口'], stay: [60, 90], say: [[0.12, 2], [0.6, 18]] },
    { id: 25, daily: 100, show: true },
  ],
  shift: 2, // 一班幾個遊戲小時（10 分鐘），輪流出門
  duty: [[0, 5], [5, 9], [7, 12], [17, 13], [21, 7]], // 幾點起，一班幾位；其他人在原位站著聊天
  cap: [[0, 2], [5, 3], [7, 5], [17, 6], [21, 3]], // 幾點起，全圖同時最多幾位在走
};

// ---- 真的會走嗎：第 1 段（Legacy NPC 的走路，EntityAction.js:244-250）每個方向至少 3 張不同的圖，而且和站立那段不是同一組圖（原廠卡普拉第 1 段只是重複站姿）
export function canWalk(act) {
  if ((act?.actions?.length ?? 0) < 16) return false;
  const pictures = k => new Set(act.actions[k].animations.map(a => a.layers.map(l => `${l.spr_type}.${l.index}.${l.is_mirror}`).join()));
  for (let d = 0; d < 8; d++) { const walk = pictures(8 + d), idle = pictures(d); if (walk.size < 3 || [...walk].every(v => idle.has(v))) return false; }
  return true;
}
export const readAct = bytes => new Action(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const STRIDE = 170.2; // EntityRender.js:48-49 WALK_DIST_TO_MOTION：走一格動幾張＝170.2／這段的 delay。步幅已經寫進走路圖的 delay

// ---- 可走格
export function readCells(map = TOWN.map) {
  const pack = readPack(readFileSync(join(repo, 'public/ro/data/odin-map-cells', `${map}.bin`))), W = pack.width, set = new Uint8Array(W * pack.height);
  for (let by = 0; by < pack.blocksY; by++) for (let bx = 0; bx < pack.blocksX; bx++) { const b = readBlock(pack, bx, by); for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) set[(by * LIMITS.block + y) * W + bx * LIMITS.block + x] = b.types[y * b.width + x] & TYPE.WALKABLE ? 1 : 0; }
  return (x, y) => x >= 0 && y >= 0 && x < W && y < pack.height && set[y * W + x] === 1;
}

// ---- 帶方向的尋路：轉彎要加價，走出來是幾段八方位的長直線。cost(x, y)：那一格多貴（站不住回 0）
function seek([X, Y, W, H], cost, from, to) {
  const size = W * H * 8, best = new Float32Array(size).fill(Infinity), pre = new Int32Array(size).fill(-1), shut = new Uint8Array(size), heap = [], keys = [];
  const push = (key, v) => { let i = heap.length; heap.push(v); keys.push(key); while (i) { const p = (i - 1) >> 1; if (keys[p] <= key) break; keys[i] = keys[p]; heap[i] = heap[p]; i = p; } keys[i] = key; heap[i] = v; };
  const pop = () => { const v = heap[0], k = keys.pop(), e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && keys[c + 1] < keys[c]) c++; if (keys[c] >= k) break; keys[i] = keys[c]; heap[i] = heap[c]; i = c; } keys[i] = k; heap[i] = e; } return v; };
  const at = (x, y) => (y - Y) * W + x - X, ahead = (x, y) => far(x, y, to[0], to[1]);
  for (let d = 0; d < 8; d++) { const v = at(...from) * 8 + d; best[v] = 0; push(ahead(...from), v); }
  while (heap.length) {
    const v = pop(); if (shut[v]) continue; shut[v] = 1;
    const c = v >> 3, d = v & 7, x = (c % W) + X, y = Math.floor(c / W) + Y;
    if (x === to[0] && y === to[1]) { const p = []; for (let u = v; u >= 0; u = pre[u]) p.push([((u >> 3) % W) + X, Math.floor((u >> 3) / W) + Y]); return p.toReversed(); }
    for (let k = -2; k <= 2; k++) {
      const e = (d + k + 8) % 8, [dx, dy] = STEP[e], nx = x + dx, ny = y + dy;
      if (nx < X || ny < Y || nx >= X + W || ny >= Y + H) continue;
      const w = cost(nx, ny); if (!w || (dx && dy && (!cost(nx, y) || !cost(x, ny)))) continue;
      const u = at(nx, ny) * 8 + e, g = best[v] + (dx && dy ? Math.SQRT2 : 1) * w + [0, 1.6, 8][Math.abs(k)];
      if (g < best[u]) { best[u] = g; pre[u] = v; push(g + ahead(nx, ny), u); }
    }
  }
  return null;
}
const spell = cells => { // 走過的格子 → 「方向、走幾格」的字串（odin-town-path.mjs readLane）
  let t = '', d = -1, n = 0; const flush = () => { while (n > 0) { t += String.fromCharCode(48 + d, 48 + Math.min(n, 74)); n -= 74; } };
  for (let k = 1; k < cells.length; k++) { const e = heading(cells[k][0] - cells[k - 1][0], cells[k][1] - cells[k - 1][1]); if (e !== d) { flush(); d = e; n = 0; } n++; }
  flush(); return t;
};

export function build({ town = TOWN, looks = {} } = {}) {
  const [X, Y, W, H] = town.box, walkable = readCells(town.map), rows = HUB_NPCS.npcs, cast = town.cast.map(c => ({ ...c })), moving = new Set(cast.map(c => c.id));
  const placed = new Map(rows.map(r => [r[0], [r[1], r[2]]])), still = rows.filter(r => !moving.has(r[0])).map(r => [r[0], r[1], r[2]]), dirs = looks.dirs ?? {};
  for (const c of cast) { c.at = placed.get(c.id); if (!c.at) throw Error(`名單上的 ${c.id} 不在 NPC 名單裡`); }
  // 站得住：可走，而且不在站著不動的人周圍一格
  const shut = new Set(); for (const [, x, y] of still) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) shut.add((y + b) * 1000 + x + a);
  const free = (x, y) => x >= X && y >= Y && x < X + W && y < Y + H && walkable(x, y) && !shut.has(y * 1000 + x);
  const reach = new Set([town.arrival[1] * 1000 + town.arrival[0]]), queue = [town.arrival]; // 從抵達點走得到的格子（圍成一圈的人中間那格走不到，不能當位子）
  while (queue.length) { const [x, y] = queue.pop(); for (const [dx, dy] of STEP) { const k = (y + dy) * 1000 + x + dx; if (!reach.has(k) && free(x + dx, y + dy) && free(x + dx, y) && free(x, y + dy)) { reach.add(k); queue.push([x + dx, y + dy]); } } }
  const [px0, py0, px1, py1] = town.plaza, plaza = (x, y) => x >= px0 && x <= px1 && y >= py0 && y <= py1;
  const taken = cast.map(c => c.at), apart = (x, y, d) => taken.every(p => far(p[0], p[1], x, y) >= d) && still.every(p => far(p[1], p[2], x, y) >= d);
  const nearest = (x, y, ok) => { let best = null, d = Infinity; for (let j = y - 8; j <= y + 8; j++) for (let i = x - 8; i <= x + 8; i++) { const v = far(i, j, x, y); if (v < d && ok(i, j)) { d = v; best = [i, j]; } } if (!best) throw Error(`(${x},${y}) 附近沒有能站的格子`); taken.push(best); return best; };
  const open = (x, y) => reach.has(y * 1000 + x) && !plaza(x, y) && [-1, 0, 1].every(a => free(x + a, y) && free(x, y + a));

  const nodes = [], who = (id, x, y) => STILL + still.findIndex(s => s[0] === id && (x === undefined || (s[1] === x && s[2] === y)));
  for (const [n, [x, y, ix, iy]] of Object.entries(town.doors)) nodes.push({ n, k: 'door', c: [x - ix * 2, y - iy * 2], in: [ix * 3.3, iy * 3.3] });
  for (const [n, [cls, x, y, sx, sy, w]] of Object.entries(town.shops)) { taken.push([sx, sy]); nodes.push({ n, k: 'shop', c: [sx, sy], f: [x, y], w, m: [who(cls, x, y)] }); }
  for (const [n, [ids, w, crew]] of Object.entries(town.groups)) {
    const at = ids.map(id => placed.get(id)), cx = at.reduce((a, p) => a + p[0], 0) / at.length, cy = at.reduce((a, p) => a + p[1], 0) / at.length, spots = [];
    for (let j = Math.floor(cy) - 5; j <= cy + 5; j++) for (let i = Math.floor(cx) - 5; i <= cx + 5; i++) if (reach.has(j * 1000 + i) && !plaza(i, j)) { const near = Math.min(...at.map(p => far(p[0], p[1], i, j))); if (near >= 1.9 && near <= 3.2) spots.push([near + far(i, j, cx, cy) * 0.3, i, j]); }
    spots.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const s = []; for (const [, i, j] of spots) if (s.length < 3 && apart(i, j, 2.1)) { s.push([i, j]); taken.push([i, j]); }
    if (!s.length) throw Error(`${n} 旁邊站不下客人`);
    nodes.push({ n, k: 'group', c: s[0], s, f: [Math.round(cx * 10) / 10, Math.round(cy * 10) / 10], w, crew, m: ids.filter(id => !moving.has(id)).map(id => who(id)) });
  }
  for (const [n, [x, y, w]] of Object.entries(town.views)) {
    const c = nearest(x, y, (i, j) => open(i, j) && apart(i, j, 2.2)), s = [c];
    for (const [a, b] of [[2, 0], [-2, 0], [2, -1], [-2, -1], [1, 2], [-1, 2], [1, -2], [-1, -2]]) if (s.length < 2 && open(c[0] + a, c[1] + b) && apart(c[0] + a, c[1] + b, 2)) { s.push([c[0] + a, c[1] + b]); taken.push(s[1]); }
    const wall = STEP.map(([dx, dy]) => { let k = 1; while (k < 9 && walkable(c[0] + dx * k, c[1] + dy * k)) k++; return k; }), d = wall.reduce((a, v, k) => (v < wall[a] ? k : a), 0), back = [4, 3, 5, 2, 6].map(k => (d + k) % 8).toSorted((a, b) => wall[b] - wall[a])[0];
    nodes.push({ n, k: 'view', c, s, d, e: back, w }); // d 看最近的房子花木，e 轉過來看路上
  }
  for (const c of cast) if (!c.home) { c.home = `家${c.id}`; nodes.push({ n: c.home, k: 'home', c: c.at }); }

  // 小路：每對地點最多 3 條。貼牆、擦過別人站的位子、抵達那一格都加價；走過的路再加價，下一條才會不一樣
  const soft = new Map(), dear = (x, y, r, v) => { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const k = (y + b) * 1000 + x + a; soft.set(k, Math.max(soft.get(k) ?? 0, v)); } };
  for (const [x, y] of taken) dear(x, y, 1, 10); dear(...town.arrival, 2, 4);
  const base = (x, y) => { if (!free(x, y)) return 0; let v = 1 + (soft.get(y * 1000 + x) ?? 0) + (town.aside.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d) ? 0.6 : 0); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (!free(x + a, y + b)) v += 0.35; return v; };
  const price = new Float32Array(W * H); for (let y = Y; y < Y + H; y++) for (let x = X; x < X + W; x++) price[(y - Y) * W + x - X] = base(x, y);
  const around = (x, y) => (x < X || y < Y || x >= X + W || y >= Y + H ? 0 : price[(y - Y) * W + x - X]);
  // 聊天團的小路從哪一格開始：讓本來的人和客人都最好走出來的那一格（不是停留點，可以在空地上）
  const fare = cells => { let v = 0; for (let k = 1; k < cells.length; k++) v += far(...cells[k - 1], ...cells[k]) * around(...cells[k]); return v; };
  for (const n of nodes) if (n.k === 'group') {
    const all = [...n.s, ...cast.filter(c => c.home === n.n).map(c => c.at)]; let best = Infinity; const [cx, cy] = n.f.map(Math.round);
    for (let y = cy - 6; y <= cy + 6; y++) for (let x = cx - 6; x <= cx + 6; x++) {
      if (!reach.has(y * 1000 + x) || around(x, y) > 1.5) continue;
      let v = 0; for (const p of all) { const cells = v < best ? seek([cx - 9, cy - 9, 19, 19], (i, j) => (i < cx - 9 || j < cy - 9 || i > cx + 9 || j > cy + 9 ? 0 : around(i, j)), p, [x, y]) : null; v += cells ? fare(cells) : Infinity; }
      if (v < best) { best = v; n.c = [x, y]; }
    }
  }
  const out = (from, node) => { if (from[0] === node.c[0] && from[1] === node.c[1]) return ''; const cells = seek(town.box, around, from, node.c); if (!cells) throw Error(`${node.n} 的位子 ${from} 走不出來`); return spell(cells); };
  for (const n of nodes) if (n.s) n.t = n.s.map(s => out(s, n));
  for (const c of cast) c.t = out(c.at, nodes.find(n => n.n === c.home));
  const edges = {}, lengths = [];
  for (let b = 0; b < nodes.length; b++) for (let a = 0; a < b; a++) {
    const p = nodes[a].c, q = nodes[b].c, away = far(p[0], p[1], q[0], q[1]);
    const returns = cast.some(c => c.home === nodes[a].n || c.home === nodes[b].n); // 回得了家：每個地點都有路通到每個人的原位
    if (away < 1 || (away > 66 && !returns) || (nodes[a].k === 'shop' && nodes[b].k === 'shop') || ((nodes[a].k === 'shop' || nodes[b].k === 'shop') && away > 34 && !returns)) continue;
    const extra = new Map(), list = []; let first = 0;
    for (let k = 0; k < 3; k++) {
      const cells = seek(town.box, (x, y) => { if (x < X || y < Y || x >= X + W || y >= Y + H) return 0; const v = price[(y - Y) * W + x - X]; return v && v + (extra.get(y * 1000 + x) ?? 0); }, p, q);
      if (!cells) { if (!k) throw Error(`走不到：${nodes[a].n} → ${nodes[b].n}`); break; }
      let len = 0; for (let i = 1; i < cells.length; i++) len += far(...cells[i - 1], ...cells[i]);
      if (!k) first = len; else if (len > first * 1.5 + 6) break;
      const text = spell(cells); if (!list.includes(text)) { list.push(text); lengths.push(len); }
      for (const [x, y] of cells.slice(3, -3)) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const v = (y + j) * 1000 + x + i; extra.set(v, (extra.get(v) ?? 0) + 1.4); }
    }
    edges[`${a}-${b}`] = list.join('|');
  }

  const bits = new Uint8Array(Math.ceil(W * H / 8)); for (let y = Y; y < Y + H; y++) for (let x = X; x < X + W; x++) if (free(x, y)) { const k = (y - Y) * W + x - X; bits[k >> 3] |= 1 << (k & 7); }
  const used = [...new Set(nodes.flatMap(n => n.m ?? []))].toSorted((a, b) => a - b), slim = new Map(used.map((v, k) => [v, STILL + k])); // 只留會講話的那幾位
  for (const n of nodes) if (n.m) n.m = n.m.map(v => slim.get(v));
  const person = id => { const k = cast.findIndex(c => c.id === id); if (k < 0) throw Error(`彩蛋要的 ${id} 不在名單上`); return k; }, place = n => { const k = nodes.findIndex(v => v.n === n); if (k < 0) throw Error(`彩蛋要的地點 ${n} 不存在`); return k; };
  const eggs = town.eggs.map(e => ({ ...e, who: e.who?.map(person), with: e.with && person(e.with), to: e.to?.map(place) }));
  return { v: 1, map: town.map, pub: town.pub, shift: town.shift, duty: town.duty, cap: town.cap, grid: { x: X, y: Y, w: W, h: H, bits: Buffer.from(bits).toString('base64') }, nodes, still: used.map(v => still[v - STILL]), cast: cast.map(c => ({ id: c.id, walk: c.walk, at: c.at, d: [4, 3, 2, 1, 0, 7, 6, 5][dirs[c.id] ?? 4], home: c.home, kind: c.kind, fav: c.fav, t: c.t, ...looks.walk?.[c.id] })), eggs, edges };
}
// 每位的走路圖：每格幾毫秒（ms）、檔名、大小、走一格動幾張（gait）、幾張一步（beat；貓是整隻跳，一跳算一步）、招牌動作多久（act）。沒有真正走路圖的丟出來
export function readLooks(dir, town = TOWN) {
  const names = JSON.parse(readFileSync(join(repo, LOOKS), 'utf8')).npc, walk = {}, bad = [];
  for (const c of town.cast) {
    const base = join(dir, `${names[c.id]}_walk`), act = existsSync(`${base}.act`) ? readAct(readFileSync(`${base}.act`)) : null;
    if (!canWalk(act)) { bad.push(c.id); continue; }
    const step = act.actions[8], show = act.actions[16];
    const gait = STRIDE / step.delay, cycle = step.animations.length;
    walk[c.id] = { ms: Math.round(c.tempo * gait / cycle), look: `${names[c.id]}_walk`, spr: readFileSync(`${base}.spr`).length, act_: readFileSync(`${base}.act`).length, gait: Math.round(gait * 100) / 100, beat: c.kind === 'cat' ? cycle : cycle / 2, act: show ? Math.round(show.animations.length * show.delay) : 0 };
  }
  return { walk, bad };
}
const text = data => { const { edges, ...rest } = data; return `${JSON.stringify(rest).slice(0, -1)},\n"edges":{\n${Object.entries(edges).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n')}\n}}\n`; };

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const at = process.argv.indexOf('--looks'), was = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
  let looks;
  if (at > 0) {
    const { walk, bad } = readLooks(process.argv[at + 1]);
    if (bad.length) { console.error(`沒有真正的走路圖，不准走，請從名單拿掉：${bad.join('、')}`); process.exit(1); }
    looks = { walk, dirs: JSON.parse(readFileSync(process.argv[process.argv.indexOf('--dirs') + 1], 'utf8')) };
  } else { // 圖檔不在手邊（CI）：沿用專案裡那一份記的
    if (!was) throw Error('第一次要給 --looks');
    looks = { walk: Object.fromEntries(was.cast.map(({ id, ms, look, spr, act_, gait, beat, act }) => [id, { ms, look, spr, act_, gait, beat, act }])), dirs: Object.fromEntries(was.cast.map(c => [c.id, [4, 3, 2, 1, 0, 7, 6, 5][c.d]])) };
  }
  const made = text(build({ looks })), v = createHash('sha256').update(made).digest('hex').slice(0, 12), code = readFileSync(LIFE, 'utf8'), next = code.replace(new RegExp(`(${TOWN.map}: ')[0-9a-f]*'`), `$1${v}'`); // 網址上的版本
  if (process.argv.includes('--write')) { mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, made); if (next !== code) writeFileSync(LIFE, next); }
  else if (!was || readFileSync(OUT, 'utf8') !== made || next !== code) { console.error(`${OUT} 過期了：用 --write 重產`); process.exit(1); }
  const d = JSON.parse(made); console.log(JSON.stringify({ nodes: d.nodes.length, pairs: Object.keys(d.edges).length, lanes: Object.values(d.edges).reduce((n, v) => n + v.split('|').length, 0), bytes: made.length, cast: d.cast.length }));
}
