// G8L-211 畫面增強三段設定（使用者 12/16「好 照做」，DECISIONS 12/16）：關／省電／標準，選了就照選的、不再自動全關；擋風玻璃 關／淡／標準。
// 規則：標準＝第 1 級；省電＝固定第 3 級；關＝原廠（不留烘焙圖）。切換立即生效。忙的時候少畫什麼由畫質平衡器給（odin-balance.mjs，使用者 12/22），這裡的級數不動。
// 舊值：false＝關；true 或沒設＝標準。畫面增強關時玻璃也關。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import test from 'node:test';
import { LEVEL, parts } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { gfxMode } from '../ops/ro-stack/dashboard/odin-dof.mjs';
import { PARTICLE } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { rainTier } from '../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import { weatherTier } from '../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import { STRENGTH, glassSettings, glassStrength } from '../ops/ro-stack/dashboard/odin-glass.mjs';
import { rig } from './lib/odin-gfx-test-rig.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
import { BAKE_INDEX } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
const bakeJson = maps => async url => (url === BAKE_INDEX ? { maps: Object.fromEntries(Object.keys(maps).map(m => [m, m])) } : maps[/\/m\/(.+)\.json$/.exec(url)[1]]); // 假的光影清單：索引，再來是那張圖自己的一筆

const NOON = Date.parse('2026-12-09T13:00:00+08:00');
const entry = { file: 'prt_fild08.png', sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400] };
async function withBake(fn) {
  const saved = globalThis.createImageBitmap, savedC = globalThis.OffscreenCanvas;
  globalThis.createImageBitmap = async () => ({ close() {} });
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  try { return await fn(); } finally { globalThis.createImageBitmap = saved; globalThis.OffscreenCanvas = savedC; if (!saved) delete globalThis.createImageBitmap; if (!savedC) delete globalThis.OffscreenCanvas; }
}
const puddle = r => { r.gfx.forceWeather('rain'); r.frame(); const v = r.u4f.filter(([n]) => n === 'uG211Pud').at(-1)[1][0]; r.gfx.forceWeather('drizzle'); return v; }; // 地面水窪水位（只畫地面，不跑打雷）
const settle = async (r = null) => { for (let i = 0; i < 50; i++) await new Promise(res => setImmediate(res)); while (r?.gfx.baking()) await new Promise(res => setImmediate(res)); }; // 等烘焙圖載完（不靠牆鐘）
// 下雨的 rig，烘焙圖可載；mode：settings.enabled 的初值（布林或三段字串）
async function rainy(mode = 'std', extra = {}) {
  const asked = [], deleted = [];
  const r = rig({ ...extra, io: { hero: () => ({ position: [10, 10, 0] }), fetchJson: bakeJson({ prt_fild08: entry }), fetchBlob: async url => (asked.push(url), { blob: async () => 'B' }), ...extra.io } });
  r.settings.enabled = mode; r.gl.deleteTexture = t => deleted.push(t);
  r.Ground.init(r.gl, {}); await settle(r);
  r.gfx.forceTime(NOON); r.gfx.forceWeather('drizzle'); // 毛毛雨：不打雷（打雷要 DOM 畫布，odin-gfx-thunder）
  const fx = (ms = 16.7) => { r.frame(ms); r.EffectManager.render(r.gl, null, null, null, 0, false); };
  return { r, asked, deleted, fx, rain: () => r.gfx.diagnostics().rain.drawn };
}

void test('gfxMode：舊布林遷移（false＝關、true／沒設＝標準），三段照收，其他（含原型鍵）＝標準', () => {
  for (const [v, want] of [[false, 'off'], [true, 'std'], [undefined, 'std'], [null, 'std'], ['off', 'off'], ['save', 'save'], ['std', 'std'], ['', 'std'], [0, 'std'], ['toString', 'std'], ['__proto__', 'std'], ['constructor', 'std'], ['OFF', 'std']])
    assert.equal(gfxMode(v), want, String(v));
});

