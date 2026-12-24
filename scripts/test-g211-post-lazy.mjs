/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 mem-budget C：後製兩張全螢幕緩衝用到才建（odin-rbl-post-lazy.mjs）。真 Chromium WebGL2＋真 vendor PostProcess：
// 情境表 0～3 個效果在跑，各畫數幀，和不裝的 Legacy 比：畫面逐像素相同；存活緩衝 0／1／2／2（Legacy 一律 2）；
// 效果從 2 個降到 1 個後 IDLE_FRAMES 幀放掉一張、再要時重建且畫面仍對；clean 時不為了刪而建；改尺寸時模組自己的 createFbo（Bloom.js:140）照舊。
// phone-std 8c（C3）：手機的畫布沒有深度、不留拷貝（odin-rbl-context.mjs）。同一串幀（含要靠深度才對的遮擋）和 Legacy 在有深度的畫布上逐像素相同；
// 全部只有一份深度，位元數照原本（有效果 16、沒有效果 24），FPS-4 b 起只往上換、不來回重配；主畫面之前多跑的子畫面（odin-hunt-stage.mjs second）拿得到同一張、有深度。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { IDLE_FRAMES } from '../ops/ro-stack/dashboard/odin-rbl-post-lazy.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TIMEOUT = { timeout: 120000 };
export const STEPS = [[0, 0], [1, 1], [2, 2], [3, 2], [1, 2], ['idle', 1], [2, 2], [0, 2], ['idle', 0]]; // [效果數, 裝了之後的存活緩衝數]
const D16 = 0x81A5, D24 = 0x81A6; // DEPTH_COMPONENT16、24
export const PHONE = [[1, D24], [1, D24], [2, D24], [2, D24], [2, D24], [1, D24], [2, D24], [2, D24], [1, D24]]; // 同上，手機畫布：[存活緩衝數, 唯一那份深度的格式]。FPS-4 b（12/23）：第 0 步沒有效果換成 24 之後就留著（以前一有效果又換回 16，每次重配整張深度）

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const lazyOn = new URL(location.href).searchParams.get('lazy') === '1', phone = new URL(location.href).searchParams.get('phone') === '1';
  const [{ default: PostProcess }, { default: WebGL }, lazy] = await Promise.all(['/vendor/rbl/Renderer/Effects/PostProcess.js', '/vendor/rbl/Utils/WebGL.js', '/odin-rbl-post-lazy.mjs'].map(u => import(u)));
  const made = [], make = PostProcess.createFramebuffer; PostProcess.createFramebuffer = function (...a) { const real = make.apply(this, a); made.push(real); return real; }; // 真的緩衝（池子裡那幾張）
  const state = lazyOn ? lazy.installLazyPost({ PostProcess, keep: () => window.keep === true }) : null;
  const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 64 });
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: !phone, preserveDrawingBuffer: !phone }); // alpha：同 Utils/WebGL.js 的預設
  // 存活的深度緩衝與格式；sized：（重）配了幾次
  const depths = new Map(); let rb = null, sized = 0; const own = k => gl[k].bind(gl), bindRb = own('bindRenderbuffer'), storage = own('renderbufferStorage'), delRb = own('deleteRenderbuffer');
  gl.bindRenderbuffer = (t, b) => { rb = b; bindRb(t, b); }; gl.renderbufferStorage = (t, f, w, h) => { sized++; depths.set(rb, f); storage(t, f, w, h); }; gl.deleteRenderbuffer = b => { depths.delete(b); delRb(b); };
  // 存活的後製顏色貼圖：PostProcess.createFramebuffer 建的 RGB 貼圖
  const live = new Set(), mk = gl.createTexture.bind(gl), del = gl.deleteTexture.bind(gl);
  gl.createTexture = () => { const t = mk(); live.add(t); return t; }; gl.deleteTexture = t => { live.delete(t); return del(t); };
  const fbos = () => { let n = 0; for (const t of live) { gl.bindTexture(gl.TEXTURE_2D, t); n += gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER) === gl.LINEAR ? 1 : 0; } return n; };
  const VS = '#version 300 es\\nin vec2 aPosition; out vec2 uv; void main(){ uv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }';
  const FS = '#version 300 es\\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec3 uK; void main(){ vec3 c = texture(uTex, uv).rgb; o = vec4(c.gbr * uK + vec3(uv, 0.0) * 0.1, 1.0); }';
  const prog = WebGL.createShaderProgram(gl, VS, FS), quad = gl.createBuffer();
  live.clear(); // 只算後製的
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  // 靠深度才對的遮擋：近的先畫、遠的後畫，重疊處要是近的那塊的顏色
  const solid = WebGL.createShaderProgram(gl, '#version 300 es\\nin vec3 aPosition; void main(){ gl_Position = vec4(aPosition, 1.0); }', '#version 300 es\\nprecision highp float; out vec4 o; uniform vec3 uC; void main(){ o = vec4(uC, 1.0); }'), slab = gl.createBuffer();
  const overlap = f => { gl.enable(gl.DEPTH_TEST); gl.useProgram(solid); gl.bindBuffer(gl.ARRAY_BUFFER, slab); gl.enableVertexAttribArray(solid.attribute.aPosition);
    for (const [x, z, c] of [[-0.5, -0.5, [0.8, 0.2, 0.4]], [-0.1 + (f % 5) * 0.02, 0.5, [0.1, 0.4, 0.9]]]) { gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x, -0.6, z, x + 0.7, -0.6, z, x, 0.2, z, x + 0.7, 0.2, z]), gl.STREAM_DRAW);
      gl.vertexAttribPointer(solid.attribute.aPosition, 3, gl.FLOAT, false, 0, 0); gl.uniform3f(solid.uniform.uC, ...c); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.disable(gl.DEPTH_TEST); };
  let count = 0;
  const enroll = () => { for (let k = 0; k < 3; k++) PostProcess.register(effect(k), gl); };
  const effect = k => ({ program: prog, isActive: () => k < count, init() {}, clean() {},
    render(g, input, target) { PostProcess.beforeRenderPass(g, target); g.useProgram(prog); g.bindTexture(g.TEXTURE_2D, input);
      g.uniform1i(prog.uniform.uTex, 0); g.uniform3f(prog.uniform.uK, 0.9 - k * 0.2, 0.7 + k * 0.1, 1.0);
      g.bindBuffer(g.ARRAY_BUFFER, quad); g.enableVertexAttribArray(prog.attribute.aPosition); g.vertexAttribPointer(prog.attribute.aPosition, 2, g.FLOAT, false, 0, 0);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4); PostProcess.afterRenderPass(g); } });
  enroll();
  let f = 0;
  const aside = () => { // 主畫面之前多跑的那一次（odin-hunt-stage.mjs second）：畫在 scene() 給的那張
    const to = state.scene(gl); if (!to) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(0, 0, 96, 64); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); overlap(0); // 清屏色不動：下一幀的背景要和對照組一樣
    const px = new Uint8Array(4); gl.readPixels(50, 20, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
  const frame = () => { f++; if (phone) out.aside = aside(); PostProcess.prepare(gl); gl.enable(gl.SCISSOR_TEST); gl.scissor(10 + (f % 7), 8, 40, 30); gl.clearColor(0.2, 0.5 + (f % 3) * 0.1, 0.8, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); overlap(f); PostProcess.render(gl);
    const px = new Uint8Array(96 * 64 * 4); gl.readPixels(0, 0, 96, 64, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
  out.scene = state && !phone ? state.scene(gl) : 'n/a';
  out.steps = [];
  for (const [n] of ${JSON.stringify(STEPS)}) {
    let shots = [];
    if (n === 'idle') { for (let i = 0; i < ${IDLE_FRAMES} + 2; i++) frame(); shots.push(frame()); }
    else { count = n; for (let i = 0; i < 4; i++) shots.push(frame()); }
    out.steps.push({ n, fbos: fbos(), shots, depths: [...depths.values()] });
  }
  if (phone) { // 換一張圖（池子放掉，從 16 重新開始）。畫質平衡器收掉最後一層後製、再放回來：深度都不重配；沒在收了、又沒有效果才換成 24，之後不管怎麼開開關關都不再重配
    count = 1; frame(); PostProcess.clean(gl); enroll(); frame(); frame(); let from = sized; /* 先有一格「有效果的」：子畫面在 prepare 之前就借，看的是上一格有沒有效果 */ window.keep = true; count = 0; for (let i = 0; i < 3; i++) frame(); const held = [sized - from, ...depths.values()], first = PostProcess.depthFormat(made.findLast(m => m.rbo && gl.isRenderbuffer(m.rbo)).framebuffer); count = 1; frame(); frame(); const back = sized - from; window.keep = false; frame(); const calm = sized - from; count = 0; frame(); const after = [...depths.values()]; count = 2; frame(); const up = sized; /* 第二張緩衝先建好（建的時候原廠會順手配一份深度，馬上刪掉） */ for (const n of [1, 0, 2, 0, 1, 1, 0]) { count = n; frame(); } out.keep = { held, back, calm, after, flips: sized - up, first };
    const real = made.findLast(m => m.rbo && gl.isRenderbuffer(m.rbo)), rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 96, 64); gl.bindFramebuffer(gl.FRAMEBUFFER, real.framebuffer); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); gl.deleteRenderbuffer(real.rbo); real.rbo = rb; // 景深關掉時換回來的是新的 16 位元（odin-dof.mjs attachRenderbuffer）
    count = 0; frame(); out.keep.swapped = [...depths.values()];
    // FPS-4 e、FPS-10：場景的深度沒人要讀就丟，不必存回記憶體；景深、技能光有一個要讀就留。沉浸時深度是貼圖（rbo 是 null），同一條規則
    const dropped = read => { let n = 0; const own = gl.invalidateFramebuffer; PostProcess.depthReaders = [() => false, () => read]; gl.invalidateFramebuffer = (...a) => { n++; return own.apply(gl, a); }; count = 1; frame(); gl.invalidateFramebuffer = own; delete PostProcess.depthReaders; return n; }, plainDepth = [dropped(true), dropped(false)], format = () => PostProcess.depthFormat(real.framebuffer); out.formats = [format()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, real.framebuffer); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null); gl.deleteRenderbuffer(real.rbo); real.rbo = null; out.dropped = [...plainDepth, dropped(true), dropped(false)]; out.formats.push(format());
    PostProcess.clean(gl); enroll(); count = 0; frame();
    for (let i = 0; i < ${IDLE_FRAMES} + 2; i++) frame();
  }
  // clean：Legacy 刪兩張並設 null，不為了刪而建
  const before = live.size; PostProcess.clean(gl); out.afterClean = { before, after: live.size, fbos: fbos() };
  // 改尺寸：模組自己的 createFbo（Bloom.js:140）拿到的是真的緩衝
  let moduleFbo = null;
  PostProcess.register({ program: prog, isActive: () => true, init() {}, clean() {}, render() {},
    recreateFbo(g, w, h) { moduleFbo = PostProcess.createFbo(g, w, h, null, 0.5); } }, gl);
  PostProcess.recreateFbo(gl, 80, 40);
  out.glError = gl.getError();
  out.moduleFbo = { own: Object.getOwnPropertyDescriptor(moduleFbo, 'framebuffer')?.value !== undefined, w: moduleFbo.width };
  out.state = state && { made: state.made, released: state.released, live: state.live };
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

