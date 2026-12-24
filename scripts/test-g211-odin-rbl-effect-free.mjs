// G8L-211 mem-growth：原廠特效（vendor/rbl ThreeDEffect／TwoDEffect／Cylinder…）每個實例在 init 用 WebGL.texture 建自己的貼圖，free 不刪；
// 狩獵與地圖環境特效每播一次漏一張（正式機 prt_fild08 自動狩獵約 +145 張／分，REPORT.md）。odin-rbl-effect-free.mjs 外包 free 刪掉。
// 在真的 WebGL2（無頭 Chromium）裡用原廠類別本身跑：同一批特效播 N 次（init → 載好 → free），存活貼圖數要回到原水位；
// 對照組不包，數字證明原廠會漏 N 張；WebGL.createShaderProgram 每連結一次留 2 個 shader，同樣要回水位。另外守：共用貼圖列（sharedTexture）、精靈幀貼圖不被誤刪；還在載就被 free 的，載好時就刪。
// phone-std A3：同一個檔的實例共用一張貼圖（odin-rbl-textures.mjs shareTextures）：同時幾個都只有一張、最後一個放掉才刪、鋪法不同的分開、中途上傳不動到別人的綁定、換圖後從頭來；故意改壞都要紅。
// 檔案載入（Client.loadFile）換成回一張 2×2 TGA（Texture.load 的 TGA 路徑），其餘全是原廠碼。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { leakProbe } from './lib/leak-probe.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const N = 20, FX = readdirSync(join(DASH, 'vendor/rbl/Renderer/Effects')).filter(f => f.endsWith('.js') && !f.endsWith('.raw.js'));
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const wrap = new URLSearchParams(location.search).get('wrap') === '1';
  const N = ${N};
  const [{ default: Client }, { default: ThreeDEffect }, { default: TwoDEffect }, { default: Cylinder }] = await Promise.all(['/vendor/rbl/Core/Client.js',
    '/vendor/rbl/Renderer/Effects/ThreeDEffect.js', '/vendor/rbl/Renderer/Effects/TwoDEffect.js', '/vendor/rbl/Renderer/Effects/Cylinder.js'].map(u => import(u)));
  const ours = await import('/odin-rbl-effect-free.mjs'); if (wrap) ours.installEffectFree(); // 舞台 boot 呼叫的同一個
  const gl = document.createElement('canvas').getContext('webgl2'); if (wrap) ours.keepPrograms(gl); // 舞台 boot 一樣：環境建好就裝
  const L = window.__leak.live, live = { get tex() { return L.tex || 0; }, get buf() { return L.buf || 0; } }; // scripts/lib/leak-probe.mjs（共用攔截）
  const tga = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 32, 8, ...new Array(16).fill(200)]).buffer;
  let pending = 0; const loads = [];
  Client.loadFile = (name, onload) => { pending++; loads.push(() => { pending--; onload(tga.slice(0)); }); };
  const flush = async () => { while (loads.length) loads.shift()(); await new Promise(r => setTimeout(r, 0)); };
  const Inst = () => ({ position: [0, 0, 0], otherPosition: [0, 0, 0], startTick: 0, endTick: 1000, duration: 1000 }), Init = { ownerAID: 1 };
  const make = {
    '3D file': () => new ThreeDEffect({ type: '3D', file: 'effect/x.tga', duration: 1000 }, Inst(), Init),
    '3D fileList': () => new ThreeDEffect({ type: '3D', fileList: ['a.tga', 'b.tga', 'c.tga'], duration: 1000 }, Inst(), Init),
    '2D': () => new TwoDEffect({ type: '2D', file: 'effect/x.tga', duration: 1000 }, Inst(), Init),
    'Cylinder': () => new Cylinder({ type: 'CYLINDER', textureName: 'x', duration: 1000, totalCircleSides: 8, circleSides: 8, repeatTextureX: 1, topSize: 1, bottomSize: 1, height: 1 }, Inst(), Init),
  };
  const out = { wrap, rows: {} };
  for (const [label, mk] of Object.entries(make)) {
    const base = { ...live };
    for (let i = 0; i < N; i++) { const e = mk(); e.init(gl); await flush(); e.free(gl); }
    const played = { tex: live.tex - base.tex, buf: live.buf - base.buf };
    // 還在載就被 free（怪死了、換圖）：回呼之後才回來
    const b2 = { ...live };
    for (let i = 0; i < N; i++) { const e = mk(); e.init(gl); e.free(gl); await flush(); }
    out.rows[label] = { played, early: { tex: live.tex - b2.tex, buf: live.buf - b2.buf } };
  }
  // 共用貼圖列（原廠 EndureEffect 那種）：兩個實例共用一張，先結束的那個不能刪到別人的
  { const row = { type: '3D', file: 'effect/shared.tga', sharedTexture: true, duration: 1000 };
    const a = new ThreeDEffect(row, Inst(), Init), b = new ThreeDEffect(row, Inst(), Init); a.init(gl); b.init(gl); await flush();
    a.free(gl); out.sharedAlive = gl.isTexture(b.texture); b.free(gl); }
  // 精靈幀貼圖（MemoryManager 的）不是這個特效的
  { const spr = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, spr); const e = new ThreeDEffect({ type: '3D', spriteName: 'x', duration: 1000 }, Inst(), Init); e.init(gl); await flush();
    e.spriteRessource = { frames: [{ texture: spr }] }; e.texture = spr; e.free(gl); out.spriteAlive = gl.isTexture(spr); }
  // 程式：建了再刪（後製通道、特效類別重編），shader 也要跟著走；刪了 shader 的程式照樣畫得出來
  { const { default: WebGL } = await import('/vendor/rbl/Utils/WebGL.js'); const sh0 = L.sh || 0;
    const VS = '#version 300 es\\nin vec2 aPosition;\\nvoid main(){gl_Position=vec4(aPosition,0.0,1.0);}', FS = '#version 300 es\\nprecision mediump float;\\nout vec4 o;\\nvoid main(){o=vec4(1.0,0.0,0.0,1.0);}';
    for (let i = 0; i < N; i++) gl.deleteProgram(WebGL.createShaderProgram(gl, VS, FS));
    const p = WebGL.createShaderProgram(gl, VS, FS); out.shaders = (L.sh || 0) - sh0;
    gl.canvas.width = gl.canvas.height = 4; gl.viewport(0, 0, 4, 4); gl.useProgram(p); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, 3); const px = new Uint8Array(4); gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.drawn = [...px]; }
  if (wrap) { // 共用：這一段同一個檔名回同一份內容（同 MemoryManager）
    const { texturesReset } = await import('/odin-rbl-textures.mjs'), files = new Map(), own = Client.loadFile, S = out.share = {}, base = live.tex, now = () => live.tex - base;
    const fileOf = name => files.get(name) ?? files.set(name, new Uint8Array([...new Uint8Array(tga).slice(0, 18), ...new Array(16).fill(0).map((_, i) => (i % 4 === 3 ? 255 : (name.length * 31 + name.charCodeAt(name.length - 5) * 7 + i * 13) % 256))]).buffer).get(name);
    let hold = false; const later = []; Client.loadFile = (name, onload) => { const go = () => onload(fileOf(name)); if (hold) later.push(go); else go(); };
    const list = files => new ThreeDEffect({ type: '3D', fileList: files, duration: 1000 }, Inst(), Init), tube = n => new Cylinder({ type: 'CYLINDER', textureName: 'tube', duration: 1000, totalCircleSides: 8, circleSides: 8, repeatTextureX: n, topSize: 1, bottomSize: 1, height: 1 }, Inst(), Init);
    { const all = Array.from({ length: 30 }, () => list(['a.tga', 'b.tga', 'c.tga'])); all.forEach(e => e.init(gl)); S.crowd = now(); S.same = all.every(e => e.textureList[1] === all[0].textureList[1] && e.ready); const t = all[0].textureList[1]; all.slice(0, 29).forEach(e => e.free(gl)); S.still = [now(), gl.isTexture(t)];
      const px = new Uint8Array(16), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.readPixels(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); S.pixels = new Set(px).size > 4; all[29].free(gl); S.crowdGone = now(); }
    { const e = list(['a.tga', 'b.tga', 'a.tga']), two = list(['a.tga', 'd.tga']); e.init(gl); two.init(gl); S.twice = now(); e.free(gl); S.twiceLeft = [now(), gl.isTexture(two.textureList[0])]; two.free(gl); S.twiceGone = now(); }
    { const a = tube(1), b = tube(1), c = tube(3), d = tube(4); [a, b, c, d].forEach(e => e.init(gl)); S.tubes = [now(), a.texture === b.texture, c.texture === d.texture, a.texture === c.texture]; [a, b, c, d].forEach(e => e.free(gl)); S.tubesGone = now(); }
    { const a = list(['a.tga', 'b.tga']), b = list(['a.tga', 'b.tga']); hold = true; a.init(gl); b.init(gl); a.free(gl); hold = false; later.splice(0).forEach(go => go()); S.early = [now(), gl.isTexture(b.textureList[0]), b.ready]; b.free(gl); S.earlyGone = now(); }
    { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); const e = list(['new.tga']); e.init(gl); S.bound = gl.getParameter(gl.TEXTURE_BINDING_2D) === t; e.free(gl); gl.deleteTexture(t); }
    { const a = list(['a.tga']); a.init(gl); texturesReset(); const b = list(['a.tga']); b.init(gl); S.reset = [now(), a.textureList[0] !== b.textureList[0]]; a.free(gl); S.resetLeft = [now(), gl.isTexture(b.textureList[0])]; b.free(gl); S.resetGone = now(); }
    { const row = { type: '3D', file: 'effect/both.tga', sharedTexture: true, duration: 1000 }, a = new ThreeDEffect(row, Inst(), Init), b = new ThreeDEffect({ type: '3D', file: 'effect/both.tga', duration: 1000 }, Inst(), Init); files.set('data/texture/effect/both.tga', fileOf('both.tga')); a.init(gl); b.init(gl); a.free(gl); S.legacyShared = gl.isTexture(b.texture); b.free(gl); S.legacyGone = now(); }
    Client.loadFile = own; }
  // FPS-1：每個特效類別（Effects/ 目錄每個有 static init 的）的程式什麼時候編。warm＝logo 期間（odin-rbl-stage.mjs boot），之後 [第一個實例要畫, 演完放掉之後又來]
  { const effects = [], m = new Float32Array(16), fog = { use: false, exist: false, near: 0, far: 1, color: [1, 1, 1] };
    for (const f of ${JSON.stringify(FX)}) { const C = (await import('/vendor/rbl/Renderer/Effects/' + f)).default; if (typeof C?.init === 'function' && typeof C.prototype?.render === 'function') effects.push([f, C]); }
    let compiled = 0; const compile = gl.compileShader, count = fn => { const n = compiled; fn(); return compiled - n; }; gl.compileShader = shader => { compiled++; compile.call(gl, shader); };
    const flags = () => effects.map(([, C]) => String([C.ready, C.needInit, Object.hasOwn(C, 'renderBeforeEntities') ? C.renderBeforeEntities : null])), idle = [], warm = () => { const slices = [count(() => ours.warmEffects(gl, run => idle.push(run)))]; while (idle.length) slices.push(count(idle.shift())); return slices; };
    if (wrap) {
      const was = flags(), tex = live.tex; out.slices = warm(); const now = flags(); out.touched = effects.filter((_, i) => now[i] !== was[i]).map(([f]) => f); out.warmed = { textures: live.tex - tex, files: loads.length };
      const LockOn = effects.find(([f]) => f === 'LockOnTarget.js')[1]; LockOn.init(gl); warm(); await flush(); LockOn.beforeRender(gl, m, m, fog, 0); out.inUse = LockOn.ready; LockOn.free(gl); // 閒置時段剛好碰上正在用的類別（它的貼圖還在載）：不能把它的程式弄掉
    }
    out.compiles = Object.fromEntries(effects.map(([f, C]) => { const play = () => count(() => { C.init(gl); C.free?.(gl); }); return [f, [play(), play()]]; })); await flush(); }
  out.pending = pending;
  window.__out = out;
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

