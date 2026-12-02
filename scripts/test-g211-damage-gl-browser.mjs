/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and the product modules are page globals */
// G8L-211 Odin Eye Q3 in real Chromium WebGL2: the eye's damage numbers are real pixels of the number layer's own GL canvas,
// on their entity, at the RBL size, tinted and faded by the shader; not clamped to the window; released when the eye closes.
// The product runs unchanged: the real eye (roOdinEye.mount), the real view (damage-fx-view.mjs) and odin-fx-gl.mjs. The page's
// clock is injected and stands still unless a test moves it, so a number's place is the same on every frame that draws it.
// Every wait is a condition with an upper bound (LESSONS #579): no sleep, no frame counting as slack.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';
import { sizeOfFile } from './lib/damage-gl-double.mjs';

const ORIGIN = 'http://odin-damage-gl.test';
const CLASSIC = ['archive/self-written/odin-ground.js', 'odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const WAIT = { timeout: 30000 };
const THROTTLES = (process.env.G211_DAMAGE_GL_THROTTLE ?? '1,4').split(',').map(Number);
const UP_Z = 0.6427876096865394; // -cos(230 deg): Camera.js:122,275,539

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xEDB88320 : 0); }
  return ~crc >>> 0;
}
// An opaque white PNG of the runtime file's own size: what is read back from the canvas is then the product's colour, size and place.
function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height, 0xff);
  for (let y = 0; y < height; y++) raw[y * (width * 4 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const HTML = `<!doctype html><link rel="stylesheet" href="/d/odin-eye.css"><main id="game"><section class="combat-window" style="position:relative"><button id="toggle"></button><div id="log" style="width:390px;height:410px"></div></section>
${CLASSIC.map(name => `<script src="/d/${name}"></script>`).join('')}`;

async function openPage(browser, throttle) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const errors = [], requested = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(`${ORIGIN}/**`, route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: HTML });
    if (pathname.startsWith('/d/')) return route.fulfill({ status: 200, contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: readFileSync(new URL(`../ops/ro-stack/dashboard/${pathname.slice(3)}`, import.meta.url)) });
    if (pathname.startsWith('/ro/client/damage/')) { requested.push(pathname.split('/').pop()); return route.fulfill({ status: 200, contentType: 'image/png', body: png(...sizeOfFile(pathname.split('/').pop())) }); }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${ORIGIN}/`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (throttle > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.evaluate(async () => {
    const { createDamageFxView } = await import('/d/damage-fx-view.mjs');
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const live = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 102, y: 101 }], players: [] };
    let view = null, frames = 0, pending = 0;
    const f = globalThis.f = { clock: 100000, live };
    const eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => 10, makeCanvas,
      live: () => live, clearDamage: () => view?.clear(), prepareDamage: () => view?.prepareEye(), releaseDamage: () => view?.releaseEye(), fx: { loadImage: () => makeCanvas(16, 16) } });
    // The numbers' own clock and frame requests: the clock is the test's, the requests are counted.
    view = createDamageFxView({ document, now: () => f.clock, requestFrame: fn => { frames++; pending++; return requestAnimationFrame(t => { pending--; fn(t); }); }, eyeLayer: eye.damageLayer, project: eye.projectDamage,
      layers: () => ({ log: false, eye: eye.isOpen() }) });
    const canvasOf = () => eye.damageLayer()?.querySelector('canvas') ?? f.canvas;
    Object.assign(f, { eye, view, frames: () => frames, pending: () => pending, canvasOf,
      cue(patch) { view.onCue({ kind: 'hit', entity: 20, damage: 8, t: f.clock, eventId: `e${frames}:${Math.random()}`, segment: 0, facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch }); },
      anchor: id => { const a = eye.projectDamage(id, [0, 0, 0]); return a && { x: a.x, y: a.y }; },
      // What the number canvas holds right now: the box of its non-transparent pixels and its most opaque pixel (a digit's own colour, not the gap between two).
      // Its drawing buffer is only readable in the frame it was drawn, so a caller polls until this is not null.
      read() {
        const c = canvasOf();
        if (!c || c.width < 2) return null;
        f.canvas = c;
        const s = makeCanvas(c.width, c.height), g = s.getContext('2d', { willReadFrequently: true });
        g.drawImage(c, 0, 0);
        const data = g.getImageData(0, 0, s.width, s.height).data;
        let left = Infinity, right = -1, top = Infinity, bottom = -1, n = 0, at = 0;
        for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) {
          const i = (y * s.width + x) * 4;
          if (data[i + 3] <= 8) continue;
          n++; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
          if (data[i + 3] > data[at + 3]) at = i;
        }
        if (!n) return null;
        return { left, right, top, bottom, n, width: s.width, height: s.height, rgba: Array.from(data.slice(at, at + 4)), glError: c.getContext('webgl2').getError() };
      } });
    eye.open(false);
  });
  await page.waitForFunction(() => document.querySelector('.combat-window').dataset.odinEye === 'open' && f.eye.state().frames > 0 && f.view.eyeStats().prepared && f.view.eyeStats().gl.textures === 3, null, WAIT);
  return { page, errors, requested };
}
// Poll (one check per animation frame) until the canvas shows a picture the predicate accepts, and return it.
const picture = (page, accept = 'true') => page.waitForFunction(`(() => { const p = f.read(); return p && (${accept}) ? p : null; })()`, null, WAIT).then(handle => handle.jsonValue());
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected} (+-${tolerance})`);

