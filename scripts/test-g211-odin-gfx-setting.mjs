// G8L-211 畫面增強三段設定（使用者 12/16「好 照做」，DECISIONS 12/16）：關／省電／標準，選了就照選的、不再自動全關；擋風玻璃 關／淡／標準。
// 規則：標準＝第 1 級起、自動降級最低到第 3 級；省電＝固定第 3 級；關＝原廠（不留烘焙圖）。第 4 級不再由自動降級到達。切換立即生效。
// 舊值：false＝關；true 或沒設＝標準。畫面增強關時玻璃也關。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
// 慢的那段：60 毫秒，十格裡有一格順（16.7）。一格都不順的另有 2 秒就先收、順了會還的那條（odin-gfx GFX.dragFor；scripts/test-g211-swarm-ready.mjs），這裡驗的是「連續兩個 5 秒窗、不回升」那條
const laggy = (fx, ms) => { for (let s = 0, i = 0; s < ms; i++) { const d = i % 10 === 9 ? 16.7 : 60; fx(d); s += d; } };
async function rainy(mode = 'std', extra = {}) {
  const asked = [], deleted = [];
  const r = rig({ ...extra, io: { hero: () => ({ position: [10, 10, 0] }), fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: async url => (asked.push(url), { blob: async () => 'B' }), ...extra.io } });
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

void test('標準（R1b）：穩定 30 fps（33 ms）5 分鐘不降級，雨照下、烘焙圖在', () => withBake(async () => {
  const levels = [], { r, fx, rain, deleted } = await rainy('std', { io: { onLevel: lv => levels.push(lv) } });
  assert.equal(r.gfx.level(), LEVEL.FULL); assert.equal(r.gfx.degraded(), false);
  for (let i = 0; i < 300000 / 33; i++) fx(33);
  assert.equal(r.gfx.level(), LEVEL.FULL); assert.deepEqual(levels, []);
  assert.ok(rain() > 0, 'rain drawn'); assert.ok(r.gfx.diagnostics().bake, 'bake kept'); assert.equal(deleted.length, 0);
  assert.ok(puddle(r) > 0, 'puddles on');
}));

void test('標準（R1b）：60 ms 連續 → 兩窗降一級、最低到第 3 級就停；雨、烘焙圖還在、狀態顯示自動降過', () => withBake(async () => {
  const levels = [], { r, fx, rain, deleted } = await rainy('std', { io: { onLevel: lv => levels.push(lv) } });
  for (let i = 0; i < 3100 / 16.7; i++) fx(); // 換圖後 settle
  laggy(fx, 10500);
  assert.equal(r.gfx.level(), LEVEL.NO_LIGHT, '兩個慢窗＝降一級');
  laggy(fx, 60000);
  assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW); assert.deepEqual(levels, [2, 3], 'onLevel on each step, never 4');
  assert.ok(rain() > 0); assert.ok(r.gfx.diagnostics().bake); assert.equal(deleted.length, 0);
  assert.equal(r.gfx.degraded(), true);
}));

void test('標準（R1b）：只有一窗慢不降；45 ms 以下不算慢；hold()（切回前景、開關設定頁）之後的長幀不算', () => withBake(async () => {
  const page = new EventTarget(), { r, fx } = await rainy('std', { io: { doc: page } });
  for (let i = 0; i < 3100 / 16.7; i++) fx();
  laggy(fx, 2000); // 2 秒慢：最多讓一個 5 秒窗變慢
  for (let i = 0; i < 20000 / 16.7; i++) fx();
  assert.equal(r.gfx.level(), LEVEL.FULL, 'one slow window only');
  for (let i = 0; i < 30000 / 45; i++) fx(45);
  assert.equal(r.gfx.level(), LEVEL.FULL, '45 ms is not slow');
  r.gfx.hold(); for (let i = 0; i < 2900 / 60; i++) fx(60); for (let i = 0; i < 12000 / 16.7; i++) fx();
  r.gfx.hold(); for (let i = 0; i < 2900 / 60; i++) fx(60); for (let i = 0; i < 1000 / 16.7; i++) fx();
  assert.equal(r.gfx.level(), LEVEL.FULL, 'long frames right after hold() do not count');
  for (const gap of [1500, 1500]) { page.dispatchEvent(new Event('visibilitychange')); r.frame(gap); for (let i = 0; i < 2900 / 60; i++) fx(60); for (let i = 0; i < 1000 / 16.7; i++) fx(); } // 切出頁面回來（visibilitychange）
  assert.equal(r.gfx.level(), LEVEL.FULL, 'long frames right after coming back to the tab do not count');
}));

