// G8L-211 會生活的城鎮：劇本與走路的規則（odin-town-path.mjs、odin-town-plan.mjs、scripts/lib/town-script.mjs、每座城的資料）。純算式、自己的時鐘：不開瀏覽器、不看牆上時間。
// 驗收照使用者 12/25 的標準：玩家聚集的地方（主場）什麼時段都有人在走，而且畫面上的總人數不比不走動時多。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { GAME_DAY, GAME_EPOCH, boundary } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { VERSION, lifeUrl } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { WALK, far, gone, lasts, spin } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { createTown, scriptTime } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { createTravel } from '../ops/ro-stack/dashboard/odin-town-travel.mjs';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';
import { WALKERS, decode, encode, isHot, judge, sentence } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';
import { OUT, PEOPLE, PLAN, TOWNS, TRAVEL, canGo, canWalk, goneFrom, isHim, mainsOf, npcsOf, outOf, peopleOf, planText, readAct, readCells, rota, sourceOf } from './gen-town-life.mjs';
import { encode as pack, inPhone, inWide, writeScript } from './lib/town-script.mjs';

const HOUR = GAME_DAY / 24, DAY = 4000, when = (h, day = DAY) => GAME_EPOCH + day * GAME_DAY + h * HOUR;
const cities = TOWNS.map(map => { const data = JSON.parse(readFileSync(outOf(map), 'utf8')); return { map, data, town: createTown(data), config: JSON.parse(readFileSync(join(import.meta.dirname, 'town-life', `${map}.json`), 'utf8')) }; });
// 站著不動的人：Native 站在這座城的，扣掉會走的、扣掉搬去別座城的（手機把他收起來）
const him = (c, r) => (c.local ? isHim(c, r) : c.id === r[0]); // 名單上的人認外觀編號；那座城自己的路人（local）同款站好幾個，還要認位置
const rest = ({ map, data }) => npcsOf(map).filter(r => !data.cast.some(c => him(c, r)) && !(data.gone ?? []).some(g => g[0] === r[0]));
// 直式手機站在 (x, y)：每 step 毫秒看一次鏡頭裡幾位在走 → { share 有人走的比例, gap 最長空窗（毫秒）, mean }
function watch(town, [x, y], from, secs, step = 500) {
  const away = new Set(town.data.travel?.who.map(r => r.p)), near = town.agents.filter(a => away.has(a.p) || town.distance(a, 0, x, y, 12)[0] <= 12 || (a.box[0] <= x + 12 && a.box[2] >= x - 12 && a.box[1] <= y + 14 && a.box[3] >= y - 14)), out = {}; let have = 0, gap = 0, worst = 0, sum = 0, n = 0;
  for (let t = from; t < from + secs * 1000; t += step, n++) { const u = town.time(t); let go = 0; for (const lap of near) { const a = town.now(lap, t); if (!a) continue; town.where(a, u, out); if (out.go && inPhone(out.x - x, out.y - y)) go++; } sum += go; if (go) { have++; gap = 0; } else worst = Math.max(worst, gap += step); }
  return { share: have / n, gap: worst, mean: sum / n };
}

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
    const door = (x, y) => (config.doors ?? []).some(([dx, dy]) => Math.abs(x - dx) < 4 && Math.abs(y - dy) < 4), a = {}, b = {}; let most = 0;
    for (const g of town.agents) { b.on = false; for (let u = 0; u <= town.T; u += 500) { town.where(g, u % town.T, a); if (!a.on) { b.on = false; continue; } if (!fine(a.x, a.y) && !door(a.x, a.y)) assert.fail(`${map} 第 ${g.i} 位走進牆或人身上：${a.x.toFixed(2)},${a.y.toFixed(2)}`); if (b.on) { const s = far(a.x, a.y, b.x, b.y); most = Math.max(most, s / (data.cast[g.p].hop ? 2.5 : 1)); } b.on = true; b.x = a.x; b.y = a.y; } g.trips = null; }
    assert.ok(most <= 1.7, `半秒最多走 ${most.toFixed(2)} 格`);
  }
});

