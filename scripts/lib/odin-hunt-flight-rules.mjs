// G8L-211 狩獵沉浸正式版 第 1 包：離場航線（ops/ro-stack/dashboard/odin-hunt-flight.mjs）的規則表：[名稱, rule(mod)]，mod 可以是變異體。
// 期望值出處：DESIGN-B.md §5.3（X 系列的高度、鏡片）、§4.6（甲乙的結構、甲 20～35 秒）、§7.5（速度上限的式子）、§2.8（待命的機器先飛）、§3.2（F 機畫面四角不落到地圖外）；
// r2：藝術審查 g211-hunt-b-review1/REVIEW.md 擋合併 1（視錐不出圖、下降邊前進邊降）、3（乙落點看得到主角全身）、使用者 12/09「沿著地面快速穿梭回角色附近」
// （速度上限改看地面在畫面上的流速：往下看時就是 §7.5 原式）。
// camera-polish 2（使用者 12/22 參考片）：狩獵沉浸的遠處淡進天空，高空改成抬頭看地平線（上緣往下四分之一），地圖邊要在霧後面（那個方向 125 格＋離地高度還在圖裡）才准抬。
import assert from 'node:assert/strict';

const DEG = Math.PI / 180;
// 地面流速版的速度上限（規格的式子在測試這邊獨立算一次）：高度 ×1.2 ÷ (sin 下緣俯角 × sin 飛行方向與下緣視線的夾角)，兩個角都不小於 25°，最高 24。
export const flowOf = (height, dipDeg, slipDeg = 90) => Math.min(24, Math.min(24, 1.2 * Math.max(0.5, height)) / (Math.sin(Math.max(25, Math.min(90, dipDeg)) * DEG) * Math.sin(Math.max(25, Math.min(90, slipDeg)) * DEG)));

const flat = { size: [400, 400], ground: () => 0, walkable: () => true };
const from = hero => ({ eye: [hero[0] - 6, hero[1] - 8, hero[2] + 6], aim: [hero[0], hero[1], hero[2] + 1], fov: 30 });
const plan = (mod, n, o = {}) => mod.planDeparture({ world: o.world ?? flat, hero: o.hero ?? [200, 200, 0], from: from(o.hero ?? [200, 200, 0]), n, aspect: o.aspect ?? 0.46 });
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);
const samples = tr => { const list = []; for (let u = 0; u <= tr.end; u += 0.05) list.push(tr(u)); return list; };

