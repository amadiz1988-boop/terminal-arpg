// G8L-211 會生活的城鎮：劇本與走路的規則（odin-town-path.mjs、odin-town-plan.mjs、scripts/lib/town-script.mjs、每座城的資料）。純算式、自己的時鐘：不開瀏覽器、不看牆上時間。
// 驗收照使用者 12/26 的標準：每一趟都有目的，不在玩家附近折返；停得夠久或離開視線；出現和消失都在門口、城門。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { GAME_DAY, GAME_EPOCH, boundary } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { VERSION, lifeUrl } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { WALK, far, gone, lasts, spin } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { PLAN as PACE, createTown, scriptTime } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { TYPE } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { createTravel } from '../ops/ro-stack/dashboard/odin-town-travel.mjs';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';
import { WALKERS, decode, encode, isHot, judge, sentence } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';
import { OUT, PEOPLE, PLAN, TOWNS, TRAVEL, canGo, canWalk, goneFrom, isHim, mainsOf, npcsOf, outOf, peopleOf, planText, readAct, readCells, rota, sourceOf } from './gen-town-life.mjs';
import { HABIT, encode as pack, inPhone, inWide, presence, writeScript } from './lib/town-script.mjs';

const HOUR = GAME_DAY / 24, DAY = 4000, when = (h, day = DAY) => GAME_EPOCH + day * GAME_DAY + h * HOUR;
const cities = TOWNS.map(map => { const data = JSON.parse(readFileSync(outOf(map), 'utf8')); return { map, data, town: createTown(data), config: JSON.parse(readFileSync(join(import.meta.dirname, 'town-life', `${map}.json`), 'utf8')) }; });
// 站著不動的人：Native 站在這座城的，扣掉會走的、扣掉搬去別座城的（手機把他收起來）
const him = (c, r) => (c.local ? isHim(c, r) : c.id === r[0]); // 名單上的人認外觀編號；那座城自己的路人（local）同款站好幾個，還要認位置
const rest = ({ map, data }) => npcsOf(map).filter(r => !data.cast.some(c => him(c, r)) && !(data.gone ?? []).some(g => g[0] === r[0]));
const books = town => (town.rainy ? [town.agents, town.rainy] : [town.agents]); // 晴天、雨天兩份行程

void test('資料檔是照現在的設定、名單、地圖、NPC 位置產的；網址帶內容雜湊，換資料就換網址', () => {
  assert.deepEqual(Object.keys(VERSION).toSorted(), TOWNS.toSorted(), '有劇本的城＝有設定的城');
  for (const { map, data } of cities) { assert.equal(data.from, sourceOf(map), `${map} 過期了：node scripts/gen-town-life.mjs --write ${map}`); assert.match(lifeUrl(map), new RegExp(`/ro/data/town-life/${map}\\.json\\?v=[0-9a-f]{12}$`)); }
});

void test('名單以人為單位：每位只出現在標了可以去的城；原位沒搬過；每位都有走路圖的資料', () => {
  assert.equal(new Set(PEOPLE.map(p => p.id)).size, PEOPLE.length); assert.equal(new Set(PEOPLE.map(p => p.walk)).size, PEOPLE.length);
  for (const { map, data } of cities) {
    const name = p => (p.local || !p.towns ? `${p.id}@${p.at}` : p.id), may = peopleOf(map).map(name), cast = data.cast.map(c => (c.local ? name(c) : c.id)); assert.deepEqual(cast, may.filter(id => cast.includes(id))); assert.ok(data.cast.length >= may.length * 0.9, `${may.length} 位只排進 ${data.cast.length} 位`);
    for (const c of data.cast) { assert.ok(c.ms >= 320 && c.ms <= (c.local ? 900 : 680) && c.spr > 0 && c.gait > 0 && c.beat > 0, String(c.id)); const here = npcsOf(map).filter(r => him(c, r)); if (c.at) assert.deepEqual(here.map(r => r.slice(1)), [c.at]); else assert.equal(here.length, 0, `${c.id} 站在這裡卻沒交接`); }
    for (const [cls, x, y] of data.still) assert.ok(npcsOf(map).some(r => r[0] === cls && r[1] === x && r[2] === y) && !data.cast.some(c => him(c, [cls, x, y])), `${cls} 站著不動，卻在會走的名單裡`);
  }
});