// FPS-4 b：技能光「有沒有會發光的特效活著」看 odin-gfx-light.mjs glows()。原廠特效表每一個 id、技能表每一種時機都真的播一次（正式路徑 EffectManager：init → render → free），記下誰真的用疊加混色畫了東西
const GLOW = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const V = '/vendor/rbl/', load = p => import(V + p).then(m => m.default), out = { ids: 0, played: 0, dull: 0, lit: 0, wrong: {}, dullKinds: {}, errors: {} };
  await import('/odin-rbl-stage.mjs'); // 先匯入舞台：原廠模組的載入順序和正式一樣，也裝上它的「重複特效」防護（沒裝時，原廠會在同一格無限複製一個檔案載不到的特效）
  const [EffectManager, Renderer, Session, Entity, EntityManager, Client, EffectTable, SkillEffect, glMatrix, SpriteRenderer, Altitude, WebGL] = await Promise.all(['Renderer/EffectManager.js', 'Renderer/Renderer.js', 'Engine/SessionStorage.js', 'Renderer/Entity/Entity.js', 'Renderer/EntityManager.js', 'Core/Client.js', 'DB/Effects/EffectTable.js', 'DB/Skills/SkillEffect.js', 'Utils/gl-matrix.js', 'Renderer/SpriteRenderer.js', 'Renderer/Map/Altitude.js', 'Utils/WebGL.js'].map(load));
  const { glows } = await import('/odin-gfx-light.mjs'), gl = document.createElement('canvas').getContext('webgl2', { alpha: false }); gl.canvas.width = gl.canvas.height = 32; gl.viewport(0, 0, 32, 32);
  Renderer.getContext = () => gl; Renderer.gl = gl; EffectManager.init(gl); SpriteRenderer.init(gl); gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
  const tga = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 32, 8, ...new Array(16).fill(200)]).buffer, loads = [];
  Client.loadFile = (name, ok, no) => loads.push(() => (/\\.(tga|bmp|jpg|png)$/i.test(String(name)) ? ok?.(tga.slice(0)) : no?.())); const flush = async () => { for (let k = 0; k < 3; k++) { while (loads.length) try { loads.shift()(); } catch (e) { out.errors['load ' + String(e).slice(0, 60)] = 1; } await new Promise(r => setTimeout(r, 0)); } };
  Altitude.init({ width: 200, height: 200, cells: new Float32Array(200 * 200 * 5) }); Session.AID = Session.GID = 10; Session.Entity = new Entity(); Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 0], speed: 150, clevel: 1 }); Session.Entity.Summon1 = 1; EntityManager.add(Session.Entity);
  // 誰在畫、當下是不是疊加（目的因子 ONE）
  let who = null, additive = false, blending = true; const known = new WeakSet(), burned = new Set(), all = new Set(), add = EffectManager.add, blend = gl.blendFunc, separate = gl.blendFuncSeparate;
  gl.blendFunc = (s, d) => { additive = d === gl.ONE; blend.call(gl, s, d); }; gl.blendFuncSeparate = (s, d, a, b) => { additive = d === gl.ONE; separate.call(gl, s, d, a, b); };
  for (const [k, v] of [['enable', true], ['disable', false]]) { const f = gl[k]; gl[k] = c => { if (c === gl.BLEND) blending = v; f.call(gl, c); }; }
  for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) gl[k] = () => { if (who && additive && blending) burned.add(who); }; // 只看誰在什麼混色下送了筆，不真的畫（軟體顯示卡畫幾十萬筆要好幾分鐘）
  EffectManager.add = function (e, ...rest) { all.add(e); const P = e.constructor.prototype, render = P.render; if (Object.hasOwn(P, 'render') && !known.has(P)) { known.add(P); P.render = function (...a) { const was = who; who ??= this; try { return render.apply(this, a); } catch (error) { out.errors[this.constructor.name] ??= String(error).slice(0, 80); this.needCleanUp = true; } finally { who = was; } }; } return add.call(this, e, ...rest); };
  const ids = Object.keys(EffectTable).map(k => (/^\\d+$/.test(k) ? Number(k) : k)), skills = Object.keys(SkillEffect).map(Number).filter(Number.isFinite), mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(), fog = { use: false, exist: false, near: 0, far: 1, color: [1, 1, 1] }; let tick = Date.now(); out.ids = ids.length;
  const quiet = fn => { try { fn(); } catch (e) { out.errors['spam ' + String(e).slice(0, 60)] ??= 1; } }, frames = async n => { for (let i = 0; i < n; i++) { tick += 100; Renderer.tick = tick; for (const before of [true, false]) quiet(() => EffectManager.render(gl, mv, pr, fog, tick, before)); if (i % 5 === 0) await flush(); } };
  for (let at = 0; at < ids.length; at += 120) { for (const id of ids.slice(at, at + 120)) quiet(() => EffectManager.spam({ effectId: id, ownerAID: 10, otherAID: 10, position: [100, 100, 0], otherPosition: [102, 100, 0], startTick: tick })); await flush(); await frames(40); quiet(() => EffectManager.free(gl)); }
  for (let at = 0; at < skills.length; at += 80) { for (const sk of skills.slice(at, at + 80)) for (const fn of [() => EffectManager.spamSkillCast(sk, 10, tick, 10, 1000), () => EffectManager.spamSkill(sk, 10, [101, 100, 0], tick, 10, 1), () => EffectManager.spamSkillHit(sk, 10, tick, 10), () => EffectManager.spamSkillDamage(sk, 10, tick, 10)]) quiet(fn); await flush(); await frames(30); quiet(() => EffectManager.free(gl)); }
  for (const e of all) { const k = e.constructor.name; out.played++; if (burned.has(e)) out.lit++; if (!glows(e)) { out.dull++; out.dullKinds[k] = (out.dullKinds[k] ?? 0) + 1; if (burned.has(e)) out.wrong[k] = (out.wrong[k] ?? 0) + 1; } }
  window.__out = out;
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

