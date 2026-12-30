// G8L-211 四個天象的互動接進氣象主幹（odin-sky-events.mjs、odin-weather-stage.mjs）。不開瀏覽器；用假的顯示卡數指令。
// 要守的：沒有事件＝一個指令、一次計算都沒有；結束＝顯示卡的東西全部還回去、燈拿掉；時程只有一份；天上只有一顆月亮；暗的時候還看得清楚人。變異在最後。
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import './lib/weather-all-on.mjs'; // 血月、櫻吹雪、落葉、雷暴先關著，規則照守
import * as Sky from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { pickCast } from '../ops/ro-stack/dashboard/odin-actor-shadow.mjs';
import { FIREBALL, shineAt } from '../ops/ro-stack/dashboard/odin-meteor-touch.mjs';
import { cameraOf } from './sky-interact-lab/test-kit.mjs';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), read = f => readFileSync(new URL(f, DASH), 'utf8').replaceAll('\r\n', '\n'), KINDS = ['eclipse', 'meteors', 'bloodmoon', 'rainbow'], MIN = 60e3;
const EVENTS = Object.fromEntries(KINDS.map(kind => { for (let c = E.cycleAt(Date.UTC(2026, 11, 29)); ; c++) { const e = E.cycleEvents(c).find(x => x.kind === kind && !/_fild/.test(x.map)); if (e) return [kind, e]; } }));
const mid = e => e.phases.peak + MIN;

// 假的顯示卡：每個呼叫都數，做出來的東西記著，還掉才劃掉
function fakeGl() {
  const alive = new Map(), log = []; let n = 0;
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844 }, { get(t, k) {
    if (k in t) return t[k]; if (typeof k !== 'string') return undefined; if (/^[A-Z0-9_]+$/.test(k)) return k;
    return (...a) => { log.push(k); if (k === 'getExtension') return { COMPLETION_STATUS_KHR: 'DONE' }; if (k === 'getUniformLocation') return a[1]; if (k.startsWith('get')) return k === 'getProgramInfoLog' || k === 'getShaderInfoLog' ? '' : true;
      if (k.startsWith('create')) { const o = { id: ++n, k }; alive.set(o, k); return o; } if (k.startsWith('delete')) alive.delete(a[0]); return undefined; };
  } });
  return { gl, log, alive };
}
function world(S, { people = [], depth = () => 0, held = null } = {}) { // 只有天象接線那一層
  const { gl, log, alive } = fakeGl(), told = [], seen = [], asked = { near: 0 }, coat = { lamp: null, leaves: null, held };
  const gfx = { coat, lamps: () => [[500, 0, 500, 6, 1, 1, 1]], poolAt: depth, shadowLight: { env: { weather: { puddle: 0.6 } } } };
  const WebGL = { createShaderProgram: () => gl.createProgram() }, glState = { on: {}, blend: [1, 0, 1, 0], program: null, depthMask: true, buffer: null };
  const skies = S.createSkyTouches({ gfx, kit: () => ({ gl, glState, WebGL }), height: () => 2, near: () => { asked.near++; return people; }, emote: (id, emo) => told.push([id, emo]), watch: (...a) => seen.push(a) });
  return { skies, gfx, log, alive, told, seen, asked };
}
const wonder = (W, e, ms, more = {}) => W.wonderOf({ ...e, intensity: E.intensityAt(e, ms) }, ms, { elev: 15, az: 200, night: e.kind === 'eclipse' || e.kind === 'rainbow' ? 0 : 1, cover: 0, ...more });
const lookAt = d => { const n = Math.hypot(...d); return cameraOf(Math.atan2(d[0], d[2]) * 180 / Math.PI, Math.asin(-d[1] / n) * 180 / Math.PI); };
const frame = (x, W, e, ms, me, cam, level = 1) => { const o = x.skies.step(e, ms, me, { ...cam, level, w: e && wonder(W, e, ms), tint: [0.4, 0.4, 0.6] }), g = x.skies.ground(cam.view, cam.proj), a = x.skies.above(cam.view, cam.proj, 0.46); return { o, drawn: g + a }; };