void test('整圈走一遍：不瞬移、頭尾接得上、走過的每一點都站得住（進出門那一步除外）', { timeout: 120000 }, () => {
  for (const { map, data, town, config } of cities) {
    const walkable = readCells(map), shut = new Set(data.still.concat(rest({ map, data })).flatMap(([, x, y]) => [-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => (y + b) * 1000 + x + a))));
    const cell = (x, y) => walkable(x, y) && !shut.has(y * 1000 + x), fine = (x, y) => [-0.15, 0, 0.15].some(e => [-0.15, 0, 0.15].some(f => cell(Math.floor(x + 0.5 + e), Math.floor(y + 0.5 + f)))); // 轉角擦過格子邊不到 0.15 格不算
    const door = (x, y) => [...(config.doors ?? []), ...(config.gates ?? [])].some(([dx, dy]) => Math.abs(x - dx) < 4 && Math.abs(y - dy) < 4), a = {}, b = {}; let most = 0;
    for (const g of books(town).flat()) { b.on = false; for (let u = 0; u <= town.T; u += 500) { town.where(g, u % town.T, a); if (!a.on) { b.on = false; continue; } if (!fine(a.x, a.y) && !door(a.x, a.y)) assert.fail(`${map} 第 ${g.i} 位走進牆或人身上：${a.x.toFixed(2)},${a.y.toFixed(2)}`); if (b.on) { const s = far(a.x, a.y, b.x, b.y); most = Math.max(most, s / (data.cast[g.p].hop ? 2.5 : 1)); } b.on = true; b.x = a.x; b.y = a.y; } g.trips = null; }
    assert.ok(most <= 1.7, `半秒最多走 ${most.toFixed(2)} 格`);
  }
});

void test('任何一刻：兩人不疊在一起；每位在城裡只有一個', { timeout: 120000 }, () => {
  for (const { data, town } of cities) for (const book of books(town)) { assert.deepEqual(book.map(a => a.p).toSorted((a, b) => a - b), data.cast.map((_, k) => k)); for (let u = 0; u < town.T; u += 5300) {
    const cells = new Map(), o = {};
    for (const g of book) {
      town.where(g, u, o); if (!o.on) continue; const c = (o.x >> 1) * 1000 + (o.y >> 1);
      if (o.a > 0.3) { for (const i of [-1000, 0, 1000]) for (const j of [-1, 0, 1]) for (const q of cells.get(c + i + j) ?? []) assert.ok(far(q[0], q[1], o.x, o.y) >= 0.65, `${u}：${q[2]} 和 ${g.i} 疊在一起`); if (!cells.has(c)) cells.set(c, []); cells.get(c).push([o.x, o.y, g.i]); }
    }
  } }
});

// ---- 先有目的才有路線（使用者 12/26：「他們都是在折返跑，好像沒有一個目的性」）
const WHY = ['door', 'gate', 'friend', 'shop', 'sight', 'meet', 'home']; // 進屋、出城、找站著的人、辦事、看東西、約見面、回老位子
// 一份行程的毛病（沒有就是空的）
function faults({ map, data, town, config }, book) {
  const bad = [], S = data.seats, kind = s => town.nodes[S[s][2]].k, hasDoor = data.nodes.some(n => n.k === 'door'), meets = new Map(), name = a => `${map} ${data.cast[a.p].id}`;
  for (const a of book) {
    town.distance(a, 0, 0, 0); const legs = a.trips.map(g => { const v = town.line(a, g); return { ...g, end: v.t1, p: v.p, ms: v.ms }; }); a.trips = null; if (!legs.length) { bad.push(`${name(a)} 一整天不動`); continue; }
    if (legs.length < 32) bad.push(`${name(a)} 一天只有 ${legs.length} 趟`); if (new Set(legs.map(g => S[g.to][2])).size < 12) bad.push(`${name(a)} 只去那幾處`);
    if (legs.at(-1).to !== a.home) bad.push(`${name(a)} 一天結束沒回到開始的地方`);
    let out = null; for (const [i, g] of legs.entries()) {
      const q = legs[i - 1], hid = town.gate(g.from) !== null; if (!WHY.includes(kind(g.to))) bad.push(`${name(a)} 有一趟沒有目的`); if (hid) out = g.t; if (hasDoor && out !== null && town.gate(g.to) && g.end - out > HABIT.gap + 1000) bad.push(`${name(a)} 出門 ${((g.end - out) / 1000).toFixed(0)} 秒沒進屋，換天氣來不及換行程`);
      if (kind(g.to) === 'meet') { const n = S[g.to][2]; meets.set(n, [...(meets.get(n) ?? []), [a.phase + g.end, a.phase + (legs[i + 1]?.t ?? town.T), a]]); }
      if (!q) continue; const stop = g.t - q.end, dx = q.p.x[q.p.n - 1] - q.p.x[0], dy = q.p.y[q.p.n - 1] - q.p.y[0], ex = g.p.x[g.p.n - 1] - g.p.x[0], ey = g.p.y[g.p.n - 1] - g.p.y[0], cos = (dx * ex + dy * ey) / (Math.hypot(dx, dy) * Math.hypot(ex, ey) || 1);
      if (!hid && stop < HABIT.rest - 250) bad.push(`${name(a)} 只停 ${(stop / 1000).toFixed(1)} 秒就走`); if (!hid && cos < -0.45 && stop < 59000) bad.push(`${name(a)} 無理由掉頭（停 ${(stop / 1000).toFixed(0)} 秒）`);
      const t0 = hid ? 60 : 4.5; let again = 0; for (let j = 0; j < g.p.n; j += 2) { if (g.p.s[j] < t0) continue; const now = g.t + g.p.s[j] * g.ms; if (legs.slice(Math.max(0, i - 8), i).some(h => { for (let k = 0; k < h.p.n; k += 2) if (h.t + h.p.s[k] * h.ms > now - HABIT.fresh && far(h.p.x[k], h.p.y[k], g.p.x[j], g.p.y[j]) < 1) return true; return false; })) again++; } if (again > 5) bad.push(`${name(a)} 三分鐘內又走同一段路 ${again * 2} 格`);
    }
  }
  for (const [n, L] of meets) for (const [x, y, a] of L) if (!L.some(([p, q, b]) => b !== a && [-town.T, 0, town.T].some(d => Math.min(y, q + d) - Math.max(x, p + d) > 8000))) bad.push(`${name(a)} 在 ${n} 號地點等不到人`);
  return bad;
}
void test('★先有目的才有路線（使用者 12/26）：每一趟都說得出去做什麼；停夠久；不掉頭、三分鐘內不走同一段路；約見面兩邊都在；會下雨的城常常進屋。故意改壞看得出來', { timeout: 120000 }, () => {
  assert.deepEqual(cities.flatMap(v => books(v.town).flatMap(book => faults(v, book))), []);
  const v = cities.find(q => q.map === 'geffen'), one = v.town.agents[0]; v.town.distance(one, 0, 0, 0); const [g, h] = [one.trips[0], one.trips[1]], P = v.town.line(one, g).p; assert.ok(P.len > 0);
  const remake = trips => { const agents = [{ who: one.p, home: one.home, phase: 0, trips }], data = { ...v.data, wet: undefined, script: Buffer.from(pack(agents, v.town.seats)).toString('base64') }, town = createTown(data); return faults({ ...v, data, town }, town.agents).join('\n'); }, corner = q => { const L = [...v.town.seats[q.from].slice(0, 2)]; let [x, y] = L; for (let o = q.at; one.b[o] & 31; o++) { const [dx, dy] = [[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]][one.b[o] >> 5], c = one.b[o] & 31; x += dx * c; y += dy * c; L.push(x, y); } return L; };
  const there = corner(g), back = there.reduceRight((L, _, k) => (k % 2 ? L : [...L, there[k], there[k + 1]]), []), run = remake(Array.from({ length: 60 }, (_, k) => ({ t: 60000 + k * 90000, to: k % 2 ? g.from : g.to, P: k % 2 ? back : there, style: 0 }))); assert.match(run, /三分鐘內又走同一段路/); assert.match(run, /只去那幾處/); assert.match(remake([]), /不動/); assert.ok(h);
});

