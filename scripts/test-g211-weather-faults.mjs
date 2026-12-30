// G8L-211 天氣畫到一半出錯：只停那一部分、30 秒後再試、錯誤寫進手機紀錄；iPhone 把 WebGL 環境收走換新的，天氣跟著重做（使用者 12/30 日蝕演到一半不見，追查時看到以前一次錯誤整頁的天氣就都沒了）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Sky, aimAt, eventOf, stageOf } from './lib/weather-fake-stage.mjs';
import { withMutant } from './sky-interact-lab/test-kit.mjs';
const { DIARY, normalizeHuntDiag, takeHuntDiary } = await import('../ops/ro-stack/dashboard/odin-hunt-diary.mjs');

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'), page = globalThis[Symbol.for('odin.hunt.diary')];
let clock = 1e6; performance.now = () => clock; let rows = []; const quiet = fn => { const w = console.warn; console.warn = () => {}; page.current = { note: (kind, extra) => rows.push({ kind, ...extra }) }; rows = []; try { return fn(); } finally { console.warn = w; page.current = null; } };
const begin = W => { const e = eventOf('eclipse'), s = stageOf(W, e), t = e.phases.peak + 60e3; s.look(aimAt(W, e, t)); for (let i = 0; i < 5; i++) s.frame(t + i * 100); return { e, s, t, dark: () => Math.max(...s.env.tod.sky) < 0.7 * Math.max(...Sky.environment(e.map, t).tod.sky) }; };
let n = 0; const breakSky = s => { const why = `壞 ${++n} <gl>\n第二行`; let tries = 0; s.P.Renderer.gl.drawArraysInstanced = () => { tries++; throw new Error(why); }; return { get tries() { return tries; }, mend: () => { s.P.Renderer.gl.drawArraysInstanced = () => {}; } }; };

const CHECKS = {
  只停那一部分過30秒再試(W) { quiet(() => {
    const { s, t, dark } = begin(W); assert.equal(s.frame(t + 600).wonder, true); const bad = breakSky(s); let q = s.frame(t + 700); assert.equal(q.on, true, '不准整個退場'); assert.deepEqual(q.resting, ['sky']); assert.equal(q.wonder, false); assert.ok(dark(), '天色照樣暗');
    for (let i = 0; i < 100; i++) { clock += 290; q = s.frame(t + 800 + i); } assert.equal(bad.tries, 1, '停著的時候不要每格再試'); bad.mend(); clock += 1100; for (let i = 0; i < 3; i++) q = s.frame(t + 40e3 + i * 17); assert.equal(q.wonder, true, '30 秒後要回來');
  }); },
  重新打開馬上再試(W) { quiet(() => { const { s, t } = begin(W), bad = breakSky(s); s.frame(t + 700); bad.mend(); assert.equal(s.frame(t + 800).wonder, false); s.art.stop(); s.art.start(); for (let i = 0; i < 3; i++) s.frame(t + 900 + i); assert.equal(s.frame(t + 1000).wonder, true); }); },
  錯誤寫進手機紀錄(W) { quiet(() => {
    const { s, t } = begin(W); breakSky(s); s.frame(t + 700); clock += 31e3; s.frame(t + 40e3); assert.equal(rows.length, 1, '同一個錯只記一次'); assert.equal(rows[0].kind, 'art'); assert.equal(rows[0].step, 'sky'); assert.equal(rows[0].msg, `壞 ${n} gl 第二行`);
    const out = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows }); assert.deepEqual(out.rows, rows, '伺服器收得下');
  }); },
  換了新的顯示卡環境全部重做(W) { quiet(() => { const { s, t } = begin(W); assert.equal(s.frame(t + 600).wonder, true); const before = s.art.diagnostics().wonders.compiled; s.art.contextRestored(); assert.deepEqual(s.art.diagnostics().wonders.programs, []); assert.equal(s.frame(t + 700).wonder, true); assert.ok(s.art.diagnostics().wonders.compiled > before); }); },
};
const real = await import('../ops/ro-stack/dashboard/odin-weather-stage.mjs');
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(real));

test('正常離開的那一頁也把錯誤送回來', () => {
  const kept = new Map([[DIARY.key, JSON.stringify([{ kind: 'art', t: 1, step: 'sky', msg: 'x' }, { kind: 'tick', t: 2 }, { kind: 'hide', t: 3 }])]]), storage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) };
  const out = takeHuntDiary(storage, 10, 'navigate'); assert.equal(out.unclean, false); assert.deepEqual(out.rows.map(r => [r.kind, r.step, r.msg]), [['art', 'sky', 'x']]);
});
test('接線：環境換新時舞台會叫天氣與船；沒有人再等舊畫布的事件', () => {
  assert.match(read('odin-rbl-stage.mjs'), /parts: \(\) => \[gfx, viewHill, glass, twDamage, hunt, strike, weatherArt\]/); assert.match(read('odin-weather-live.mjs'), /contextRestored\(\) \{ renew\?\.\(\); ship\.contextRestored\(\); \}/);
  for (const f of ['odin-weather-stage.mjs', 'odin-ship-stage.mjs', 'odin-hunt-stage.mjs']) assert.ok(!read(f).includes('webglcontextrestored'), `${f}：換新畫布不會發這個事件`);
  assert.match(read('odin-gfx-touch.mjs'), /if \(state < 0\) \{[^\n]*noteFault\('shader'/);
});
const S = 'odin-weather-stage.mjs';
for (const [name, from, to, check] of [
  ['出錯又整個退場', 'faults++; resting.set(part, performance.now() + REST);', 'faults++; on = false; resting.set(part, performance.now() + REST);', '只停那一部分過30秒再試'],
  ['停著還每格試', 'faults++; resting.set(part, performance.now() + REST);', 'faults++;', '只停那一部分過30秒再試'],
  ['永遠不再試', 'performance.now() + REST);', 'Infinity);', '只停那一部分過30秒再試'],
  ['重新打開不試', 'held = live?.id ?? null; resting.clear();', 'held = live?.id ?? null;', '重新打開馬上再試'],
  ['沒寫進紀錄', ' noteFault(part, error);', '', '錯誤寫進手機紀錄'],
  ['換環境不重做', 'wonders?.contextRestored();', '', '換了新的顯示卡環境全部重做'],
]) test(`變異：${name}`, () => withMutant(S, [S, from, to], W => assert.throws(() => CHECKS[check](W), { name: 'AssertionError' }, '改壞了要紅')));
