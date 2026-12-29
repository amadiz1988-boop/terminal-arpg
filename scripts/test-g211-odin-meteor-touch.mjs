// G8L-211 流星雨互動。瀏覽器不在預設位置時用環境變數 CHROMIUM_PATH
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraOf, event, openLab, withMutant, warmed } from './sky-interact-lab/test-kit.mjs';

const FILE = 'odin-meteor-touch.mjs', load = () => import(`../ops/ro-stack/dashboard/${FILE}`), people = Array.from({ length: 40 }, (_, i) => ({ id: 100 + i, x: i, z: 0 })), DOWN = cameraOf(0, -50), UP = cameraOf(0, 30);
const input = (e, ms, cam, more = {}) => ({ event: e, ms, hero: { x: 0, z: 0 }, people, ...cam, lamp: 0, level: 1, reduced: false, ...more });
const play = (m, e, from, to, cam, more = {}, state = m.createMeteor()) => { let o = null; const reacts = [], booms = [], lights = []; for (let t = from; t <= to; t += 40) { o = state.step(input(e, t, cam, more)); reacts.push(...o?.reacts ?? []); booms.push(...(o?.booms ?? []).map(b => ({ ...b, t }))); if (o?.light) lights.push(o.light); } return { o, reacts, booms, lights, state }; };
const turnOf = d => Math.atan2(d[0], d[2]) * 180 / Math.PI, EVENTS = Array.from({ length: 30 }, (_, i) => event({ id: `w${i}-2` }));
const CHECKS = {
  全服同一批(m) { const a = m.fireballs(event()).map(f => ({ ...f })); m.fireballs(event({ id: '別場' })); assert.deepEqual(m.fireballs(event()), a); assert.notDeepEqual(m.fireballs(event({ id: '別場' })).map(f => f.at), a.map(f => f.at)); },
  火流星至少隔一百秒(m) { for (const e of EVENTS) { const l = m.fireballs(e); assert.ok(l.length >= 8, `只有 ${l.length} 顆`); for (let i = 1; i < l.length; i++) assert.ok(l[i].at - l[i - 1].at >= 100e3 - 1, `${l[i].at - l[i - 1].at}`); assert.ok(l.at(-1).at + 90e3 < e.phases.clear, '悶響要在這一場裡'); } },
  影子掃過大半圈(m) { const e = event(), f = m.fireballs(e)[2], { lights } = play(m, e, f.at, f.at + 1700, DOWN); let turned = 0; for (let i = 1; i < lights.length; i++) { const d = ((turnOf(lights[i].dir) - turnOf(lights[i - 1].dir) + 540) % 360) - 180; turned += d; assert.ok(Math.abs(d) < 12, '一格一格轉，不跳'); } assert.ok(Math.abs(turned) > 90 && Math.abs(turned) < 155, `掃了 ${turned}`); assert.ok(lights.every(l => l.dir[1] < -0.3), '光從天上來'); },
  只亮一次不連閃(m) { let peaks = 0; const v = Array.from({ length: 201 }, (_, i) => m.shineAt(i / 200)); let up = true; for (let i = 1; i <= 200; i++) { if (v[i] < v[i - 1] && up) { peaks++; up = false; } else if (v[i] > v[i - 1]) up = true; } assert.equal(peaks, 1); assert.equal(v[0], 0); assert.equal(v[200], 0); },
  悶響晚九十秒(m) { const e = event(), f = m.fireballs(e)[1], { booms } = play(m, e, f.at + 80e3, f.at + 99e3, DOWN); assert.equal(booms.length, 1); assert.ok(Math.abs(booms[0].t - f.at - 90e3) <= 40); assert.ok(booms[0].gain > 0 && booms[0].gain < 0.7); },
  抬頭八秒才看得到暗星(m) { const e = event(), t = e.phases.peak, a = play(m, e, t, t + 4e3, UP); assert.ok(a.o.eye > 0.4 && a.o.eye < 0.6); const b = play(m, e, t + 4040, t + 9e3, UP, {}, a.state); assert.equal(b.o.eye, 1); assert.equal(b.o.dim, 1); assert.equal(play(m, e, t, t + 9e3, DOWN).o.eye, 0, '低頭不算'); assert.equal(play(m, e, t, t + 9e3, UP, { lamp: 0.8 }).o.eye, 0, '燈旁不算'); const c = play(m, e, t + 9040, t + 11e3, UP, { lamp: 0.8 }, a.state); assert.ok(c.o.eye < 0.1, '走到燈旁兩秒就看不見'); },
  減少動態影子不掃(m) { const e = event(), f = m.fireballs(e)[2], a = play(m, e, f.at, f.at + 1700, DOWN, { reduced: true }).lights, b = play(m, e, f.at, f.at + 1700, DOWN).lights; assert.ok(a.every(l => turnOf(l.dir) === turnOf(a[0].dir))); assert.ok(Math.max(...a.map(l => l.k)) <= Math.max(...b.map(l => l.k)) * 0.51); },
  旁人會提醒你(m) { const e = event(), f = m.fireballs(e)[2], run = () => play(m, e, f.at - 200, f.at + 3e3, DOWN).reacts, a = run(); assert.equal(a.length, 24); assert.equal(new Set(a.map(r => r.id)).size, 24); assert.deepEqual(a, run()); },
  第四級不畫(m) { const e = event(), f = m.fireballs(e)[2], { o, lights } = play(m, e, f.at, f.at + 1e3, UP, { level: 4 }); assert.equal(lights.length, 0); assert.equal(o.shine, 0); assert.equal(o.eye, 0); },
  三顆約一顆有餘跡(m) { const all = EVENTS.flatMap(e => m.fireballs(e)), n = all.filter(f => f.trail).length / all.length; assert.ok(n > 0.22 && n < 0.45, `${n}`); },
  沒有事件回空(m) { const e = event(), s = m.createMeteor(); assert.equal(s.step(input(null, 1, DOWN)), null); assert.equal(s.step(input(e, e.phases.clear, DOWN)), null); },
};
for (const [name, check] of Object.entries(CHECKS)) test(name, async () => check(await load()));
const MUTANTS = [
  ['太密', FILE, 'everyMs: 150e3', 'everyMs: 60e3', '火流星至少隔一百秒'], ['晃過頭', FILE, 'jitterMs: 50e3', 'jitterMs: 140e3', '火流星至少隔一百秒'], ['悶響掉在場外', FILE, 'at + FIREBALL.boomMs + 4000 > clear', 'at > clear', '火流星至少隔一百秒'],
  ['影子不掃', FILE, 'f.from + f.sweep * u)', 'f.from)', '影子掃過大半圈'], ['連閃', FILE, '* smooth(1, 0.86, u)', '* smooth(1, 0.86, u) * (0.6 + 0.4 * Math.cos(u * 40))', '只亮一次不連閃'], ['聲音和光同時', FILE, 'boomMs: 90e3', 'boomMs: 0', '悶響晚九十秒'],
  ['馬上適應', FILE, 'eyeS: 8', 'eyeS: 0.5', '抬頭八秒才看得到暗星'], ['低頭也算', FILE, '-facing(i.view)[1] > FIREBALL.up', 'true', '抬頭八秒才看得到暗星'], ['燈旁也算', 'odin-sky-touch.mjs', 'lamp > 0.15 ?', 'false ?', '抬頭八秒才看得到暗星'],
  ['減少動態沒作用', FILE, 'i.reduced ? 0.5 : u', 'u', '減少動態影子不掃'], ['第四級還在畫', FILE, 'k > 0 && i.level < 4', 'k > 0', '第四級不畫'], ['每人不同顆', FILE, "unit(event.id, k, 'at')", 'Math.random()', '全服同一批'], ['每顆都留餘跡', FILE, 'trailIn: 3', 'trailIn: 1', '三顆約一顆有餘跡'],
];
for (const [name, file, from, to, red] of MUTANTS) test(`改壞會紅：${name}`, () => withMutant(FILE, [file, from, to], async m => { if (red === '全服同一批') { const a = m.fireballs(event()).map(f => f.at); m.fireballs(event({ id: '別場' })); assert.notDeepEqual(m.fireballs(event()).map(f => f.at), a); } assert.throws(() => CHECKS[red](m), { name: 'AssertionError' }); }));

