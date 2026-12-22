/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 phone-std B：手機把載好的貼圖就地換成省記憶體的格式（odin-tex-pack.mjs）。真 Chromium、SwiftShader（它真的支援 ASTC，由它解碼取樣當裁判）。
// 規則：①每張自己選：誤差小＝ASTC（每一層縮圖都對得上、洞的邊緣透明值完全不變），雜色壓不好或只壞幾格＝16 位元色（每色最多差 4 階），半透明又壓不好＝不動，拼圖集一律 16 位元色；
// ②換好之前畫的是原圖、換完還是同一個貼圖物件；③一幀最多壓 65536 塊；④別人的狀態（混色、深度、視窗、綁定）原樣還；⑤中途被刪掉的貼圖跳過，緩衝不漏；
// ⑥小圖不壓、不支援或對答案沒過＝整個不用；⑦四個載圖的地方都接上。
// 期望值出處：ASTC 4x4＝每 16 點 16 位元組、RGB565／RGB5_A1＝每點 2 位元組（5 位元一階 8.2，四捨五入最多差 4.1）；品質那條線 36 dB 是同格對照放大 4 倍定的（中控 12/22「肉眼幾乎同等」，圖在 PR 內文）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), TIMEOUT = { timeout: 180000 };
const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
const out = window.__out = {};
try {
  const [M, { default: WebGL }] = await Promise.all([import('/odin-tex-pack.mjs'), import('/vendor/rbl/Utils/WebGL.js')]), gl = document.createElement('canvas').getContext('webgl2');
  out.ext = Boolean(gl.getExtension('WEBGL_compressed_texture_astc'));
  const buffers = new Set(), mk = gl.createBuffer.bind(gl), rm = gl.deleteBuffer.bind(gl); gl.createBuffer = () => { const b = mk(); buffers.add(b); return b; }; gl.deleteBuffer = b => { buffers.delete(b); rm(b); };
  let drawn = 0, tall = 0; const draw = gl.drawArrays.bind(gl), port = gl.viewport.bind(gl); gl.viewport = (x, y, w, h) => { tall = w * h; port(x, y, w, h); }; gl.drawArrays = (...a) => { drawn = Math.max(drawn, tall); draw(...a); };
  const pack = M.createTexPack(gl), done = () => pack.state.astc + pack.state.rgb16 + pack.state.kept; out.check = pack.check(); out.clean = [gl.getError(), buffers.size]; drawn = 0;
  // 圖：磚牆加雜點（不透明）、有洞的葉子、半透明漸層、不是 2 的次方的長條
  const make = (w, h, f) => { const a = new Uint8Array(w * h * 4); let s = 7; const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a.set(f(x, y, rnd), (y * w + x) * 4); return { w, h, a }; };
  const brick = (x, y, r) => { const row = y >> 4, mortar = y % 16 < 2 || (x + (row & 1) * 16) % 32 < 2, n = r() * 14 - 7, k = ((x >> 5) * 7 + row * 13) % 5 * 6; return mortar ? [70 + n, 62 + n, 58 + n, 255] : [150 + k + n, 92 + k / 2 + n, 66 + n, 255]; };
  const leaf = (x, y, r) => { const n = r() * 6; return Math.hypot((x % 32) - 16, (y % 32) - 16) < 11 + 3 * Math.sin(x * 0.7) ? (x & 1 ? [170 + n, 190 + n, 90 + n, 255] : [60 + n, 110 + n, 40 + n, 255]) : [0, 0, 0, 0]; }; // 葉子有明暗條紋：洞和顏色混在同一條線上就會壓壞透明值
  const spots = (x, y, r) => [60 + r() * 150, 80 + r() * 120, 20 + r() * 90, 255]; // 紅綠雜點：每一點顏色都不相干，ASTC 一定壓不好
  const CASES = { brick: [make(256, 256, brick), true], leaf: [make(256, 256, leaf), false], glow: [make(256, 128, (x, y) => [255 - y, 220 - y / 2, 160, Math.min(255, x)]), false], strip: [make(300, 177, brick), false],
    grass: [make(128, 256, spots), false], bush: [make(128, 256, (x, y, r) => (leaf(x, y, r)[3] ? spots(x, y, r) : [0, 0, 0, 0])), false], patch: [make(256, 256, (x, y, r) => (x < 40 && y < 40 ? spots(x, y, r) : brick(x, y, r))), false], atlas: [make(256, 256, (x, y, r) => (x < 200 ? brick(x, y, r) : [0, 0, 0, 0])), false],
    mist: [make(128, 128, (x, y, r) => [...spots(x, y, r).slice(0, 3), 40 + r() * 150]), false] };
  const show = WebGL.createShaderProgram(gl, '#version 300 es\\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }', '#version 300 es\\nprecision highp float; uniform sampler2D uTex; uniform int uLod; out vec4 o; void main() { o = texelFetch(uTex, ivec2(gl_FragCoord.xy), uLod); }');
  const read = (tex, w, h, lod = 0) => { const t = gl.createTexture(), f = gl.createFramebuffer(), px = new Uint8Array(w * h * 4); gl.disable(gl.BLEND); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    port(0, 0, w, h); gl.useProgram(show); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(show.uniform.uTex, 0); gl.uniform1i(show.uniform.uLod, lod); draw(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteTexture(t); gl.deleteFramebuffer(f); gl.enable(gl.BLEND); return px; };
  const load = ({ w, h, a }, mips) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, a); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (mips) gl.generateMipmap(gl.TEXTURE_2D); gl.bindTexture(gl.TEXTURE_2D, null); return t; };
  const differ = (p, q) => { let se = 0, n = 0, alpha = 0, most = 0; for (let i = 0; i < p.length; i += 4) { alpha = Math.max(alpha, Math.abs(p[i + 3] - q[i + 3])); if (!p[i + 3]) continue; for (let k = 0; k < 3; k++) { const d = Math.abs(p[i + k] - q[i + k]); se += d * d; n++; most = Math.max(most, d); } } return { db: se ? 10 * Math.log10(65025 * n / se) : 99, alpha, most }; };
  const rest = () => new Promise(ok => setTimeout(ok, 0)), left = () => { const d = pack.diagnostics(); return d.waiting + d.flying; };
  gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); port(3, 4, 50, 60); out.cases = {};
  for (const [name, [img, mips]] of Object.entries(CASES)) {
    const t = load(img, mips), lods = mips ? [0, 1, 2, 5, 8] : [0], size = l => [Math.max(1, img.w >> l), Math.max(1, img.h >> l)], was = lods.map(l => read(t, ...size(l), l)), was0 = { ...pack.state }; pack.add(t, img.w, img.h, { mips, atlas: name === 'atlas' });
    if (name !== 'atlas') pack.step(); const first = differ(was[0], read(t, ...size(0))).db; let steps = 1; while (left() && steps < 400) { pack.step(); steps++; await rest(); }
    out.cases[name] = { first, steps, lods: lods.map((l, i) => differ(was[i], read(t, ...size(l), l))), saved: pack.state.saved - was0.saved, kind: ['astc', 'rgb16', 'kept'].filter(k => pack.state[k] > was0[k]).join(), same: gl.isTexture(t) }; gl.deleteTexture(t); }
  // 別人的狀態
  gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST); { const t = load(CASES.brick[0], false); pack.add(t, 256, 256); pack.step(); out.state = [gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), gl.isEnabled(gl.SCISSOR_TEST), gl.getParameter(gl.FRAMEBUFFER_BINDING), gl.getParameter(gl.CURRENT_PROGRAM), gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING), gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING), gl.getParameter(gl.VERTEX_ARRAY_BINDING), gl.getParameter(gl.ACTIVE_TEXTURE) === gl.TEXTURE0, [...gl.getParameter(gl.VIEWPORT)].slice(2).join() === [gl.drawingBufferWidth, gl.drawingBufferHeight].join()];
    while (left()) { pack.step(); await rest(); } gl.deleteTexture(t); }
  // 中途刪掉：排隊時、壓好等換時各一張
  { const a = load(CASES.brick[0], false), b = load(CASES.brick[0], false), n = done(); pack.add(a, 256, 256); gl.deleteTexture(a); pack.add(b, 256, 256); pack.step(); gl.deleteTexture(b); for (let i = 0; i < 200 && left(); i++) { pack.step(); await rest(); } out.gone = { packed: done() - n, left: left(), buffers: buffers.size }; }
  // 小圖不壓；大圖分幾幀
  { const s = load(make(64, 64, brick), false); pack.add(s, 64, 64); out.small = left(); drawn = 0; const big = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, big); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1024, 2048, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); pack.add(big, 1024, 2048); let n = 0; while (pack.diagnostics().waiting) { pack.step(); n++; } out.big = { frames: n, most: drawn }; pack.contextRestored(); out.lost = left(); }
  // 顯示卡還沒做完：照畫原圖、不等
  { const t = load(CASES.brick[0], false), was = read(t, 256, 256), n = done(), poll = gl.clientWaitSync.bind(gl), asked = []; gl.clientWaitSync = (y, f, ms) => { asked.push([f, ms]); return gl.TIMEOUT_EXPIRED; }; pack.add(t, 256, 256); for (let i = 0; i < 5; i++) { pack.step(); await rest(); }
    out.wait = { packed: done() - n, still: differ(was, read(t, 256, 256)).db, asked: asked.every(a => a[0] === 0 && a[1] === 0) && asked.length > 2 }; gl.clientWaitSync = poll; while (left()) { pack.step(); await rest(); } out.wait.after = done() - n; gl.deleteTexture(t); }
  // 不支援、對答案沒過：整個不用
  { const other = document.createElement('canvas').getContext('webgl2'), get = other.getExtension.bind(other); other.getExtension = n => (n.includes('astc') ? null : get(n)); out.none = [M.installTexPack(other), M.packTexture({}, 256, 256, false) ?? 'ok'];
    const wrong = document.createElement('canvas').getContext('webgl2'), up = wrong.compressedTexImage2D.bind(wrong); wrong.compressedTexImage2D = (t, l, f, w, h, b, size) => { const pbo = wrong.getParameter(wrong.PIXEL_UNPACK_BUFFER_BINDING); wrong.bindBuffer(wrong.PIXEL_UNPACK_BUFFER, null); up(t, l, f, w, h, b, new Uint8Array(size).fill(0x5A)); wrong.bindBuffer(wrong.PIXEL_UNPACK_BUFFER, pbo); }; const bad = M.installTexPack(wrong), t = wrong.createTexture(); wrong.bindTexture(wrong.TEXTURE_2D, t); wrong.texImage2D(wrong.TEXTURE_2D, 0, wrong.RGBA, 256, 256, 0, wrong.RGBA, wrong.UNSIGNED_BYTE, null); M.packTexture(t, 256, 256); bad.step(); M.packTexture(t, 256, 256); const { ok, astc, waiting, flying } = bad.diagnostics(); out.wrong = [ok, astc, waiting, flying]; }
  out.error = gl.getError();
} catch (e) { out.fail = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, mutate = null; // mutate：[原文, 換成]，只動 odin-tex-pack.mjs
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname), send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); }; if (path === '/') { send('text/html', PAGE); return; }
    const file = normalize(join(DASH, path)); if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try { let body = readFileSync(file, 'utf8'); if (mutate && path === '/odin-tex-pack.mjs') { assert.equal(body.split(mutate[0]).length, 2, `錨點要剛好一處：${mutate[0]}`); body = body.replace(mutate[0], () => mutate[1]); } send('text/javascript', body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
});
after(async () => { await browser?.close(); await new Promise(ok => server?.close(ok)); });
async function run() { const page = await browser.newPage(); try { await page.goto(base); await page.waitForFunction(() => window.__out?.done, null, { timeout: 150000 }); const out = await page.evaluate(() => window.__out); assert.equal(out.fail, undefined, out.fail); assert.equal(out.ext, true, '這個瀏覽器要真的支援 ASTC，不然這支測試什麼都沒驗到'); return out; } finally { await page.close(); } }

