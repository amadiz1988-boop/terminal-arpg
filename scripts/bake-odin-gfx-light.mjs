// G8L-211 畫面增強 A（g211-gfx-style R4）：離線重烘地面光照，批次重產用。
// 用法：node scripts/bake-odin-gfx-light.mjs [--scene-only] [--root <Legacy 素材根網址>] [--out <輸出目錄>] [--res 2048] <地圖> [<地圖> ...]
//   預設 --root https://play.g8land.com/ro/client/rbl/（和玩家同一份原檔樹；只讀）、--out public/ro/client/gfx-bake（PNG 由 .gitignore 排除，
//   manifest.json 進 Git）。輸出：<地圖>.png（R＝太陽可見度、G＝天空可見度、B＝局部亮度倍率÷2，世界 xz 平面，RES²），manifest.json 的那一列（尺寸、太陽方向、亮度倍率、sha256）。
// 讀圖照原廠：在無頭 Chromium 裡用本 repo 的 Legacy（vendor/rbl）自己的 Thread／MapLoader 載入 RSW／GND／RSM（Core/Thread.js:107，
//   Loaders/MapLoader.js:280-382），拿到的就是遊戲畫的同一份地面網格（MAP_GROUND，每頂點 12 個 float）與已轉世界座標的模型（MAP_MODELS，每頂點 9 個 float）；
//   模型貼圖用 Legacy 的 WebGL.texture（Utils/WebGL.js:187，含洋紅去背）。太陽方向照 MapRenderer.js:489-503 由 RSW 經緯度算。
// 烘法（R3 proto/r3/bake.mjs 沿用）：太陽方向周圍取 NSUN 個方向各畫一張陰影圖＝柔和影子；天空半球取 NSKY 個方向＝天空遮蔽。
// 亮度（R4 修「整體變暗」）：同一張平面圖上再畫一次原廠光照圖的明暗（lightmap.a，Ground.fs），取整張地圖平均；
//   gain＝原廠平均 ÷ 新光照平均（新光照＝亮度(SUN×仰角×太陽可見度＋SKY×天空可見度)），執行時乘上它，地面平均亮度就和原版一樣。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { BAKE_FLOOR, BAKE_LIGHT } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { lampGlassOf, sceneInPage, sceneOf, texturesInPage, windowsOf, windowsWanted } from './bake-odin-gfx-scene.mjs';