void test('★出現和消失只在門口、城門：畫面上每半秒看一次，在外面的人不會憑空不見或冒出來（含換天氣、出門旅行）；換天氣二十分鐘內大家都換好行程', { timeout: 120000 }, () => {
  for (const { map, data, town, config } of cities) {
    const doors = [...(config.doors ?? []), ...(config.gates ?? [])], o = {}; let changes = 0; for (const lap of town.agents) { let last = null, was = false, seen = false; for (let t = when(0, 4008); t < when(0, 4011); t += 500) {
      const a = town.now(lap, t), on = a !== null && town.where(a, town.time(t), o).on; if (seen && on !== was) { changes++; const [x, y] = on ? [o.x, o.y] : last; assert.ok(doors.some(d => far(d[0], d[1], x, y) <= 6), `${map} ${data.cast[lap.p].id} 在 ${x.toFixed(0)},${y.toFixed(0)} 憑空${on ? '出現' : '消失'}`); } if (on && was) assert.ok(far(o.x, o.y, ...last) <= 2.6, `${map} 半秒跳了 ${far(o.x, o.y, ...last).toFixed(1)} 格`); was = on; seen = true; if (on) last = [o.x, o.y]; } lap.trips = null; if (town.rainy) town.rainy[lap.i].trips = null; }
    if (doors.length) assert.ok(changes > 20, `${map} ${changes}`); if (!town.rainy) continue;
    for (let k = 100000; k < 100060; k++) { const t0 = boundary(k), wet = town.rains(t0 + 1), t = t0 + 1190000; if (t >= boundary(k + 1)) continue; for (const lap of town.agents) { if (data.travel?.who.some(r => r.p === lap.p)) continue; assert.equal(town.now(lap, t), wet ? town.rainy[lap.i] : lap, `${map} 換天氣快二十分鐘了，${data.cast[lap.p].id} 還沒換`); } }
  }
});