let server, browser, mutate = null; // mutate：[檔, 原文, 換成]
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/' || path === '/glow') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(path === '/' ? PAGE : GLOW); return; }
    const file = normalize(join(DASH, path.slice(1)));
    if (!file.startsWith(normalize(DASH))) { res.writeHead(403); res.end(); return; }
    try { let body = readFileSync(file); if (mutate && path === mutate[0]) { const text = String(body); assert.equal(text.split(mutate[1]).length, 2, `錨點要剛好一處：${mutate[1]}`); body = text.replace(mutate[1], () => mutate[2]); } res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true });
}, { timeout: 120000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(wrap) {
  const page = await browser.newPage();
  try {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(leakProbe);
    await page.goto(`http://127.0.0.1:${server.address().port}/?wrap=${wrap ? 1 : 0}`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'no page error');
    assert.equal(out.pending, 0, 'every load came back');
    return out;
  } finally { await page.close(); }
}

const WANT_LEAK = { '3D file': { tex: N, buf: 0 }, '3D fileList': { tex: 3 * N, buf: 0 }, '2D': { tex: N, buf: 0 }, 'Cylinder': { tex: N, buf: N } };

test('Legacy as it is: every effect played leaves its own texture (and a cylinder its buffer) behind', { timeout: 120000 }, async () => {
  const out = await run(false);
  for (const [label, want] of Object.entries(WANT_LEAK)) assert.deepEqual(out.rows[label].played, want, label);
  assert.equal(out.shaders, 2 * (N + 1), 'Legacy keeps both shaders of every program it links');
  assert.deepEqual(out.drawn, [255, 0, 0, 255]);
  assert.ok(Object.keys(out.compiles).length > 25 && Object.values(out.compiles).every(([first, again]) => again === first), `Legacy compiles again every time a kind comes back: ${JSON.stringify(out.compiles)}`);
});

test(`wrapped: after ${N} plays of each effect the live texture and buffer count is back where it was`, { timeout: 120000 }, async () => {
  const out = await run(true);
  for (const label of Object.keys(WANT_LEAK)) {
    assert.deepEqual(out.rows[label].played, { tex: 0, buf: 0 }, `${label}: played and freed`);
    assert.deepEqual(out.rows[label].early, { tex: 0, buf: 0 }, `${label}: freed while its texture was loading`);
  }
  assert.equal(out.sharedAlive, true, 'a shared texture another instance still uses is not deleted');
  assert.equal(out.spriteAlive, true, 'a sprite frame texture (MemoryManager) is not deleted');
  assert.equal(out.shaders, 0, `${N} programs made and deleted, and the live one, leave no shader behind`);
  assert.deepEqual(out.drawn, [255, 0, 0, 255], 'a program whose shaders were deleted after linking still draws');
  shareRules(out.share);
  // FPS-1（使用者 12/23：忽然卡）
  const late = Object.entries(out.compiles).filter(([, n]) => n[0] || n[1]);
  assert.deepEqual(late, [['WaterfallEffect.js', [4, 0]]], '技能特效第一次出現、停打之後再出現都不編；瀑布載圖時編一次，之後也不再編');
  assert.ok(out.slices.length > 20 && out.slices.every(n => n <= 2), `一個閒置時段最多編一類：${out.slices}`);
  assert.deepEqual(out.touched, ['BezierArcThrow.js', 'StrEffect.js'], '先編不改類別的狀態（載貼圖的時機、畫在前面還是腳下）；StrEffect 照原廠 init 好放著'); assert.deepEqual(out.warmed, { textures: 0, files: 0 });
  assert.equal(out.inUse, true, '正在用的類別不受影響');
});

test('FPS-4 b：原廠特效表與技能表每一個都播一次，真的用疊加混色畫過的，一定被判成「會發光」；判成不會的只有這幾類', { timeout: 300000 }, async () => {
  const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/glow`); const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 280000 })).jsonValue(), brief = JSON.stringify(out);
    assert.equal(out.error, undefined, out.error); assert.deepEqual(errors, []); assert.deepEqual(out.wrong, {}, `少光：${brief}`);
    assert.ok(out.ids > 1300 && out.played > 3000 && out.lit > 300 && out.dull > 500, `真的有播、兩種都很多（不是全部都說會發光）：${brief}`);
    assert.deepEqual(Object.keys(out.dullKinds).filter(k => !['ThreeDEffect', 'TwoDEffect', 'Cylinder', 'QuadHorn', 'EffectPrim'].includes(k)), [], brief); console.log(brief);
  } finally { await page.close(); }
});

function shareRules(s) {
  assert.deepEqual([s.crowd, s.same, s.still, s.pixels, s.crowdGone], [3, true, [3, true], true, 0], '30 個實例、3 個檔：只有 3 張；剩最後一個還在用就不刪，內容對；都放掉才刪');
  assert.deepEqual([s.twice, s.twiceLeft, s.twiceGone], [3, [2, true], 0], '同一個檔列兩次：放兩次；別人還在用的那張留著');
  assert.deepEqual([s.tubes, s.tubesGone], [[2, true, true, false], 0], '圓柱：重複鋪的和不重複鋪的各一張（鋪法是貼圖自己的參數）');
  assert.deepEqual([s.early, s.earlyGone], [[2, true, true], 0], '還在載就放掉的那個要扣掉，另一個照用');
  assert.equal(s.bound, true, '畫到一半有別的特效上傳：原本綁著的還在');
  assert.deepEqual([s.reset, s.resetLeft, s.resetGone], [[2, true], [1, true], 0], '換圖（換新 WebGL 環境）之後另建，舊的照數放掉');
  assert.deepEqual([s.legacyShared, s.legacyGone], [true, 0], '原廠自己共用的那幾列各管各的');
}
const TEX = '/odin-rbl-textures.mjs', FREE = '/odin-rbl-effect-free.mjs';
for (const [name, ...change] of [
  ['不共用', TEX, 'if (of[kind]) {', 'if (false) {'], ['有人放就刪', TEX, 'if (e && --e.users > 0) return;', 'if (e && --e.users < 0) return;'], ['沒數人數', TEX, 'of[kind].users++;', ''],
  ['上傳完沒綁回去', TEX, 'gl.bindTexture(gl.TEXTURE_2D, was);', ''], ['換圖不從頭來', TEX, 'pending.clear(); shared = new WeakMap();', 'pending.clear();'], ['不分鋪法', FREE, "this.repeatTextureX > 1 ? 'repeat' : 'clamp'", "'clamp'"],
  ['列兩次只放一次', FREE, 'this.textureList.filter(Boolean) : [];', '[...new Set(this.textureList.filter(Boolean))] : [];'], ['原廠共用的也算進來', FREE, 'if (this.sharedTexture) return init.apply(this, args);', ''],
  ['晚到的清單沒扣', FREE, "if (t && typeof t === 'object') releaseTexture(gl, t); else list[key] = t;", 'list[key] = t;'],
]) test(`變異 ${name} 必須紅`, { timeout: 120000 }, async () => { mutate = change; try { const out = await run(true).catch(error => { assert.doesNotMatch(String(error), /錨點/); return null; }); if (out) assert.throws(() => shareRules(out.share), assert.AssertionError, `${name} 沒被抓到`); } finally { mutate = null; } });
