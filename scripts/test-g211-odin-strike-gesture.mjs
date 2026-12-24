// G8L-211 諸神黃昏斷界：收圈以外的四種節奏手勢（odin-strike-gesture.mjs）。假時鐘，不開瀏覽器。
// 期望的出處＝g211-strike-gestures prompt.txt（五種玩法、R2 難度與抽籤；連點 ±130／±220 中控 12/23）與 g211-strike-timing prompt.txt（判定 ±80／±160／±500、中心早 40 毫秒、沉浸 8 條）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as G from '../ops/ro-stack/dashboard/odin-strike-gesture.mjs';
import { shapePath } from '../ops/ro-stack/dashboard/odin-strike-path.mjs';

const KINDS = ['tap', 'slide', 'back', 'spin', 'hold'], SIZES = [[393, 852], [390, 700], [375, 553], [360, 640], [430, 932], [852, 393]];
const rng = seed => () => { seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32; };
const MOBS = [[90, 420], [150, 470], [290, 430], [320, 300], [200, 520], [110, 300]].map(([x, y], i) => ({ id: i + 1, x, y, prey: true }));
const world = (w = 393, h = 852, mobs = MOBS) => ({ size: { w, h }, goal: { x: w / 2, y: h * 0.5, r: Math.min(w, h) * 0.2 }, mobs });
const lay = (kind, seed = 5) => { for (let i = seed; ; i++) { const l = G.layout(kind === 'back' ? 'slide' : kind, { ...world(), rnd: rng(i * 7919) }); if (l.kind === kind) return l; } }; // 折返是滑條的一半機會：抽到為止
// 機器手指照 how 玩一輪；step 毫秒一格
function play(kind, how = {}, { step = 8, l = lay(kind), hand = G.bot, until = 6000 } = {}) {
  let t = 0, down = false, out = null; const beats = [], act = G.createAct({ lay: l, start: 0, beat: (name, i, ahead) => beats.push([name, t + ahead]) }), lead = G.PLAN[kind].free ? 96 : 0;
  for (; t < until && !out; t += step) { const p = hand(l, t - lead, how); if (p.down && !down) out = act.down(p.x, p.y, t); else if (p.down) { act.move(p.x, p.y); out = act.tick(t); } else out = down ? act.up(t) : act.tick(t); down = p.down; }
  return { out, act, beats, lead, t: t - step };
}
const TIME = { miss: { dt: -620 }, good: { dt: 300 }, great: { dt: -125 }, perfect: {} }, TRACK = { miss: { cover: 0.3 }, good: { cover: 0.62 }, great: { cover: 0.87 }, perfect: {} };
const HOW = { tap: { ...TIME, great: { dt: -180 } }, hold: TIME, slide: TRACK, back: TRACK, spin: { miss: { dt: -800 }, good: { dt: -450 }, great: { dt: -180 }, perfect: {} } };