void test('任何一刻：兩人不疊在一起；每位在城裡只有一個', { timeout: 120000 }, () => {
  for (const { data, town } of cities) { assert.deepEqual(town.agents.map(a => a.p).toSorted((a, b) => a - b), data.cast.map((_, k) => k)); for (let u = 0; u < town.T; u += 5300) {
    const cells = new Map(), o = {};
    for (const g of town.agents) {
      town.where(g, u, o); if (!o.on) continue; const c = (o.x >> 1) * 1000 + (o.y >> 1);
      if (o.a > 0.3) { for (const i of [-1000, 0, 1000]) for (const j of [-1, 0, 1]) for (const q of cells.get(c + i + j) ?? []) assert.ok(far(q[0], q[1], o.x, o.y) >= 0.65, `${u}：${q[2]} 和 ${g.i} 疊在一起`); if (!cells.has(c)) cells.set(c, []); cells.get(c).push([o.x, o.y, g.i]); }
    }
  } }
});

// r97 從 Native 拿掉的 14 位重複居民（手機上本來就不顯示）：「大家站著時」的人數仍照當初的站位算，上限不因名單變短而改變
const STOOD = { g8l_hub: [[19014, 188, 165], [19362, 212, 185], [19335, 215, 188], [19141, 181, 174], [19160, 192, 151], [19361, 180, 168], [19359, 179, 148], [19360, 180, 193], [19142, 223, 197], [19367, 185, 135], [19363, 191, 134], [19364, 236, 169], [19353, 237, 177], [19309, 259, 191]] };
void test('★使用者要的：主場早中晚夜都有人在走，最長空窗 10 秒；畫面上的總人數不比大家站著時多', { timeout: 120000 }, () => {
  for (const { map, town, config, data } of cities.filter(v => !v.config.places)) {
    const walkable = readCells(map), all = npcsOf(map), still = rest({ map, data }), spots = [], few = config.most !== undefined; for (const [id] of STOOD[map] ?? []) assert.ok(!all.some(r => r[0] === id), `${id} 又回到名單上，會算兩次`); for (const [mx, my, R] of mainsOf(config)) for (let y = my - R; y <= my + R; y += 3) for (let x = mx - R; x <= mx + R; x += 3) if (walkable(x, y) && far(x, y, mx, my) <= R) spots.push([x, y]);
    let share = 0; for (const [k, p] of spots.entries()) share += watch(town, p, when([7, 12, 19, 1][k % 4]), 120).share; assert.ok((few && data.travel) || share / spots.length >= (few ? 0.65 : 0.8), `${map} 主場平均 ${(share / spots.length * 100).toFixed(0)}%`); // 人少的城有人輪流出門：下面整圈精算
    // 不到標準（八成時間有人走、空窗 10 秒內；人少的城＝設定有寫 most：四成、60 秒）的地點：整圈每一秒都看，出門旅行的每一種「誰不在」都算，取最差的那一種
    const S = town.T / 1000, who = data.travel?.who ?? [], o = {}, seen = spots.map(() => Array.from({ length: S }, () => [])); for (const a of town.agents) for (let k = 0; k < S; k++) { town.where(a, k * 1000, o); if (o.on && o.go) for (const [i, [x, y]] of spots.entries()) if (inPhone(o.x - x, o.y - y)) seen[i][k].push(a.p); }
    const crowd = new Uint8Array(spots.length * S); for (const a of town.agents) for (let k = 0; k < S; k++) { town.where(a, k * 1000, o); if (o.on) for (const [i, [x, y]] of spots.entries()) if (inPhone(o.x - x, o.y - y)) crowd[i * S + k]++; }
    assert.ok(crowd.reduce((a, b) => Math.max(a, b), 0) <= 9, `${map} 主場直式畫面同時 ${crowd.reduce((a, b) => Math.max(a, b), 0)} 位會走的居民`); // 全部城共用的上限（12/25 量的：約多 0.2 毫秒一格）
    let most = 0, walked = 0; const home = (r, m, D = r.cycle) => r.stays.some(([a, b]) => (m % D - a + D) % D < (b - a + D) % D), gone = new Set(Array.from({ length: 1440 }, (_, m) => who.filter(r => !home(r, m)).map(r => r.p).join())); // 一圈都在一天之內
    for (const key of gone) { const X = new Set(key === '' ? [] : key.split(',').map(Number)); let poor = 0; for (const list of seen) { let have = 0, run = 0, gap = 0; for (let k = 0; k < S * 2; k++) if (list[k % S].some(p => !X.has(p))) { run = 0; if (k < S) have++; } else gap = Math.max(gap, ++run); if (have < S * (few ? 0.4 : 0.8) || gap > (few ? 60 : 10)) poor++; walked += have / S / spots.length / gone.size; } most = Math.max(most, poor); }
    assert.ok((!data.travel || gone.size > 4) && most <= spots.length * 0.25, `${map} 不到標準的 ${most}/${spots.length}`); if (few && data.travel) assert.ok(walked >= 0.615, `${map} 有人走的時間 ${(walked * 100).toFixed(1)}%`); // 中控 12/26：錯開版守 62%，達不到就 2 位外出（整圈 61.7%）
    if (few) { // 中控 12/25 定的上限：橫放平均最多 most 位、直式最多 3 位（含站著的），照真的一天有人來有人走算
      let wide = 0, tall = 0, n = 0; for (let t = when(0, 4008); t < when(0, 4020); t += 97000, n++) { const L = still.map(r => [r[1], r[2]]); for (const lap of town.agents) { const a = town.now(lap, t); if (a && town.where(a, town.time(t), o).on) L.push([o.x, o.y]); } for (const [x, y] of spots) for (const [i, j] of L) { if (inWide(i - x, j - y)) wide++; if (inPhone(i - x, j - y)) tall++; } }
      assert.ok(wide / n / spots.length <= config.most && tall / n / spots.length <= 3, `${map} 橫放 ${(wide / n / spots.length).toFixed(1)} 位、直式 ${(tall / n / spots.length).toFixed(1)} 位`); continue;
    }
    for (const [name, sees] of Object.entries({ '場上 14 格': (dx, dy) => Math.abs(dx) <= 14 && Math.abs(dy) <= 14, 橫放的鏡頭: inWide })) {
      let was = 0, now = 0; for (const [x, y] of spots) { was += all.concat(STOOD[map] ?? []).filter(r => sees(r[1] - x, r[2] - y)).length; now += still.filter(r => sees(r[1] - x, r[2] - y)).length; }
      const day = [when(0, 4008), when(0, 4020)], n = 500; for (let k = 0; k < n; k++) { const t = day[0] + (day[1] - day[0]) * k / n; for (const lap of town.agents) { const a = town.now(lap, t); if (a && town.where(a, town.time(t), o).on) for (const [x, y] of spots) if (sees(o.x - x, o.y - y)) now += 1 / n; } } // 照真的一天：出門旅行的不算
      assert.ok(now <= was * 1.02, `${map} ${name}：原本平均 ${(was / spots.length).toFixed(1)} 位，現在 ${(now / spots.length).toFixed(1)} 位`);
    }
  }
});