const CHECKS = {
  沒有事件一個指令都不送(S, W) {
    const x = world(S), cam = cameraOf(0, 20); for (let t = 0; t < 50; t++) { const { o, drawn } = frame(x, W, null, 1.8e12 + t * 16, [100, 100], cam); assert.equal(o, null); assert.equal(drawn, 0); }
    const storm = { ...EVENTS.eclipse, kind: 'tornado' }; assert.equal(x.skies.step(storm, mid(storm), [1, 1], { ...cam, level: 1, w: null, tint: [1, 1, 1] }), null, '別種事件也不裝');
    assert.deepEqual(x.log, []); assert.equal(x.asked.near, 0, '連身邊有誰都不問'); assert.equal(x.skies.diagnostics(), null); assert.equal(x.gfx.coat.lamp, null); assert.equal(x.skies.dim(), 1);
  },
  每種都畫得出來而且結束收乾淨(S, W) {
    for (const kind of KINDS) {
      const e = EVENTS[kind], x = world(S, { depth: () => 1 }), me = [e.view.x, e.view.y], t0 = kind === 'eclipse' ? e.phases.peak - 15e3 : e.phases.peak + MIN; let drawn = 0, cam = null; if (kind === 'eclipse') x.gfx.coat.leaves(e.map, forest(me), { sway: ['leaf.bmp'] }, () => 0);
      for (let t = 0; t < 12e3; t += 100) { const w = wonder(W, e, t0 + t); cam ??= kind === 'rainbow' ? cameraOf(w.toward, -40) : lookAt(kind === 'eclipse' ? w.sun : w.moon); drawn += frame(x, W, e, t0 + t, me, cam).drawn; }
      assert.ok(drawn > 0, `${kind} 沒畫`); assert.ok(x.alive.size > 0, kind); x.skies.free(); assert.equal([...x.alive.values()].join(), '', `${kind} 還有東西沒還給顯示卡`); assert.equal(x.gfx.coat.lamp, null); assert.equal(x.skies.diagnostics(), null);
      const was = x.log.length; assert.equal(frame(x, W, e, e.phases.clear, me, cam).drawn, 0, `${kind} 解除那一刻起不畫`); assert.equal(x.log.length, was);
    }
  },
  第四級一個指令都不送(S, W) { for (const kind of KINDS) { const e = EVENTS[kind], x = world(S, { depth: () => 1 }); for (let t = 0; t < 12e3; t += 200) frame(x, W, e, mid(e) + t, [e.view.x, e.view.y], cameraOf(0, 20), 4); assert.deepEqual(x.log, [], kind); } },
  火流星照亮大家只有兩秒(S, W) {
    const e = EVENTS.meteors, x = world(S), me = [100, 100], lit = []; let most = 0;
    for (let t = e.phases.warn; t < e.phases.warn + 300e3; t += 50) { frame(x, W, e, t, me, cameraOf(0, -50)); const L = x.gfx.coat.lamp; if (L) { lit.push(t); most = Math.max(most, L[5]); assert.ok(L.every(Number.isFinite) && L[1] < -10, '在天上'); assert.ok(Math.hypot(L[0] - 100, L[1] + 2, L[2] - 100) < L[3] * 0.6, '主角照得到'); } }
    const runs = lit.filter((t, i) => i === 0 || t - lit[i - 1] > 50); assert.ok(runs.length >= 1 && runs.length <= 3); assert.ok(lit.length / runs.length * 50 < 2300, '兩秒就沒了'); for (let i = 1; i < runs.length; i++) assert.ok(runs[i] - runs[i - 1] > 90e3, '強光隔很久'); assert.ok(most > 0.3 && most < 2.5, `${most}`);
  },
  飛到一半離開燈也收掉(S, W) { const e = EVENTS.meteors, x = world(S); for (let t = e.phases.warn; t < e.phases.clear && !x.gfx.coat.lamp; t += 50) frame(x, W, e, t, [100, 100], cameraOf(0, -50)); assert.ok(x.gfx.coat.lamp); x.skies.free(); assert.equal(x.gfx.coat.lamp, null); },
  只有居民會有表情(S, W) {
    const e = EVENTS.eclipse, people = [{ id: 1, x: 1, z: 0, npc: true }, { id: 2, x: 2, z: 0, npc: false }], x = world(S, { people }), c = S.skyClock(e, 0); for (let t = c.from - 1e3; t < c.from + 4e3; t += 50) frame(x, W, e, t, [0, 0], cameraOf(0, -50)); assert.deepEqual(x.told, [[1, S.SKY_TOUCH.emote.cheer]]);
  },
  同一份時程(S, W) {
    const e = EVENTS.eclipse; for (let t = e.phases.warn; t < e.phases.clear; t += 5e3) { const c = S.skyClock(e, t), w = wonder(W, e, t); assert.ok(Math.abs(c.strength - E.intensityAt(e, t) / e.strength) < 1e-9, '播報、天空、地上的影子同一條'); if (w) assert.equal(w.strength, Math.min(1, c.strength)); }
    const b = EVENTS.bloodmoon, half = (b.phases.peak + b.phases.fade) / 2; assert.deepEqual([half - 1, half + 1].map(t => wonder(W, b, t).leaving), [false, true]); const r = EVENTS.rainbow; assert.ok(wonder(W, r, r.phases.clear - 60e3).wipe > 0.8); assert.equal(wonder(W, r, r.phases.fade - 1).wipe, 0); assert.ok(Math.abs(wonder(W, r, r.phases.peak).side) === 1);
  },
  全黑沒有影子但看得清楚人(S, W) {
    for (const kind of ['eclipse', 'bloodmoon']) { const e = { ...EVENTS[kind], intensity: 1 }, ms = mid(e), base = Sky.environment(e.map, ms), out = W.tuned(base, e, ms); assert.ok(S.bodyLit(e, ms) < 1e-6 && out.tod.sun.every(v => v < 1e-6), `${kind} 地上還有影子`);
      for (let i = 0; i < 3; i++) assert.ok(out.tod.sprite[i] / base.tod.sprite[i] >= 0.75, `${kind} 角色太暗 ${out.tod.sprite[i] / base.tod.sprite[i]}`); }
    for (const kind of ['meteors', 'rainbow']) { const e = EVENTS[kind]; assert.equal(S.bodyLit(e, mid(e)), 1); }
  },
  居民停下來往火流星看(S, W) {
    const e = EVENTS.meteors, people = [{ id: 1, x: 1, z: 0, npc: true }, { id: 2, x: 2, z: 0, npc: false }], x = world(S, { people }); for (let t = e.phases.warn; t < e.phases.warn + 200e3 && !x.seen.length; t += 50) frame(x, W, e, t, [0, 0], cameraOf(0, -50));
    assert.equal(x.seen.length, 1, '只有居民，玩家的角色不替他轉'); const [id, way, ms] = x.seen[0]; assert.equal(id, 1); assert.equal(ms, S.SKY_TOUCH.watchMs); const a = ((Math.atan2(way[0], way[1]) * 180 / Math.PI + 540) % 360) - 180; assert.ok(Math.abs(a) < 45, `俯視：往畫面上方那邊看 ${a}`);
  },
  燈柱落地才有影子(S, W, M) {
    const post = (x, z, from) => { const v = new Float32Array(16 * 9); for (let k = 0; k < 16; k++) v.set([x + (k % 2 ? 0.1 : -0.1) * (k > 11 ? 3 : 1), -(from + (3 - from) * Math.floor(k / 4) / 3), z], k * 9); return { vertices: v, infos: [{ keptFrom: 0, kept: 16 }] }; }, L = [[5, -2.8, 5]];
    const [p] = M.postsFrom(post(5, 5, 0), L, () => 0); assert.ok(Math.abs(p.high - 3.3) < 0.01); assert.ok(Math.abs(p.wide[0] - 0.1) < 0.01 && Math.abs(p.wide[7] - 0.3) < 0.01, `柱細燈寬 ${p.wide}`); assert.ok(p.wide.every(w => w > 0), '中間不斷掉'); assert.deepEqual(M.postsFrom(post(5, 5, 2), L, () => 0), [], '掛在半空的不算'); assert.deepEqual(M.postsFrom(post(9, 9, 0), L, () => 0), [], '旁邊的東西不算');
  },
  水窪挑深的又隔開(S) {
    assert.deepEqual(S.poolsNear(() => 0.3, [10, 10]), []); const got = S.poolsNear(() => 1, [10, 10]); assert.equal(got.length, S.SKY_TOUCH.pool.most); for (const [i, a] of got.entries()) for (const b of got.slice(i + 1)) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 3);
  },
  樹在葉子那裡(S, W, M) { const list = M.treesFrom(forest([50, 60]), ['leaf.bmp'], () => 0); assert.equal(list.length, 1); assert.ok(Math.hypot(list[0][0] - 51, list[0][1] - 61) < 1.5 && Math.abs(list[0][3] - 5) < 0.1); assert.deepEqual(M.treesFrom(forest([50, 60], -1), ['leaf.bmp'], () => 0), [], '草太矮不算'); assert.deepEqual(M.treesFrom(forest([50, 60]), ['wall.bmp'], () => 0), []); },
  只在日蝕的圖找樹(S, W) { const x = world(S); x.gfx.coat.leaves('prt_fild08', { get vertices() { throw new Error('不該看'); }, infos: null }, { sway: [] }, () => 0); x.gfx.coat.leaves(EVENTS.eclipse.map, null, {}, () => 0); const held = { map: EVENTS.eclipse.map, trees: [[0, 0, 3, 5]], posts: [] }, early = world(S, { held }), t = EVENTS.eclipse.phases.peak - 15e3; frame(early, W, EVENTS.eclipse, t, [0, 0], cameraOf(0, -50)); assert.equal(early.skies.diagnostics().trees, 1, '第一張圖比互動早載好，也有樹'); assert.equal(early.gfx.coat.held, null, '拿走就放掉'); },
};
function forest([x, z], y = -5) { const vertices = new Float32Array(90 * 9); for (let v = 0; v < 90; v++) vertices.set([x + (v % 3), y, z + (v % 2)], v * 9); return { vertices, infos: [{ filename: 'data\\texture\\leaf.bmp', keptFrom: 0, kept: 90 }] }; }
const stage = () => import('../ops/ro-stack/dashboard/odin-weather-stage.mjs'), sky = () => import('../ops/ro-stack/dashboard/odin-sky-events.mjs'), models = () => import('../ops/ro-stack/dashboard/odin-sky-models.mjs');
for (const [name, check] of Object.entries(CHECKS)) test(name, async () => check(await sky(), await stage(), await models()));

