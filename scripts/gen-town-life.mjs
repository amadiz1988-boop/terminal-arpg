#!/usr/bin/env node
// G8L-211 會生活的城鎮：排劇本（public/ro/data/town-life/<地圖>.json）。離線把整座城的走動排好、驗好，手機只照時刻查（odin-town-plan.mjs）。
//   node scripts/gen-town-life.mjs --write [--looks <放走路圖 .act/.spr 的資料夾>] [地圖…]   重產（約 1～3 分鐘一座；換地圖、換人、NPC 搬家都要重跑）
//   node scripts/gen-town-life.mjs --check                                                   專案裡的資料是不是照現在的設定產的（只比對來源雜湊，很快）
// ★加一座城＝加一份 scripts/town-life/<地圖>.json（抵達點、範圍、門），在 cast.json 標誰能去；站的位子、約見面的地方、行程、路線都自動產，這裡不寫任何一座城的東西。
// 可走格：public/ro/data/odin-map-cells（Native map_cache）；站著的人：odin-hub-npcs.mjs（Native npc/custom）。
// 使用者硬規則（12/24）：沒有真正走路圖的 NPC 一律不准走。不靠手寫名單，看圖檔自動判定（canWalk）；不合格就報錯。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { canRain } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { readBlock, readPack, LIMITS, TYPE } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { STEP, far } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { MIND, encode, inPhone, mulberry, writeScript } from './lib/town-script.mjs';

globalThis.self ??= globalThis; // 原廠讀檔程式是給瀏覽器用的（Utils/BinaryReader.js:24）
const { default: MonsterTable } = await import('../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js');
const { default: Action } = await import('../ops/ro-stack/dashboard/vendor/rbl/Loaders/Action.js');
const repo = join(import.meta.dirname, '..'), DIR = join(import.meta.dirname, 'town-life'), json = f => JSON.parse(readFileSync(f, 'utf8'));
export const outOf = map => join(repo, 'public/ro/data/town-life', `${map}.json`);
const LOOKS = join(DIR, 'looks.json'), NAMES = 'docs/project-control/odin-rbl-tw-npc.json', LIFE = join(repo, 'ops/ro-stack/dashboard/odin-town-life.mjs');
export const { people: PEOPLE, out: OUT } = json(join(DIR, 'cast.json')), townOf = map => ({ map, ...json(join(DIR, `${map}.json`)) });
export const TOWNS = readdirSync(DIR).filter(f => !['cast.json', 'looks.json', 'travel.json'].includes(f)).map(f => f.slice(0, -5));
// 玩家聚集的地方：一處 [x, y, 幾格內, 寫了＝玩家最常站的]，或好幾處（一條街排成一串）
export const mainsOf = town => (Array.isArray(town.main[0]) ? town.main : [town.main]);
// 去得了那座城的人：名單（cast.json）＋那座城自己的原廠路人（設定 locals：[外觀編號, x, y, 個性, 走一輪幾格, 走路版的外觀編號（原廠自己會走的不寫）]，同款站了好幾個也只有這一個會走；各城各有其人，不列進跨城總表）
export const localsOf = map => (townOf(map).locals ?? []).map(([id, x, y, kind, cells = 1.5, walk = id]) => ({ id, walk, kind, cells, at: [x, y] })), peopleOf = map => [...PEOPLE.filter(p => p.towns.includes(map)), ...localsOf(map)];
export const isHim = (p, r) => p.id === r[0] && (!p.at || (p.at[0] === r[1] && p.at[1] === r[2])); // 站著的這一位 r 是不是名單上的 p
// 不再出現的（cast.json out）、搬走了的人：Native 還站在這裡，但名單上現在住別座城。手機要把他收起來，不然一個人出現在兩座城（那座城還沒上線就照舊站著）
export const goneFrom = map => npcsOf(map).filter(r => OUT.includes(r[0]) || PEOPLE.some(p => p.id === r[0] && !p.towns.includes(map) && p.towns.some(t => TOWNS.includes(t) && !npcsOf(t).some(v => v[0] === p.id)))); // 住的那座城自己就站著他＝RO 通用外觀（98～101），別城同款的是別人，不收
// 那座城站著的 NPC：[外觀編號, x, y]
export const npcsOf = map => (map === HUB_NPCS.map ? HUB_NPCS.npcs.map(r => r.slice(0, 3)) : townOf(map).npcs); // 世界樹的另有一份（舞台也用），其他城寫在自己的設定裡（new-town-life.mjs）
const TEMPO = { shy: 820, quick: 600, chatty: 720, stroll: 700, march: 820, pet: 640, cat: 700 }; // 左右腳各走一步共幾毫秒（天翼原圖 990）。每格幾毫秒＝這個 ÷ 走一輪幾格（圖檔記的步幅），腳踩在地上不會滑

