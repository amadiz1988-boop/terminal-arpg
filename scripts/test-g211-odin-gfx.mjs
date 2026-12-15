// G8L-211 畫面增強（odin-gfx.mjs、odin-gfx-glsl.mjs）：純規則＋拿 Legacy 真的原文對照。
// - 著色器注入：拿 vendor/rbl 裡 Ground／Models（先過 OccluderFade 同一個 include 錨點）／SpriteBatch 的真原文，每個錨點恰好一處、注入後原文每一行都還在、
//   關掉時走原式（g211Shade 回 vec3(a)、g211Grade 回原色）。
// - 新影子畫給誰：拿 Entity/EntityRender.js 原廠圓影那一行條件（:376）的原文當函式，對照 castsShadow（我們只能更嚴，不能多畫原廠不畫的）。
// - 降級（odin-dof 同一條規則）、hideShadow 用原廠開關、後製模組把 Legacy 的 BLEND／DEPTH_TEST 還回去、換圖被 PostProcess.clean 清掉後下一幀補登記：
//   假 gl＋假 Legacy 物件跑 installGfx。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GFX, LEVEL, puddleTable, lightAt, trackGlState, parts, castsShadow, shadowShape, shadowMesh, noiseTable, cloudTable, sampleRepeat, cloudAt, cloudMean, bakeColors, installGfx, overcast } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { BAKE_FLOOR, BAKE_LIGHT, BAKE_ROOT, bakeImageUrl, PARTICLE, PARTICLE_FS, replaceOnce, injectGround, injectModels, injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { WEATHER, rainSwell } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { RAIN, RAIN_FS, rainDrops } from '../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import { smokeLook } from '../ops/ro-stack/dashboard/odin-gfx-smoke.mjs';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';

const vendor = p => readFileSync(new URL(`../ops/ro-stack/dashboard/vendor/rbl/${p}`, import.meta.url), 'utf8');
const lines = s => s.split('\n').map(l => l.trim()).filter(Boolean);
const keepsOriginal = (before, after, replaced = []) => {
  const out = new Set(lines(after));
  for (const l of lines(before)) if (!replaced.includes(l)) assert.ok(out.has(l), `original line kept: ${l}`);
};

void test('odin-gfx: parts — A／D 跟著開關；新影子到第 2 級；C 只在第 1 級；關掉全關（R6：日夜天氣 sky 跟 A／D、風粒子亮窗 wind 跟新影子、點光源 lamps 跟 C）', () => {
  assert.deepEqual(parts(true, LEVEL.FULL), { bake: true, cloud: true, grade: true, sky: true, newShadow: true, wind: true, light: true, lamps: true });
  assert.deepEqual(parts(true, LEVEL.NO_LIGHT), { bake: true, cloud: true, grade: true, sky: true, newShadow: true, wind: true, light: false, lamps: false });
  assert.deepEqual(parts(true, LEVEL.LEGACY_SHADOW), { bake: true, cloud: true, grade: true, sky: true, newShadow: false, wind: false, light: false, lamps: false });
  for (const level of Object.values(LEVEL)) assert.deepEqual(Object.values(parts(false, level)), Array(8).fill(false));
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

void test('odin-gfx: shadowMesh — 照原廠 generatePlane 每格各用自己四角高度（起伏地形不切影子）', () => {
  // 地面：每格四角高度＝(i + fx) * 0.7 + 格內 z 方向的坡（同一格 fz=1 那邊高 0.3）
  const corner = (i, j, fx, fz) => -((i + fx) * 0.7 + fz * 0.3);
  const out = new Float32Array(6 * 6 * 200), dir = [1, 0];
  const at = shadowMesh(out, 0, 10.5, 20.5, dir, 3, 0.75, 0.9, corner);
  assert.ok(at > 0 && at % 36 === 0);
  const cells = at / 36; assert.ok(cells >= 4 && cells <= 18, `cells ${cells}`);
  for (let k = 0; k < at; k += 6) {
    const x = out[k], z = out[k + 2], y = out[k + 1];
    const cell = Math.floor(k / 36), tri = out.subarray(cell * 36, cell * 36 + 36), ci = Math.min(...[0, 6, 12, 18, 24, 30].map(o => tri[o])), cj = Math.min(...[2, 8, 14, 20, 26, 32].map(o => tri[o]));
    assert.ok(Math.abs(y - (corner(ci, cj, x - ci, z - cj) - 0.05)) < 1e-6, 'every vertex sits on its own cell corner (+0.05 lift)');
    const u = (x - 10.5) / 3, v = (z - 20.5) / 0.75; assert.ok(Math.abs(out[k + 3] - u) < 1e-5 && Math.abs(out[k + 4] - v) < 1e-5, 'local coords for the shape'); assert.equal(out[k + 5], Math.fround(0.9));
  }
  const xs = []; for (let k = 0; k < at; k += 6) xs.push(out[k]);
  assert.ok(Math.min(...xs) <= 10.5 - 0.35 * 3 && Math.max(...xs) >= 13.5, 'covers the whole shadow along the sun');
  const small = new Float32Array(36 * 2); assert.equal(shadowMesh(small, 0, 10.5, 20.5, dir, 3, 0.75, 0.9, corner), 72, 'stops when the buffer is full');
  const diag = shadowMesh(new Float32Array(36 * 400), 0, 50.5, 50.5, [Math.SQRT1_2, Math.SQRT1_2], 3.5, 0.75, 0.9, () => 0);
  const dm = new Float32Array(36 * 400), dn = shadowMesh(dm, 0, 50.5, 50.5, [Math.SQRT1_2, Math.SQRT1_2], 3.5, 0.75, 0.9, () => 0);
  assert.equal(dn, diag);
  for (let c = 0; c < dn; c += 36) { const us = [], vs = []; for (let k = c; k < c + 36; k += 6) { us.push(dm[k + 3]); vs.push(dm[k + 4]); }
    assert.ok(Math.min(...us) <= 1 && Math.max(...us) >= -0.35 && Math.min(...vs) <= 1 && Math.max(...vs) >= -1, 'diagonal shadow: no cell entirely outside the rectangle (beyond the tip, behind, or to the sides)'); }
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
  // R5：濃淡表＝三層（×1、×2、×5）先疊好過 smoothstep；GPU 取 1 次＝CPU cloudAt 取 1 次（同一張表）
  const c = cloudTable(t), sm = x => { const k = Math.min(Math.max((x - 0.4) / 0.26, 0), 1); return k * k * (3 - 2 * k); };
  assert.deepEqual(c, cloudTable(noiseTable()));
  for (const [i, j] of [[0, 0], [17, 200], [255, 255], [128, 3]]) {
    const u = (i + 0.5) / 256, v = (j + 0.5) / 256, f = (k, o) => sampleRepeat(t, 256, u * k + o, v * k + o);
    assert.ok(Math.abs(c[j * 256 + i] / 255 - sm(f(1, 0) * 0.62 + f(2, 0.37) * 0.28 + f(5, 0.11) * 0.10)) <= 0.5 / 255 + 1e-9);
  }
  let seam = 0; for (let j = 0; j < 256; j++) seam = Math.max(seam, Math.abs(c[j * 256 + 255] - c[j * 256]), Math.abs(c[255 * 256 + j] - c[j])); // 左右、上下邊接得起來（整數倍才無縫）
  let inner = 0; for (let j = 0; j < 256; j++) for (let i = 0; i < 255; i++) inner = Math.max(inner, Math.abs(c[j * 256 + i + 1] - c[j * 256 + i]));
  assert.ok(seam <= inner, `seam ${seam} vs neighbours ${inner}`);
  for (let i = 0; i < 200; i++) { const x = cloudAt(c, i * 7.3, i * 3.1, [0.2, 0.4]); assert.ok(x >= 1 - GFX.cloud - 1e-9 && x <= 1); }
  assert.equal(cloudAt(c, 10, 10, [0, 0], 0), 1);
  assert.equal(cloudAt(c, 0.5 / 256 / GFX.cloudScale, 0.5 / 256 / GFX.cloudScale, [0, 0]), 1 - GFX.cloud * c[0] / 255);
  const mean = cloudMean(c);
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
  assert.match(g.fs, /if \(uG211Grade <= 0\.0\) return c \* \(vec3\(1\.0\) \+ uG211TintD\);/, 'grade off = original colour (R6: times 1 + tint delta, uniform default 0)');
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
  const on = new Set(), calls = [], u1f = [], u3f = [], u4f = [], tex = []; // u1f：R10 記 uniform1f（名稱、值），不混進 calls；u4f、tex：雨 R4 記 uniform4f 與貼圖上傳
  const fns = {
    drawArrays: () => { calls.push(['draw']); }, enable: k => { on.add(k); calls.push(['enable', k]); }, disable: k => { on.delete(k); calls.push(['disable', k]); }, isEnabled: k => on.has(k),
    getParameter: k => (calls.push(['getParameter', k]), k === 'FRAMEBUFFER_BINDING' ? { fb: 'canvas' } : k === 'VIEWPORT' ? [0, 0, 390, 844] : null), getUniformLocation: (p, n) => ({ n }), uniform1f: (l, v) => { u1f.push([l?.n, v]); }, uniform3f: (l, ...v) => { u3f.push([l?.n, v]); }, uniform4f: (l, ...v) => { u4f.push([l?.n, v]); }, texImage2D: (...a) => { tex.push(a); }, getAttribLocation: () => 0, createTexture: () => ({}), createFramebuffer: () => ({}), createBuffer: () => ({}), createVertexArray: () => ({}),
  };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k in fns ? fns[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {}) });
  return { gl, on, calls, u1f, u3f, u4f, tex };
}
function rig({ performanceMode = false, compileFails = false, io = {} } = {}) {
  const { gl, on, calls, u1f, u3f, u4f, tex } = fakeGl();
  let t = 1000, mods = [];
  const sources = { groundVs, groundFs, modelsVs, modelsFs, spriteFs }; // R10：加 modelsVs（模型那支要兩個原文都對才注入）
  const WebGL = { createShaderProgram(g, vs, fs) { if (compileFails && fs.includes('uG211Grade')) throw new Error('compile'); /* 只有注入版有調色 */ return { vs, fs, uniform: {}, attribute: { aPosition: 0 } }; } };
  const Ground = { init() {}, render() {}, getShadowFactor: () => 0.77 };
  const EffectManager = { add() {}, render() {} };
  const Entity = { prototype: { hideShadow: false } };
  const PostProcess = { register(m, g) { mods.push(m); m.init(g); }, clean() { mods = []; }, beforeRenderPass() {}, afterRenderPass() {} };
  const settings = { enabled: true };
  const gfx = installGfx({ gl, WebGL, Ground, EffectManager, EntityManager: { forEach() {} }, Entity, Altitude: { getCellHeight: () => 0 }, PostProcess,
    GraphicsSettings: { performanceMode }, MapRenderer: { currentMap: 'prt_fild08.gat' }, sources, enabled: () => settings.enabled, now: () => t, fetchJson: async () => ({ maps: {} }), ...io });
  const programs = { ground: WebGL.createShaderProgram(gl, groundVs, groundFs), sprite: WebGL.createShaderProgram(gl, 'vs', spriteFs) };
  const frame = (ms = 16.7) => { t += ms; Ground.render(gl, new Float32Array(16), new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] }); };
  return { gl, on, calls, u1f, u3f, u4f, tex, WebGL, gfx, Entity, Ground, PostProcess, EffectManager, programs, settings, frame, mods: () => mods, advance: ms => { t += ms; } };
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

