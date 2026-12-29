// G8L-211 日蝕互動。瀏覽器不在預設位置時用環境變數 CHROMIUM_PATH
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraOf, event as plain, openLab, withMutant } from './sky-interact-lab/test-kit.mjs';

const event = o => plain({ kind: 'eclipse', ...o }), FILE = 'odin-eclipse-touch.mjs', load = () => import(`../ops/ro-stack/dashboard/${FILE}`);
const SUN = [Math.sin(3.75) * Math.cos(0.56), -Math.sin(0.56), Math.cos(3.75) * Math.cos(0.56)], AT = [3.75 * 180 / Math.PI, 0.56 * 180 / Math.PI], people = Array.from({ length: 40 }, (_, i) => ({ id: 100 + i, x: i, z: 0 }));
const input = (e, ms, cam, more = {}) => ({ event: e, ms, hero: { x: 0, z: 0 }, people, ...cam, sun: SUN, trees: [[2, 0, 3], [50, 0, 3]], level: 1, reduced: false, ...more });
const play = (m, e, from, to, cam, more = {}, state = m.createEclipse()) => { let o = null; const reacts = []; for (let t = from; t <= to; t += 50) { o = state.step(input(e, t, cam, more)); reacts.push(...o?.reacts ?? []); } return { o, reacts, state }; };
const CHECKS = {
  全黑三分鐘多一點(m) { // 照播報的三分鐘；月亮比太陽大一點，前十秒、後三秒也已經全遮
    const e = event(); let n = 0; for (let t = e.phases.warn; t < e.phases.clear; t += 1000) if (m.eclipseClock(e, t).covered === 1) n++; assert.ok(Math.abs(n - 193) <= 2, `全黑 ${n} 秒`); const c = m.eclipseClock(e, 0); assert.ok(c.from <= e.phases.peak && c.from > e.phases.peak - 12e3, '播報說全食的那一刻已經全黑'); },
  來去要快(m) { const e = event(), c = m.eclipseClock(e, 0), at = t => m.eclipseClock(e, t).covered; assert.ok(at(c.from - 45e3) < 0.94, '45 秒前還有一彎'); assert.ok(at(c.from - 5e3) > 0.98, '5 秒前幾乎全遮'); assert.ok(at(c.to + 15e3) < 0.94, '結束 15 秒就回到一彎'); assert.ok(at(e.phases.peak - 60e3) > 0.85 && at(e.phases.peak - 60e3) < 0.95); },
  不倒退不跳(m) { const e = event(), c = m.eclipseClock(e, 0); let was = 0; for (let t = e.phases.warn; t <= c.from; t += 1000) { const v = m.eclipseClock(e, t).strength; assert.ok(v >= was - 1e-9 && v - was < 0.03); was = v; } assert.equal(m.eclipseClock(e, e.phases.clear).strength, 0); },
  全食前直視刺白(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.from - 100e3, c.from - 97e3, cameraOf(...AT)); assert.ok(o.glow > 0.55, `刺白 ${o.glow}`); },
  沒看太陽不刺白(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.from - 100e3, c.from - 97e3, cameraOf(20, -50)); assert.equal(o.glow, 0); assert.equal(o.burn, 0); },
  全食時可以看(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.from + 60e3, c.from + 63e3, cameraOf(...AT)); assert.equal(o.glow, 0); assert.equal(o.shadow, 0, '全食沒有影子'); assert.equal(o.patches.length, 0); },
  全食結束還在看會刺眼(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.to - 3e3, c.to + 3e3, cameraOf(...AT)); assert.ok(o.glow > 0.5); },
  刺白不是一瞬間(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.from - 100e3, c.from - 99.9e3, cameraOf(...AT)); assert.ok(o.glow < 0.05, `0.1 秒就 ${o.glow}`); assert.ok(play(m, e, c.from - 100e3, c.from - 99e3, cameraOf(...AT)).o.glow < 0.4, '一秒還不到一半'); },
  兩次強閃隔三秒(m) { const e = event(), t0 = m.eclipseClock(e, 0).from - 200e3, s = m.createEclipse(), strong = []; let was = 0, end = null; for (let t = t0; t < t0 + 60e3; t += 50) { const { glow } = s.step(input(e, t, (t - t0) % 2600 < 2000 ? cameraOf(...AT) : cameraOf(20, -50))); if (glow > 0.3 && was <= 0.3 && end !== null) strong.push(t - end); if (glow <= 0.3 && was > 0.3) end = t; was = glow; } assert.ok(strong.length > 3, '一直來回轉還是會再刺眼'); assert.ok(Math.min(...strong) >= 3000, `只隔 ${Math.min(...strong)}`); },
  影子慢慢淡掉(m) { const e = event(), c = m.eclipseClock(e, 0), at = t => m.shadowOf(m.eclipseClock(e, t), t); assert.equal(at(c.from + 1), 0); assert.ok(at(c.from - 6e3) > 0.5 && at(c.to + 6e3) > 0.5); for (let t = c.from - 10e3; t < c.from; t += 250) assert.ok(at(t) - at(t + 250) < 0.12 && at(t) >= at(t + 250)); },
  殘影約五秒(m) { const e = event(), c = m.eclipseClock(e, 0), a = play(m, e, c.from - 100e3, c.from - 97e3, cameraOf(...AT)), b = play(m, e, c.from - 96.95e3, c.from - 95e3, cameraOf(20, -50), {}, a.state); assert.ok(b.o.burn > 0.15 && b.o.glow === 0, `兩秒後 ${b.o.burn}`); const d = play(m, e, c.from - 94.95e3, c.from - 91.5e3, cameraOf(20, -50), {}, a.state); assert.equal(d.o.burn, 0); },
  減少動態減半(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.from - 100e3, c.from - 95e3, cameraOf(...AT), { reduced: true }); assert.ok(o.glow <= 0.5); assert.equal(play(m, e, c.from - 6e3, c.from - 5e3, cameraOf(20, -50), { reduced: true }).o.band, 0); },
  條紋很淡只在前後二十秒(m) { const e = event(), c = m.eclipseClock(e, 0), band = t => play(m, e, t - 100, t, cameraOf(20, -50)).o.band; assert.ok(band(c.from - 5e3) > 0.02 && band(c.from - 5e3) <= 0.03); assert.ok(band(c.to + 5e3) > 0.02); assert.equal(band(c.from - 25e3), 0); assert.equal(band(c.from + 5e3), 0); },
  光斑落在樹蔭(m) { const [x, z] = m.shadeOf([0, 0, 3], [0.6, -0.5, 0.62]); assert.ok(x < -2 && z < -2, '在太陽的反方向'); const [a, b] = m.shadeOf([0, 0, 3], [0.99, -0.02, 0]); assert.ok(Math.hypot(a, b) <= 9.01); },
  同一秒一起反應(m) { const e = event(), c = m.eclipseClock(e, 0), run = () => play(m, e, c.from - 1e3, c.from + 3e3, cameraOf(20, -50)).reacts, a = run(); assert.equal(a.length, 24, '每人一次、最多 24 人'); assert.equal(new Set(a.map(r => r.id)).size, 24); assert.deepEqual(a, run()); assert.ok(a.every(r => r.kind === 'cheer')); },
  第四級不畫(m) { const e = event(), c = m.eclipseClock(e, 0), { o } = play(m, e, c.from - 10e3, c.from - 8e3, cameraOf(...AT), { level: 4 }); assert.equal(o.glow, 0); assert.equal(o.patches.length, 0); },
  沒有事件回空(m) { const e = event(), s = m.createEclipse(); assert.equal(s.step(input(null, 1, cameraOf(0, 0))), null); assert.equal(s.step(input(e, e.phases.warn - 1, cameraOf(0, 0))), null); assert.equal(s.step(input(e, e.phases.clear, cameraOf(0, 0))), null); },
  背景回來不補(m) { const e = event(), c = m.eclipseClock(e, 0), s = m.createEclipse(); s.step(input(e, c.from - 5e3, cameraOf(20, -50))); assert.equal(s.step(input(e, c.from + 60e3, cameraOf(20, -50))).reacts.length, 0); },
};
for (const [name, check] of Object.entries(CHECKS)) test(name, async () => check(await load()));
const EVENTS = 'odin-weather-events.mjs', MUTANTS = [ // [名稱, 檔, 原文, 改壞, 哪一條要紅]
  ['全黑變一分鐘', EVENTS, 'TOTAL = 3 * MIN', 'TOTAL = 1 * MIN', '全黑三分鐘多一點'], ['慢慢遮不忽然黑', EVENTS, 'ECLIPSE_IN = 45e3', 'ECLIPSE_IN = 300e3', '來去要快'], ['結束慢慢亮', EVENTS, 'ECLIPSE_OUT = 15e3', 'ECLIPSE_OUT = 90e3', '來去要快'], ['剛閃過又閃', FILE, 'rest * 1000 < FLASH_GAP', 'false', '兩次強閃隔三秒'], ['影子忽然不見', FILE, 'goneMs: 4e3', 'goneMs: 1', '影子慢慢淡掉'],
  ['全食也刺眼', FILE, 'spot && !total', 'spot', '全食時可以看'], ['全食還有影子', FILE, '(c.total ? 0 :', '(c.total ? 1 :', '全食時可以看'], ['一瞬間全白', FILE, 'rise: 0.35', 'rise: 1.4', '刺白不是一瞬間'],
  ['殘影馬上沒', FILE, 'imageMs: 5000', 'imageMs: 500', '殘影約五秒'], ['殘影不會退', FILE, 'burn - dt * 1000', 'burn - 0 * dt', '殘影約五秒'], ['減少動態沒作用', FILE, 'i.reduced ? 0.5 : 1)', '1)', '減少動態減半'], ['條紋太深', FILE, 'band: 0.03,', 'band: 0.3,', '條紋很淡只在前後二十秒'],
  ['光斑在向陽那邊', FILE, 'x - sun[0] * k', 'x + sun[0] * k', '光斑落在樹蔭'], ['第四級還在畫', FILE, 'full = i.level < 4', 'full = true', '第四級不畫'], ['每人不同刻用亂數', 'odin-sky-touch.mjs', "unit(key, p.id) * spread", 'Math.random() * spread', '同一秒一起反應'],
  ['人數沒上限', 'odin-sky-touch.mjs', 'people.slice(0, MAX_PEOPLE)', 'people', '同一秒一起反應'], ['背景回來補一堆', 'odin-sky-touch.mjs', 'gap < 2000', 'gap < 1e12', '背景回來不補'],
];
for (const [name, file, from, to, red] of MUTANTS) test(`改壞會紅：${name}`, () => withMutant(FILE, [file, from, to], async m => assert.throws(() => CHECKS[red](m), { name: 'AssertionError' })));