// ---- 真的會走嗎：第 1 段（Legacy NPC 的走路，EntityAction.js:244-250）每個方向至少 3 張不同的圖，而且和站立那段不是同一組圖（原廠卡普拉第 1 段只是重複站姿）
export function canWalk(act) {
  if ((act?.actions?.length ?? 0) < 16) return false;
  const pictures = k => new Set(act.actions[k].animations.map(a => a.layers.map(l => `${l.spr_type}.${l.index}.${l.is_mirror}`).join()));
  for (let d = 0; d < 8; d++) { const walk = pictures(8 + d), idle = pictures(d); if (walk.size < 3 || [...walk].every(v => idle.has(v))) return false; }
  return true;
}
export const readAct = bytes => new Action(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

// ---- 可走格
export function readCells(map, type = TYPE.WALKABLE) {
  const pack = readPack(readFileSync(join(repo, 'public/ro/data/odin-map-cells', `${map}.bin`))), W = pack.width, set = new Uint8Array(W * pack.height);
  for (let by = 0; by < pack.blocksY; by++) for (let bx = 0; bx < pack.blocksX; bx++) { const b = readBlock(pack, bx, by); for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) set[(by * LIMITS.block + y) * W + bx * LIMITS.block + x] = b.types[y * b.width + x] & type ? 1 : 0; }
  return (x, y) => x >= 0 && y >= 0 && x < W && y < pack.height && set[y * W + x] === 1;
}

// ---- 出門的總表（town-life/travel.json）：誰、哪座城、第幾分到第幾分。沒列的人都住在自己那座城不離開
// 能出門（使用者 12/25）：天翼角色、有正式臉圖（只有一張平常臉的先留守，補圖後重產就加入）；各城 RO 本地人不出城
const HERO = json(join(repo, 'ops/ro-stack/dashboard/hero-faces.json')), FACES = json(join(repo, 'public/ro/data/town-faces.json'));
const TABLE = json(join(DIR, 'travel.json'));
export const canGo = id => !TABLE.stay.includes(id) && (Boolean(HERO[id]) || Boolean(FACES[id] && !FACES[id].town && Object.keys(FACES[id].faces).length > 1));
// 輪流：一座城的人排成一圈，每 step（各城自己的）分鐘下一位出門、最早出門的那位回來，所以隨時剛好 away 位在外面。住的城還沒有走位、也沒站在別座城裡的人（out）：不在任何城，一律算在外面；那座城一加進來就自動改成輪流
export function rota({ step, away, order }, { people = PEOPLE, towns = TOWNS, can = canGo, stands = id => towns.some(map => npcsOf(map).some(r => r[0] === id)) } = {}) {
  const go = people.filter(p => can(p.id)), rows = towns.filter(map => away[map]).flatMap(map => {
    const mine = go.filter(p => p.towns[0] === map).map(p => p.id), first = (order[map] ?? []).filter(id => mine.includes(id)), ring = [...first, ...mine.filter(id => !first.includes(id))], every = step[map], cycle = ring.length * every;
    return ring.map((id, k) => ({ id, cycle, stays: [[map, (k + away[map]) * every % cycle, k * every]] }));
  });
  return { rows, out: go.filter(p => !towns.includes(p.towns[0]) && !stands(p.id)).map(p => p.id) };
}
const ROTA = rota(TABLE);
export const TRAVEL = { ...TABLE, people: ROTA.rows, out: ROTA.out }, travellers = map => TRAVEL.people.filter(r => r.stays.some(v => v[0] === map));
// 給聊天用的行程（伺服器、手機都讀得到；怎麼查見 odin-town-travel.mjs）：總表＋沒列的人住哪
export const PLAN = join(repo, 'public/ro/data/town-life', 'travel.json'), planText = () => `${JSON.stringify({ people: TRAVEL.people, out: TRAVEL.out, homes: Object.fromEntries(PEOPLE.filter(p => !TRAVEL.people.some(r => r.id === p.id)).map(p => [p.id, p.towns[0]])) })}\n`;
const cycleOf = r => r.cycle;

