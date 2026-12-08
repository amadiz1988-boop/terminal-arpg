// G8L-211 畫面增強（odin-gfx.mjs、odin-gfx-glsl.mjs）：純規則＋拿 Legacy 真的原文對照。
// - 著色器注入：拿 vendor/rbl 裡 Ground／Models（先過 OccluderFade 同一個 include 錨點）／SpriteBatch 的真原文，每個錨點恰好一處、注入後原文每一行都還在、
//   關掉時走原式（g211Shade 回 vec3(a)、g211Grade 回原色）。
// - 新影子畫給誰：拿 Entity/EntityRender.js 原廠圓影那一行條件（:376）的原文當函式，對照 castsShadow（我們只能更嚴，不能多畫原廠不畫的）。
// - 降級（odin-dof 同一條規則）、hideShadow 用原廠開關、後製模組把 Legacy 的 BLEND／DEPTH_TEST 還回去、換圖被 PostProcess.clean 清掉後下一幀補登記：
//   假 gl＋假 Legacy 物件跑 installGfx。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GFX, LEVEL, trackGlState, parts, castsShadow, shadowShape, noiseTable, sampleRepeat, cloudAt, cloudMean, bakeColors, installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { BAKE_LIGHT, replaceOnce, injectGround, injectModels, injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';

const vendor = p => readFileSync(new URL(`../ops/ro-stack/dashboard/vendor/rbl/${p}`, import.meta.url), 'utf8');
const lines = s => s.split('\n').map(l => l.trim()).filter(Boolean);
const keepsOriginal = (before, after, replaced = []) => {
  const out = new Set(lines(after));
  for (const l of lines(before)) if (!replaced.includes(l)) assert.ok(out.has(l), `original line kept: ${l}`);
};

void test('odin-gfx: parts — A／D 跟著開關；新影子到第 2 級；C 只在第 1 級；關掉全關', () => {
  assert.deepEqual(parts(true, LEVEL.FULL), { bake: true, cloud: true, grade: true, newShadow: true, light: true });
  assert.deepEqual(parts(true, LEVEL.NO_LIGHT), { bake: true, cloud: true, grade: true, newShadow: true, light: false });
  assert.deepEqual(parts(true, LEVEL.LEGACY_SHADOW), { bake: true, cloud: true, grade: true, newShadow: false, light: false });
  for (const level of Object.values(LEVEL)) assert.deepEqual(Object.values(parts(false, level)), [false, false, false, false, false]);
});

