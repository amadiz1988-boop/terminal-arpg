// G8L-211 真的落葉與櫻花（odin-gfx-foliage.mjs）：每種葉子、花瓣都用得到、出現率照格子表；沒有花葉就不下載；圖集沒到就不畫；事件時會飛的只有一層；舊的假葉、假花瓣沒有留下。
// 著色器裡挑格子的那一段原文照搬成 JS 來跑，不是另寫一份。畫面在 test-g211-odin-gfx-weather.mjs、test-g211-weather-drift-browser.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CELLS, FOLIAGE_GLSL, LEAF_PACK, cellTable, createFoliage, sunWay } from '../ops/ro-stack/dashboard/odin-gfx-foliage.mjs';
import { installDrift } from '../ops/ro-stack/dashboard/odin-gfx-drift.mjs';
import { createDrift, gustsOf } from '../ops/ro-stack/dashboard/odin-weather-drift.mjs';

const pickOf = glsl => { const air = glsl.match(/LEAF_AIR\[13\] = int\[13\]\(([^)]*)\)/)[1], body = glsl.slice(glsl.indexOf('int leafPick('), glsl.indexOf('float leafHalf(')).replace('int leafPick(float r, bool leaf, bool low)', '').replace(/\bint\(/g, 'Math.floor(').replace(/\b(int i|float v)\b/g, m => 'let ' + m.at(-1)); return new Function('LEAF_AIR', `return (r, leaf, low) => ${body}`)(air.split(',').map(Number)); };
const rates = (pick, leaf, low) => { const n = new Array(CELLS).fill(0), N = 1e5; for (let i = 0; i < N; i++) n[pick((i + 0.5) / N, leaf, low)] += 1 / N; return n; };
const AIR = new Set([0, 1, 2, 3, 5, 9, 13, 14, 17, 18, 19, 20, 23]); // 格子表「建議用途」有寫空中的
function check(glsl) {
  const pick = pickOf(glsl), air = rates(pick, true, false), low = rates(pick, true, true), petal = rates(pick, false, false), fallen = rates(pick, false, true);
  for (let i = 0; i < 24; i++) { assert.equal(air[i] > 0, AIR.has(i), `空中的葉 ${i}`); assert.ok(low[i] > 0.02, `地上 24 種都用到：${i}`); } assert.ok(low[4] <= 0.0301, '近黑的楓 3%');
  for (let i = 0; i < 24; i++) assert.equal(petal[i] + fallen[i], 0, '花瓣不會挑到葉子'); for (let i = 24; i < CELLS; i++) assert.equal(air[i] + low[i], 0);
  const clean = i => (i >= 24 && i <= 30) || i >= 36, up = i => (clean(i) ? 1 : { 34: 0.2, 35: 0.2 }[i] ?? 0), down = i => (clean(i) ? 1 : { 31: 1.5, 32: 0.5, 33: 0.4, 34: 0.3, 35: 0.3 }[i]); // 圖集交付時定的權重
  for (let i = 24; i < CELLS; i++) { assert.ok(Math.abs(petal[i] - up(i) / 21.4) < 1e-3, `空中 ${i} ${petal[i]}`); assert.ok(Math.abs(fallen[i] - down(i) / 24) < 1e-3, `地上 ${i} ${fallen[i]}`); }
}
void test('每一種都用得到、出現率照格子表；改壞任何一個數字都會變紅', () => {
  check(FOLIAGE_GLSL); for (const [from, to] of [['r < 0.03 ? 4', 'r < 0.06 ? 4'], ['int(r * 12.99)', 'int(r * 9.0)'], ['v < 23.4 ? 33', 'v < 23.6 ? 33'], ['29 + i', '28 + i'], ['21.4', '22.0'], ['5, 9, 13', '5, 8, 13']]) { assert.equal(FOLIAGE_GLSL.split(from).length, 2, from); assert.throws(() => check(FOLIAGE_GLSL.replace(from, to)), from); }
});
void test('取樣框在自己那格裡面，不會沾到隔壁', () => { const t = cellTable([[128, 0, 128, 0.1], [0, 384, 64, 0.015]]); assert.ok(t[0] * 1024 > 128 + 3 && (t[0] + t[2]) * 1024 < 256 - 3 && t[1] * 512 > 3); assert.ok((t[5] + t[6] * 2) * 512 < 448 - 1); });