// 換 WebGL 環境（#911 odin-rbl-context.mjs）：真 shellGl＋watchContext。一個效果在跑時環境被收、換新畫布＋新環境、同尺寸 PostProcess.recreateFbo（renew 裡那一行），
// 之後的畫面要和「沒換過環境」的同一串幀逐像素相同、0 個 GL 錯誤。lose=0 是對照（沒換環境）。
const RENEW = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const q = new URL(location.href).searchParams, lazyOn = q.get('lazy') === '1', lose = q.get('lose') === '1';
  const [{ default: PostProcess }, { default: WebGL }, lazy, ctx] = await Promise.all(['/vendor/rbl/Renderer/Effects/PostProcess.js', '/vendor/rbl/Utils/WebGL.js', '/odin-rbl-post-lazy.mjs', '/odin-rbl-context.mjs'].map(u => import(u)));
  if (lazyOn) lazy.installLazyPost({ PostProcess });
  const opts = { preserveDrawingBuffer: true, antialias: false };
  const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 64 }); document.body.append(canvas);
  const gl = ctx.shellGl(canvas.getContext('webgl2', opts));
  const VS = '#version 300 es\\nin vec2 aPosition; out vec2 uv; void main(){ uv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }';
  const FS = '#version 300 es\\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D uTex; void main(){ vec3 c = texture(uTex, uv).rgb; o = vec4(c.gbr * 0.8 + vec3(uv, 0.0) * 0.1, 1.0); }';
  const prog = WebGL.createShaderProgram(gl, VS, FS), quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  PostProcess.register({ program: prog, isActive: () => true, init() {}, clean() {},
    render(g, input, target) { PostProcess.beforeRenderPass(g, target); g.useProgram(prog); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(prog.uniform.uTex, 0);
      g.bindBuffer(g.ARRAY_BUFFER, quad); g.enableVertexAttribArray(prog.attribute.aPosition); g.vertexAttribPointer(prog.attribute.aPosition, 2, g.FLOAT, false, 0, 0);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4); PostProcess.afterRenderPass(g); } }, gl);
  let renewed = null; const done = new Promise(resolve => { renewed = resolve; });
  ctx.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2', opts), on: kind => { out.kinds = [...(out.kinds || []), kind]; if (kind !== 'lost') renewed(kind); } });
  let f = 0, errors = 0;
  const frame = () => { f++; PostProcess.prepare(gl); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.SCISSOR_TEST); gl.scissor(10 + (f % 7), 8, 40, 30); gl.clearColor(0.2, 0.5 + (f % 3) * 0.1, 0.8, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); PostProcess.render(gl);
    const px = new Uint8Array(96 * 64 * 4); gl.readPixels(0, 0, 96, 64, gl.RGBA, gl.UNSIGNED_BYTE, px); for (let e = gl.getError(), i = 0; e !== gl.NO_ERROR && i < 64; e = gl.getError(), i++) errors++; return Array.from(px); };
  out.before = [frame(), frame(), frame()];
  if (lose) { gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await done; }
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); // renew 照 Legacy restored 開了深度與混色（odin-rbl-context.mjs）；兩邊同狀態才比得了緩衝
  errors = 0;
  out.after = [frame(), frame(), frame(), frame()];
  out.errors = errors; out.lit = out.after[3].filter((v, i) => (i & 3) < 3 && v > 0).length;
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

