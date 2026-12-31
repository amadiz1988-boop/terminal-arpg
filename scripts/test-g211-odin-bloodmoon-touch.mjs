// G8L-211 血月互動。瀏覽器不在預設位置時用環境變數 CHROMIUM_PATH
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIN, cameraOf, event, openLab, withMutant, warmed } from './sky-interact-lab/test-kit.mjs';

const FILE = 'odin-bloodmoon-touch.mjs', load = () => import(`../ops/ro-stack/dashboard/${FILE}`), LAMPS = [[20, 0, 6]], people = Array.from({ length: 40 }, (_, i) => ({ id: 100 + i, x: i, z: 0 })), CAM = cameraOf(0, 24);
const input = (e, ms, more = {}) => ({ event: e, ms, hero: { x: 0, z: 0 }, people, ...CAM, lamps: LAMPS, level: 1, reduced: false, ...more });
const play = (m, e, from, to, more = {}, state = m.createBloodmoon()) => { let o = null; const reacts = []; for (let t = from; t <= to; t += 50) { const x = typeof more === 'function' ? more(t) : more; o = state.step(input(e, t, x)); reacts.push(...o?.reacts ?? []); } return { o, reacts, state }; };
const CHECKS = {
  高峰整段都是紅的(m) { const e = event(); for (let t = e.phases.peak; t <= e.phases.fade; t += MIN) assert.equal(m.bloodClock(e, t).deep, 1); assert.equal(m.bloodClock(e, e.phases.warn).deep, 0); assert.equal(m.bloodClock(e, e.phases.clear).deep, 0); let was = 0; for (let t = e.phases.warn; t < e.phases.peak; t += 1000) { const v = m.bloodClock(e, t).deep; assert.ok(v >= was && v - was < 0.02); was = v; } },
  停十秒星星才出來(m) { const e = event(), t = e.phases.peak, a = play(m, e, t, t + 5e3); assert.ok(a.o.eye > 0.3 && a.o.eye < 0.6, `${a.o.eye}`); const b = play(m, e, t + 5050, t + 11.5e3, {}, a.state); assert.ok(b.o.eye > 0.99 && b.o.milky > 0.99 && b.o.stars > 0.99); },
  一直走看不到(m) { const e = event(), t = e.phases.peak, { o } = play(m, e, t, t + 15e3, s => ({ hero: { x: -((s - t) / 1000) * 3 - 5, z: 0 } })); assert.ok(o.eye < 0.05 && o.milky === 0, `${o.eye}`); },
  燈下看不到(m) { const e = event(), t = e.phases.peak, near = { hero: { x: 19, z: 0 } }, a = play(m, e, t, t + 15e3, near); assert.equal(a.o.eye, 0); const b = play(m, e, t, t + 12e3); const c = play(m, e, t + 12050, t + 14e3, near, b.state); assert.ok(c.o.milky === 0, '走回燈下兩秒就沒了'); },
  沒紅之前不算(m) { const e = event(), t = e.phases.warn + MIN, { o } = play(m, e, t, t + 15e3); assert.equal(o.milky, 0); },
  暗處只剩輪廓(m) { const e = event(), { o } = play(m, e, e.phases.peak, e.phases.peak + 100); assert.equal(o.bodies.size, 24, '最多 24 人'); assert.ok(o.bodies.get(100) < 0.3); assert.ok(o.bodies.get(120) > 0.95, '燈下照常'); assert.ok(play(m, e, e.phases.warn, e.phases.warn + 100).o.bodies.size === 0); },
  影子與蟲聲退掉(m) { const e = event(), { o } = play(m, e, e.phases.peak, e.phases.peak); assert.equal(o.shadow, 0); assert.equal(o.insects, 0); assert.equal(play(m, e, e.phases.warn, e.phases.warn).o.insects, 1); },
  大家抬頭(m) { const e = event(), c = m.bloodClock(e, 0), run = () => play(m, e, c.from - 1e3, c.from + 16e3).reacts, a = run(); assert.equal(a.length, 24); assert.deepEqual(a, run()); assert.ok(m.bloodClock(e, c.from).deep > 0.97); },
  第四級不畫(m) { const e = event(), { o } = play(m, e, e.phases.peak, e.phases.peak + 12e3, { level: 4 }); assert.equal(o.stars, 0); assert.equal(o.milky, 0); assert.equal(o.bodies.size, 0); },
  沒有事件回空(m) { const e = event(), s = m.createBloodmoon(); assert.equal(s.step(input(null, 1)), null); assert.equal(s.step(input(e, e.phases.clear)), null); },
};
for (const [name, check] of Object.entries(CHECKS)) test(name, async () => check(await load()));
const MUTANTS = [
  ['高峰還沒全紅', FILE, 'hold: 0.72', 'hold: 0.4', '高峰整段都是紅的'], ['馬上適應', FILE, 'eyeS: 10', 'eyeS: 1', '停十秒星星才出來'], ['走路也算停', FILE, 'if (spot) movedAt = ms;', '', '一直走看不到'], ['燈下也算', 'odin-sky-touch.mjs', 'lamp > 0.15 ?', 'false ?', '燈下看不到'],
  ['燈光退得太慢', 'odin-sky-touch.mjs', 'lose = 1.5', 'lose = 30', '燈下看不到'], ['還沒紅就算', FILE, ' && c.deep > 0.5', '', '沒紅之前不算'], ['暗處照樣亮', FILE, 'body: 0.24', 'body: 1', '暗處只剩輪廓'], ['燈下也變黑', FILE, 'lampAt(i.lamps, p.x, p.z) * 1.8', '0', '暗處只剩輪廓'],
  ['名單沒上限', FILE, '.slice(0, MAX_PEOPLE)', '', '暗處只剩輪廓'], ['影子還在', FILE, 'shadow: 1 - c.deep', 'shadow: 1', '影子與蟲聲退掉'], ['第四級還在畫', FILE, 'full = i.level < 4', 'full = true', '第四級不畫'], ['每人不同刻', 'odin-sky-touch.mjs', 'unit(key, p.id) * spread', 'Math.random() * spread', '大家抬頭'],
];
// 「還沒紅就算」：銀河本來就再乘一次 deep，所以要看眼睛自己有沒有先適應
const plain = CHECKS.沒紅之前不算.bind(CHECKS);
CHECKS.沒紅之前不算 = m => { plain(m); const e = event(), t = m.bloodClock(e, 0).from - 3.7 * MIN, a = play(m, e, t, t + 15e3); assert.ok(a.o.deep > 0.05 && a.o.deep < 0.5, `這一刻要是半紅：${a.o.deep}`); assert.equal(a.o.eye, 0); };
test('半紅的時候眼睛還不會適應', async () => CHECKS.沒紅之前不算(await load()));
for (const [name, file, from, to, red] of MUTANTS) test(`改壞會紅：${name}`, () => withMutant(FILE, [file, from, to], async m => assert.throws(() => CHECKS[red](m), { name: 'AssertionError' })));

