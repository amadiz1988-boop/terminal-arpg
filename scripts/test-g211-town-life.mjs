// G8L-211 會生活的城鎮：行程與走路的規則（odin-town-path.mjs、odin-town-plan.mjs、世界樹的資料）。純算式、自己的時鐘：不開瀏覽器、不看牆上時間。
// 天數：平常排 4 天；TOWN_DAYS=30 排滿規格要的 30 天（交件證據用）。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { GAME_DAY } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { lifeUrl } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { WALK, far, gone, lasts, pose, spin } from '../ops/ro-stack/dashboard/odin-town-path.mjs';
import { HOUR, KINDS, PLAN, STILL, createTown } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { WALKERS, decode, encode, isHot, judge, sentence } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';
import { TOWN, canWalk, readAct, readCells } from './gen-town-life.mjs';

const FILE = join(import.meta.dirname, '../public/ro/data/town-life/g8l_hub.json'), data = JSON.parse(readFileSync(FILE, 'utf8')), town = createTown(data), { nodes: N, cast: C } = data;
const DAYS = Number(process.env.TOWN_DAYS ?? 4), rain = t => t > 9 * HOUR && t < 13 * HOUR, SHOW = [19.5 * HOUR, 19.5 * HOUR + 45000]; // 有的日子中間下一場雨、晚上放一場煙火
const days = Array.from({ length: DAYS }, (_, d) => { const day = town.day(4000 + d, { keep: true, rain: d % 2 ? rain : undefined, show: d % 3 === 1 ? SHOW : null }); day.run(GAME_DAY); return day; });
const each = (day, step, fn) => { const at = day.people.map(() => 0); for (let t = 0; t < GAME_DAY; t += step) fn(t, day.people.map((p, i) => { while (at[i] < p.segs.length - 1 && p.segs[at[i] + 1].t0 <= t) at[i]++; return { i, g: p.segs[at[i]], ...pose(p.segs[at[i]], t, {}) }; })); };
const said = day => { const L = []; day.between(-1, GAME_DAY, s => L.push(s)); return L.toSorted((a, b) => a.t - b.t); };
const digest = day => createHash('sha256').update(JSON.stringify([day.trips.map(t => [t.i, t.t, t.e, t.from, t.to, t.slot, t.key, t.ms]), said(day)])).digest('hex');

