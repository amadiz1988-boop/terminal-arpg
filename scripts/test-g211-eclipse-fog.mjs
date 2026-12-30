// G8L-211 日蝕（血月）變暗時，遠處的霧跟著天空一起暗、一起亮回來（正式機 12/30 12:59：天空和近處都黑了，遠處的房子還是白天的淡藍白）。不開瀏覽器。變異在最後。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Sky, eventOf } from './lib/weather-fake-stage.mjs';
import { withMutant } from './sky-interact-lab/test-kit.mjs';

const sum = c => c[0] + c[1] + c[2], view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], near = (a, b, why) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${why} ${a} ≠ ${b}`));
const airAt = (W, e, t) => { const env = Sky.environment(e.map, t); return W.tuned(env, e, t).air ?? [1, 1, 1]; };
const CHECKS = {
  日蝕的霧色一路變暗再亮回來(W) {
    const e = eventOf('eclipse'), p = e.phases, live = t => airAt(W, { ...e, intensity: strengthAt(e, t) }, t), total = live(p.peak + 60e3), before = live(p.warn + 60e3), after = live(p.clear - 30e3);
    assert.ok(sum(before) > 2.8 && sum(after) > 2.8, `前後和平常一樣 ${before} ${after}`); assert.ok(sum(total) < 1.5, `全蝕時一半以下 ${total}`);
    let was = 3; for (let t = p.warn; t <= p.peak; t += 1000) { const now = sum(live(t)); assert.ok(now <= was + 1e-9, '越來越暗，不准跳回'); assert.ok(was - now < 0.2, `一秒內不准跳 ${was - now}`); was = now; }
  },
  血月也跟著暗極光彩虹不變(W) { for (const [kind, dark] of [['bloodmoon', true], ['aurora', false], ['rainbow', false]]) { const e = eventOf(kind), t = e.phases.peak + 60e3, a = airAt(W, { ...e, intensity: strengthAt(e, t) }, t); if (dark) assert.ok(sum(a) < 2.5, `${a}`); else assert.deepEqual([...a], [1, 1, 1], kind); } },
};
const { intensityAt } = await import('../ops/ro-stack/dashboard/odin-weather-events.mjs'), strengthAt = (e, t) => intensityAt(e, t);
const real = await import('../ops/ro-stack/dashboard/odin-weather-stage.mjs');
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(real));

const dome = S => { S.setFarMap({ width: 400, height: 400, mapped: true, sheet: () => null }); S.setAir(true); S.setHorizon(true, view); S.setSkyAir(null); };
const TINT = [0.62, 0.38, 0.29], SKY = {
  遠處的東西和天空低處乘同一個顏色(S) {
    const all = () => { S.setSkyAir(null); S.setHorizon(true, view); const f = S.airFog(view, 0, 0, [0, 0, 0], 0); return { sky: S.skyAir(view), fog: f.rgb, land: S.farInto(view).slice(0, 3), sea: S.seaFog({ use: true, exist: true, near: 30, far: 190, color: [1, 1, 1] }).color }; };
    dome(S); S.setAirTint(null); const day = all(); S.setAirTint(TINT); const dark = all(); for (const k of Object.keys(day)) near(dark[k], day[k].map((v, i) => v * TINT[i]), k); S.setAirTint(null); const back = all(); for (const k of Object.keys(day)) near(back[k], day[k], `${k} 亮回來`);
  },
};
const sky = await import('../ops/ro-stack/dashboard/odin-sky.mjs');
for (const [name, check] of Object.entries(SKY)) test(name, () => check(sky));
test('每一種霧色都接到：城鎮質感、圖自己的霧、雨霧、沉浸、船', () => {
  const g = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx.mjs', import.meta.url), 'utf8'), body = g.slice(g.indexOf('function applyFog('), g.indexOf('const S = env.shroud;'));
  assert.match(body, /setAirTint\(dim\)/); assert.ok(body.includes('shade(a.rgb)')); assert.equal(body.split('shade(fogBase.color)').length, 3); assert.ok(body.includes('const col = shade(day.map(')); assert.ok(!/hourOf\(env\.sun\.elev, env\.tod\.night\)|const n = env\.tod\.night/.test(body), '日蝕點燈用的 night 不能拿來把霧染成夜裡的藍');
  const ship = readFileSync(new URL('../ops/ro-stack/dashboard/odin-ship-stage.mjs', import.meta.url), 'utf8'); assert.equal(ship.split('rimOf(env)').length, 3);
});
for (const [name, file, from, to, run] of [
  ['事件沒給霧色', 'odin-weather-stage.mjs', ' out.air = L.air;', '', W => CHECKS['日蝕的霧色一路變暗再亮回來'](W)],
  ['天空低處沒暗', 'odin-sky.mjs', '* b.gain[c], h * rest) * airTint[c]', '* b.gain[c], h * rest)', S => SKY['遠處的東西和天空低處乘同一個顏色'](S)],
  ['遠處往白天的天邊靠', 'odin-sky.mjs', 'look.horizon[i] * airTint[i] - c', 'look.horizon[i] - c', S => SKY['遠處的東西和天空低處乘同一個顏色'](S)],
]) test(`變異：${name}`, () => withMutant(file, [file, from, to], m => assert.throws(() => run(m), { name: 'AssertionError' })));