// ---- 只有自己人的城（設定有 places）：住在那裡的原廠路人走遍自己的城，會去落點和各處地標，再回自己原本站的地方休息；永遠不出城
// 一座城的毛病（沒有就是空的）。中控 12/25 定的標準：玩家落點的直式畫面裡七成時間至少一位居民，同時最多四位。回家＝離原本站的地方 8 格內（艾爾帕蘭有一位貼牆站，最近能停的位子差 7 格）
function faults({ map, data, town, config }) {
  const bad = [], still = rest({ map, data }), S = town.T / 500, o = {}, doors = config.doors ?? [], tracks = town.agents.map(a => Array.from({ length: S }, (_, k) => { town.where(a, k * 500, o); return o.on ? [o.x, o.y, o.go, o.seat] : null; }));
  if (data.travel || data.cast.some(c => !c.local)) bad.push('有外地人'); if (data.cast.length !== config.locals.length) bad.push('有人沒排進去'); if (data.cast.length < 1 || data.cast.length > 6) bad.push('一座城 1～6 位');
  for (const [i, track] of tracks.entries()) {
    const { id, at } = data.cast[town.agents[i].p], places = new Set(); let run = 0, long = 0, go = 0, home = 0;
    for (let k = 0; k < S * 2; k++) { const v = track[k % S]; run = v && v[2] ? 0 : run + 0.5; long = Math.max(long, run); if (!v || k >= S) continue; if (v[2]) go++; else { places.add(town.seats[v[3]][2]); if (far(v[0], v[1], ...at) < 8) home++; } if (!v[2] && doors.some(([x, y, ix, iy]) => far(v[0], v[1], x - ix * 2, y - iy * 2) > 0.1 && far(v[0], v[1], x, y) < 1.5)) bad.push(`${id} 停在門口`); }
    if (long > 90) bad.push(`${id} 站著 ${long} 秒不動`); if (home < 40) bad.push(`${id} 不回家休息`); if (go < S * 0.2 || places.size < 4) bad.push(`${id} 只去 ${places.size} 處`);
    if (track.some(v => v && !v[2] && still.some(r => far(v[0], v[1], r[1], r[2]) < 1.2))) bad.push(`${id} 擋在別的 NPC 身上`);
  }
  let seen = 0, crowd = 0; for (let k = 0; k < S; k++) { const n = tracks.filter(t => t[k] && inPhone(t[k][0] - config.arrival[0], t[k][1] - config.arrival[1])).length; if (n) seen++; crowd = Math.max(crowd, n); }
  if (seen < S * 0.7) bad.push(`落點只有 ${(seen / S * 100).toFixed(0)}% 的時間看得到居民`); if (crowd > 4) bad.push(`落點同時 ${crowd} 位`);
  return [...new Set(bad)];
}
void test('★只有自己人的城：一到就看得到居民、不擠；每位走遍全城、會回家休息、不擋門口和別的 NPC；故意改壞看得出來', { timeout: 120000 }, () => {
  const own = cities.filter(v => v.config.places); assert.deepEqual(own.flatMap(v => faults(v).map(m => `${v.map} ${m}`)), []);
  const v = own[0], broken = (change, word) => assert.ok(faults({ ...v, ...change }).some(m => m.includes(word)), word), lazy = { ...v.data, script: Buffer.from(pack(v.town.agents.map(a => ({ who: a.p, home: a.home, phase: 0, trips: [] })), v.town.seats)).toString('base64') };
  broken({ data: lazy, town: createTown(lazy) }, '不動'); broken({ data: lazy, town: createTown(lazy) }, '看得到居民'); broken({ config: { ...v.config, arrival: v.config.arrival.map(n => n + 400) } }, '看得到居民'); broken({ town: { ...v.town, agents: Array(5).fill(v.town.agents).flat() } }, '同時');
  broken({ data: { ...v.data, cast: v.data.cast.map(c => ({ ...c, at: [c.at[0] + 60, c.at[1]] })) } }, '不回家');
});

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
      const a = town.now(lap, t), k = `${id} ${t}`; if (!row) { assert.equal(a, lap); break; } if (a !== was) turns++; was = a; if (!a) continue;
      assert.ok(!where.has(k), `${id} 同時在 ${where.get(k)} 和 ${map}`); where.set(k, map);
      const m = (t - GAME_EPOCH) / MIN % D, mine = row.stays.filter(v => v[0] === map); assert.ok(mine.some(([, x, y]) => (m - x + D) % D <= (y - x + D) % D + LATE), `${id} 第 ${m.toFixed(1)} 分鐘還在 ${map}`);
    }
    if (row) assert.ok(turns >= 3, `${id} 沒有離開又回來`);
  }
});