void test('同一天在另一個程序裡算，逐字相同；切成小片慢慢排、中途才進來，位置也相同', { timeout: 60000 }, () => {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const code = `import(${JSON.stringify(new URL('./test-g211-town-life.mjs', import.meta.url).href)})`; assert.ok(code);
  const other = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { readFileSync } from 'node:fs'; import { createHash } from 'node:crypto';
    const { createTown } = await import(${JSON.stringify(new URL('../ops/ro-stack/dashboard/odin-town-plan.mjs', import.meta.url).href)});
    const day = createTown(JSON.parse(readFileSync(${JSON.stringify(FILE)}, 'utf8'))).day(4000, { keep: true }); day.run(${GAME_DAY});
    const L = []; day.between(-1, ${GAME_DAY}, s => L.push(s)); L.sort((a, b) => a.t - b.t);
    process.stdout.write(createHash('sha256').update(JSON.stringify([day.trips.map(t => [t.i, t.t, t.e, t.from, t.to, t.slot, t.key, t.ms]), L])).digest('hex'));`], { env, encoding: 'utf8', timeout: 50000 });
  assert.equal(other, digest(days[0]), '兩支手機算出同一天');
  const late = town.day(4000), at = 15 * HOUR + 1234; let turns = 0; // 下午才打開：一次只排幾步，和從早開到現在的人看到的一樣
  while (!late.run(at + 1000, () => turns++ % 5 !== 4)); // eslint-disable-line no-empty
  for (const [i, p] of late.people.entries()) { const a = late.where(p, at, {}), b = days[0].where(days[0].people[i], at, {}); assert.deepEqual([a.on, a.go, a.x, a.y, a.d], [b.on, b.go, b.x, b.y, b.d], `${C[i].id} 中途進來也在同一處`); }
  assert.ok(late.people.every(p => p.segs.length < 60), '排完的舊行程會丟掉');
});

void test('走過的地方全部站得住：每條小路、每個位子、來回兩個方向、靠右與走中間；進出門多走的那一步除外', { timeout: 120000 }, () => {
  const walkable = readCells(TOWN.map), still = HUB_NPCS.npcs.filter(r => !C.some(c => c.id === r[0])); let points = 0, paths = 0;
  const ok = (x, y) => { const i = Math.floor(x + 0.5), j = Math.floor(y + 0.5); return walkable(i, j) && still.every(s => Math.max(Math.abs(s[1] - i), Math.abs(s[2] - j)) > 1); };
  const doorway = (n, x, y) => n.k === 'door' && Math.abs(x - n.c[0]) <= 0.7 && y >= n.c[1] - 0.1 && y <= n.c[1] + n.in[1] + 0.1; // 正在走進門
  const spots = k => [...(N[k].k === 'home' ? [] : town.slotsOf(k).map((_, j) => [0, j])), ...C.flatMap((c, i) => (town.home[i] === k ? [[i, -1]] : []))];
  for (let a = 0; a < N.length; a++) for (let b = 0; b < N.length; b++) for (let lane = 0; lane < town.lanesOf(a, b).length; lane++) {
    const from = spots(a), to = spots(b), [i, ja] = from[(a + b + lane) % from.length], own = to.filter(([k, j]) => j >= 0 || k === i || ja >= 0), [k, jb] = own[(a * 7 + lane) % own.length] ?? to[0];
    if (ja < 0 && jb < 0 && k !== i) continue;
    const p = town.path(ja < 0 ? i : k, a, ja, b, jb, lane); assert.ok(p, `${N[a].n} → ${N[b].n} 第 ${lane} 條接得起來`); paths++;
    for (let q = 0; q < p.n; q++) { points++; if (!ok(p.x[q], p.y[q]) && !doorway(N[a], p.x[q], p.y[q]) && !doorway(N[b], p.x[q], p.y[q])) assert.fail(`${N[a].n} → ${N[b].n} 第 ${lane} 條進牆或撞到人：${p.x[q].toFixed(2)},${p.y[q].toFixed(2)}`); }
  }
  assert.ok(paths > 4000 && points > 200000, `${paths} 條、${points} 點`);
  for (const day of days) for (const t of day.trips) for (const g of t.segs) if (g.k === 1) for (let q = 0; q < g.p.n; q++) if (!ok(g.p.x[q], g.p.y[q]) && !N.some(n => doorway(n, g.p.x[q], g.p.y[q]))) assert.fail(`第 ${day.day} 天 ${C[t.i].id} 真的走的路擦到牆：${g.p.x[q].toFixed(2)},${g.p.y[q].toFixed(2)}（走法 ${t.style}）`); // 結伴的左右位置、忘了東西折返也算
});

void test('30 天的規則：不重複、不同時起步、同門隔 4 秒、不超過上限、團裡至少 2 位本來的人、午夜都在家', () => {
  for (const day of days) {
    const T = day.trips.toSorted((a, b) => a.t - b.t), gates = new Map();
    for (let k = 1; k < T.length; k++) assert.ok(T[k].t - T[k - 1].t >= 200, `第 ${day.day} 天 ${T[k].t} 兩人同時起步`);
    for (const t of T) { if (N[t.from].k === 'door') gates.set(t.from, [...(gates.get(t.from) ?? []), t.t]); if (N[t.to].k === 'door') gates.set(t.to, [...(gates.get(t.to) ?? []), t.e]); }
    for (const [k, L] of gates) { L.sort((a, b) => a - b); for (let q = 1; q < L.length; q++) assert.ok(L[q] - L[q - 1] >= PLAN.gate, `${N[k].n} 門口排隊`); }
    for (const p of day.people) assert.ok(p.node === town.home[p.i] && p.slot < 0, `${C[p.i].id} 午夜在原位`);
    for (let a = 0; a < T.length; a++) { const h = T[a].t / HOUR, cap = data.cap.findLast(([from]) => h >= from)[1]; assert.ok(T.filter(o => o.t <= T[a].t && o.e > T[a].t).length <= cap, `${h.toFixed(1)} 點走動不超過 ${cap} 位`); }
  }
  let windows = 0, again = 0;
  for (let i = 0; i < C.length; i++) {
    const L = days.flatMap(d => d.trips.filter(t => t.i === i)), key = t => `${t.key}#${Math.round(t.stay / 5000)}`; // 路線＋到了停多久（5 秒一級）
    assert.ok(new Set(L.map(t => t.ms)).size >= 10, `${C[i].id} 每趟快慢不同`);
    for (let a = 0; a + 20 <= L.length; a++) { const w = L.slice(a, a + 20); assert.ok(new Set(w.map(key)).size >= 19, `${C[i].id} 連續 20 趟，路線＋停留最多重複 1 次`); const routes = new Set(w.map(t => t.key)).size; windows++; if (routes < 20) again++; assert.ok(routes >= 18, `${C[i].id} 只看路線最多重複 2 次`); }
  }
  assert.ok(again / windows < 0.035, `任意 20 趟裡有重走同一條路的占 ${(again / windows * 100).toFixed(1)}%`); // 不記路的話約 6%
});