void test('app.js 設定頁同一條遷移；opening-preload 預載只有「關」不抓烘焙圖', async () => {
  const src = playerPageSource();
  const line = src.match(/^const gfxSetting = .*$/m)?.[0], gline = src.match(/^const glassSetting = .*$/m)?.[0];
  assert.ok(line && gline, 'app.js defines gfxSetting / glassSetting');
  const c = vm.createContext({}); vm.runInContext(`${line}\n${gline}\nthis.f = gfxSetting; this.g = glassSetting;`, c);
  for (const v of [false, true, undefined, 'off', 'save', 'std', 'x', '__proto__']) assert.equal(c.f(v), gfxMode(v), String(v));
  for (const [v, want] of [['off', 'off'], ['light', 'light'], ['std', 'std'], [undefined, 'std'], [false, 'std'], ['toString', 'std']]) assert.equal(c.g(v), want, String(v));
  assert.match(src, /gfxEnhance: 'std'/, '預設標準');
  globalThis.localStorage = { getItem: () => '{}' };
  try {
    const { gfxEnhanceOn } = await import('../ops/ro-stack/dashboard/opening-preload.mjs');
    for (const [v, want] of [[false, false], ['off', false], ['save', true], ['std', true], [true, true]]) { globalThis.localStorage.getItem = () => JSON.stringify({ gfxEnhance: v }); assert.equal(gfxEnhanceOn(), want, String(v)); }
  } finally { delete globalThis.localStorage; }
});

void test('第 3 級（省電）：雨、水窪、雪等天氣、雲影、烘焙、調色、天空留著；長影子、技能光、點光源拿掉', () => {
  const p = parts(true, LEVEL.LEGACY_SHADOW);
  assert.deepEqual([p.bake, p.cloud, p.grade, p.sky], [true, true, true, true]);
  assert.deepEqual([p.newShadow, p.light, p.lamps], [false, false, false]);
  assert.ok(rainTier(LEVEL.LEGACY_SHADOW, false) >= 0 && weatherTier(LEVEL.LEGACY_SHADOW, false) >= 0);
});

void test('標準：不論多慢，畫面增強自己不降（忙的時候少畫什麼由畫質平衡器給，test-g211-balance）：雨照下、烘焙圖在、積水在', () => withBake(async () => {
  const { r, fx, rain, deleted } = await rainy('std');
  for (const ms of [33, 60, 400, 1200]) for (let i = 0; i < 20000 / ms; i++) fx(ms);
  assert.equal(r.gfx.level(), LEVEL.FULL); assert.ok(rain() > 0, 'rain drawn'); assert.ok(r.gfx.diagnostics().bake, 'bake kept'); assert.equal(deleted.length, 0); assert.ok(puddle(r) > 0, 'puddles on');
}));

void test('省電：固定第 3 級；雪與沙塵照下', () => withBake(async () => {
  const { r, fx, rain } = await rainy('save');
  fx(); assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW);
  for (let i = 0; i < 60000 / 40; i++) fx(40);
  assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW);
  assert.ok(rain() > 0); assert.ok(puddle(r) > 0, 'puddles'); assert.equal(r.Entity.prototype.hideShadow, false, '原廠圓影');
  const kinds = () => r.gfx.diagnostics().particles.map(([k]) => k);
  r.gfx.forceWeather('snow'); fx(); assert.ok(kinds().includes(PARTICLE.snow), 'snow');
  r.gfx.forceWeather('sand'); fx(); assert.ok(kinds().includes(PARTICLE.sand), 'sand storm');
}));

void test('關：原廠（全部關、原廠圓影、沒有雨）且放掉烘焙圖；關→標準：補載烘焙圖、回第 1 級', () => withBake(async () => {
  const { r, fx, rain, asked, deleted } = await rainy('std');
  fx(); assert.ok(r.gfx.diagnostics().bake);
  r.settings.enabled = 'off'; fx();
  assert.deepEqual(Object.values(r.gfx.diagnostics().parts), Array(8).fill(false));
  assert.equal(r.gfx.diagnostics().bake, null); assert.equal(deleted.length, 1); assert.equal(rain(), 0); assert.equal(r.Entity.prototype.hideShadow, false);
  const n = asked.length; r.Ground.init(r.gl, {}); await settle(); assert.equal(asked.length, n, '關著換圖不抓烘焙圖');
  r.settings.enabled = 'save'; fx(); r.settings.enabled = 'std'; fx(); await settle(r); fx();
  assert.ok(r.gfx.diagnostics().bake, 'bake back'); assert.equal(asked.length, n + 1, 'loaded once');
  assert.equal(r.gfx.level(), LEVEL.FULL);
  assert.ok(rain() > 0);
}));