void test('★主場有人經過、也不擠：玩家站的地方每十分鐘都看得到人來，直式同時最多 9 位會走的；橫放平均不超過設定的上限', { timeout: 120000 }, () => {
  for (const { map, data, town, config } of cities) {
    const walkable = readCells(map), still = rest({ map, data }), o = {}, spots = config.places ? [config.arrival] : mainsOf(config).filter(m => m[3] || mainsOf(config).length === 1).flatMap(([x, y, r]) => [[x, y], [x + (r >> 1), y], [x, y - (r >> 1)]]).filter(p => walkable(...p)); assert.ok(spots.length, map);
    const from = when(8, 4008), N = 3600, came = spots.map(() => new Set()), crowd = spots.map(() => new Uint8Array(N)); let wide = 0, tall = 0, G = mainsOf(config).flatMap(([x, y, r]) => [-r, -r / 2, 0, r / 2, r].flatMap(i => [-r, -r / 2, 0, r / 2, r].map(j => [Math.round(x + i), Math.round(y + j)]))).filter(p => walkable(...p));
    for (const lap of town.agents) { let k = 0; for (let t = from; k < N; t += 1000, k++) { const a = town.now(lap, t); if (!a || !town.where(a, town.time(t), o).on) continue; for (const [i, [x, y]] of spots.entries()) if (inPhone(o.x - x, o.y - y)) { crowd[i][k]++; came[i].add(Math.floor(k / 600)); } if (k % 20 === 0) for (const [x, y] of G) { if (inWide(o.x - x, o.y - y)) wide += 20; if (inPhone(o.x - x, o.y - y)) tall += 20; } } }
    for (const [i, p] of spots.entries()) { assert.ok(came[i].size >= (config.places ? 3 : 6), `${map} ${p}：六段十分鐘只有 ${came[i].size} 段看得到居民`); assert.ok(crowd[i].reduce((a, b) => Math.max(a, b), 0) <= (config.places ? 5 : 9), `${map} ${p} 同時 ${Math.max(...crowd[i])} 位`); }
    if (config.most) { for (const [x, y] of G) for (const r of still) { if (inWide(r[1] - x, r[2] - y)) wide += N; if (inPhone(r[1] - x, r[2] - y)) tall += N; } wide /= N * G.length; tall /= N * G.length; assert.ok(wide <= config.most && tall <= 3, `${map} 橫放 ${wide.toFixed(1)} 位、直式 ${tall.toFixed(1)} 位`); }
  }
});
void test('只有自己人的城：外地人不來、本地人不出城，一座城 1～6 位', () => { for (const { map, data, config } of cities.filter(v => v.config.places)) { assert.ok(!data.travel && data.cast.every(c => c.local), map); assert.ok(data.cast.length === config.locals.length && data.cast.length <= 6, map); } });

// ---- 跨城（town-life/travel.json）
const MIN = 60000, LATE = 12; // 時間到了，最久再過幾分鐘才真的走出路口
void test('★任何時刻，同一位不會出現在兩座城：總表每一分鐘看一次，還沒上線的城也算', () => {
  assert.equal(new Set(TRAVEL.people.map(r => r.id)).size, TRAVEL.people.length); 
  for (const { id, stays, cycle: C } of TRAVEL.people) {
    const within = (m, a, b) => (m - a + C) % C < (b - a + C) % C;
    assert.ok(PEOPLE.some(p => p.id === id), String(id)); for (const [, a, b] of stays) assert.ok((b - a + C) % C >= 20 && a < C && b < C, `${id} 待太短`);
    for (let m = 0; m < C; m++) { const at = stays.filter(([, a, b]) => within(m, a, (b + LATE) % C)); assert.ok(at.length <= 1, `${id} 第 ${m} 分鐘在 ${at.map(v => v[0]).join('、')}`); }
  }
  for (const p of PEOPLE) if (!TRAVEL.people.some(r => r.id === p.id)) assert.equal(p.towns.length, 1, `${p.id} 去得了兩座城，卻不在總表上`);
});

void test('★真的照伺服器時間走：一整輪（含雨天、夜裡）每 5 秒看一次，沒有人同時在兩座城；時間到了 12 分鐘內走出路口', { timeout: 120000 }, () => {
  const where = new Map(), from = when(0, 4008); // 4008：台灣時間 0 點
  for (const { map, town, data } of cities) for (const lap of town.agents) {
    const id = data.cast[lap.p].id, row = TRAVEL.people.find(r => r.id === id), D = row?.cycle ?? 240, C = D * MIN; let was = null, turns = 0;
    for (let t = from; t < from + C; t += 5000) {
      const a = town.now(lap, t), k = `${id} ${t}`; if (!row) break; if (a !== was) turns++; was = a; if (!a) continue;
      assert.ok(!where.has(k), `${id} 同時在 ${where.get(k)} 和 ${map}`); where.set(k, map);
      const m = (t - GAME_EPOCH) / MIN % D, mine = row.stays.filter(v => v[0] === map); assert.ok(mine.some(([, x, y]) => (m - x + D) % D <= (y - x + D) % D + LATE), `${id} 第 ${m.toFixed(1)} 分鐘還在 ${map}`);
    }
    if (row) assert.ok(turns >= 3, `${id} 沒有離開又回來`);
  }
});