void test('省電：固定第 3 級（不量、不再降）；雪與沙塵照下', () => withBake(async () => {
  const { r, fx, rain } = await rainy('save');
  fx(); assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW);
  for (let i = 0; i < 60000 / 40; i++) fx(40);
  assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW); assert.equal(r.gfx.degraded(), false);
  assert.ok(rain() > 0); assert.ok(puddle(r) > 0, 'puddles'); assert.equal(r.Entity.prototype.hideShadow, false, '原廠圓影');
  const kinds = () => r.gfx.diagnostics().particles.map(([k]) => k);
  r.gfx.forceWeather('snow'); fx(); assert.ok(kinds().includes(PARTICLE.snow), 'snow');
  r.gfx.forceWeather('sand'); fx(); assert.ok(kinds().includes(PARTICLE.sand), 'sand storm');
}));

void test('關：原廠（全部關、原廠圓影、沒有雨）且放掉烘焙圖；關→標準：補載烘焙圖、從第 1 級重新起算、重新給 settle', () => withBake(async () => {
  const { r, fx, rain, asked, deleted } = await rainy('std');
  fx(); assert.ok(r.gfx.diagnostics().bake);
  r.settings.enabled = 'off'; fx();
  assert.deepEqual(Object.values(r.gfx.diagnostics().parts), Array(8).fill(false));
  assert.equal(r.gfx.diagnostics().bake, null); assert.equal(deleted.length, 1); assert.equal(rain(), 0); assert.equal(r.Entity.prototype.hideShadow, false);
  const n = asked.length; r.Ground.init(r.gl, {}); await settle(); assert.equal(asked.length, n, '關著換圖不抓烘焙圖');
  r.settings.enabled = 'save'; fx(); r.settings.enabled = 'std'; fx(); await settle(r); fx();
  assert.ok(r.gfx.diagnostics().bake, 'bake back'); assert.equal(asked.length, n + 1, 'loaded once');
  assert.equal(r.gfx.level(), LEVEL.FULL);
  for (let i = 0; i < 2900 / 60; i++) fx(60); for (let i = 0; i < 4000 / 16.7; i++) fx();
  assert.equal(r.gfx.level(), LEVEL.FULL, 'settle again: the first 3 s do not count');
  assert.ok(rain() > 0);
}));

void test('切換：標準降過→省電→標準 回第 1 級；舊布林 false／true 照關／標準', () => withBake(async () => {
  const { r, fx } = await rainy('std');
  r.gfx.forceLevel(LEVEL.LEGACY_SHADOW); fx();
  r.settings.enabled = 'save'; fx(); assert.equal(r.gfx.level(), LEVEL.LEGACY_SHADOW);
  r.settings.enabled = 'std'; fx(); assert.equal(r.gfx.level(), LEVEL.FULL); assert.equal(r.gfx.degraded(), false);
  r.settings.enabled = false; fx(); assert.equal(r.gfx.diagnostics().bake, null);
  r.settings.enabled = true; fx(); await settle(r); fx(); assert.ok(r.gfx.diagnostics().bake);
  const low = await rainy('std', { performanceMode: true });
  assert.equal(low.r.gfx.level(), LEVEL.LEGACY_SHADOW, '低階機（效能模式）標準也從第 3 級開始'); assert.equal(low.r.gfx.degraded(), false);
}));

void test('擋風玻璃：關／淡／標準 照 STRENGTH；畫面增強關時玻璃關', () => {
  for (const [v, want] of [['off', 0], ['light', 0.5], ['std', 1], [undefined, 1], [null, 1], ['', 1], ['toString', 1], ['__proto__', 1]]) assert.equal(glassStrength(v), want, String(v));
  assert.deepEqual(Object.keys(STRENGTH), ['off', 'light', 'std']);
  let g = 'std', s = 'light'; const w = glassSettings(() => g, () => s);
  assert.equal(w.enabled(), true); assert.equal(w.strength(), 0.5);
  s = 'off'; assert.equal(w.strength(), 0);
  for (const [v, on] of [['off', false], [false, false], ['save', true], ['std', true], [true, true], [undefined, true]]) { g = v; assert.equal(w.enabled(), on, String(v)); }
});

void test('關：預抓也不抓；一開始就是省電／關（安裝時讀設定）；關著再慢也不降、不報', () => withBake(async () => {
  const levels = [], { r, fx, asked } = await rainy('off', { io: { onLevel: lv => levels.push(lv) } });
  fx(); const n = asked.length;
  r.gfx.prefetchBake('prt_fild08'); await settle(r); assert.equal(asked.length, n, 'prefetch skipped while 關');
  for (let i = 0; i < 30000 / 60; i++) fx(60);
  assert.deepEqual(levels, []); assert.equal(r.gfx.degraded(), false);
  const save = rig({ io: { enabled: () => 'save' } }); assert.equal(save.gfx.level(), LEVEL.LEGACY_SHADOW, 'installed in 省電: level 3 before the first frame');
  const off = rig({ io: { enabled: () => 'off', fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: async url => (asked.push(url), { blob: async () => 'B' }) } });
  const k = asked.length; off.Ground.init(off.gl, {}); await settle(off); off.frame(); off.frame(); await settle(off);
  assert.equal(asked.length, k, 'installed in 關: no bake'); assert.equal(off.gfx.diagnostics().bake, null);
}));