export const FLIGHT_RULES = [
  ['速度上限的式子：離地高度 ×1.2、最高 24', mod => { assert.equal(mod.capAt(5), 6); assert.equal(mod.capAt(100), 24); assert.equal(mod.capAt(20), 24); assert.ok(Math.abs(mod.capAt(10) - 12) < 1e-9); assert.ok(mod.capAt(0) > 0, '貼地也不是 0（落地前還在動）'); }],
  ['速度上限看地面在畫面上的流速：往下看橫著飛＝原式；抬平往前飛放寬到 ÷sin²（下緣俯角）；橫著飛只放寬 ÷sin；再平也只當 25°；最高仍是 24', mod => {
    const look = (dip, fov = 50) => ({ eye: [0, 0, 5], aim: [0, 50, 5 - 50 * Math.tan(dip * DEG)], fov }); // 朝 +y 看，俯角 dip
    near(mod.flowCap(5, { eye: [0, 0, 5], aim: [0, 0.001, 0], fov: 50 }, [1, 0, 0]), 6, 1e-6, '垂直往下看、橫著飛：離地 5 格 → 每秒 6 格（§7.5 原式）');
    near(mod.flowCap(5, look(8), [0, 1, 0]), flowOf(5, 33, 33), 1e-6, '俯 8°、50° 鏡片（下緣俯角 33°）往前飛'); assert.ok(mod.flowCap(5, look(8), [0, 1, 0]) > 20, '貼地往前飛可以到每秒 20 格');
    near(mod.flowCap(3, look(8), [1, 0, 0]), flowOf(3, 33, 90), 1e-6, '同一個畫面橫著飛：地面橫向流過，只放寬 ÷sin');
    near(mod.flowCap(2, look(0, 30), [0, 1, 0]), flowOf(2, 25, 25), 1e-6, '平視 30° 鏡片（下緣俯角 15°）：當 25° 算，不再放寬');
    near(mod.flowCap(3, look(8)), flowOf(3, 33, 90), 1e-6, '沒給位移：當橫著飛（較嚴的那個）');
    assert.equal(mod.flowCap(40, look(8), [0, 1, 0]), 24); assert.equal(mod.flowCap(19, look(8), [0, 1, 0]), 24, '最高 24');
    near(mod.flowCap(5, look(60), [0, 0, -1]), flowOf(5, 85, 25), 1e-6, '朝著看的方向俯衝：夾角也只當 25°');
  }],
  ['畫面四角落在地面哪裡；朝天的視線是天空；壓俯角到四角都在範圍內', mod => {
    const fp = mod.footprint({ eye: [100, 100, 10], aim: [100, 110, 0], fov: 60 }, 0.5, 0); // 朝 +y、俯 45°
    near(fp[1][0], 100, 1e-9, '上緣中點在正前方'); near(fp[1][1], 100 + 10 / Math.tan(15 * DEG), 1e-6, '上緣俯 15°：落在 高度÷tan15° 外');
    assert.ok(fp[0][0] < 100 && fp[2][0] > 100 && fp[3][1] < fp[0][1], '左右、上下沒有反'); near(fp[0][0] + fp[2][0], 200, 1e-6, '左右對稱');
    assert.deepEqual(mod.footprint({ eye: [0, 0, 10], aim: [0, 10, 9], fov: 60 }, 0.5, 0).slice(0, 3), [null, null, null], '上緣朝天：天空');
    const inside = (x, y) => x >= 0 && y >= 0 && x <= 200 && y <= 200, eye = [100, 20, 50], aim = mod.fitAim(eye, 0, 30, 50, 0.46, inside, 0), dip = Math.atan2(50 - aim[2], aim[1] - 20) / DEG;
    assert.ok(dip > 30 && dip < 80, `俯 30° 時上緣落在 600 格外：要壓低（${dip}）`); assert.ok(mod.footprint({ eye, aim, fov: 50 }, 0.46, 0).every(p => p && inside(p[0], p[1])), '壓完四角都在圖內');
    near(aim[2], 0, 1e-6, '注視點在地面上'); near(aim[0], 100, 1e-6, '朝指定的方向看');
    const kept = mod.fitAim([100, 20, 10], 0, 60, 50, 0.46, inside, 0); near(Math.atan2(10, kept[1] - 20) / DEG, 60, 1e-6, '本來就在圖內：俯角不動');
    near(Math.atan2(50, Math.hypot(...mod.fitAim(eye, 0, 30, 50, 0.46, () => false, 0).slice(0, 2).map((v, k) => v - eye[k]))) / DEG, 80, 1e-6, '怎麼壓都出圖：最多 80°');
  }],
  ['抬頭的條件（camera-polish 2）：四角與上緣中點每一條視線，落在範圍裡、或那個方向走「離地高度＋125 格」還在地圖裡，才算露不出邊；沒給地圖（洞穴、沒有霧）就一定要落在範圍裡', mod => {
    const inside = (x, y) => x >= 30 && y >= 30 && x <= 370 && y <= 370, land = (x, y) => x >= 0 && y >= 0 && x <= 400 && y <= 400, look = (y, dip, z = 40) => ({ eye: [200, y, z], aim: [200, y + 100, z - 100 * Math.tan(dip * DEG)], fov: 50 });
    assert.equal(mod.framed(look(200, 13.5), 0.46, inside, 0, land), true, '往北還有 200 格（要 165）：可以看地平線'); assert.equal(mod.framed(look(200, 13.5), 0.46, inside, 0), false, '沒給地圖：不准抬頭');
    assert.equal(mod.framed(look(240, 13.5), 0.46, inside, 0, land), false, '往北只剩 160 格（要 165）：看得到地圖邊'); assert.equal(mod.framed(look(240, 13.5, 30), 0.46, inside, 0, land), true, '飛低 10 格（要 155）：邊在霧後面'); assert.equal(mod.framed(look(240, 13.5, 40), 0.46, inside, 15, land), true, '高度從主角腳下算');
    assert.equal(mod.framed(look(240, 55), 0.46, inside, 0, land), true, '往下看：四角都落在範圍裡就好');
    assert.equal(mod.framed({ eye: [300, 200, 40], aim: [300, 300, 16], fov: 50 }, 2.16, inside, 0, land), false, '橫式畫面寬：右上角那個方向（偏 42°）先碰到東邊'); assert.equal(mod.framed({ eye: [300, 200, 40], aim: [300, 300, 16], fov: 50 }, 0.46, inside, 0, land), true, '直式沒有');
    near(Math.atan2(40, Math.hypot(...mod.fitAim([200, 200, 40], 0, 13.5, 50, 0.46, inside, 0, 2, land).slice(0, 2).map((v, k) => v - 200))) / DEG, 13.5, 1e-6, '夠遠：俯角不動'); assert.ok(Math.atan2(40, mod.fitAim([200, 240, 40], 0, 13.5, 50, 0.46, inside, 0, 2, land)[1] - 240) / DEG > 30, '不夠遠：壓低');
  }],
  ['軌：經過每個關鍵點、兩端夾住、定格點前後不衝過頭、鏡片與跟隨量跟著內插', mod => {
    const keys = [{ t: 0, e: [0, 0, 0], a: [0, 10, 0], fov: 30, stop: true, seg: 'A' }, { t: 2, e: [10, 0, 5], a: [10, 10, 0], fov: 50 }, { t: 4, e: [20, 10, 5], a: [30, 10, 0], fov: 50, follow: 1, seg: 'B' }, { t: 5, e: [20, 20, 2], a: [30, 20, 0], fov: 50, follow: 1, stop: true }];
    const tr = mod.track(keys);
    for (const k of keys) assert.deepEqual(tr(k.t).eye.map(v => +v.toFixed(6)), k.e);
    assert.deepEqual(tr(-1).eye, [0, 0, 0]); assert.deepEqual(tr(99).eye, [20, 20, 2]); assert.equal(tr.end, 5);
    assert.equal(tr(1).seg, 'A'); assert.equal(tr(4.5).seg, 'B'); assert.equal(tr(1).fov, 40); assert.equal(tr(3).follow, 0.5); assert.equal(tr(3).fa, 0.5, '注視點的跟隨量沒寫＝同位置');
    const split = mod.track([{ t: 0, e: [0, 0, 5], a: [0, 9, 0], fov: 50, follow: 0, fa: 1 }, { t: 2, e: [9, 0, 5], a: [0, 9, 0], fov: 50, follow: 1, fa: 1 }]); assert.deepEqual([split(0).fa, split(1).fa, split(1).follow, split(9).fa], [1, 1, 0.5, 1], '看著主角的鏡頭：注視點全跟、位置慢慢跟');
    assert.ok(tr(0.01).eye[0] < 0.01, '定格點起步是緩的（切線為零）'); assert.ok(tr(4.99).eye[1] <= 20.0001, '落地不衝過頭');
    assert.ok(tr(3).eye[0] > 10 && tr(3).eye[0] < 20, '中間是連續的');
  }],
  ['排時間：每段秒數＝長度 ÷（比例 × 兩端速度上限的平均）；dt 直接指定', mod => {
    const keys = mod.timed([{ e: [0, 0, 10], a: [0, 0.001, 0] }, { e: [24, 0, 10], a: [24, 0.001, 0], f: 0.5 }, { e: [24, 0, 10], a: [24, 0.001, 0], dt: 1.5 }, { e: [24, 12, 30], a: [24, 12.001, 0] }], () => 0, 2); // 都垂直往下看
    assert.equal(keys[0].t, 2); assert.ok(Math.abs(keys[1].t - (2 + 24 / (0.5 * 12))) < 1e-9); assert.ok(Math.abs(keys[2].t - keys[1].t - 1.5) < 1e-9);
    const climb = Math.atan2(12, 20) / DEG; near(keys[3].t - keys[2].t, Math.hypot(12, 20) / (0.78 * (flowOf(10, 90, climb) + 24) / 2), 1e-9, '高度不同的兩端取平均；預設巡航比例 0.78；往上爬時地面流得慢（夾角小），上限照流速放寬');
    const lowFwd = mod.timed([{ e: [0, 0, 5], a: [0, 50, 5 - 50 * Math.tan(8 * DEG)], fov: 50 }, { e: [0, 30, 5], a: [0, 80, 5 - 50 * Math.tan(8 * DEG)], fov: 50, f: 1 }], () => 0); near(lowFwd[1].t, 30 / flowOf(5, 33, 33), 1e-6, '貼地往前飛照流速上限排時間');
    const hill = mod.timed([{ e: [0, 0, 10], a: [0, 0.001, 0] }, { e: [10, 0, 10], a: [10, 0.001, 0], f: 1 }], () => 5); assert.ok(Math.abs(hill[1].t - 10 / 6) < 1e-9, '高度是「離地」高度');
  }],
  ['步調：照航線實際的速度與轉向，把這一幀的航線時間壓到上限以內；沒超就是 1', mod => {
    const v = (x, y, ax, ay) => ({ eye: [x, y, 10], aim: [ax, ay, 0] });
    assert.equal(mod.pace(v(0, 0, 0, 50), v(0.1, 0, 0.1, 50), 0.016, 10), 1, '慢的不壓');
    const dip = Math.atan2(10, 50) / DEG + 25, fast = mod.pace(v(0, 0, 0, 50), v(1, 0, 1, 50), 0.016, 10); near(fast, (flowOf(10, dip, 90) * 0.97) / (1 / 0.016), 1e-9, '超速：壓到上限的 97%');
    const turn = mod.pace(v(0, 0, 0, 50), v(0, 0, 5, 50), 0.016, 10), deg = Math.atan2(5, 50) * 180 / Math.PI; assert.ok(Math.abs(turn - (24 * 0.92) / (deg / 0.016)) < 1e-6, '轉太快：壓到每秒 24° 以內');
    near(mod.pace(v(0, 0, 0, 50), v(0, 0, 5, 50), 0.016, 10, 0.97, 0.7), (24 * 0.7) / (deg / 0.016), 1e-6, '冷卻段：轉向也壓到七成');
    assert.ok(mod.pace(v(0, 0, 0, 50), v(1, 0, 1, 50), 0.016, 10, 0.72) < fast, '冷卻段（貼限 4 秒之後）壓得更低');
    const tilt = mod.pace({ eye: [0, 0, 10], aim: [0, 50, 0] }, { eye: [0, 0, 10], aim: [0, 50, 5] }, 0.016, 10); assert.ok(tilt < 0.2, `只有俯仰在變也要壓（${tilt}）`);
    assert.equal(mod.pace(v(0, 0, 0, 50), v(1, 0, 1, 50), 0, 10), 1, '沒有時間就不算');
    assert.ok(Math.abs(mod.turnTo(350, 10) - 20) < 1e-9 && Math.abs(mod.turnTo(10, 350) + 20) < 1e-9, '最短轉向');
    const b = mod.bearing({ eye: [0, 0, 10], aim: [0, 17.3205, 0] }); assert.ok(Math.abs(b[0]) < 1e-9 && Math.abs(b[1] - 30) < 1e-3 && Math.abs(b[2] - 20) < 1e-3, '朝向：轉角、俯角、距離');
  }],
  ['甲乙輪流，兩種都是一條飛到底、中間沒有換機（camera-polish 4，使用者 12/22：以前乙換三台機＝三刀）：起飛 → 環繞 → 下降 →（乙：在怪的高度看一下別處）→ 貼地回來 → 落點，依序各一段', mod => {
    for (const n of [0, 1, 2, 3, 4, 5]) { const p = plan(mod, n), segs = samples(p.track).map(v => v.seg).filter((id, i, all) => id !== all[i - 1]); assert.equal(p.variant, n % 2 ? 'b' : 'a'); assert.equal(typeof p.track, 'function', '一條軌'); assert.deepEqual(segs, n % 2 ? ['X1', 'X6', 'X3', 'X4', 'X8', 'LAND'] : ['X1', 'X6', 'X3', 'X8', 'LAND']); }
    for (const n of [1, 3, 5]) { const list = samples(plan(mod, n).track); for (let i = 1; i < list.length; i++) assert.ok(Math.hypot(...list[i].eye.map((x, k) => x - list[i - 1].eye[k])) <= 26 * 0.05, `乙第 ${n} 段 ${(i * 0.05).toFixed(1)} 秒跳了一下`); }
  }],
  ['路線點：離主角夠遠、在地圖內、八個方位都去過才重來；環繞方向每兩段對調', mod => {
    const seen = new Set(); for (let n = 0; n < 8; n++) { const p = plan(mod, n).point, d = Math.hypot(p[0] - 200, p[1] - 200); assert.ok(Math.abs(d - (n % 2 ? 62 : 56)) < 0.01, `路線點離主角 ${d}（甲 56、乙 62）`); seen.add(p.map(v => Math.round(v)).join()); }
    assert.ok(seen.size >= 7, `八段至少七個不同的路線點（乙從起飛那一側繞過去，背後那一邊到不了）：${seen.size}`);
    for (const n of [0, 1]) { const corner = plan(mod, n, { hero: [40, 40, 0] }).point; assert.ok(corner[0] >= 40 && corner[1] >= 40 && corner[0] <= 360 && corner[1] <= 360, '主角在角落：路線點仍在地圖內縮 40 格以內（最外圈是城牆與黑底）'); }
    assert.equal(plan(mod, 0, { world: { ...flat, size: [40, 40] }, hero: [20, 20, 0] }), null, '地圖太小：不飛');
    const spin = n => { const ring = samples(plan(mod, n).track).filter(v => v.seg === 'X6'), a = ring[10].eye, b = ring.at(-1).eye; return Math.sign((a[0] - 200) * (b[1] - 200) - (a[1] - 200) * (b[0] - 200)); };
    for (const pair of [[0, 2], [1, 3]]) assert.equal(spin(pair[0]), -spin(pair[1]), '環繞方向每兩段對調');
  }],
  ['路線點挑開闊的地方：某個方位是樹林（不可走）就換下一個方位', mod => {
    const first = plan(mod, 0).point, forest = { ...flat, walkable: (x, y) => Math.hypot(x - first[0], y - first[1]) > 12 };
    const p = plan(mod, 0, { world: forest }).point; assert.ok(Math.hypot(p[0] - first[0], p[1] - first[1]) > 15, '換了方位');
    for (const n of [0, 1]) { const edge = plan(mod, n, { hero: [200, 300, 0] }).point; const d = [200 - edge[0], 300 - edge[1]], l = Math.hypot(...d), room = Math.min(d[0] > 0 ? 200 * l / d[0] : d[0] < 0 ? -200 * l / d[0] : 1e9, d[1] > 0 ? 100 * l / d[1] : d[1] < 0 ? -300 * l / d[1] : 1e9);
      assert.ok(room >= 150, `回程朝主角看過去，他背後到圖緣只有 ${room.toFixed(0)} 格（北邊只有 100 格：不准從南邊來朝北看，會看到圖外）：${edge}`); }
    assert.ok(plan(mod, 0, { world: { ...flat, walkable: () => false } }), '整張圖都不可走：第二輪放寬，照樣有路線');
  }],
  ['航線的高度與鏡片照 §5.3（環繞高度 r2 改 35～50 格；camera-polish 2：環繞時地平線在上緣往下四分之一）：甲 50° 一顆、回程 4～6.5 格、落點 2.4 格離主角 15 格、全長 ≤ 35 秒；乙 高空 40°、貼地回程 50°、全長 ≤ 38 秒、落點離主角 10.5 格高 3 格（主角全身入鏡）', mod => {
    const a = plan(mod, 0).track, list = samples(a), bySeg = id => list.filter(v => v.seg === id);
    assert.ok(list.slice(Math.floor(list.length * 0.25)).every(v => v.fov === 50), '甲：起飛之後一顆 50° 鏡頭');
    const top = Math.max(...bySeg('X6').map(v => v.eye[2])); assert.ok(top >= 35 && top <= 50, `環繞高度 ${top}`);
    const pitch = v => Math.atan2(v.eye[2] - v.aim[2], Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1])) / DEG, ring = bySeg('X6').filter(v => v.eye[2] > 40);
    const line = v => 0.5 - Math.tan(pitch(v) * DEG) / (2 * Math.tan((v.fov / 2) * DEG)); // 地平線在畫面多高（0 上緣）
    assert.ok(ring.length > 10 && ring.every(v => line(v) >= 0.2 && line(v) <= 0.3), `環繞時地平線在上緣往下 ${Math.min(...ring.map(line)).toFixed(2)}～${Math.max(...ring.map(line)).toFixed(2)}（要約四分之一）`);
    const back = bySeg('X8'); assert.ok(back.length > 20 && back.every(v => v.eye[2] >= 2.3 && v.eye[2] <= 6.6), `回程高度 ${Math.min(...back.map(v => v.eye[2]))}～${Math.max(...back.map(v => v.eye[2]))}`);
    const land = a(a.end); assert.ok(Math.abs(land.eye[2] - 2.4) < 1e-6 && Math.abs(Math.hypot(land.eye[0] - 200, land.eye[1] - 200) - 15) < 1e-6 && land.follow === 1, '落點＝N5b：高 2.4、離主角 15 格、跟著主角');
    assert.ok(list.filter(v => v.seg === 'LAND').every(v => v.follow > 0.999) && bySeg('X6').slice(-5).every(v => v.follow === 0), '落地那一段全程跟著主角；高空不跟');
    assert.ok(a.end >= 20 && a.end <= 35, `甲排出來 ${a.end.toFixed(1)} 秒（§4.6：20～35）`);
    for (const n of [1, 3, 5]) { const b = plan(mod, n).track, all = samples(b), of = id => all.filter(v => v.seg === id); assert.ok(of('X6').every(v => v.fov === 40) && Math.max(...of('X6').map(v => v.eye[2])) >= 35 && Math.max(...of('X6').map(v => v.eye[2])) <= 50, '乙的環繞：40°、43 格高'); assert.ok(of('X8').at(-1).fov === 50 && of('LAND').every(v => v.fov === 50));
      assert.ok(b.end >= 20 && b.end <= 38, `乙排出來 ${b.end.toFixed(1)} 秒`); const end = b(b.end), far = Math.hypot(end.eye[0] - 200, end.eye[1] - 200, end.eye[2] - 0.8), size = 1.6 / (2 * far * Math.tan(25 * DEG));
      assert.ok(Math.abs(end.eye[2] - 3) < 1e-6 && Math.abs(Math.hypot(end.eye[0] - 200, end.eye[1] - 200) - 10.5) < 1e-6 && end.follow === 1, '乙的落點：離主角 10.5 格、高 3 格');
      assert.ok(size >= 0.1 && size <= 0.25, `乙落點主角佔畫面高度 ${size.toFixed(2)}：全身入鏡、身邊 4 格的怪也在畫面裡（審查擋合併 3：原本 3 格、佔六成）`);
      const look = of('X4').filter(v => v.eye[2] <= 1.9); assert.ok(look.length * 0.05 >= 2, `降到怪的高度只停 ${(look.length * 0.05).toFixed(1)} 秒`); assert.ok(Math.hypot(...look[0].eye.map((v, k) => v - look.at(-1).eye[k])) > 0.6, '停下來看時仍在漂移，不准完全靜止'); }
  }],
  ['回程（X8）與落點整段看著主角（注視點全跟著他；乙從看別處轉回來，貼地飛到一半以前就對著他）；甲從下降的後半起就對著他', mod => {
    for (const n of [0, 1, 2, 3]) { const p = plan(mod, n), all8 = samples(p.track).filter(v => v.seg === 'X8' || v.seg === 'LAND'), back = n % 2 ? all8.slice(Math.floor(all8.filter(v => v.seg === 'X8').length * 0.45)) : all8;
      assert.ok(back.length > 30 && back.every(v => v.fa > 0.999 && Math.hypot(v.aim[0] - 200, v.aim[1] - 200) < 0.01 && Math.abs(v.aim[2] - 1.2) < 0.01), `第 ${n} 段：回程有一幀沒看主角`); }
    const late = samples(plan(mod, 0).track).filter(v => v.seg === 'X3').slice(-40); assert.ok(late.every(v => v.fa > 0.999), '甲：下降的最後 2 秒注視點已經全跟著主角');
  }],
  ['甲是同一個旋向的螺旋：環繞到落地繞著主角只往一個方向轉、一直在前進（不停在原地轉頭）、下降至少 5 秒', mod => {
    for (const n of [0, 2, 4, 6]) {
      const tr = plan(mod, n).track, list = samples(tr).filter(v => v.seg === 'X6' || v.seg === 'X3' || v.seg === 'X8'), spin = n % 4 < 2 ? 1 : -1, ang = v => Math.atan2(v.eye[0] - 200, v.eye[1] - 200) / DEG;
      const ring = list.filter(v => v.seg !== 'X8' && v.follow < 0.5); let swept = 0, backward = 0;
      for (let i = 1; i < ring.length; i++) { const d = mod.turnTo(ang(ring[i - 1]), ang(ring[i])) * spin; swept += d; if (d < -0.05) backward++; }
      assert.ok(swept >= 110 && swept <= 270, `第 ${n} 段繞了 ${swept.toFixed(0)}°（至少看到地圖的三分之一圈，最多四分之三圈）`); assert.equal(backward, 0, `第 ${n} 段有 ${backward} 個取樣往回繞`);
      for (let i = 1; i < list.length; i++) { if (list[i].seg === 'X8' && Math.hypot(list[i].eye[0] - 200, list[i].eye[1] - 200) < 25) continue; const v = Math.hypot(...list[i].eye.map((x, k) => x - list[i - 1].eye[k])) / 0.05; assert.ok(v >= 4, `第 ${n} 段 ${list[i].seg} 排出來每秒只走 ${v.toFixed(1)} 格：在原地`); }
      const down = samples(tr).filter(v => v.seg === 'X3'); assert.ok(down.length * 0.05 >= 5, `下降只有 ${(down.length * 0.05).toFixed(1)} 秒（使用者 12/09：慢慢往下飛）`);
      assert.ok(down[0].eye[2] > 38 && down.at(-1).eye[2] < 16, '下降：從環繞高度降到樹梢');
    }
  }],
  ['高空的關鍵點露不出地圖外：每一條角落視線落在地圖內縮 30 格以內，或那個方向「離地高度＋125 格」還在地圖裡（邊在霧後面）——主角靠邊、直式橫式都一樣', mod => {
    for (const hero of [[200, 200, 0], [214, 300, 0], [100, 110, 0], [300, 90, 0]]) for (const aspect of [0.46, 2.16]) for (const n of [0, 1, 2, 3]) {
      const p = plan(mod, n, { hero, aspect }); let checked = 0;
      const tr = p.track; for (const k of tr.keys) { if (!['X6', 'X3'].includes(tr(k.t).seg) || k.e[2] - hero[2] < 20 || k.follow) continue; checked++;
        const fp = mod.footprint({ eye: k.e, aim: k.a, fov: k.fov }, aspect, hero[2]), [yaw, dip] = mod.bearing({ eye: k.e, aim: k.a }), t = Math.tan((k.fov / 2) * DEG), far = 125 + k.e[2] - hero[2];
        const behind = i => { const [x, y] = [[-1, 1], [0, 1], [1, 1], [-1, -1], [1, -1]][i], a = yaw * DEG + Math.atan2(x * t * aspect, Math.cos(dip * DEG) + y * t * Math.sin(dip * DEG)), q = [k.e[0] + Math.sin(a) * far, k.e[1] + Math.cos(a) * far]; return q.every(v => v >= -1e-6 && v <= 400 + 1e-6); }; // 這條視線的水平方位（獨立算）
        assert.ok(fp.every((q, i) => behind(i) || (q && q[0] >= 30 - 1e-6 && q[1] >= 30 - 1e-6 && q[0] <= 370 + 1e-6 && q[1] <= 370 + 1e-6)), `主角 ${hero}、比例 ${aspect}、第 ${n} 段：高 ${(k.e[2] - hero[2]).toFixed(0)} 格的關鍵點畫面出圖 ${JSON.stringify(fp)}`);
        assert.ok(k.e[0] >= 40 - 1e-6 && k.e[1] >= 40 - 1e-6 && k.e[0] <= 360 + 1e-6 && k.e[1] <= 360 + 1e-6, '機位離地圖邊緣至少 40 格'); }
      assert.ok(checked >= (aspect < 1 ? 4 : 1), `只檢查到 ${checked} 個高空關鍵點`); // 橫式畫面寬：靠邊時降到 20 格以下的不在這條裡
    }
  }],
  ['起飛（camera-polish 2）：往後退著升，看主角的俯角一直 ≤ 31°、他在畫面下半，地平線一直在畫面裡——從貼地、平視、俯視的鏡頭起飛都一樣（以前貼著他往上爬，壓到 55°，整段只看得到地板）', mod => {
    for (const n of [0, 1]) for (const [d, h] of [[3, 1.4], [7, 0.45], [5, 2.6], [12, 2.4]]) { const p = mod.planDeparture({ world: flat, hero: [200, 200, 0], from: { eye: [200 - d * 0.6, 200 - d * 0.8, h], aim: [200, 200, 0.8], fov: 40 }, n, aspect: 0.46 }), tr = p.track, list = samples(tr).filter((v, i) => i * 0.05 > 1.6 && v.seg === 'X1'); // 前 1.6 秒還在從起飛前的鏡頭抬起來
      assert.ok(list.length > 20, `第 ${n} 段：起飛只有 ${list.length} 個取樣`);
      for (const v of list) { const far = Math.hypot(v.eye[0] - 200, v.eye[1] - 200), see = Math.atan2(v.eye[2] - 0.8, far) / DEG, dip = Math.atan2(v.eye[2] - v.aim[2], Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1])) / DEG;
        assert.ok(see <= 31, `從 ${d} 格外高 ${h} 起飛：看主角俯 ${see.toFixed(0)}°`); assert.ok(dip <= v.fov / 2 - 3, `從 ${d} 格外高 ${h} 起飛：俯 ${dip.toFixed(0)}°，畫面上緣看不到地平線`); assert.ok(see - dip <= v.fov * 0.3, `他掉出畫面下緣（中線下 ${(see - dip).toFixed(0)}°）`); }
      const end = list.at(-1); assert.ok(Math.hypot(end.eye[0] - 200, end.eye[1] - 200) >= 24, '退得夠遠才進環繞');
      const ks = tr.keys.slice(1, 4), away = k => Math.hypot(k.e[0] - 200, k.e[1] - 200); for (let i = 1; i < 3; i++) assert.ok(Math.log(away(ks[i]) / away(ks[i - 1])) / (ks[i].t - ks[i - 1].t) <= 0.31, `從 ${d} 格外高 ${h} 起飛：第 ${i} 段每秒遠了 ${(100 * (Math.exp(Math.log(away(ks[i]) / away(ks[i - 1])) / (ks[i].t - ks[i - 1].t)) - 1)).toFixed(0)}%`);
    }
    const high = mod.planDeparture({ world: flat, hero: [200, 200, 0], from: { eye: [192, 190, 13], aim: [200, 200, 0.8], fov: 30 }, n: 0, aspect: 0.46 }).track.keys[3]; assert.ok(high.e[2] >= 15 && Math.atan2(high.e[2] - high.a[2], Math.hypot(high.a[0] - high.e[0], high.a[1] - high.e[1])) / DEG <= 16, '從高位鏡起飛：退到最後也抬頭了');
  }],
  ['起飛的方向：回頭看過去是近的地圖邊就轉向內陸（不然鏡頭得壓低、看不到天）；後面都是樹冠就挑旁邊空的；都一樣空就不轉', mod => {
    const end = (hero, eye, world = flat) => { const k = mod.planDeparture({ world, hero, from: { eye, aim: [hero[0], hero[1], 1], fov: 40 }, n: 0, aspect: 0.46 }).track.keys[3], back = Math.atan2(k.e[0] - hero[0], k.e[1] - hero[1]) / DEG; return [back, k]; };
    near(end([200, 200, 0], [194, 200, 2])[0], -90, 1e-6, '中央：照現在的方向退'); const [b, k] = end([300, 200, 0], [294, 200, 2]), a = (b + 180) * DEG, far = 125 + k.e[2]; // 往東看只有 100 格
    assert.ok(k.e[0] + Math.sin(a) * far <= 400 && k.e[0] + Math.sin(a) * far >= 0 && k.e[1] + Math.cos(a) * far <= 400 && k.e[1] + Math.cos(a) * far >= 0, `靠東邊：轉到 ${b.toFixed(0)}°，回頭看過去還是地圖邊`); assert.ok(Math.abs(mod.turnTo(-90, b)) <= 90, '最多轉 90°');
    const crowns = { ...flat, tops: (x, y) => (x < 197 && x > 160 && Math.abs(y - 200) < 12 ? 9 : 0) }, [c] = end([200, 200, 0], [194, 200, 2], crowns); assert.ok(Math.abs(mod.turnTo(-90, c)) >= 30, `正後方是一片樹冠：退的方向 ${c.toFixed(0)}°`);
  }],
  ['乙的下降（camera-polish 2）：往前看、朝內陸那一側飛，順著環繞的方向滑進去、不掉頭——主角在中央或靠任一邊，下降的整段地平線都在畫面裡（以前盯著腳下，俯 24～44°）', mod => {
    for (const hero of [[200, 200, 0], [300, 200, 0], [200, 300, 0], [320, 320, 0], [70, 200, 0]]) for (const n of [1, 3, 5, 7]) { const v = samples(mod.planDeparture({ world: flat, hero, from: from(hero), n, aspect: 0.46 }).track).filter(s => s.seg === 'X3'), dip = Math.max(...v.map(s => mod.bearing(s)[1]));
      assert.ok(v.length > 40 && dip <= 18, `主角 ${hero.slice(0, 2)} 第 ${n} 段：探索機俯到 ${dip.toFixed(0)}°`); assert.ok(v[0].eye[2] > 18 && v.at(-1).eye[2] < 6, '從 21 格慢慢降到怪的高度');
      const all = samples(mod.planDeparture({ world: flat, hero, from: from(hero), n, aspect: 0.46 }).track), i = all.findIndex(q => q.seg === 'X3'), go = k => Math.atan2(all[k].eye[0] - all[k - 6].eye[0], all[k].eye[1] - all[k - 6].eye[1]) / DEG; if (hero.every(v => v === 0 || (v >= 100 && v <= 300))) assert.ok(Math.abs(mod.turnTo(go(i - 2), go(i + 12))) <= 75, `主角 ${hero.slice(0, 2)} 第 ${n} 段：從環繞接下降時飛行方向轉了 ${Math.abs(mod.turnTo(go(i - 2), go(i + 12))).toFixed(0)}°`); }
  }],
  ['山區：主角在谷底、周圍的山高 60 格——高空的每一刻都高過附近的地面，不鑽進山裡（以前高度只從他腳下算，鏡頭在山體裡慢慢爬四十幾秒）', mod => {
    const hill = (x, y) => 60 * Math.min(1, Math.max(0, (Math.hypot(x - 200, y - 200) - 25) / 30)), world = { ...flat, ground: hill };
    for (const n of [0, 1, 2, 3]) for (const v of samples(mod.planDeparture({ world, hero: [200, 200, 0], from: from([200, 200, 0]), n, aspect: 0.46 }).track)) if (v.seg === 'X6' || v.seg === 'X3') assert.ok(v.eye[2] >= hill(v.eye[0], v.eye[1]) + 1.5, `第 ${n} 段 ${v.seg}：鏡頭高 ${v.eye[2].toFixed(0)}，那裡的地面 ${hill(v.eye[0], v.eye[1]).toFixed(0)}`);
  }],
  ['回程遇到樹往旁邊讓、從樹與樹之間穿過去；只有樹冠蓋著（樹幹在別處）就壓低從底下穿，不硬拉高', mod => {
    const tree = (x, y) => Math.hypot(((x % 11) + 16.5) % 11 - 5.5, ((y % 11) + 16.5) % 11 - 5.5), wood = { ...flat, walkable: (x, y) => tree(x, y) > 1.2, tops: (x, y) => (tree(x, y) < 2.5 ? 12 : 0) }; // 每 11 格一棵的林子：直直飛一定會撞到
    for (let n = 0; n < 8; n++) { const tr = plan(mod, n, { world: wood, hero: [203, 204, 0] }).track, i = tr.keys.findIndex(k => k.seg === 'X8'), way = i < 0 ? [] : tr.keys.slice(i, i + 6).filter(k => !k.land); assert.ok(way.every(k => k.e[2] <= 6.6 && tree(k.e[0], k.e[1]) > 2.5), `第 ${n} 段在林子裡：回程高 ${way.map(k => k.e[2].toFixed(1))}、離樹 ${way.map(k => tree(k.e[0], k.e[1]).toFixed(1))}`); }
    const roof = plan(mod, 0, { world: { ...flat, tops: () => 12 } }).track.keys.filter(k => k.seg === 'X8' || k.follow > 0).filter(k => k.e[2] < 13 && Math.hypot(k.e[0] - 200, k.e[1] - 200) > 16 && Math.hypot(k.e[0] - 200, k.e[1] - 200) < 57); assert.ok(roof.length >= 4 && roof.every(k => k.e[2] <= 3), `整片樹冠、地面可走：${roof.map(k => k.e[2].toFixed(1))}（從底下穿）`);
  }],
  ['起飛從現在的畫面接著動（不切）：第一個關鍵點就是餘韻鏡的機位與鏡片', mod => {
    for (const n of [0, 1]) { const tr = plan(mod, n).track, v = tr(0), f = from([200, 200, 0]); assert.deepEqual([v.eye, v.aim, v.fov, v.seg], [f.eye, f.aim, 30, 'X1']); }
  }],
  ['回程挑沒有樹的走廊貼地飛；整張圖都是樹時拉到樹梢以上', mod => {
    const lowest = p => Math.min(...samples(p.track).filter(v => v.seg === 'X8' && Math.hypot(v.eye[0] - 200, v.eye[1] - 200) > 22 && Math.hypot(v.eye[0] - 200, v.eye[1] - 200) < 50).map(v => v.eye[2]));
    const highest = p => Math.max(...samples(p.track).filter(v => v.seg === 'X8').map(v => v.eye[2]));
    const open = plan(mod, 0); assert.ok(highest(open) < 6.6, `空地上貼著飛（${highest(open)}）`);
    const woods = plan(mod, 0, { world: { ...flat, walkable: () => false } }); assert.ok(lowest(woods) > 12, `樹林上空拉高（${lowest(woods)}）`);
    // 一排樹擋在偏好的那條回程上、只擋擺向的那一側：換另一側擺，仍然貼地
    const P = open.point, mid = [(P[0] + 200) / 2, (P[1] + 200) / 2], keys = open.track.keys.filter(k => k.seg === 'X8' || k.follow), bulge = keys.find(k => Math.hypot(k.e[0] - mid[0], k.e[1] - mid[1]) < 9).e;
    const tree = plan(mod, 0, { world: { ...flat, walkable: (x, y) => Math.hypot(x - bulge[0], y - bulge[1]) > 2.5 } });
    assert.ok(highest(tree) < 6.6, `樹只擋一側：繞開它、不拉高（${highest(tree)}）`);
  }],
];
