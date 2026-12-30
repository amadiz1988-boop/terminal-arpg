/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 FPS-8：真 Chromium WebGL2＋真 vendor 模組，切塊前後同一格逐像素比（合成小地圖 lib/map-chunks-town.mjs；規則與變異在 test-g211-map-chunks.mjs，真客戶端地圖見 g211-fps-chunks/REPORT.md）。
// 改前＝原廠的模型、會動的模型、水面（地面用已上線的「4 點＋編號」整張畫）；改後＝打包替換過的同一組檔＋切塊表＋貼圖疊。一格照原廠順序畫完整的一張圖，8 個方向 × 俯視、平視、抬頭再加一段會動的鏡頭，
// 一個像素都不准差；遮擋詢問兩邊答案要一樣。?front（FPS-9 第二步）：加一片天空，改後先畫完全沒洞的房子、再畫地面與天空、最後才是有洞的；樣本裡有洞的本來就排在後面，所以畫面也要一樣；改前那幾張沒洞的也關混色畫，而且容許每格最多 3 點差 1 階（軟體顯示卡混色的四捨五入：不換先後、只差有沒有開混色，也會差 1 階）。變異：少畫一塊、疊錯層、讀錯疊、鏡頭動了沒重挑…畫出來就不一樣，要紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { chunkFill, groundUploadFill, groundVsFill, modelFill, modelGlslFill } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), GLSL = 'Renderer/Effects/Shaders/GLSL/Models';
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl', get = async (u, tag = '') => (await import(V + u + tag)).default;
  const [T, L, C, , Prefs, Graphics, Camera, Fade, Client, M] = await Promise.all([import('/town.mjs'), import('/odin-rbl-worker-loads.mjs'), import('/odin-map-chunks.mjs'), import('/odin-rbl-textures.mjs'), get('/Preferences/Map.js'), get('/Preferences/Graphics.js'), get('/Renderer/Camera.js'), get('/Renderer/Map/OccluderFade.js'), get('/Core/Client.js'), get('/Utils/gl-matrix.js')]);
  const GL = await get('/Utils/WebGL.js'), compile = GL.createShaderProgram, plains = new Set(); GL.createShaderProgram = (g, vs, fs, plain) => { const p = compile(g, vs, plain ? C.opaqueOnly(fs) : fs); if (plain) plains.add(p); return p; }; // 同 odin-gfx.mjs：第四個參數＝不會丟點的那一份
  Prefs.smoothlight = 1; const S = 224, FRONT = location.search === '?front', light = { direction: new Float32Array([0.3, -0.8, 0.5]), opacity: 1, ambient: new Float32Array([0.35, 0.35, 0.4]), diffuse: new Float32Array([0.8, 0.75, 0.7]), env: new Float32Array([1, 1, 1]) }, fog = { use: false, exist: false, near: 1, far: 2, color: new Float32Array(3) }, normal = M.mat3.create();
  const paint = (t, w = 64, h = 64, whole = false) => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = w; c.height = h; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = !whole && (x + y * 3 + t) % 7 === 0 ? 'rgb(255,0,255)' : 'rgb(' + [x * 32 + t * 40, y * 32 + t * 70, (x ^ y) * 32 + t * 20].map(v => v % (whole ? 200 : 256)) + ')'; g.fillRect(x * w / 8, y * h / 8, w / 8, h / 8); } return c.toDataURL(); }; // 洋紅＝洞：邊緣內插出半透明，先後畫錯顏色就不一樣。whole＝沒有洞：顏色不超過 200，不會剛好落在去背的範圍
  // ?bed：地面全紅。左邊一張有洞的海報和「後面才畫的牆」同一平面（牆在名單裡，照原本先後）；右邊草地（沒洞）上 0.004 格放有洞的花——普隆德拉噴水池旁的花圃：花原本先畫，邊緣半透明那一圈會混到底下的地面
  const BED = location.search === '?bed', tint = (color, holed = false) => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 64; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = holed && (x + y * 3) % 5 === 0 ? 'rgb(255,0,255)' : color; g.fillRect(x * 8, y * 8, 8, 8); } return c.toDataURL(); };
  const bed = () => { const flat = (x0, z0, x1, z1, y) => [[x0, z0, 0, 0], [x1, z0, 1, 0], [x1, z1, 1, 1], [x1, z1, 1, 1], [x0, z1, 0, 1], [x0, z0, 0, 0]].flatMap(([x, z, u, v]) => [x, y, z, 0, -1, 0, u, v, 1]), parts = [flat(58, 38, 70, 50, -9), flat(58, 38, 70, 50, -9), flat(60, 60, 68, 68, -9.004), flat(58, 58, 70, 70, -9)]; return { buffer: new Float32Array(parts.flat()), infos: ['poster.bmp', 'GLST-cstle7_1.bmp', 'flower.bmp', 'soil.bmp'].map((n, i) => ({ filename: 'data/texture/'.replaceAll('/', String.fromCharCode(92)) + n, vertOffset: i * 6, vertCount: 6 })) }; };
  { const on = location.search !== '?off'; Object.assign(C.MAP, { first: on, plain: on, top: on }); } // 三刀的開關（odin-map-chunks.mjs MAP）
  Client.loadFile = (path, ok) => ok(paint(path.endsWith('a.bmp') ? 11 : 12)); // 會動的模型自己要貼圖
  const fresh = () => { const G = { ...L.packGround(L.clientCut(T.ground()), { textures: ['a', 'b'], lightmap: { count: 4 }, width: T.W / 2, height: T.H / 2 }), width: T.W / 2, height: T.H / 2, textures: [paint(1, 64, 64, FRONT), paint(2, 64, 64, FRONT)], lightmap: new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 120 + (i * 7) % 130 : (i * 3) % 40)), lightmapSize: 4, tileColor: new Uint8Array(T.W * T.H).map((_, i) => (FRONT && i % 4 === 3 ? 255 : 200 + (i * 13) % 56)), shadowMap: null, waterMesh: T.water() }, m = BED ? bed() : T.models(); if (BED) G.textures = [tint('rgb(220,0,0)'), tint('rgb(220,0,0)')]; G.meshVertCount = G.index.length; G.waterVertCount = G.waterMesh.length / 5; m.infos.forEach((x, i) => { x.texture = BED ? tint(['rgb(240,240,240)', 'rgb(40,60,220)', 'rgb(240,240,240)', 'rgb(0,170,0)'][i], i % 2 === 0) : paint(i, T.SHEETS[i][1], T.SHEETS[i][2], FRONT && (i < 5 || i === 7)); }); /* 第 7 批：貼圖沒洞、但是半透明的 */ return { G, m }; };
  async function world(tag, cut) { // 一個版本：自己的畫布、自己的模組
    const [Ground, Models, Anim, Water] = await Promise.all([get('/Renderer/Map/Ground.js', '?cut' + (cut ? '' : '&whole')), get('/Renderer/Map/Models.js', tag), get('/Renderer/Map/AnimatedModels.js', tag), get('/Renderer/Map/Water.js', tag)]);
    const canvas = Object.assign(document.createElement('canvas'), { width: S, height: S }), gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true }), live = new Set(), n = { draws: 0, points: 0, ups: 0, asked: 0, says: 0, first: 0, plain: 0, clear: 0, stuck: 0 }; let ask = false, plain = 0; // plain：接下來幾筆關混色畫（改前沒洞的那五張）
    for (const [make, drop] of [['createBuffer', 'deleteBuffer'], ['createTexture', 'deleteTexture'], ['createFramebuffer', 'deleteFramebuffer'], ['createVertexArray', 'deleteVertexArray']]) { const a = gl[make].bind(gl), b = gl[drop].bind(gl); gl[make] = () => { const o = a(); live.add(o); return o; }; gl[drop] = o => { live.delete(o); b(o); }; }
    for (const [k, at] of [['drawArrays', 2], ['drawElements', 1]]) { const f = gl[k].bind(gl); gl[k] = (...a) => { const off = plain > 0; if (off) { plain--; gl.disable(gl.BLEND); } if (ask) n.asked++; else { n.draws++; n.points += a[at]; } f(...a); if (off) gl.enable(gl.BLEND); }; }
    const use = gl.useProgram.bind(gl); gl.useProgram = p => { if (plains.has(p)) n.plain++; use(p); }; const say = gl.vertexAttribPointer.bind(gl); gl.vertexAttribPointer = (...a) => { n.says++; say(...a); };
    const up = gl.bufferData.bind(gl); gl.bufferData = (...a) => { if (a[0] === gl.ELEMENT_ARRAY_BUFFER) n.ups++; up(...a); }; const b0 = gl.beginQuery.bind(gl), e0 = gl.endQuery.bind(gl); gl.beginQuery = (...a) => { ask = true; b0(...a); }; gl.endQuery = t => { ask = false; e0(t); };
    const { G, m } = fresh(), water = { mesh: G.waterMesh, vertCount: G.waterVertCount, waveHeight: T.WAVE, waveSpeed: 2, level: T.LEVEL, animSpeed: 3, wavePitch: 50, type: 0, images: Array.from({ length: 32 }, () => paint(5)) };
    if (cut) { Object.assign(m, L.sharedVertices(m)); for (const [type, data] of [['MAP_ALTITUDE', T.altitude()], ['MAP_WORLD', { water }], ['MAP_GROUND', G], ['MAP_MODELS', m]]) C.cutPosted({ type, data }); water.g8lChunks = G.waterChunks; if (!G.chunks || !m.chunks || !G.waterChunks) throw new Error('沒有切塊資料'); }
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.viewport(0, 0, S, S); gl.clearColor(0.1, 0.1, 0.1, 1);
    Ground.init(gl, G); Models.init(gl, m); if (!BED) for (const d of T.animated(M)) Anim.add(gl, d); Water.init(gl, water); for (let i = 0; i < 400 && (await import('/odin-rbl-textures.mjs')).texturesLoading(); i++) await new Promise(ok => setTimeout(ok, 5));
    const dome = gl.createProgram(); for (const [t, code] of [[gl.VERTEX_SHADER, '#version 300 es\\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 1.0, 1.0); }'], [gl.FRAGMENT_SHADER, '#version 300 es\\nprecision highp float; out vec4 o; void main() { o = vec4(gl_FragCoord.xy / 224.0, 0.9, 1.0); }']]) { const x = gl.createShader(t); gl.shaderSource(x, code); gl.compileShader(x); gl.attachShader(dome, x); } gl.linkProgram(dome);
    const sky = () => { gl.useProgram(dome); gl.depthMask(false); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true); };
    const frame = (c, tick, front = FRONT) => { gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); Camera.focus.set(c.focus); const loose = () => { if (gl.getParameter(gl.VERTEX_ARRAY_BINDING) !== null) n.stuck++; }; if (front && cut && Models.g8lSolids(gl, c.view, c.proj, normal, fog, light)) n.first++; if (cut) { Ground.g8lUse(gl, true); n.clear += Number(Ground.g8lClear(gl, c.view, c.proj)); } if (front) { gl.disable(gl.BLEND); gl.depthFunc(gl.LESS); } /* 沉浸時正式的地面也不混色、更近才畫（odin-gfx.mjs）；兩邊都這樣，比的是房子、地面、天空、樹葉的先後 */ const args = [gl, c.view, c.proj, normal, fog, light], ground = () => Ground.render(...args); if (cut && !front) C.groundPass(gl, false, ground, { Ground, Models }, args); else ground(); loose(); gl.enable(gl.BLEND); gl.depthFunc(gl.LEQUAL); if (front) sky(); plain = front && !cut ? 5 : 0; Models.render(gl, c.view, c.proj, normal, fog, light); loose(); Anim.render(gl, c.view, c.proj, normal, fog, light, tick); Water.render(gl, c.view, c.proj, fog, light, tick); const px = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    const head = frame(T.camera(M, { at: [64, 0, 56] }), 0, false); for (let i = 1; i < 12; i++) frame(T.camera(M, { at: [64, 0, 56] }), i * 16); // 貼圖疊每格搬一疊，先搬完。head：第一格（照平常的先後，順便暖機）的畫面
    const warm = n.plain; /* 前 12 格裡換到不會丟點的那一份幾次：不抬頭時＝編好時跟它說貼圖疊在哪一次、在畫面外暖一次 */ return { gl, n, live, frame, warm, head, chunks: Ground.g8lMesh, free() { Ground.free(gl); Models.free(gl); Anim.free(gl); Water.free(gl); } };
  }
  Graphics.occluderFade = 'off'; if (BED) {
    const w = await world('?cut', true), see = (z, front) => w.frame(T.camera(M, { at: [64, -9, z], pitch: 230, dist: 20, fov: 40, aspect: 1 }), 0, front).slice(), count = ok => { let n = 0; for (let y = 70; y < 154; y++) for (let x = 70; x < 154; x++) if (ok((y * S + x) * 4)) n++; return n; }, red = px => count(i => px[i] > px[i + 1] + 50 && px[i] > px[i + 2] + 50); /* 只看畫面中央：牆、草地蓋滿那一塊（外面的天空兩種畫法不同） */ w.n.first = 0;
    const [a, b, c, d] = [see(44, false), see(44, true), see(64, false), see(64, true)]; const off = count(i => Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 0), white = count(i => a[i] > 120 && a[i + 1] > 120), blue = count(i => a[i + 2] > a[i] + 40);
    Object.assign(out, { bed: { tie: off, poster: white, wall: blue, first: w.n.first, leak: [red(c), red(d)], error: w.gl.getError() } }); w.free();
  } else {
  const A = await world('', false), B = await world('?cut', true), rows = [];
  const differ = (a, b) => { let off = 0, tiny = 0, lit = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); if (d > (FRONT ? 1 : 0)) off++; else if (d) tiny++; if (a[i] !== 26 || a[i + 1] !== 26) lit++; } return { off, tiny, lit }; };
  const same = (name, c, tick) => { for (const w of [A, B]) Object.assign(w.n, { draws: 0, points: 0, ups: 0, says: 0, first: 0, plain: 0, clear: 0 }); const px = differ(A.frame(c, tick), B.frame(c, tick)); rows.push({ name, ...px, a: { ...A.n }, b: { ...B.n } }); };
  const spot = (kind, yaw, x = 60, z = 52) => T.camera(M, { at: [x, T.hill(x, z) - 1.5, z], yaw, aspect: 1, ...{ down: { pitch: 230, dist: 45, fov: 22 }, level: { pitch: 184, dist: 9, fov: 60 }, up: { pitch: 152, dist: 6, fov: 80 } }[kind] });
  for (const kind of ['down', 'level', 'up']) for (let d = 0; d < 8; d++) same(kind + d, spot(kind, d * 45 + 9), 4000 + d * 137);
  for (let i = 0; i < 40; i++) same('move' + i, spot('level', 20 + i * 3, 50 + i * 0.6, 60 - i * 0.4), 9000 + i * 16); // 會動的鏡頭：沿用上次挑的那幾格也不准漏
  // 遮擋詢問：同一個鏡頭，兩邊各問一次，等答案（淡化的強度有沒有動）
  Graphics.occluderFade = 'dither'; Camera.state = Camera.states.isometric; const asks = [];
  for (let i = 0; i < 24 && !FRONT; i++) {
    const [x, z, empty] = i < 21 ? [12 + (i * 37) % 104, 12 + (i * 29) % 88, false] : [[6, 93, true], [9, 99, true], [39, 6, true]][i - 21], c = T.camera(M, { at: [x, T.hill(x, z) - 1.3, z], yaw: empty ? x * 7 + z * 3 : i * 53, pitch: empty ? 184 : [225, 192, 184][i % 3], dist: empty ? 5 : [50, 14, 8][i % 3], fov: 40, aspect: 1 }), got = []; // 最後三個站位旁邊什麼都沒有
    for (const w of [A, B]) { w.n.asked = 0; Fade.free(w.gl); Fade.beginFrame(w.gl, c.view, 1000); w.frame(c, 5000); w.gl.flush(); let left = 0; const ask = w.gl.getQueryParameter.bind(w.gl); w.gl.getQueryParameter = (q, p) => { const v = ask(q, p); if (p === w.gl.QUERY_RESULT) left++; return v; }; for (let k = 0; k < 400 && left < 2; k++) { await new Promise(ok => setTimeout(ok, 2)); Fade.beginFrame(w.gl, c.view, 1016 + k * 16); } delete w.gl.getQueryParameter; got.push([Fade.getStrength() > 0, left, w.n.asked]); Fade.free(w.gl); }
    asks.push(got);
  }
  let faded = null; if (FRONT) { const was = Fade.opaqueMode; Fade.opaqueMode = () => Fade.MODE.DITHER; B.n.plain = 0; B.frame(spot('level', 9), 4000); faded = B.n.plain; Fade.opaqueMode = was; } // 正在淡化（要丟點）的那一格
  const left = [A, B].map(w => ({ element: w.gl.getParameter(w.gl.ELEMENT_ARRAY_BUFFER_BINDING) !== null || w.gl.getParameter(w.gl.VERTEX_ARRAY_BINDING) !== null, unit: w.gl.getParameter(w.gl.ACTIVE_TEXTURE) - w.gl.TEXTURE0, error: w.gl.getError(), mesh: Boolean(w.chunks?.chunks?.pick && w.chunks.vertices && w.chunks.stride === 36) })); A.free(); B.free();
  Object.assign(out, { plains: plains.size, warm: [A.warm, B.warm], head: differ(A.head, B.head), faded, stuck: A.n.stuck + B.n.stuck, rows, asks, left, live: [A.live.size, B.live.size], after: Boolean((await get('/Renderer/Map/Ground.js', '?cut')).g8lMesh) });
  }
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, mutate = null; // mutate(路徑, 原文) → 換過的原文（變異）
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname), cut = url.searchParams.has('cut'), send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (path === '/') { send('text/html', PAGE); return; }
    if (path === '/town.mjs') { send('text/javascript', readFileSync(join(import.meta.dirname, 'lib/map-chunks-town.mjs'))); return; }
    const file = normalize(join(DASH, path)); if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try {
      let body = readFileSync(file); const name = path.replace('/vendor/rbl/', ''), text = () => body.toString('utf8');
      if (cut && name === 'Renderer/Map/Ground.js') body = groundUploadFill(text()).replace("'./Ground.vs.raw.js'", "'./Ground.vs.raw.js?cut'");
      if (cut && name === 'Renderer/Map/Ground.vs.raw.js') body = groundVsFill(text());
      if (cut && name === 'Renderer/Map/Models.js') body = modelFill(text()).replace(`'../${GLSL.slice(9)}.vs.raw.js'`, `'../${GLSL.slice(9)}.vs.raw.js?cut'`).replace(`'../${GLSL.slice(9)}.fs.raw.js'`, `'../${GLSL.slice(9)}.fs.raw.js?cut'`);
      if (cut && name.startsWith(GLSL)) body = modelGlslFill(name, text()).replace('uniform sampler2D uDiffuse;', 'void g8lSmall(float y) {} uniform sampler2D uDiffuse;'); // 淡化規則這裡兩邊都用原廠那份，才比得出一個點都不差；「小東西整個一起淡」那一步空著，它自己的測試在 test-g211-odin-floor-fade.mjs
      if (cut && /^Renderer\/Map\/(AnimatedModels|Water)\.js$/.test(name)) body = chunkFill(name, text());
      if (mutate) body = mutate(path + (cut ? '?cut' : ''), body.toString()) ?? body;
      send(['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream', body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function bedRules() {
  const page = await browser.newPage(); let r; try { await page.goto(`${base}?bed`); await page.waitForFunction(() => window.__out?.done, null, { timeout: 120000 }); r = await page.evaluate(() => window.__out); } finally { await page.close(); }
  if (r.error) throw new Error(r.error); const { tie, poster, wall, first, leak, error } = r.bed; assert.deepEqual([first, error], [2, 0], '草地真的先畫了');
  assert.deepEqual([tie, poster, wall], [0, 0, 84 * 84], '同一平面：牆照原本的先後後畫，把海報整張蓋掉，一個像素都不變'); assert.ok(leak[0] > 100, `對照：照舊的先後，花的邊緣會混到底下的紅地（${leak[0]} 點）`); assert.equal(leak[1], 0, `沒洞的先畫：花的邊緣混到的是草地，不漏紅（${leak[1]} 點）`); return leak;
}
async function rules(kind = '') { // kind：''＝三刀都開；front＝都開、照沉浸的先後畫；off＝都關（?map=old）
  const front = kind === 'front', on = kind !== 'off';
  const page = await browser.newPage(); let r;
  try { await page.goto(base + (kind && `?${kind}`)); await page.waitForFunction(() => window.__out?.done, null, { timeout: 120000 }); r = await page.evaluate(() => window.__out); } finally { await page.close(); }
  if (r.error) throw new Error(r.error); // 不是斷言：變異寫壞、頁面報錯不算紅
  assert.equal(r.stuck, 0, '頂點排法畫完就解開');
  assert.deepEqual(r.rows.filter(x => x.off).map(x => `${x.name}：${x.off} 個像素`), [], '每一格逐像素相同'); assert.ok(r.rows.every(x => x.tiny <= 3), `差 1 階的點：${Math.max(...r.rows.map(x => x.tiny))}`); assert.equal(r.rows.length, 64); assert.ok(r.rows.every(x => x.lit > 224 * 224 / 10), '每一格都真的有畫面');
  assert.ok(r.head.off === 0 && r.head.tiny <= 3 && r.head.lit > 224 * 224 / 10, `暖機那一格的畫面也一樣（差 ${r.head.off} 個像素）`);
  const sum = (kind, side, key) => r.rows.filter(x => x.name.startsWith(kind)).reduce((a, x) => a + x[side][key], 0);
  for (const [kind, times] of [['down', 5], ['level', 2], ['up', 2]]) assert.ok(sum(kind, 'a', 'points') > times * sum(kind, 'b', 'points'), `${kind}：送的點數 ${sum(kind, 'a', 'points')} → ${sum(kind, 'b', 'points')}`);
  assert.ok(r.rows.every(x => x.b.draws <= x.a.draws), '沒有一格的筆數變多'); assert.ok(front || sum('level', 'b', 'draws') * 2 < sum('level', 'a', 'draws'), `筆數少一半以上（${sum('level', 'a', 'draws')} → ${sum('level', 'b', 'draws')}）`);
  assert.ok(r.rows.every(x => x.a.says >= 6 && x.b.says <= 2), `房子的頂點怎麼排只說一次（每格 ${r.rows[0].a.says} → ${r.rows[0].b.says}，剩下的是水面；地面兩邊都用替換過的檔）`);
  assert.ok(sum('move', 'b', 'ups') > 0 && sum('move', 'b', 'ups') < 40 * 4 * 0.6, `動的時候不用每格重送（${sum('move', 'b', 'ups')}）`);
  assert.equal(r.plains, front ? 2 : Number(on), '不會丟點的：要用到才編（地面貼圖沒洞、沒洞的房子各一份），關著一份都不編'); assert.ok(r.rows.every(x => x.a.plain === 0 && x.b.plain === (front ? 2 : 0)), `不會丟點的那一份：地面貼圖沒洞才用、只畫沒洞的房子（${r.rows[0].b.plain}）`); assert.ok(r.rows.every(x => x.b.clear === Number(front)), '地面有洞、格色半透明時不能當成不透明'); if (!front) assert.deepEqual(r.warm, [0, on ? 2 : 0], '不抬頭：貼圖到齊後在畫面外暖一次，只暖一次'); if (front) assert.equal(r.faded, 1, '正在淡化時，房子用會丟點的');
  if (front) { assert.ok(r.rows.every(x => x.b.first === 1 && x.a.first === 0), '每一格沒洞的都先畫了'); assert.deepEqual([r.left[1].element, r.left[1].error, r.live], [false, 0, [0, 0]]); return null; }
  assert.deepEqual(r.asks.map(([, b]) => b[0]), r.asks.map(([a]) => a[0]), '遮擋詢問：答案和整張畫一遍一樣'); const hit = r.asks.filter(([a]) => a[0]).length; assert.ok(hit >= 4 && hit <= 20 && r.asks.every(([a, b]) => a[1] >= 2 && b[1] >= 2), `樣本有擋到也有沒擋到（${hit}／24）`);
  assert.ok(r.asks.reduce((s, [, b]) => s + b[2], 0) * 4 < r.asks.reduce((s, [a]) => s + a[2], 0), '問的時候只送旁邊那幾筆');
  assert.ok(r.asks.every(([a, b]) => b[2] > 0 || !a[0]), '旁邊一個模型都沒有的時候，整張畫一遍的答案也一定是沒擋（這時連顯示卡都不用問）'); assert.ok(r.asks.filter(([, b]) => b[2] === 0).length >= 3, '樣本要有旁邊真的空的');
  assert.deepEqual(r.left, [{ element: false, unit: 0, error: 0, mesh: false }, { element: false, unit: 0, error: 0, mesh: true }], '不留編號緩衝、貼圖格、0 個 GL 錯誤；地面切塊對外拿得到'); assert.deepEqual([r.live, r.after], [[0, 0], false], '離圖：緩衝、貼圖、畫框全部還');
  return { hit, points: ['down', 'level', 'up'].map(k => `${k} ${Math.round(sum(k, 'a', 'points') / 8)} → ${Math.round(sum(k, 'b', 'points') / 8)} 點、${sum(k, 'a', 'draws') / 8} → ${sum(k, 'b', 'draws') / 8} 筆`) };
}
test('FPS-8 切塊＋貼圖疊：每一格和原廠逐像素相同，送的點與筆數變少', { timeout: 150_000 }, async () => { const r = await rules(); console.log(r.points.join('｜'), `｜遮擋 ${r.hit}／24 格有擋到`); });
test('FPS-9：沒洞的房子先畫、再畫地面與天空、最後才是有洞的，畫面一樣', { timeout: 150_000 }, async () => { await rules('front'); });
test('三刀都關（?map=old）：每一格和原廠逐像素相同，不多編程式', { timeout: 150_000 }, async () => { await rules('off'); });

test('沒洞的先畫：同一平面的照原本先後；花圃（花在草地上 0.004 格）邊緣混到草地、不漏出底下的地面', { timeout: 150_000 }, async () => { const [was, now] = await bedRules(); console.log(`花圃邊緣漏出地面的點：${was} → ${now}`); });

const swap = (at, from, to) => (path, text) => { if (path !== at) return null; assert.equal(text.split(from).length, 2, `變異錨點：${from}`); return text.replace(from, () => to); };
const CH = '/odin-map-chunks.mjs', ST = '/odin-map-stacks.mjs', MAP = n => `/vendor/rbl/Renderer/Map/${n}.js?cut`, SH = k => `/vendor/rbl/${GLSL}.${k}.raw.js?cut`;
const MUTANTS = [
  ['故意少畫一塊', swap(CH, '    return n;\n  }\n  return {', '    return Math.max(0, n - 1);\n  }\n  return {')],
  ['鏡頭動了沒重挑', swap(CH, 'if (!(a * corner[k] + b * corner[k + 1] + c * corner[k + 2] >= 0)) return false;', ';')],
  ['詢問少送一塊', swap(CH, 'fill(gl, sight, n); return sight;', 'fill(gl, sight, Math.max(0, n - 1)); return sight;')],
  ['疊錯層', swap(ST, 'gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i,', 'gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i ? i - 1 : list.length - 1,')],
  ['疊起來的濾法不一樣', swap(ST, 'plain(gl.TEXTURE_2D_ARRAY, gl.LINEAR);', 'plain(gl.TEXTURE_2D_ARRAY, gl.NEAREST);')],
  ['著色器讀錯疊', swap(SH('fs'), 'texture(uG8lStack[1], p)', 'texture(uG8lStack[0], p)')],
  ['第幾張貼圖差一', swap(SH('vs'), 'ivec2(int(g8lBatch) - 1, 0)', 'ivec2(int(g8lBatch), 0)')],
  ['透明度沒解開', swap(SH('vs'), 'vAlpha = g8lF > 0.0 || g8lA > 254.5 ? 1.0 : g8lA / 255.0;', 'vAlpha = 1.0;')],
  ['畫疊好的沒換掉第 0 格的圖', swap(CH, 'if (stacks?.has(b)) {', 'if (stacks && b > 1) {')],
  ['會動的模型少畫', swap(MAP('AnimatedModels'), 'if (g8lSeen && !g8lSeen.batches.length) {', 'if (g8lSeen && g8lSeen.batches.length < 2) {')],
  ['水面少畫', swap(MAP('Water'), 'if (g8lSeen && !g8lSeen.batches.length) {', 'if (g8lSeen) {')],
  ['地面沒還', swap(MAP('Ground'), '_g8lChunks?.free(gl);', '')],
  ['頂點排法每格重說', swap(MAP('Models'), 'const g8lFresh = !_g8lVao;', 'const g8lFresh = true;')], ['頂點排法沒還', swap(MAP('Ground'), 'gl.deleteVertexArray(_g8lVao);', '')], ['畫完沒解開', swap(MAP('Models'), '\tgl.bindVertexArray(null);\n', '')],
  ['貼圖疊沒還', swap(MAP('Models'), '_g8lStacks?.free();', '')],
  ['有洞的先畫', swap(CH, 's.split ? [1, 0] : [0]', 's.split ? [0, 1] : [0]'), true], ['有洞的當成沒洞', swap('/odin-rbl-textures.mjs', 'if (d[i + 3] !== 255) whole = false;', ''), true], ['半透明的也先畫', swap(MAP('Models'), '!o.thin && ', ''), true],
  ['地面有洞也用不會丟點的', swap(MAP('Ground'), 'g8lWhole &&= success && this.g8lWhole === true;', '')], ['淡化時也用不會丟點的', swap(MAP('Models'), 'if (OccluderFade.opaqueMode() === OccluderFade.MODE.OFF) {', 'if (OccluderFade) {'), true], ['另一份沒說貼圖疊在哪', swap(CH, 'main.g8lTell?.(p); ', ''), true], ['不會丟點的那份用完沒換回來', swap(MAP('Models'), '\t_program = main;\n', ''), true],
  ['暖機後把房子當成先畫了', swap(MAP('Models'), '_g8lAhead = !warm;', '_g8lAhead = true;'), true], ['每格都暖', swap(MAP('Models'), '\t_g8lWarm = true;\n', '')],
  ['剩下的沒畫', swap(CH, 'i1 = part === 1 ? s.ahead : s.batches.length', 'i1 = s.ahead || s.batches.length'), true], ['先畫的時候照樣混色', swap(MAP('Models'), '\tgl.disable(gl.BLEND);\n', '\tgl.blendFunc(gl.ONE, gl.ONE);\n'), true],
];
for (const [name, fn, front] of MUTANTS) test(`變異 ${name} 必須紅`, { timeout: 150_000 }, async () => {
  mutate = fn; try { await assert.rejects(rules(front ? 'front' : ''), error => { assert.equal(error.code, 'ERR_ASSERTION', error.message); console.log(`  ${name} → ${error.message.match(/.*/)[0].slice(0, 60)}`); return true; }); } finally { mutate = null; }
});
for (const [name, fn] of [['名單沒用到（同平面的也提前）', swap(CH, 'if (TIED.has(', 'if (!TIED.size && TIED.has(')], ['沒洞的沒先畫', swap(CH, 's.split ? [1, 0] : [0]', '[0, 1]')]]) test(`變異 ${name} 必須紅`, { timeout: 150_000 }, async () => {
  mutate = fn; try { await assert.rejects(bedRules(), error => { assert.equal(error.code, 'ERR_ASSERTION', error.message); return true; }); } finally { mutate = null; }
});