void test('app.js syncGfxControls：勾選、玻璃停用、狀態字（標準／自動降過／省電／關）', () => {
  const src = playerPageSource();
  const pick = re => { const m = src.match(re); assert.ok(m, String(re)); return m[0]; };
  const code = [pick(/^const gfxSetting = .*$/m), pick(/^const glassSetting = .*$/m), pick(/^const GFX_LABEL = .*$/m), pick(/^function syncGfxControls\(\) \{[\s\S]*?\n\}$/m)].join('\n');
  const radios = name => ['off', name === 'glassStrength' ? 'light' : 'save', 'std'].map(value => ({ value, checked: false }));
  const el = { gfx: radios('gfxEnhance'), glass: radios('glassStrength'), fieldset: { disabled: false }, status: { textContent: '' } };
  const c = vm.createContext({ audioPrefs: {}, gfxStepped: false, gfxShown: null, document: { querySelectorAll: q => (q.includes('gfxEnhance') ? el.gfx : el.glass) }, $: q => (q === '#glassStrengthMode' ? el.fieldset : q === '#gfxEnhanceStatus' ? el.status : null) });
  vm.runInContext(`${code}\nthis.sync = syncGfxControls;`, c);
  const run = (prefs, stepped = false) => { c.audioPrefs = prefs; c.gfxStepped = stepped; vm.runInContext('this.sync()', c); return [el.gfx.find(i => i.checked)?.value, el.glass.find(i => i.checked)?.value, el.fieldset.disabled, el.status.textContent]; };
  assert.deepEqual(run({}), ['std', 'std', false, '目前：標準']);
  assert.deepEqual(run({ gfxEnhance: true }, true), ['std', 'std', false, '手機較吃力，已自動切到省電']);
  assert.deepEqual(run({ gfxEnhance: 'save', glassStrength: 'light' }, true), ['save', 'light', false, '目前：省電']);
  assert.deepEqual(run({ gfxEnhance: false, glassStrength: 'off' }), ['off', 'off', true, '目前：關']);
  const keep = prefs => { c.audioPrefs = prefs; vm.runInContext('this.sync()', c); return el.status.textContent; }; // 不動 gfxStepped：設定一變就清
  run({}); c.gfxStepped = true; assert.equal(keep({ gfxEnhance: 'std' }), '手機較吃力，已自動切到省電', 'same setting: kept');
  assert.equal(keep({ gfxEnhance: 'save' }), '目前：省電'); assert.equal(keep({ gfxEnhance: 'std' }), '目前：標準', 'changed and back: 標準 starts over');
  const told = pick(/onGfxLevel: level => \{[^}]*\}/).slice('onGfxLevel: '.length); // 舞台換級時叫的那個（app.js loadOdinRblStage）；快的那條會還，還完就不能再說「已自動切到省電」
  vm.runInContext(`(${told})(2)`, c); assert.equal(el.status.textContent, '手機較吃力，已自動切到省電'); vm.runInContext(`(${told})(1)`, c); assert.equal(el.status.textContent, '目前：標準', '還回第 1 級');
});

void test('標準（R1b）：視窗對齊後（hold）— 慢窗中間隔一個快窗不算連續；hold 清掉慢窗連數、重給 settle；回標準也重給 settle', () => withBake(async () => {
  const { r, fx } = await rainy('std');
  const slow = ms => laggy(fx, ms), fast = ms => { for (let s = 0; s < ms; s += 16.7) fx(); };
  const align = () => { r.gfx.hold(); fast(3100); }; // settle 之後第一幀起算視窗
  align(); slow(5000); fast(5000); slow(5000); fast(6000);
  assert.equal(r.gfx.level(), LEVEL.FULL, 'slow, fast, slow: not two in a row');
  align(); slow(5000); r.gfx.hold(); slow(7900); fast(6000);
  assert.equal(r.gfx.level(), LEVEL.FULL, 'hold clears the run and gives 3 s again (the 7.9 s slow is one window after it)');
  r.settings.enabled = 'save'; fx(); r.settings.enabled = 'std'; slow(7900); fast(6000);
  assert.equal(r.gfx.level(), LEVEL.FULL, 'back to 標準: 3 s again');
  align(); slow(10100);
  assert.equal(r.gfx.level(), LEVEL.NO_LIGHT, 'control: two slow windows in a row do step down');
}));