void test('★不同時間打開的手機答案一樣：換時段前後一分鐘每 0.5 秒比一次，位置完全相同；換手的那一刻沒有人跳一下，只在路口離開、出現', { timeout: 120000 }, () => {
  for (const { data, town, config } of cities) {
    const road = q => assert.ok(config.gates.some(([x, y]) => far(x, y, ...q) <= 6), `在 ${q} 憑空出現或消失，不在路口`);
    const o = {}, p = {}; let checked = 0, step = 0;
    for (const lap of town.agents) {
      const row = data.travel?.who.find(r => r.p === lap.p); if (!row) continue; const from = when(3), C = row.cycle * MIN, turns = []; let was = town.now(lap, from); for (let t = from; t < from + C; t += 1000) { const a = town.now(lap, t); if (a !== was) turns.push(t); was = a; }
      for (const t0 of turns) {
        const late = createTown(data), other = late.agents[lap.i]; let last = null, gone = false; // 這支手機剛好在這時候才打開
        for (let t = t0 - MIN; t <= t0 + MIN; t += 500) {
          const a = town.now(lap, t), b = late.now(other, t); assert.equal(a === null, b === null); if (!a) { if (last) road(last); last = null; gone = true; continue; }
          assert.equal(a.phase, b.phase); town.where(a, town.time(t), o); late.where(b, late.time(t), p); assert.deepEqual([o.on, o.x, o.y, o.d, o.go], [p.on, p.x, p.y, p.d, p.go]); checked++;
          if (last && o.on) { const s = far(o.x, o.y, ...last); step = Math.max(step, s); } if (o.on) { if (gone) road([o.x, o.y]); gone = false; } else if (last && a !== lap) { road(last); gone = true; } last = o.on ? [o.x, o.y] : null;
        }
      }
    }
    if (data.travel) { assert.ok(checked > 5000, `${checked} 次`); assert.ok(step <= 2.3, `半秒走了 ${step.toFixed(2)} 格`); }
  }
});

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
  for (const { map, town, data } of cities) for (const lap of town.agents) { const { id, local } = data.cast[lap.p]; if (local) continue; for (let t = from; t < from + 1440 * MIN; t += 3 * MIN) { const v = travel.at(id, t), here = town.now(lap, t) !== null; if (v.city === map && t - (v.since ?? 0) > LATE * MIN) assert.ok(here, `${id} 該在 ${map}`); if (here && v.city !== map) assert.ok(v.city === null && t - v.leaves <= LATE * MIN, `${id} 不該在 ${map}`); if (travel.away(id, t)) for (let k = 0; k <= 10; k += 5) assert.equal(town.now(lap, t + k * MIN), null, `${id} 在外面，${map} 卻看得到`); } }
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