const blocks = (w, h, mips) => { let n = 0; for (let l = 0; ; l++) { const x = Math.max(1, w >> l), y = Math.max(1, h >> l); n += Math.ceil(x / 4) * Math.ceil(y / 4); if (!mips || (x === 1 && y === 1)) return n; } };
const RULES = {
  對答案: o => assert.equal(o.check, true, '開機對答案要過'),
  畫質: o => { const { brick, leaf, glow, strip } = o.cases; for (const [i, l] of brick.lods.entries()) assert.ok(l.db > 43 && l.alpha === 0, `磚牆第 ${i} 個縮圖 ${l.db.toFixed(1)} dB、透明差 ${l.alpha}`); assert.ok(strip.lods[0].db > 43, `長條 ${strip.lods[0].db}`); assert.ok(leaf.lods[0].db > 37, `葉子 ${leaf.lods[0].db}`); assert.equal(leaf.lods[0].alpha, 0, '洞的邊緣透明值不變'); assert.ok(glow.lods[0].db > 45 && glow.lods[0].alpha <= 2, `漸層 ${JSON.stringify(glow.lods[0])}`); },
  選格式: o => { assert.deepEqual(Object.fromEntries(Object.entries(o.cases).map(([k, c]) => [k, c.kind])), { brick: 'astc', leaf: 'astc', glow: 'astc', strip: 'astc', grass: 'rgb16', bush: 'rgb16', patch: 'rgb16', atlas: 'rgb16', mist: 'kept' }); const { grass, bush, patch, atlas, mist } = o.cases; assert.equal(atlas.steps, 2, '拼圖集不用先壓來看，一幀就換'); for (const c of [grass, bush, patch, atlas]) assert.ok(c.lods[0].most <= 4 && c.lods[0].alpha === 0, `16 位元色最多差 4 階：${JSON.stringify(c.lods[0])}`); assert.equal(mist.lods[0].db, 99, '半透明又壓不好：一點都沒動'); assert.deepEqual([grass.saved, bush.saved, mist.saved], [128 * 256 * 2, 128 * 256 * 2, 0]); },
  就地換: o => { for (const [name, c] of Object.entries(o.cases)) { assert.equal(c.first, 99, `${name}：換好之前是原圖`); assert.equal(c.same, true); } assert.equal(o.cases.brick.saved, blocks(256, 256, true) * 48); assert.equal(o.cases.strip.saved, blocks(300, 177, false) * 48); },
  不等: o => assert.deepEqual(o.wait, { packed: 0, still: 99, asked: true, after: 1 }, '顯示卡沒做完：不換、不等（逾時 0）；做完才換'),
  狀態: o => assert.deepEqual(o.state, [true, true, false, null, null, null, null, null, null, true, true]),
  刪掉的: o => assert.deepEqual(o.gone, { packed: 0, left: 0, buffers: 0 }),
  預算: o => { assert.equal(o.small, 0, '小圖不壓'); assert.deepEqual([o.big.frames, o.big.most], [2, 65536], '131072 塊分兩幀，每幀最多 65536'); assert.equal(o.lost, 0, '換新環境：排隊的清掉'); },
  不能用: o => { assert.deepEqual(o.none, [null, 'ok'], '不支援'); assert.deepEqual(o.wrong, [false, 0, 0, 0], '畫出來不對：不換、之後也不收'); },
  乾淨: o => assert.deepEqual([o.clean, o.error], [[0, 0], 0], '沒有 GL 錯誤、沒有留下緩衝'),
};
test('貼圖就地壓成 ASTC：真的取樣和原圖差不多、同一個貼圖物件、狀態還原、不漏', TIMEOUT, async t => { const o = await run(); t.diagnostic(JSON.stringify(Object.fromEntries(Object.entries(o.cases).map(([k, c]) => [k, c.lods.map(l => [+l.db.toFixed(1), l.alpha, l.most])])))); for (const [name, rule] of Object.entries(RULES)) await t.test(name, () => rule(o)); });