void test('odin-gfx: castsShadow 不會比原廠圓影（EntityRender.js 原文條件）多畫', () => {
  const src = vendor('Renderer/Entity/EntityRender.js');
  const m = src.match(/\/\/ Render shadow \(shadow isn't render when player is sit or dead\)\.\s*\n\s*if \((.+)\) \{/);
  assert.ok(m, 'Legacy shadow condition found');
  assert.equal(m[1], 'action !== this.ACTION.DIE && action !== this.ACTION.SIT && this.job !== 45 && !this.hideShadow');
  const legacy = new Function('action', `return ${m[1]};`); // eslint-disable-line no-new-func -- the Legacy line itself is the oracle
  const ACTION = { IDLE: 0, SIT: 2, DIE: 8, WALK: 1 };
  const proto = { hideShadow: false };
  let agree = 0;
  for (const objecttype of [0, 1, 2, 5, 6, 7, 8, 9, 10]) for (const action of [-1, 0, 1, 2, 8]) for (const job of [0, 45, 1002]) for (const own of [undefined, false, true])
    for (const extra of [{}, { hideEntity: true }, { culled: true }, { effectColor: [1, 1, 1, 0] }]) {
      const e = Object.assign(Object.create(proto), { objecttype, action, job, ACTION, position: [0, 0, 0] }, extra);
      if (own !== undefined) e.hideShadow = own;
      const a = action < 0 ? ACTION.IDLE : action, ours = castsShadow(e), theirs = legacy.call(e, a);
      if (ours) assert.ok(theirs, `ours draws where Legacy would not: ${JSON.stringify({ objecttype, action, job, own, extra })}`);
      if (!extra.hideEntity && !extra.culled && !extra.effectColor && [0, 5, 6].includes(objecttype)) assert.equal(ours, theirs), agree++;
    }
  assert.ok(agree > 50);
  // 原廠開關打開時（我們每幀把 prototype.hideShadow 設 true 來關原廠圓影），自己沒設 hideShadow 的實體仍要畫新影子
  proto.hideShadow = true;
  assert.equal(castsShadow(Object.assign(Object.create(proto), { objecttype: 5, action: 0, job: 1002, ACTION })), true);
});

void test('odin-gfx: shadowShape — 沿太陽反方向、太陽越低越長、上下限', () => {
  const L = [-0.5, -0.707, -0.5]; // 三張烘焙圖的太陽方向（MapRenderer.js:489-503 的 light.direction）
  const s = shadowShape(L, 1);
  assert.ok(s.dir[0] > 0 && s.dir[1] > 0 && Math.abs(Math.hypot(...s.dir) - 1) < 1e-9);
  assert.ok(Math.abs(s.len - GFX.shadowHeight * Math.hypot(0.5, 0.5) / 0.707) < 1e-9);
  assert.ok(shadowShape([-0.7, -0.3, -0.6], 1).len > s.len);
  assert.equal(shadowShape([-0.99, -0.01, 0], 1).len, 3.5);
  assert.equal(shadowShape([0, -1, 0], 1).len, 0.8);
  assert.deepEqual(shadowShape([0, -1, 0], 1).dir, [0, 1]);
  assert.equal(shadowShape(L, 100).width, 0.75 * 3);
  assert.equal(shadowShape(L, 0).width, 0.75 * 0.45);
});

void test('odin-gfx: 雲 — 和 GPU LINEAR＋REPEAT 同取樣、範圍、平均透光（亮度補償用）', () => {
  const t = noiseTable();
  assert.equal(t.length, 65536);
  assert.deepEqual(t, noiseTable(), 'deterministic (GPU 與 CPU 同一份)');
  assert.equal(sampleRepeat(t, 256, 0.5 / 256, 0.5 / 256), t[0] / 255);
  assert.equal(sampleRepeat(t, 256, 1 + 3.5 / 256, -1 + 2.5 / 256), t[2 * 256 + 3] / 255, 'repeat');
  for (let i = 0; i < 200; i++) { const c = cloudAt(t, i * 7.3, i * 3.1, [0.2, 0.4]); assert.ok(c >= 1 - GFX.cloud - 1e-9 && c <= 1); }
  assert.equal(cloudAt(t, 10, 10, [0, 0], 0), 1);
  const mean = cloudMean(t);
  assert.ok(mean > 0.75 && mean < 0.9, String(mean));
});

void test('odin-gfx: bakeColors — 太陽乘仰角×補償；天空不變（亮度倍率在烘焙圖 B 通道）', () => {
  const c = bakeColors({ gain: 9 }, [-0.5, -0.707, -0.5], 1.2);
  c.sun.forEach((v, i) => assert.ok(Math.abs(v - BAKE_LIGHT.sun[i] * 0.707 * 1.2) < 1e-12));
  assert.deepEqual(c.sky, [...BAKE_LIGHT.sky]);
  assert.ok(Math.abs(bakeColors({}, [0, 0.3, 0]).sun[0] - BAKE_LIGHT.sun[0] * 0.05) < 1e-12, 'sun below horizon clamps');
});

void test('odin-gfx-glsl: 拿 Legacy 真原文注入 — 錨點恰好一處、原文全留、關掉走原式', () => {
  for (const [src, anchor] of [[groundVs, 'out float vLightWeighting;'], [groundVs, 'vTextureCoord   = aTextureCoord;'], [groundFs, 'textureSample.rgb *= lightmap.a;'],
    [groundFs, 'fragColor = textureSample;'], [groundFs, 'vec3 posterize(vec3 c) {'], [spriteFs, 'void main(void) {'], [spriteFs, 'fragColor   = textureSample * vColor;']])
    assert.equal(src.split(anchor).length, 2, `exactly one: ${anchor}`);
  const g = injectGround(groundVs, groundFs);
  assert.ok(g);
  keepsOriginal(groundVs, g.vs);
  keepsOriginal(groundFs, g.fs, ['textureSample.rgb *= lightmap.a;']);
  assert.match(g.fs, /textureSample\.rgb \*= g211Shade\(lightmap\.a\);/);
  assert.match(g.fs, /vec3 g211Shade\(float a\) \{\n\s*if \(uG211On < 0\.5\) return vec3\(a\);/, 'off = Legacy lightmap.a');
  assert.match(g.fs, /if \(uG211Grade <= 0\.0\) return c;/, 'grade off = original colour');
  const occluded = modelsFs.includes('// #include OccluderFade.glsl') ? modelsFs.replace('// #include OccluderFade.glsl', vendor('Renderer/Effects/Shaders/GLSL/OccluderFade.glsl.raw.js')) : modelsFs;
  for (const fs of [modelsFs, occluded]) { const m = injectModels(fs); assert.ok(m); keepsOriginal(fs, m); }
  const s = injectSpriteBatch(spriteFs);
  assert.ok(s);
  keepsOriginal(spriteFs, s);
  assert.equal(injectGround(groundVs, groundFs.replace('fragColor = textureSample;', 'fragColor = textureSample;\nfragColor = textureSample;')), null, 'duplicate anchor: caller keeps the original');
  assert.equal(injectSpriteBatch('void main() {}'), null);
  assert.equal(replaceOnce(null, 'a', 'b'), null);
  assert.equal(replaceOnce('xax', 'a', 'b'), 'xbx');
});

// ---- 假 gl＋假 Legacy 物件 ----
function fakeGl() {
  const on = new Set(), calls = [];
  const fns = {
    drawArrays: () => { calls.push(['draw']); }, enable: k => { on.add(k); calls.push(['enable', k]); }, disable: k => { on.delete(k); calls.push(['disable', k]); }, isEnabled: k => on.has(k),
    getParameter: k => (calls.push(['getParameter', k]), k === 'FRAMEBUFFER_BINDING' ? { fb: 'canvas' } : k === 'VIEWPORT' ? [0, 0, 390, 844] : null), getUniformLocation: () => ({}), getAttribLocation: () => 0, createTexture: () => ({}), createFramebuffer: () => ({}), createBuffer: () => ({}), createVertexArray: () => ({}),
  };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k in fns ? fns[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {}) });
  return { gl, on, calls };
}
function rig({ performanceMode = false, compileFails = false } = {}) {
  const { gl, on, calls } = fakeGl();
  let t = 1000, mods = [];
  const sources = { groundVs, groundFs, modelsFs, spriteFs };
  const WebGL = { createShaderProgram(g, vs, fs) { if (compileFails && fs.includes('uG211Grade')) throw new Error('compile'); /* 只有注入版有調色 */ return { vs, fs, uniform: {}, attribute: { aPosition: 0 } }; } };
  const Ground = { init() {}, render() {}, getShadowFactor: () => 0.77 };
  const EffectManager = { add() {}, render() {} };
  const Entity = { prototype: { hideShadow: false } };
  const PostProcess = { register(m, g) { mods.push(m); m.init(g); }, clean() { mods = []; }, beforeRenderPass() {}, afterRenderPass() {} };
  const settings = { enabled: true };
  const gfx = installGfx({ gl, WebGL, Ground, EffectManager, EntityManager: { forEach() {} }, Entity, Altitude: { getCellHeight: () => 0 }, PostProcess,
    GraphicsSettings: { performanceMode }, MapRenderer: { currentMap: 'prt_fild08.gat' }, sources, enabled: () => settings.enabled, now: () => t, fetchJson: async () => ({ maps: {} }) });
  const programs = { ground: WebGL.createShaderProgram(gl, groundVs, groundFs), sprite: WebGL.createShaderProgram(gl, 'vs', spriteFs) };
  const frame = (ms = 16.7) => { t += ms; Ground.render(gl, new Float32Array(16), new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] }); };
  return { gl, on, calls, gfx, Entity, Ground, PostProcess, EffectManager, programs, settings, frame, mods: () => mods, advance: ms => { t += ms; } };
}