void test('出城、進城的人也不穿人、不走進牆', { timeout: 120000 }, () => {
  for (const { map, data, town, config } of cities) {
    const P = town.agents.map(() => ({})), walkable = readCells(map); let seen = 0;
    for (let t = when(0, 4008); t < when(24, 4019); t += 700) {
      if (!town.agents.some(lap => { const a = town.now(lap, t); return a && a !== lap; })) continue;
      const moving = town.agents.flatMap((lap, i) => { const a = town.now(lap, t); P[i].on = false; if (a) town.where(a, town.time(t), P[i]); return a && a !== lap && P[i].on ? [i] : []; });
      for (const i of moving) { seen++; const q = P[i]; if (q.a > 0.99) assert.ok([-0.2, 0, 0.2].some(e => [-0.2, 0, 0.2].some(f => walkable(Math.floor(q.x + 0.5 + e), Math.floor(q.y + 0.5 + f)))) || (config.gates ?? []).some(([x, y]) => far(x, y, q.x, q.y) < 5), `${map} 走進牆 ${q.x},${q.y}`); for (const [j, r] of P.entries()) if (j !== i && r.on) assert.ok(far(q.x, q.y, r.x, r.y) >= 0.6, `${data.cast[town.agents[i].p].id} 穿過 ${data.cast[town.agents[j].p].id}`); }
    }
    if (data.travel) assert.ok(seen > 500, `${seen}`);
  }
});

void test('時刻 → 劇本：只看伺服器時刻，任何時候開始算都一樣；下雨走快、夜裡走慢，換天氣換日夜都不跳', () => {
  for (const { map, town: { T, rains } } of cities) {
    let slow = 9, fast = 0, wet = false; const from = when(0), day = 24;
    for (let t = from; t < from + day * GAME_DAY; t += 10000) { wet ||= rains(t); const a = scriptTime(map, T, t), b = scriptTime(map, T, t + 1000), rate = ((b - a + T * 1.5) % T - T / 2) / 1000; slow = Math.min(slow, rate); fast = Math.max(fast, rate); assert.ok(rate > 0.7 && rate < 1.6, `${t} 一秒走了 ${rate.toFixed(2)} 秒`); }
    assert.equal(wet, map !== 'morocc', `${map} 會不會下雨`); assert.ok(slow < 0.95 && (!wet || fast > 1.1), `夜裡 ${slow.toFixed(2)} 倍、雨天 ${fast.toFixed(2)} 倍`);
    for (let k = 0; k < 40; k++) { const e = boundary(9000 + k), d = (scriptTime(map, T, e + 1) - scriptTime(map, T, e - 1) + T * 1.5) % T - T / 2; assert.ok(Math.abs(d) < 10, '換天氣那一刻接得上'); }
  }
});