// ---- R5（g211-gfx-style）：樹冠底下的純黑破洞、亮部調色、烘焙檔納入開場／彩虹橋預載 ----
// 著色器在真的 WebGL2（無頭 Chromium、SwiftShader）裡跑：拿 injectGround 注入後的原文裡我們加的那段（調色、光、地面明暗），
// 畫一個像素讀回。烘焙圖、雜訊圖都是 1×1，雲強度 0（不遮光）。
const SHADE_FS = (() => { const fs = injectGround(groundVs, groundFs).fs; return fs.slice(fs.indexOf('uniform float uG211Grade;'), fs.indexOf('vec3 posterize(vec3 c) {')); })();
async function runShade(cases) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(({ src, cases }) => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nuniform vec3 uPos; out vec3 vG211Pos; void main() { vG211Pos = uPos; gl_PointSize = 1.0; gl_Position = vec4(0.0, 0.0, 0.0, 1.0); }'));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;\n${src}\nuniform float uA; uniform vec3 uC; uniform float uMode; out vec4 o;\nvoid main() { vec3 s = g211Shade(uA); o = vec4(uMode < 0.5 ? s : uMode < 1.5 ? g211Grade(uC) : uMode < 2.5 ? g211Knee(uC) : uMode < 3.5 ? g211Grade(s) : uMode < 4.5 ? g211Grade(g211Knee(uC)) : g211Grade(g211Knee(uC * s) + g211Sheen), 1.0); }`)); // R10：3＝地面明暗乘完時段色、4＝壓亮後乘完時段色、5＝地面整串（貼圖×明暗→壓亮→水窪反光→調色）
      gl.linkProgram(p); gl.useProgram(p);
      const U = n => gl.getUniformLocation(p, n), tex = (unit, rgba) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); };
      gl.viewport(0, 0, 1, 1);
      return cases.map(c => {
        tex(0, [...c.bake ?? [0, 0, 128], 255]); tex(1, [...c.noise ?? [0, 0, 0], 255]);
        gl.uniform1i(U('uG211Bake'), 0); gl.uniform1i(U('uG211Noise'), 1);
        gl.uniform1f(U('uG211On'), c.on ?? 1); gl.uniform1f(U('uG211HasBake'), 1); gl.uniform4f(U('uG211Rect'), 0, 0, 1, 1); gl.uniform4f(U('uG211Cloud'), 0, 1, 0, 0);
        gl.uniform3fv(U('uG211Sun'), c.sun ?? [0.75, 0.6, 0.41]); gl.uniform3fv(U('uG211Sky'), c.sky ?? [0.38, 0.46, 0.6]); gl.uniform1f(U('uG211Comp'), 1);
        const L = c.light ?? [0, 0, 0, 1, 0, 0, 0]; gl.uniform4fv(U('uG211Lp[0]'), L.slice(0, 4)); gl.uniform4fv(U('uG211Lc[0]'), [...L.slice(4), 0]); gl.uniform1i(U('uG211Ln'), c.light ? 1 : 0);
        gl.uniform1f(U('uA'), c.a ?? 0); gl.uniform3fv(U('uC'), c.c ?? [0, 0, 0]); gl.uniform1f(U('uMode'), c.mode ?? 0); gl.uniform1f(U('uG211Grade'), c.grade ?? 0); gl.uniform3fv(U('uG211TintD'), (c.tint ?? [1, 1, 1]).map(x => x - 1)); gl.uniform1f(U('uG211Wet'), c.wet ?? 0); gl.uniform1f(U('uG211Gray'), c.gray ?? 0);
        gl.uniform4fv(U('uG211Pud'), c.pud ?? [0, 0, 0, 0]); gl.uniform3fv(U('uG211Eye'), c.eye ?? [0.5, -50, 0.5]); gl.uniform3fv(U('uPos'), c.pos ?? [0.5, 0, 0.5]); // R4：地面這一點的世界座標（預設同舊夾具） // 雨 R4 水窪：(水位, 雨量, 秒, 0)、眼睛（預設正上方）
        gl.drawArrays(gl.POINTS, 0, 1); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [px[0] / 255, px[1] / 255, px[2] / 255];
      });
    }, { src: SHADE_FS, cases });
  } finally { await browser.close(); }
}

void test('odin-gfx-glsl R5: 地面新光照不低於原廠光照圖 × BAKE_FLOOR（太陽、天空都被遮的樹冠下不會變純黑）', { timeout: 120000 }, async () => {
  assert.equal(BAKE_FLOOR, 0.7);
  const tol = 2 / 255, A = [0.2, 0.45, 0.6, 0.85, 1];
  const out = await runShade([
    ...A.map(a => ({ a, bake: [0, 0, 128] })), // 太陽可見度 0、天空可見度 0（R4 黑洞處）
    ...A.map(a => ({ a, bake: [0, 0, 255] })), // 局部倍率最大也一樣：0 × 任何倍率 = 0
    { a: 0.6, bake: [255, 255, 128] }, // 全亮的地方照新光照（不被下限改）
    { a: 0.6, bake: [0, 0, 128], on: 0 }, // 關掉：原廠 lightmap.a
  ]);
  for (let i = 0; i < A.length * 2; i++) { const a = A[i % A.length]; for (const ch of out[i]) assert.ok(ch >= a * BAKE_FLOOR - tol, `a=${a} -> ${out[i]} (floor ${a * BAKE_FLOOR})`); }
  const lit = out[A.length * 2], want = [0.75 + 0.38, 0.6 + 0.46, 0.41 + 0.6].map(x => Math.min(1, x * 128 / 255 * 2));
  lit.forEach((ch, k) => assert.ok(Math.abs(ch - want[k]) <= tol, `lit ${lit} vs ${want}`));
  out[A.length * 2 + 1].forEach(ch => assert.ok(Math.abs(ch - 0.6) <= tol, 'off = Legacy lightmap.a'));
});

void test('odin-gfx-glsl R5: 淡調色（GFX.grade）在亮部（亮度 ≥0.5）本身讓亮度偏移 ≤0.6%（世界樹亮沙地 R4 +6.9%，S 曲線 0.15→0.05、亮部暖色 1.04→1.02）', { timeout: 120000 }, async () => {
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const colors = []; for (const r of [0.3, 0.55, 0.8]) for (const g of [0.3, 0.55, 0.75]) for (const b of [0.25, 0.5, 0.7]) colors.push([r, g, b]);
  colors.push([0.82, 0.74, 0.55], [0.9, 0.85, 0.7]); // 沙地（世界樹 186,178 實拍取色附近）
  colors.splice(0, colors.length, ...colors.filter(c => lum(c) >= 0.5)); // 亮部（超標的是亮沙地；S 曲線本來就壓暗部，不在此限）
  assert.ok(colors.length >= 6);
  const out = await runShade(colors.map(c => ({ mode: 1, c, grade: GFX.grade })));
  colors.forEach((c, i) => { const d = lum(out[i]) / lum(c) - 1; assert.ok(Math.abs(d) <= 0.006 + 1.5 / 255 / lum(c), `${c} -> ${out[i]} (${(d * 100).toFixed(2)}%)`); });
  // 逐色容差要吃 8 位元量化；平均起來量化誤差互相抵掉，亮部平均偏移要 ≤0.25%（現值約 0.15%；S 曲線回 0.15 約 0.62%、暖色 1.04 約 0.34%）
  const mean = colors.reduce((sum, c, i) => sum + lum(out[i]) / lum(c) - 1, 0) / colors.length;
  assert.ok(Math.abs(mean) <= 0.0025, `亮部平均偏移 ${(mean * 100).toFixed(3)}%`);
  const off = await runShade([{ mode: 1, c: [0.8, 0.7, 0.5], grade: 0 }]);
  off[0].forEach((ch, k) => assert.ok(Math.abs(ch - [0.8, 0.7, 0.5][k]) <= 1 / 255, 'grade 0 = original colour'));
});

void test('odin-gfx-glsl R9: 地面注入在明暗之後接保色壓亮', () => {
  assert.ok(injectGround(groundVs, groundFs).fs.includes('textureSample.rgb *= g211Shade(lightmap.a);' + String.fromCharCode(10) + '    textureSample.rgb = g211Knee(textureSample.rgb);'));
});

