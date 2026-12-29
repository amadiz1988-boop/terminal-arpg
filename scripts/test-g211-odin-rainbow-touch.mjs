// G8L-211 彩虹互動。瀏覽器不在預設位置時用環境變數 CHROMIUM_PATH
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraOf, event, openLab, withMutant, warmed } from './sky-interact-lab/test-kit.mjs';

const FILE = 'odin-rainbow-touch.mjs', load = () => import(`../ops/ro-stack/dashboard/${FILE}`), sunAt = up => [0, -Math.sin(up * Math.PI / 180), -Math.cos(up * Math.PI / 180)], SUN = sunAt(15), POOLS = Array.from({ length: 12 }, (_, i) => [i * 6, 0, 2]); // 太陽在南邊
const input = (e, ms, more = {}) => ({ event: e, ms, hero: { x: 0, z: 0 }, people: [], ...cameraOf(0, -50), sun: SUN, pools: POOLS, level: 1, reduced: false, ...more });
const play = (m, e, from, to, more = {}, state = m.createRainbow()) => { let o = null, found = 0; const reacts = []; for (let t = from; t <= to; t += 50) { o = state.step(input(e, t, typeof more === 'function' ? more(t) : more)); reacts.push(...o?.reacts ?? []); found += o?.found ? 1 : 0; } return { o, reacts, found, state }; };
const walk = (t0, speed, x0 = 0) => t => ({ people: [{ id: 7, x: x0 + (t - t0) / 1000 * speed, z: 0 }] });
const CHECKS = {
  雙虹九十秒(m) { for (const id of ['a', 'b', 'c', 'd']) { const e = event({ id }), c = m.bowClock(e, 0); let n = 0; for (let t = e.phases.warn; t < e.phases.clear; t += 1000) if (m.bowClock(e, t).double > 0.5) n++; assert.ok(n > 75 && n < 95, `${n} 秒`); assert.ok(c.from > e.phases.peak && c.to < e.phases.fade); } },
  從一端擦掉(m) { const e = event(); assert.equal(m.bowClock(e, e.phases.fade).wipe, 0); assert.ok(m.bowClock(e, e.phases.clear).wipe > 1); const sides = new Set(Array.from({ length: 20 }, (_, i) => m.bowClock(event({ id: `x${i}` }), 0).side)); assert.deepEqual([...sides].sort((a, b) => a - b), [-1, 1]); },
  背對太陽才看得到(m) { assert.equal(m.aimOf(cameraOf(0, 10).view, SUN), 1); assert.equal(m.aimOf(cameraOf(180, 10).view, SUN), 0); assert.equal(m.aimOf(cameraOf(0, -50).view, SUN), 1, '低頭看水窪也算'); },
  找到只算一次(m) { const e = event(), t = e.phases.peak; assert.equal(play(m, e, t, t + 2e3).found, 1); assert.equal(play(m, e, t, t + 2e3, cameraOf(180, 10)).found, 0); },
  太陽太高沒有虹(m) { const e = event(), { o } = play(m, e, e.phases.peak, e.phases.peak, { sun: sunAt(43) }); assert.equal(o.strength, 0); assert.equal(o.pools.length, 0); },
  踩水窪才有水圈(m) { const e = event(), t = e.phases.peak; assert.ok(play(m, e, t, t + 1500, walk(t, 1.2)).o.ripples.length >= 2); assert.equal(play(m, e, t, t + 1500, walk(t, 1.2, 2.3)).o.ripples.length, 0, '走在乾地'); assert.equal(play(m, e, t, t + 1500, walk(t, 0)).o.ripples.length, 0, '站著不動'); assert.equal(play(m, e, t, t + 100, s => ({ people: [{ id: 7, x: s === t ? 0 : 6, z: 0 }] })).o.ripples.length, 0, '瞬移'); },
  會再聚回來(m) { const e = event(), t = e.phases.peak, a = play(m, e, t, t + 1500, walk(t, 1.2)), b = play(m, e, t + 1550, t + 4e3, { people: [] }, a.state); assert.equal(b.o.ripples.length, 0); },
  水圈有上限留最新(m) { const e = event(), t = e.phases.peak, crowd = Array.from({ length: 24 }, (_, i) => i), { o } = play(m, e, t, t + 1000, s => ({ people: crowd.map(i => ({ id: i, x: (i % 10) * 0.05 + (s - t) / 1000 * 1.2, z: 0 })) })); assert.equal(o.ripples.length, 12); assert.ok(o.ripples.every((r, i, l) => i === 0 || r.at >= l[i - 1].at)); },
  水窪挑最近的(m) { const e = event(), t = e.phases.peak; assert.deepEqual(play(m, e, t, t).o.pools.map(p => p[0]), [0, 6, 12, 18, 24, 30, 36, 42]); assert.equal(play(m, e, t, t, { level: 3 }).o.pools.length, 4); assert.equal(play(m, e, t, t, { level: 4 }).o.pools.length, 0); },
  同一刻提醒雙虹(m) { const e = event(), c = m.bowClock(e, 0), people = Array.from({ length: 40 }, (_, i) => ({ id: i, x: 0, z: 0 })), run = () => play(m, e, c.from, c.from + 9e3, { people }).reacts, a = run(); assert.equal(a.length, 24); assert.deepEqual(a, run()); },
  沒有事件回空(m) { const e = event(), s = m.createRainbow(); assert.equal(s.step(input(null, 1)), null); assert.equal(s.step(input(e, e.phases.clear)), null); },
};
CHECKS.太陽降下來才算找到 = m => { const e = event(), t = e.phases.peak, a = play(m, e, t, t + 2e3, { sun: sunAt(43) }); assert.equal(a.found, 0, '沒有虹不能算找到'); assert.equal(play(m, e, t + 2050, t + 4e3, {}, a.state).found, 1); };
for (const [name, check] of Object.entries(CHECKS)) test(name, async () => check(await load()));
const MUTANTS = [
  ['沒有虹也算找到', FILE, 'c.strength * low > 0.3', 'c.strength > 0.3', '太陽降下來才算找到'],
  ['雙虹太久', FILE, 'doubleMs: 90e3', 'doubleMs: 400e3', '雙虹九十秒'], ['整條一起沒', FILE, '(ms - p.fade) / (p.clear - p.fade)) * 1.15', '0)', '從一端擦掉'], ['都從同一端', FILE, "unit(event.id, 'side') < 0.5", 'true', '從一端擦掉'], ['面向太陽也看得到', FILE, '-(f[0] * sun[0] + f[2] * sun[2])', '(f[0] * sun[0] + f[2] * sun[2])', '背對太陽才看得到'],
  ['一直說找到', FILE, 'if (now) found = true;', '', '找到只算一次'], ['太陽多高都有', FILE, 'smooth(41, 36, ', '1 || smooth(41, 36, ', '太陽太高沒有虹'], ['乾地也有水圈', FILE, 'if (pools.some(q => Math.hypot(p.x - q[0], p.z - q[1]) < q[2]))', 'if (true)', '踩水窪才有水圈'], ['瞬移也算踩', FILE, ' || Math.hypot(p.x - was[0], p.z - was[1]) > 4', '', '踩水窪才有水圈'],
  ['不會聚回來', FILE, 'ms - r.at < BOW.rippleMs', 'true', '會再聚回來'], ['水圈沒上限', FILE, 'if (ripples.length > BOW.ripples) ripples.shift();', '', '水圈有上限留最新'], ['丟掉最新的', FILE, 'ripples.shift()', 'ripples.pop()', '水圈有上限留最新'], ['水窪不挑最近', FILE, '.sort((a, b) =>', '.toSorted((b, a) =>', '水窪挑最近的'], ['第四級還在畫', FILE, 'full = i.level < 4', 'full = true', '水窪挑最近的'],
];
// 「丟掉最新的」數量一樣，要看留下的是不是最新
const plain = CHECKS.水圈有上限留最新.bind(CHECKS);
CHECKS.水圈有上限留最新 = m => { plain(m); const e = event(), t = e.phases.peak, crowd = Array.from({ length: 20 }, (_, i) => i), s = m.createRainbow(); let o; for (let k = 0; k <= 30; k++) o = s.step(input(e, t + k * 50, { people: crowd.map(i => ({ id: i, x: k * 0.06 - (i % 5) * 0.01, z: 0 })) })); assert.ok(t + 1500 - o.ripples.at(-1).at < 700, '最新的要在'); };
test('水圈滿了丟最舊的', async () => CHECKS.水圈有上限留最新(await load()));
for (const [name, file, from, to, red] of MUTANTS) test(`改壞會紅：${name}`, () => withMutant(FILE, [file, from, to], async m => assert.throws(() => CHECKS[red](m), { name: 'AssertionError' })));