void test('odin-gfx install: 注入版編不過就用原文（畫面＝原廠，不會黑畫面）', () => {
  const ok = rig(), bad = rig({ compileFails: true });
  assert.match(ok.programs.ground.fs, /g211Shade/);
  assert.equal(bad.programs.ground.fs, groundFs);
  assert.equal(bad.programs.sprite.fs, spriteFs);
  assert.deepEqual(bad.gfx.diagnostics().programs, []);
});

void test('odin-gfx install: 原廠圓影用 Entity.hideShadow 開關；設定關或降到第 3 級就還給原廠', () => {
  const r = rig();
  r.frame();
  assert.equal(r.Entity.prototype.hideShadow, true);
  r.settings.enabled = false; r.frame();
  assert.equal(r.Entity.prototype.hideShadow, false);
  r.settings.enabled = true; r.frame();
  assert.equal(r.Entity.prototype.hideShadow, true);
  r.gfx.forceLevel(LEVEL.LEGACY_SHADOW); r.frame();
  assert.equal(r.Entity.prototype.hideShadow, false);
  const low = rig({ performanceMode: true });
  low.frame();
  assert.equal(low.gfx.level(), LEVEL.LEGACY_SHADOW, '低階機（效能模式）從第 3 級開始');
  assert.equal(low.Entity.prototype.hideShadow, false);
  assert.equal(low.gfx.diagnostics().parts.light, false);
});

