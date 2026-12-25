// G8L-211 進場不卡（12/25）：全新的瀏覽器（Windows）進場時整頁卡 7～8 秒，進場請求逾時、顯示「無法連上伺服器」。根因：舞台開機一支一支建大支著色器，建好就問「編好沒」，一問就等。
// 毫秒數看機器，所以這裡數「還沒編好就問」的著色器有多大：一支 ≤ BIG 字、整個開機加起來 ≤ ALL 字。紅了：把新的那支放進 odin-early-programs.mjs，或照 odin-gfx-touch.mjs buildLater。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { buildLater } from '../ops/ro-stack/dashboard/odin-gfx-touch.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' }, BIG = 6500, ALL = 30000;
const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
const out = window.__out = { asked: [], done: false }, P = WebGL2RenderingContext.prototype, text = new WeakMap(), size = new WeakMap(), fine = new WeakSet(), DONE = 0x91B1;
const wrap = (name, fn) => { const real = P[name]; P[name] = function (...a) { return fn.call(this, real, a); }; };
wrap('shaderSource', function (real, a) { text.set(a[0], a[1]); return real.apply(this, a); });
wrap('attachShader', function (real, a) { size.set(a[0], (size.get(a[0]) ?? '') + text.get(a[1])); return real.apply(this, a); });
// 軟體繪圖（CI）沒有背景編譯的擴充：給替身，問「好了沒」一律答好了。這裡數的是「沒先問就等」的有多大，不量時間
wrap('getExtension', function (real, a) { return real.apply(this, a) ?? (a[0] === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : null); });
wrap('getProgramParameter', function (real, a) { if (a[1] === DONE) { fine.add(a[0]); return true; } const r = real.apply(this, a); if (a[1] === this.LINK_STATUS && !fine.has(a[0])) { fine.add(a[0]); out.asked.push([size.get(a[0]).length, size.get(a[0]).replace(/\\s+/g, ' ').slice(0, 160)]); } return r; });
try {
  const { createRblStage, prepareStage } = await import('/odin-rbl-bundle/odin-rbl-stage.js');
  if (location.search !== '?skip') await prepareStage(true);
  createRblStage({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0] }, enhance: () => 'std', selfLook: () => ({ sex: 1, hair: 2 }) }).warm();
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;
let browser, server, root;
before(async () => {
  server = createServer((req, res) => { const url = new URL(req.url, 'http://x'); if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`); if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); } });
  await new Promise(ok => { server.listen(0, '127.0.0.1', ok); }); root = `http://127.0.0.1:${server.address().port}/`; browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });
async function boot(query = '') {
  const page = await browser.newPage(); await page.goto(root + query); await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 }); const out = await page.evaluate(() => window.__out); await page.close();
  assert.equal(out.error, undefined); assert.ok(out.asked.length > 2, '舞台真的開機了'); return { most: Math.max(...out.asked.map(a => a[0])), all: out.asked.reduce((n, a) => n + a[0], 0), asked: out.asked.toSorted((a, b) => b[0] - a[0]) };
}
void test('舞台開機：沒有一支大著色器是當場等它編的', { timeout: 120000 }, async () => {
  const { most, all, asked } = await boot(); console.log(`當場等的：${asked.length} 支、最大 ${most} 字、共 ${all} 字`);
  assert.ok(most <= BIG && all <= ALL, `當場等太多：\n${asked.slice(0, 4).map(a => a.join('　')).join('\n')}`);
});
void test('這條真的抓得到：不先送去背景編就超過', { timeout: 120000 }, async () => { const { most, all } = await boot('?skip'); assert.ok(most > BIG && all > ALL, `${most} ${all}`); });

const fake = ext => { const log = [], gl = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, LINK_STATUS: 3, done: false, linked: true, getExtension: () => ext, createProgram: () => ({}), createShader: () => ({}), shaderSource() {}, compileShader() {}, attachShader() {}, linkProgram() {}, deleteShader() {}, getProgramInfoLog: () => '', getShaderInfoLog: () => '', getProgramParameter: (p, k) => { log.push(k); return k === 9 ? gl.done : gl.linked; } }; return { gl, log }; };
void test('大支的那一支：沒編好之前只問「好了沒」；編不過就整組不畫', t => {
  t.mock.method(console, 'error', () => {}); const { gl, log } = fake({ COMPLETION_STATUS_KHR: 9 }), one = buildLater(gl, {}, 'v', 'f'); assert.equal(one.ready(), false); assert.deepEqual(log, [9]); gl.done = true; assert.equal(one.ready(), true); assert.deepEqual(log, [9, 9, 3]); assert.equal(one.ready(), true); assert.equal(log.length, 3);
  const bad = fake({ COMPLETION_STATUS_KHR: 9 }); bad.gl.done = true; bad.gl.linked = false; assert.equal(buildLater(bad.gl, {}, 'v', 'f').ready(), false);
});
void test('不能背景編的瀏覽器：進場 20 秒內不編，之後要畫才編一次', t => {
  let clock = 0, made = 0; t.mock.method(performance, 'now', () => clock); const one = buildLater(fake(null).gl, { createShaderProgram: () => (made++, {}) }, 'v', 'f');
  assert.equal(one.ready(), false); clock = 19999; assert.equal(one.ready(), false); assert.equal(made, 0); clock = 20000; assert.equal(one.ready(), true); assert.equal(one.ready(), true); assert.equal(made, 1); assert.ok(one.prog);
});