void test('聊天：同一刻每支手機同一句；一問一答、面向對方；抵達點附近的團兩分鐘內會換人', () => {
  for (const { town, config } of cities) {
    const m = [[3, 10, 10, 98, 9000, 9000], [7, 12, 10, 99, 9000, 9000]]; // 兩位都不是彩蛋裡的人：這裡只看平常的一問一答
    let talks = 0;
    for (let s = 0; s < 200; s++) { const t = town.slotAt(5, s + 9e8), L = town.chat(5, t, m, false, false); assert.deepEqual(town.chat(5, t, m, false, false), L); const emo = L.filter(v => v.emo !== undefined && v.look); if (emo.length === 2) { talks++; assert.notEqual(emo[0].who, emo[1].who); assert.ok(emo[1].wait > emo[0].wait); assert.deepEqual(emo[0].look, m.find(v => v[0] === emo[1].who).slice(1, 3)); } }
    assert.ok(talks > 100, `${talks} 次對話`); assert.deepEqual(town.chat(5, town.slotAt(5, 9e8), [], false, false), []);
    const crews = new Map(), o = {}; for (let t = 0; t < 120000; t += 2000) { const now = new Map(); for (const a of town.agents) { if (town.distance(a, town.time(when(12) + t), ...config.arrival, 20)[0] > 20) continue; town.where(a, town.time(when(12) + t), o); if (o.on && !o.go) { const n = town.seats[o.seat][2]; now.set(n, [...(now.get(n) ?? []), a.i]); } } for (const [n, v] of now) { if (!crews.has(n)) crews.set(n, new Set()); crews.get(n).add(v.toSorted().join()); } }
    if (!config.locals) assert.ok([...crews.values()].filter(v => v.size > 1).length >= (config.most ? 2 : 5), '抵達點附近沒什麼人換位子');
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

void test('排劇本的程式：一塊小空地，排完人人頭尾相接、不疊在一起、隨時有人走；讀回來和排的一樣', { timeout: 60000 }, () => {
  const W = 36, ok = (x, y) => x > 0 && y > 0 && x < W - 1 && y < W - 1, seats = [], nodes = []; for (let y = 4; y < W; y += 6) for (let x = 4; x < W; x += 6) { nodes.push({ d: 0 }); seats.push([x, y, nodes.length - 1]); }
  const cast = Array.from({ length: 24 }, (_, i) => ({ ms: 380 + i * 8, gait: 8, beat: 5, kind: 'stroll' })), spots = []; for (let y = 1; y < W; y += 3) for (let x = 1; x < W; x += 3) spots.push([x, y, 1]);
  const make = () => writeScript({ seats, nodes, cast, ok, cost: (x, y) => (ok(x, y) ? 1 : 0), spots, box: [0, 0, W, W], T: 120000, homes: cast.map((_, k) => k), main: [[18, 18, 20]], seed: 3, rounds: 1, tries: 3 }), made = make(); assert.ok(made.agents.length >= 18, `${made.agents.length} 位`); assert.ok(made.cover.some > 0.6, `看得到人 ${made.cover.some}`);
  const bytes = pack(made.agents, seats); assert.deepEqual(pack(make().agents, seats), bytes, '同一份設定排出同一份劇本');
  const town = createTown({ map: 'g8l_hub', T: 120000, nodes, seats, cast, still: [], eggs: [], script: Buffer.from(bytes).toString('base64') }), P = town.agents.map(() => ({})); assert.equal(town.agents.length, made.agents.length);
  for (let u = 0; u < 120000; u += 250) { town.agents.forEach((a, i) => town.where(a, u, P[i])); for (let a = 0; a < P.length; a++) for (let b = 0; b < a; b++) assert.ok(far(P[a].x, P[a].y, P[b].x, P[b].y) > 0.6, `${u} ${a} ${b}`); }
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
