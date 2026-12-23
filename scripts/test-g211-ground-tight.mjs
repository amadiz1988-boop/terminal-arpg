/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 phone-std 8d：地面圖集與光照圖用剛好的長寬、沒有顏色的光照圖只送明暗（odin-rbl-worker-loads.mjs lightmapImage、gen-odin-rbl-bundle.mjs GROUND_SWAPS／groundUpload）。
// 真 Chromium WebGL2＋真 vendor 模組：同一份合成 GND（有前牆、右牆、起伏、多張貼圖、最後一列沒填滿的光照圖）用原檔和換過的檔各「解析 → 編譯 → 上傳 → 畫」一次，
// 同一個斜角鏡頭逐像素比。只准差捨入（1 階）；上傳的長寬與格式照表。變異：任何一半沒換、把有顏色的當沒顏色、貼錯位置都要紅。
// phone-std A2（12/22）：地面一個面 4 點＋6 個編號、貼圖座標與法線改整數（packGround）；模型同一批裡逐位元相同的點只留一份＋編號（sharedVertices）。同一頁一起比：地面照舊最多 1 階，模型要零差。
// 真圖（1067 張的省量、逐位元與座標誤差、正式版場景對照）見 g211-phone-std/REPORT.md。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { groundFill, groundUploadFill, groundVsFill, modelFill } from './gen-odin-rbl-bundle.mjs';
import { sharedVertices } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs'; // 對角線（clientCut，test-g211-ground-cut.mjs 驗）：對照組的原檔也換成同一種切法，這支量的是瘦身
import { vertexTable } from '../ops/ro-stack/dashboard/odin-gfx.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
// [名稱, 貼圖張數, 光照格數, 光照有沒有顏色, 改後的圖集長寬, 改後的光照圖長寬, 改後的光照格式]；原廠一律補到 2 的次方、RGBA
export const CASES = [
  ['沒有顏色的光照', 5, 12, false, [516, 774], [24, 32], 'ALPHA'],
  ['有顏色的光照', 7, 37, true, [774, 774], [48, 56], 'RGBA'],
  ['剛好 2 的次方', 1, 16, true, [258, 258], [32, 32], 'RGBA'],
];
const GL = { ALPHA: 6406, RGBA: 6408 };

