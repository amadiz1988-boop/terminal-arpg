#!/usr/bin/env node
// G8L-211 會生活的城鎮：排劇本（public/ro/data/town-life/<地圖>.json）。離線把整座城的走動排好、驗好，手機只照時刻查（odin-town-plan.mjs）。
//   node scripts/gen-town-life.mjs --write [--looks <放走路圖 .act/.spr 的資料夾>] [地圖…]   重產（約 1～3 分鐘一座；換地圖、換人、NPC 搬家都要重跑）
//   node scripts/gen-town-life.mjs --check                                                   專案裡的資料是不是照現在的設定產的（只比對來源雜湊，很快）
// ★加一座城＝加一份 scripts/town-life/<地圖>.json（抵達點、範圍、門），在 cast.json 標誰能去；聊天團、站的位子、路線都自動產，這裡不寫任何一座城的東西。
// 可走格：public/ro/data/odin-map-cells（Native map_cache）；站著的人：odin-hub-npcs.mjs（Native npc/custom）。
// 使用者硬規則（12/24）：沒有真正走路圖的 NPC 一律不准走。不靠手寫名單，看圖檔自動判定（canWalk）；不合格就報錯。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { readBlock, readPack, LIMITS, TYPE } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { STEP, far } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { encode, inPhone, inWide, mulberry, writeScript } from './lib/town-script.mjs';

globalThis.self ??= globalThis; // 原廠讀檔程式是給瀏覽器用的（Utils/BinaryReader.js:24）
const { default: MonsterTable } = await import('../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js');
const { default: Action } = await import('../ops/ro-stack/dashboard/vendor/rbl/Loaders/Action.js');
const repo = join(import.meta.dirname, '..'), DIR = join(import.meta.dirname, 'town-life'), json = f => JSON.parse(readFileSync(f, 'utf8'));
export const outOf = map => join(repo, 'public/ro/data/town-life', `${map}.json`);
const LOOKS = join(DIR, 'looks.json'), NAMES = 'docs/project-control/odin-rbl-tw-npc.json', LIFE = join(repo, 'ops/ro-stack/dashboard/odin-town-life.mjs');
export const { people: PEOPLE, out: OUT } = json(join(DIR, 'cast.json')), townOf = map => ({ map, ...json(join(DIR, `${map}.json`)) });
export const TOWNS = readdirSync(DIR).filter(f => !['cast.json', 'looks.json', 'travel.json'].includes(f)).map(f => f.slice(0, -5));
// 玩家聚集的地方：一處 [x, y, 幾格內, 看重幾倍（不寫＝4）]，或好幾處（一條街排成一串）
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
export function readCells(map) {
  const pack = readPack(readFileSync(join(repo, 'public/ro/data/odin-map-cells', `${map}.bin`))), W = pack.width, set = new Uint8Array(W * pack.height);
  for (let by = 0; by < pack.blocksY; by++) for (let bx = 0; bx < pack.blocksX; bx++) { const b = readBlock(pack, bx, by); for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) set[(by * LIMITS.block + y) * W + bx * LIMITS.block + x] = b.types[y * b.width + x] & TYPE.WALKABLE ? 1 : 0; }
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
const cycleOf = r => r.cycle, stayed = (r, map) => r.stays.reduce((n, [city, a, b]) => (city === map ? n + (b - a + cycleOf(r)) % cycleOf(r) : n), 0); // 一輪裡在這座城幾分鐘

