// G8L-211 海面第二批（odin-sea-crash.mjs、odin-sea-wash.mjs；使用者 12/25 看過 storm.mp4 樣片）：撞牆、打玩家的那一道、白霧、打上玻璃。純算式；接進每格的順序在 test-g211-odin-sea.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { CRASH, HERO, HIT, MIST, byShip, crashCode, crashCount, createCrash, createFury, createMist, heroAt, heroHeight, mayHit } from '../ops/ro-stack/dashboard/odin-sea-crash.mjs';
import { COUNT, seaCode, stormTop } from '../ops/ro-stack/dashboard/odin-sea-glsl.mjs';
import { createWaves } from '../ops/ro-stack/dashboard/odin-sea-swell.mjs';
import { WASH, beadsOf, clearAt, seaManners, washAt, wearWash } from '../ops/ro-stack/dashboard/odin-sea-wash.mjs';

const came = [0.952, 0.305], near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, `${why ?? ''} ${a} vs ${b}`), dice = (seed = 7) => () => (seed = seed * 16807 % 2147483647) / 2147483647;
// 一段朝東的碼頭牆：x 215.5、z 100～280，每 1.5 格一點；艾爾貝塔那兩艘船
const SHIPS = [{ at: [208, 218], along: [1, 0], half: [12, 5], dock: -1, gap: 5, loose: 0, open: 0.45 }, { at: [260.5, 72], along: [0.6, 0.8], half: [12, 5], dock: 1, gap: 30, loose: 1, open: 1 }];
const DATA = { came, ships: SHIPS, walls: Array.from({ length: 120 }, (_, i) => [215.5, 100 + 1.5 * i, 1, 0, 4.6, 0.5, 0]) }, EAST = Math.PI / 2;