void test('odin-gfx install: 降級照 odin-dof — 5 秒內 >10% 的幀 >25 ms 降一級、不回升；切頁回來的長間隔不算', () => {
  const r = rig();
  r.frame();
  for (let i = 0; i < 400; i++) r.frame(i % 8 === 0 ? 40 : 16.7); // 12.5% slow
  assert.equal(r.gfx.level(), LEVEL.NO_LIGHT);
  for (let i = 0; i < 400; i++) r.frame(16.7);
  assert.equal(r.gfx.level(), LEVEL.NO_LIGHT, 'never steps back up');
  const s = rig();
  s.frame();
  for (let i = 0; i < 400; i++) s.frame(i % 8 === 0 ? 1500 : 16.7); // 12.5% 是切頁回來的長間隔
  assert.equal(s.gfx.level(), LEVEL.FULL, 'a tab-away gap is not a slow frame');
  const m = rig();
  m.frame(); m.Ground.init(m.gl, {}); // 換圖：載入那幾秒的卡頓不算
  for (let i = 0; i < 30; i++) m.frame(90); // 2.7 秒，沒排除的話這個 5 秒視窗 >10% 是慢幀
  for (let i = 0; i < 400; i++) m.frame(16.7);
  assert.equal(m.gfx.level(), LEVEL.FULL, 'map-load hitches are not slow frames');
});