void test('★不同時間打開的手機答案一樣：換天氣、出城、進城前後，中途才打開的手機看到的位置完全相同', { timeout: 120000 }, () => {
  for (const { town, data } of cities) {
    const late = createTown(data), o = {}, p = {}; let checked = 0; // late：每次都像剛打開（跳著問）
    for (const lap of town.agents) for (let t = when(3); t < when(3, DAY + 2); t += 3000) { const a = town.now(lap, t); if (a) town.where(a, town.time(t), o); if (Math.floor(t / 3000) % 37) continue; const x = createLate(late, lap.i, t, p); assert.equal(a === null, x === null); if (!a) continue; assert.equal(o.on, p.on); if (!o.on) continue; assert.deepEqual([o.on, o.x, o.y, o.d, o.go], [p.on, p.x, p.y, p.d, p.go]); checked++; }
    assert.ok(checked > 100, `${checked} 次`);
  }
});
function createLate(town, i, t, out) { const a = town.now(town.agents[i], t); if (a) { a.trips = null; town.where(a, town.time(t), out); } return a; }

void test('★輪流出門（使用者 12/25）：能出門的每一位都輪得到、留守的一位都不出門；隨時同樣幾位在外面；路西安和希培林前後腳；查到的和畫面上走的一致，在外面的人城裡看不到', { timeout: 120000 }, () => {
  assert.equal(readFileSync(PLAN, 'utf8').replaceAll('\r', ''), planText(), '過期了：node scripts/gen-town-life.mjs --write'); const table = JSON.parse(readFileSync(new URL('./town-life/travel.json', import.meta.url), 'utf8')), travel = createTravel(JSON.parse(readFileSync(PLAN, 'utf8'))), from = when(0, 4008);
  for (const map of Object.keys(table.away)) {
    const go = PEOPLE.filter(p => p.towns[0] === map && canGo(p.id)).map(p => p.id), rows = TRAVEL.people.filter(r => r.stays[0][0] === map); assert.deepEqual(rows.map(r => r.id).toSorted(), go.toSorted(), map);
    for (const id of table.order[map]) assert.ok(PEOPLE.some(p => p.id === id && p.towns[0] === map), `${id} 不住 ${map}`);
    const C = rows[0].cycle * MIN, been = new Set(); assert.ok(C <= 1440 * MIN, '一天之內輪完一圈');
    for (let t = from; t < from + C; t += MIN) { const out = go.filter(id => travel.at(id, t).city === null); assert.equal(out.length, table.away[map]); const gone = travel.gone(map, t); assert.ok(gone.length >= 1 && gone.every(id => out.includes(id)), `${map} 至少一位可以路過`); for (const id of gone) been.add(id); }
    assert.equal(been.size, go.length, '每一位都輪到');
  }
  const hub = TRAVEL.people.filter(r => r.stays[0][0] === 'g8l_hub'), [a, b] = [19000, 19003].map(id => hub.findIndex(r => r.id === id)); assert.ok([1, hub.length - 1].includes(Math.abs(a - b)), '一圈頭尾相接也算前後腳'); assert.ok(!canGo(98) && canGo(19016) && canGo(19000) && canGo(19311) && !canGo(19317)); // 尼歐他們是 RO 本地人；迷你貓補了臉就自動加入；聖誕小猴住得太遠，寫明留守
  for (const id of PEOPLE.map(p => p.id).filter(id => !canGo(id))) { assert.equal(travel.away(id, from), false); assert.equal(travel.at(id, from).leaves, null); } assert.equal(travel.at(1, from), null); assert.equal(travel.away(1, from), false);
  for (const { map, town, data } of cities) for (const lap of town.agents) { const { id, local } = data.cast[lap.p]; if (local) continue; for (let t = from; t < from + 1440 * MIN; t += 3 * MIN) { const v = travel.at(id, t), here = town.now(lap, t) !== null; const turning = town.rainy && [5, 10, 15, 20].some(k => town.rains(t) !== town.rains(t - k * MIN)); /* 正在屋裡換晴雨行程 */ if (v.city === map && !turning && t - (v.since ?? 0) > LATE * MIN) assert.ok(here, `${id} 該在 ${map}`); if (here && v.city !== map) assert.ok(v.city === null && t - v.leaves <= LATE * MIN, `${id} 不該在 ${map}`); if (travel.away(id, t)) for (let k = 0; k <= 10; k += 5) assert.equal(town.now(lap, t + k * MIN), null, `${id} 在外面，${map} 卻看得到`); } }
});

void test('★住的城還沒有走位的人：一律算在外面、照常路過；城一加進來就自動改成輪流；已經站在別座城裡的不算在外面', () => {
  const people = [{ id: 1, towns: ['a'] }, { id: 2, towns: ['b'] }, { id: 3, towns: ['b'] }, { id: 4, towns: ['b'] }, { id: 5, towns: ['b'] }], table = { step: { a: 30, b: 30 }, away: { a: 1, b: 1 }, order: { b: [3, 9] } }, run = towns => rota(table, { people, towns, can: id => id !== 5, stands: id => id === 4 });
  const before = run(['a']); assert.deepEqual(before.out, [2, 3]); assert.deepEqual(before.rows.map(r => r.id), [1]); const t0 = createTravel({ people: before.rows, out: before.out, homes: { 2: 'b', 3: 'b' } }); assert.equal(t0.away(2, GAME_EPOCH + 1), true); assert.equal(t0.away(4, GAME_EPOCH + 1), false);
  const after = run(['a', 'b']); assert.deepEqual(after.out, []); assert.deepEqual(after.rows.filter(r => r.stays[0][0] === 'b').map(r => r.id), [3, 2, 4]); // 排好的先，沒寫到的接在後面
});