void test('odin-gfx-glsl R9: 火把保色壓亮 — 被點光源照到又接近過曝的像素三色等比往下壓（不洗成白），沒點光源／暗像素／關掉＝原值', { timeout: 120000 }, async () => {
  const torch = [0.5, -1, 0.5, 5.5, 1.1, 0.55, 0.2], bright = [0.98, 0.9, 0.6], hot = [1.25, 1.1, 0.7], dim = [0.5, 0.3, 0.2], edge = [0.5, -1, 5.7, 5.5, 1.1, 0.55, 0.2]; // edge：像素在光圈最邊上
  const out = await runShade([{ mode: 2, c: bright }, { mode: 2, c: hot, light: torch }, { mode: 2, c: dim, light: torch }, { mode: 2, c: bright, light: torch, on: 0 }, { mode: 2, c: hot, light: edge }]); // hot＝淺色石板＋火把，不壓會截成 [1,1,0.7] 偏白
  const near = (a, b, t = 1.5 / 255) => a.every((x, k) => Math.abs(x - b[k]) <= t);
  assert.ok(near(out[0], bright), `no point light = unchanged ${out[0]}`);
  assert.ok(Math.max(...out[1]) < 0.99 && Math.max(...out[1]) >= 0.8, `lit over-exposed pixel compressed below clipping ${out[1]}`);
  assert.ok(Math.abs(out[1][1] / out[1][0] - hot[1] / hot[0]) < 0.02 && Math.abs(out[1][2] / out[1][0] - hot[2] / hot[0]) < 0.02, `hue kept (not washed to white) ${out[1]}`);
  assert.ok(near(out[2], dim), `dim pixel unchanged ${out[2]}`);
  assert.ok(near(out[3], bright), `setting off = unchanged ${out[3]}`);
  const sum = c => c[0] + c[1] + c[2]; assert.ok(sum(out[4]) > sum(out[1]) + 0.1, `faint light at the rim compresses less (no seam) ${out[4]} vs ${out[1]}`);
});

void test('opening-preload R5: 烘焙檔排進預載（地圖檔之後），網址和執行時 loadBake 同一個（bakeImageUrl）；設定關、沒有這張圖、沒部署都不列', async () => {
  const { bakeMedia, openingPreloadList } = await import('../ops/ro-stack/dashboard/opening-preload.mjs');
  const entry = { file: 'prt_fild08.png', sha256: 'abcdef0123456789ff', bytes: 4619273 };
  const fetchOf = (manifest, status = 200) => { const asked = []; return { asked, fetch: async (url, init) => { asked.push([url, init?.cache ?? null]); if (url === `${BAKE_ROOT}manifest.json`) return { ok: status === 200, status, json: async () => manifest }; if (url.endsWith('prt_fild08.json')) return { ok: true, json: async () => ({ schema: 'odin-rbl-prefetch/2', files: [['data/prt_fild08.rsw', 10]] }) }; return { ok: false, status: 404 }; } }; };
  const net = fetchOf({ maps: { prt_fild08: entry } });
  assert.deepEqual(await bakeMedia('prt_fild08', { fetch: net.fetch, enabled: () => true }), [{ url: `${BAKE_ROOT}manifest.json`, bytes: null }, { url: bakeImageUrl(entry), bytes: entry.bytes }]);
  assert.equal(bakeImageUrl(entry), '/ro/client/gfx-bake/prt_fild08.png?v=abcdef012345', 'the stage asks this very URL (odin-gfx.mjs loadBake)');
  assert.deepEqual(net.asked[0], [`${BAKE_ROOT}manifest.json`, 'force-cache']);
  assert.deepEqual(await bakeMedia('prt_fild08', { fetch: fetchOf({ maps: { prt_fild08: entry } }).fetch, enabled: () => false }), [], '畫面增強關：不抓');
  const off = fetchOf({ maps: {} }); assert.deepEqual(await bakeMedia('prt_fild08', { fetch: off.fetch, enabled: () => true }), [], '沒有這張圖');
  assert.deepEqual(await bakeMedia('prt_fild08', { fetch: fetchOf(null, 404).fetch, enabled: () => true }), [], '沒部署 manifest（404）');
  assert.deepEqual(await bakeMedia('prt_fild08', { fetch: fetchOf({ maps: { prt_fild08: { ...entry, bytes: '4' } } }).fetch, enabled: () => true }), [], '大小不明：不列（預算算不了）');
  const list = await openingPreloadList({ map: 'prt_fild08', lobby: null, services: null, fetch: net.fetch, bake: (m, o) => bakeMedia(m, { ...o, enabled: () => true }) });
  assert.deepEqual(list.map(i => [i.url, i.part]), [['/ro/client/rbl/data/prt_fild08.rsw', 'map'], [`${BAKE_ROOT}manifest.json`, 'bake'], [bakeImageUrl(entry), 'bake']]);
  assert.deepEqual((await openingPreloadList({ map: 'prt_fild08', lobby: null, services: null, fetch: net.fetch, bake: async () => { throw new Error('x'); } })).map(i => i.part), ['map'], '烘焙那段失敗：其餘照列');
  assert.deepEqual(await openingPreloadList({ map: null, lobby: null, services: null, fetch: net.fetch, bake: async () => [{ url: '/x', bytes: 1 }] }), [], '沒有地圖：不列烘焙檔');
  globalThis.localStorage = { getItem: () => JSON.stringify({ gfxEnhance: false }) };
  try { const { gfxEnhanceOn } = await import('../ops/ro-stack/dashboard/opening-preload.mjs'); assert.equal(gfxEnhanceOn(), false); globalThis.localStorage.getItem = () => '{"muted":true}'; assert.equal(gfxEnhanceOn(), true, '沒設過＝預設開（app.js gfxEnhance: true）'); globalThis.localStorage.getItem = () => '{bad'; assert.equal(gfxEnhanceOn(), true); }
  finally { delete globalThis.localStorage; }
});

void test('odin-gfx R5: 烘焙圖背景解碼（createImageBitmap，縮圖也由瀏覽器縮），上傳和讀縮圖分兩個工作；選項不支援就照預設解碼', async () => {
  const entry = { file: 'prt_fild08.png', sha256: 'abcdef0123456789', bytes: 9, gain: 1.07, res: 2048, rect: [0, 0, 400, 400] };
  const calls = [], saved = { createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  let rejectOptions = false;
  globalThis.createImageBitmap = async (blob, o) => { calls.push(['bitmap', o ?? null]); if (o && rejectOptions) throw new TypeError('options'); return { tag: o?.resizeWidth ? 'small' : 'full', close: () => calls.push(['close']) }; };
  globalThis.OffscreenCanvas = class { constructor(w, h) { calls.push(['canvas', w, h]); } getContext() { return { drawImage: (b, ...a) => calls.push(['draw', b.tag, ...a]), getImageData: (x, y, w, h) => (calls.push(['read', w, h]), { data: new Uint8ClampedArray(w * h * 4).fill(128) }) }; } };
  try {
    for (const reject of [false, true]) {
      rejectOptions = reject; calls.length = 0;
      const asked = [], r = rig({ io: { fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: async url => (asked.push(url), { blob: async () => 'BLOB' }) } });
      const uploads = []; const tex = r.gl.texImage2D; r.gl.texImage2D = (...a) => uploads.push(a.at(-1)?.tag);
      r.Ground.init(r.gl, {});
      for (let i = 0; i < 50 && !uploads.length; i++) await Promise.resolve(); // 只跑微任務：上傳之前沒有讓出工作
      assert.deepEqual(asked, [bakeImageUrl(entry)], 'same URL as the preload');
      assert.deepEqual(uploads, ['full']);
      if (!reject) assert.deepEqual(calls.filter(c => c[0] === 'bitmap').map(c => c[1]?.resizeWidth ?? null), [null, GFX.cpuRes], 'thumbnail resized by the browser');
      else assert.deepEqual(calls.filter(c => c[0] === 'bitmap' && c[1] === null).length, 2, 'options not supported: default decode');
      assert.equal(calls.some(c => c[0] === 'read'), false, '縮圖還沒讀：在下一個工作');
      await new Promise(res => setTimeout(res, 5));
      assert.deepEqual(calls.find(c => c[0] === 'draw'), ['draw', reject ? 'full' : 'small', 0, 0, GFX.cpuRes, GFX.cpuRes]);
      assert.deepEqual(r.gfx.diagnostics().bake, { gain: 1.07, res: 2048 });
      assert.equal(calls.filter(c => c[0] === 'close').length, 2, 'both bitmaps released');
      r.gl.texImage2D = tex;
    }
  } finally { Object.assign(globalThis, saved); if (saved.createImageBitmap === undefined) delete globalThis.createImageBitmap; if (saved.OffscreenCanvas === undefined) delete globalThis.OffscreenCanvas; }
});

// web-perf-bisect r9（使用者 12/10：loading 頁蓋到同一份清單全好）：baking() 從換圖（Ground.init）到烘焙圖上傳、縮圖讀完都是 true；沒有檔、解不開也會回 false（不卡住揭露）。
void test('odin-gfx r9: baking() 在烘焙圖載入／上傳期間為真，載完或失敗都歸零', async () => {
  const entry = { file: 'prt_fild08.png', sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400] };
  const saved = globalThis.createImageBitmap, savedC = globalThis.OffscreenCanvas;
  globalThis.createImageBitmap = async () => ({ close() {} });
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  try {
    let send; const r = rig({ io: { fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: () => new Promise(ok => { send = ok; }) } });
    assert.equal(r.gfx.baking(), false, '換圖前：沒有在烘焙');
    r.Ground.init(r.gl, {});
    await new Promise(res => setTimeout(res, 5));
    assert.equal(r.gfx.baking(), true, '烘焙圖還在下載：baking');
    send({ blob: async () => 'B' });
    for (let i = 0; i < 50 && r.gfx.baking(); i++) await new Promise(res => setTimeout(res, 1));
    assert.ok(r.gfx.diagnostics().bake, 'nonvacuous: 上傳完成');
    assert.equal(r.gfx.baking(), false, '上傳、縮圖讀完：歸零');
    const bad = rig({ io: { fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: async () => { throw new Error('HTTP 404'); } } });
    bad.Ground.init(bad.gl, {}); await new Promise(res => setTimeout(res, 5));
    assert.equal(bad.gfx.baking(), false, '沒有檔：也歸零（照原廠光照，不卡揭露）');
  } finally { globalThis.createImageBitmap = saved; globalThis.OffscreenCanvas = savedC; if (!saved) delete globalThis.createImageBitmap; if (!savedC) delete globalThis.OffscreenCanvas; }
});