const repo = resolve(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const ROOT = opt('--root', 'https://play.g8land.com/ro/client/rbl/'), OUT = resolve(opt('--out', join(repo, 'public/ro/client/gfx-bake'))), RES = +opt('--res', '2048');
const SCENE_ONLY = args.includes('--scene-only') ? (args.splice(args.indexOf('--scene-only'), 1), true) : false; // R6：只重產場景清單（不重烘 PNG）
const NSUN = +opt('--nsun', '64'), NSKY = +opt('--nsky', '256'), CONE = +opt('--cone', '2.5');
if (!args.length) { console.error('usage: node scripts/bake-odin-gfx-light.mjs [--root url] [--out dir] [--res 2048] <map> ...'); process.exit(2); }
const UA = 'Mozilla/5.0 (bake) G211TEST-gfx-style'; // 公網素材的請求標記（COMMON-RULES 12/06）
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

const scope = await (await fetch(new URL('scope.json', ROOT), { headers: { 'user-agent': UA } })).json(); // 地圖別名（g8l_hub → splendide），和 stage boot 同一份
const browser = await chromium.launch({ headless: true, args: ['--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu-rasterization'] });
const manifestFile = join(OUT, 'manifest.json');
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : { schema: 'odin-gfx-bake/1', light: BAKE_LIGHT, maps: {} };
manifest.light = BAKE_LIGHT;
try {
  for (const map of args) {
    const page = await browser.newPage();
    page.on('console', m => { if (m.type() === 'error') console.log('[page]', m.text().slice(0, 300)); });
    page.on('worker', w => w.on('console', m => { if (m.type() === 'error') console.log('[worker]', m.text().slice(0, 300)); }));
    await page.context().route('**/*', async route => {
      const u = new URL(route.request().url());
      if (u.hostname !== 'bake.local') return route.abort();
      if (u.pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: '<canvas id=c></canvas>' });
      if (u.pathname.startsWith('/dash/')) { const f = join(DASH, decodeURIComponent(u.pathname.slice(6))); return existsSync(f) ? route.fulfill({ status: 200, contentType: TYPES[extname(f)] ?? 'application/octet-stream', body: readFileSync(f) }) : route.fulfill({ status: 404, body: '' }); }
      if (u.pathname.startsWith('/ro/client/rbl/')) { const r = await fetch(new URL(u.pathname.slice('/ro/client/rbl/'.length), ROOT), { headers: { 'user-agent': UA } }); return route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()) }); }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://bake.local/');
    const scene = sceneOf(map, await page.evaluate(sceneInPage, { map, aliases: scope.mapAlias ?? {} })); // R6 場景清單
    { const tex = await page.evaluate(texturesInPage, { names: [...(windowsWanted(map) ? scene.building : []), ...scene.lamp] }); // R7 逐扇窗、燈罩
      if (windowsWanted(map)) scene.windows = windowsOf(map, scene.building, tex);
      scene.lampGlass = lampGlassOf(scene.lamp, tex); }
    if (SCENE_ONLY) {
      await page.close();
      manifest.maps[map] = { ...manifest.maps[map], scene };
      console.log(map, JSON.stringify({ sway: scene.sway.length, building: scene.building.length, lamp: scene.lamp.length, lights: scene.lights.length, particle: scene.particle, windows: Object.keys(scene.windows ?? {}).length, lampGlass: scene.lampGlass?.length ?? 0 }));
      continue;
    }
    const out = await page.evaluate(bakeInPage, { map, aliases: scope.mapAlias ?? {}, RES, NSUN, NSKY, CONE, L: BAKE_LIGHT, FLOOR: BAKE_FLOOR });
    await page.close();
    const png = Buffer.from(out.png.split(',')[1], 'base64');
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `${map}.png`), png);
    manifest.maps[map] = { file: `${map}.png`, sha256: createHash('sha256').update(png).digest('hex'), bytes: png.length, res: RES, rect: out.rect, sun: out.sun,
      gain: +out.gain.toFixed(4), meanLegacy: +out.meanLegacy.toFixed(4), meanNew: +out.meanNew.toFixed(4), samples: { sun: NSUN, sky: NSKY, coneDeg: CONE }, scene };
    console.log(map, JSON.stringify({ ...manifest.maps[map], ms: out.ms, gpu: out.gpu, tris: out.tris }));
  }
} finally { await browser.close(); }
manifest.maps = Object.fromEntries(Object.entries(manifest.maps).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + '\n');