async function drawn({ shot, errors }) {
  const near = { box: [0.3, 0.3, 0.5, 0.25] }, on = await shot('遠', near), off = await shot('遠', { ...near, set: { level: 4 } }), diff = on.rgb.map((v, i) => v - off.rgb[i]); assert.equal(on.error, 0); assert.deepEqual(on.state, { blend: true, depth: true, mask: true, vao: true });
  assert.ok(Math.min(...diff) > 1.5, `水窪裡要有虹：${diff}`);
  const back = await shot('遠', { box: [0, 0, 1, 1], set: { yaw: 180 } }), none = await shot('遠', { box: [0, 0, 1, 1], set: { yaw: 180, level: 4 } }); assert.ok(Math.max(...back.rgb.map((v, i) => v - none.rgb[i])) < 0.15, '面向太陽，水窪裡沒有虹');
  const calm = await shot('踩水窪', { set: { hop: false } }), step = await shot('踩水窪', { set: { hop: true }, run: 3 }); assert.ok(step.out.ripples.length > 0 && calm.out.ripples.length === 0); assert.deepEqual(errors, []);
}
test('真瀏覽器：水窪裡有虹，面向太陽就沒有', () => openLab('rainbow', drawn));
test('改壞會紅：水窪裡沒有畫出虹', () => openLab('rainbow', async k => { await assert.rejects(drawn(k), /水窪裡要有虹/); }, [FILE, '- 0.8 * broken) * 0.40'.replace('- 0.8 * broken)', '- min(1.0, 1.25 * broken))'), '- min(1.0, 1.25 * broken)) * 0.0']));

// 沒有平行編譯的瀏覽器：事件開始就先備好，不等第一次要畫
const early = (t, m) => { const e = event(), run = (s, level) => warmed(t, m.installRainbow, ms => input(e, e.phases.warn + ms, { level }), s); assert.equal(run(19, 1), 0, '進場 20 秒內不搶'); assert.equal(run(21, 1), 1, '還沒畫之前就要編好'); assert.equal(run(21, 4), 0, '第 4 級不編'); };
test('沒有平行編譯也提早編好', async t => early(t, await load()));
test('改壞會紅：等到要畫才編', t => withMutant(FILE, [FILE, 'if (o && i.level < 4) { water.warm(); }', ''], async m => assert.throws(() => early(t, m), /還沒畫之前就要編好/)));