test('天上只有一顆月亮：血月時不用有月亮的夜景照片；平常照舊', async () => {
  const { photoOf } = await import('../ops/ro-stack/dashboard/odin-sky.mjs'), { skyLookOf } = await import('../ops/ro-stack/dashboard/odin-gfx-weather.mjs'), W = await stage(), e = EVENTS.bloodmoon, base = Sky.environment(e.map, mid(e));
  for (const nebula of [null, 'lion', 'yso']) for (const cover of [0, 0.4, 0.6]) assert.notEqual(photoOf({ night: 1, cover, nebula, moonless: true }), 'night', `${nebula} ${cover}`);
  assert.equal(photoOf({ night: 1, cover: 0.4 }), 'night'); assert.equal(photoOf({ night: 1, cover: 0, nebula: 'lion' }), 'lion'); assert.equal(photoOf({ night: 0.2, cover: 0, moonless: true }), 'clear');
  const place = { map: e.map, cave: false, night: 3 }, look = env => skyLookOf(env, [0.5, -0.4, 0.6], place); assert.equal(look(W.tuned(base, e, mid(e))).moonless, 1); assert.ok(!('moonless' in look(base)), '沒有事件，天空那一份逐字相同'); assert.ok(!('moonless' in W.tuned(base, EVENTS.meteors, mid(EVENTS.meteors))));
  const src = read('odin-weather-stage.mjs'); assert.match(src, /e\.kind === 'bloodmoon' && P\.photoSun\(\)\.moon > 0\.02\) return;/, '照片那顆還沒退掉，紅月先等');
});
test('主幹：沒有事件、別種事件都不會叫到天象互動；事件結束一起收掉', () => {
  const src = read('odin-weather-stage.mjs'); assert.match(src, /if \(args\[5\]\) \{ const e = on \? now\(\) : null; if \(e && WONDERS\.includes\(e\.kind\)/); assert.match(src, /const drop = \(\) => \{[^\n]*skies\.free\(\)/); assert.match(src, /skies\.lost\(\)/); assert.match(src, /falls\.over\.n && gfx\.shadowLight\.env\) guard\('over', \(\) => \{ last\.wonder = overhead\(/, '俯視看不到天空，流星畫在人和地面上空'); assert.match(src, /arrived\.seen !== e\.id[^\n]*facing = e\.id/, '到了現場抬頭，一場只抬一次'); assert.match(src, /P\.turn\(a\.yaw, a\.pitch\); arrived\.seen = e\.id/); assert.match(read('odin-gfx.mjs'), /if \(coat\.lamp\) \{ lightsNow = /);
});
test('沒給新的欄位＝天空奇觀和以前一樣', async () => {
  const { wonderPlan } = await import('../ops/ro-stack/dashboard/odin-sky-wonders.mjs'), cam = cameraOf(0, 20), p = wonderPlan({ kind: 'aurora', strength: 1, night: 1, time: 1 }, cam.view, cam.proj); assert.deepEqual([p.dim, p.double, p.wipe, p.over], [1, 1, 0, false]);
});
test('流星雨：雲在第一顆之前就讓開，到最後一顆都不回來；預報期就有', async () => {
  const W = await stage(), { SHOWER, shower } = await import('../ops/ro-stack/dashboard/odin-meteor-shower.mjs'), e = EVENTS.meteors, list = shower(e); assert.ok(list[0].at < e.phases.announce + 5e3);
  for (let t = e.phases.announce + SHOWER.clearMs; t <= e.phases.clear - SHOWER.backMs; t += 30e3) assert.equal(W.sway(e, t), 1); assert.ok(W.sway(e, list.at(-1).at) > 0.4); assert.ok(wonder(W, e, e.phases.warn - 60e3), '警戒前也畫'); assert.equal(wonder(W, EVENTS.bloodmoon, EVENTS.bloodmoon.phases.warn - 60e3), null);
});
test('人影：火流星飛過的大半段都跟著它轉，不只最亮那一瞬；很淡的時候還是背著月亮', async () => { // 月亮最亮時（普隆德拉半夜）人影挑光的分數約 0.26
  const S = await import('../ops/ro-stack/dashboard/odin-sky-events.mjs'), moon = { dir: [0.9, -0.4, 0], power: 0.265 }, was = pickCast([0, 0, 0], moon, []), byFire = u => { const l = S.fireLamp({ dir: [0.5, -0.6, -0.6], color: [0.82, 1, 0.94], k: FIREBALL.light * shineAt(u) }, [0, 0], 0, [0.94, 0.92, 0.93]); return pickCast([0, 0, 0], moon, [l], was)?.id === l; };
  for (const u of [0.25, 0.5, 0.78, 0.9]) assert.equal(byFire(u), true, `飛到 ${u}`); assert.equal(byFire(0.03), false);
});
const mutants = [ // [檔, 原文, 改壞, 哪一條要紅]
  ['odin-sky-events.mjs', 'let found = gfx.coat.held;', 'let found = null;', '只在日蝕的圖找樹'], ['odin-sky-events.mjs', 'if (!INSTALL[e?.kind] || !me || !w) { off(); return null; }', 'near(me ?? [0, 0]); if (!INSTALL[e?.kind] || !me || !w) { off(); return null; }', '沒有事件一個指令都不送'], ['odin-sky-events.mjs', 'off(); touch?.free();', 'off();', '每種都畫得出來而且結束收乾淨'], ['odin-sky-events.mjs', 'if (gfx.coat.lamp) gfx.coat.lamp = null;', '', '飛到一半離開燈也收掉'],
  ['odin-sky-events.mjs', 'if (npcs.has(r.id)) {', '{', '只有居民會有表情'], ['odin-sky-events.mjs', 'if (o.look) watch(r.id', 'if (false) watch(r.id', '居民停下來往火流星看'], ['odin-sky-models.mjs', '&& p.low < 0.5', '', '燈柱落地才有影子'], ['odin-sky-events.mjs', ": e.kind === 'bloodmoon' ? 1 - bloodClock(e, ms).deep : 1", ': 1', '全黑沒有影子但看得清楚人'], ['odin-sky-models.mjs', 'if (!(up >= T.high)) continue;', '', '樹在葉子那裡'], ['odin-sky-events.mjs', 'if (d >= P.least)', 'if (true)', '水窪挑深的又隔開'], ['odin-sky-events.mjs', 'ECLIPSE_MAPS.has(map), METEOR_MAPS.has(map)', 'models.vertices, true', '只在日蝕的圖找樹'],
  ['odin-weather-stage.mjs', 'clock?.strength ??', '', '同一份時程', true], ['odin-weather-stage.mjs', 'L.sun.map(c => c * lit)', 'L.sun', '全黑沒有影子但看得清楚人'],
];
test('變異：每一條都抓得到', async () => {
  for (const [file, from, to, red, soft] of mutants) {
    const src = read(file); assert.equal(src.split(from).length, 2, `變異點不是剛好一處：${from}`); const at = new URL(`.mutant-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`, DASH); writeFileSync(at, src.replace(from, to)); let m; try { m = await import(at.href); } finally { rmSync(at); }
    const args = file === 'odin-sky-events.mjs' ? [m, await stage(), await models()] : file === 'odin-sky-models.mjs' ? [await sky(), await stage(), m] : [await sky(), m]; if (soft) assert.throws(() => { const b = EVENTS.bloodmoon; assert.ok(Math.abs(m.wonderOf({ ...b, intensity: E.intensityAt(b, b.phases.peak) }, b.phases.peak, { elev: -40, az: 10, night: 1, cover: 0 }).strength - 0.72) < 1e-9); }); else assert.throws(() => CHECKS[red](...args), undefined, `沒抓到：${from}`);
  }
});