// 深度幾位元：問的時候直接答（odin-gfx.mjs trackGlState 記著；諸神黃昏斷界的負片每格問一次，去問瀏覽器要停下來等顯示卡程序）。真 shellGl＋真 PostProcess＋緩衝池＋真景深：
// 場景那張的深度會在同一個 framebuffer 上 16、24 換來換去。每一格：記著的答案（told）要等於直接問的（real）；asks 是這一格真的問了瀏覽器幾次，same 是不是和上一格同一個 framebuffer。
const DEPTH = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const phone = new URL(location.href).searchParams.get('phone') === '1', ask = WebGL2RenderingContext.prototype.getFramebufferAttachmentParameter; let asked = 0;
  WebGL2RenderingContext.prototype.getFramebufferAttachmentParameter = function (...a) { asked++; return ask.apply(this, a); }; // 殼在 shellGl 時抓原型的方法：要先換好
  const [{ default: PostProcess }, { default: WebGL }, lazy, ctx, { installDof }, { trackGlState }] = await Promise.all(['/vendor/rbl/Renderer/Effects/PostProcess.js', '/vendor/rbl/Utils/WebGL.js', '/odin-rbl-post-lazy.mjs', '/odin-rbl-context.mjs', '/odin-dof.mjs', '/odin-gfx.mjs'].map(u => import(u)));
  lazy.installLazyPost({ PostProcess });
  const opts = { alpha: false, antialias: false, depth: !phone }, canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 64 }); document.body.append(canvas);
  const gl = ctx.shellGl(canvas.getContext('webgl2', opts)), direct = gl.getFramebufferAttachmentParameter, state = trackGlState(gl); // direct：殼的那一層，不經過記著的
  const prog = WebGL.createShaderProgram(gl, '#version 300 es\\nin vec2 aPosition; void main(){ gl_Position = vec4(aPosition, 0.0, 1.0); }', '#version 300 es\\nprecision highp float; out vec4 o; void main(){ o = vec4(0.5); }');
  let fx = 1; PostProcess.register({ program: prog, isActive: () => fx > 0, init() {}, clean() {}, render(g, input, target) { PostProcess.beforeRenderPass(g, target); PostProcess.afterRenderPass(g); } }, gl);
  const dof = installDof({ gl, PostProcess, createProgram: WebGL.createShaderProgram }); dof.set(false);
  let renewed = null; const done = new Promise(ok => { renewed = ok; });
  ctx.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2', opts), parts: () => [{ contextRestored: () => state.reread() }, dof], on: kind => { if (kind !== 'lost') renewed(kind); } });
  const bits = f => f.call(gl, gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE), rows = out.rows = []; let last = null;
  const look = name => { const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING), from = asked, told = bits(gl.getFramebufferAttachmentParameter), asks = asked - from; rows.push({ name, told, real: bits(direct), asks, same: fb === last }); last = fb; };
  const step = (name, change) => { change?.(); for (let i = 0; i < 4; i++) { PostProcess.prepare(gl); look(name); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); PostProcess.render(gl); } };
  step('一層後製'); if (phone) { step('沒有後製', () => { fx = 0; }); step('後製回來', () => { fx = 1; }); }
  step('景深開', () => { dof.set(true); dof.aim({ mode: 2, strength: 1 }); }); step('景深關', () => dof.set(false)); if (phone) step('又沒有後製', () => { fx = 0; });
  step('改大小', () => { fx = 1; canvas.width = 80; canvas.height = 48; PostProcess.recreateFbo(gl, 80, 48); });
  // 一次只動一樣
  const rb = format => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorage(gl.RENDERBUFFER, format, 8, 8); return b; }, tex = (format, type) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, format, 8, 8, 0, gl.DEPTH_COMPONENT, type, null); return t; };
  const b16 = rb(gl.DEPTH_COMPONENT16), b24 = rb(gl.DEPTH_COMPONENT24), other = rb(gl.DEPTH_COMPONENT16), t16 = tex(gl.DEPTH_COMPONENT16, gl.UNSIGNED_SHORT), t24 = tex(gl.DEPTH_COMPONENT24, gl.UNSIGNED_INT), one = gl.createFramebuffer(), two = gl.createFramebuffer(), paint = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, paint); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 8, 8); const hang = b => gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, b), put = t => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, two); hang(other); gl.bindFramebuffer(gl.FRAMEBUFFER, one);
  hang(b16); look('掛 16'); hang(b24); look('換掛 24'); put(t16); look('換成 16 的貼圖'); put(t24); look('換成 24 的貼圖'); hang(b16); look('掛回 16'); gl.bindRenderbuffer(gl.RENDERBUFFER, b16); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 8, 8); look('同一個重配成 24');
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, paint, 0); look('只換顏色'); gl.bindFramebuffer(gl.FRAMEBUFFER, two); look('換到別張'); gl.bindFramebuffer(gl.FRAMEBUFFER, one); look('換回來');
  out.other = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) === gl.RENDERBUFFER && gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) === paint; gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  out.glError = gl.getError(); gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await done; step('換環境');
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, mutate = null, mutated = '/odin-rbl-post-lazy.mjs'; // mutate：變異測試時換掉 mutated 那支檔的一段
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    if (path === '/renew' || path === '/depth') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(path === '/renew' ? RENEW : DEPTH); return; }
    const file = normalize(join(DASH, path));
    if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try { let body = readFileSync(file); if (mutate && path === mutated) body = mutate(body.toString('utf8')); res.writeHead(200, { 'content-type': ['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream' }); res.end(body); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(lazy, path = '', extra = '') {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}${path}?lazy=${lazy ? 1 : 0}${extra}`);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await page.close();
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  return out;
}

test('C. 後製緩衝用到才建：畫面和 Legacy 逐像素相同，存活緩衝依效果數 0／1／2', TIMEOUT, async () => {
  const legacy = await run(false), mine = await run(true);
  assert.equal(mine.steps.length, STEPS.length);
  for (let i = 0; i < STEPS.length; i++) {
    const [n, want] = STEPS[i], a = legacy.steps[i], b = mine.steps[i];
    assert.equal(a.fbos, 2, `Legacy 一律兩張（第 ${i} 步，${n} 個效果）`);
    assert.equal(b.fbos, want, `第 ${i} 步（${n} 個效果）存活緩衝`);
    assert.equal(b.shots.length, a.shots.length);
    for (let s = 0; s < a.shots.length; s++) assert.deepEqual(b.shots[s], a.shots[s], `第 ${i} 步第 ${s} 幀畫面相同`);
  }
  assert.ok(new Set(legacy.steps.map(s => s.shots[0].join())).size >= 3, '各情境畫面確實不同（不是全黑）');
  assert.deepEqual(mine.afterClean, { before: 0, after: 0, fbos: 0 }, 'clean 時不為了刪而建');
  assert.equal(legacy.afterClean.after, 0);
  assert.deepEqual(mine.moduleFbo, { own: true, w: 40 }, '模組自己的 createFbo 照舊');
  assert.deepEqual(mine.state, { made: 3, released: 3, live: 0 }, '建 3 次（1、2、閒置放掉後再 1）、放 3 次（閒置）');
  assert.equal(mine.scene, null, '畫布有深度（電腦）：子畫面照舊直接畫在畫布');
});

const same = (a, b) => a.length === b.length && a.every((v, k) => v === b[k]);
async function phoneRules(legacy) {
  const mine = await run(true, '', '&phone=1');
  for (let i = 0; i < STEPS.length; i++) {
    const [fbos, bits] = PHONE[i], a = legacy.steps[i], b = mine.steps[i];
    assert.equal(b.fbos, fbos, `手機第 ${i} 步（${a.n} 個效果）存活緩衝`);
    assert.deepEqual(b.depths, [bits], `手機第 ${i} 步（${a.n} 個效果）只有一份深度、換成 24 之後不再換回去`);
    for (let s = 0; s < a.shots.length; s++) assert.ok(same(b.shots[s], a.shots[s]), `手機第 ${i} 步第 ${s} 幀和 Legacy 逐像素相同`);
  }
  assert.deepEqual(mine.keep, { held: [0, D16], back: 0, calm: 0, after: [D24], flips: 0, first: D16, swapped: [D24] }, '平衡器收掉後製那段：深度不重配；換成 24 之後特效開開關關都不再重配；景深換掉過的照樣補成 24');
  assert.deepEqual(mine.dropped, [0, 1, 0, 1], '場景畫完就丟深度：有人（景深、技能光）要讀的那格留著、沒人要讀就丟；深度是貼圖時也一樣'); assert.deepEqual(mine.formats, [D24, D24], '報得出現在的格式（技能光搬深度要一樣的格式）：換過的、貼圖都是 24，還沒換的 16（上面 first）');
  assert.deepEqual(mine.aside, [204, 51, 102, 255], '子畫面那張有深度：近的蓋住遠的');
  assert.equal(mine.glError, 0, '0 個 GL 錯誤'); assert.deepEqual(mine.moduleFbo, { own: true, w: 40 });
}
test('C3. 手機畫布（沒有深度、不留拷貝）：每一幀和 Legacy 逐像素相同，只有一份深度（只往上換成 24 位元，不來回重配），子畫面也有深度', TIMEOUT, async () => { await phoneRules(await run(false)); });

const MUTANTS = [
  ['沒有效果時不改道', 'if (plain) PostProcess.beforeRenderPass(args[0], plain);', ''],
  ['畫完不搬上畫布', 'gl.blitFramebuffer(', '((..._) => {})('],
  ['第二張也留著深度', 'gl.deleteRenderbuffer(real.rbo); real.rbo = null;', ''],
  ['沒有效果時深度只有 16', 'if (!deep || r.deep === real.rbo || keep()) return;', 'return;'],
  ['一直有效果的也換成 24（多一次重配）', 'if (!deep || r.deep === real.rbo || keep()) return;', 'if (r.deep === real.rbo || keep()) return;'],
  ['每次沒有效果都重配', 'if (!deep || r.deep === real.rbo || keep()) return;', 'if (!deep || keep()) return;'],
  ['換過一次就不再看（景深換掉的那張只剩 16）', 'if (!deep || r.deep === real.rbo || keep()) return;', 'if (!deep || r.deep || keep()) return;'],
  ['平衡器收掉後製時也重配深度', 'if (!deep || r.deep === real.rbo || keep()) return;', 'if (!deep || r.deep === real.rbo) return;'],
  ['深度是貼圖就一律存回去', '!PostProcess.depthReaders?.some(f => f())', 'first.real.rbo'],
  ['有人要讀的也丟掉', '!PostProcess.depthReaders?.some(f => f())', 'true'],
  ['只問第一個要讀的人', '!PostProcess.depthReaders?.some(f => f())', '!PostProcess.depthReaders?.[0]?.()'],
  ['格式一律說 16（換成 24 之後深度搬不過去，光會穿牆）', '? 0x81A6 : 0x81A5', '? 0x81A5 : 0x81A5'],
  ['格式一律說 24', '? 0x81A6 : 0x81A5', '? 0x81A6 : 0x81A6'],
  ['貼圖的深度說成 16', '(!r.real.rbo || r.deep === r.real.rbo)', '(r.real.rbo && r.deep === r.real.rbo)'],
  ['子畫面拿不到緩衝', 'const p = gl && flat(gl) ? proxies.values().next().value : null;', 'const p = null;'],
  ['子畫面借之前不還', 'if (!p) return null;\n    giveBack();', 'if (!p) return null;'],
];
test('C4. 變異：C3 的每條規則拿掉都要紅', { timeout: 600000 }, async t => {
  const legacy = await run(false);
  for (const [name, from, to] of MUTANTS) await t.test(name, async () => {
    mutate = source => { assert.equal(source.split(from).length, 2, `變異錨點：${from}`); return source.replace(from, () => to); };
    try { await assert.rejects(phoneRules(legacy), error => error.code === 'ERR_ASSERTION' && !/變異錨點/.test(error.message)); } finally { mutate = null; }
  });
});

test('C2. 換 WebGL 環境（#911）：一個效果在跑時環境被收、同尺寸重建，之後的畫面和沒換過的相同、0 個 GL 錯誤', TIMEOUT, async () => {
  const fresh = await run(true, 'renew', '&lose=0'), mine = await run(true, 'renew', '&lose=1'), legacy = await run(false, 'renew', '&lose=1');
  assert.equal(mine.renewed, 'renewed', '真的換了新環境（不是 dead）');
  assert.ok(fresh.lit > 1000, `對照組畫面有東西（${fresh.lit}）`);
  assert.equal(mine.errors, 0, '換環境後 0 個 GL 錯誤');
  const diff = (a, b) => a.reduce((n, v, k) => n + (v !== b[k] ? 1 : 0), 0); // 不用 deepEqual：兩萬多格的差異訊息會把 node 記憶體吃光
  for (let i = 0; i < fresh.after.length; i++) assert.equal(diff(mine.after[i], fresh.after[i]), 0, `換環境後第 ${i} 幀和沒換過的相同（不同的位元組數）`);
  // Legacy 自己（不裝）同情境：同尺寸 createFbo 回傳舊環境的緩衝（PostProcess.js:243-246），記下來寫進 REPORT，不當關卡
  console.log('Legacy 換環境後：GL 錯誤', legacy.errors, '、和沒換過的相同幀數', legacy.after.filter((px, i) => px.join() === fresh.after[i].join()).length, '/', fresh.after.length);
});

// 深度幾位元記著、問的時候直接答：每一格都等於直接問的；沒換過就一次都不問（以前每格問一次，WebKit 0.02～0.23 毫秒、Chrome 0.23～0.27）
async function depthRules() {
  for (const phone of [false, true]) {
    const r = await run(true, 'depth', phone ? '&phone=1' : ''), who = phone ? '手機' : '電腦', at = name => r.rows.filter(x => x.name === name), swaps = r.rows.filter((x, i) => i && x.same && x.real !== r.rows[i - 1].real).length;
    assert.deepEqual(r.rows.filter(x => x.told !== x.real), [], `${who}：記著的和直接問的不一樣`);
    assert.ok(swaps >= (phone ? 8 : 7), `${who}：真的在同一個 framebuffer 上換過好幾次（${swaps}）`); assert.deepEqual([...new Set(r.rows.map(x => x.real))].sort(), [16, 24]);
    for (const name of new Set(r.rows.map(x => x.name))) { const rows = at(name); if (rows.length === 4) assert.deepEqual(rows.slice(2).map(x => x.asks), [0, 0], `${who}・${name}：沒換過還在問`); }
    if (phone) assert.equal(at('後製回來')[0].asks, 0, '後製開開關關、深度沒換：不問'); assert.equal(at('只換顏色')[0].asks, 0, '只換顏色那格（沉浸的分格每格都換）：不重問');
    assert.equal(r.other, true, '問別的照樣給瀏覽器回答'); assert.deepEqual([r.renewed, r.glError], ['renewed', 0]);
  }
}
test('C5. 深度幾位元記著、直接答：換掛、重配、景深開關、改大小、換環境之後每一格都和直接問的一樣，沒換過就不問', TIMEOUT, depthRules);
test('C6. 變異：C5 的每條規則拿掉都要紅', { timeout: 600000 }, async t => {
  for (const [name, from, to] of [
    ['renderbuffer 換掛不重問', '(t, at, kind, b) => { depth = null; ', '(t, at, kind, b) => { '],
    ['貼圖換掛不重問', 'if (at !== gl.COLOR_ATTACHMENT0) depth = null; ', ''],
    ['重配格式不重問', '(t, format, w, h) => { depth = null; ', '(t, format, w, h) => { '],
    ['不看是哪一個 framebuffer', 'if (!depth || depth.fb !== s.fb)', 'if (!depth)'],
    ['每格都問', 'if (!depth || depth.fb !== s.fb)', 'if (true)'],
    ['換顏色也重問', 'if (at !== gl.COLOR_ATTACHMENT0) depth = null;', 'depth = null;'],
    ['問別的也回答深度', 'if (t !== gl.FRAMEBUFFER || at !== gl.DEPTH_ATTACHMENT || what !== gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE) return low.getFramebufferAttachmentParameter(t, at, what); ', ''],
  ]) await t.test(name, async () => {
    assert.equal(readFileSync(join(DASH, 'odin-gfx.mjs'), 'utf8').split(from).length, 2, `變異錨點：${from}`); mutated = '/odin-gfx.mjs'; mutate = source => source.replace(from, () => to);
    try { await assert.rejects(depthRules(), error => error.code === 'ERR_ASSERTION'); } finally { mutate = null; mutated = '/odin-rbl-post-lazy.mjs'; }
  });
});
