// G8L-211 城鎮自動探索的規則表 [名稱, rule({ drone, auto, bake })]（test-g211-odin-drone-auto.mjs 跑真程式、-mutations 跑變異體）。
// 世界是這裡造的一座小城（300×300：廣場噴水池、大教堂、鐘樓、民宅、樹、四周高崖、南邊有城門可穿），走真的 createDrone、真的自動駕駛與真的門洞烘焙；假時鐘。
// 期望值出處：使用者 12/22 原話與工作單（0 硬切、不死停、拖曳不中斷、停手 4 秒、2～3 秒轉回、點一下不算、兩次遠近循環）、GUIDE §3 防暈上限（偏航 10°/s、俯仰 8°/s）、
// 使用者 12/09（不露白、不穿牆、不停在門洞）。真城鎮的整批量尺：scripts/gauge-odin-town-auto.mjs（要原廠素材，手動跑）。
import assert from 'node:assert/strict';
import { ASPECT, FPS, fly, measure, stageWorld } from './odin-drone-auto-sim.mjs';

const W = 300, H = 300;
// 造城：box(x0, y0, x1, y1, h0, h1) 一塊實心；h0 > 0 表示底下是空的（城門的橫樑）
function town(bake, { gate = true } = {}) {
  const ground = new Float32Array(W * H), top = new Int16Array(W * H * 4).fill(-32768), under = new Int16Array(W * H * 4).fill(-32768), types = new Uint8Array(W * H).fill(3), inst = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const rim = Math.min(x, y, W - 1 - x, H - 1 - y); ground[y * W + x] = rim < 10 ? 30 - rim * 3 : 0; if (rim < 14) types[y * W + x] = 1; }
  const block = (name, x0, y0, x1, y1, h0, h1) => {
    for (let j = y0 * 2; j < y1 * 2; j++) for (let i = x0 * 2; i < x1 * 2; i++) { const k = j * W * 2 + i; top[k] = Math.max(top[k], h1 * 10); under[k] = Math.max(under[k], -h0 * 10); if (!h0) types[(j >> 1) * W + (i >> 1)] = 1; }
    if (name) inst.push({ name, box: [x0 - 0.5, y0 - 0.5, x1 - 0.5, y1 - 0.5, h0, h1], rot: 0 });
  };
  block('대성당', 130, 215, 170, 245, 0, 30); block('분수', 146, 146, 154, 154, 0, 6); block('시계탑', 215, 150, 225, 160, 0, 32);
  for (const [x, y] of [[70, 80], [70, 110], [70, 140], [70, 170], [100, 90], [100, 120], [200, 90], [200, 120], [230, 90], [230, 210], [90, 210], [60, 210], ...(gate ? [[118, 18], [168, 18]] : [])]) block('민가01', x, y, x + 14, y + 12, 0, 10);
  if (gate) { block('성벽', 100, 60, 145, 64, 0, 12); block('성벽', 155, 60, 200, 64, 0, 12); block('성문', 145, 60, 155, 64, 9, 14); }
  block('나무', 180, 180, 188, 188, 7, 14); // 樹冠：底下能走，不是門
  const raw = { W, H, ground, top, under, types, water: null, inst, box: { x0: 8, y0: 8, x1: W - 9, y1: H - 9 }, gMax: 30 };
  const baked = bake.bakeMap('demo', raw), table = JSON.parse(JSON.stringify(bake.encodeTable('demo', baked, 'x')));
  return { raw, baked, table, world: stageWorld(raw, baked.w) };
}
// 擠的城：高低不一的塔塞滿、四周沒有高崖擋（一轉頭就可能露白）；路沒整條驗、收尾沒留後路就會撞或卡死
function crowded(bake) {
  const c = town(bake), top = c.raw.top.slice(); let n = 7;
  for (let y = 20; y < 280; y += 17) for (let x = 20; x < 280; x += 17) { n = (n * 1103515245 + 12345) % 2147483648; const h = 12 + (n >> 8) % 50; for (let j = y * 2; j < y * 2 + 9; j++) for (let i = x * 2; i < x * 2 + 9; i++) top[j * W * 2 + i] = h * 10; }
  const raw = { ...c.raw, top, ground: new Float32Array(W * H), gMax: 0 }, w = bake.worldOf(raw); return { ...c, raw, world: stageWorld(raw, w) };
}
const STAND = [150, 120], runs = new WeakMap();
const cityOf = m => { if (!runs.has(m)) runs.set(m, { city: town(m.bake), all: new Map() }); return runs.get(m); };
function run(m, seed, o = {}) { // 同一組模組、同一個種子只飛一次
  const { city, all } = cityOf(m), key = `${seed}|${JSON.stringify(o)}`;
  if (!all.has(key)) { const r = fly(city.world, m.auto.decodeTable(city.table), { seed, at: STAND, drone: m.drone, auto: m.auto, ...o }); all.set(key, { ...r, o: measure(city.world, m.auto.decodeTable(city.table), r.frames, { subjects: r.subjects, mod: m.drone, auto: m.auto }) }); }
  return all.get(key);
}
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8], near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, `${why}: ${a} 不是 ${b}（±${e}）`);
const same = (a, b) => Math.hypot(...a.eye.map((v, i) => v - b.eye[i]));
const drag = (from, to, dx = 6) => (t, d) => { if (t >= from && t < to) d.look(100 + (t - from) * FPS * dx, 300, 430); else if (Math.abs(t - to) < 1e-6) d.look(null); };

