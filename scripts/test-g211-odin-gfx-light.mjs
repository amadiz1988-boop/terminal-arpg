// FPS-10（12/23）：技能光真的在顯示卡上算得對（真 Chromium、真 WebGL2，ops/ro-stack/dashboard/odin-gfx-light.mjs 原檔）。
// 場景與特效都是純色方塊，期望值照「加上去之後」減「原來」手算：舊算法在場景中途拍前後兩張相減、新算法畫完再重畫進小圖，兩種跑同一份期望值，該是同一個數。
// 牆、深度格式（16、24 位元、貼圖）、煙、.str 疊加層（原廠那支著色器）、亮到頂、蓋在上面的傷害數字各一塊；每一塊都要 0 個 GL 錯誤。規則（次數、順序、什麼時候放）在 lib/swarm-ready-checks.mjs、lib/light-late-checks.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), LIGHT = '/odin-gfx-light.mjs', GLSL = '/odin-gfx-glsl.mjs';
const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
try {
  const { installLightPass } = await import('${LIGHT}'), { trackGlState } = await import('/odin-gfx.mjs'), { default: strFs } = await import('/vendor/rbl/Renderer/Effects/StrEffect.fs.raw.js'), W = 256, H = 256, canvas = Object.assign(document.createElement('canvas'), { width: W, height: H }), gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  // 替身只有流程：狀態用產品那一份（trackGlState，連「一樣就不送」都是真的）、後製照原廠的順序、特效層照順序呼叫
  const st = trackGlState(gl);
  const WebGL = { createShaderProgram(g, vs, fs) { const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]]) { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); g.attachShader(p, x); } g.linkProgram(p); p.uniform = {}; p.attribute = {}; for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++) { const u = g.getActiveUniform(p, i); p.uniform[u.name] = g.getUniformLocation(p, u.name); } for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_ATTRIBUTES); i++) { const u = g.getActiveAttrib(p, i); p.attribute[u.name] = g.getAttribLocation(p, u.name); } return p; } };
  const box = WebGL.createShaderProgram(gl, '#version 300 es\\nin vec2 aP; uniform vec4 uBox; uniform float uZ; void main() { gl_Position = vec4((uBox.xy + aP * uBox.zw) * 2.0 - 1.0, uZ, 1.0); }', '#version 300 es\\nprecision highp float; uniform vec4 uC; out vec4 o; void main() { o = uC; }'), unit = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, unit); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const fill = ([x, y, w, h], z, color, how = 'drawArrays') => { gl.useProgram(box); st.program = box; gl.bindBuffer(gl.ARRAY_BUFFER, unit); gl.enableVertexAttribArray(box.attribute.aP); gl.vertexAttribPointer(box.attribute.aP, 2, gl.FLOAT, false, 0, 0); gl.uniform4f(box.uniform.uBox, x, y, w, h); gl.uniform1f(box.uniform.uZ, z); gl.uniform4f(box.uniform.uC, ...color); if (how === 'drawArraysInstanced') gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  const str = WebGL.createShaderProgram(gl, '#version 300 es\\nin vec2 aP; out vec2 vTextureCoord; uniform vec4 uBox; uniform float uZ; void main() { vTextureCoord = aP; gl_Position = vec4((uBox.xy + aP * uBox.zw) * 2.0 - 1.0, uZ, 1.0); }', strFs), white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, white); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  const layer = (area, z, color) => { gl.useProgram(str); st.program = str; gl.bindTexture(gl.TEXTURE_2D, white); gl.uniform1i(str.uniform.uDiffuse, 0); gl.bindBuffer(gl.ARRAY_BUFFER, unit); gl.enableVertexAttribArray(str.attribute.aP); gl.vertexAttribPointer(str.attribute.aP, 2, gl.FLOAT, false, 0, 0); gl.uniform4f(str.uniform.uBox, ...area); gl.uniform1f(str.uniform.uZ, z); gl.uniform4f(str.uniform.uSpriteColor, ...color); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  const mods = [], PostProcess = { register(m, g) { mods.push(m); m.init(g); }, clean() {}, beforeRenderPass(g, out) { g.bindFramebuffer(g.FRAMEBUFFER, out); g.viewport(0, 0, W, H); g.clear(g.COLOR_BUFFER_BIT); }, afterRenderPass(g) { g.useProgram(null); g.bindBuffer(g.ARRAY_BUFFER, null); g.bindTexture(g.TEXTURE_2D, null); } };
  const list = [], EffectManager = { add(e) { list.push(e); }, free() { list.length = 0; }, render(g, mv, pj, fog, tick, before) { if (!before) for (const e of list) e.render(g, tick); } };
  const light = installLightPass({ gl, glState: st, WebGL, PostProcess, EffectManager, gain: { spill: 0, glow: 1 }, active: () => true, amount: () => 1, late: true }); light.register(); // glow 1、spill 0：合成出來＝場景＋糊過的光，方塊正中央糊不到邊
  const scene = (depth, format) => { const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, W, H, 0, gl.RGB, gl.UNSIGNED_BYTE, null); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (depth === 'texture') { const d = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, d); gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, W, H, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0); }
    else { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorage(gl.RENDERBUFFER, format, W, H); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, r); } PostProcess.depthFormat = () => format; return { fb, tex }; };
  const Fx = class { constructor(draw) { this.draw = draw; } render(g) { this.draw(g); } free() {} }, mix = (g, s, d) => { g.enable(g.BLEND); g.blendFunc(s, d); };
  const shot = (draws, { depth = 'rb', format = gl.DEPTH_COMPONENT16, ground = [0.3, 0.3, 0.3], wall = null, late = [] } = {}) => {
    const { fb, tex } = scene(depth, format); list.length = 0; for (const d of draws) EffectManager.add(new Fx(d)); let px = null, binds = 0, left = null; const state = () => [gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), gl.isEnabled(gl.POLYGON_OFFSET_FILL), st.depthMask, st.blend.join()];
    for (let i = 0; i < 2; i++) { const M = mods[0], on = M.isActive(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clearColor(0.9, 0.1, 0.8, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND);
      fill([0, 0, 1, 1], 0.9, [...ground, 1]); if (wall) fill(wall, 0.1, [0.5, 0.4, 0.2, 1]); gl.depthMask(false); const bind = gl.bindFramebuffer; gl.bindFramebuffer = (...a) => { binds++; bind(...a); }; EffectManager.render(gl, null, null, null, 7, false); gl.bindFramebuffer = bind; gl.disable(gl.BLEND); for (const [area, c] of late) fill(area, 0.05, [...c, 1]); gl.depthMask(true);
      const s = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, s); const was = state(); if (on) M.render(gl, tex, null); left = [was, state()]; const o = new Uint8Array(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, o); if (light.diagnostics().fresh) px = { s, o }; }
    list.length = 0; return { at: (x, y) => { const i = (Math.floor(y * H) * W + Math.floor(x * W)) * 4; return [0, 1, 2].map(c => px.o[i + c] - px.s[i + c]); }, scene: (x, y) => { const i = (Math.floor(y * H) * W + Math.floor(x * W)) * 4; return [0, 1, 2].map(c => px.s[i + c]); }, binds, error: gl.getError(), left }; };
  const glow = (area, z, c) => g => { mix(g, g.SRC_ALPHA, g.ONE); fill(area, z, [...c, 1]); }, smoke = (area, z, c, a, how) => g => { mix(g, g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA); fill(area, z, [...c, a], how); }, BIG = [0.1, 0.1, 0.8, 0.8], MID = [0.5, 0.5], both = {};
  for (const way of ['新', '舊']) { light.mode.late = way === '新'; const out = both[way] = {};
  for (const [name, o] of [['16 位元', {}], ['24 位元', { format: gl.DEPTH_COMPONENT24 }], ['深度是貼圖（景深開著）', { depth: 'texture', format: gl.DEPTH_COMPONENT24 }]]) {
    const plain = shot([glow(BIG, 0.5, [0.2, 0.3, 0.1])], o), hid = shot([glow(BIG, 0.5, [0.2, 0.3, 0.1])], { ...o, wall: [0, 0, 0.5, 1] }); out[name] = { light: plain.at(...MID), behind: hid.at(0.25, 0.5), beside: hid.at(0.8, 0.5), binds: plain.binds, errors: [plain.error, hid.error], left: hid.left };
  }
  const flat = shot([glow([0.1, 0.1, 0.8, 0.8], 0.9, [0.2, 0.3, 0.1])]); out.flat = flat.at(...MID); // 貼在地上（同一個深度）的光環
  const full = shot([glow([0.3, 0.3, 0.4, 0.4], 0.5, [0.6, 0.6, 0.1])], { ground: [0.7, 0.3, 0.3] }); out.full = [full.scene(...MID), full.at(...MID), full.at(0.29, 0.5)];
  out.smoke = shot([smoke(BIG, 0.5, [0.8, 0.8, 0.8], 0.5)]).at(...MID); out.over = shot([glow(BIG, 0.5, [0.4, 0.4, 0.4]), smoke(BIG, 0.4, [0.8, 0.8, 0.8], 0.5)]).at(...MID); out.under = shot([smoke(BIG, 0.5, [0.8, 0.8, 0.8], 0.5), glow(BIG, 0.4, [0.2, 0.2, 0.2])]).at(...MID);
  out.hidden = shot([smoke(BIG, 0.5, [0.1, 0.1, 0.1], 0.5), glow(BIG, 0.05, [0.05, 0.05, 0.05])], { wall: [0, 0, 0.5, 1] }).at(0.25, 0.5); out.solid = shot([glow(BIG, 0.5, [0.2, 0.2, 0.2]), g => { g.disable(g.BLEND); fill(BIG, 0.4, [0.1, 0.1, 0.1, 1]); }]).at(...MID); out.drops = shot([smoke(BIG, 0.5, [0.9, 0.9, 0.5], 0.5, 'drawArraysInstanced')]).at(...MID);
  const digit = c => shot([smoke(BIG, 0.5, [0.1, 0.1, 0.1], 0.3), glow(BIG, 0.5, [0.2, 0.3, 0.1])], { late: c ? [[[0.45, 0.45, 0.1, 0.1], c]] : [] }).at(0.44, 0.5); out.digits = [null, [1, 1, 1], [0, 0, 0], [1, 1, 0]].map(digit); // 傷害數字蓋在光上面：量它旁邊（糊過來的光）
  // .str：一般混色的層（白 0.8、透明度 0.5）上面再疊兩層（DST_ALPHA）。以前那張快照有透明度，照它的規則手算一遍（before），和場景（after，沒有透明度）相減
  const S = [[0.8, 0.8, 0.8, 0.5, 'normal'], [0.1, 0.2, 0.05, 1, 'add'], [0.05, 0.05, 0.05, 1, 'add']], over = list => g => { for (const [r, gr, b, a, how] of list) { mix(g, g.SRC_ALPHA, how === 'add' ? g.DST_ALPHA : g.ONE_MINUS_SRC_ALPHA); layer(BIG, 0.4, [r, gr, b, a]); } };
  const old = list => { let after = [0.3, 0.3, 0.3], before = [...after], q = 1; for (const [r, gr, b, a, how] of list) { const c = [r, gr, b], k = how === 'add' ? q : 1 - a; before = before.map((v, i) => Math.min(1, c[i] * a + v * k)); after = after.map((v, i) => Math.min(1, c[i] * a + v * (how === 'add' ? 1 : 1 - a))); q = Math.min(1, a * a + q * k); } return after.map((v, i) => Math.max(0, v - before[i]) * 255); };
  out.str = [1, 2, 3].map(n => [shot([over(S.slice(0, n))]).at(...MID), old(S.slice(0, n))]); out.strOnly = shot([glow(BIG, 0.5, [0.2, 0.2, 0.2]), over(S.slice(1))]).at(...MID); out.strScene = shot([over(S.slice(1, 2))]).scene(...MID); } window.__out = both;
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