void test('odin-gfx R5: 第 3 級還是慢就降到第 4 級＝全部還給原廠（A／D 也關、原廠圓影、ground 走原式、不載也不留烘焙圖）；不回升', async () => {
  assert.deepEqual(Object.values(parts(true, LEVEL.LEGACY)), Array(8).fill(false));
  const entry = { file: 'prt_fild08.png', sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400] }, asked = [];
  const saved = globalThis.createImageBitmap, savedC = globalThis.OffscreenCanvas;
  globalThis.createImageBitmap = async () => ({ close() {} });
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  try {
    const r = rig({ io: { fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: async url => (asked.push(url), { blob: async () => 'B' }) } });
    const deleted = []; r.gl.deleteTexture = t => deleted.push(t);
    r.Ground.init(r.gl, {}); await new Promise(res => setTimeout(res, 5));
    assert.ok(r.gfx.diagnostics().bake, 'loaded at level 1');
    r.frame(); r.advance(3100); // 換圖後 3 秒不量
    for (let i = 0; i < 2000 && r.gfx.level() < LEVEL.LEGACY; i++) r.frame(40); // 一直慢
    assert.equal(r.gfx.level(), LEVEL.LEGACY);
    r.frame(16.7);
    assert.equal(r.gfx.diagnostics().bake, null, 'bake texture released');
    assert.equal(deleted.length, 1);
    assert.equal(r.Entity.prototype.hideShadow, false, 'Legacy round shadow back');
    assert.deepEqual(Object.values(r.gfx.diagnostics().parts), Array(8).fill(false));
    for (let i = 0; i < 400; i++) r.frame(16.7);
    assert.equal(r.gfx.level(), LEVEL.LEGACY, 'never steps back up');
    const n = asked.length; r.Ground.init(r.gl, {}); await new Promise(res => setTimeout(res, 5));
    assert.equal(asked.length, n, 'next map: the bake is not even fetched');
  } finally { globalThis.createImageBitmap = saved; globalThis.OffscreenCanvas = savedC; if (!saved) delete globalThis.createImageBitmap; if (!savedC) delete globalThis.OffscreenCanvas; }
});

void test('odin-gfx R9: 主角火把光心偏右手、影子在火把光裡淡掉；天亮了濃度回來（網格不重算，只改濃度）', () => {
  let reads = 0, sent = null;
  const ent = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 };
  const r = rig({ io: { EntityManager: { forEach(cb) { cb(ent); } }, Altitude: { getCellHeight: (x, y) => (Number.isInteger(x) && Number.isInteger(y) ? 0 : (reads++, 0)) }, hero: () => ent } }); // 只數影子網格的角（非整數座標）
  r.gl.bufferSubData = (t, o, data, from, len) => { sent = Array.from(data.subarray(from, from + len)); };
  r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T21:00:00+08:00')); r.gfx.forceWeather('clear');
  r.frame(); r.frame();
  const torch = r.gfx.diagnostics().lightList[0];
  assert.deepEqual([torch[0], torch[2]], [10.5 + GFX.torch.hand[0], 20.5 + GFX.torch.hand[1]], 'facing north: right hand = east, a bit forward');
  const lit = r.Ground.getShadowFactor(10, 20), want = Math.min(1.35, 0.77 + 1.1 * lightAt(r.gfx.diagnostics().lightList, 10.5, -1, 20.5)); // 原廠明暗 0.77（rig）＋火把
  assert.ok(Math.abs(lit - want) < 0.02 && lit > 1.1, `hero lit by own torch ${lit} vs ${want}`);
  const night = sent.filter((_, i) => i % 6 === 5);
  assert.ok(night.length && night.every(a => a < GFX.shadow * 0.5), `moon shadow faded under the torch ${night[0]}`);
  r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); r.advance(1100); r.frame(); r.frame();
  const n = reads; r.frame();
  assert.equal(reads, n, 'noon, standing still: mesh not rebuilt');
  assert.ok(sent.filter((_, i) => i % 6 === 5).every(a => Math.abs(a - GFX.shadow) < 1e-6), 'noon: full shadow again (float32)');
});

void test('odin-gfx R9: 影子網格快取 — 只有濃度變（主角帶著火把走開），站著的 NPC 網格沿用、濃度回到滿', () => {
  let reads = 0, sent = null;
  const A = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 }, B = { ...A, objecttype: 6, position: [12, 20, 0] };
  const r = rig({ io: { EntityManager: { forEach(cb) { cb(A); cb(B); } }, Altitude: { getCellHeight: (x, y) => (Number.isInteger(x) && Number.isInteger(y) ? 0 : (reads++, 0)) }, hero: () => A } });
  r.gl.bufferSubData = (t, o, data, from, len) => { sent = Array.from(data.subarray(from, from + len)); };
  r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T21:00:00+08:00')); r.gfx.forceWeather('clear');
  r.frame(); r.frame();
  const ofB = () => { const out = []; for (let i = 0; i < sent.length; i += 6) if (sent[i] >= 8 && sent[i] <= 17) out.push(sent[i + 5]); return out; };
  assert.ok(ofB().length && ofB().every(a => a < GFX.shadow - 0.05), `NPC next to the torch: faded ${ofB()[0]}`);
  A.position = [60, 20, 0]; r.frame();
  const n = reads; r.frame();
  assert.ok(ofB().every(a => Math.abs(a - GFX.shadow) < 1e-6), `torch gone: NPC shadow full again ${ofB()[0]}`);
  assert.equal(reads, n, 'nobody moved this frame: no mesh rebuilt');
});

void test('天氣 R3：場景花瓣／落葉只走低密度的世界座標批次，雨中不殘留、不疊原廠', async () => {
  for (const [map, kind, id, n] of [['prontera', 'petal', PARTICLE.petal, 58], ['payon', 'leaf', PARTICLE.leaf, 43], ['amatsu', 'petal', PARTICLE.petal, 58], ['prt_fild08', null, null, 0]]) {
    const entry = { file: `${map}.png`, sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400], scene: { particle: kind } };
    let vendor = false;
    const r = rig({ io: { MapRenderer: { currentMap: `${map}.gat` }, hero: () => ({ position: [20, 20, 0] }), fetchJson: async () => ({ maps: { [map]: entry } }), vendorWeather: () => vendor } });
    const screen = [];
    r.gl.uniform4f = (loc, _, k) => { if (loc?.n === 'uG211P') screen.push(k); };
    r.Ground.init(r.gl, {});
    await new Promise(resolve => setImmediate(resolve)); // 場景 manifest 已完成，不靠牆鐘延遲
    r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00'));
    const draw = (weather, frames = 1) => {
      if (weather) r.gfx.forceWeather(weather);
      for (let i = 0; i < frames; i++) { r.gfx.forceLevel(1); r.frame(1000); r.EffectManager.render(); }
      const d = r.gfx.diagnostics();
      return d.weather.counts[2] - d.weather.counts[0];
    };
    for (const weather of ['cloudy', 'clear']) {
      assert.equal(draw(weather), n, `${map} ${weather}`);
      if (kind) assert.deepEqual(r.gfx.diagnostics().particles.filter(([k]) => k === id), [[id, 18]], '只報一次世界粒子');
    }
    for (const weather of ['rain', 'storm', 'snow', 'fog', 'sand', 'smog']) {
      assert.equal(draw('cloudy'), n);
      r.gfx.forceWeather(weather); r.frame(16); r.EffectManager.render();
      const d = r.gfx.diagnostics().weather.counts;
      assert.equal(d[2] - d[0], 0, `${map} 切至 ${weather} 的第一幀就不再飄`);
    }
    assert.equal(draw('cloudy'), n);
    r.gfx.useVendorFx(() => ({ sakura: true }));
    assert.equal(draw(), 0, '不疊原廠櫻花／落葉');
    r.gfx.useVendorFx(null);
    assert.equal(draw('cloudy'), n);
    vendor = true;
    assert.equal(draw(), 0, '原廠雨雪啟動即停，不等下個排程段');
    vendor = false;
    assert.equal(draw('sakura', 5), 320, '排程櫻花仍可到最大密度，沒有另疊場景落葉');
    assert.equal(draw('leaves', 5), 240, '排程落葉仍可到最大密度，沒有另疊場景花瓣');
    if (map === 'prontera') {
      r.gfx.forceWeather(null);
      for (const [time, kind, count] of [
        ['2026-12-09T08:37:30.211Z', 'storm', 0], // 暴雨段已開始、混合雨量還是零
        ['2026-12-10T07:24:11.329Z', 'rain', 0], // 雨段已開始、混合雨量還是零
        ['2026-12-10T07:55:30.000Z', 'cloudy', 0], // 陰天段已開始、雨絲仍在
        ['2026-12-10T08:00:00.000Z', 'cloudy', 58], // 雨絲消失、花瓣恢復
      ]) {
        r.gfx.forceTime(Date.parse(time));
        assert.equal(draw(), count, time);
        assert.equal(r.gfx.diagnostics().env.weather, kind);
      }
    }
    const fading = { payon: ['2026-12-09T04:05:11.818Z', 120], amatsu: ['2026-12-09T10:00:19.715Z', 160] }[map];
    if (fading) {
      r.gfx.forceWeather(null); r.gfx.forceTime(Date.parse(fading[0]));
      assert.equal(draw(null, 5), fading[1], '排程花葉淡出時，不再加一份場景密度');
    }
    if (map === 'amatsu') {
      r.gfx.forceTime(Date.parse('2026-12-09T05:51:32.317Z'));
      assert.equal(draw(), 0, '櫻花段轉入雨段即停，即使雨絲尚未淡入');
    }
    assert.ok(screen.length > 0 && screen.every(k => k === PARTICLE.rain || k === PARTICLE.sand), '螢幕空間只剩雨與沙');
  }
});