// ---- 以下在瀏覽器裡跑（page.evaluate 序列化，不可引用外部變數） ----
async function bakeInPage({ map, aliases, RES, NSUN, NSKY, CONE, L: LIGHT, FLOOR }) {
  const t0 = performance.now();
  const { default: Thread } = await import('/dash/vendor/rbl/Core/Thread.js');
  const WebGL = await import('/dash/vendor/rbl/Utils/WebGL.js');
  Thread.init(); Thread.send('SET_HOST', '/ro/client/rbl/'); Thread.send('CLIENT_FILES_ALIAS', aliases); // odin-rbl-stage.mjs boot 同一套
  const got = {};
  await new Promise((ok, no) => {
    for (const k of ['MAP_WORLD', 'MAP_GROUND', 'MAP_MODELS']) Thread.hook(k, d => { got[k] = d; });
    Thread.send('LOAD_MAP', `${map}.rsw`, (success, error) => (success ? ok() : no(new Error(`LOAD_MAP ${map}: ${error}`))));
  });
  (await import('/dash/odin-rbl-worker-loads.mjs')).clientCut(got.MAP_GROUND.mesh); // 地面對角線照官方切，和遊戲畫的同一種
  const world = got.MAP_WORLD, ground = got.MAP_GROUND, models = got.MAP_MODELS ?? { buffer: new Float32Array(0), infos: [] };
  // 太陽方向：MapRenderer.js:489-503（先繞 Y 轉經度、再繞 X 轉緯度，把 (0,1,0) 轉過去再取反）
  const lon = world.light.longitude * Math.PI / 180, lat = world.light.latitude * Math.PI / 180;
  const v = [0, Math.cos(lat), Math.sin(lat)]; const d = [v[0] * Math.cos(lon) + v[2] * Math.sin(lon), v[1], -v[0] * Math.sin(lon) + v[2] * Math.cos(lon)];
  const Ls = [-d[0], -d[1], -d[2]];
  const gl = document.getElementById('c').getContext('webgl2', { antialias: false });
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no float render targets');
  const W = ground.width * 2, H = ground.height * 2; // 世界範圍（單位＝GAT 格；地面網格 x＝GND 格×2，Loaders/Ground.js:357）
  const mk = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const sh = gl.createShader(t); gl.shaderSource(sh, '#version 300 es\nprecision highp float; precision highp sampler2DShadow;\n' + s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); gl.attachShader(p, sh); }
    ['aPos', 'aNrm', 'aUv', 'aLm'].forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
  const vao = (data, stride, lmOff) => { const o = gl.createVertexArray(); gl.bindVertexArray(o); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [i, n, off] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off); }
    if (lmOff) { gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, lmOff); } o.n = data.length / (stride / 4); return o; };
  const vG = vao(ground.mesh, 48, 32), vM = vao(models.buffer, 36, 0);
  const U = (p, n) => gl.getUniformLocation(p, n);
  const tex = await Promise.all(models.infos.map(info => new Promise(ok => WebGL.texture(gl, info.texture, t => ok(t || null)))));
  const white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, white); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  const VS = 'in vec3 aPos; in vec2 aUv; uniform mat4 uVP; out vec2 vUv; void main(){ vUv = aUv; gl_Position = uVP*vec4(aPos, 1.0); }';
  const pDepth = mk(VS, 'in vec2 vUv; uniform sampler2D uTex; out vec4 o; void main(){ if (texture(uTex, vUv).a < 0.5) discard; o = vec4(1); }');
  const VR = 'in vec3 aPos; in vec3 aNrm; in vec2 aLm; uniform vec2 uSize; out vec3 vP; out vec3 vN; out vec2 vLm; void main(){ vP = aPos; vN = aNrm; vLm = aLm; gl_Position = vec4(aPos.xz/uSize*2.0 - 1.0, 0.0, 1.0); }';
  const pAcc = mk(VR, `in vec3 vP; in vec3 vN; in vec2 vLm; uniform mat4 uVP; uniform sampler2DShadow uSm; uniform vec3 uL; uniform vec4 uW; uniform float uSmRes; out vec4 o;
void main(){ vec3 n = normalize(vN); float nl = dot(n, uL); vec4 lp = uVP*vec4(vP + n*0.12 + uL*0.05, 1.0); vec3 s = lp.xyz*0.5 + 0.5; float v = 0.0;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) v += texture(uSm, vec3(s.xy + vec2(i,j)/uSmRes, s.z - 0.0006));
  v /= 9.0; if (nl <= 0.0) v = 0.0; o = uW*v*(uW.r > 0.0 ? 1.0 : clamp(nl/max(-uL.y, 0.05), 0.0, 3.0)); }`);
  const pLm = mk(VR, 'in vec2 vLm; in vec3 vP; uniform sampler2D uLmap; out vec4 o; void main(){ o = vec4(0.0, 0.0, texture(uLmap, vLm).a, 1.0); }'); // 原廠明暗（Ground.fs：textureSample.rgb *= lightmap.a）
  const quadVS = 'in vec3 aPos; out vec2 uv; void main(){ uv = aPos.xy*0.5 + 0.5; gl_Position = vec4(aPos.xy, 0, 1); }';
  const pFin = mk(quadVS, 'in vec2 uv; uniform sampler2D uT; out vec4 o; void main(){ o = vec4(texture(uT, uv).rgb, 1.0); }');
  const quad = gl.createVertexArray(); gl.bindVertexArray(quad); { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, 1, 0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); }
  const ftex = (w, h, ifmt, fmt, type, filter) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, null); for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x); return t; };
  const fbo = (cols, depth) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); cols.forEach((c, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, c, 0)); if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.drawBuffers(cols.length ? cols.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE]); if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fbo'); return f; };
  const SM = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const smTex = ftex(SM, SM, gl.DEPTH_COMPONENT32F, gl.DEPTH_COMPONENT, gl.FLOAT, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const smFb = fbo([], smTex), accTex = ftex(RES, RES, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR), accFb = fbo([accTex]);
  const norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let ymin = 1e9, ymax = -1e9; for (let i = 1; i < ground.mesh.length; i += 12) { ymin = Math.min(ymin, ground.mesh[i]); ymax = Math.max(ymax, ground.mesh[i]); }
  for (let i = 1; i < models.buffer.length; i += 9) { ymin = Math.min(ymin, models.buffer[i]); ymax = Math.max(ymax, models.buffer[i]); }
  const corners = []; for (const x of [0, W]) for (const y of [ymin - 1, ymax + 1]) for (const z of [0, H]) corners.push([x, y, z]);
  function lightVP(L) { // 正交：沿 -L 看，包住整張地圖
    const f = L.map(x => -x), r = norm(cross(f, Math.abs(f[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0])), u = cross(r, f);
    const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (const c of corners) { const p = [dot(c, r), dot(c, u), dot(c, f)]; for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i]); mx[i] = Math.max(mx[i], p[i]); } }
    const sx = 2 / (mx[0] - mn[0]), sy = 2 / (mx[1] - mn[1]), sz = 2 / (mx[2] - mn[2]);
    return new Float32Array([r[0] * sx, u[0] * sy, f[0] * sz, 0, r[1] * sx, u[1] * sy, f[1] * sz, 0, r[2] * sx, u[2] * sy, f[2] * sz, 0, -(mx[0] + mn[0]) / (mx[0] - mn[0]), -(mx[1] + mn[1]) / (mx[1] - mn[1]), -(mx[2] + mn[2]) / (mx[2] - mn[2]), 1]);
  }
  function shadowPass(L) {
    const vp = lightVP(L); gl.bindFramebuffer(gl.FRAMEBUFFER, smFb); gl.viewport(0, 0, SM, SM); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3); gl.useProgram(pDepth); gl.uniformMatrix4fv(U(pDepth, 'uVP'), false, vp); gl.uniform1i(U(pDepth, 'uTex'), 0); gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(vG); gl.bindTexture(gl.TEXTURE_2D, white); gl.drawArrays(gl.TRIANGLES, 0, vG.n);
    gl.bindVertexArray(vM); models.infos.forEach((o, i) => { gl.bindTexture(gl.TEXTURE_2D, tex[i] ?? white); gl.drawArrays(gl.TRIANGLES, o.vertOffset, o.vertCount); });
    gl.disable(gl.POLYGON_OFFSET_FILL); return vp;
  }
  function accPass(L, vp, w) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, accFb); gl.viewport(0, 0, RES, RES); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(pAcc); gl.uniformMatrix4fv(U(pAcc, 'uVP'), false, vp); gl.uniform3fv(U(pAcc, 'uL'), L); gl.uniform4fv(U(pAcc, 'uW'), w); gl.uniform2f(U(pAcc, 'uSize'), W, H); gl.uniform1f(U(pAcc, 'uSmRes'), SM);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, smTex); gl.uniform1i(U(pAcc, 'uSm'), 0); gl.bindVertexArray(vG); gl.drawArrays(gl.TRIANGLES, 0, vG.n); gl.disable(gl.BLEND);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, accFb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  const t1 = norm(cross(Ls, [0, 0, 1])), t2 = cross(Ls, t1), tanC = Math.tan(CONE * Math.PI / 180);
  for (let i = 0; i < NSUN; i++) { const r = Math.sqrt((i + 0.5) / NSUN) * tanC, a = i * 2.39996323; const L = norm([0, 1, 2].map(k => Ls[k] + (t1[k] * Math.cos(a) + t2[k] * Math.sin(a)) * r)); accPass(L, shadowPass(L), [1 / NSUN, 0, 0, 0]); }
  const radInv = i => { let b = 0, f = 0.5; while (i) { if (i & 1) b += f; i >>= 1; f *= 0.5; } return b; };
  let nSky = 0; const skyDirs = [];
  for (let i = 0; i < NSKY; i++) { const u1 = (i + 0.5) / NSKY, r = Math.sqrt(u1), a = 2 * Math.PI * radInv(i); const L = norm([r * Math.cos(a), -Math.sqrt(1 - u1), r * Math.sin(a)]); if (-L[1] >= 0.06) { skyDirs.push(L); nSky++; } }
  for (const L of skyDirs) accPass(L, shadowPass(L), [0, 1 / nSky, 0, 0]);
  // 原廠光照圖的明暗畫到同一張平面圖的 B（同一個 accTex，不混加：先畫 B 前關掉混色）
  const lmW = WebGL.toPowerOfTwo(Math.round(Math.sqrt(ground.lightmapSize)) * 8), lmH = WebGL.toPowerOfTwo(Math.ceil(Math.sqrt(ground.lightmapSize)) * 8); // Ground.js:162-164
  const lmT = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, lmT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lmW, lmH, 0, gl.RGBA, gl.UNSIGNED_BYTE, ground.lightmap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindFramebuffer(gl.FRAMEBUFFER, accFb); gl.viewport(0, 0, RES, RES); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE); gl.colorMask(false, false, true, true);
  gl.useProgram(pLm); gl.uniform2f(U(pLm, 'uSize'), W, H); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lmT); gl.uniform1i(U(pLm, 'uLmap'), 0); gl.bindVertexArray(vG); gl.drawArrays(gl.TRIANGLES, 0, vG.n);
  gl.colorMask(true, true, true, true); gl.disable(gl.BLEND); gl.finish();
  // 讀回：float 讀回算平均（只算有地面的格：A 通道＝覆蓋），8 位元寫 PNG
  const px = new Float32Array(RES * RES * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, accFb); gl.readPixels(0, 0, RES, RES, gl.RGBA, gl.FLOAT, px);
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], elev = Math.max(0.05, -Ls[1]);
  let sL = 0, sN = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) { const cover = px[i + 3]; if (cover < 0.5) continue; const lm = px[i + 2] / cover; sL += lm; sN += lum(LIGHT.sun) * elev * px[i] + lum(LIGHT.sky) * px[i + 1]; n++; }
  const meanLegacy = sL / n, meanNew = sN / n;
  // 局部亮度倍率（B 通道）：64² 格各自找倍率 f，使「max(新光照×f, FLOOR×原廠)」（地面著色器 g211Shade 的下限，R5）的平均＝原廠平均，
  // 和鄰格一起模糊約 12 格：任何一塊地的平均亮度都和原廠一樣，影子細節不受影響。f 取 FN 階（0.5～1.9）各算一次總和，模糊後逐格內插出 f。
  const G = 64, FN = 64, fOf = j => 0.5 + 1.4 * j / (FN - 1), sumL = new Float64Array(G * G), sumF = new Float64Array(G * G * FN);
  for (let i = 0, p = 0; i < px.length; i += 4, p++) { const cover = px[i + 3]; if (cover < 0.5) continue; const x = p % RES, y = (p / RES) | 0, g = ((y * G / RES) | 0) * G + ((x * G / RES) | 0);
    const lm = px[i + 2] / cover, nw = lum(LIGHT.sun) * elev * px[i] + lum(LIGHT.sky) * px[i + 1], fl = FLOOR * lm; sumL[g] += lm;
    for (let j = 0; j < FN; j++) sumF[g * FN + j] += Math.max(nw * fOf(j), fl); }
  const blur = (a, stride = 1, k0 = 0) => { const out = new Float64Array(G * G), w = [0.06, 0.24, 0.4, 0.24, 0.06]; for (const pass of [0, 1]) { const dst = out, src = pass ? out.slice() : null; for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { let v = 0; for (let k = -2; k <= 2; k++) { const xx = pass ? x : Math.min(G - 1, Math.max(0, x + k)), yy = pass ? Math.min(G - 1, Math.max(0, y + k)) : y; v += (pass ? src[yy * G + xx] : a[(yy * G + xx) * stride + k0]) * w[k + 2]; } dst[y * G + x] = v; } } return out; };
  const bL = blur(sumL), bF = Array.from({ length: FN }, (_, j) => blur(sumF, FN, j)), field = new Float32Array(G * G);
  for (let g = 0; g < G * G; g++) {
    if (bF[FN - 1][g] <= 1e-9) { field[g] = meanLegacy / meanNew; continue; }
    let j = 0; while (j < FN - 1 && bF[j + 1][g] < bL[g]) j++; // 總和隨 f 單調增：找 bL 夾在哪兩階之間
    const a = bF[j][g], b = j < FN - 1 ? bF[j + 1][g] : a, t = b > a ? Math.min(1, Math.max(0, (bL[g] - a) / (b - a))) : 0;
    field[g] = bL[g] <= bF[0][g] ? fOf(0) : fOf(j) + t * (fOf(Math.min(FN - 1, j + 1)) - fOf(j));
  }
  const fieldAt = (x, y) => { const fx = Math.min(G - 1.001, Math.max(0, x * G / RES - 0.5)), fy = Math.min(G - 1.001, Math.max(0, y * G / RES - 0.5)), x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0;
    return (field[y0 * G + x0] * (1 - ax) + field[y0 * G + x0 + 1] * ax) * (1 - ay) + (field[(y0 + 1) * G + x0] * (1 - ax) + field[(y0 + 1) * G + x0 + 1] * ax) * ay; };
  const c = document.createElement('canvas'); c.width = RES; c.height = RES; const x2 = c.getContext('2d'); const img = x2.createImageData(RES, RES);
  // readPixels 第 0 列＝畫面最下＝世界 z 最小（VR：y＝z/H*2-1）；照原樣寫成 PNG 第 0 列，上傳成貼圖（不翻轉）後 t＝z/H，執行時 uv＝xz/尺寸直接取樣
  for (let i = 0, p = 0; i < RES * RES * 4; i += 4, p++) { img.data[i] = Math.round(Math.min(1, px[i]) * 255); img.data[i + 1] = Math.round(Math.min(1, px[i + 1]) * 255);
    img.data[i + 2] = Math.round(fieldAt(p % RES, (p / RES) | 0) / 2 * 255); img.data[i + 3] = 255; } // B＝局部倍率÷2（執行時 ×2）
  x2.putImageData(img, 0, 0);
  return { png: c.toDataURL('image/png'), rect: [0, 0, W, H], sun: Ls.map(x => +x.toFixed(5)), gain: meanLegacy / meanNew, meanLegacy, meanNew, ms: Math.round(performance.now() - t0),
    gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL), tris: (vG.n + vM.n) / 3 };
}