for (const [name, from, to, rule] of [
  ['權重沒倒過來', 'flip(S.y), flip(S.x)', 'S.y, S.x', '對答案'],
  ['端點順序不管', 'if (u1.r + u1.g + u1.b < u0.r + u0.g + u0.b) {', 'if (false) {', '對答案'],
  ['查表偏一格', 't[v * 2] = best;', 't[v * 2] = best ^ 1;', '對答案'],
  ['縮圖拿錯層', 'if (id >= uLevel[i].x) L = i;', 'if (false) L = i;', '畫質'],
  ['洞照一般格壓', 'if (!holes && one <= two) {', 'if (true) {', '畫質'],
  ['修壞了也用', 'if (e < best) {', 'if (true) {', '畫質'],
  ['雜色也用 ASTC', 'miss <= all * 48 * PACK.mse && worse', 'worse', '選格式'],
  ['只壞幾格的看不出來', ' && worse <= all * PACK.peaks', '', '選格式'],
  ['一律 16 位元', 'if (miss <= all * 48 * PACK.mse && worse <= all * PACK.peaks) {', 'if (false) {', '選格式'],
  ['拼圖集也壓', 'if (job.atlas) { to16(job, gl.RGB5_A1); waiting.shift(); break; } ', '', '選格式'],
  ['誤差沒先清', 'gl.clearBufferuiv(gl.COLOR, 1, new Uint32Array(4));', '', '選格式'],
  ['有洞的用沒透明的格式', 'clear ? gl.RGB5_A1 : gl.RGB565', 'gl.RGB565', '選格式'],
  ['半透明硬換', 'else if (soft) state.kept++; else to16(', 'else to16(', '選格式'],
  ['沒等顯示卡', "gl.clientWaitSync(flying[0].sync, 0, 0) !== gl.TIMEOUT_EXPIRED", 'true', '不等'],
  ['混色沒還', 'for (const k of on) gl.enable(k);\n  }\n  // 對答案', '}\n  // 對答案', '狀態'],
  ['刪掉的照換', 'if (!gone.has(job.texture)) settle(job);', 'settle(job);', '刪掉的'],
  ['刪掉的緩衝沒放', 'if (!gone.has(job.texture)) settle(job); lose(job);', 'if (!gone.has(job.texture)) { settle(job); lose(job); }', '刪掉的'],
  ['誤差算到別張頭上', 'batch.parts.push([job, batch.lines, lines]);', 'batch.parts.push([job, 0, lines]);', '選格式'],
  ['每批的誤差緩衝沒放', 'gl.deleteBuffer(sums);', '', '刪掉的'],
  ['小圖也壓', ' && w * h >= PACK.min', '', '預算'],
  ['一次壓完', 'for (let left = W * W; waiting.length && left > 0;)', 'for (let left = Infinity; waiting.length && left > 0;)', '預算'],
  ['對答案沒過照用', 'if (!(state.ok ??= check())) { waiting.length = 0; return; }', 'state.ok ??= check();', '不能用'],
]) test(`變異 ${name} 必須紅`, TIMEOUT, async () => { mutate = [from, to]; try { const o = await run(); assert.throws(() => RULES[rule](o), assert.AssertionError, `${name} 沒被抓到 ${JSON.stringify(Object.values(o.cases).map(c => c.lods.map(l => +l.db.toFixed(1))))}`); } finally { mutate = null; } });

test('四個載圖的地方都接上；只有手機裝', () => {
  const read = f => readFileSync(join(DASH, f), 'utf8');
  for (const [file, text] of [['odin-rbl-textures.mjs', 'packTexture(upload(gl, canvas, done, rest), canvas.width, canvas.height'], ['odin-rbl-ground-free.mjs', 'packTexture(atlas, width, height, { atlas: true })'], ['odin-gfx.mjs', 'packTexture(t, full.width, full.height, { mips: true })'], ['odin-cinema-stage.mjs', 'pack: packTexture'], ['odin-sky.mjs', 'pack(p.tex, p.w, p.image.height)'],
    ['odin-rbl-stage.mjs', "if (globalThis.devicePixelRatio >= 2 && globalThis.matchMedia?.('(pointer: coarse)').matches) texPack = installTexPack("], ['odin-rbl-stage.mjs', 'texPack?.step();'], ['odin-rbl-stage.mjs', 'gfx, glass, texPack, twDamage']]) assert.ok(read(file).includes(text), `${file}：${text}`);
});