export const AUTO_RULES = [
  ['一鏡到底：90 秒 × 8 種子 0 硬切、不死停、不穿牆、不露白、不露黑地、不貼著牆看；沒主體最長 3 秒、近物貼滿最長 1.5 秒', m => {
    for (const seed of SEEDS) { const r = run(m, seed); assert.deepEqual([r.o.cuts, r.o.wall, r.o.blank, r.o.blackSec, r.stats.pilot.stuck], [0, 0, 0, 0, 0], `種子 ${seed}`); assert.ok(r.o.still <= 0.5 && r.o.slow <= 6, `死停 ${r.o.still} 秒、幾乎不動 ${r.o.slow} 秒`); assert.ok(r.o.bare <= 3 && r.o.crowd <= 1.5, `種子 ${seed} 沒主體 ${r.o.bare} 秒、近物貼滿 ${r.o.crowd} 秒`); }
    for (const seed of [...SEEDS, 14]) { const r = run(m, seed), at = t => r.frames[Math.min(r.frames.length - 1, Math.round(t * FPS))]; for (const l of r.log) if (l.kind !== 'drift' && l.kind !== 'orbit' && l.t + l.T < 90) assert.ok(same(at(l.t), at(l.t + l.T)) >= 12, `種子 ${seed} ${l.t} 秒 ${l.name}：幾乎沒移動`); }
    const c = crowded(m.bake); for (const seed of [1, 5, 16, 33]) { const r = fly(c.world, m.auto.decodeTable(c.table), { seed, at: [148, 113], drone: m.drone, auto: m.auto }), o = measure(c.world, m.auto.decodeTable(c.table), r.frames, { mod: m.drone, auto: m.auto }); assert.deepEqual([o.cuts, o.wall, o.blank, o.blackSec, r.stats.pilot.stuck], [0, 0, 0, 0, 0], `擠的城 種子 ${seed}`); assert.ok(o.facing <= 3.5, `擠的城 種子 ${seed} 貼牆看 ${o.facing} 秒`); }
  }],
  ['防暈與平滑：偏航 ≤ 10°/s、俯仰 ≤ 8°/s（GUIDE 上限；實際 7／6）、轉速變化 ≤ 5°/s²、位置 ≤ 21 格/s、加速度 ≤ 12 格/s²', m => {
    for (const seed of SEEDS) { const { o } = run(m, seed); assert.ok(o.yawV <= 7.05 && o.pitchV <= 6.05 && o.yawA <= 5 && o.pitchA <= 5 && o.v <= 21.1 && o.a <= 12, JSON.stringify(o)); }
  }],
  ['開場朝城外：趁低頭轉向城裡，7 秒內前方就有主體；轉得比 10°/s 快的時候一定低頭 38° 以上', m => {
    const { city } = cityOf(m), T = m.auto.decodeTable(city.table);
    for (const seed of [1, 2, 3]) { const r = fly(city.world, T, { seed, at: [250, 270], drone: m.drone, auto: m.auto, secs: 30 }), o = measure(city.world, T, r.frames, { mod: m.drone, auto: m.auto }), at = r.frames[7 * FPS]; assert.deepEqual([o.cuts, o.wall, o.blank], [0, 0, 0]);
      assert.ok(T.subjects.some(q => Math.abs(m.auto.turn(at.yaw, m.auto.lookAt(at.eye, [q.x, q.y, q.z]).yaw)) < 40), `種子 ${seed} 7 秒還朝著 ${at.yaw}`);
      r.frames.forEach((q, i) => { const p = r.frames[i - 1]; if (p && q.t > 2 && Math.abs(m.auto.turn(p.yaw, q.yaw)) * FPS > 10) assert.ok(q.pitch >= 218, `${q.t} 秒抬著頭快轉（俯仰 ${q.pitch}）`); }); }
  }],
  ['尺度節奏與變化：每 90 秒至少 2 次遠近循環、3 種運鏡；12 趟合起來 7 種都出現（含穿門洞、貼街）', m => {
    const all = new Set();
    for (const seed of [...SEEDS, 9, 10, 11, 12]) { const { o } = run(m, seed); assert.ok(o.cycles >= 2, `種子 ${seed} 循環 ${o.cycles}`); assert.ok(o.kinds.length >= 3, o.kinds.join()); o.kinds.forEach(k => all.add(k)); }
    assert.deepEqual([...all].sort(), ['drop', 'gate', 'orbit', 'push', 'rise', 'street', 'wide']);
  }],
  ['主體認得出：90 秒裡至少 55 秒看得到地標，最長 15 秒內一定再看到；不貼著牆看超過 2 秒；同一招不連用三次、同一主體不霸佔', m => {
    for (const seed of SEEDS) {
      const r = run(m, seed), log = r.log.filter(x => x.kind !== 'drift'); assert.ok(r.o.known >= 55 && r.o.unknownMax <= 15 && r.o.facing <= 2, `貼牆 ${r.o.facing} 秒，種子 ${seed} 認得出 ${r.o.known} 秒、最長 ${r.o.unknownMax}`);
      for (let k = 2; k < log.length; k++) assert.ok(new Set(log.slice(k - 2, k + 1).map(x => x.kind)).size > 1, `種子 ${seed} 連三招 ${log[k].kind}`);
      for (let k = 4; k < log.length; k++) assert.ok(new Set(log.slice(k - 4, k + 1).map(x => x.subject)).size > 1, `種子 ${seed} 連五招都拍 ${log[k].subject}`);
      assert.ok(new Set(log.map(x => x.subject)).size >= 3, log.map(x => x.subject).join());
    }
  }],
  ['每次不同、可重現：同種子逐格一樣；不同種子不一樣；開場避開本機記住的最近主體', m => {
    const a = run(m, 1).frames, b = run(m, 1, { secs: 90 }).frames, c = run(m, 2).frames;
    assert.ok(a.every((f, i) => same(f, b[i]) < 1e-9)); assert.ok(a.some((f, i) => same(f, c[i]) > 20));
    const kept = {}, storage = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
    for (const n of ['甲', '乙', '丙', '丁']) m.auto.noteOpen(storage, n);
    assert.deepEqual(m.auto.readOpen(storage), ['乙', '丙', '丁']); assert.deepEqual(m.auto.readOpen({ getItem: () => '{}' }), []); assert.deepEqual(m.auto.readOpen({ getItem: () => '壞' }), []);
  }],
  ['拖曳不中斷：路線逐格不變、只有角度換成玩家的；停手 4 秒內不搶；之後 2～3 秒平滑轉回', m => {
    const a = run(m, 1), b = fly(cityOf(m).city.world, m.auto.decodeTable(cityOf(m).city.table), { seed: 1, at: STAND, drone: m.drone, auto: m.auto, secs: 40, act: drag(20, 22) }), at = t => b.frames[Math.round(t * FPS)], ref = t => a.frames[Math.round(t * FPS)], off = t => m.auto.turn(ref(t).yaw, at(t).yaw);
    for (let t = 0; t <= 40; t += 0.5) assert.ok(same(at(t), ref(t)) < 1e-6, `${t} 秒：路線變了`);
    assert.ok(Math.abs(off(22)) > 60, `拖了 2 秒只轉 ${off(22)}`);
    near(m.auto.turn(at(22.3).yaw, at(25.8).yaw), 0, 0.5, '停手 4 秒內視角是玩家的');
    assert.ok(Math.abs(off(27)) > 5 && Math.abs(off(27)) < Math.abs(off(25.9)), '4 秒後開始轉回');
    near(off(29.3), 0, 0.01, '4 ＋ 3 秒後就是自動的視角'); assert.ok(Math.abs(off(27.8)) > 0.05, '至少花 2 秒');
    for (let i = 1; i < b.frames.length; i++) if (b.frames[i].t > 22.2) assert.ok(Math.abs(m.auto.turn(b.frames[i - 1].yaw, b.frames[i].yaw)) < 6, `${b.frames[i].t}：轉回時跳了`);
  }],
  ['轉回途中再碰就再交還（不跳）；按著不動不算放手；點一下、體感手抖不算操作；放大只改鏡片、會自己回來', m => {
    const { city } = cityOf(m), table = m.auto.decodeTable(city.table), go = (secs, act) => fly(city.world, table, { seed: 1, at: STAND, drone: m.drone, auto: m.auto, secs, act }).frames, i = t => Math.round(t * FPS), ref = run(m, 1).frames;
    const again = go(34, (t, d) => { drag(10, 12)(t, d); drag(17, 18, 3)(t, d); });
    near(m.auto.turn(again[i(18.2)].yaw, again[i(21.5)].yaw), 0, 0.5, '再碰之後又是玩家的'); for (let k = i(16.9); k < i(17.2); k++) assert.ok(Math.abs(m.auto.turn(again[k - 1].yaw, again[k].yaw)) < 4, '再碰時不跳');
    const held = go(22, (t, d) => { if (t >= 10 && t <= 18) d.look(100 + Math.min(20, (t - 10) * FPS) * 8, 300, 430); }); near(m.auto.turn(held[i(11.5)].yaw, held[i(17.9)].yaw), 0, 0.5, '手指還按著 8 秒：不搶');
    const tap = go(12, (t, d) => { if (Math.abs(t - 10) < 1e-6) { d.look(200, 300, 430); d.look(null); } if (t > 5) d.turn(0.01, -0.01); }); assert.ok(tap.every((f, k) => Math.abs(m.auto.turn(ref[k].yaw, f.yaw)) < 1e-6), '點一下、手抖：角度一點都沒變');
    const zoom = go(22, (t, d) => { if (t >= 10 && t < 11) d.dolly(5); }); assert.ok(zoom[i(11.5)].fov < 36 && zoom[i(11.5)].fov > 18, `放大：${zoom[i(11.5)].fov}`); near(zoom[i(21)].fov, 45, 0.1, '停手後鏡片回來'); assert.ok(zoom.every((f, k) => same(f, ref[k]) < 1e-6), '放大不改路線');
  }],
  ['切到主動：從當下位置與角度接手、不急停；放著 60 秒也不會自己接手；搖桿在自動中沒作用', m => {
    const { city } = cityOf(m), r = fly(city.world, m.auto.decodeTable(city.table), { seed: 1, at: STAND, drone: m.drone, auto: m.auto, secs: 90, act: (t, d) => { if (t < 20) { d.stick(1, 0); d.lift(1); } if (Math.abs(t - 20) < 1e-6) d.explore(false); } }), f = r.frames, i = t => Math.round(t * FPS), ref = run(m, 1).frames;
    assert.ok(same(f[i(19)], ref[i(19)]) < 1e-6, '自動中搖桿不作用');
    const v = k => same(f[k], f[k - 1]) * FPS; assert.ok(v(i(20) + 1) > 0.6 * v(i(20) - 1), `接手瞬間 ${v(i(20) - 1)} → ${v(i(20) + 1)}`); assert.ok(v(i(20.3)) > 0.3 * v(i(20) - 1), `0.3 秒後 ${v(i(20.3))}：急停`); assert.ok(Math.abs(m.auto.turn(f[i(20) - 1].yaw, f[i(20) + 1].yaw)) < 1.5);
    assert.ok(same(f[i(30)], f[i(90)]) < 0.2 && f.slice(i(20) + 1).every(x => x.kind === null), '主動探索放著不動：停在原地，不自動接手');
  }],
  ['進出都用滑的：第一格就是角色視角（鏡片、位置），兩秒內到 45°；滑回時 1.4～2.8 秒、停在角色視角、途中不穿建築', m => {
    const { city } = cityOf(m), first = run(m, 1).frames; near(first[0].fov, 15, 0.1, '第一格鏡片'); near(first[Math.round(2 * FPS)].fov, 45, 0.01, '兩秒後鏡片');
    const home = { eye: [150, 262, 12], yaw: 180, pitch: 225, fov: 15 }, table = m.auto.decodeTable(city.table), solid = (x, y) => city.baked.w.solid(x, y);
    for (const seed of [2, 3, 4, 5, 6, 7]) {
      const d = m.drone.createDrone({ world: () => city.world, aspect: () => ASPECT, auto: { createAutoPilot: m.auto.createAutoPilot, seed: () => seed } }); let tick = 1, out = null, prev = null, t = 0;
      const next = () => { out = d.frame((tick += 1000 / FPS)); }; d.start([150, 108, 14], 0, 225, 1); d.table(table); d.explore(true);
      for (let k = 0; k < 40 * FPS; k++) next();
      assert.equal(d.land(() => home), true); assert.equal(d.landing(), true); prev = out.view;
      while (!out.done && t < 5) { next(); t += 1 / FPS; assert.ok(same(out.view, prev) < 12, '滑回時跳了'); prev = out.view; const [x, y, h] = out.view.eye; assert.ok(h >= solid(x, y) - 0.01, `種子 ${seed} 第 ${t.toFixed(2)} 秒穿過建築`); }
      assert.ok(t >= 1.3 && t <= 2.95, `滑回 ${t} 秒`); assert.ok(same(out.view, home) < 0.01); near(out.view.fov, 15, 0.01, '滑回後鏡片'); near(out.view.pitch, 225, 0.01, '滑回後俯仰');
    }
  }],
  ['切走 App 一分鐘再回來：接著飛，不快轉、不跳', m => {
    const { city } = cityOf(m), make = () => { const d = m.drone.createDrone({ world: () => city.world, aspect: () => ASPECT, auto: { createAutoPilot: m.auto.createAutoPilot, seed: () => 1 } }); d.start([150, 108, 14], 0, 225, 1); d.table(m.auto.decodeTable(city.table)); d.explore(true); return d; }, d = make(); let tick = 1, v = null;
    for (let k = 0; k < 20 * FPS; k++) v = d.frame((tick += 1000 / FPS)).view;
    const back = d.frame((tick += 60000)).view; assert.ok(same(back, v) < 2.5, `回來那一格移動 ${same(back, v)} 格`);
  }],
  ['沒有烘焙表也飛：現場找高處當主體；全平的地圖、粗柱高圖（8 格一塊）照樣一鏡到底', m => {
    const { city } = cityOf(m), flat = { ...city.world, pillar: () => -Infinity, topMax: -Infinity, ground: () => 0 }, rough = { ...city.world, pillar: (x, y) => { let v = -Infinity; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) v = Math.max(v, city.world.pillar((Math.floor(x / 8) + i) * 8 + 4, (Math.floor(y / 8) + j) * 8 + 4)); return v; } };
    for (const [name, world] of [['沒有表', city.world], ['全平', flat], ['粗柱高圖', rough]]) { const r = fly(world, null, { seed: 3, at: STAND, drone: m.drone, auto: m.auto, secs: 60 }), o = measure(world, null, r.frames, { subjects: r.subjects, mod: m.drone, auto: m.auto }); assert.deepEqual([o.cuts, o.wall, o.blank], [0, 0, 0], name); assert.ok(o.still <= 0.5 && r.stats.pilot.moves >= 3, `${name}：死停 ${o.still}、${r.stats.pilot.moves} 招`); }
    assert.ok(m.auto.terrainSubjects({ box: () => city.raw.box, ground: city.world.ground, pillar: city.world.pillar }).length >= 4);
  }],
  ['跟路人：有人在附近走就跟一小段，看著他；沒有人就不出這一招', m => {
    const { city } = cityOf(m), walkers = t => [[120, 128, 2, 0], [150, 200, 0, -2], [200, 175, -2, 0]].map(([x, y, vx, vy]) => { const back = t % 60 >= 30, p = back ? 60 - (t % 60) : t % 60, k = back ? -1 : 1; return { x: x + vx * p, y: y + vy * p, vx: vx * k, vy: vy * k, secs: back ? p : 30 - p }; }); let got = 0; // 三個人在廣場附近來回走
    for (const seed of [1, 2, 3, 4, 5, 6]) { const r = fly(city.world, m.auto.decodeTable(city.table), { seed, at: STAND, drone: m.drone, auto: m.auto, secs: 60, walkers }); const ends = r.frames.filter((f, i) => f.kind === 'follow' && r.frames[i + 1]?.kind !== 'follow' && i + 1 < r.frames.length); got += ends.length; for (const f of ends) assert.ok(walkers(f.t).some(o => Math.hypot(o.x - f.eye[0], o.y - f.eye[1]) < 24) && f.eye[2] < 14, `${f.t}：沒跟到人 ${f.eye}`); }
    assert.ok(got >= 1, `跟了 ${got} 次`); assert.ok(!SEEDS.some(s => run(m, s).o.kinds.includes('follow')));
  }],
  ['排路分幀：每一格最多查 6000 次建物（不會一次排完卡住畫面）', m => {
    const { city } = cityOf(m); let n = 0, most = 0; const world = { ...city.world, pillar: (x, y) => { n++; return city.world.pillar(x, y); } };
    fly(world, m.auto.decodeTable(city.table), { seed: 1, at: STAND, drone: m.drone, auto: m.auto, secs: 60, act: t => { if (t > 0.1) most = Math.max(most, n); n = 0; } });
    assert.ok(most > 100 && most <= 6000, `一格最多 ${most} 次`);
  }],
  ['烘焙：城門底下能穿（兩頭各 10 格直路、洞頂留得下空拍機）、樹冠不是門；表的格式不對回 null', m => {
    const { baked, table, raw } = cityOf(m).city; assert.equal(baked.gates.length, 1, JSON.stringify(baked.gates));
    const [x0, y0, x1, y1, g, top] = table.gates[0]; near((x0 + x1) / 2, 149.5, 3, '門洞中線'); near((y0 + y1) / 2, 61.5, 2, '門洞中點'); assert.ok(Math.hypot(x1 - x0, y1 - y0) >= 20 && top - g >= 5 && top - g <= 7.5, JSON.stringify(table.gates[0]));
    assert.deepEqual(m.bake.gatesOf({ ...raw, under: null }, baked.w), []);
    assert.ok(m.drone.inGate(m.auto.decodeTable(table).gates, 149.5, 61.5, 4)); assert.ok(!m.drone.inGate(m.auto.decodeTable(table).gates, 149.5, 61.5, 12)); assert.ok(!m.drone.inGate(m.auto.decodeTable(table).gates, 152.5, 61.5, 4));
    assert.equal(m.auto.decodeTable({ ...table, schema: 'odin-drone-auto/1' }), null); assert.equal(m.auto.decodeTable(null), null); assert.equal(m.auto.decodeTable(table).subjects.length, 4);
  }],
  ['這個角度看得到什麼：黑地、天空、房子、近物的佔比照遮蔽算；房子後面的黑地不算、前面的算', m => {
    const w = { size: { W: 200, H: 200 }, ground: () => 0, pillar: (x, y) => (y >= 60 && y < 70 ? 20 : -Infinity) }, kind = (x, y) => (y >= 60 && y < 70 ? 2 : y >= 90 || (y > 40 && y < 50) ? 1 : 0), see = (h, y0 = 10, wall = w) => m.auto.survey(wall, kind, [100, y0, h], 0, 190, 7, 0.46, 22.5, 0, 0.02);
    const low = see(10), high = see(60); assert.ok(low.black > 0.03 && low.black < 0.12, `牆前那條 ${low.black}`); assert.ok(high.black > low.black + 0.05, `從高處看得到牆後 ${high.black}`); assert.ok(low.house > 0.2 && low.sky > 0.01 && low.near === 0, JSON.stringify(low));
    assert.ok(see(10, 57).near > 0.4, '3 格前的牆＝近物'); assert.equal(see(10, 10, { ...w, pillar: () => -Infinity }).house, 0);
    const back = { ...w, pillar: (x, y) => (y >= 60 && y < 70 ? 20 : y >= 100 && y < 110 ? 12 : -Infinity) }; assert.equal(m.auto.survey(back, (x, y) => (y >= 100 ? 2 : 3), [100, 10, 10], 0, 190, 7, 0.46, 22.5, 0, 0.02).house, 0, '被前面的牆擋住的房子不算');
  }],
  ['純黑地面與最外圈黑邊：烘焙讀 GND——整片黑的貼圖不標（飛行時不畫）、外緣光照全黑的標、一般的不標；標記來回一致', m => {
    const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeInt32LE(x, i * 4)); return b; }, name = s => Buffer.concat([Buffer.from(s), Buffer.alloc(16 - s.length)]), light = v => Buffer.alloc(256, v), tile = (tex, l) => { const b = Buffer.alloc(40); b.writeUInt16LE(tex, 32); b.writeUInt16LE(l, 34); return b; }, cell = up => Buffer.concat([Buffer.alloc(16), u32(up, -1, -1)]);
    const gnd = Buffer.concat([Buffer.from('GRGN'), Buffer.from([1, 7]), u32(3, 3), Buffer.alloc(4), u32(2, 16), name('a.bmp'), name('BLACK.BMP'), u32(2, 8, 8, 1), light(200), Buffer.concat([Buffer.alloc(16), Buffer.alloc(240, 200)]), u32(4), tile(0, 0), tile(1, 0), tile(0, 1), tile(0, 9), ...[2, 1, 0, 0, 2, 0, -1, 0, 0].map(cell)]);
    const bmp = v => { const b = Buffer.alloc(54 + 4 * 12, v); b.write('BM'); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(4, 18); b.writeInt32LE(4, 22); b.writeUInt16LE(24, 28); return b; };
    const g = m.bake.darkTiles(gnd, n => bmp(/BLACK/.test(n) ? 0 : 180)); assert.deepEqual([...g.dark], [1, 0, 0, 0, 0, 0, 0, 0, 0]);
    const { table } = cityOf(m).city, K = m.auto.decodeTable(table).kinds; assert.equal(K.data.length, K.cw * Math.ceil(H / 4)); assert.equal(K.data[(230 >> 2) * K.cw + (150 >> 2)], 2); assert.equal(K.data[(62 >> 2) * K.cw + (120 >> 2)], 3); assert.equal(K.data[(130 >> 2) * K.cw + (150 >> 2)], 0);
  }],
  ['滑軌：起點的值與速度照給的、加控制點不改已飛過的、一秒之間加速度連續', m => {
    const r = m.rail.createRail([0, 5], [1, -1]); r.push([2, 3]); near(r.at(0)[0], 0, 1e-9, '起點'); near(r.speed(0)[1], -1, 1e-9, '起速');
    r.push([3, 2]); const x = r.at(0.7)[0]; r.push([9, 9]); near(r.at(0.7)[0], x, 1e-12, '已飛過的'); const h = 1e-3, a = t => (r.at(t + h)[0] - 2 * r.at(t)[0] + r.at(t - h)[0]) / h / h; near(a(1 - 2 * h), a(1 + 2 * h), 0.05, '加速度連續'); near((r.at(2)[0] - r.at(2 - h)[0]) / h, (r.at(2 + h)[0] - r.at(2)[0]) / h, 0.02, '速度連續');
    assert.deepEqual(m.rail.railStep([0, 0], [3, 4], 1).map(v => +v.toFixed(6)), [0.6, 0.8]);
  }],
];