void test('搬家的人：Native 還站在原本那座城，手機把他收起來；一個人只在一座城的名單上長住', () => {
  for (const { map, data } of cities) { assert.deepEqual(data.gone ?? [], goneFrom(map)); for (const [id] of data.gone ?? []) assert.ok(!data.cast.some(c => c.id === id) && (OUT.includes(id) || cities.some(v => v.data.cast.some(c => c.id === id))), `${id} 收起來了，別的地方也沒有`); if (map !== 'g8l_hub') assert.deepEqual(data.gone ?? [], [], `${map} 的原廠路人被當成別城搬走的人收掉`); }
});

void test('拿掉的 14 位（和主角重複的分身、制服版、站著的另一位貝雅，使用者 12/25）：名單、行程、彩蛋、約會、打招呼的台詞都沒有他；伺服器還放著的，手機收起來；主角本人都還在', () => {
  assert.equal(new Set(OUT).size, 14); const no = (list, where) => assert.deepEqual(list.filter(id => OUT.includes(id)), [], where);
  no(PEOPLE.map(p => p.id), '名單'); no(TRAVEL.people.map(r => r.id), '行程'); no(Object.keys(LINES).map(Number), '台詞');
  for (const { map, data, config } of cities) { no([...(config.eggs ?? []), ...(config.dates ?? [])].flatMap(e => [...e.who, e.with]), `${map} 彩蛋、約會`); for (const [id] of npcsOf(map)) if (OUT.includes(id)) assert.ok(data.gone.some(g => g[0] === id), `${map} ${id} 還站著`); }
  for (const id of [19001, 19003, 19004, 19005, 19006, 19007, 19008, 19009, 19010, 19011, 19013, 19016]) assert.ok(PEOPLE.some(p => p.id === id && p.star), `主角 ${id}`);
});

void test('換天氣那段時間，兩份行程的人混在一起也幾乎不會穿過彼此', { timeout: 120000 }, () => {
  for (const { map, town } of cities.filter(v => v.town.rainy)) {
    const P = town.agents.map(() => ({})); let near = 0, all = 0; for (let k = 100000; k < 100100; k++) { const t0 = boundary(k); if (town.rains(t0 - 1) === town.rains(t0 + 1)) continue; for (let t = t0; t < t0 + 1100000; t += 1000) { for (const [i, lap] of town.agents.entries()) { P[i].on = false; const a = town.now(lap, t); if (a) town.where(a, town.time(t), P[i]); } for (let i = 0; i < P.length; i++) if (P[i].on) { all++; for (let j = 0; j < i; j++) if (P[j].on && far(P[i].x, P[i].y, P[j].x, P[j].y) < 0.6) near++; } } if (all > 200000) break; }
    assert.ok(near <= all * 0.0035 /* 人少的城落點只有幾個位子，兩份行程偶爾約在同一格 */, `${map}：${near}/${all} 人秒疊到`);
  }
});

void test('時刻 → 劇本：只看伺服器時刻，一秒就是一秒；下雨那一份走得快一點；不下雨的城只有一份', () => {
  for (const { map, town } of cities) { const { T } = town; for (let k = 0; k < 500; k++) { const t = when(0) + k * 777777; assert.equal((scriptTime(T, t + 1000) - scriptTime(T, t) + T) % T, 1000); } assert.equal(T, GAME_DAY, `${map} 一圈＝遊戲一天`); if (!town.rainy) continue; const a = town.rainy[0]; town.distance(a, 0, 0, 0); assert.equal(town.line(a, a.trips[0]).ms, Math.round(town.data.cast[a.p].ms * PACE.wet)); a.trips = null; }
  assert.equal(cities.find(v => v.map === 'morocc').town.rainy, null, '夢羅克不下雨');
});

