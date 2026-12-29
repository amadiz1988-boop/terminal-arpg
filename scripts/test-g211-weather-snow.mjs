// G8L-211 暴風雪的雪霧與身上積雪：數字與著色器接點（不開瀏覽器）
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/weather-all-on.mjs';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import * as S from '../ops/ro-stack/dashboard/odin-weather-stage.mjs';
import { COAT, coatWanted, createCoat, injectCoat } from '../ops/ro-stack/dashboard/odin-gfx-bodysnow.mjs';
import { VEIL, VEIL_TIERS, blownAt, sightAt, thickAt, windAt } from '../ops/ro-stack/dashboard/odin-gfx-whiteout.mjs';
import { clearing, installEyewall } from '../ops/ro-stack/dashboard/odin-gfx-eyewall.mjs';
import { injectModels, injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { FIELD, createField, heapAt, injectCling } from '../ops/ro-stack/dashboard/odin-gfx-snowfield.mjs';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import vs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';
import fs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';

test('每一種事件從警戒到解除都算得出這一刻的樣子（雷暴、暴風雪曾經一開始就丟錯，整套退場）', () => {
  const seen = new Set();
  for (let t = Date.UTC(2026, 11, 29); t < Date.UTC(2027, 0, 28); t += 600e3) for (const e of E.eventsAt(t, 0).current) if (!seen.has(e.kind)) { seen.add(e.kind); for (let ms = e.phases.warn; ms < e.phases.clear; ms += 30e3) if (!S.FUNNEL_OF[e.kind] && S.LOCAL[e.kind]) assert.equal(S.shaped(e, ms, 0).id, e.id); }
  assert.ok(seen.has('thunder') && seen.has('blizzard'));
});

test('雪霧：濃的那一陣十格出頭就看不見，幾秒後露出來；風推著走不倒退', () => {
  const at = Date.UTC(2027, 0, 3, 4), list = Array.from({ length: 6000 }, (_, i) => at + i * 100), thick = list.map(thickAt), thin = thick.map(x => x < 0.35), sight = list.map(sightAt);
  assert.ok(Math.max(...thick) <= 1 && Math.min(...thick) >= 0.28); assert.ok(Math.min(...sight) < 10 && Math.max(...sight) > 32);
  let run = 0, longest = 0, dense = 0; for (const x of thin) { run = x ? run + 1 : 0; longest = Math.max(longest, run); } for (const x of thick) dense += x > 0.9; assert.ok(longest < 170, `最長 ${longest / 10} 秒沒有陣風`); assert.ok(dense / list.length > 0.06 && dense / list.length < 0.6);
  for (let i = 1; i < list.length; i++) { const d = blownAt(list[i]) - blownAt(list[i - 1]); assert.ok(d >= VEIL.calm * 0.099 && d < 4 && Math.abs(d - windAt(list[i] - 50) / 10) < 0.05, '雪片拖多長要跟真的被推多快一致'); }
  assert.ok(VEIL_TIERS.every((t, i) => !i || t.sheets <= VEIL_TIERS[i - 1].sheets)); // 吃力就少畫
});

test('身上積雪：剛到乾淨、約 24 秒積滿就停、走著也慢慢變厚、停下來抖掉一些、離開後先濕再乾', () => {
  const c = createCoat(), me = { id: 10, x: 5, z: 5, mine: true }, run = (from, to, kind) => { for (let t = from; t <= to; t += 100) c.step(t, [me], kind); };
  run(0, 0, 'snow'); assert.equal(c.of(10).on, 0); run(100, 12e3, 'snow'); const half = c.of(10).on; run(12100, 26e3, 'snow'); const full = c.of(10).on; run(26100, 200e3, 'snow');
  assert.ok(half > 0.4 * full && half < 0.6 * full); assert.equal(c.of(10).on, full, '積滿就停'); assert.ok(full >= COAT.cap[0] && full <= COAT.cap[1]);
  for (let i = 0; i < 5; i++) { me.x++; c.step(200100 + i * 100, [me], 'snow'); } assert.ok(c.of(10).on > 0.9 * full, '走著不會掉光'); const off = []; for (let i = 5; i < 10; i++) off.push(...c.step(200100 + i * 100, [me], 'snow')); assert.equal(off.length, 1, '停下來抖一次'); const shaken = c.of(10).on; assert.ok(shaken < 0.9 * full && shaken > 0.3 * full, '抖掉一些，不是全掉');
  run(201e3, 210e3, null); const wet = c.of(10); assert.ok(wet.on < shaken && wet.wet > 0.2, '融的時候變濕'); run(210100, 224e3, null); assert.equal(c.of(10).on, 0); assert.ok(c.of(10).wet > 0.05); run(224100, 275e3, null); assert.equal(c.size, 0, '乾了就什麼都不記'); assert.equal(c.pack(new Float32Array(48)), 0);
});
test('一群人厚薄不一；沙塵洗不濕；沒有事件不記任何人', () => {
  const c = createCoat(), list = Array.from({ length: 12 }, (_, i) => ({ id: 2000001 + i, x: i, z: 0 })); c.step(0, list, null); assert.equal(c.size, 0);
  for (let t = 0; t <= 60e3; t += 500) c.step(t, list, 'snow'); const on = list.map(p => c.of(p.id).on); assert.ok(Math.max(...on) - Math.min(...on) > 0.3); assert.equal(c.pack(new Float32Array(48)), 12);
  const d = createCoat(); for (let t = 0; t <= 40e3; t += 500) d.step(t, list, 'dust'); for (let t = 40500; t <= 50e3; t += 500) d.step(t, list, null); assert.ok(list.every(p => (d.of(p.id)?.wet ?? 0) === 0));
});
test('著色器：網址沒有開就一個字都不變；開了接得上，取樣器沒有變多', () => {
  assert.equal(coatWanted('?map=x'), false); assert.equal(coatWanted('?weatherart=1'), true); assert.equal(coatWanted('?weatherart=10'), false);
  for (const [relief, wear] of [[false, false], [true, true]]) { const was = injectSpriteBatch(vs, fs, relief, wear), now = injectCoat(was); assert.ok(now.vs.includes('g211CoatAt(aPositionZIndex)') && now.fs.includes('g211Coat(textureSample.rgb')); const n = s => (s.match(/uniform[^;]*sampler/g) ?? []).length; assert.equal(n(now.fs), n(was.fs)); }
  assert.equal(injectCoat({ vs: 'x', fs: 'y' }), null);
});
test('颱風眼：眼裡雲散、太陽出來，眼外一個指令都不送', () => {
  const w = { cloud: 0.95, sunDim: 0.4, wind: 1 }, a = clearing(w, 1); assert.ok(a.cloud < 0.2 && a.sunDim === 1 && a.wind === 1); assert.deepEqual(clearing(w, 0), w); assert.equal(w.cloud, 0.95);
  const ring = installEyewall({ gl: new Proxy({}, { get(_, k) { throw new Error(`眼外碰了顯示卡 ${String(k)}`); } }) }); assert.equal(ring.frame({ eye: 0, center: [1, 1] }), 0);
});

test('雪堆：背風那面最高、往外慢慢沒了、迎風面只有一小截；風向小晃不搬', () => {
  const wall = (x, z) => x === 10 && z >= 0 && z <= 20, D = FIELD.drift, at = x => heapAt(x, 10, [1, 0], wall);
  for (let x = 11; x < 16; x++) assert.ok(at(x) > at(x + 1) && at(x) > 0, '靠牆最高，往外一路斜下去'); assert.ok(at(11) > at(9)); assert.equal(at(20), 0); assert.equal(at(5), 0); assert.ok(at(8.5) > at(9.5), '迎風牆腳是空溝，雪堆在外面一圈'); assert.ok(at(11) <= D.high * 1.2);
  assert.ok(heapAt(11, 10, [1, 0], (x, z) => x >= 7 && x <= 10 && z >= 0 && z <= 20) > at(11), '越厚的東西背後堆越高');
  let asked = 0; const f = createField((x, z) => { asked++; return wall(x, z); }); f.aim('m', [1, 0]); const h = f.at(12.5, 10.5); assert.ok(h > 0); const once = asked; f.aim('m', [1, 0.05]); assert.equal(f.at(12.5, 10.5), h); assert.equal(asked, once, '算過的不再算'); f.aim('m', [-1, 0]); assert.notEqual(f.at(12.5, 10.5), h);
});

test('黏雪接得上模型的著色器；沒有事件時整段跳過', () => {
  const out = injectCling(injectModels(modelsFs)); assert.ok(out.includes('if (uG211Cling.z <= 0.0) return c;')); assert.equal(injectCling('void main() {}'), null);
});