for (const throttle of THROTTLES) {
  void test(`Q3 real WebGL2 at CPU ${throttle}x: a number is painted on its entity at the RBL size, tinted and faded; at the window edge it is cut, not moved`, { timeout: 180000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const { page, errors, requested } = await openPage(browser, throttle);
      assert.deepEqual([...requested].sort(), ['bluemsg-3.png', 'msg-0.png', 'msg-3.png', ...Array.from({ length: 10 }, (_, n) => `number-${n}.png`)].sort(), 'the opening eye asked for its 13 files, once each');
      // A hit of 8 on the player: Damage.js:358-362 red. The 8 is a 10 x 13 px frame; + 2 px padding = 12 x 13, centred by >> 1 in a 16 x 16
      // texture: at (2, 1) (Damage.js:436-463). At its first instant: size 4, 2 cells up (Damage.js:588,615) = 2 * .642788 * 35 px above the anchor.
      const [dw, dh] = sizeOfFile('number-8.png'), x0 = (16 - (dw + 2)) >> 1, y0 = (16 - dh) >> 1;
      assert.deepEqual([dw, dh, x0, y0], [10, 13, 2, 1]);
      await page.evaluate(() => f.cue({ entity: 10, facts: { s: 20, t: 10, sk: 'mob', tk: 'pc', ty: 0, skl: 0 } }));
      const first = await picture(page), anchor = await page.evaluate(() => f.anchor(10));
      const cx = anchor.x, cy = anchor.y - 2 * UP_Z * 35;
      // Linear filtering spreads an edge by half a texel (2 px at size 4); + 1 px for the pixel grid.
      near(first.left, cx - 32 + x0 * 4, 3, 'left'); near(first.right, cx - 32 + (x0 + dw) * 4, 3, 'right');
      near(first.top, cy - 32 + y0 * 4, 3, 'top'); near(first.bottom, cy - 32 + (y0 + dh) * 4, 3, 'bottom');
      assert.deepEqual(first.rgba, [255, 0, 0, 255], 'the white frame multiplied by the number\'s red, opaque at its start');
      assert.equal(first.glError, 0);
      // Half way (750 of 1500 ms): alpha 1 - p = .5 (Damage.js:660), size (1 - p) * 4 = 2.
      await page.evaluate(() => { f.clock += 750; });
      const half = await picture(page, 'p.rgba[3] < 200');
      near(half.rgba[3], 128, 3, 'alpha at half life');
      near(half.right - half.left, dw * 2, 2, 'width at half life'); near(half.bottom - half.top, dh * 2, 2, 'height at half life');
      // Past its 1500 ms it is gone and its texture is deleted; the three msg frames stay.
      await page.evaluate(() => { f.clock += 800; });
      await page.waitForFunction(() => f.view.size() === 0 && f.view.eyeStats().gl.textures === 3, null, WAIT);

      // The monster is moved until its anchor is within 12 px of the right edge: the number stays on it and the canvas cuts what is outside.
      const edge = await page.evaluate(() => {
        for (let x = 100; x < 200; x++) { f.live.monsters[0].x = x; const a = f.anchor(20); if (a && a.x >= 378) return a; }
        return null;
      });
      assert.ok(edge && edge.x < 390 + 12, `an anchor at the right edge: ${JSON.stringify(edge)}`);
      await page.evaluate(() => { f.clock += 1000; f.cue({ damage: 8888888 }); });
      const cut = await picture(page), drawn = await page.evaluate(() => f.view.eyeStats().numbers[0]);
      near(drawn.x, edge.x, .01, 'the number\'s centre is its anchor, not a place inside the window');
      assert.equal(cut.right, 390, 'it reaches the canvas edge: the rest of its 128 x 16 x 4 px quad is outside');
      // 8888888: seven 10 px digits + 2 px each = 84 px, centred by >> 1 in a 128 px texture: 22 px in, at size 4.
      near(cut.left, edge.x - 256 + ((128 - 7 * (dw + 2)) >> 1) * 4, 3, 'its left end is where the texture puts it, 256 px left of the anchor plus the centring');
      assert.ok(edge.x + 256 > 390 + 100, 'more than 100 px of it are outside the window');
      assert.deepEqual(cut.rgba.slice(0, 3), [255, 255, 255], 'white on a monster');
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  void test(`Q3 real WebGL2 at CPU ${throttle}x: 60 numbers at once all draw; closing the eye releases every texture and stops the numbers' frames; reopening draws again`, { timeout: 180000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const { page, errors, requested } = await openPage(browser, throttle);
      await page.evaluate(() => { for (let n = 0; n < 60; n++) f.cue({ damage: 100 + n }); });
      const many = await picture(page, 'f.view.eyeStats().numbers.filter(n => n.shown).length === 60');
      assert.equal(many.glError, 0);
      assert.deepEqual(await page.evaluate(() => [f.view.size(), f.view.eyeStats().gl.textures]), [60, 63], '60 numbers, one texture each, plus the three msg frames');
      await page.evaluate(() => f.eye.close());
      // Released by close() itself, before the closing animation ends.
      assert.deepEqual(await page.evaluate(() => { const gl = f.view.eyeStats().gl; return [f.view.size(), gl.textures, gl.programs, gl.buffers, f.canvas.width, f.canvas.height]; }), [0, 0, 0, 0, 1, 1]);
      await page.waitForFunction(() => f.eye.state().phase === 'closed' && !f.eye.state().running && f.pending() === 0, null, WAIT);
      // Drain by state, not by an arbitrary number of frames. A cue through the public entry while closed must schedule nothing.
      const frames = await page.evaluate(() => f.frames());
      await page.evaluate(() => f.cue({ damage: 999 }));
      assert.deepEqual(await page.evaluate(() => [f.frames(), f.pending(), f.view.size()]), [frames, 0, 0], 'closed-eye cues neither paint nor request a frame');
      assert.deepEqual(await page.evaluate(() => f.view.eyeStats().gl.textures), 0);

      await page.evaluate(() => f.eye.open(false));
      await page.waitForFunction(() => f.eye.isOpen() && f.view.eyeStats().prepared && f.view.eyeStats().gl.textures === 3, null, WAIT);
      // R3 MINOR-3: no assertion on Chromium's memory cache. The first open asked for the 13 files; whether the reopened eye's second ask reaches the network is the browser's business.
      assert.ok(requested.length >= 13, `the files were requested (${requested.length})`);
      assert.equal(await page.evaluate(() => f.view.eyeStats().gl.textures), 3, 'the reopened eye holds the three msg frames and nothing else');
      await page.evaluate(() => { f.clock += 5000; f.cue({ damage: 0, entity: 10 }); }); // a MISS by the player: msg.spr #0, red, at half size
      const again = await picture(page);
      assert.deepEqual(again.rgba, [255, 0, 0, 255]);
      near(again.right - again.left, 49 * .5, 2, 'the 49 px MISS frame at .5 (Damage.js:637)');
      assert.equal(again.glError, 0);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