test('四種手勢（滑條兩款）× 四級都判對；手機掉到 30 格也一樣；前三級一定有刀路、MISS 一定沒有', () => {
  for (const kind of KINDS) for (const [want, how] of Object.entries(HOW[kind])) for (const step of [8, 33]) {
    const { out } = play(kind, how, { step }); assert.equal(out?.grade, want, `${kind} ${want} 一格 ${step} → ${JSON.stringify(out)}`); assert.equal(Boolean(out.line), want !== 'miss', `${kind} ${want} 刀路`); }
});
test('判定寬度與中心：±80／±160／±500，早 40 毫秒＝正中；連點看三下平均差 ±130／±220', () => {
  for (const [dt, want] of [[80, 'perfect'], [81, 'great'], [-160, 'great'], [-161, 'good'], [500, 'good'], [-501, 'miss']]) assert.equal(G.judge(dt), want);
  const act = G.createAct({ lay: lay('hold'), start: 0 }); act.down(60, 600, 100); for (let t = 110; t < 1560; t += 10) act.tick(t); assert.equal(act.up(100 + 1500 - 40).dt, 0); // 鼓在 1500，早 40 放手＝正中
  for (const [dt, want] of [[-127, 'perfect'], [-133, 'great'], [-217, 'great'], [-223, 'good']]) assert.equal(play('tap', { dt }, { step: 1 }).out.grade, want, `連點 ${dt}`);
  const l = lay('tap'), taps = G.createAct({ lay: l, start: 0 }); taps.down(...l.spots[0], 960 + 200); taps.down(...l.spots[1], 1460 - 200); const mix = taps.down(...l.spots[2], 1660); // 一早一晚不能互相抵銷
  assert.deepEqual([mix.grade, Math.round(mix.value), mix.dts], ['good', 233, [200, -200, -300]]);
});
test('轉盤按住就自己轉（使用者 12/24：不要畫圈）：按哪裡、手指動不動都一樣；一直不放 1.5 秒自己出招＝Perfect；提早放手用轉到的算；越按越快', () => {
  const { out, t, lead } = play('spin', { dt: 900 }); assert.equal(out.grade, 'perfect'); assert.ok(t - lead >= 1500 && t - lead < 1520, `第 ${t - lead} 毫秒出招`);
  const hold = (f, ms) => play('spin', {}, { hand: (l, u) => ({ ...f(l, u), down: u >= 0 && u < ms }) }).out, still = () => ({ x: 20, y: 800 }), round = (l, u) => ({ x: l.c[0] + Math.cos(u / 90) * 90, y: l.c[1] + Math.sin(u / 90) * 90 });
  for (const f of [still, round]) for (const [ms, want] of [[700, 'miss'], [1000, 'good'], [1300, 'great'], [1460, 'perfect'], [9000, 'perfect']]) assert.equal(hold(f, ms).grade, want, `按 ${ms} 毫秒`);
  const act = G.createAct({ lay: lay('spin'), start: 0 }); act.down(20, 800, 100); const at = [400, 800, 1200].map(ms => { for (let k = act.state(0).u ?? 0; k <= ms; k += 50) act.tick(100 + k); return act.state(100 + ms).turns; }); assert.ok(at[1] - at[0] > at[0] && at[2] - at[1] > at[1] - at[0], `越轉越快 ${at}`);
});
test('出招之後手指才離開：每種都只有一次結果（轉盤時間到自己出招，手通常晚零點幾秒才放；算兩次＝出招兩次，畫面會停住回不來）', () => {
  for (const kind of KINDS) for (const [want, how] of Object.entries(HOW[kind])) { if (want === 'miss') continue; const { out, act, t } = play(kind, kind === 'spin' ? { dt: 400 } : how), l = act.lay; assert.ok(out, `${kind} ${want}`); for (let i = 1; i < 60; i++) { act.move(300 + i, 500); assert.equal(act.tick(t + i * 8), null); } assert.equal(act.up(t + 490), null, `${kind} ${want}：放手又算了一次`); assert.equal(act.down(...(l.spots?.[0] ?? [80, 500]), t + 520), null); }
});
test('沒碰不算；點錯地方不算；畫面卡住超過一拍＝這一輪重來、不算 MISS', () => {
  const none = () => ({ x: 0, y: 0, down: false }); for (const kind of KINDS) assert.equal(play(kind, {}, { hand: none, until: 9000 }).out, null, kind);
  const l = lay('tap'), act = G.createAct({ lay: l, start: 0 }); assert.equal(act.down(l.spots[0][0], l.spots[0][1] - l.reach - 1, 960), null); assert.equal(act.state(960).dts.length, 0); assert.equal(act.down(...l.spots[0], 965), null); assert.equal(act.state(965).dts.length, 1);
  assert.equal(act.tick(1465), null); assert.equal(act.tick(2100), null); assert.equal(act.state(2100).u, 0);
  for (const kind of ['spin', 'hold']) { const a = G.createAct({ lay: lay(kind), start: 0 }); a.down(80, 500, 100); a.tick(300); assert.equal(a.tick(1200), null); assert.equal(a.state(1200).u, null, `${kind} 卡住＝等玩家重新按`); }
});
test('點了一半沒點完、蓄力一直不放＝MISS', () => {
  const l = lay('tap'), act = G.createAct({ lay: l, start: 0 }); act.down(...l.spots[0], 960); let out = null; for (let t = 970; t < 2600 && !out; t += 10) out = act.tick(t); assert.equal(out.grade, 'miss'); { const { out: late, t, lead } = play('hold', { dt: 2000 }); assert.equal(late.grade, 'miss'); assert.ok(t - lead < 1980, `不等他放手：第 ${t - lead} 毫秒`); }
});
test('滑條：手指慢半拍（130 毫秒）又偏一點，照樣跟得到；已經不可能跟到一半就馬上 MISS，不等球跑完', () => {
  const slow = (l, u) => { const [x, y] = G.ballAt(l, u - 130); return { x: x + 24, y: y + 24, down: u >= 960 && u < 3200 }; }; for (const kind of ['slide', 'back']) assert.equal(play(kind, {}, { hand: slow }).out.grade, 'perfect', kind); const { t } = play('slide', { cover: 0.3 }); assert.ok(t < 2300, `第 ${t} 毫秒`);
});
test('MISS：同一個位置再來一輪會中；轉盤、蓄力兩次開始至少隔 3 秒（光敏）', () => {
  for (const kind of KINDS) {
    const P = G.PLAN[kind], l = lay(kind), where = JSON.stringify(l), act = G.createAct({ lay: l, start: 0 }), second = P.loop ?? 3008; let t = 0;
    const one = (from, how) => { let down = false; for (; t < from + 5000; t += 8) { const p = G.bot(l, t - from, how), o = p.down && !down ? act.down(p.x, p.y, t) : p.down ? (act.move(p.x, p.y), act.tick(t)) : down ? act.up(t) : act.tick(t); down = p.down; if (o) { t += 8; return o; } } return null; };
    assert.equal(one(0, HOW[kind].miss).grade, 'miss'); for (; t < second; t += 8) { if (P.free && t > 2900) act.down(80, 500, t - 4); assert.equal(act.tick(t), null); if (t < 2990 && P.free) assert.notEqual(act.state(t).deadAt, null, `${kind} 3 秒內不能再開始`); }
    assert.equal(JSON.stringify(l), where); assert.equal(one(second, {})?.grade, 'perfect', `${kind} 下一輪`);
  }
});
test('鼓：每一下只排一次、落在拍子上，最後一下是重鼓', () => {
  for (const kind of KINDS) { const { beats, lead } = play(kind, kind === 'spin' ? {} : kind === 'hold' || kind === 'tap' ? { dt: 200 } : { cover: 0.87 }), want = G.PLAN[kind].beats; assert.equal(beats.length, want.length, kind); beats.forEach(([name, at], i) => { assert.equal(name, want[i][1]); assert.ok(Math.abs(at - lead - want[i][0]) <= 8, `${kind} 第 ${i} 下 ${at - lead}≠${want[i][0]}`); }); assert.equal(beats.at(-1)[0], 'lub'); }
});
test('位置：各種手機直式橫式都在安全區；三個圈在看得見、可打的怪身上、彼此不重疊；不到三隻＝排不出來', () => {
  for (const [w, h] of SIZES) for (let seed = 1; seed < 40; seed++) {
    const r = rng(seed), mobs = Array.from({ length: 14 }, (_, id) => ({ id, x: r() * w * 1.2 - w * 0.1, y: r() * h * 1.2 - h * 0.1, prey: id % 5 !== 0 })), at = { size: { w, h }, goal: { x: w * (0.3 + 0.4 * r()), y: h * (0.4 + 0.15 * r()), r: Math.min(w, h) * 0.2 }, mobs };
    for (const kind of ['tap', 'slide', 'spin', 'hold']) {
      const l = G.layout(kind, { ...at, rnd: r }); if (!l) { assert.equal(kind, 'tap'); continue; } const R = l.R ?? 0, pts = l.spots ?? l.track ?? [[l.c[0] - R, l.c[1]], [l.c[0] + R, l.c[1]], [l.c[0], l.c[1] - R], [l.c[0], l.c[1] + R]]; for (const [x, y] of pts) assert.ok(x >= 36 && x <= w - 36 && y >= 40 && y <= h - 40, `${kind} ${w}×${h} ${x | 0},${y | 0}`); if (kind === 'spin') assert.ok(R > 44, `轉盤夠大 ${R | 0}`);
      if (l.spots) { l.ids.forEach((id, i) => { const m = mobs.find(q => q.id === id); assert.ok(m.prey); assert.deepEqual(l.spots[i], [m.x, m.y]); }); for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) assert.ok(Math.hypot(l.spots[a][0] - l.spots[b][0], l.spots[a][1] - l.spots[b][1]) >= l.r * 2.6); }
    } }
  assert.equal(G.layout('tap', world(393, 852, MOBS.slice(0, 2))), null); assert.equal(G.layout('tap', world(393, 852, MOBS.map(m => ({ ...m, prey: false })))), null);
});
test('鏡頭推拉、怪走動：圈跟著怪、轉盤與蓄力跟著主角；怪不見了留在原地', () => {
  const l = lay('tap'), id = l.ids[1], was = l.spots.map(p => [...p]); G.follow(l, { goal: null, mobs: [{ id, x: 200, y: 400 }] }); assert.deepEqual(l.spots, [was[0], [200, 400], was[2]]); const s = lay('spin'); G.follow(s, { goal: { x: 170, y: 400 } }); assert.deepEqual(s.c, [170, 400]);
});
test('刀路：本體吃得下（不打結、離原本的線不遠）——連點、滑條、轉盤的弧、蓄力的直線', () => { // odin-strike-path.mjs shapePath；null＝夠直，走本體原本的直刀
  for (const [w, h] of [[393, 852], [852, 393]]) for (let seed = 1; seed < 30; seed++) {
    const r = rng(seed), mobs = Array.from({ length: 14 }, (_, id) => ({ id, x: r() * w, y: r() * h, prey: true }));
    for (const kind of ['tap', 'slide', 'spin', 'hold']) for (const sign of [1, -1]) {
      const l = G.layout(kind, { ...world(w, h, mobs), rnd: r }); if (!l) continue; const line = G.cutOf(l, { finger: [90, 300], sign }), shape = shapePath(line.map(([x, y], i) => ({ x, y, t: i * 12 })), Math.min(w, h) / 430), [a, b] = [line[0], line.at(-1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!shape) { for (const p of line) assert.ok(Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / d < 0.12 * d, `${kind} ${w}×${h} 種子 ${seed}：不直，本體又救不回來`); continue; }
      const off = Math.max(...line.map(p => Math.min(...shape.map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))))); assert.ok(off < 48, `${kind} ${w}×${h} 種子 ${seed} 離 ${off | 0} px`);
    } }
});
test('抽籤 1000 次：收圈、連點、轉盤、蓄力機會一樣（使用者 12/24 拿掉沿軌跡走的滑條）、不連續兩次同一種、排不出來的不抽', () => {
  const r = rng(2026), n = {}; let last = null; for (let i = 0; i < 1000; i++) { const g = G.drawGesture(last, r); assert.notEqual(g, last); n[g] = (n[g] ?? 0) + 1; last = g; } for (const g of G.GESTURES) assert.ok(n[g] > 190 && n[g] < 310, `${g} ${n[g]}`); assert.deepEqual(Object.keys(n).sort((a, b) => (a < b ? -1 : 1)), ['hold', 'ring', 'spin', 'tap']);
  last = null; for (let i = 0; i < 200; i++) { last = G.drawGesture(last, r, g => g !== 'tap'); assert.notEqual(last, 'tap'); }
});