void test('odin-gfx install: C 只在有新特效 4 秒內啟用；換圖 clean 後下一幀補登記；後製把 BLEND／DEPTH_TEST 還給 Legacy', () => {
  const r = rig();
  r.frame();
  assert.equal(r.mods().length, 1);
  const mod = r.mods()[0];
  assert.equal(mod.isActive(), false, 'idle: no pass');
  r.EffectManager.add();
  assert.equal(mod.isActive(), true);
  r.advance(GFX.holdMs + 1);
  assert.equal(mod.isActive(), false);
  r.PostProcess.clean();
  assert.equal(r.mods().length, 0);
  r.frame();
  assert.equal(r.mods().length, 1, 're-registered after the map change');
  r.EffectManager.add();
  assert.equal(r.mods()[0].isActive(), true);
  const fx = (beforeEntities, n) => { const seen = []; for (let i = 0; i < n; i++) { r.mods()[0].isActive(); r.EffectManager.render(r.gl, null, null, null, 0, beforeEntities); seen.push(r.gfx.diagnostics().light.fresh); } return seen; };
  fx(true, 4);
  assert.equal(r.gfx.diagnostics().light.targets, false, '角色腳下那層（MapRenderer.js:390）不快照');
  assert.deepEqual(fx(false, 4).filter(Boolean).length, 2, '隔幀更新光場');
  if (r.gfx.diagnostics().light.fresh) fx(false, 1);
  const draws = () => { const n = r.calls.length; r.mods()[0].render(r.gl, {}, null); return r.calls.slice(n).filter(c => c[0] === 'draw').length; };
  assert.equal(draws(), 1, '沒更新的幀：只合成，不重跑模糊');
  fx(false, 1);
  assert.equal(r.gfx.diagnostics().light.fresh, true); // 這幀有更新 → 後製會跑模糊（會關 BLEND／DEPTH_TEST）
  r.on.add('BLEND'); r.on.add('DEPTH_TEST');
  r.mods()[0].render(r.gl, {}, null);
  assert.ok(r.on.has('BLEND') && r.on.has('DEPTH_TEST'), 'Legacy state restored (otherwise water draws over the ground next frame)');
  r.on.delete('BLEND');
  r.mods()[0].render(r.gl, {}, null);
  assert.equal(r.on.has('BLEND'), false, 'does not turn on what Legacy had off');
  r.settings.enabled = false; r.frame(); r.EffectManager.add();
  assert.equal(r.mods()[0].isActive(), false, 'setting off: no pass');
});

void test('odin-gfx install: 每幀 0 次 gl.getParameter（Chrome 要和 GPU 程序同步，R4 實量是最大成本）；狀態改由 trackGlState 記', () => {
  const r = rig();
  r.frame(); r.EffectManager.add();
  const n = r.calls.length;
  for (let i = 0; i < 6; i++) { r.frame(); r.mods()[0].isActive(); r.EffectManager.render(r.gl, null, null, null, 0, false); r.mods()[0].render(r.gl, {}, null); }
  assert.equal(r.calls.slice(n).filter(c => c[0] === 'getParameter').length, 0);
  assert.equal(r.gfx.diagnostics().light.targets, true, 'the light pass did run');
  const seen = [], base = { FRAMEBUFFER: 1, READ_FRAMEBUFFER: 2, DRAW_FRAMEBUFFER: 3, ARRAY_BUFFER: 4, ELEMENT_ARRAY_BUFFER: 5, getParameter: () => null };
  for (const k of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport', 'blendFunc', 'blendFuncSeparate', 'depthMask']) base[k] = (...a) => seen.push([k, ...a]);
  const st = trackGlState(base);
  base.bindFramebuffer(1, 'A'); base.bindFramebuffer(2, 'R'); base.useProgram('P'); base.bindBuffer(5, 'E'); base.bindBuffer(4, 'B');
  base.viewport(1, 2, 3, 4); base.blendFunc('s', 'd'); base.depthMask(false);
  assert.deepEqual([st.fb, st.program, st.buffer, st.viewport, st.blend, st.depthMask], ['A', 'P', 'B', [1, 2, 3, 4], ['s', 'd', 's', 'd'], false]);
  base.blendFuncSeparate('a', 'b', 'c', 'e'); base.bindFramebuffer(3, 'D');
  assert.deepEqual([st.blend, st.fb], [['a', 'b', 'c', 'e'], 'D']);
  assert.equal(seen.length, 10, 'every call still reaches GL');
});
