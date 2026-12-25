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
import { WALKERS, decode, encode, isHot, judge, sentence } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';
import { PEOPLE, TOWNS, canWalk, npcsOf, outOf, readAct, readCells, sourceOf } from './gen-town-life.mjs';
import { encode as pack, inPhone, writeScript } from './lib/town-script.mjs';

const HOUR = GAME_DAY / 24, DAY = 4000, when = (h, day = DAY) => GAME_EPOCH + day * GAME_DAY + h * HOUR;
const cities = TOWNS.map(map => { const data = JSON.parse(readFileSync(outOf(map), 'utf8')); return { map, data, town: createTown(data), config: JSON.parse(readFileSync(join(import.meta.dirname, 'town-life', `${map}.json`), 'utf8')) }; });
// 直式手機站在 (x, y)：每 step 毫秒看一次鏡頭裡幾位在走 → { share 有人走的比例, gap 最長空窗（毫秒）, mean }
function watch(town, [x, y], from, secs, step = 500) {
  const near = town.agents.filter(a => town.distance(a, 0, x, y, 12)[0] <= 12 || (a.box[0] <= x + 12 && a.box[2] >= x - 12 && a.box[1] <= y + 14 && a.box[3] >= y - 14)), out = {}; let have = 0, gap = 0, worst = 0, sum = 0, n = 0;
  for (let t = from; t < from + secs * 1000; t += step, n++) { const u = town.time(t); let go = 0; for (const a of near) { town.where(a, u, out); if (out.go && inPhone(out.x - x, out.y - y)) go++; } sum += go; if (go) { have++; gap = 0; } else worst = Math.max(worst, gap += step); }
  return { share: have / n, gap: worst, mean: sum / n };
}

void test('資料檔是照現在的設定、名單、地圖、NPC 位置產的；網址帶內容雜湊，換資料就換網址', () => {
  assert.deepEqual(Object.keys(VERSION).toSorted(), TOWNS.toSorted(), '有劇本的城＝有設定的城');
  for (const { map, data } of cities) { assert.equal(data.from, sourceOf(map), `${map} 過期了：node scripts/gen-town-life.mjs --write ${map}`); assert.match(lifeUrl(map), new RegExp(`/ro/data/town-life/${map}\\.json\\?v=[0-9a-f]{12}$`)); }
});

void test('名單以人為單位：每位只出現在標了可以去的城；原位沒搬過；每位都有走路圖的資料', () => {
  assert.equal(new Set(PEOPLE.map(p => p.id)).size, PEOPLE.length); assert.equal(new Set(PEOPLE.map(p => p.walk)).size, PEOPLE.length);
  for (const { map, data } of cities) {
    const may = PEOPLE.filter(p => p.towns.includes(map)).map(p => p.id); assert.deepEqual(data.cast.map(c => c.id), may.filter(id => data.cast.some(c => c.id === id))); assert.ok(data.cast.length >= may.length * 0.9, `${may.length} 位只排進 ${data.cast.length} 位`);
    for (const c of data.cast) { assert.ok(c.ms >= 320 && c.ms <= 680 && c.spr > 0 && c.gait > 0 && c.beat > 0, String(c.id)); assert.ok(npcsOf(map).some(r => r[0] === c.id && r[1] === c.at[0] && r[2] === c.at[1])); }
    for (const [cls, x, y] of data.still) assert.ok(npcsOf(map).some(r => r[0] === cls && r[1] === x && r[2] === y) && !data.cast.some(c => c.id === cls), '站著不動的人不在會走的名單裡');
  }
});