const ground = { box: [0.05, 0.3, 0.9, 0.6] };
async function drawn({ shot, errors }) {
  const far = await shot('遠', ground), off = await shot('遠', { ...ground, set: { level: 4 } }); assert.equal(far.error, 0); assert.ok(far.diag.ground > 0); assert.deepEqual(far.state, { blend: true, depth: true, mask: true, vao: true }, '顯示卡狀態要還原');
  assert.ok(far.rgb[0] - off.rgb[0] > 0.6, `光斑要看得到：${far.rgb[0] - off.rgb[0]}`);
  const n = (await shot('最強')).diag; const again = (await shot('最強')).diag; assert.deepEqual(n, again, '全食時一個指令都不送');
  const stare = await shot('直視太陽', { run: 3 }), plain = await shot('直視太陽', { run: 3, set: { level: 4 } }); assert.ok(stare.rgb[2] - plain.rgb[2] > 35, '直視要刺白'); assert.deepEqual(errors, []);
}
test('真瀏覽器：光斑、刺白看得到，全食不畫，狀態還原', () => openLab('eclipse', drawn));
test('改壞會紅：光斑沒有畫出來', () => openLab('eclipse', async k => { await assert.rejects(drawn(k), /光斑要看得到/); }, [FILE, 'color = vec4(vec3(1.0, 0.93, 0.78) * k, 1.0);', 'color = vec4(0.0);']));