// ---- 接線：假的斷界（畫面左上角在 140,90）----
function rig(kind, { shown = new Set([...KINDS, 'spin-hold']), mobs = MOBS, goal = world().goal } = {}) {
  const land = [], beats = [], count = { redraw: 0, size: 0, view: 0, mobs: 0 }; let t = 0; const g = G.createGesture({ env: { size: () => { count.size++; return { left: 140, top: 90, w: 393, h: 852 }; }, view: () => { count.view++; return { w: 393, h: 852 }; }, goal: () => goal, mobs: () => { count.mobs++; return mobs; }, beat: name => beats.push(name), land: r => land.push(r), redraw: () => count.redraw++, shown }, now: () => t, rnd: rng(11) });
  const run = (ms, how) => { let down = false, from = null; for (const end = t + ms; t < end; t += 10) {
    g.set(true, kind, t); const s = g.scene(t); if (how && s?.live) { const free = s.plan.free; if (free && s.open && from === null) from = t + 50; const p = free ? (from === null ? { down: false } : G.bot(s.lay, t - from, how)) : G.bot(s.lay, s.u ?? -999, how); if (p.down && !down) g.down(p.x + 140, p.y + 90, t); else if (p.down) g.move(p.x + 140, p.y + 90); else if (down) g.up(t); down = p.down; }
    g.tick(t); if (how && land.length) return; } };
  return { g, land, beats, count, run, stall(ms) { t += ms; }, get t() { return t; } };
}
test('接線：命中只交一次結果，刀路是頁面座標；收圈時完全不插手', () => {
  for (const kind of ['tap', 'slide', 'spin', 'hold']) { const r = rig(kind); r.run(9000, {}); assert.equal(r.land.length, 1, kind); assert.equal(r.land[0].grade, 'perfect'); const { hit } = r.g.scene(r.t); assert.equal(r.land[0].lay, hit.lay, '排在哪也一起交（第二刀、整圈、等級字要用）'); assert.deepEqual(r.land[0].cuts[0].map(p => [p.x - 140, p.y - 90].map(Math.round)), hit.line.map(p => p.map(Math.round))); assert.ok(r.land[0].cuts[0].every((p, i) => p.t === i * 12)); r.g.set(false, kind, r.t); assert.equal(r.g.active(), false); assert.equal(r.land.length, 1); }
  const r = rig('ring'); r.run(3000); r.g.down(100, 100, r.t); assert.deepEqual([r.g.active(), r.g.steady(r.t), r.g.scene(r.t), r.land.length + r.beats.length], [false, false, null, 0]);
});
test('一直沒斬：每格只問寬高、不量版面，怪的位置只有連點才問（問一次就把每隻怪投影一遍）；連點的圈照樣跟著怪走，手指落在哪照舊現問（g211-fps-main）', () => {
  for (const kind of ['tap', 'slide', 'spin', 'hold']) {
    const mobs = MOBS.map(m => ({ ...m })), r = rig(kind, { mobs }); r.run(100); Object.assign(r.count, { size: 0, view: 0, mobs: 0 }); r.run(1000); assert.deepEqual([r.count.size, r.count.view, r.count.mobs], [0, 100, kind === 'tap' ? 100 : 0], kind);
    const { lay } = r.g.scene(r.t); if (kind === 'tap') { const [id] = lay.ids, m = mobs.find(q => q.id === id), was = [...lay.spots[0]]; m.x += 7; m.y -= 5; r.run(10); assert.deepEqual(r.g.scene(r.t).lay.spots[0], [was[0] + 7, was[1] - 5], '圈跟著怪'); }
    r.g.down(300, 500, r.t); assert.ok(r.count.size > 0, `${kind}：手指落點要現在的位置`);
  }
});
test('沒斬出去（怪不夠、伺服器拒絕）：同一種、同一個位置再來', () => {
  const r = rig('tap'); r.run(9000, {}); const { ids } = r.g.scene(r.t).lay; r.g.set(false, 'tap', r.t); r.run(600); assert.deepEqual(r.g.scene(r.t).lay.ids, ids); assert.equal(r.g.scene(r.t).live, true);
});
test('MISS 也從同一個口交出去、沒有刀路；第二根手指落下＝取消，不是 MISS', () => {
  const r = rig('hold'); r.run(9000, { dt: -700 }); assert.equal(r.land[0].grade, 'miss'); assert.equal(r.land[0].cuts, null);
  for (const kind of ['tap', 'slide', 'spin', 'hold']) { const q = rig(kind); q.run(kind === 'tap' ? 1330 : 1500); const s = q.g.scene(q.t), p = s.lay.spots?.[0] ?? s.ball ?? [s.lay.c[0] - 90, s.lay.c[1]]; q.g.down(p[0] + 140, p[1] + 90, q.t); q.run(150); q.g.cancel(); q.run(1600); assert.equal(q.land.length, 0, `${kind} 取消後不能跳 MISS`); }
});
test('示範：每種第一次做一遍、不算成績、做完記住；玩家一碰就讓開，那一下不算按太早', () => {
  for (const kind of ['tap', 'slide', 'spin', 'hold']) {
    const shown = new Set(), r = rig(kind, { shown }); r.run(1300); assert.ok(r.g.scene(r.t).ghost, `${kind} 有示範的手指`); r.run(3600); assert.equal(r.g.scene(r.t).ghost, null); assert.equal(shown.size, 1); assert.equal(r.land.length, 0);
    const seen = new Set(), q = rig(kind, { shown: seen }); q.run(1300); const s = q.g.scene(q.t), at = s.lay.spots?.[0] ?? s.lay.track?.[0] ?? [100, 500]; q.g.down(at[0] + 140, at[1] + 90, q.t); assert.equal(q.g.scene(q.t).ghost, null); assert.equal(q.land.length, 0, `${kind} 叫停示範卻跳了 ${q.land[0]?.grade}`); assert.equal(seen.size, 1); assert.equal(q.g.scene(q.t).u !== null && G.PLAN[s.kind].free === true, G.PLAN[s.kind].free === true, '轉盤、蓄力：這一下就開始'); }
});
test('示範途中畫面卡住半秒以上：玩法重來、示範也跟著從頭做一遍，不會停在那裡；做完照樣記住（整頁測試抓到：示範的手指照舊時間走，永遠做不完）', () => {
  for (const kind of ['tap', 'slide', 'spin', 'hold']) for (const at of [900, 1500, 2100]) { const shown = new Set(), r = rig(kind, { shown }); r.run(at); r.stall(700); r.run(6200); assert.equal(r.g.scene(r.t).ghost, null, `${kind} 第 ${at} 毫秒卡住：示範還沒做完`); assert.equal(shown.size, 1); assert.equal(r.land.length, 0); }
});
test('沒人理：5 輪（轉盤、蓄力是 15 秒沒按）就休息 10 秒（導演可以換鏡、沒有鼓、什麼都不畫，不會一直蓋在主角身上），一碰就重新開始', () => {
  const r = rig('tap'); r.run(1500); assert.equal(r.g.steady(r.t), true); r.run(15000); assert.equal(r.g.steady(r.t), false); assert.equal(r.g.scene(r.t), null); const n = r.beats.length; r.run(5000); assert.equal(r.beats.length, n); r.g.down(100, 100, r.t); r.run(1500); assert.ok(r.beats.length > n); assert.equal(r.land.length, 0); assert.equal(r.g.steady(r.t), true);
  const h = rig('hold'); h.run(4000); assert.equal(h.g.steady(h.t), false, '還沒按：導演照常換鏡'); h.g.down(100, 600, h.t); h.run(200); assert.equal(h.g.steady(h.t), 'held', '手指按著玩：主角被樹擋住也不換鏡（連點、滑條照收圈的規則）');
  for (const kind of ['spin', 'hold']) { const q = rig(kind); q.run(14000); assert.ok(q.g.scene(q.t), `${kind} 14 秒還在`); q.run(2500); assert.equal(q.g.scene(q.t), null, `${kind} 收起來`); q.run(9000); assert.ok(q.g.scene(q.t), `${kind} 10 秒後再出現`); q.run(16000); assert.equal(q.g.scene(q.t), null); q.g.down(100, 600, q.t); q.run(100); assert.equal(q.g.scene(q.t).u > 0, true, `${kind} 休息時一碰，這一下就開始`); assert.equal(q.land.length, 0); }
  const m = rig('spin'); m.g.set(true, 'spin', 0); for (let i = 0; i < 6; i++) { m.run(4000); assert.ok(m.g.scene(m.t), `第 ${i} 次碰之前：一直有在碰就不收`); m.g.down(300, 500, m.t); m.run(100); m.g.cancel(); }
});
test('玩家已經動手：engaged＝這時怪變少也不收走（使用者 12/24：跳了神準動畫卻不見）；沒碰、示範中、失手、收圈都不算', () => {
  for (const kind of ['tap', 'spin', 'hold']) { const r = rig(kind); r.run(kind === 'tap' ? 960 : 600); assert.equal(r.g.engaged(r.t), false, `${kind} 還沒碰`); const { lay: l } = r.g.scene(r.t), [x, y] = l.spots?.[0] ?? l.c; r.g.down(x + 140, y + 90, r.t); r.run(100); assert.equal(r.g.engaged(r.t), true, kind); if (kind === 'tap') { r.g.up(r.t); assert.equal(r.g.engaged(r.t), true, '點了第一下、手指離開等第二下'); } r.g.cancel(); r.run(20); assert.equal(r.g.engaged(r.t), false, `${kind} 取消`); }
  const d = rig('hold', { shown: new Set() }); d.run(2500); assert.ok(d.g.scene(d.t).ghost); assert.equal(d.g.engaged(d.t), false, '示範中'); const m = rig('hold'); m.run(9000, { dt: -700 }); assert.equal(m.g.engaged(m.t), false, '失手'); const o = rig('ring'); o.run(500); assert.equal(o.g.engaged(o.t), false);
});
test('連點排不出來（怪不到三隻）＝換一種；主角不在畫面上＝先等', () => {
  const r = rig('tap', { mobs: MOBS.slice(0, 2) }); r.run(100); assert.ok(r.count.redraw > 0); assert.equal(r.g.scene(r.t), null); const q = rig('spin', { goal: null }); q.run(500); assert.equal(q.g.scene(q.t), null); assert.equal(q.count.redraw, 0);
});
test('示範過哪幾種存在手機裡；存不了、內容壞了都照玩', () => {
  { const shown = new Set(['spin', 'hold']), r = rig('spin', { shown }); r.run(1300); assert.ok(r.g.scene(r.t).ghost, '看過舊示範（畫圈）的手機：改成按住以後再示範一次'); r.run(4000); assert.ok(shown.has('spin-hold')); }
  const m = new Map(), box = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }, a = G.shownStore(box); assert.equal(a.has('tap'), false); a.add('tap'); a.add('tap'); assert.equal(G.shownStore(box).has('tap'), true); assert.equal([...m.values()][0], '["tap"]');
  for (const bad of ['{', '3', 'null', '{"a":1}']) assert.equal(G.shownStore({ getItem: () => bad }).has('tap'), false); const none = G.shownStore({ getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } }); none.add('spin'); assert.equal(none.has('spin'), true);
});