const fake = () => { const calls = [], gl = new Proxy({}, { get: (_, k) => (/^[A-Z0-9_]+$/.test(String(k)) ? (k === 'TEXTURE0' ? 100 : k === 'TEXTURE11' ? 111 : k === 'TEXTURE12' ? 112 : k) : (...a) => { calls.push([k, ...a]); return k === 'getExtension' ? null : k.startsWith('create') || k.startsWith('get') ? {} : undefined; }) }); return { gl, calls, glState: { on: {}, blend: [1, 0, 1, 0], program: 'was', depthMask: true, unit: 100, tex2d: new Map([[111, 'rain']]) }, WebGL: { createShaderProgram: () => ({}) } }; };
const PACK = { bytes: new Uint8Array(64), data: { cells: Array.from({ length: 50 }, () => [0, 0, 128, 0.1]) }, sheets: { 'leaf-petal': { w: 4, h: 4, n: 1, levels: 1, block: 0, ch: 4, at: 0 } } };
void test('用到才抓、只抓一次；到了把原來那格的貼圖放回去；放掉就還給顯示卡；抓不到不再重試也不出錯', async () => {
  const f = fake(); let asked = 0; const leaf = createFoliage({ ...f, load: async entry => { asked++; assert.equal(entry, LEAF_PACK); return PACK; } }); assert.equal(asked, 0); assert.equal(leaf.want(), null); leaf.want(); await new Promise(setImmediate); assert.ok(leaf.want()); assert.equal(asked, 1);
  assert.deepEqual(f.calls.filter(c => c[0] === 'bindTexture').at(-1).slice(1), ['TEXTURE_2D', 'rain']); assert.deepEqual(f.calls.at(-1), ['activeTexture', 100]); leaf.free(); assert.equal(f.calls.at(-1)[0], 'deleteTexture'); assert.equal(leaf.ready(), false);
  const warn = console.warn; console.warn = () => {}; try { let n = 0; const bad = createFoliage({ ...fake(), load: async () => { n++; throw new Error('404'); } }); bad.want(); await new Promise(setImmediate); assert.equal(bad.want(), null); assert.equal(n, 1); } finally { console.warn = warn; }
});
void test('事件那一層：圖集沒到一片都不畫；到了也只畫一次、狀態還原；怪物身上不積', () => {
  const MIN = 60e3, T0 = 1.8e12, event = { id: 'w1-1', kind: 'leaves', view: { x: 5, y: 5 }, phases: { announce: T0 - 45 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + 15 * MIN, clear: T0 + 23 * MIN } }, f = fake(); let tex = null;
  const layer = installDrift({ ...f, foliage: { want: () => tex, bind: at => at('uLeaf') } }), state = createDrift({ kind: 'leaves', piles: [{ x: 3, y: 3 }] }), men = [{ id: 1, x: 5, z: 5, y: 0 }, { id: 2, x: 6, z: 5, y: 0, bare: true }]; for (let t = 0; t < 20; t += 0.1) state.step(0.1, men);
  const go = () => { f.calls.length = 0; const n = layer.frame({ ms: T0 + MIN, event, gusts: gustsOf(event), state, people: men, view: [], proj: [], center: [5, 5] }); return [n, f.calls.filter(c => c[0] === 'drawArrays').length]; };
  assert.deepEqual(go(), [0, 0]); tex = {}; assert.deepEqual(go(), [1, 1]); const last = name => f.calls.filter(c => c[0] === name).at(-1); assert.equal(last('useProgram')[1], 'was'); assert.equal(last('activeTexture')[1], 100); assert.ok(f.calls.some(c => c[0] === 'bindTexture' && c[2] === 'rain'));
});
void test('花葉和地面吃同一份光：每次畫都送 gfx.shadowLight 的值；空中的對到順著陽光落地的那一點', () => {
  assert.deepEqual(sunWay(null), [0, 0]); const [x, z] = sunWay([0.6, -0.8, 0]); assert.ok(Math.abs(x + 0.75) < 1e-9 && Math.abs(z) < 1e-9, '太陽在東邊，影子往西'); assert.ok(Math.hypot(...sunWay([1, -0.01, 0])) <= 4, '太陽貼地時有上限');
  const f = fake(), seen = [], T0 = 1.8e12, event = { id: 'w1-1', kind: 'petals', x: 5, y: 12, view: { x: 5, y: 5 }, phases: { announce: T0 - 27e5, warn: T0 - 9e5, peak: T0, fade: T0 + 9e5, clear: T0 + 138e4 } };
  installDrift({ ...f, light: { sun: [0, -1, 0], uniforms: p => seen.push(p) }, foliage: { want: () => ({}), bind() {} } }).frame({ ms: T0 + 6e4, event, gusts: gustsOf(event), state: createDrift({ kind: 'petals' }), view: [], proj: [], center: [5, 5] });
  assert.equal(seen.length, 1); assert.ok(f.calls.findIndex(c => c[0] === 'uniform2f') < f.calls.findIndex(c => c[0] === 'drawArrays'));
});
void test('舊的星形葉、假花瓣算式沒有留下', () => { for (const f of ['weather', 'drift']) { const s = readFileSync(new URL(`../ops/ro-stack/dashboard/odin-gfx-${f}.mjs`, import.meta.url), 'utf8'); for (const old of ['lobe', '0.84, 0.3, 0.12', '0.94, 0.44, 0.6', 'k == 1 ? 0.62']) assert.equal(s.includes(old), false, `${f}：${old}`); } });