void test('任何一刻：兩人不貼在一起、一個位子一個人、聊天團不會剩一個人、輪到的人才出門', () => {
  const crew = N.map(n => (n.k === 'group' ? n.crew ?? n.n : null)), still = {}, who = {};
  N.forEach((n, k) => { if (crew[k]) still[crew[k]] = (still[crew[k]] ?? 0) + n.m.length; }); C.forEach((_, i) => { const k = crew[town.home[i]]; if (k) (who[k] ??= []).push(i); });
  let closest = 9;
  for (const day of days) {
    each(day, 500, (t, P) => {
      for (let a = 0; a < P.length; a++) for (let b = 0; b < a; b++) if (P[a].on && P[b].on && P[a].a > 0.3 && P[b].a > 0.3) closest = Math.min(closest, far(P[a].x, P[a].y, P[b].x, P[b].y));
      for (const [k, list] of Object.entries(who)) { const home = list.filter(i => P[i].on && far(P[i].x, P[i].y, ...C[i].at) < 1).length; assert.ok(still[k] + home >= 2 || t > GAME_DAY - 60000, `第 ${day.day} 天 ${t} ${k} 只剩 ${still[k] + home} 位`); }
    });
    for (const t of day.trips) if (t.from === town.home[t.i] && t.t < PLAN.home * HOUR && !t.egg && t.mate === undefined) assert.ok(day.onDuty(t.i, t.t), `${C[t.i].id} 沒輪到卻出門`);
    assert.ok(new Set(Array.from({ length: 11 }, (_, q) => C.map((_, i) => day.onDuty(i, (q * data.shift + 0.5) * HOUR)).join())).size > 5, '每一班輪到的人不同');
  }
  assert.ok(closest >= 0.7, `兩人最近 ${closest.toFixed(2)} 格`);
  for (const day of days) for (const p of day.people) for (const g of p.segs) if (g.k === 0) for (let q = 4; q < g.looks.length; q += 2) assert.ok(g.looks[q] - g.looks[q - 4] >= 5000, `${C[p.i].id} 站著 5 秒內轉頭 3 次`);
});

void test('結伴：兩人先後起步，一起走的那段真的走在旁邊（一半以上的路在 2.2 格內），一天有好幾對', () => {
  let pairs = 0;
  for (const day of days) for (const t of day.trips) {
    const m = t.mate === undefined || t.i > t.mate ? null : day.trips.find(o => o.i === t.mate && o.mate === t.i && Math.abs(o.t - t.t) < 9000); if (!m) continue;
    pairs++; assert.ok(Math.abs(t.t - m.t) >= PLAN.start && t.to === m.to && t.slot !== m.slot); const D = []; for (let u = Math.max(t.t, m.t) + 1500; u < Math.min(t.e, m.e) - 1500; u += 200) { const [a, b] = [t, m].map(v => pose(v.segs.findLast(g => g.t0 <= u), u, {})); D.push(far(a.x, a.y, b.x, b.y)); }
    D.sort((a, b) => a - b); assert.ok(D[D.length >> 1] <= PLAN.beside + 0.2, `${C[t.i].id}、${C[m.i].id} 中間差 ${D[D.length >> 1].toFixed(1)} 格`);
  }
  assert.ok(pairs >= DAYS * 4, `${DAYS} 天 ${pairs} 對`);
});