void test('整圈走一遍：不瞬移、頭尾接得上、走過的每一點都站得住（進出門那一步除外）', { timeout: 120000 }, () => {
  for (const { map, data, town, config } of cities) {
    const walkable = readCells(map), shut = new Set(data.still.concat(npcsOf(map).filter(r => !data.cast.some(c => c.id === r[0]))).flatMap(([, x, y]) => [-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => (y + b) * 1000 + x + a))));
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

void test('★使用者要的：主場早中晚夜都有人在走，最長空窗 10 秒；畫面上的總人數不比大家站著時多', { timeout: 120000 }, () => {
  for (const { map, town, config: { main: [mx, my, R] }, data } of cities) {
    const walkable = readCells(map), all = npcsOf(map), rest = all.filter(r => !data.cast.some(c => c.id === r[0])), spots = []; for (let y = my - R; y <= my + R; y += 3) for (let x = mx - R; x <= mx + R; x += 3) if (walkable(x, y) && far(x, y, mx, my) <= R) spots.push([x, y]);
    let share = 0, poor = 0; for (const [k, p] of spots.entries()) { const w = watch(town, p, when([7, 12, 19, 1][k % 4]), 120); share += w.share; if (w.share < 0.8 || w.gap > 10000) poor++; }
    assert.ok(share / spots.length >= 0.8 && poor <= spots.length * 0.25, `${map} 主場平均 ${(share / spots.length * 100).toFixed(0)}%、不到標準的 ${poor}/${spots.length}`);
    for (const [name, sees] of Object.entries({ '場上 14 格': (dx, dy) => Math.abs(dx) <= 14 && Math.abs(dy) <= 14, 橫放的鏡頭: (dx, dy) => dy <= 11 && dy >= -9 && Math.abs(dx) <= 17.8 + 0.18 * dy })) {
      let was = 0, now = 0; const o = {}; for (const [x, y] of spots) { was += all.filter(r => sees(r[1] - x, r[2] - y)).length; now += rest.filter(r => sees(r[1] - x, r[2] - y)).length; }
      for (let u = 0; u < town.T; u += 10000) for (const a of town.agents) { town.where(a, u, o); if (o.on) for (const [x, y] of spots) if (sees(o.x - x, o.y - y)) now += 10000 / town.T; }
      assert.ok(now <= was * 1.02, `${map} ${name}：原本平均 ${(was / spots.length).toFixed(1)} 位，現在 ${(now / spots.length).toFixed(1)} 位`);
    }
  }
});

void test('時刻 → 劇本：只看伺服器時刻，任何時候開始算都一樣；下雨走快、夜裡走慢，換天氣換日夜都不跳', () => {
  for (const { map, town: { T } } of cities) {
    let slow = 9, fast = 0; const from = when(0), day = 24;
    for (let t = from; t < from + day * GAME_DAY; t += 10000) { const a = scriptTime(map, T, t), b = scriptTime(map, T, t + 1000), rate = ((b - a + T * 1.5) % T - T / 2) / 1000; slow = Math.min(slow, rate); fast = Math.max(fast, rate); assert.ok(rate > 0.7 && rate < 1.6, `${t} 一秒走了 ${rate.toFixed(2)} 秒`); }
    assert.ok(slow < 0.95 && fast > 1.1, `夜裡 ${slow.toFixed(2)} 倍、雨天 ${fast.toFixed(2)} 倍`);
    for (let k = 0; k < 40; k++) { const e = boundary(9000 + k), d = (scriptTime(map, T, e + 1) - scriptTime(map, T, e - 1) + T * 1.5) % T - T / 2; assert.ok(Math.abs(d) < 10, '換天氣那一刻接得上'); }
  }
});

void test('聊天：同一刻每支手機同一句；一問一答、面向對方；抵達點附近的團兩分鐘內會換人', () => {
  for (const { town, config } of cities) {
    const m = [[3, 10, 10, 0, 9000, 9000], [7, 12, 10, 1, 9000, 9000]]; let talks = 0;
    for (let s = 0; s < 200; s++) { const t = town.slotAt(5, s + 9e8), L = town.chat(5, t, m, false, false); assert.deepEqual(town.chat(5, t, m, false, false), L); const emo = L.filter(v => v.emo !== undefined && v.look); if (emo.length === 2) { talks++; assert.notEqual(emo[0].who, emo[1].who); assert.ok(emo[1].wait > emo[0].wait); assert.deepEqual(emo[0].look, m.find(v => v[0] === emo[1].who).slice(1, 3)); } }
    assert.ok(talks > 100, `${talks} 次對話`); assert.deepEqual(town.chat(5, town.slotAt(5, 9e8), [], false, false), []);
    const crews = new Map(), o = {}; for (let t = 0; t < 120000; t += 2000) { const now = new Map(); for (const a of town.agents) { if (town.distance(a, town.time(when(12) + t), ...config.arrival, 20)[0] > 20) continue; town.where(a, town.time(when(12) + t), o); if (o.on && !o.go) { const n = town.seats[o.seat][2]; now.set(n, [...(now.get(n) ?? []), a.i]); } } for (const [n, v] of now) { if (!crews.has(n)) crews.set(n, new Set()); crews.get(n).add(v.toSorted().join()); } }
    assert.ok([...crews.values()].filter(v => v.size > 1).length >= 5, '至少 5 個地方換過人');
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
  const make = () => writeScript({ seats, nodes, cast, ok, cost: (x, y) => (ok(x, y) ? 1 : 0), spots, box: [0, 0, W, W], T: 120000, homes: cast.map((_, k) => k), main: [18, 18, 20], seed: 3, rounds: 1, tries: 3 }), made = make(); assert.ok(made.agents.length >= 18, `${made.agents.length} 位`); assert.ok(made.cover.some > 0.6, `看得到人 ${made.cover.some}`);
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