// ---- 地圖＋設定 → 站的位子、玩家可能站的地方、排劇本要的東西
export function layout(town, people) {
  const [X, Y, W, H] = town.box, walkable = readCells(town.map), away = goneFrom(town.map), rows = npcsOf(town.map).filter(r => !away.some(v => v[0] === r[0])), mains = mainsOf(town), moves = r => people.some(p => isHim(p, r)), still = rows.filter(r => !moves(r)), R = mulberry(town.seed * 7919), key = (x, y) => y * 1000 + x;
  const shut = new Set(); for (const [, x, y] of still) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) shut.add(key(x + a, y + b)); // 站得住：可走，而且不在站著不動的人周圍一格
  const free = (x, y) => x >= X && y >= Y && x < X + W && y < Y + H && walkable(x, y) && !shut.has(key(x, y));
  // 落點上剛好站著 NPC 的城（埃因貝赫）：從他旁邊兩格開始算
  const flood = can => { const [ax, ay] = town.arrival, on = still.some(([, x, y]) => x === ax && y === ay), queue = on ? STEP.map(([dx, dy]) => [ax + dx * 2, ay + dy * 2]).filter(p => can(...p)) : [town.arrival], set = new Set(queue.map(p => key(...p))); while (queue.length) { const [x, y] = queue.pop(); for (const [dx, dy] of STEP) { const k = key(x + dx, y + dy); if (!set.has(k) && can(x + dx, y + dy) && can(x + dx, y) && can(x, y + dy)) { set.add(k); queue.push([x + dx, y + dy]); } } } return set; };
  const reach = flood(free), stands = flood((x, y) => x >= X && y >= Y && x < X + W && y < Y + H && walkable(x, y)), [qx0, qy0, qx1, qy1] = town.quiet ?? [0, 0, -1, -1], quiet = (x, y) => x >= qx0 && x <= qx1 && y >= qy0 && y <= qy1; // quiet：可以走過，不設停留點
  const seats = [], nodes = [], bins = new Map(), bin = (x, y) => key(x >> 3, y >> 3), put = (x, y, n) => { seats.push([x, y, n]); const k = bin(x, y); if (!bins.has(k)) bins.set(k, []); bins.get(k).push([x, y]); };
  const near = (x, y, d) => { for (let j = (y - d) >> 3; j <= (y + d) >> 3; j++) for (let i = (x - d) >> 3; i <= (x + d) >> 3; i++) if (bins.get(key(i, j))?.some(p => far(...p, x, y) < d)) return true; return false; };
  const airy = (x, y) => reach.has(key(x, y)) && !quiet(x, y) && [-1, 0, 1].every(a => walkable(x + a, y) && walkable(x, y + a)), fits = (x, y) => airy(x, y) && !near(x, y, 1.9);
  for (const [x, y, ix, iy] of town.doors ?? []) { nodes.push({ in: [ix * 3.3, iy * 3.3] }); put(x - ix * 2, y - iy * 2, nodes.length - 1); if (!reach.has(key(x - ix * 2, y - iy * 2))) throw Error(`門 (${x},${y}) 前面走不到`); }
  for (const [cls, x, y, sx, sy] of town.shops ?? []) { nodes.push({ f: [x, y], m: [still.findIndex(r => r[0] === cls && r[1] === x && r[2] === y)] }); put(sx, sy, nodes.length - 1); } // 來找服務 NPC 的客人站側邊
  // 聊天團：原本站在那裡的人（會走的、不會走的都算），站得近的自動分一群。會走的那幾位的原位變成位子，誰來站都行；旁邊再留幾個給客人
  const services = new Set((town.shops ?? []).map(s => s.slice(0, 3).join())), loose = rows.filter(r => !services.has(r.join()));
  while (loose.length) {
    const team = [loose.shift()]; for (let k = 0; k < team.length; k++) for (let j = loose.length - 1; j >= 0; j--) if (team.length < 5 && far(team[k][1], team[k][2], loose[j][1], loose[j][2]) <= 4.3) team.push(...loose.splice(j, 1));
    const cx = team.reduce((a, r) => a + r[1], 0) / team.length, cy = team.reduce((a, r) => a + r[2], 0) / team.length, spots = [], m = team.flatMap(r => (moves(r) ? [] : [still.indexOf(r)])), n = nodes.length; let made = 0;
    nodes.push({ f: [Math.round(cx * 10) / 10, Math.round(cy * 10) / 10], ...(m.length && { m }) });
    for (const r of team) { const [, x, y] = r; if (moves(r) && reach.has(key(x, y)) && !near(x, y, 1.2)) { put(x, y, n); made++; } }
    for (let j = Math.floor(cy) - 5; j <= cy + 5; j++) for (let i = Math.floor(cx) - 5; i <= cx + 5; i++) { const d = Math.min(...team.map(r => far(r[1], r[2], i, j))); if (d >= 1.9 && d <= 3.2) spots.push([d + far(i, j, cx, cy) * 0.3, i, j]); }
    spots.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]); let more = 3; for (const [, i, j] of spots) if (more && fits(i, j)) { put(i, j, n); made++; more--; }
    if (!made) nodes.pop();
  }
  const cells = [...reach].map(k => [k % 1000, Math.floor(k / 1000)]); for (let k = cells.length - 1; k > 0; k--) { const j = Math.floor(R() * (k + 1)); [cells[k], cells[j]] = [cells[j], cells[k]]; }
  // 其餘地方：三人聚一圈、兩人聊、一個人看風景，撒滿整座城
  for (const [x, y] of cells) {
    if (near(x, y, 4.6) || !airy(x, y)) continue; const n = nodes.length, L = R() < 0.4 ? [[-1, 1], [1, 1], [0, -1]] : R() < 0.5 ? [[-1, 0], [1, 0]] : null;
    if (L?.every(([a, b]) => airy(x + a, y + b))) { nodes.push({ f: [x, y] }); for (const [a, b] of L) put(x + a, y + b, n); continue; }
    const wall = STEP.map(([dx, dy]) => { let k = 1; while (k < 9 && walkable(x + dx * k, y + dy * k)) k++; return k; }), d = [0, 1, 2, 6, 7].reduce((a, v) => (wall[v] > 2 && wall[v] < wall[a] ? v : a), Math.floor(R() * 3)); // 看最近的房子花木，臉朝鏡頭這邊
    nodes.push({ d }); put(x, y, n);
  }
  for (const [x, y, ix, iy] of town.gates ?? []) { nodes.push({ in: [ix * 3.3, iy * 3.3], exit: 1 }); put(x - ix * 2, y - iy * 2, nodes.length - 1); if (!reach.has(key(x - ix * 2, y - iy * 2))) throw Error(`出城的路口 (${x},${y}) 前面走不到`); } // 平常不走，只有出城、進城的人用
  const hall = [...(town.doors ?? []), ...(town.gates ?? [])].map(([x, y, ix, iy]) => [x - ix * 2, y - iy * 2, ix, iy]), ok = (x, y) => reach.has(key(Math.floor(x + 0.5), Math.floor(y + 0.5))) || hall.some(([cx, cy, ix, iy]) => { const u = (x - cx) * ix + (y - cy) * iy, v = Math.abs((x - cx) * iy - (y - cy) * ix); return u >= 0 && u <= 3.4 && v <= 0.7; });
  const taken = new Map(); for (const [x, y] of seats) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) taken.set(key(x + a, y + b), 1);
  const cost = (x, y) => { if (!reach.has(key(x, y)) || far(x, y, ...town.arrival) < 1.6) return 0; let c = taken.has(key(x, y)) ? 4 : 1; for (const [dx, dy] of STEP) if (!reach.has(key(x + dx, y + dy))) c += 0.35; return c; }; // 貼牆貴一點、別人站的位子繞開、抵達那一格留給玩家
  const spots = []; for (let y = Y + 1; y < Y + H; y += 3) for (let x = X + 1; x < X + W; x += 3) if (stands.has(key(x, y))) spots.push([x, y, Math.max(0.2, ...mains.map(([i, j, r, w = 4]) => (far(x, y, i, j) <= r ? w : 0)))]); // 主場以外只算順路
  return { seats, nodes, still, ok, cost, spots, box: town.box, reach, stands, walkable };
}
export function build(town, looks, log) {
  const people = peopleOf(town.map), index = id => { const hits = people.flatMap((p, k) => ((Array.isArray(id) ? isHim(p, id) : p.id === id) ? [k] : [])), [k = -1] = hits; if (hits.length > 1) throw Error(`${id} 在 ${town.map} 有兩位，請寫 [編號, x, y]`); if (k < 0) throw Error(`${id} 不在 ${town.map} 的名單上`); return k; };
  const L = layout(town, people), cast = people.map(p => ({ ...looks[p.id], hop: p.kind === 'cat' })), T = town.minutes * 60000;
  const seatNear = ([x, y], n) => { const [best] = L.seats.map(([a, b, k], s) => [far(a, b, x, y), s, k]).filter(([, s, k]) => !L.nodes[k].in && L.seats.filter(v => v[2] === k).length >= n && s >= 0).toSorted((a, b) => a[0] - b[0]); return L.seats.flatMap(([, , k], s) => (k === best[2] ? [s] : [])).slice(0, n); };
  const rows = npcsOf(town.map), dates = (town.dates ?? []).map(d => ({ who: d.who.map(index), seats: seatNear(d.near, d.who.length), stay: d.stay * 1000 })), homes = []; for (const d of dates) d.who.forEach((k, j) => { homes[k] = d.seats[j]; }); // 有約的從約定的地方算起，其他人住在自己原本站的地方
  for (const p of people) if (rows.filter(r => isHim(p, r)).length > 1) throw Error(`${p.id} 在 ${town.map} 站了不只一個，不能拿來走：會撞上自己的分身`);
  const mains = mainsOf(town), native = p => rows.find(r => isHim(p, r)), lives = p => (town.homes?.[p.id] ? [p.id, ...town.homes[p.id]] : native(p)); let guests = 0; // 原本不在這座城的人（搬來的、旅行來的）：輪流住在每一處主場附近
  for (const [k, p] of people.entries()) if (homes[k] === undefined) { const [, x, y] = lives(p) ?? [0, ...mains[guests++ % mains.length]]; homes[k] = L.seats.map(([a, b, n], s) => [L.nodes[n].in || homes.includes(s) ? Infinity : far(a, b, x, y), s]).toSorted((a, b) => a[0] - b[0])[0][1]; }
  // 只有自己人的城：每一位走遍全城。地標＝設定的 places＋大家的家；一處用最近的三個位子（門只有一個）
  const spotsNear = ([x, y]) => L.seats.map(([a, b, n], s) => [far(a, b, x, y), s, n]).filter(([d, , n]) => d < 9 && (d < 3.5 || !L.nodes[n].in)).toSorted((a, b) => a[0] - b[0]).slice(0, 3).map(v => v[1]), inSight = L.seats.flatMap(([a, b, n], s) => (!L.nodes[n].in && inPhone(a - town.arrival[0], b - town.arrival[1]) ? [s] : []));
  const tour = town.places ? { at: town.arrival, spots: inSight, places: [...town.places, ...people.map(p => p.at)].map(spotsNear).filter(v => v.length) } : null;
  const roads = travellers(town.map);
  const made = writeScript({ ...L, cast, T, homes, main: mains, full: mains.map(([x, y]) => (town.most ? Math.max(0, Math.round((town.most - L.still.filter(r => inWide(r[1] - x, r[2] - y)).length) * 1.5)) : people.filter(p => lives(p) && inWide(lives(p)[1] - x, lives(p)[2] - y)).length)), seed: town.seed, social: town.social, even: town.even, spread: town.spread, rounds: town.rounds, tries: town.tries, log, dates, tour, travel: roads.map(r => index(r.id)), rare: new Set(roads.filter(r => stayed(r, town.map) < cycleOf(r) / 2).map(r => index(r.id))) });
  // 只留用得到的：排進劇本的人、他們站過的位子、那些地點、那裡站著不動的人
  const keep = list => { const L = [...new Set(list)].toSorted((a, b) => a - b), at = new Map(L.map((v, k) => [v, k])); return { L, at: v => at.get(v) }; };
  const eggs = (town.eggs ?? []).map(e => ({ ...e, spot: e.near && L.seats[seatNear(e.near, 1)[0]][2] })), who = keep(made.agents.map(a => a.who)), legs = made.legs.flatMap(g => [g.leave, g.arrive]), seat = keep([...[...made.agents, ...legs].flatMap(a => [a.home, ...a.trips.map(g => g.to)]), ...eggs.flatMap(e => (e.spot === undefined ? [] : [L.seats.findIndex(v => v[2] === e.spot)]))]), node = keep(seat.L.map(s => L.seats[s][2])), stay = keep(node.L.flatMap(n => L.nodes[n].m ?? []));
  const agents = [...made.agents, ...legs].map(a => ({ ...a, who: who.at(a.who), home: seat.at(a.home), trips: a.trips.map(g => ({ ...g, to: seat.at(g.to) })) })), seats = seat.L.map(s => [L.seats[s][0], L.seats[s][1], node.at(L.seats[s][2])]), on = id => who.at(index(id));
  // 誰、哪幾段時間在這座城（每 cycle 分鐘重複）；出城、進城那兩趟是 script 裡最後那幾列，各花幾毫秒
  const travel = roads.length ? { who: roads.map((r, k) => ({ p: on(r.id), cycle: r.cycle, stays: r.stays.filter(v => v[0] === town.map).map(v => v.slice(1)), at: made.agents.length + k * 2, ms: [made.legs[k].leave.ms, made.legs[k].arrive.ms] })) } : null;
  return { made, data: { v: 5, ...(travel && { travel }), ...(goneFrom(town.map).length && { gone: goneFrom(town.map) }), map: town.map, T, nodes: node.L.map(n => ({ ...L.nodes[n], ...(L.nodes[n].m && { m: L.nodes[n].m.map(stay.at) }) })), seats, still: stay.L.map(v => L.still[v]), cast: who.L.map(k => people[k]).map(p => ({ id: p.id, walk: p.walk, ...(native(p) && { at: native(p).slice(1) }), kind: p.kind, ...(p.kind === 'cat' && { hop: 1 }), ...(p.at && { local: 1 }), ...looks[p.id] })),
    eggs: eggs.map(({ near: _, spot, ...e }) => ({ ...e, who: e.who.map(on).filter(k => k !== undefined), ...(e.with && { with: on(e.with) }), ...(spot !== undefined && { at: node.at(spot) }) })), script: Buffer.from(encode(agents, seats)).toString('base64') } };
}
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
      console.log(JSON.stringify({ map, 秒: Math.round((Date.now() - t) / 1000), 人: data.cast.length, 地點: data.nodes.length, 位子: data.seats.length, KB: Math.round(text.length / 1024), 看得到: made.cover }));
    } else if (!existsSync(file) || json(file).from !== sourceOf(map) || stamp(readFileSync(LIFE, 'utf8'), readFileSync(file, 'utf8')) !== readFileSync(LIFE, 'utf8')) { console.error(`${file} 過期了：node scripts/gen-town-life.mjs --write ${map}`); process.exit(1); }
  }
}