async function drawn({ shot, errors }) {
  const dark = await shot('遠'), lit = await shot('最強'); assert.ok(lit.rgb[1] - dark.rgb[1] > 25, `整座城要被照亮：${lit.rgb[1] - dark.rgb[1]}`); assert.deepEqual([lit.diag.stars, lit.diag.streak, lit.diag.head], [0, 0, 0], '俯視看不到天空：天上的一個指令都不送');
  const sky = [0, 0, 1, 0.5], seen = await shot('抬頭看火流星', { box: sky }), off = await shot('抬頭看火流星', { box: sky, set: { level: 4 } }); assert.equal(seen.error, 0); assert.ok(seen.bright - off.bright > 40, `火流星要看得到：${seen.bright - off.bright}`); assert.deepEqual(seen.state, { blend: true, depth: true, mask: true, vao: true });
  const eye = await shot('近', { box: sky, run: 8.3 }), fresh = await shot('近', { box: sky }); assert.ok(eye.bright - fresh.bright > 15, `適應後星星要多：${eye.bright - fresh.bright}`); assert.deepEqual(errors, []);
}
test('真瀏覽器：照亮地面、火流星、星星看得到，俯視不畫天空', () => openLab('meteors', drawn));
test('改壞會紅：火流星沒有畫出來', () => openLab('meteors', async k => { await assert.rejects(drawn(k), /火流星要看得到/); }, [FILE, 'if (o.shine > 0.01) {', 'if (false) {']));

// 沒有平行編譯的瀏覽器：事件開始就先備好，不等第一次要畫
const early = (t, m) => { const e = event(), run = (s, level) => warmed(t, m.installMeteor, ms => input(e, e.phases.warn + ms, UP, { level }), s); assert.equal(run(19, 1), 0, '進場 20 秒內不搶'); assert.equal(run(21, 1), 3, '還沒畫之前就要編好'); assert.equal(run(21, 4), 0, '第 4 級不編'); };
test('沒有平行編譯也提早編好', async t => early(t, await load()));
test('改壞會紅：等到要畫才編', t => withMutant(FILE, [FILE, 'if (o && i.level < 4) { stars.warm(); streak.warm(); head.warm(); }', ''], async m => assert.throws(() => early(t, m), /還沒畫之前就要編好/)));