void test('說話：同一人 20 秒一次、附近同時最多 3 個；回答晚 0.8～1.8 秒；同一對人同一組問答不連著來；說話的對象真的在旁邊', () => {
  const at = (day, who, t) => (who < STILL ? pose(day.people[who].segs.findLast(g => g.t0 <= t), t, {}) : { on: true, x: data.still[who - STILL][1], y: data.still[who - STILL][2] });
  for (const day of days) {
    for (const s of said(day)) if (s.to !== undefined) { const a = at(day, s.who, s.t), b = at(day, s.to, s.t); assert.ok(a.on && b.on && far(a.x, a.y, b.x, b.y) < 10, `第 ${day.day} 天 ${s.t} ${s.who} 對著空氣說話`); }
    const S = said(day).filter(s => s.emo !== undefined), last = new Map();
    for (const [k, s] of S.entries()) {
      assert.ok(s.egg || s.t - (last.get(s.who) ?? -Infinity) >= PLAN.quiet, `${s.who} ${s.t} 表情連發`); last.set(s.who, s.t); // 彩蛋的台詞例外
      const lit = []; for (let q = k - 1; q >= 0 && s.t - S[q].t < PLAN.show; q--) if (far(S[q].x, S[q].y, s.x, s.y) < PLAN.hear) lit.push(S[q]);
      const together = lit.some((a, i) => lit.slice(0, i).some((b, j) => far(a.x, a.y, b.x, b.y) < PLAN.hear && lit.slice(0, j).some(c => far(a.x, a.y, c.x, c.y) < PLAN.hear && far(b.x, b.y, c.x, c.y) < PLAN.hear))); // 四個都在同一個人看得到的範圍裡
      assert.ok(!together, `${s.t} 附近同時超過 ${PLAN.crowd} 個表情`);
    }
    assert.ok(S.length > 600 && S.filter(s => s.who >= STILL).length > 150, '站著的人也會回話');
  }
});