// ---- 地圖＋設定 → 站的位子、玩家可能站的地方、排劇本要的東西
export function layout(town, people) {
  const [X, Y, W, H] = town.box, walkable = readCells(town.map), wet = town.wade ? () => false : readCells(town.map, TYPE.WATER), away = goneFrom(town.map), rows = npcsOf(town.map).filter(r => !away.some(v => v[0] === r[0])), mains = mainsOf(town), moves = r => people.some(p => isHim(p, r)), still = rows.filter(r => !moves(r)), R = mulberry(town.seed * 7919), key = (x, y) => y * 1000 + x, shuffle = L => { for (let k = L.length - 1; k > 0; k--) { const j = Math.floor(R() * (k + 1)); [L[k], L[j]] = [L[j], L[k]]; } return L; };
  const shut = new Set(); for (const [, x, y] of still) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) shut.add(key(x + a, y + b)); // 站得住：可走，而且不在站著不動的人周圍一格
  const free = (x, y) => x >= X && y >= Y && x < X + W && y < Y + H && walkable(x, y) && !shut.has(key(x, y));
  // 落點上剛好站著 NPC 的城（埃因貝赫）：從他旁邊兩格開始算
  const flood = can => { const [ax, ay] = town.arrival, on = still.some(([, x, y]) => x === ax && y === ay), queue = on ? STEP.map(([dx, dy]) => [ax + dx * 2, ay + dy * 2]).filter(p => can(...p)) : [town.arrival], set = new Set(queue.map(p => key(...p))); while (queue.length) { const [x, y] = queue.pop(); for (const [dx, dy] of STEP) { const k = key(x + dx, y + dy); if (!set.has(k) && can(x + dx, y + dy) && can(x + dx, y) && can(x, y + dy)) { set.add(k); queue.push([x + dx, y + dy]); } } } return set; };
  const reach = flood(free), [qx0, qy0, qx1, qy1] = town.quiet ?? [0, 0, -1, -1], quiet = (x, y) => x >= qx0 && x <= qx1 && y >= qy0 && y <= qy1; // quiet：可以走過，不設停留點
  const seats = [], nodes = [], weight = [], bins = new Map(), bin = (x, y) => key(x >> 3, y >> 3), hot = (x, y) => (town.most && far(x, y, ...town.arrival) <= 14 ? (town.places ? 10 : 2.5) : mains.some(([i, j, r, n]) => (n || mains.length === 1) && far(x, y, i, j) <= r + 4) ? 1 : mains.some(([i, j, r]) => far(x, y, i, j) <= r + 10) ? 0.15 : (town.places ?? []).some(p => far(x, y, ...p) <= 12) ? 0.15 : mains.some(([i, j]) => far(x, y, i, j) <= 110) ? 0.03 : town.places ? 0.05 : 0); // 多常有人去：玩家最常站的地方（人少的城＝落點；主場有寫人數的）最多，再來主場其他段和地標，太偏僻的不去
  const put = (x, y, n) => { seats.push([x, y, n]); weight.push(hot(x, y)); const k = bin(x, y); if (!bins.has(k)) bins.set(k, []); bins.get(k).push([x, y]); return seats.length - 1; };
  const near = (x, y, d) => { for (let j = (y - d) >> 3; j <= (y + d) >> 3; j++) for (let i = (x - d) >> 3; i <= (x + d) >> 3; i++) if (bins.get(key(i, j))?.some(p => far(...p, x, y) < d)) return true; return false; };
  const airy = (x, y) => reach.has(key(x, y)) && !wet(x, y) && !quiet(x, y) && [-1, 0, 1].every(a => walkable(x + a, y) && walkable(x, y + a)), fits = (x, y) => airy(x, y) && !near(x, y, 1.9);
  for (const [name, L] of Object.entries({ door: town.doors ?? [], gate: town.gates ?? [] })) for (const [x, y, ix, iy] of L) { nodes.push({ k: name, in: [ix * 3.3, iy * 3.3] }); put(x - ix * 2, y - iy * 2, nodes.length - 1); if (!reach.has(key(x - ix * 2, y - iy * 2))) throw Error(`${name} (${x},${y}) 前面走不到`); }
  for (const [cls, x, y, sx, sy] of town.shops ?? []) { nodes.push({ k: 'shop', f: [x, y], m: [still.findIndex(r => r[0] === cls && r[1] === x && r[2] === y)] }); put(sx, sy, nodes.length - 1); } // 來找服務 NPC 的客人站側邊
  // 自己的老位子（原本站的地方，或設定 homes）
  const own = people.map(p => { const [x, y] = town.homes?.[p.id] ?? p.at ?? rows.find(r => isHim(p, r))?.slice(1) ?? []; if (x === undefined) return -1; let best = null; for (let j = y - 7; j <= y + 7; j++) for (let i = x - 7; i <= x + 7; i++) { const d = far(i, j, x, y); if (reach.has(key(i, j)) && !wet(i, j) && !near(i, j, 1.9) && (!best || d < best[0])) best = [d, i, j]; } if (!best) return -1; nodes.push({ k: 'home', d: 0 }); return put(best[1], best[2], nodes.length - 1); });
  // 站著不動的每一位：旁邊兩格站得下一、兩個人，走過去和他聊
  const services = new Set((town.shops ?? []).map(s => s.slice(0, 3).join()));
  for (const [k, r] of still.entries()) {
    if (services.has(r.join())) continue; const [, x, y] = r, L = []; for (let j = y - 3; j <= y + 3; j++) for (let i = x - 3; i <= x + 3; i++) { const d = far(i, j, x, y); if (d >= 1.9 && d <= 2.9) L.push([d + (j > y ? 0.5 : 0) + R() * 0.3, i, j]); }
    const n = nodes.length; let left = 2; for (const [, i, j] of L.toSorted((a, b) => a[0] - b[0])) if (left && fits(i, j)) { if (left === 2) nodes.push({ k: 'friend', f: [x, y], m: [k] }); put(i, j, n); left--; }
  }
  // 看東西：四周走得到的一小塊障礙（噴水池、雕像、花圃、攤子）。站在旁邊兩格，面對它
  const seen = new Set(), solid = (x, y) => x >= X && y >= Y && x < X + W && y < Y + H && !walkable(x, y);
  for (let y = Y; y < Y + H; y++) for (let x = X; x < X + W; x++) {
    if (!solid(x, y) || seen.has(key(x, y))) continue; const blob = [[x, y]], ring = new Map(); seen.add(key(x, y)); let open = true;
    for (const [i, j] of blob) { if (i === X || j === Y || i === X + W - 1 || j === Y + H - 1) open = false; for (const [dx, dy] of STEP) { const k = key(i + dx, j + dy); if (solid(i + dx, j + dy)) { if (!seen.has(k)) { seen.add(k); blob.push([i + dx, j + dy]); } } } }
    if (!open || blob.length < 3 || blob.length > 260) continue; // 太大的是房子和城牆
    for (const [i, j] of blob) for (const [dx, dy] of STEP) { const c = [i + dx * 2, j + dy * 2]; if (!solid(i + dx, j + dy) && !ring.has(key(...c)) && fits(...c)) ring.set(key(...c), [...c, i, j]); }
    let left = Math.min(4, 1 + Math.floor(blob.length / 12)); for (const [i, j, fx, fy] of shuffle([...ring.values()])) { if (!left) break; if (!fits(i, j) || near(i, j, 3.5)) continue; nodes.push({ k: 'sight', f: [fx, fy] }); put(i, j, nodes.length - 1); left--; }
  }
  // 居民少的城：傳送落點四周留幾個約見面、等人的位子，玩家一到就常有人在附近辦自己的事
  if (town.places) { const [ax, ay] = town.arrival, spots = shuffle([...reach].map(k => [k % 1000, Math.floor(k / 1000)]).filter(([x, y]) => inPhone(x - ax, y - ay) && far(x, y, ax, ay) >= 3)); let pair = 2, one = 5;
    for (const [x, y] of spots) if (pair && !near(x, y, 3.5) && [-2, -1, 0, 1, 2].every(a => airy(x + a, y))) { nodes.push({ k: 'meet', f: [x, y] }); put(x - 1, y, nodes.length - 1); put(x + 1, y, nodes.length - 1); pair--; }
    for (const [x, y] of spots) if (one && fits(x, y) && !near(x, y, 2.6)) { nodes.push({ k: 'sight', d: [0, 1, 2, 6, 7][one - 1] }); put(x, y, nodes.length - 1); one--; } }
  // 約見面：靠街邊、站得下兩個人面對面的地方
  const cells = shuffle([...reach].map(k => [k % 1000, Math.floor(k / 1000)])); let pairs = Math.min(90, Math.ceil(cells.length / 90));
  for (const [x, y] of cells) { if (!pairs) break; if (!hot(x, y) || near(x, y, 4.5) || ![-2, -1, 0, 1, 2].every(a => airy(x + a, y)) || !STEP.some(([a, b]) => !walkable(x + a * 4, y + b * 4))) continue; nodes.push({ k: 'meet', f: [x, y] }); put(x - 1, y, nodes.length - 1); put(x + 1, y, nodes.length - 1); pairs--; }
  const hall = [...(town.doors ?? []), ...(town.gates ?? [])].map(([x, y, ix, iy]) => [x - ix * 2, y - iy * 2, ix, iy]), ok = (x, y) => reach.has(key(Math.floor(x + 0.5), Math.floor(y + 0.5))) || hall.some(([cx, cy, ix, iy]) => { const u = (x - cx) * ix + (y - cy) * iy, v = Math.abs((x - cx) * iy - (y - cy) * ix); return u >= 0 && u <= 3.4 && v <= 0.7; });
  const taken = new Map(); for (const [x, y] of seats) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) taken.set(key(x + a, y + b), 1);
  const cost = (x, y) => { if (!reach.has(key(x, y)) || far(x, y, ...town.arrival) < 1.6) return 0; let c = (taken.has(key(x, y)) ? 4 : 1) + (wet(x, y) ? 40 : 0); for (const [dx, dy] of STEP) if (!reach.has(key(x + dx, y + dy))) c += 0.35; return c; }; // 貼牆貴一點、別人站的位子繞開、抵達那一格留給玩家、不踩水（碼頭的木板也標成水，只有那條路時才走；設定 wade：那座城的水只是岸邊幾格，照走）
  return { seats, nodes, weight, own, still, ok, cost, box: town.box };
}
const DAY = 120 * 60000, WAIT = 120000; // 一圈＝遊戲一天（現實 2 小時）；要出城的人，時間到了至少再過 WAIT 才走出路口
export function build(town, looks, log) {
  const people = peopleOf(town.map), index = id => { const hits = people.flatMap((p, k) => ((Array.isArray(id) ? isHim(p, id) : p.id === id) ? [k] : [])), [k = -1] = hits; if (hits.length > 1) throw Error(`${id} 在 ${town.map} 有兩位，請寫 [編號, x, y]`); if (k < 0) throw Error(`${id} 不在 ${town.map} 的名單上`); return k; };
  const L = layout(town, people), cast = people.map(p => ({ ...looks[p.id], kind: p.kind, hop: p.kind === 'cat' })), T = DAY, kindOf = s => L.nodes[L.seats[s][2]].k, native = p => npcsOf(town.map).find(r => isHim(p, r)), R = mulberry(town.seed * 104729);
  for (const p of people) if (npcsOf(town.map).filter(r => isHim(p, r)).length > 1) throw Error(`${p.id} 在 ${town.map} 站了不只一個，不能拿來走：會撞上自己的分身`);
  const doors = L.seats.flatMap((_, s) => (kindOf(s) === 'door' ? [s] : [])), gates = L.seats.flatMap((_, s) => (kindOf(s) === 'gate' ? [s] : [])), dist = (a, b) => far(...L.seats[a].slice(0, 2), ...L.seats[b].slice(0, 2)), mains = mainsOf(town);
  // 住哪一棟：離自己老位子近的三扇門挑一扇；沒有門的城從老位子開始
  const homes = people.map((_, k) => { if (!doors.length) return L.own[k]; const [x, y] = L.own[k] < 0 ? mains[k % mains.length] : L.seats[L.own[k]]; return doors.toSorted((a, b) => far(...L.seats[a].slice(0, 2), x, y) - far(...L.seats[b].slice(0, 2), x, y))[Math.floor(R() * Math.min(3, doors.length))]; });
  // 朋友：四個一群。約會只約自己的朋友；人多時少放人，也是一群一起少
  const group = []; const order = people.map((_, k) => k); for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(R() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; } const many = Math.max(1, Math.round(people.length / 4)); order.forEach((who, k) => { group[who] = k % many; });
  const meetNodes = L.nodes.flatMap((v, n) => (v.k === 'meet' ? [L.seats.flatMap((q, s) => (q[2] === n ? [s] : []))] : [])).filter(v => L.weight[v[0]] > 0), closest = ([x, y], f) => L.seats.map(([a, b], s) => [far(a, b, x, y), s]).filter(v => f(v[1])).toSorted((a, b) => a[0] - b[0])[0]?.[1];
  const roads = travellers(town.map), late = k => WAIT + (k * 3 % 8) * 60000; // 同一時間要出門的人錯開幾分鐘走
  const eggs = (town.eggs ?? []).map(e => ({ ...e, spot: e.near && L.seats[closest(e.near, s => ['sight', 'friend'].includes(kindOf(s)))][2] })), hourAt = h => Math.round(h / 24 * T / 1000) * 1000;
  function agenda(wet) { // 一天裡要赴的約：出城進城的人到路口、約會、彩蛋
    const Q = mulberry(town.seed * 31 + (wet ? 7 : 3)), rand = (a, b) => a + Q() * (b - a), round = v => Math.round(v / 1000) * 1000, list = []; let meet = 0;
    for (const [k, r] of roads.entries()) { const who = index(r.id), gate = gates.toSorted((a, b) => dist(a, homes[who]) - dist(b, homes[who]))[k % 3 === 2 ? gates.length - 1 : 0], set = new Set(); for (let n = 0; n < 24; n++) for (const [city, a, b] of r.stays) if (city === town.map) for (const m of [a, b]) set.add((m + n * r.cycle) * 60000 % T); for (const m of set) list.push({ who, s: gate, t0: m + late(k) - 20000, early: 120000, stay: round(rand(185000, 210000)), must: true }); }
    const date = (a, b, seats, t0, stay) => { const n = meet++, flip = Q() < 0.5; list.push({ who: a, s: seats[+flip], t0, early: 14000, stay, meet: n }, { who: b, s: seats[+!flip], t0: t0 + 3000, early: 14000, stay: stay + round(rand(2000, 8000)), meet: n }); };
    const pairAt = p => { const s = closest(p, v => kindOf(v) === 'meet'); return L.seats.flatMap((q, v) => (q[2] === L.seats[s][2] ? [v] : [])); };
    for (const e of eggs) for (let h = e.hours[0] + 0.6; h < e.hours[1] - 0.3; h += 4) { if (e.near) list.push({ who: index(e.who[0]), s: closest(e.near, s => L.seats[s][2] === e.spot), t0: hourAt(h), early: 15000, stay: 50000 }); if (e.with) date(index(e.who[0]), index(e.with), any(meetNodes, Q), hourAt(h), 60000); }
    for (const d of town.dates ?? []) for (let m = 7 + Math.floor(Q() * 10); m < 118; m += 34) { if (d.who.length > 1) date(index(d.who[0]), index(d.who[1]), pairAt(d.near), m * 60000, d.stay * 1000); }
    if (meetNodes.length) for (let g = 0; g < many; g++) { const team = order.filter(w => group[w] === g); if (team.length < 2) continue; for (let t = rand(1, 5) * 60000; t < T - 60000; t += rand(3.5, 7) * 60000 * (wet ? 2 : 1) * (4 / Math.min(4, team.length))) { const a = any(team, Q), b = any(team.filter(v => v !== a), Q); if (Q() < (MIND[cast[a].kind].meet + MIND[cast[b].kind].meet) / 2.4) date(a, b, any(meetNodes.filter(v => L.weight[v[0]] >= Q()), Q) ?? meetNodes[0], round(t), round(rand(28000, 65000))); } }
    // 同一位的約太近就只留先排的；同一個地方同時只約一場
    const kept = [], bad = new Set(), clash = (p, q) => (p.who === q.who || p.s === q.s && kindOf(p.s) === 'meet') && Math.min((p.t0 - q.t0 + T) % T, (q.t0 - p.t0 + T) % T) < (p.who === q.who ? (p.must || q.must ? 260000 : 130000) + dist(p.s, q.s) * 1.3 * cast[p.who].ms : 120000);
    for (const v of list) if (kept.some(q => clash(q, v))) { if (v.must) throw Error(`${people[v.who].id} 兩次出城太近`); if (v.meet !== undefined) bad.add(v.meet); } else kept.push(v);
    // 大家輪流到傳送落點一帶辦事，玩家一到常看得到人：輪到的那位沒空就換下一位去，不要整班空著；不跟上一位站同一處
    if (town.most) { const few = Boolean(town.places), slow = people.length < 4 ? 1.4 : 1 /* 只有兩三位：每班久一點、班距長一點 */, spots = L.seats.flatMap(([x, y, n], s) => (['sight', 'friend'].includes(L.nodes[n].k) && inPhone(x - town.arrival[0], y - town.arrival[1]) ? [s] : [])).filter((_, k, all) => all.length < 2 || k % 2 === Number(wet)) /* 晴天和雨天站不同處：換天氣時兩份行程混在一起，才不會站到同一格 */; let last = -1;
      if (spots.length) for (let t = 60000, k = 0; t < T - 90000; t += few ? 200000 * slow : 80000) { const s = any(spots.filter(v => v !== last || spots.length === 1), Q), duty = { s, t0: round(t + rand(0, 25000)), early: 45000, stay: round(few ? rand(110000, 200000) * slow : rand(35000, 80000)) }; for (let n = 0; n < order.length; n++) { const v = { ...duty, who: order[(k + n) % order.length] }; if (kept.some(q => clash(q, v))) continue; kept.push(v); k += n + 1; last = s; break; } } }
    return kept.filter(v => !bad.has(v.meet));
  }
  const musts = agenda(false).filter(v => v.must), clocks = Array.from({ length: T / 30000 }, (_, k) => k * 30000), phases = people.map((_, k) => any(clocks.filter(p => musts.every(v => v.who !== k || ((v.t0 - p + T) % T > 420000 && (v.t0 - p + T) % T < T - 420000))), R)), write = wet => writeScript({ ...L, cast, T, homes, phases, anchors: agenda(wet), seed: town.seed + (wet ? 500 : 0), wet, log, ease: town.ease ?? 1, ...(town.places && { soon: 720000, idle: 200000, patience: 8 }) }), made = write(false), rainy = doors.length && canRain(town.map) ? write(true) : null; // 沒有門的城：下雨也照同一份（沒有地方躲雨，也沒有屋裡可以換行程）
  // 只留用得到的：排進劇本的人、他們站過的位子、那些地點、那裡站著不動的人
  const keep = list => { const L = [...new Set(list)].toSorted((a, b) => a - b), at = new Map(L.map((v, k) => [v, k])); return { L, at: v => at.get(v) }; }, all = [...made.agents, ...(rainy?.agents ?? [])];
  const seat = keep(all.flatMap(a => [a.home, ...a.trips.map(g => g.to)])), node = keep(seat.L.map(s => L.seats[s][2])), stay = keep(node.L.flatMap(n => L.nodes[n].m ?? [])), seats = seat.L.map(s => [L.seats[s][0], L.seats[s][1], node.at(L.seats[s][2])]);
  const pack = m => Buffer.from(encode(m.agents.map(a => ({ ...a, home: seat.at(a.home), trips: a.trips.map(g => ({ ...g, to: seat.at(g.to) })) })), seats)).toString('base64');
  // 誰、哪幾段時間在這座城（每 cycle 分鐘重複）；late：時間到了幾毫秒後真的走出（走進）路口，那一刻他一定在路口外
  const travel = roads.length ? { who: roads.map((r, k) => ({ p: index(r.id), cycle: r.cycle, stays: r.stays.filter(v => v[0] === town.map).map(v => v.slice(1)), late: late(k) })) } : null;
  return { made, rainy, data: { v: 6, ...(travel && { travel }), ...(goneFrom(town.map).length && { gone: goneFrom(town.map) }), map: town.map, T, nodes: node.L.map(n => ({ ...L.nodes[n], ...(L.nodes[n].m && { m: L.nodes[n].m.map(stay.at) }) })), seats, still: stay.L.map(v => L.still[v]), cast: people.map((p, k) => ({ id: p.id, walk: p.walk, ...(native(p) && { at: native(p).slice(1) }), kind: p.kind, g: group[k], ...(p.kind === 'cat' && { hop: 1 }), ...(p.at && { local: 1 }), ...looks[p.id] })),
    eggs: eggs.map(({ near: _, spot, ...e }) => ({ ...e, who: e.who.map(index), ...(e.with && { with: index(e.with) }), ...(spot !== undefined && { at: node.at(spot) }) })), script: pack(made), ...(rainy && { wet: pack(rainy) }) } };
}
const any = (L, Q) => L[Math.floor(Q() * L.length)];
// 每位的走路圖：每格幾毫秒（ms）、檔名、大小、走一格動幾張（gait）、幾張一步（beat；貓是整隻跳，一跳算一步）。沒有真正走路圖的丟出來
export function readLooks(dir) {
  const names = json(join(repo, NAMES)).npc, out = {}, bad = [];
  for (const p of [...PEOPLE, ...TOWNS.flatMap(localsOf)]) {
    if (out[p.id]) continue;
    const look = p.walk === p.id ? MonsterTable[p.id].toLowerCase() : names[p.walk], base = join(dir, look), act = existsSync(`${base}.act`) ? readAct(readFileSync(`${base}.act`)) : null;
    if (!canWalk(act)) { bad.push(p.id); continue; }
    const step = act.actions[8], cycle = step.animations.length, drawn = 170.2 / step.delay, gait = p.cells ? cycle / p.cells : drawn; // EntityRender.js:48-49 WALK_DIST_TO_MOTION：走一格動幾張＝170.2／這段的 delay（步幅寫在走路圖的 delay）
    out[p.id] = { ms: Math.max(320, Math.min(p.at ? 900 : 680, Math.round(TEMPO[p.kind] * gait / cycle))), look, spr: readFileSync(`${base}.spr`).length, act_: readFileSync(`${base}.act`).length, gait: Math.round(gait * 100) / 100, beat: p.kind === 'cat' ? cycle : cycle / 2, ...(p.cells && { pace: Math.round(gait / drawn * 1000) / 1000 }) }; // 原廠的走路圖沒寫步幅：名單上寫走一輪幾格（cells），腳步照這個換
  }
  return { out, bad };
}
const sha = v => createHash('sha256').update(v).digest('hex').slice(0, 12);
// 劇本是照這些排出來的：任何一樣變了就要重產
export const sourceOf = map => { const people = peopleOf(map).map(({ towns: _, ...p }) => p), looks = json(LOOKS); return sha([JSON.stringify([travellers(map), people, people.map(p => looks[p.id]), npcsOf(map), goneFrom(map)]), sha(readFileSync(join(repo, 'public/ro/data/odin-map-cells', `${map}.bin`))), ...[join(DIR, `${map}.json`), join(repo, 'scripts/lib/town-script.mjs'), join(repo, 'ops/ro-stack/dashboard/odin-town-path.mjs')].map(f => readFileSync(f, 'utf8').replaceAll('\r', ''))].join('\n')); }; // 只算去得了這座城的人：別的城加人不必重排這一座

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const at = process.argv.indexOf('--looks'), write = process.argv.includes('--write'), picked = process.argv.slice(2).filter((v, k) => !v.startsWith('--') && k !== at - 1), maps = picked.length ? picked : TOWNS;
  if (at > 0) { const { out, bad } = readLooks(process.argv[at + 1]); if (bad.length) { console.error(`沒有真正的走路圖，不准走，請從名單拿掉：${bad.join('、')}`); process.exit(1); } writeFileSync(LOOKS, `{\n${Object.entries(out).map(([k, v]) => ` "${k}": ${JSON.stringify(v)}`).join(',\n')}\n}\n`); }
  if (write) writeFileSync(PLAN, planText()); else if (!existsSync(PLAN) || readFileSync(PLAN, 'utf8').replaceAll('\r', '') !== planText()) { console.error(`${PLAN} 過期了：node scripts/gen-town-life.mjs --write`); process.exit(1); }
  for (const map of maps) {
    const file = outOf(map), stamp = (code, text) => code.replace(new RegExp(`(${map}: ')[0-9a-f]*'`), `$1${sha(text)}'`); // 網址上的版本
    if (write) {
      const t = Date.now(), { data, made } = build(townOf(map), json(LOOKS), m => console.log(m)), text = `${JSON.stringify({ from: sourceOf(map), ...data })}\n`;
      mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); writeFileSync(LIFE, stamp(readFileSync(LIFE, 'utf8'), text));
      console.log(JSON.stringify({ map, 秒: Math.round((Date.now() - t) / 1000), 人: data.cast.length, 地點: data.nodes.length, 位子: data.seats.length, KB: Math.round(text.length / 1024), 約成: made.meets }));
    } else if (!existsSync(file) || json(file).from !== sourceOf(map) || stamp(readFileSync(LIFE, 'utf8'), readFileSync(file, 'utf8')) !== readFileSync(LIFE, 'utf8')) { console.error(`${file} 過期了：node scripts/gen-town-life.mjs --write ${map}`); process.exit(1); }
  }
}