// GND 1.7（Loaders/Ground.js 的讀法）：W×H 格，每格上面有磚，一部分有前牆與右牆，高度起伏
function makeGnd({ textures, lights, colored }, W = 10, H = 9) {
  let s = 11; const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const TILES = 24, size = 18 + 8 + textures * 8 + 16 + lights * 256 + 4 + TILES * 40 + W * H * 28, b = new DataView(new ArrayBuffer(size)); let p = 0;
  const u8 = v => b.setUint8(p++, v), u16 = v => { b.setUint16(p, v, true); p += 2; }, i32 = v => { b.setInt32(p, v, true); p += 4; }, f32 = v => { b.setFloat32(p, v, true); p += 4; };
  for (const c of 'GRGN') u8(c.charCodeAt(0)); u8(1); u8(7); i32(W); i32(H); f32(10);
  i32(textures); i32(8); for (let t = 0; t < textures; t++) for (const c of `t${t}.bmp`.padEnd(8, '\0')) u8(c.charCodeAt(0));
  i32(lights); i32(8); i32(8); i32(1);
  for (let l = 0; l < lights; l++) { for (let k = 0; k < 64; k++) u8(120 + ((l * 31 + k * 5) % 130)); for (let k = 0; k < 192; k++) u8(colored && l === lights - 1 - (k % 3) % lights ? 8 + (k % 40) : colored && l % 5 === 4 ? (k * 3) % 60 : 0); } // 顏色只在後面幾格：只看第一格的判斷會錯
  i32(TILES);
  for (let t = 0; t < TILES; t++) { const a = (t % 4) * 0.25, d = a + 0.25; for (const v of [a, d, a, d, 0, 0, 0.5, 0.5]) f32(v); u16(t % textures); u16(t % lights); for (const v of [200 + t, 230, 255 - t * 3, 255]) u8(v); } // BGRA
  for (let i = 0; i < W * H; i++) { for (let k = 0; k < 4; k++) f32(-rnd() * 14); i32(i % TILES); i32(i % 3 ? -1 : (i * 7) % TILES); i32(i % 4 ? -1 : (i * 5) % TILES); }
  assert.equal(p, size); return Buffer.from(b.buffer);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl', q = new URL(location.href).searchParams;
  const [{ default: Prefs }, { default: M }] = await Promise.all([V + '/Preferences/Map.js', V + '/Utils/gl-matrix.js'].map(u => import(u)));
  Prefs.smoothlight = 1; // 不分 16 階：分階的邊界上，捨入會變成整整一階（16），那不是這支要量的
  const S = 384, gnd = await (await fetch('/case.gnd?i=' + q.get('i'))).arrayBuffer();
  const view = M.mat4.create(), proj = M.mat4.create(), normal = M.mat3.create();
  M.mat4.perspective(40, 1, 1, 400, proj); // Utils/gl-matrix.js：度、輸出在最後
  M.mat4.translate(view, view, [0, 0, -34]); M.mat4.rotateX(view, view, 0.95); M.mat4.rotateY(view, view, 0.5); M.mat4.translate(view, view, [-10, 1, -9]);
  const light = { direction: new Float32Array([0.3, -0.8, 0.5]), opacity: 1, ambient: new Float32Array([0.35, 0.35, 0.4]), diffuse: new Float32Array([0.8, 0.75, 0.7]), env: new Float32Array([1, 1, 1]) };
  const fog = { use: false, exist: false, near: 1, far: 2, color: new Float32Array(3) };
  const paint = t => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 128; // 每張貼圖不同、有細節：座標偏一點就看得出來
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { g.fillStyle = 'rgb(' + [(x * 16 + t * 40) % 256, (y * 16 + t * 70) % 256, ((x ^ y) * 16 + t * 20) % 256] + ')'; g.fillRect(x * 8, y * 8, 8, 8); } return c.toDataURL(); };
  async function shot(tag) {
    const [{ default: GND }, { default: Ground }] = await Promise.all([import(V + '/Loaders/Ground.js' + tag), import(V + '/Renderer/Map/Ground.js' + tag)]);
    const canvas = Object.assign(document.createElement('canvas'), { width: S, height: S }), gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    const up = [], tex = gl.texImage2D.bind(gl); let atlas = null; const ready = new Promise(ok => { atlas = ok; });
    gl.texImage2D = (...a) => { tex(...a); if (a.length === 6) { up.push(['atlas', a[5].width, a[5].height, a[2]]); atlas(); } else up.push(['data', a[3], a[4], a[2], a[8]?.length ?? 0]); };
    const buf = gl.bufferData.bind(gl); let vertexBytes = 0; gl.bufferData = (t, d, u) => { vertexBytes += typeof d === 'number' ? d : d.byteLength; buf(t, d, u); };
    const data = new GND(gnd.slice(0)).compile(5, 1); if (!tag) (await import('/odin-rbl-worker-loads.mjs')).clientCut(data.mesh);
    data.textures = data.textures.map((_, t) => paint(t));
    Ground.init(gl, data); await ready;
    gl.viewport(0, 0, S, S); gl.enable(gl.DEPTH_TEST); gl.clearColor(0.1, 0.1, 0.1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    Ground.render(gl, view, proj, normal, fog, light);
    const px = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const r = { px, up, vertexBytes, vertCount: data.meshVertCount, meshBytes: data.mesh.byteLength, error: gl.getError() }; Ground.free(gl); return r;
  }
  // 模型：原廠逐點畫、換過的照編號畫。三個貼圖批次；第二批有一個盒子和第一批逐位元相同（跨批不能共用）；第三批法線是 NaN（真客戶端有）
  const quad = (c, n, a, du) => { const v = (i, u, w) => [...c[i], ...n, u + du, w, a], p = v(0, 0, 0), q = v(1, 1, 0), r = v(2, 1, 1), t = v(3, 0, 1); return [...p, ...q, ...r, ...r, ...t, ...p]; };
  const box = (x, z, w, h, a, du = 0) => [...quad([[x, 0, z], [x + w, 0, z], [x + w, -h, z], [x, -h, z]], [0, 0, -1], a, du), ...quad([[x + w, 0, z], [x + w, 0, z + w], [x + w, -h, z + w], [x + w, -h, z]], [1, 0, 0], a, du), ...quad([[x, -h, z], [x + w, -h, z], [x + w, -h, z + w], [x, -h, z + w]], [0, -1, 0], a, du)];
  async function solid(tag) {
    const { default: Models } = await import(V + '/Renderer/Map/Models.js' + tag), { sharedVertices } = await import('/odin-rbl-worker-loads.mjs' + tag);
    const canvas = Object.assign(document.createElement('canvas'), { width: S, height: S }), gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true }), soup = [], infos = [];
    const put = list => { infos.push({ filename: 'm' + infos.length, vertOffset: soup.length / 9, vertCount: list.length / 9, texture: paint(infos.length) }); soup.push(...list); };
    put([...box(1, 1, 4, 6, 1), ...box(9, 2, 3, 4, 1, 0.25)]); put([...box(2, 9, 4, 5, 0.5), ...box(1, 1, 4, 6, 1), ...box(12, 9, 3, 8, 0.8)]); put(quad([[8, -1, 6], [14, -1, 6], [14, -5, 8], [8, -5, 8]], [NaN, NaN, NaN], 1, 0));
    let bytes = 0, tex = 0; const buf = gl.bufferData.bind(gl), up = gl.texImage2D.bind(gl); gl.bufferData = (t, d, u) => { bytes += d.byteLength; buf(t, d, u); }; gl.texImage2D = (...x) => { up(...x); tex++; };
    const data = { buffer: new Float32Array(soup), infos }; if (tag) Object.assign(data, sharedVertices(data));
    Models.init(gl, data); for (let i = 0; i < 400 && tex < infos.length; i++) await new Promise(ok => setTimeout(ok, 10));
    gl.viewport(0, 0, S, S); gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0.1, 0.1, 0.1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    Models.render(gl, view, proj, normal, fog, light);
    const px = new Uint8Array(S * S * 4), left = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING) !== null; gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px); const error = gl.getError(); Models.free(gl); return { px, bytes, tex, left, error, corners: soup.length / 9 };
  }
  const m0 = await solid(''), m1 = await solid('?tight'); let mOff = 0, mLit = 0; for (let i = 0; i < m0.px.length; i++) if (m0.px[i] !== m1.px[i]) mOff++; for (let i = 0; i < m0.px.length; i += 4) if (m0.px[i] !== 26 || m0.px[i + 1] !== 26) mLit++;
  const a = await shot(''), b = await shot('?tight');
  let max = 0, off = 0, lit = 0; for (let i = 0; i < a.px.length; i += 4) { let d = 0; for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.px[i + k] - b.px[i + k])); if (d) off++; max = Math.max(max, d); if (a.px[i] !== 26 || a.px[i + 1] !== 26) lit++; }
  const strip = ({ px, ...r }) => r; Object.assign(out, { max, off, lit, total: S * S, a: strip(a), b: strip(b), models: { off: mOff, lit: mLit, a: strip(m0), b: strip(m1) } });
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, mutate = null; // mutate(路徑, 原文) → 換過的原文（變異）
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname), send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (path === '/') { send('text/html', PAGE); return; }
    if (path === '/case.gnd') { const [, textures, lights, colored] = CASES[Number(url.searchParams.get('i'))]; send('application/octet-stream', makeGnd({ textures, lights, colored })); return; }
    const file = normalize(join(DASH, path)); if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try {
      let body = readFileSync(file); const tight = url.searchParams.has('tight');
      if (tight && path.endsWith('/Loaders/Ground.js')) body = groundFill(body.toString('utf8'));
      if (tight && path.endsWith('/Renderer/Map/Ground.js')) body = groundUploadFill(body.toString('utf8')).replace("'./Ground.vs.raw.js'", "'./Ground.vs.raw.js?tight'");
      if (tight && path.endsWith('/Renderer/Map/Ground.vs.raw.js')) body = groundVsFill(body.toString('utf8'));
      if (tight && path.endsWith('/Renderer/Map/Models.js')) body = modelFill(body.toString('utf8'));
      if (mutate) body = mutate(path + (tight ? '?tight' : ''), body.toString()) ?? body;
      send(['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream', body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

const pot = n => 2 ** Math.ceil(Math.log2(n));
async function rules(i) {
  const [name, , , , atlas, light, format] = CASES[i], page = await browser.newPage();
  await page.goto(`${base}?i=${i}`); await page.waitForFunction(() => window.__out?.done, null, { timeout: 60000 });
  const r = await page.evaluate(() => window.__out); await page.close();
  assert.equal(r.error, undefined, r.error);
  assert.ok(r.lit > r.total / 4, `${name}：畫面有地面（${r.lit}）`);
  assert.deepEqual([r.a.error, r.b.error], [0, 0], `${name}：0 個 GL 錯誤`);
  assert.ok(r.max <= 1, `${name}：只差捨入，實際最大 ${r.max} 階、${r.off} 個像素`);
  const of = (x, kind) => x.up.find(u => u[0] === kind);
  assert.deepEqual(of(r.a, 'atlas').slice(1, 3), atlas.map(pot), '對照組：原廠補到 2 的次方'); assert.deepEqual(of(r.b, 'atlas').slice(1, 3), atlas, `${name}：圖集剛好的長寬`);
  assert.deepEqual(of(r.b, 'data').slice(1), [...light, GL[format], light[0] * light[1] * (format === 'ALPHA' ? 1 : 4)], `${name}：光照圖長寬、格式、位元組`);
  const faces = r.a.vertCount / 6; assert.deepEqual([r.a.vertexBytes, r.b.vertexBytes], [faces * 288, faces * 168], '一個面 288 → 4 點×36＋6 個編號×4');
  const m = r.models; assert.ok(m.lit > r.total / 10, `模型有畫出來（${m.lit}）`); assert.deepEqual([m.off, m.a.error, m.b.error, m.a.tex, m.b.tex, m.b.left], [0, 0, 0, 3, 3, false], '模型逐像素相同、0 個 GL 錯誤、畫完不留索引緩衝');
  assert.deepEqual([m.a.bytes, m.b.bytes], [m.a.corners * 36, 64 * 36 + m.a.corners * 4], '模型：每個面 6 點剩 4 點');
  return r;
}
for (const [i, [name]] of CASES.entries()) test(`地面（${name}）：畫出來和原廠相同，貼圖用剛好的長寬`, { timeout: 90000 }, async () => { const r = await rules(i); console.log(`最大差 ${r.max} 階、${r.off}／${r.total} 像素；頂點 ${r.a.vertexBytes} → ${r.b.vertexBytes} 位元組`); });

// 不開瀏覽器：去重後照編號展開要和原本逐位元相同；窗戶／樹葉表（gl_VertexID＝編號）查到的值也要和原本一樣
const LOADS_SRC = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8');
function shared(fn) {
  let s = 5; const rnd = n => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) % n, pool = Array.from({ length: 40 }, () => Float32Array.from({ length: 9 }, () => rnd(7) / 4 - 0.5)), alike = (v, k, x) => { const c = v.slice(); c[k] = x; return c; };
  for (let i = 0; i < 9; i++) pool.push(alike(pool[i], i, 9.5)); pool.push(alike(pool[0], 3, 0), alike(pool[0], 3, -0), alike(pool[1], 4, NaN)); // 只差一個數、只差正負零、NaN
  const batches = [300, 3, 900].map(n => Array.from({ length: n }, () => pool[rnd(pool.length)])); batches[1] = batches[0].slice(0, 3); batches.push(Array.from({ length: 500 }, (_, i) => alike(pool[0], 8, i / 500))); // 第四批：只差透明度，在表裡一定會撞在一起
  const buffer = Float32Array.from(batches.flat().flatMap(v => [...v])), infos = []; let at = 0; for (const [i, b] of batches.entries()) { infos.push({ filename: ['data\\texture\\tree.bmp', 'data\\texture\\house.bmp', 'data\\texture\\lamp.bmp', 'data\\texture\\rock.bmp'][i], vertOffset: at + (i ? 3e-13 : 0), vertCount: b.length - (i ? 5e-13 : 0) }); at += b.length; } // 原廠的 長度×(1/9) 會差最後一位
  const before = buffer.slice(), { vertices, index } = fn({ buffer, infos }), bits = f => Buffer.from(f.buffer, f.byteOffset, f.byteLength);
  const back = new Float32Array(buffer.length); for (let v = 0; v < index.length; v++) back.set(vertices.subarray(index[v] * 9, index[v] * 9 + 9), v * 9);
  assert.ok(bits(back).equals(bits(before)), '展開回來逐位元相同'); assert.ok(bits(buffer).equals(bits(before)), '原本那份沒動');
  assert.deepEqual(infos.map(i => [i.vertOffset, i.vertCount]), [[0, 300], [300, 3], [303, 900], [1203, 500]], '起點與點數是整數');
  const distinct = batches.map(b => new Set(b.map(v => bits(v).toString('hex'))).size); assert.deepEqual(infos.map(i => i.kept), distinct, '每批只留不同的點'); assert.deepEqual(infos.map(i => i.keptFrom), distinct.map((_, i) => distinct.slice(0, i).reduce((a, b) => a + b, 0))); assert.equal(vertices.length, 9 * distinct.reduce((a, b) => a + b));
  const scene = { sway: ['tree.bmp'], building: ['house.bmp'], lamp: ['lamp.bmp'], lampGlass: ['lamp.bmp'], windows: { 'house.bmp': [[0, 0, 1, 1]] } }, ground = (x, z) => x + z, kept = infos.map(i => ({ filename: i.filename, vertOffset: i.keptFrom, vertCount: i.kept }));
  const was = vertexTable(before, infos, scene, ground, 64), now = vertexTable(vertices, kept, scene, ground, 64); for (let v = 0; v < index.length; v++) for (let k = 0; k < 4; k++) assert.equal(now.data[index[v] * 4 + k], was.data[v * 4 + k], `第 ${v} 個角的表值`);
}
test('模型去重：展開回來逐位元相同、不同貼圖批次不共用、窗戶與樹葉的表值不變', () => { shared(sharedVertices); });
for (const [name, from, to] of [
  ['少比一個數', 'k < 9 && bits[b + k] === bits[a + k]; k++); if (k === 9) break;', 'k < 8 && bits[b + k] === bits[a + k]; k++); if (k === 8) break;'],
  ['跨批共用', 'table.fill(0, 0, mask + 1); ', ''],
  ['起點差最後一位', 'info.vertOffset = Math.round(info.vertOffset); info.vertCount = Math.round(info.vertCount); ', ''],
  ['留下的起點沒記', 'info.keptFrom = kept;', 'info.keptFrom = 0;'],
]) test(`變異 模型${name} 必須紅`, async () => { assert.equal(LOADS_SRC.split(from).length, 2, `變異錨點：${from}`); const { sharedVertices: bad } = await import(`data:text/javascript;base64,${Buffer.from(LOADS_SRC.replace(from, () => to)).toString('base64')}`); assert.throws(() => shared(bad), error => error instanceof assert.AssertionError || error instanceof RangeError || error instanceof TypeError); });

const swap = (at, from, to) => (path, text) => { if (path !== at) return null; assert.equal(text.split(from).length, 2, `變異錨點：${from}`); return text.replace(from, () => to); };
const LOADS = '/odin-rbl-worker-loads.mjs', DRAW = '/vendor/rbl/Renderer/Map/Ground.js?tight', LOAD = '/vendor/rbl/Loaders/Ground.js?tight', VS = '/vendor/rbl/Renderer/Map/Ground.vs.raw.js?tight', MODEL = '/vendor/rbl/Renderer/Map/Models.js?tight';
const MUTANTS = [
  ['只看第一格有沒有顏色', 1, swap(LOADS, 'plain && i < count; i++)', 'plain && i < 1; i++)')],
  ['一律當沒有顏色', 1, swap(LOADS, 'if (data[k]) { plain = false; break; }', '')],
  ['一律送四個位元組', 0, swap(LOADS, 'const n = plain ? 1 : 4,', 'const n = 4,')],
  ['光照格的列行對調', 1, swap(LOADS, '(k & 7) + (k >> 3) * W', '(k >> 3) + (k & 7) * W')],
  ['上傳的光照圖寬沒換', 1, swap(DRAW, 'const width = Math.round(Math.sqrt(size)) * 8;', 'const width = WebGL.toPowerOfTwo(Math.round(Math.sqrt(size)) * 8);')],
  ['上傳的圖集高沒換', 0, swap(DRAW, 'const atlasHeight = Math.ceil(Math.sqrt(count)) * 258;', 'const atlasHeight = WebGL.toPowerOfTwo(Math.ceil(Math.sqrt(count)) * 258);')],
  ['座標的圖集寬沒換', 0, swap(LOAD, 'const ATLAS_WIDTH = ATLAS_COLS * 258;', 'const ATLAS_WIDTH = 1024;')],
  ['座標的光照圖高沒換', 1, swap(LOAD, 'const l_height = l_count_h * 8;', 'const l_height = 64;')],
  ['地面座標沒換算', 0, swap(VS, 'vTextureCoord *= uG8lUv.xy; ', '')],
  ['地面光照座標沒換算', 1, swap(VS, ' vLightmapCoord *= uG8lUv.zw;', '')],
  ['地塊色座標沒換算', 0, swap(VS, 'aTileColorCoord * uG8lTile;', 'aTileColorCoord;')],
  ['地面法線放錯位', 0, swap(LOADS, 'f[at + k] = mesh[a + k];', 'f[at + k] = mesh[a + (k < 4 ? k : 9 - k)];')],
  ['地面編號接錯', 0, swap(LOADS, 'if (e < v) { index[v] = index[e]; continue; }', 'if (e < v) { index[v] = index[face]; continue; }')],
  ['地面照原本順序畫', 0, swap(DRAW, 'gl.drawElements(gl.TRIANGLES, _vertCount, gl.UNSIGNED_INT, 0);', 'gl.drawArrays(gl.TRIANGLES, 0, _vertCount);')],
  ['模型起點沒乘四', 0, swap(MODEL, '_batches[i].vertOffset * 4', '_batches[i].vertOffset * 0')],
  ['模型索引畫完不還', 0, swap(MODEL, 'gl.disableVertexAttribArray(attribute.aAlpha);\n\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);', 'gl.disableVertexAttribArray(attribute.aAlpha);')],
];
for (const [name, i, fn] of MUTANTS) test(`變異 ${name} 必須紅`, { timeout: 90000 }, async () => {
  mutate = fn; try { await assert.rejects(rules(i), error => error.code === 'ERR_ASSERTION' && !/變異錨點/.test(error.message)); } finally { mutate = null; }
});