test('該不該打玩家：離水遠、海不夠大、鏡頭不在岸上、沒朝著海、在打怪、過場、開著大視窗、減少動態、剛打過——任何一樣都不打', () => {
  const ok = { S: 0.9, near: 3, eye: 9, t: 1000 }; assert.ok(mayHit(ok));
  for (const no of [{ fight: true }, { cut: true }, { covered: true }, { calm: true }, { near: 6 }, { eye: 30 }, { eye: -1 }, { S: 0.5 }, { front: false }, { last: 960 }, { last: 850, roll: 1 }]) assert.ok(!mayHit({ ...ok, ...no }), JSON.stringify(no));
});
test('那一道大浪：撞上時最高、撞之前牆邊先退水、撞完很快落下去；給著色器的兩個數和算式同一份', () => {
  const H = { at: [216, 196], n: [1, 0], hit: 50, amp: 4, wide: HERO.wide }, wall = t => heroHeight(H, t, 216.5, 196); let lo = 0, hi = -9, when = 0; for (let t = 42; t < 56; t += 0.02) { const h = wall(t); lo = Math.min(lo, h); if (h > hi) { hi = h; when = t; } }
  near(when, 50, 0.4); assert.ok(lo < -0.7 && hi > 2.5, `${lo} ${hi}`); assert.ok(wall(54) < 0.6); near(wall(42.5), 0, 0.05); assert.ok(wall(50.25) > 0.88 * hi && wall(51.4) < 0.15 * hi, '不能憑空消失，也不能一直站著'); assert.deepEqual([...heroAt(null, 9)], [0, 0], '沒有那一道');
});
test('撞牆：晴天一次都沒有；浪越大撞得越多越高；同一點隔 5 秒以上；給著色器的點不超過上限、照沿牆的順序、兩端收成 0；背對一陣子再轉回來不會整排同時炸', () => {
  const run = (S, seconds = 90) => { const c = createCrash(DATA), set = createWaves(came), out = new Float32Array(CRASH.most * 8), times = new Map(), ks = []; let most = 0; for (let t = 0; t < seconds; t += 1 / 30) { set.step(S, t); const live = c.step(t, S, set, [208, 4, 196]), n = c.pack(out, t); most = Math.max(most, n); for (const p of live) if (p.t0 === t) { if (times.has(p.i)) assert.ok(t - times.get(p.i) > CRASH.rest); times.set(p.i, t); ks.push(p.k); } for (let i = 1; i < n; i++) { assert.ok(out[i * 8 + 7] >= out[i * 8 - 1] - 2.5, '沿牆的順序（前一片的尾巴可以疊到下一片的頭）'); if (out[i * 8 - 2] < 0) assert.equal(out[i * 8 - 5], 0, '一片水幕的尾巴收成 0'); } } return { hits: ks.length, top: Math.max(0, ...ks), most }; };
  const calm = run(0.05), mid = run(0.4), wild = run(1); assert.equal(calm.hits, 0); assert.ok(mid.hits > 20 && wild.hits > mid.hits && wild.top > 2 * mid.top, JSON.stringify([mid, wild])); assert.ok(wild.most <= CRASH.most && wild.most > 8);
  const c = createCrash(DATA), set = createWaves(came), at = t => { set.step(1, t); return c.step(t, 1, set, [208, 4, 196]); }; for (let t = 0; t < 20; t += 1 / 30) at(t); assert.equal(at(80).filter(p => p.t0 === 80).length, 0, '回來的那一格');
});
test('站在碼頭一小時：第一道至少等半分鐘、兩次之間至少 90 秒、平均 1.5～4 分鐘一次；開打、背對海、減少動態、走開就不打；撞上那一刻才開打＝有浪沒有水打上來', () => {
  const hits = [], eye = [205, 4, 195], now = {}, me = [213, 195]; let T = 0, yaw = EAST, S = 1, at = me; const set = createWaves(came), f = createFury(DATA, { me: () => at, quiet: () => now, splash: from => { hits.push(T); assert.equal(from.length, 2); }, rand: dice() }), run = (seconds, each) => { for (const end = T + seconds; T < end; T += 0.1) { set.step(S, T); f.step(T, 0.1, S, set, eye, yaw, 0.5); each?.(); } };
  run(3600); const gaps = hits.slice(1).map((h, i) => h - hits[i]); assert.ok(hits[0] >= HIT.first); assert.ok(Math.min(...gaps) >= HIT.rest - 1, `${gaps}`); assert.ok(3600 / hits.length > 90 && 3600 / hits.length < 270, `平均 ${(3600 / hits.length).toFixed()} 秒`);
  const none = (set0, why, undo) => { run(HERO.lead + HERO.last + 2); set0(); run(HERO.lead + HERO.last + 2); hits.length = 0; run(900); assert.equal(hits.length, 0, why); undo(); }; none(() => { now.fight = true; }, '打怪中', () => { now.fight = false; }); run(600); assert.ok(hits.length > 0, '停手以後又會打'); none(() => { yaw = -EAST; }, '背對海', () => { yaw = EAST; }); none(() => { now.calm = true; }, '減少動態', () => { now.calm = false; }); none(() => { at = [190, 195]; }, '離水遠', () => { at = me; }); none(() => { S = 0.5; }, '海不夠大', () => { S = 1; });
  hits.length = 0; let came1 = 0; run(1500, () => { if (f.hero && T > f.hero.hit - 1 && T < f.hero.hit + 1) { came1++; now.fight = true; } else now.fight = false; }); assert.ok(came1 > 0); assert.equal(hits.length, 0, '那一刻正在打');
  assert.ok(createFury({ came, ships: [], walls: [] }, {}).step(1, 0.1, 1, set, eye, yaw, 0.5) === undefined, '沒有碼頭的圖：只有白霧'); const g = createFury(DATA, { me: () => me }); assert.ok(g.force(5, 1, eye, yaw).hit > 5);
});
test('浪尖的白霧：只在大浪、有上限、不生在船旁邊；時鐘往回跳（重連、換圖）不會卡住', () => {
  const run = (S, from = 0, m = createMist(SHIPS, dice())) => { const set = createWaves(came); let most = 0; for (let t = from; t < from + 60; t += 1 / 30) { set.step(S, t % 1800); for (const p of m.step(t, 1 / 30, S, set, [244, 7, 28], -0.3, 0.6)) if (p.age < 1 / 30) assert.ok(!byShip(SHIPS, p.x, p.z, 11, 13)); most = Math.max(most, m.list.length); } return most; };
  assert.equal(run(0.4), 0); const n = run(1); assert.ok(n > 2 && n <= MIST.most, `${n}`); const m = createMist(SHIPS, dice()); run(1, 1e6, m); m.list.length = 0; assert.ok(run(1, 100, m) > 2, '時鐘倒退'); const c = createCrash(DATA), set = createWaves(came); let after = 0; for (const from of [1e6, 100]) for (let t = from; t < from + 40; t += 1 / 30) { set.step(1, t % 1800); const k = c.step(t, 1, set, [208, 4, 196]).length; if (from === 100) after = Math.max(after, k); } assert.ok(after > 3, '撞牆也是');
});
test('打上玻璃：畫面任何高度看不清楚的時間都不超過 0.9 秒、2.4 秒收完；留下的水珠中間小、四周多', () => {
  for (const v of [0.05, 0.3, 0.5, 0.7, 0.95]) { let blind = 0; for (let t = -0.5; t < 4; t += 0.005) if (!clearAt(t, v)) blind += 0.005; assert.ok(blind <= HIT.blind && blind > 0.2, `高度 ${v}：${blind.toFixed(2)} 秒`); }
  assert.deepEqual(washAt(WASH.end), { cover: 1.45, drain: 1.3, thick: 0, film: 0 }); const beads = beadsOf(dice()), mid = beads.filter(([u, v]) => Math.hypot((u - 0.5) / 0.36, (v - 0.5) / 0.30) < 1); assert.ok(beads.length > 40 && beads.length <= 84 && mid.length > 3 && mid.every(b => b[2] < 0.0096));
});
test('接到玻璃：和怪物噴到玻璃共用一個掛點、互不影響；掃滿才把舊水滴沖掉、看得清楚之前放上新的；換圖不演了；玻璃沒裝好＝不打', () => {
  const still = { matches: false }, quake = [], action = { IDLE: 0, WALK: 1, SIT: 2, ATTACK: 5 }, Session = { Entity: { position: [10, 20, 0], action: 0, ACTION: action } }, balance = { shows: ['storm'] }, sea = seaManners({ Session, Camera: { setQuake: (...a) => quake.push(a) }, Renderer: { tick: 77 }, balance, still });
  assert.deepEqual(sea.me(), [10.5, 20.5]); assert.equal(sea.quiet().covered, true, '玻璃還沒裝好'); let T = 0, layer = null, big = false; const soaked = [], told = [], gl = new Proxy({}, { get: (_, k) => (/^[A-Z0-9_]+$/.test(k) ? k : k === 'getParameter' ? () => [0, 0, 9, 9] : k === 'getProgramParameter' ? () => true : k === 'getUniformLocation' ? (p, n) => n : (...a) => { told.push([k, ...a]); return {}; }) });
  const glass = wearWash({ gl, glass: { over: l => { layer = l; }, soak: o => soaked.push(o) }, covered: () => big, now: () => T }); assert.deepEqual(sea.quiet(), { fight: false, cut: false, covered: false, calm: false });
  Session.Entity.action = action.ATTACK; assert.equal(sea.quiet().fight, true); Session.Entity.action = action.WALK; balance.shows = ['storm', 'strike']; assert.equal(sea.quiet().cut, true); balance.shows = []; big = true; assert.equal(sea.quiet().covered, true); big = false; still.matches = true; assert.equal(sea.quiet().calm, true); still.matches = false; Session.Entity = null; assert.equal(sea.me(), null); assert.equal(sea.quiet().fight, false);
  assert.equal(layer.live(), false); assert.equal(layer.plain(), true); sea.splash({ from: [-0.5, 0.9], spray: { id: 'spray' } }); assert.equal(quake.length, 1); assert.equal(quake[0][0], 77); assert.equal(layer.live(), true); const frame = () => { told.length = 0; layer.step(T, {}); layer.draw(gl, { input: { id: 'scene' }, small: { id: 'small' }, w: 390, h: 844, k: 1 }); return told.filter(c => c[0] === 'drawArrays').length; };
  assert.equal(frame(), 1); assert.equal(soaked.length, 0); T = 200; frame(); assert.deepEqual(soaked.map(o => Boolean(o.clear)), [true]); T = 600; frame(); assert.equal(soaked.length, 2); assert.ok(soaked[1].drops.length > 40); T = 2500; frame(); assert.equal(layer.live(), false); assert.equal(frame(), 0); assert.equal(soaked.length, 2);
  let drawn = 0; glass.over({ live: () => true, step() {}, draw: () => drawn++, rub() {}, at: () => true, clear() {}, lost() {} }); assert.equal(layer.live(), true); assert.equal(layer.plain(), false, '怪物黏著：照舊要水滴厚度圖'); frame(); assert.equal(drawn, 1); assert.equal(layer.at(0.5, 0.5, 1), true); glass.over(null); assert.equal(layer.live(), false); assert.equal(layer.at(0.5, 0.5, 1), false); sea.splash({ from: [0, 1], spray: {} }); layer.clear(true); assert.equal(layer.live(), false, '換圖');
});
test('著色器：五種畫法的字串沒有漏字、和海面同一份參數；沒有浪牆的那幾支一個字都不多；每種畫法要幾個頂點', () => {
  const [v, f] = crashCode(stormTop()); assert.ok(!/undefined|NaN/.test(v + f)); assert.ok(v.includes(`U[${COUNT}]`)); for (const s of ['uC', 'uP', 'uHow']) assert.ok(v.includes(s), s); for (const s of ['uSpray', 'uGrain', 'uBurst']) assert.ok(new RegExp(`sampler2D [^;]*${s}`).test(f), s);
  const plain = seaCode({ surf: 0, rain: 1, gale: 1 }), hero = seaCode({ surf: 0, rain: 1, gale: 1, hero: 1 }); assert.ok(hero[0].includes('heroWave') && !/#define HERO 1/.test(plain[0])); assert.ok(!/undefined|NaN/.test(hero[0] + hero[1]));
  assert.equal(crashCount(0, { n: 5, m: 3 }, 0), 60); assert.equal(crashCount(2, { n: 5, m: 3 }, 0), 4 * 48); assert.ok(crashCount(2, { n: 0, m: 0 }, 0) <= 0, '沒有水花＝不畫'); assert.equal(crashCount(3, { n: 5, m: 3 }, 0.5), 0); assert.ok(crashCount(3, { n: 5, m: 3 }, 6) > 0); assert.equal(crashCount(4, { n: 5, m: 3 }, 0), 3);
});