void test('odin-gfx R7: 伺服器送了原廠 EF_RAIN／EF_SNOW（RainWeather／SnowWeather 在跑）就不疊我們的雨雪粒子', () => {
  let vendor = false;
  const r = rig({ io: { vendorWeather: () => vendor } });
  r.Ground.init(r.gl, {}); // 進圖（prt_fild08：溫帶戶外）
  r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00'));
  r.gfx.forceWeather('rain'); r.frame(); r.frame();
  const kinds = () => r.gfx.diagnostics().particles.map(([k]) => k);
  assert.ok(kinds().includes(PARTICLE.rain), 'our rain when Legacy rain is not running');
  vendor = true; r.frame();
  assert.ok(!kinds().includes(PARTICLE.rain), 'Legacy rain running = ours off');
  r.gfx.forceWeather('snow'); r.frame(); r.frame();
  assert.ok(!kinds().includes(PARTICLE.snow));
  vendor = false; r.frame();
  assert.ok(kinds().includes(PARTICLE.snow));
});

// R41 整合遷移：玻璃層 r4 的螢幕花葉（odin-gfx-glsl PARTICLE_VS 種類 3／4）已由天氣補齊 b1298075e 退休、改走 odin-gfx-weather.mjs 世界座標批次；
// 意圖（使用者 12/10「少一點、不能閃」＝數量不跟陣風增減）改驗世界座標的場景花葉。
void test('odin-gfx 落葉／花瓣（G8L-211 玻璃層 r4，使用者 12/10「少一點、慢一點、不能閃」；R41 遷移到世界座標場景花葉）：數量不跟陣風增減', async () => {
  for (const [map, kind] of [['prontera', 'petal'], ['payon', 'leaf']]) {
    const entry = { file: `${map}.png`, sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400], scene: { particle: kind } };
    const r = rig({ io: { MapRenderer: { currentMap: `${map}.gat` }, hero: () => ({ position: [20, 20, 0] }), fetchJson: async () => ({ maps: { [map]: entry } }) } });
    r.Ground.init(r.gl, {}); await new Promise(resolve => setImmediate(resolve)); // 場景清單（manifest）讀進來
    r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); r.gfx.forceWeather('clear');
    const counts = new Set();
    for (const w of [0.15, 0.4, 1]) { r.gfx.forceWind(w); for (let i = 0; i < 300; i++) { r.gfx.forceLevel(1); r.frame(1000); r.EffectManager.render(); const c = r.gfx.diagnostics().weather.counts; counts.add(c[2] - c[0]); } } // 陣風一直在變（odin-gfx-sky gust）
    assert.equal(counts.size, 1, `${kind}: the same count every frame ${[...counts]}`);
    assert.ok([...counts][0] > 0, `${kind}: scene ${kind}s are drawn`);
  }
});

void test('odin-gfx R7: 影子網格快取 — 沒動就沿用（不再讀地面），走動／換圖就重算', () => {
  let reads = 0, sent = null;
  const ent = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0] };
  const r = rig({ io: { EntityManager: { forEach(cb) { cb(ent); } }, Altitude: { getCellHeight: () => (reads++, 0) } } });
  r.gl.bufferSubData = (t, o, data, from, len) => { sent = Array.from(data.subarray(from, from + len)); };
  r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T16:00:00+08:00'));
  r.frame(); r.frame();
  const first = sent, n = reads;
  assert.ok(first?.length > 0 && n > 0, 'shadow drawn');
  r.frame();
  assert.equal(reads, n, 'standing still: no ground reads');
  assert.deepEqual(sent, first, 'same mesh drawn');
  ent.position = [11, 20, 0]; r.frame();
  assert.ok(reads > n, 'moved: recomputed');
  assert.equal(sent[0], first[0] + 1, 'mesh follows the entity');
  const m = reads; r.Ground.init(r.gl, {}); r.frame(); r.frame();
  assert.ok(reads > m, 'new map: cache dropped');
});

// web-perf-bisect r5（中控 12/09：陰影第一次建網格分幀）：一幀最多幫 GFX.shadowFirst（4）個第一次出現的實體建網格，其餘下一幀；
// 已有網格（站著／走動重算）的不受限。抵達世界樹 21 個 NPC 同一幀建網格是 runs/r4/N-prof 的 drawShadows 204 ms。
void test('odin-gfx r5: 第一次出現的實體一幀最多建 4 個影子網格，其餘下一幀；已有網格的照畫', () => {
  assert.equal(GFX.shadowFirst, 4);
  let sent = null;
  const ents = [0, 1, 2, 3, 4, 5].map(i => ({ objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10 + i * 10, 20, 0] }));
  const r = rig({ io: { EntityManager: { forEach(cb) { for (const e of ents) if (cb(e) === false) return; } } } });
  r.gl.bufferSubData = (t, o, data, from, len) => { sent = len; };
  r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T16:00:00+08:00'));
  r.frame(); const a = sent; r.frame(); const b = sent; r.frame(); const c = sent;
  assert.ok(a > 0 && b > a, `第 1 幀只建一部分，第 2 幀補齊：${a} → ${b}`);
  assert.equal(a * 6, b * 4, '平地每個實體網格一樣大：4 個 → 6 個');
  assert.equal(c, b, '都有網格了：照畫 6 個');
  ents.forEach(e => { e.position = [e.position[0] + 1, 20, 0]; }); r.frame();
  assert.equal(sent, b, '6 個一起走動：已有網格的重算不受 4 個限制');
  const per = b / 6;
  ents.unshift(...[0, 1, 2, 3, 4].map(i => ({ objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10 + i * 10, 60, 0] }))); r.frame();
  assert.equal(sent, 10 * per, '5 個新的排在前面：建 4 個，第 5 個這幀跳過，後面 6 個已有網格的照畫');
});

// ---- R10（使用者 12/10：晚上要明顯變暗，火把／窗燈／燈籠變成焦點）----
const NIGHT_TINT = [0.36, 0.43, 0.64];
void test('odin-gfx-glsl R10: 夜裡場景乘偏藍 tint，但先除掉 tint 的燈光不被截暗（調色上限 2、光的上限算在乘完 tint 之後、壓亮門檻看最後亮度）', { timeout: 120000 }, async () => {
  const t = NIGHT_TINT, tol = 3 / 255;
  const out = await runShade([
    { mode: 1, c: [1.6, 1.2, 0.6], grade: GFX.grade, tint: t }, // 0 除掉 tint 的暖光，調色後乘回
    { mode: 3, a: 0, bake: [0, 0, 128], light: [0.5, 0, 0.5, 5, 3, 3, 3], tint: t }, // 1 很亮的燈疊起來：上限 0.9 算在最後
    { mode: 4, c: [2.0, 1.6, 0.9], light: [0.5, 0, 0.5, 5, 2, 1, 0.3], tint: t }, // 2 乘完 tint 才 0.72：不壓
    { mode: 4, c: [3.0, 2.4, 1.2], light: [0.5, 0, 0.5, 5, 2, 1, 0.3], tint: t }, // 3 乘完 tint 1.08：壓、保色
    { mode: 1, c: [0.5, 0.4, 0.3], grade: 0, tint: t }, // 4 一般像素：乘 tint
  ]);
  assert.ok(out[0][0] > t[0] + 0.15 && out[0][1] > t[1] + 0.05, `warm light survives the night tint ${out[0]}`);
  assert.ok(out[0][0] >= 1.6 * t[0] * 0.99, `S-curve only below 1 (lights above 1 are not dimmed) ${out[0]}`);
  out[1].forEach(ch => assert.ok(Math.abs(ch - 0.9) <= tol, `light cap after tint ${out[1]}`));
  [2.0, 1.6, 0.9].forEach((c, k) => assert.ok(Math.abs(out[2][k] - c * t[k]) <= tol, `no knee under 0.78 after tint ${out[2]}`));
  assert.ok(Math.max(...out[3]) < 1.0 && out[3][0] > out[3][2], `knee keeps the colour ${out[3]}`);
  [0.5, 0.4, 0.3].forEach((c, k) => assert.ok(Math.abs(out[4][k] - c * t[k]) <= tol, `plain pixel × tint ${out[4]}`));
});

void test('odin-gfx-glsl R10: 窗光、燈罩是自發光——除掉 tint（最後 g211Grade 乘回）', () => {
  const fs = injectModels(modelsFs);
  assert.ok(fs.includes('vec3 inv = 1.0 / max(vec3(1.0) + uG211TintD, vec3(0.25));'));
  for (const k of ['warm * (1.05 + 0.3 * (1.0 - l)) * inv', 'halo * uG211Night.x * 0.6 * inv', 'lamp * (1.05 + 0.35 * l) * inv', 'lamp * inv * smoothstep(0.5, 0.78, l)']) assert.ok(fs.includes(k), k);
});

// ---- R10（中控補 2，使用者 12/10）：雨要更有感覺——雨絲看得見、地面濕、天色轉陰 ----
void test('odin-gfx-glsl R10 雨: 地面濕——整片變深、水窪更深帶灰藍反光、燈光映在水窪；乾的時候和原本一樣', { timeout: 120000 }, async () => {
  const tex = [0.7, 0.65, 0.55], base = { mode: 5, a: 0.8, bake: [255, 255, 128], c: tex }, torch = [0.5, 0, 0.5, 5, 0.35, 0.18, 0.07];
  const out = await runShade([
    { ...base }, // 0 乾
    { ...base, wet: 1 }, // 1 濕、沒水窪（雜訊 0）
    { ...base, wet: 1, noise: [255, 255, 255], pud: [1, 0, 0, 0] }, // 2 濕、水窪（R4：水位 1 淹過起伏 G＝1）
    { ...base, wet: 0, noise: [255, 255, 255] }, // 3 乾、雜訊滿＝沒有水窪（R4：水位 0）
    { ...base, wet: 1, noise: [255, 255, 255], light: torch, pud: [1, 0, 0, 0] }, // 4 水窪＋火把
    { ...base, wet: 1, light: torch }, // 5 濕地沒水窪＋火把
    { ...base, wet: 1, noise: [255, 255, 255], on: 0 }, // 6 設定關＝原廠
  ]);
  const Y = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], tol = 2 / 255;
  assert.ok(Math.abs(Y(out[1]) / Y(out[0]) - 0.74) < 0.02, `wet ground 26% darker ${out[1]} vs ${out[0]}`);
  out[3].forEach((ch, k) => assert.ok(Math.abs(ch - out[0][k]) <= tol, `dry = unchanged even where puddles would be ${out[3]}`));
  // R4 遷移（水窪改水位式＋天空倒影，工作單 R4-3）：水窪裡地面＝濕地 ×0.3（水面蓋掉七成紋理），倒影＝(天空光 ×0.9＋0.03)×0.6（正上方看，Fresnel 0）
  const sheen = [0.38, 0.46, 0.6].map(x => (x * 0.9 + 0.03) * 0.6), puddleBase = out[0].map(x => x * 0.74 * 0.3);
  out[2].forEach((ch, k) => assert.ok(Math.abs(ch - (puddleBase[k] + sheen[k])) <= 3 / 255, `puddle = wet ground × 0.3 + sky reflection ${out[2]}`));
  assert.ok(out[2][2] / out[2][0] > out[1][2] / out[1][0] + 0.05, `puddle reflects the sky (bluer) ${out[2]} vs ${out[1]}`);
  const sum = c => c[0] + c[1] + c[2], lift = (lit, dark) => sum(lit) - sum(dark);
  assert.ok(Math.max(...out[4]) < 0.99, 'not clipped');
  assert.ok(lift(out[4], out[2]) > lift(out[5], out[1]) + 0.1, `torch mirrored in the puddle ${out[4]} / ${out[5]}`);
  out[6].forEach((ch, k) => assert.ok(Math.abs(ch - tex[k] * 0.8) <= tol, `off = Legacy ${out[6]}`));
  const NL = String.fromCharCode(10); // 注入：反光加在壓亮之後、調色之前
  assert.ok(injectGround(groundVs, groundFs).fs.includes('textureSample.rgb = g211Knee(textureSample.rgb);' + NL + '    textureSample.rgb += g211Sheen;'));
});