void test('聊天：同一刻每支手機同一句；一問一答、面向對方；抵達點附近的團二十分鐘內會換人', () => {
  for (const { town, config } of cities) {
    const m = [[3, 10, 10, 98, 9000, 9000], [7, 12, 10, 99, 9000, 9000]]; // 兩位都不是彩蛋裡的人：這裡只看平常的一問一答
    let talks = 0;
    for (let s = 0; s < 200; s++) { const t = town.slotAt(5, s + 9e8), L = town.chat(5, t, m, false, false); assert.deepEqual(town.chat(5, t, m, false, false), L); const emo = L.filter(v => v.emo !== undefined && v.look); if (emo.length === 2) { talks++; assert.notEqual(emo[0].who, emo[1].who); assert.ok(emo[1].wait > emo[0].wait); assert.deepEqual(emo[0].look, m.find(v => v[0] === emo[1].who).slice(1, 3)); } }
    assert.ok(talks > 100, `${talks} 次對話`); assert.deepEqual(town.chat(5, town.slotAt(5, 9e8), [], false, false), []);
    const crews = new Map(), o = {}; for (let t = 0; t < 1200000; t += 5000) { const now = new Map(); for (const a of town.agents) { if (town.distance(a, town.time(when(12) + t), ...config.arrival, 20)[0] > 20) continue; town.where(a, town.time(when(12) + t), o); if (o.on && !o.go) { const n = town.seats[o.seat][2]; now.set(n, [...(now.get(n) ?? []), a.i]); } } for (const [n, v] of now) { if (!crews.has(n)) crews.set(n, new Set()); crews.get(n).add(v.toSorted().join()); } }
    if (!config.locals) assert.ok([...crews.values()].some(v => v.size > 1), '抵達點附近沒什麼人換位子');
  }
});

void test('彩蛋：資料裡每一種，抽中的日子、時段、人都對的時候演得出來，不對的時候不演', () => {
  for (const { town, data } of cities) for (const e of data.eggs) {
    const crew = [[1, 5, 5, e.who[0], e.leaving ? 4000 : 20000, 9000], [2, 7, 5, e.with ?? data.cast.findIndex((_, i) => !e.who.includes(i)), 20000, 9000]], n = e.at ?? 3, mine = e.duel ? [10, 11, 12] : [e.say[0][1]]; let hit = 0, wrong = 0;
    for (let s = 0; s < 40000 && !hit; s += 1) { const t = town.slotAt(n, Math.floor(when(e.hours[0] + 0.3, DAY + s % 60) / 4000) + Math.floor(s / 60)), L = town.chat(n, t, crew, true, false); if (L.length >= (e.duel ? 4 : e.say.length) && L[0].wait === (e.duel ? 0 : e.say[0][0]) && mine.includes(L[0].emo) && L[0].who === 1) hit++; }
    for (let s = 0; s < 500; s++) { const L = town.chat(n, town.slotAt(n, s + 9e8), crew.map(v => v.with(3, -1)), true, false); if (e.duel && L.length === 4) wrong++; }
    assert.ok(hit > 0, `第 ${e.id} 種演不出來`); assert.equal(wrong, 0);
  }
  const { town } = cities[0], crowd = Array.from({ length: 9 }, (_, i) => [i, i, 5, 0, 9000, 9000]); assert.ok(town.chat(3, town.slotAt(3, 9e8), crowd, false, true).every(v => v.look[1] > 5), '放煙火時抬頭');
});

void test('走路：起步停步加減速、落點準；轉身一次 45 度、走近的那一邊', () => {
  assert.equal(gone(5, 400, 0), 0); assert.equal(gone(5, 400, lasts(5, 400)), 5); let was = 0; for (let u = 0; u <= lasts(5, 400); u += 20) { const s = gone(5, 400, u); assert.ok(s >= was && s - was <= 20 / 400 + 1e-9); was = s; }
  assert.equal(spin(0, 7, 0), 7); assert.equal(spin(0, 3, 0), 1); assert.equal(spin(0, 3, WALK.spin), 2); assert.equal(spin(0, 5, 0), 7);
});

void test('排劇本的程式：一塊小空地、兩扇門，排完人人頭尾相接、不疊在一起、一定要赴的約都到；讀回來和排的一樣', { timeout: 60000 }, () => {
  const W = 72, ok = (x, y) => x > 0 && y > 0 && x < W - 1 && y < W - 1, seats = [], nodes = []; for (let y = 8; y < W; y += 11) for (let x = 8; x < W; x += 11) { nodes.push({ k: 'sight', d: 0 }); seats.push([x, y, nodes.length - 1]); } for (const [x, y] of [[4, 30], [66, 36], [36, 4]]) { nodes.push({ k: 'door', d: 0, in: [0, 1] }); seats.push([x, y, nodes.length - 1]); }
  const N = 6, T = 3600000, door = seats.length - 1, cast = Array.from({ length: N }, (_, i) => ({ ms: 380 + i * 20, gait: 8, beat: 5, kind: 'stroll' })), anchors = [{ who: 2, s: 24, t0: 1500000, early: 15000, stay: 40000, meet: 0 }, { who: 3, s: 25, t0: 1500000, early: 15000, stay: 40000, meet: 0 }];
  const make = () => writeScript({ seats, nodes, cast, ok, cost: (x, y) => (ok(x, y) ? 1 : 0), box: [0, 0, W, W], T, homes: cast.map((_, k) => door - k % 3), anchors, seed: 3 }), made = make(); assert.equal(made.agents.length, N); assert.ok(made.agents.every(a => a.trips.length > 15 && a.trips.at(-1).to === a.home));
  const bytes = pack(made.agents, seats); assert.deepEqual(pack(make().agents, seats), bytes, '同一份設定排出同一份劇本');
  const town = createTown({ map: 'g8l_hub', T, nodes, seats, cast, still: [], eggs: [], script: Buffer.from(bytes).toString('base64') }), P = town.agents.map(() => ({}));
  for (let u = 0; u < T; u += 250) { town.agents.forEach((a, i) => town.where(a, u, P[i])); for (let a = 0; a < N; a++) for (let b = 0; b < a; b++) if (P[a].on && P[b].on) assert.ok(far(P[a].x, P[a].y, P[b].x, P[b].y) > 0.6, `${u} ${a} ${b}`); if (made.meets && u === 1515000) assert.ok([2, 3].every(k => P[k].on && !P[k].go), '約好的兩位都到了'); }
});