void test('走路：起步停步加減速、落點準、面向不左右抖；路上（頭尾 2 格不算）每走一格的轉角九成 40 度以內；停下時剛好併腿；貓落地時不滑', () => {
  assert.equal(gone(10, 400, 0), 0); assert.equal(gone(10, 400, lasts(10, 400)), 10); assert.ok(gone(10, 400, 100) < 0.05 && gone(10, 400, 2200) > 4.9 && gone(10, 400, 2200) < 5.1); let was = 0; for (let u = 0; u <= lasts(3, 400); u += 20) { const s = gone(3, 400, u); assert.ok(s >= was); was = s; }
  assert.deepEqual([spin(0, 4, 0), spin(0, 4, WALK.spin * 2), spin(0, 4, 999), spin(1, 7, 0), spin(2, 2, 0), spin(0, 3, -500)], [7, 5, 4, 0, 2, 0], '原地一次轉 45 度，走近的那邊');
  const turns = []; let slide = 0;
  for (const day of days.slice(0, 2)) for (const t of day.trips) for (const g of t.segs) if (g.k === 1) {
    for (let k = 4; k < g.p.turns.length; k += 2) assert.ok(g.p.turns[k] - g.p.turns[k - 2] > 0.25 || g.p.turns[k + 1] !== g.p.turns[k - 3], '面向不來回抖');
    let h = null, x = null, y = null, worst = 0; for (let k = 0; k < g.p.n; k++) if (g.p.s[k] < 2 || g.p.s[k] > g.p.len - 2) continue; else if (x === null || far(g.p.x[k], g.p.y[k], x, y) >= 1) { if (x !== null) { const a = Math.atan2(g.p.y[k] - y, g.p.x[k] - x); if (h !== null) worst = Math.max(worst, Math.abs(((a - h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180 / Math.PI); h = a; } x = g.p.x[k]; y = g.p.y[k]; } turns.push(worst);
    const steps = (g.b - g.a) * g.fit * C[t.i].gait / C[t.i].beat; assert.ok(Math.abs(steps - Math.round(steps)) < 1e-6, '走整數步');
    if (C[t.i].kind === 'cat' && g.b - g.a > 3) { const a = pose(g, g.t0 + (g.t1 - g.t0) / 2, {}), u = (a.s * C[t.i].gait / C[t.i].beat) % 1; if (u < 0.25) { const b = pose(g, g.t0 + (g.t1 - g.t0) / 2 + 16, {}); slide = Math.max(slide, far(a.x, a.y, b.x, b.y)); } }
  }
  turns.sort((a, b) => a - b); assert.ok(turns[Math.floor(turns.length * 0.9)] <= 40, `九成 ${turns[Math.floor(turns.length * 0.9)].toFixed(0)} 度`); assert.ok(slide < 0.02, `貓落地時移動 ${slide.toFixed(3)} 格`);
  for (const c of C) assert.ok(c.ms >= 300 && c.ms <= 700 && c.gait > 3, `${c.id} 每格 ${c.ms} 毫秒`);
});

// 一份最小的 ACT 2.5：acts[k] 每個方向各幾張、哪幾張圖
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

void test('資料檔的網址帶內容雜湊：換資料就換網址，不會有的手機還拿著舊的（兩支手機走法不同）', () => {
  assert.equal(new URL(lifeUrl('g8l_hub'), 'http://x').searchParams.get('v'), createHash('sha256').update(readFileSync(FILE)).digest('hex').slice(0, 12), '重跑 gen-town-life.mjs --write');
});

void test('名單與資料對得上：NPC 原位沒搬過、每位有走路圖的資料、每班人數與上限都有寫、換成 99 位也排得動', { timeout: 60000 }, () => {
  for (const c of C) { const r = HUB_NPCS.npcs.find(n => n[0] === c.id); assert.deepEqual(c.at, [r[1], r[2]], `${c.id} 搬家了：重跑 gen-town-life.mjs`); assert.ok(c.look && c.spr > 0 && c.gait > 0 && KINDS[c.kind]); assert.ok(c.walk >= 19370 && c.walk <= 19998 && !HUB_NPCS.npcs.some(n => n[0] === c.walk)); }
  for (const [cls, x, y] of data.still) assert.ok(HUB_NPCS.npcs.some(r => r[0] === cls && r[1] === x && r[2] === y), `站著的 ${cls} 不在 ${x},${y}`);
  assert.equal(new Set(C.map(c => c.id)).size, C.length);
  const more = Array.from({ length: 99 }, (_, i) => ({ ...C[i % 15], id: 30000 + i })), big = createTown({ ...data, cast: more }).day(1); big.run(4 * HOUR); assert.ok(big.done === 4 * HOUR); // 只改資料，同一套程式
});

void test('彩蛋：照抽中的日子演、同時只演一個、守得住同一套規則；每一種都演得完整', { timeout: 120000 }, () => {
  const count = new Map(), good = new Map(), add = (m, k) => m.set(k, (m.get(k) ?? 0) + 1), E = new Map(data.eggs.map(e => [e.id, e])), full = DAYS > 14 ? 28 : 14, wet = [6 * HOUR, 12 * HOUR], place = (day, who, t) => (who < STILL ? pose(day.people[who].segs.findLast(g => g.t0 <= t), t, {}) : { on: true, x: data.still[who - STILL][1], y: data.still[who - STILL][2] });
  for (const e of data.eggs) for (const i of [...(e.who ?? []), ...(e.with === undefined ? [] : [e.with])]) assert.ok(C[i], `#${e.id} 的人在名單上`);
  for (let d = 0; d < full; d++) {
    const day = town.day(7000 + d, { keep: true, rain: t => t > wet[0] && t < wet[1], show: d % 4 === 0 ? SHOW : null }); day.run(GAME_DAY);
    const S = said(day), T = day.trips.filter(t => t.egg).toSorted((a, b) => a.t - b.t), spans = [];
    for (const id of new Set(T.map(t => t.egg))) {
      const e = E.get(id), L = T.filter(t => t.egg === id), [a, z] = [L[0].t, L.at(-1).e + L.at(-1).stay], lines = S.filter(s => s.egg && s.t > a - 5000 && s.t <= z), by = emo => lines.filter(s => s.emo === emo); add(count, id); spans.push([a, L.at(-1).e]);
      assert.ok(e.any || L.every(t => t.i === L[0].i && e.who.includes(t.i)), `#${id} 換了人`); assert.ok(a >= e.hours[0] * HOUR && a < e.hours[1] * HOUR + 5000, `#${id} ${(a / HOUR).toFixed(1)} 點`); if (e.rain) assert.ok(a > wet[0] && a < wet[1], '下雨才演');
      const last = L.at(-1), there = place(day, last.i, last.e + 2000), beside = s => { const v = place(day, s.who, s.t); return far(v.x, v.y, there.x, there.y) < 9; };
      const whole = e.chorus !== undefined ? by(e.chorus).filter(s => s.who !== last.i && beside(s)).length >= 1 : e.cues ? e.cues.every(v => by(v).length) && last.segs.filter(g => g.k === 1).length === 3 : e.pause !== undefined ? by(e.pause).length === 1 && by(e.pause)[0].t < last.e : e.duel ? lines.filter(s => s.emo >= 10 && s.emo <= 12).length === 2 && beside(lines.find(s => s.who === e.with)) : e.split ? L.length >= 2 && by(7).length >= 1 : e.say.every(([, v]) => by(v).length);
      if (whole) add(good, id);
      if (e.split && L.length === 3) { const [p, q, back] = L, w = by(e.lines[0])[0], y = by(e.lines[1])[0]; assert.equal(back.i, p.i); assert.equal(back.to, q.to, '回來找的是同一位'); if (w && y) { assert.ok(y.t - w.t === 1500 && w.who === p.i && y.who === q.i); const A = place(day, p.i, w.t), B = place(day, q.i, w.t); assert.ok(far(A.x, A.y, B.x, B.y) < 7); add(good, '和好'); } }
      if (e.stay) assert.ok(e.duel || e.split || last.stay >= Math.min(e.stay[0] * 1000, 22 * HOUR - last.e), `#${id} 待夠久`);
    }
    spans.sort((a, b) => a[0] - b[0]); for (let k = 1; k < spans.length; k++) assert.ok(spans[k][0] >= spans[k - 1][1], '同時只演一個');
    if (d % 4 === 0) { // 煙火
      const mid = SHOW[0] + 25000, out = day.people.map(p => p.segs.findLast(g => g.t0 <= mid)).filter(g => g.k === 0 && g.t0 < mid - 4000 && g.t1 > mid + 4000).map(g => pose(g, mid, {})), /* 走路的、剛到不滿 4 秒的不算 */ up = out.filter(o => o.d === 4).length; assert.ok(up / out.length > 0.9, `${up}／${out.length} 位在看`); assert.ok(day.trips.every(t => t.t < SHOW[0] || t.t > SHOW[1] || N[t.from].k === 'door'), '看完才走'); assert.ok(S.filter(s => s.t > SHOW[0] && s.t < SHOW[1]).length > 8); add(good, 25);
      for (const p of day.people) for (const g of p.segs) if (g.k === 0 && g.t0 < SHOW[0] - 120000 && g.t1 > SHOW[0]) assert.ok(S.some(s => s.who === p.i && s.t >= g.t0 && s.t < SHOW[0]) || g.looks.some((v, q) => q % 2 === 0 && v < SHOW[0]), `${C[p.i].id} 等煙火等到發呆`);
    }
  }
  for (const e of data.eggs) if (e.hours) { const n = count.get(e.id) ?? 0; assert.ok(n >= 1 && n <= (e.week ? e.week * full / 7 : full * Math.min(1, e.daily / 100 * 1.7)), `#${e.id} 演了 ${n} 天`); assert.ok((good.get(e.id) ?? 0) >= n * 0.6, `#${e.id} 完整的只有 ${good.get(e.id)}／${n}`); }
  assert.ok(good.get('和好') >= full / 14);
});

void test('手機量測頁 ?ab=life：五級走動人數一行結果、一句話；變熱看得出來', () => {
  const take = ms => ({ ms: [ms, ms], main: [ms / 4, ms / 4] }), run = hot => ({ version: 'abcd1234', px: '1170x2097', ...judge(Object.fromEntries(WALKERS.map((n, k) => [`life-${n}`, [take(8 + n / 10), take((8 + n / 10) * (k ? 1 : hot))]]))) }), r = run(1);
  assert.deepEqual(WALKERS, [0, 3, 6, 12, 20]); assert.deepEqual(decode(encode(r)), r); assert.equal(r.rows.length, 5); assert.equal(sentence(r), '走動的人：20 位全在走比全站著，每格多 2 毫秒（8 → 10），其中主程式多 0.5 毫秒（2 → 2.5）'); assert.equal(isHot(r), false); assert.equal(isHot(run(1.5)), true);
});