void test('odin-gfx-glsl R10 雨: 天色轉陰——降飽和、亮度不變、偏一點冷；燈光照到的地面不洗灰；0＝原色', { timeout: 120000 }, async () => {
  const c = [0.75, 0.45, 0.25], Y = x => 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2], sat = x => Math.max(...x) - Math.min(...x);
  const torch = [0.5, 0, 0.5, 5, 1.2, 0.6, 0.25];
  const out = await runShade([
    { mode: 1, c, gray: 0 }, { mode: 1, c, gray: 0.55 }, { mode: 1, c, gray: 0.55, grade: GFX.grade },
    { mode: 5, a: 0.8, bake: [255, 255, 128], c, gray: 0.55 }, { mode: 5, a: 0.8, bake: [255, 255, 128], c, gray: 0.55, light: torch }, { mode: 5, a: 0.8, bake: [255, 255, 128], c, gray: 0 },
  ]);
  out[0].forEach((ch, k) => assert.ok(Math.abs(ch - c[k]) <= 1 / 255, 'gray 0 = original'));
  assert.ok(sat(out[1]) < sat(c) * 0.55, `desaturated ${out[1]}`);
  assert.ok(Math.abs(Y(out[1]) / Y(c) - 1) < 0.04, `brightness kept ${out[1]}`);
  const l = Y(c), plain = c.map(x => x * 0.45 + l * 0.55); // 只降飽和、不偏冷的結果
  assert.ok(out[1][2] / out[1][0] > plain[2] / plain[0] + 0.03, `slightly cooler than plain desaturation ${out[1]} vs ${plain}`);
  assert.ok(sat(out[2]) < sat(c) * 0.6, 'also with the grade on');
  assert.ok(sat(out[3]) < sat(out[5]) * 0.6, `ground goes grey ${out[3]} vs ${out[5]}`);
  assert.ok(sat(out[4]) > sat(out[3]) * 1.5, `lit ground keeps the fire colour ${out[4]} vs ${out[3]}`);
});

void test('odin-gfx-glsl R10 雨: 雨絲在手機直式畫布上看得見——寬（遠層 ≥3、近層 ≥8 像素）、不透明度 ≥0.42、顏色亮（雨 R2：雨絲改由 odin-gfx-rain.mjs 畫）', () => {
  const k = 2115 / 844; // 手機 390×844 外網實拍的畫布高（g211-gfx-rain R2 proto/r2/out/s1.json：1152×2115）÷ 參考高
  assert.ok(RAIN.layers[0].width[0] * k >= 3 && RAIN.layers[2].width[0] * k >= 8, `rain streak width far ${RAIN.layers[0].width[0] * k} near ${RAIN.layers[2].width[0] * k} px`);
  const m = RAIN_FS.match(/vKind == 0 \? vec3\(([\d.]+), ([\d.]+), ([\d.]+)\)/); assert.ok(m, 'rain streak colour');
  const [r, g, b] = m.slice(1).map(Number);
  assert.ok(RAIN.layers.every(l => l.alpha >= 0.42) && Math.min(r, g, b) >= 0.85, `bright, opaque enough ${String([r, g, b])} ${String(RAIN.layers.map(l => l.alpha))}`);
});

void test('odin-gfx install R10 雨: 雨天地面濕（夜裡不打折）、陰雨降飽和（角色只降一半）、關掉全 0', () => {
  const r = rig(); r.WebGL.createShaderProgram(r.gl, modelsVs, modelsFs); r.Ground.init(r.gl, {});
  const last = name => r.u1f.filter(([n]) => n === name).map(([, v]) => v);
  r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); r.gfx.forceWeather('rain'); r.frame(); r.frame();
  const env = { weather: WEATHER.rain, tod: { night: 0 } };
  assert.equal(last('uG211Wet').at(-1), 1, 'rain = wet');
  const grays = last('uG211Gray');
  assert.equal(grays.filter(v => v === overcast(env)).length, 2, `ground and models grey ${grays}`);
  assert.equal(grays.filter(v => v === overcast(env) / 2).length, 1, `sprites half ${grays}`);
  r.gfx.forceTime(Date.parse('2026-12-09T23:30:00+08:00')); r.frame(); r.frame();
  assert.equal(last('uG211Wet').at(-1), 1, 'rainy night is just as wet');
  r.settings.enabled = false; r.frame(); r.frame();
  assert.equal(last('uG211Wet').at(-1), 0); assert.equal(last('uG211Gray').at(-1), 0);
});

void test('odin-gfx R10 雨: 雨絲乘時段色——雨夜是暗藍的雨、白天照原色；亮著的窗與燈罩不被陰雨洗灰', () => {
  const r = rig({ io: { hero: () => ({ position: [10, 10, 0] }) } }); r.Ground.init(r.gl, {}); // 雨 R2：雨在主角周圍畫（沒有主角不畫）
  const tints = () => r.u3f.filter(([n]) => n === 'uG211PTint').map(([, v]) => v);
  r.gfx.forceWeather('rain'); r.gfx.forceTime(Date.parse('2026-12-09T23:30:00+08:00')); r.frame(); r.EffectManager.render();
  assert.ok(tints().length >= 1, 'rain drawn');
  tints().at(-1).forEach((c, k) => assert.ok(Math.abs(c - NIGHT_TINT[k]) < 0.02, `night rain ${tints().at(-1)}`));
  r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); r.frame(); r.EffectManager.render();
  tints().at(-1).forEach(c => assert.ok(Math.abs(c - 1) < 0.03, `day rain ${tints().at(-1)}`));
  assert.match(PARTICLE_FS, /o = vec4\(vC\.rgb \* uG211PTint \* a, a\)/);
  const fs = injectModels(modelsFs);
  assert.ok(fs.includes('float k = glow * uG211Night.x; g211GrayK = 1.0 - k;'), 'lit window keeps its colour');
  assert.ok(fs.includes('vec3 lamp = vec3(1.0, 0.78, 0.45); g211GrayK = 1.0 - min(1.0, uG211Night.w);'), 'lamp glass keeps its colour');
  assert.ok(fs.indexOf('g211Emit(g211Base') < fs.indexOf('fragColor.rgb = g211Grade(fragColor.rgb)'), 'emit runs before the grade reads g211GrayK');
});

// ---- 雨 R2（g211-gfx-rain）：我們的 GPU 雨接在角色之後那層、一次 draw call；原廠雨在跑／第 4 級／晴天不畫；技能光不把煙當成光 ----
void test('odin-gfx 雨 R2: 雨在角色之後那層畫、每幀一次 draw call；角色腳下那層、原廠 EF_RAIN 在跑、第 4 級、晴天都不畫；效能模式＝L3', () => {
  let vendor = false;
  const r = rig({ io: { hero: () => ({ position: [10, 10, 0] }), vendorWeather: () => vendor } }); r.Ground.init(r.gl, {});
  r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); r.gfx.forceWeather('rain'); r.advance(1500); r.frame(); r.frame(); // 跳過第 0～2 秒那一陣陣風（gustBurst），滴數才是整數倍
  const draws = (before = false) => { const n = r.calls.length; r.frame(); r.EffectManager.render(r.gl, null, null, null, 0, before); return r.calls.slice(n).filter(c => c[0] === 'draw').length; };
  assert.equal(draws(), 1, 'one draw call for all rain (streaks, splashes, droplets)');
  const sw = rainSwell(r.gfx.diagnostics().map, Date.parse('2026-12-09T12:00:00+08:00')); // R4 陣雨：該級 ±25%（遷移：原 1000／438／630 是雨量不漂移時的值）
  assert.ok(sw >= 0.75 && sw <= 1.25 && sw !== 1, `swell ${sw}`);
  assert.equal(r.gfx.diagnostics().rain.drawn, rainDrops(0, sw), 'rain 1 × swell at L0');
  assert.equal(draws(true), 0, 'not in the layer under the characters (MapRenderer.js:390)');
  vendor = true; assert.equal(draws(), 0, 'Legacy RainWeather running: ours off'); assert.equal(r.gfx.diagnostics().rain.drawn, 0);
  vendor = false; assert.equal(draws(), 1);
  r.gfx.forceLevel(LEVEL.LEGACY_SHADOW); draws(); assert.equal(r.gfx.diagnostics().rain.drawn, rainDrops(2, sw), 'level 3 = L2');
  r.gfx.forceLevel(LEVEL.LEGACY); assert.equal(draws(), 0, 'level 4: everything back to Legacy');
  r.gfx.forceLevel(LEVEL.FULL); r.gfx.forceWeather('clear'); assert.equal(draws(), 0, 'no rain'); assert.deepEqual(r.gfx.diagnostics().particles, []);
  r.settings.enabled = false; r.gfx.forceWeather('rain'); assert.equal(draws(), 0, 'setting off');
  r.settings.enabled = true; assert.equal(draws(), 1);
  r.Ground.init(r.gl, {}); assert.equal(r.gfx.diagnostics().rain.grid, null, 'map change: the old roof grid is dropped');
  const low = rig({ performanceMode: true, io: { hero: () => ({ position: [10, 10, 0] }) } }); low.Ground.init(low.gl, {});
  low.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); low.gfx.forceWeather('storm'); low.advance(1500); low.frame(); low.EffectManager.render(low.gl, null, null, null, 0, false);
  assert.equal(low.gfx.diagnostics().rain.drawn, rainDrops(3, 1.6 * sw), 'performance mode: L3 (storm 1.6 × swell)');
});