void test('切換：標準→省電→標準 回第 1 級；舊布林 false／true 照關／標準', () => withBake(async () => {
  const { r, fx } = await rainy('std');
  r.settings.enabled = 'save'; fx(); assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW);
  r.settings.enabled = 'std'; fx(); assert.equal(r.gfx.level(), LEVEL.FULL);
  r.settings.enabled = false; fx(); assert.equal(r.gfx.diagnostics().bake, null);
  r.settings.enabled = true; fx(); await settle(r); fx(); assert.ok(r.gfx.diagnostics().bake);
  const low = await rainy('std', { performanceMode: true });
  assert.equal(low.r.gfx.level(), LEVEL.LEGACY_SHADOW, '低階機（效能模式）標準也從第 3 級開始');
}));

void test('擋風玻璃：關／淡／標準 照 STRENGTH；畫面增強關時玻璃關', () => {
  for (const [v, want] of [['off', 0], ['light', 0.5], ['std', 1], [undefined, 1], [null, 1], ['', 1], ['toString', 1], ['__proto__', 1]]) assert.equal(glassStrength(v), want, String(v));
  assert.deepEqual(Object.keys(STRENGTH), ['off', 'light', 'std']);
  let g = 'std', s = 'light'; const w = glassSettings(() => g, () => s);
  assert.equal(w.enabled(), true); assert.equal(w.strength(), 0.5);
  s = 'off'; assert.equal(w.strength(), 0);
  for (const [v, on] of [['off', false], [false, false], ['save', true], ['std', true], [true, true], [undefined, true]]) { g = v; assert.equal(w.enabled(), on, String(v)); }
});

void test('關：預抓也不抓；一開始就是省電／關（安裝時讀設定）', () => withBake(async () => {
  const { r, fx, asked } = await rainy('off');
  fx(); const n = asked.length;
  r.gfx.prefetchBake('prt_fild08'); await settle(r); assert.equal(asked.length, n, 'prefetch skipped while 關');
  const save = rig({ io: { enabled: () => 'save' } }); assert.equal(save.gfx.level(), LEVEL.LEGACY_SHADOW, 'installed in 省電: level 3 before the first frame');
  const off = rig({ io: { enabled: () => 'off', fetchJson: bakeJson({ prt_fild08: entry }), fetchBlob: async url => (asked.push(url), { blob: async () => 'B' }) } });
  const k = asked.length; off.Ground.init(off.gl, {}); await settle(off); off.frame(); off.frame(); await settle(off);
  assert.equal(asked.length, k, 'installed in 關: no bake'); assert.equal(off.gfx.diagnostics().bake, null);
}));

void test('app.js syncGfxControls：勾選、玻璃停用、狀態字（標準／省電／關；畫質平衡器收著東西時說第幾級、順了會恢復）', () => {
  const src = playerPageSource();
  const pick = re => { const m = src.match(re); assert.ok(m, String(re)); return m[0]; };
  const code = [pick(/^const gfxSetting = .*$/m), pick(/^const glassSetting = .*$/m), pick(/^const GFX_LABEL = .*$/m), pick(/^function syncGfxControls\(\) \{[\s\S]*?\n\}$/m)].join('\n');
  const radios = name => ['off', name === 'glassStrength' ? 'light' : 'save', 'std'].map(value => ({ value, checked: false }));
  const el = { gfx: radios('gfxEnhance'), glass: radios('glassStrength'), fieldset: { disabled: false }, status: { textContent: '' } };
  const c = vm.createContext({ audioPrefs: {}, gfxStepped: 0, document: { querySelectorAll: q => (q.includes('gfxEnhance') ? el.gfx : el.glass) }, $: q => (q === '#glassStrengthMode' ? el.fieldset : q === '#gfxEnhanceStatus' ? el.status : null) });
  vm.runInContext(`${code}\nthis.sync = syncGfxControls;`, c);
  const run = (prefs, level = 0) => { c.audioPrefs = prefs; c.gfxStepped = level; vm.runInContext('this.sync()', c); return [el.gfx.find(i => i.checked)?.value, el.glass.find(i => i.checked)?.value, el.fieldset.disabled, el.status.textContent]; };
  assert.deepEqual(run({}), ['std', 'std', false, '目前：標準']);
  assert.deepEqual(run({ gfxEnhance: true }, 2), ['std', 'std', false, '目前：標準，正在自動省力（第 2 級），順了會恢復']);
  assert.deepEqual(run({ gfxEnhance: 'save', glassStrength: 'light' }, 1), ['save', 'light', false, '目前：省電，正在自動省力（第 1 級），順了會恢復'], '改設定不歸零：級數是平衡器的');
  assert.deepEqual(run({ gfxEnhance: false, glassStrength: 'off' }), ['off', 'off', true, '目前：關']);
});