async function drawn({ shot, errors }) {
  const sky = [0, 0, 1, 0.6], first = await shot('最強', { box: sky }), eye = await shot('最強', { box: sky, run: 13 }), lamp = await shot('燈下抬頭', { box: sky, run: 13 }); assert.equal(eye.error, 0); assert.deepEqual(eye.state, { blend: true, depth: true, mask: true, vao: true });
  assert.ok(eye.bright - first.bright > 30, `適應後星星要多很多：${eye.bright - first.bright}`); assert.ok(eye.rgb[2] - first.rgb[2] > 2, `銀河要看得到：${eye.rgb[2] - first.rgb[2]}`); assert.ok(eye.bright - lamp.bright > 30, '燈下看不到');
  const down = (await shot('近')).diag.stars; assert.equal((await shot('近')).diag.stars, down, '俯視看不到天空就不畫'); assert.deepEqual(errors, []);
}
test('真瀏覽器：停下後星星與銀河出來，燈下沒有，俯視不畫', () => openLab('bloodmoon', drawn));
test('改壞會紅：銀河沒有畫出來', () => openLab('bloodmoon', async k => { await assert.rejects(drawn(k), /銀河要看得到/); }, ['odin-sky-touch.mjs', 'uSky.x * 0.050 * (0.5 + e)', '0.0']));

// 沒有平行編譯的瀏覽器：事件開始就先備好，不等第一次要畫
const early = (t, m) => { const e = event(), run = (s, level) => warmed(t, m.installBloodmoon, ms => input(e, e.phases.warn + ms, { level }), s); assert.equal(run(19, 1), 0, '進場 20 秒內不搶'); assert.equal(run(21, 1), 1, '還沒畫之前就要編好'); assert.equal(run(21, 4), 0, '第 4 級不編'); };
test('沒有平行編譯也提早編好', async t => early(t, await load()));
test('改壞會紅：等到要畫才編', t => withMutant(FILE, [FILE, 'if (o && i.level < 4) { stars.warm(); }', ''], async m => assert.throws(() => early(t, m), /還沒畫之前就要編好/)));