let server, browser, mutate = null;
before(async () => {
  server = createServer((req, res) => { const path = new URL(req.url, 'http://x').pathname; if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    try { let body = readFileSync(join(DASH, path.slice(1)), 'utf8').replaceAll('\r\n', '\n'); if (mutate && path === mutate[0]) { assert.equal(body.split(mutate[1]).length, 2, `錨點要剛好一處：${mutate[1]}`); body = body.replace(mutate[1], () => mutate[2]); } res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); } });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); }); browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
});
after(async () => { await browser?.close(); await new Promise(ok => server?.close(ok)); });
const run = async () => { const page = await browser.newPage(); try { await page.goto(`http://127.0.0.1:${server.address().port}/`); return await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue(); } finally { await page.close(); } };
const near = (got, want, off, what) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= off, `${what}：${got} 應該是 ${want.map(x => Math.round(x))}（±${off}）`)), b = v => v.map(x => x * 255);
function rules(both, way = '新') {
  assert.equal(both.error, undefined, both.error); const o = both[way];
  for (const name of ['16 位元', '24 位元', '深度是貼圖（景深開著）']) { const x = o[name]; assert.deepEqual(x.errors, [0, 0], `${name}：0 個 GL 錯誤`); if (way === '新') assert.equal(x.binds, 0, '場景中途換畫布 0 次'); else assert.ok(x.binds > 0, '舊的在場景中途拍'); near(x.light, b([0.2, 0.3, 0.1]), 3, name + '：光加了多少就是多少'); near(x.behind, [0, 0, 0], 2, name + '：牆後面的光看不到，也照不出來'); near(x.beside, b([0.2, 0.3, 0.1]), 3, name + '：牆旁邊照舊'); assert.deepEqual(x.left[1], x.left[0], '混色、深度、深度偏移都還回進來時的樣子'); }
  near(o.flat, b([0.2, 0.3, 0.1]), 3, '貼在地上的光環：不會被自己貼著的地面吃掉');
  near(o.full[0], b([1, 0.9, 0.4]), 2, '（場景：紅色亮到頂）'); near(o.full[1], b([0.3, 0.6, 0.1]).map((v, i) => Math.min(v, 255 - o.full[0][i])), 3, '亮到頂的那一色：畫面已經滿了');
  assert.ok(Math.abs(o.full[2][0] / o.full[2][1] - 0.5) < 0.12, `糊到旁邊的光：紅色看得到的只有 1 − 0.7，是綠色 0.6 的一半（${o.full[2]}）`);
  near(o.smoke, [0, 0, 0], 2, '煙不是光'); near(o.over, b([0.2, 0.2, 0.2]), 3, '煙擋在光前面：透過來一半'); near(o.under, b([0.2, 0.2, 0.2]), 3, '光在煙前面：照舊'); near(o.hidden, b([0.05 + 0.25 - 0.05, 0.05 + 0.2 - 0.05, 0.05 + 0.1 - 0.05]), 3, '以前那張「原來」沒有深度，牆後面的煙照樣畫進去：同樣算'); near(o.solid, [0, 0, 0], 2, '不透明的擋在前面：全擋掉');
  near(o.drops, b([0.3, 0.3, 0.1]), 3, '瀑布水珠：一次送一批的一直都算光（亮了多少算多少）'); near(o.digits[0], b([0.2, 0.3, 0.1]), 3, '（沒有數字）'); o.digits.slice(1).forEach((x, i) => near(x, o.digits[0], 3, `${['白', '黑', '黃'][i]}色的傷害數字蓋在上面，光不多也不少`));
  o.str.forEach(([got, want], i) => near(got, want, 3, `.str 一般層上面疊 ${i} 層：和以前那張有透明度的快照相減一樣`)); near(o.strOnly, b([0.2, 0.2, 0.2]), 3, '.str 只有疊加層：不算光、也不擋光'); near(o.strScene, b([0.4, 0.5, 0.35]), 2, '主畫面的 .str 照原廠');
}
test('技能光：畫完場景再重畫，算出來和「加上去之後減原來」一樣；牆、煙、不透明的都擋得住，三種深度都搬得過去', { timeout: 120000 }, async () => { const o = await run(); console.log(JSON.stringify(o)); rules(o); rules(o, '舊'); });
for (const [name, ...change] of [
  ['沒搬深度（光穿牆）', LIGHT, 'gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, w, t.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);', ''],
  ['深度格式不對（搬不過去）', LIGHT, 'PostProcess.depthFormat?.(fb) ?? gl.DEPTH_COMPONENT16', 'gl.DEPTH_COMPONENT16'],
  ['沒往眼前讓一點（貼地的光環被地面吃掉）', LIGHT, 'gl.polygonOffset(-1, -4);', 'gl.polygonOffset(1, 40);'],
  ['煙也當成光', LIGHT, 'under = i < 2 && D !== gl.ONE', 'under = false'],
  ['煙不擋光', LIGHT, 'if (!back) put(f, args, 0, solid(S), solid(D), gl.ZERO, solid(D));', 'if (!back) put(f, args, 0, solid(S), gl.ONE, gl.ZERO, solid(D));'],
  ['原來的場景透過來多少沒記', LIGHT, 'if (!back) put(f, args, 0, solid(S), solid(D), gl.ZERO, solid(D));', 'if (!back) put(f, args, 0, solid(S), solid(D), gl.ZERO, gl.ONE);'],
  ['倒著畫的那一次少畫第①塊', LIGHT, 'if (back) put(f, args, 0, solid(S), solid(D), gl.ZERO, solid(D));', ''],
  ['瀑布水珠也畫進以前那張（變暗）', LIGHT, 'under = i < 2 && D !== gl.ONE', 'under = D !== gl.ONE'],
  ['.str 疊加層少那一份（復活、光榮…變暗）', LIGHT, 'if (back) put(f, args, 2, gl.ZERO, D, SA, DA);', 'if (back) put(f, args, 2, gl.ZERO, solid(D), SA, DA);'],
  ['場景那塊也照透明度算（.str 變暗）', LIGHT, 'solid = f => (f === gl.DST_ALPHA ? gl.ONE : ', 'solid = f => ('],
  ['亮到頂的不看旁邊（太亮）', GLSL, 'was = mix(was, sum / n, lost); }', '}'],
  ['亮到頂沒封住', GLSL, 'min(was * e.a + e.rgb, 1.0)', '(was * e.a + e.rgb)'],
  ['小圖的透明度從 0 開始', LIGHT, 'new Float32Array([0, 0, 0, 1])', 'new Float32Array(4)'],
  ['第三塊從 0 開始', LIGHT, 'gl.clearBufferfv(gl.COLOR, 0, FULL);', ''],
  ['小圖從頁面的清屏色開始', LIGHT, 'gl.clearBufferfv(gl.COLOR, 0, DARK);', 'gl.clear(gl.COLOR_BUFFER_BIT);'],
]) test(`改壞也抓得到：${name}`, { timeout: 120000 }, async () => { mutate = change; try { const o = await run(); assert.throws(() => rules(o), assert.AssertionError); } finally { mutate = null; } });
