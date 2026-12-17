// G8L-211 melee-crash (12/17): a hit effect's TGA is decoded once per file (odin-rbl-textures.mjs), each call still gets its own texture with the
// same pixels as Legacy's. Real WebGL2 (headless Chromium), Legacy's own WebGL.texture as the control.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const WebGL = (await import('/vendor/rbl/Utils/WebGL.js')).default, legacy = WebGL.texture;
  await import('/odin-rbl-textures.mjs');
  const gl = document.createElement('canvas').getContext('webgl2'), create = document.createElement.bind(document);
  let made = 0; document.createElement = (t, ...a) => { if (t === 'canvas') made++; return create(t, ...a); };
  const tga = (w, h, seed) => { const b = new Uint8Array(18 + w * h * 4); b.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w, 0, h, 0, 32, 8]); for (let i = 18; i < b.length; i++) b[i] = (i - 18) % 4 === 3 ? 255 : (i * seed) % 251; return b.buffer; };
  const read = (t, w, h) => { const f = gl.createFramebuffer(), p = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); return [...p]; };
  const call = (fn, data, ...rest) => { let got = null; fn.call(WebGL, gl, data, (...a) => { got = a; }, ...rest); return got; };
  const out = {};
  for (const [name, w, h, pw, ph] of [['pow2', 4, 4, 4, 4], ['odd', 3, 5, 4, 8]]) {
    const data = tga(w, h, 7), want = read(call(legacy, data)[0], pw, ph);
    made = 0; const got = Array.from({ length: 20 }, (_, i) => call(WebGL.texture, data, 'arg' + i));
    out[name] = { made, distinct: new Set(got.map(g => g[0])).size, args: got[19][1], same: JSON.stringify(read(got[19][0], pw, ph)) === JSON.stringify(want), err: gl.getError() };
    gl.deleteTexture(got[0][0]); out[name].afterDelete = JSON.stringify(read(call(WebGL.texture, data)[0], pw, ph)) === JSON.stringify(want);
  }
  const a = call(WebGL.texture, tga(4, 4, 7))[0], b = call(WebGL.texture, tga(4, 4, 11))[0];
  out.twoFiles = JSON.stringify(read(a, 4, 4)) !== JSON.stringify(read(b, 4, 4));
  out.missing = call(WebGL.texture, null);
  const warn = console.error; console.error = () => {}; out.broken = call(WebGL.texture, new ArrayBuffer(18)); console.error = warn;
  window.__out = out;
} catch (e) { window.__out = { error: String(e.stack ?? e) }; }
</script>`;

test('an effect file is decoded once, every call gets its own texture with Legacy\'s pixels', { timeout: 90000 }, async () => {
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
    const file = normalize(join(DASH, path));
    try { if (!file.startsWith(normalize(DASH))) throw 0; const body = readFileSync(file); res.writeHead(200, { 'content-type': /\.m?js$/.test(file) ? 'text/javascript' : 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined);
    for (const [name, most] of [['pow2', 1], ['odd', 2]]) {
      const r = out[name];
      assert.ok(r.made <= most, `${name}: ${r.made} canvases for 20 plays`);
      assert.deepEqual([r.distinct, r.args, r.same, r.err, r.afterDelete], [20, 'arg19', true, 0, true], name);
    }
    assert.deepEqual([out.twoFiles, out.missing, out.broken], [true, null, null]);
  } finally { await browser.close(); await new Promise(ok => server.close(ok)); }
});