void test('odin-gfx 雨 R2 順修: 技能光只把疊加混色當光——煙（一般混色）同一筆也畫進「之前」快照（前後相減消掉），疊加的照算；畫完把 drawArrays 還原', () => {
  const fx = { blend: true, dst: 'ONE_MINUS_SRC_ALPHA' };
  const EffectManager = { add() {}, render(g) { if (fx.offscreen) g.bindFramebuffer(g.FRAMEBUFFER, { offscreen: true }); if (fx.blend) g.enable(g.BLEND); else g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, fx.dst); g.drawArrays(g.TRIANGLES, 0, 6); } };
  const r = rig({ io: { EffectManager } }); r.gfx.forceWeather('clear'); r.frame(); r.frame();
  const drawArrays = r.gl.drawArrays;
  const run = () => { r.mods()[0].isActive(); const n = r.calls.length; EffectManager.render(r.gl, null, null, null, 0, false); return { draws: r.calls.slice(n).filter(c => c[0] === 'draw').length, fresh: r.gfx.diagnostics().light.fresh }; };
  EffectManager.add();
  let x = run(); if (!x.fresh) x = run();
  assert.equal(x.draws, 1 + 1 + 1, 'smoke: drawn + drawn again into the before snapshot + the emit pass');
  fx.dst = 'ONE'; x = run(); if (!x.fresh) x = run();
  assert.equal(x.draws, 1 + 1, 'additive glow: drawn once + the emit pass (it is light)');
  fx.blend = false; x = run(); if (!x.fresh) x = run();
  assert.equal(x.draws, 3, 'opaque draw (blend off) is not light either');
  assert.equal(r.gl.drawArrays, drawArrays, 'drawArrays restored after the effect layer');
  x = run(); assert.equal(x.fresh, false); assert.equal(x.draws, 1, 'frames without a snapshot: untouched');
  fx.offscreen = true; x = run(); if (!x.fresh) x = run(); assert.equal(x.draws, 1 + 1, 'an effect drawing into its own offscreen target is left alone'); fx.offscreen = false;
  r.advance(GFX.holdMs + 1); fx.dst = 'ONE_MINUS_SRC_ALPHA'; fx.blend = true; x = run(); x = run(); assert.equal(x.draws, 1, 'light pass off: untouched');
});

void test('odin-gfx 雨 R2: 換圖時 Models.init 的頂點拿去建「頭上最高面」（屋頂、樹冠）；雨聲照玩家音效開關、原廠雨在跑時我們的雨聲關掉（不疊兩套）', () => {
  let vendor = false, ctxs = 0, closed = 0;
  class Ctx { constructor() { ctxs++; this.sampleRate = 100; this.currentTime = 0; this.destination = {}; }
    createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d }; } close() { closed++; }
    createBufferSource() { return this.node(); } createBiquadFilter() { return this.node(); } createGain() { return this.node(); } createOscillator() { return this.node(); }
    node() { return { connect() {}, disconnect() {}, start() {}, stop() {}, frequency: {}, Q: {}, gain: { setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} } }; } }
  const Models = { init() {} }, sound = { play: true, volume: 1 };
  const Altitude = { width: 8, height: 8, getCellHeight: () => 0 };
  const r = rig({ io: { hero: () => ({ position: [3, 3, 0] }), vendorWeather: () => vendor, Models, Altitude, sound, AudioCtx: Ctx } });
  r.Ground.init(r.gl, {});
  const v = (x, up, z) => [x, -up, z, 0, 0, 0, 0, 0, 0];
  Models.init(r.gl, { buffer: new Float32Array([...v(1, 3, 1), ...v(4, 3, 1), ...v(4, 3, 4), ...v(1, 3, 1), ...v(4, 3, 4), ...v(1, 3, 4)]), infos: [] });
  assert.equal(r.gfx.diagnostics().rain.surface.covered, 9, 'roof over cells 1..3 × 1..3');
  r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); r.gfx.forceWeather('rain'); r.frame();
  const fx = () => { r.frame(); r.EffectManager.render(r.gl, null, null, null, 0, false); };
  fx(); fx(); assert.equal(ctxs, 1, 'rain sound on');
  vendor = true; fx(); assert.equal(closed, 1, 'Legacy rain (with its own sound) running: ours closed');
  fx(); assert.equal(ctxs, 1, 'and stays off');
  vendor = false; fx(); fx(); assert.equal(ctxs, 2);
  sound.play = false; fx(); assert.equal(closed, 2, 'player turned sound off');
});

void test('odin-gfx 雷 R3: 下雨時照原廠打雷（spam 雷暴特效 30、帶 Legacy tick、雷聲接上）；原廠 EF_RAIN 在跑、晴天、效能模式（L3）都不打', () => {
  let vendor = false; const spam = [], thunders = [];
  class Ctx { constructor() { this.sampleRate = 100; this.currentTime = 0; this.destination = {}; }
    createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d }; } close() {}
    createBufferSource() { return this.node(); } createBiquadFilter() { return this.node(); } createGain() { return this.node(); } createOscillator() { return this.node(); }
    node() { return { connect() {}, disconnect() {}, start: at => { if (at > 0) thunders.push(at); }, stop() {}, frequency: {}, Q: {}, gain: { setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} } }; } }
  const EffectManager = { add() {}, render() {}, spam: p => spam.push(p) };
  const doc = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) }; // 閃電貼圖的 2D 畫布
  try {
  const Camera = { getLatitude: () => 60, zoom: 325 }; // Legacy 鏡頭拉到最遠（廣角）
  const mk = (performanceMode = false) => { const r = rig({ performanceMode, io: { hero: () => ({ position: [50, 50, 0] }), vendorWeather: () => vendor, EffectManager, Camera, sound: { play: true, volume: 1 }, AudioCtx: Ctx } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T12:00:00+08:00')); return r; };
  const r = mk(), fx = (x = r) => { x.frame(); EffectManager.render(x.gl, null, null, null, 4242, false); };
  r.gfx.forceWeather('rain'); fx(); fx();
  assert.equal(r.gfx.diagnostics().rain.ring, 1.5, 'Camera.zoom 325 (wide): rings ×1.5'); Camera.zoom = 125; fx(); assert.equal(r.gfx.diagnostics().rain.ring, 1, 'default zoom: as r2');
  r.gfx.forceThunder(); fx();
  assert.equal(spam.length, 1, 'forced strike'); assert.equal(spam[0].effectId, 30); assert.equal(spam[0].startTick, 4242, 'Legacy tick from EffectManager.render args[4]');
  assert.equal(thunders.length, 1, 'thunder sound scheduled'); assert.equal(r.gfx.diagnostics().thunder.strikes, 1);
  for (let i = 0; i < 26 * 60; i++) fx(); assert.ok(spam.length >= 2, `rain keeps thundering every 6～25 s: ${spam.length}`);
  vendor = true; const n = spam.length; r.gfx.forceThunder(); for (let i = 0; i < 26 * 60; i++) fx(); assert.equal(spam.length, n, 'Legacy rain running: it thunders itself, ours does not');
  vendor = false; r.gfx.forceWeather('clear'); r.gfx.forceThunder(); for (let i = 0; i < 60; i++) fx(); assert.equal(spam.length, n, 'no rain: no thunder');
  const low = mk(true); low.gfx.forceWeather('storm'); fx(low); low.gfx.forceThunder(); for (let i = 0; i < 26 * 60; i++) fx(low); assert.equal(spam.length, n, 'L3 (performance mode): no thunder');
  } finally { globalThis.document = doc; }
});

// ---- 雨 R4：毛毛雨不打雷、陣雨漂移接到雨、水窪水位與眼睛位置送進地面、煙囪煙外包層接在畫出來的雨量上 ----
void test('odin-gfx 雨 R4: 毛毛雨不打雷（中雨、暴雨照原廠打）；雨量＝該級×陣雨倍率；水窪水位照天氣；地面拿到眼睛位置（modelView 反推）', () => {
  const spam = [], EffectManager = { add() {}, render() {}, spam: p => spam.push(p) };
  const doc = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) };
  try {
    const ms = Date.parse('2026-12-09T12:00:00+08:00');
    const r = rig({ io: { hero: () => ({ position: [50, 50, 0] }), EffectManager } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(ms);
    const fx = () => { r.frame(); EffectManager.render(r.gl, null, null, null, 1, false); };
    const sw = rainSwell(r.gfx.diagnostics().map, ms);
    r.gfx.forceWeather('drizzle'); fx(); fx();
    assert.ok(Math.abs(r.gfx.diagnostics().rain.amount - 0.35 * sw) < 1e-3, `drizzle amount 0.35 × swell ${r.gfx.diagnostics().rain.amount}`);
    assert.equal(r.gfx.diagnostics().puddle, 0, 'drizzle: no puddles'); assert.ok(r.gfx.diagnostics().rain.lite > 0.9, 'drizzle look');
    const u1 = n => r.u1f.filter(([k]) => k === n).at(-1)?.[1], pud = () => r.u4f.filter(([k]) => k === 'uG211Pud').at(-1)?.[1];
    assert.ok(u1('uLite') > 0.9 && u1('uWet') === 0 && pud()[0] === 0, `drizzle: rain shader gets lite ${u1('uLite')} and water level ${u1('uWet')}; ground level ${pud()}`);
    const rg = r.tex.find(a => a[2] === 'RG8'), T = puddleTable(); // 雜訊貼圖：R＝雲、G＝水窪起伏（雨和地面都讀 G）
    assert.ok(rg && T.every((v, i) => rg.at(-1)[2 * i + 1] === v), 'noise texture G channel = puddleTable');
    r.gfx.forceThunder(); for (let i = 0; i < 30 * 60; i++) fx(); assert.equal(spam.length, 0, 'drizzle: no thunder even when forced, none in 30 s');
    r.gfx.forceWeather('rain'); r.gfx.forceThunder(); fx(); assert.equal(spam.length, 1, 'rain: thunder (Legacy schedule)');
    for (let i = 0; i < 26 * 60; i++) fx(); assert.ok(spam.length >= 2, 'rain keeps thundering');
    r.gfx.forceWeather('storm'); const n = spam.length; r.gfx.forceThunder(); fx(); assert.equal(spam.length, n + 1, 'storm: thunder');
    assert.equal(r.gfx.diagnostics().puddle, 1, 'forced storm: full puddles'); assert.equal(r.gfx.diagnostics().rain.lite, 0);
    assert.ok(u1('uLite') === 0 && u1('uWet') === 1 && pud()[0] === 1, `storm: rain splashes and ground see full puddles ${u1('uLite')} ${u1('uWet')} ${pud()}`);
    r.gfx.forceLevel(LEVEL.LEGACY); fx(); assert.equal(pud()[0], 0, 'level 4 (sky off): ground gets no puddles');
    const mv = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1]); r.u3f.length = 0;
    r.Ground.render(r.gl, mv, new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] });
    assert.deepEqual(r.u3f.filter(([k]) => k === 'uG211Eye').at(-1)[1], [-3, -4, -5], 'eye = −Rᵀt');
    const rot = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 2, 0, 0, 1]); r.u3f.length = 0; // 繞 y 轉 90°、平移 (2,0,0)
    r.Ground.render(r.gl, rot, new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] });
    const e = r.u3f.filter(([k]) => k === 'uG211Eye').at(-1)[1]; assert.deepEqual(e.map(v => Math.round(v * 1e6) / 1e6 + 0), [0, 0, 2], `rotated eye ${e}`);
  } finally { globalThis.document = doc; }
});