function actOf(rows) {
  const parts = [Buffer.from('AC'), Buffer.from([5, 2]), Buffer.alloc(2), Buffer.alloc(10)]; parts[2].writeUInt16LE(rows.length * 8);
  for (const pictures of rows) for (let d = 0; d < 8; d++) { const n = Buffer.alloc(4); n.writeUInt32LE(pictures.length); parts.push(n); for (const p of pictures) { const f = Buffer.alloc(32 + 4 + 16 + 4 + 8 + 4 + 4 + 8 + 4 + 4); f.writeUInt32LE(1, 32); f.writeInt32LE(p + d * 100, 44); f.writeFloatLE(1, 56); f.writeFloatLE(1, 60); f.writeInt32LE(-1, 80); parts.push(f); } }
  const tail = Buffer.alloc(4 + rows.length * 32); for (let k = 0; k < rows.length * 8; k++) tail.writeFloatLE(4, 4 + k * 4); parts.push(tail); return Buffer.concat(parts);
}
void test('沒有真正走路圖的不准走：每個方向至少 3 張不同的圖，而且不是站立那一組（原廠卡普拉第 1 段只是重複站姿）', () => {
  const judge = rows => canWalk(readAct(actOf(rows)));
  assert.equal(judge([[0], [1, 2, 3, 4]]), true, '真的會走');
  assert.equal(judge([[0, 1, 2], [0, 1, 2, 1]]), false, '卡普拉：走路段＝站立那幾張');
  assert.equal(judge([[0], [1, 2, 1, 2]]), false, '只有兩張輪流');
  assert.equal(judge([[0, 1, 2]]), false, '沒有第 1 段');
  assert.equal(canWalk(null), false, '沒有圖');
});

void test('手機量測頁 ?ab=life：五級走動人數一行結果、一句話；變熱看得出來', () => {
  const take = ms => ({ ms: [ms, ms], main: [ms / 4, ms / 4] }), run = hot => ({ version: 'abcd1234', px: '1170x2097', ...judge(Object.fromEntries(WALKERS.map((n, k) => [`life-${n}`, [take(8 + n / 10), take((8 + n / 10) * (k ? 1 : hot))]]))) }), r = run(1);
  assert.deepEqual(WALKERS, [0, 3, 6, 12, 20]); assert.deepEqual(decode(encode(r)), r); assert.equal(r.rows.length, 5); assert.equal(sentence(r), '走動的人：20 位全在走比全站著，每格多 2 毫秒（8 → 10），其中主程式多 0.5 毫秒（2 → 2.5）'); assert.equal(isHot(r), false); assert.equal(isHot(run(1.5)), true);
});

void test('不踩水：沒有人停在水裡，走過水格的時間不到千分之三（碼頭的木板也標成水）', { timeout: 120000 }, () => {
  for (const { map, data, town } of cities.filter(v => !v.config.wade)) {
    const wet = readCells(map, TYPE.WATER), o = {}; assert.deepEqual(data.seats.filter(([x, y]) => wet(x, y)), [], `${map} 停在水裡`); let all = 0, bad = 0;
    for (let t = 0; t < GAME_DAY; t += 1000) for (const lap of town.agents) { const ms = GAME_EPOCH + 4000 * GAME_DAY + t, a = town.now(lap, ms); if (!a || !town.where(a, town.time(ms), o).on) continue; all++; if (wet(Math.floor(o.x + 0.5), Math.floor(o.y + 0.5))) bad++; }
    assert.ok(bad <= all * 0.003, `${map}：${bad}/${all}`);
  }
});

void test('一到城裡常看得到人：每座城的抵達點，平均四成以上的時間直式畫面裡有居民；最冷清的那一成十分鐘也不是空的（和上線檢查同一種算法）', { timeout: 120000 }, () => {
  for (const { map, town, config } of cities) { const L = [0, 3, 6, 9, 12].flatMap(d => presence(town, ...config.arrival, GAME_EPOCH + (4000 + d) * GAME_DAY)).toSorted((a, b) => a - b), mean = L.reduce((a, b) => a + b, 0) / L.length; assert.ok(mean >= 0.4, `${map} 平均 ${(mean * 100).toFixed(0)}%`); assert.ok(L[6] >= 0.1, `${map} 最冷清的一成 ${(L[6] * 100).toFixed(0)}%`); }
});
