// G8L-211 狩獵沉浸正式版 第 1 包：離場航線（ops/ro-stack/dashboard/odin-hunt-flight.mjs）的規則表：[名稱, rule(mod)]，mod 可以是變異體。
// 期望值出處：DESIGN-B.md §5.3（X 系列的高度、鏡片）、§4.6（甲乙的結構）、§7.5（速度上限的式子）、§2.8（待命的機器先飛）。
import assert from 'node:assert/strict';

const flat = { size: [400, 400], ground: () => 0, walkable: () => true };
const from = hero => ({ eye: [hero[0] - 6, hero[1] - 8, hero[2] + 6], aim: [hero[0], hero[1], hero[2] + 1], fov: 30 });
const plan = (mod, n, o = {}) => mod.planDeparture({ world: o.world ?? flat, hero: o.hero ?? [200, 200, 0], from: from(o.hero ?? [200, 200, 0]), n, front: [1, 0], mob: o.mob ?? null });
const samples = tr => { const list = []; for (let u = 0; u <= tr.end; u += 0.05) list.push(tr(u)); return list; };

export const FLIGHT_RULES = [
  ['速度上限的式子：離地高度 ×1.2、最高 24', mod => { assert.equal(mod.capAt(5), 6); assert.equal(mod.capAt(100), 24); assert.equal(mod.capAt(20), 24); assert.ok(Math.abs(mod.capAt(10) - 12) < 1e-9); assert.ok(mod.capAt(0) > 0, '貼地也不是 0（落地前還在動）'); }],
  ['軌：經過每個關鍵點、兩端夾住、定格點前後不衝過頭、鏡片與跟隨量跟著內插', mod => {
    const keys = [{ t: 0, e: [0, 0, 0], a: [0, 10, 0], fov: 30, stop: true, seg: 'A' }, { t: 2, e: [10, 0, 5], a: [10, 10, 0], fov: 50 }, { t: 4, e: [20, 10, 5], a: [30, 10, 0], fov: 50, follow: 1, seg: 'B' }, { t: 5, e: [20, 20, 2], a: [30, 20, 0], fov: 50, follow: 1, stop: true }];
    const tr = mod.track(keys);
    for (const k of keys) assert.deepEqual(tr(k.t).eye.map(v => +v.toFixed(6)), k.e);
    assert.deepEqual(tr(-1).eye, [0, 0, 0]); assert.deepEqual(tr(99).eye, [20, 20, 2]); assert.equal(tr.end, 5);
    assert.equal(tr(1).seg, 'A'); assert.equal(tr(4.5).seg, 'B'); assert.equal(tr(1).fov, 40); assert.equal(tr(3).follow, 0.5);
    assert.ok(tr(0.01).eye[0] < 0.01, '定格點起步是緩的（切線為零）'); assert.ok(tr(4.99).eye[1] <= 20.0001, '落地不衝過頭');
    assert.ok(tr(3).eye[0] > 10 && tr(3).eye[0] < 20, '中間是連續的');
  }],
  ['排時間：每段秒數＝長度 ÷（比例 × 兩端速度上限的平均）；dt 直接指定', mod => {
    const keys = mod.timed([{ e: [0, 0, 10], a: [0, 1, 0] }, { e: [24, 0, 10], a: [0, 1, 0], f: 0.5 }, { e: [24, 0, 10], a: [0, 1, 0], dt: 1.5 }, { e: [24, 12, 30], a: [0, 1, 0] }], () => 0, 2);
    assert.equal(keys[0].t, 2); assert.ok(Math.abs(keys[1].t - (2 + 24 / (0.5 * 12))) < 1e-9); assert.ok(Math.abs(keys[2].t - keys[1].t - 1.5) < 1e-9);
    assert.ok(Math.abs(keys[3].t - keys[2].t - Math.hypot(12, 20) / (mod.FLIGHT.cruise * (12 + 24) / 2)) < 1e-9, '高度不同的兩端取平均；預設巡航比例');
    const hill = mod.timed([{ e: [0, 0, 10], a: [0, 1, 0] }, { e: [10, 0, 10], a: [0, 1, 0], f: 1 }], () => 5); assert.ok(Math.abs(hill[1].t - 10 / 6) < 1e-9, '高度是「離地」高度');
  }],
  ['步調：照航線實際的速度與轉向，把這一幀的航線時間壓到上限以內；沒超就是 1', mod => {
    const v = (x, y, ax, ay) => ({ eye: [x, y, 10], aim: [ax, ay, 0] });
    assert.equal(mod.pace(v(0, 0, 0, 50), v(0.1, 0, 0.1, 50), 0.016, 10), 1, '慢的不壓');
    const fast = mod.pace(v(0, 0, 0, 50), v(1, 0, 1, 50), 0.016, 10); assert.ok(Math.abs(fast - (12 * 0.97) / (1 / 0.016)) < 1e-9, '超速：壓到上限的 97%');
    const turn = mod.pace(v(0, 0, 0, 50), v(0, 0, 5, 50), 0.016, 10), deg = Math.atan2(5, 50) * 180 / Math.PI; assert.ok(Math.abs(turn - (24 * 0.92) / (deg / 0.016)) < 1e-6, '轉太快：壓到每秒 24° 以內');
    assert.ok(mod.pace(v(0, 0, 0, 50), v(1, 0, 1, 50), 0.016, 10, 0.72) < fast, '冷卻段（貼限 4 秒之後）壓得更低');
    const tilt = mod.pace({ eye: [0, 0, 10], aim: [0, 50, 0] }, { eye: [0, 0, 10], aim: [0, 50, 5] }, 0.016, 10); assert.ok(tilt < 0.2, `只有俯仰在變也要壓（${tilt}）`);
    assert.equal(mod.pace(v(0, 0, 0, 50), v(1, 0, 1, 50), 0, 10), 1, '沒有時間就不算');
    assert.ok(Math.abs(mod.turnTo(350, 10) - 20) < 1e-9 && Math.abs(mod.turnTo(10, 350) + 20) < 1e-9, '最短轉向');
    const b = mod.bearing({ eye: [0, 0, 10], aim: [0, 17.3205, 0] }); assert.ok(Math.abs(b[0]) < 1e-9 && Math.abs(b[1] - 30) < 1e-3 && Math.abs(b[2] - 20) < 1e-3, '朝向：轉角、俯角、距離');
  }],
  ['甲乙輪流：偶數段甲（一條軌、一段播到底）、奇數段乙（吊臂、高空機、探索機、穿越機四條軌依序）', mod => {
    for (const n of [0, 2, 4]) { const p = plan(mod, n); assert.equal(p.variant, 'a'); assert.deepEqual(Object.keys(p.tracks), ['F']); assert.deepEqual(p.clips, [{ track: 'F', from: 0 }]); }
    for (const n of [1, 3]) { const p = plan(mod, n); assert.equal(p.variant, 'b'); assert.deepEqual(p.clips.map(c => c.track), ['F', 'H', 'E', 'V']); assert.deepEqual(p.clips.map(c => c.from), [0, 0.6, 0, 1.5], '待命的機器先飛：切過去時已經在運動中（§2.8）'); }
  }],
  ['路線點：離主角夠遠、在地圖內、八個方位都去過才重來；環繞方向每兩段對調', mod => {
    const seen = new Set(); for (let n = 0; n < 8; n++) { const p = plan(mod, n).point, d = Math.hypot(p[0] - 200, p[1] - 200); assert.ok(Math.abs(d - (n % 2 ? 62 : 56)) < 0.01, `路線點離主角 ${d}（甲 56、乙 62）`); seen.add(p.map(v => Math.round(v)).join()); }
    assert.equal(seen.size, 8);
    const corner = plan(mod, 0, { hero: [40, 40, 0] }).point; assert.ok(corner[0] >= 30 && corner[1] >= 30 && corner[0] <= 370 && corner[1] <= 370, '主角在角落：路線點仍在地圖內');
    assert.equal(plan(mod, 0, { world: { ...flat, size: [40, 40] }, hero: [20, 20, 0] }), null, '地圖太小：不飛');
    const spin = n => { const tr = plan(mod, n).tracks.H, c = tr(0.5).aim, a = tr(1).eye, b = tr(3).eye; return Math.sign((a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0])); };
    assert.equal(spin(1), -spin(3), '環繞方向每段離場對調（乙的高空機）');
  }],
  ['路線點挑開闊的地方：某個方位是樹林（不可走）就換下一個方位', mod => {
    const first = plan(mod, 0).point, forest = { ...flat, walkable: (x, y) => Math.hypot(x - first[0], y - first[1]) > 12 };
    const p = plan(mod, 0, { world: forest }).point; assert.ok(Math.hypot(p[0] - first[0], p[1] - first[1]) > 30, '換了方位');
    assert.ok(plan(mod, 0, { world: { ...flat, walkable: () => false } }), '整張圖都不可走：第二輪放寬，照樣有路線');
  }],
  ['航線的高度與鏡片照 §5.3：甲 50° 一顆、環繞 80～105 格看得到遠處、回程 4～8.5 格、落點 2.4 格；乙 高空機 40°、穿越機 50°、落點 2.8 格', mod => {
    const a = plan(mod, 0).tracks.F, list = samples(a), bySeg = id => list.filter(v => v.seg === id);
    assert.ok(list.slice(Math.floor(list.length * 0.2)).every(v => v.fov === 50), '甲：起飛之後一顆 50° 鏡頭');
    const top = Math.max(...bySeg('X6').map(v => v.eye[2])); assert.ok(top >= 80 && top <= 105, `環繞高度 ${top}`);
    const pitch = v => Math.atan2(v.eye[2] - v.aim[2], Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1])) * 180 / Math.PI;
    const ring = bySeg('X6').filter(v => v.eye[2] > 80); assert.ok(ring.every(v => pitch(v) >= 24 && pitch(v) <= 40), `環繞的俯角 ${Math.min(...ring.map(pitch)).toFixed(0)}～${Math.max(...ring.map(pitch)).toFixed(0)}（要看得到地平線）`);
    const back = bySeg('X8'); assert.ok(back.every(v => v.eye[2] >= 2.3 && v.eye[2] <= 8.6), `回程高度 ${Math.min(...back.map(v => v.eye[2]))}～${Math.max(...back.map(v => v.eye[2]))}`);
    const land = a(a.end); assert.ok(Math.abs(land.eye[2] - 2.4) < 1e-6 && Math.abs(Math.hypot(land.eye[0] - 200, land.eye[1] - 200) - 15) < 1e-6 && land.follow === 1, '落點＝N5b：高 2.4、離主角 15 格、跟著主角');
    assert.ok(list.filter(v => v.seg === 'LAND').every(v => v.follow > 0.999) && bySeg('X6').slice(-5).every(v => v.follow === 0), '落地那一段全程跟著主角；高空不跟');
    assert.ok(Math.abs(land.aim[0] - 200) < 1e-6 && Math.abs(land.aim[2] - 1.2) < 1e-6, '落點看主角');
    assert.ok(a.end >= 20 && a.end <= 45, `甲排出來 ${a.end.toFixed(1)} 秒`);
    const b = plan(mod, 1).tracks; assert.ok(samples(b.H).every(v => v.fov === 40 && v.eye[2] >= 80 && v.eye[2] <= 105)); assert.ok(samples(b.V).every(v => v.fov === 50));
    const n1 = b.V(b.V.end); assert.ok(Math.abs(n1.eye[2] - 2.8) < 1e-6 && Math.abs(Math.hypot(n1.eye[0] - 200, n1.eye[1] - 200) - 4.6) < 0.05, '乙的落點＝N1：主角左後 4.6 格、高 2.8');
    assert.ok(samples(b.E).some(v => v.eye[2] <= 1.9), '探索機降到怪的高度'); assert.ok(b.E(b.E.end).eye.some((v, k) => Math.abs(v - b.E(b.E.end - 2).eye[k]) > 0.2), '停下來看時仍在漂移，不准完全靜止');
  }],
  ['起飛從現在的畫面接著動（不切）：第一個關鍵點就是餘韻鏡的機位與鏡片', mod => {
    for (const n of [0, 1]) { const tr = plan(mod, n).tracks.F, v = tr(0), f = from([200, 200, 0]); assert.deepEqual([v.eye, v.aim, v.fov, v.seg], [f.eye, f.aim, 30, 'X1']); }
  }],
  ['低空段在不可走格（樹、牆、崖）上空拉高；附近有真怪時回程先看牠再看主角', mod => {
    const open = plan(mod, 0), woods = plan(mod, 0, { world: { ...flat, walkable: (x, y) => !(Math.hypot(x - 200, y - 200) > 20 && Math.hypot(x - 200, y - 200) < 40 && Math.hypot(x - open.point[0], y - open.point[1]) < 50) } });
    const lowest = p => Math.min(...samples(p.tracks.F).filter(v => v.seg === 'X8' && Math.hypot(v.eye[0] - 200, v.eye[1] - 200) > 22 && Math.hypot(v.eye[0] - 200, v.eye[1] - 200) < 38).map(v => v.eye[2]));
    assert.ok(lowest(open) < 9, `空地上貼著飛（${lowest(open)}）`); assert.ok(lowest(woods) > lowest(open) + 2, `樹林上空拉高（${lowest(woods)}）`);
    const withMob = plan(mod, 0, { mob: [205, 203, 0] }).tracks.F, looks = samples(withMob).filter(v => v.seg === 'X8').map(v => v.aim);
    assert.ok(looks.some(a => Math.hypot(a[0] - 205, a[1] - 203) < 0.5), '看到那隻怪'); assert.ok(Math.hypot(looks.at(-1)[0] - 200, looks.at(-1)[1] - 200) < 0.01, '最後看主角');
  }],
];