void test('odin-gfx 雨 R4: 煙囪煙外包層跟著畫出來的雨量（漸變）——下雨變淡、雨停慢慢回原廠；畫面增強關、原廠雨在跑、第 4 級都回原廠；別的特效不動', () => {
  const EM = () => ({ add() {}, render() {}, spam() {} }); // 雷會 spam（暴雨照原廠打雷）
  const emR = EM(), emN = EM();
  const doc = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) }; // 閃電貼圖的 2D 畫布
  try {
  let vendor = false; const SPRITE = '\xb1\xbc\xb6\xd2\xbf\xac\xb1\xe2', seen = [];
  class ThreeDEffect { constructor(name) { Object.assign(this, { spriteName: name, alphaMax: 0.8, poszEnd: 20, posxEnd: 2, red: 1, green: 1, blue: 1 }); } render() { seen.push([this.spriteName, this.alphaMax, this.poszEnd, this.posxEnd, this.red]); } }
  const r = rig({ io: { hero: () => ({ position: [50, 50, 0] }), vendorWeather: () => vendor, ThreeDEffect, smokeSprite: SPRITE, EffectManager: emR } }); r.Ground.init(r.gl, {});
  const ms = Date.parse('2026-12-09T12:00:00+08:00'); r.gfx.forceTime(ms);
  const smoke = new ThreeDEffect(SPRITE), other = new ThreeDEffect('fire'), fx = () => { r.frame(); emR.render(r.gl, null, null, null, 1, false); };
  const draw = () => { seen.length = 0; smoke.render(null, 0); other.render(null, 0); return seen.slice(); };
  r.gfx.forceWeather('clear'); fx(); assert.deepEqual(draw(), [[SPRITE, 0.8, 20, 2, 1], ['fire', 0.8, 20, 2, 1]], 'no rain: Legacy values');
  r.gfx.forceWeather('storm'); for (let i = 0; i < 60 * 8; i++) fx(); // 雨量照 rampRain 每秒 +0.25 漲上去
  const amt = r.gfx.diagnostics().rain.amount, L = smokeLook(amt, 0), [s, o] = draw();
  assert.ok(amt > 1.1, `storm amount ${amt}`);
  assert.deepEqual(s.map(v => (typeof v === 'number' ? +v.toFixed(6) : v)), [SPRITE, +(0.8 * L.alpha).toFixed(6), +(20 * L.rise).toFixed(6), +(2 * L.spread).toFixed(6), 1], 'storm at noon: thinner, lower, wider');
  assert.deepEqual(o, ['fire', 0.8, 20, 2, 1], 'other effects untouched');
  assert.deepEqual([smoke.alphaMax, smoke.poszEnd, smoke.posxEnd], [0.8, 20, 2], 'instance restored');
  r.gfx.forceWeather('clear'); fx(); const a1 = draw()[0][1]; for (let i = 0; i < 120; i++) fx(); const a2 = draw()[0][1];
  assert.ok(a1 < a2 && a2 < 0.8, `rain stops: smoke comes back gradually ${a1} → ${a2}`);
  for (let i = 0; i < 60 * 15; i++) fx(); assert.equal(draw()[0][1], 0.8, 'fully back after the rain ramps out');
  r.gfx.forceWeather('storm'); for (let i = 0; i < 60 * 8; i++) fx(); assert.ok(draw()[0][1] < 0.3, 'storm again');
  r.settings.enabled = false; fx(); assert.equal(draw()[0][1], 0.8, 'setting off: Legacy smoke');
  r.settings.enabled = true; vendor = true; for (let i = 0; i < 60 * 15; i++) fx(); assert.equal(draw()[0][1], 0.8, 'Legacy EF_RAIN running: Legacy smoke');
  vendor = false; for (let i = 0; i < 60; i++) fx(); r.gfx.forceLevel(LEVEL.LEGACY); for (let i = 0; i < 60 * 15; i++) fx(); assert.equal(draw()[0][1], 0.8, 'level 4: Legacy smoke');
  const night = rig({ io: { hero: () => ({ position: [50, 50, 0] }), ThreeDEffect, smokeSprite: SPRITE, EffectManager: emN } }); night.Ground.init(night.gl, {});
  night.gfx.forceTime(Date.parse('2026-12-09T23:30:00+08:00')); night.gfx.forceWeather('rain'); night.frame(); emN.render(night.gl, null, null, null, 1, false); night.frame();
  seen.length = 0; smoke.render(null, 0); assert.ok(seen[0][4] < 0.5, `rainy night: smoke darker, not glowing ${seen[0][4]}`);
  } finally { globalThis.document = doc; }
});

void test('odin-gfx-glsl 雨 R4 水窪: 水位淹過起伏才是水；斜看倒影比俯看亮（Fresnel，真眼睛位置）；下雨才有漣漪、雨停水面靜；夜裡天色暗倒影跟著暗', { timeout: 120000 }, async () => {
  const base = { mode: 5, a: 0.8, bake: [255, 255, 128], c: [0.5, 0.45, 0.4], wet: 1 }, high = [0, 255, 0], mid = [0, 200, 0];
  const ts = Array.from({ length: 40 }, (_, i) => i * 0.083);
  const cases = [
    { ...base, noise: high, pud: [0, 0, 0, 0] }, // 0 水位 0：沒有水窪（只有濕）
    { ...base, noise: mid, pud: [0.2, 0, 0, 0] }, // 1 水位 0.2、起伏 0.78：還淹不到
    { ...base, noise: high, pud: [0.2, 0, 0, 0] }, // 2 水位 0.2、起伏 1：高處先積水
    { ...base, noise: high, pud: [1, 0, 0, 0] }, // 3 滿水位、俯看
    { ...base, noise: high, pud: [1, 0, 0, 0], eye: [60, -3, 0.5] }, // 4 滿水位、很斜地看
    { ...base, noise: high, pud: [1, 0, 0, 0], sky: [0.02, 0.03, 0.06] }, // 5 夜（天空光很暗）
    ...ts.map(t => ({ ...base, noise: high, pud: [1, 1, t, 0], pos: [0.1 + (t * 7.3) % 3, 0, 0.2 + (t * 3.1) % 3] })), // 6～45 下雨：漣漪（各點不同位置）
    ...ts.map(t => ({ ...base, noise: high, pud: [1, 0, t, 0], pos: [0.1 + (t * 7.3) % 3, 0, 0.2 + (t * 3.1) % 3] })), // 46～85 同樣位置、雨停
  ];
  const out = await runShade(cases), Y = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], same = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 1 / 255);
  assert.ok(same(out[1], out[0]), `level 0.2 does not reach bump 0.78 ${out[1]} vs ${out[0]}`);
  assert.ok(!same(out[2], out[0]), `level 0.2 floods the highest bumps ${out[2]}`);
  assert.ok(out[3][2] / out[3][0] > out[0][2] / out[0][0] + 0.05, `puddle mirrors the (blue-grey) sky ${out[3]} vs ${out[0]}`);
  assert.ok(Y(out[4]) > Y(out[3]) + 0.05, `grazing view reflects more (Fresnel) ${out[4]} vs ${out[3]}`);
  assert.ok(Y(out[5]) < Y(out[3]) - 0.05, `night sky: dim reflection ${out[5]} vs ${out[3]}`);
  const rain = out.slice(6, 46), calm = out.slice(46, 86);
  assert.ok(calm.every(c => same(c, calm[0])), 'no rain: still water (same colour everywhere, any time)');
  const lit = rain.filter(c => Y(c) > Y(calm[0]) + 0.02).length;
  assert.ok(lit >= 3 && lit <= 30, `rain: ripple rings here and there, not everywhere (${lit}/40)`);
  assert.ok(rain.every(c => Y(c) >= Y(calm[0]) - 1 / 255), 'ripples only add light');
});
