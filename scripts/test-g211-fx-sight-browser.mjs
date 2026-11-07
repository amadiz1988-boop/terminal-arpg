/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and the product modules are page globals */
// G8L-211 #577: the production page's condition in real Chromium WebGL2. The deploy measured observed false and live.monsters null with every hit in sight,
// which the fixture rows without those flags cannot show (test-g211-fx-webgl-browser passes with the bug). Every wait is a condition with an upper bound.
// The painter here paints what S11-B's does: the monster's feet at (dx*35/2, 18-dy*35/2) in the eye's scene (RBL SpriteRenderer.js:88-89), read back as real pixels.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const ORIGIN = 'http://odin-fx.test';
const CLASSIC = ['odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const WAIT = { timeout: 30000 };
const HALF_CELL = 35 / 2; // css px: the scene is 35 px per cell after its zoom

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xEDB88320 : 0); }
  return ~crc >>> 0;
}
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
const HTML = `<!doctype html><link rel="stylesheet" href="/d/odin-eye.css"><main id="game"><section class="combat-window" style="position:relative"><button id="toggle"></button><div id="log" style="width:390px;height:410px"></div></section></main>
${CLASSIC.map(name => `<script src="/d/${name}"></script>`).join('')}`;

async function openPage(browser, throttle) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(`${ORIGIN}/**`, route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: HTML });
    if (pathname.startsWith('/d/')) return route.fulfill({ status: 200, contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: readFileSync(new URL(`../ops/ro-stack/dashboard/${pathname.slice(3)}`, import.meta.url)) });
    if (pathname.startsWith('/ro/client/damage/')) return route.fulfill({ status: 200, contentType: 'image/png', body: png(10, 13) });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${ORIGIN}/`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (throttle > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.evaluate(async () => {
    const { createDamageFxView } = await import('/d/damage-fx-view.mjs');
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const loadImage = () => { const c = makeCanvas(16, 16), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 16, 16); return c; };
    const entities = [{ id: 10, x: 100, y: 100, identity: {} }, { id: 20, x: 102, y: 101, identity: {} }];
    const painter = { setActive() {}, draw(ctx) {
      for (const e of entities) if (e.id !== 10) { ctx.fillStyle = '#00ff00'; ctx.fillRect((e.x - 100) * 17.5 - 1, 18 - (e.y - 100) * 17.5 - 1, 2, 2); }
    } };
    const sight = { map: 'prt_fild08', selfId: 10, entities, units: [], blocked: false };
    const eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => 10, makeCanvas, scene: painter,
      observed: () => false, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] }),
      sight: () => sight, fx: { loadImage } });
    const view = createDamageFxView({ document, now: () => performance.now(), requestFrame: fn => requestAnimationFrame(fn), eyeLayer: eye.damageLayer, project: eye.projectDamage, layers: () => ({ log: false, eye: true }) });
    const box = element => element.getBoundingClientRect();
    globalThis.f = { eye, view, stats: () => eye.fxStats(), made: 0, peak: 0,
      pixels() {
        const c = document.querySelector('.odin-eye-fx'), s = document.createElement('canvas');
        s.width = c.width; s.height = c.height;
        const g = s.getContext('2d');
        g.drawImage(c, 0, 0);
        const data = g.getImageData(0, 0, s.width, s.height).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]) n++;
        return n;
      },
      // The painted monster read back from the under canvas: the green pixels only.
      paintedMonster() {
        const c = document.querySelector('.odin-eye-under'), data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, b = box(c), k = b.width / c.width;
        let n = 0, x = 0, y = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i + 1] > 240 && data[i] < 40 && data[i + 2] < 40 && data[i + 3] > 240) { n++; x += i / 4 % c.width + .5; y += Math.floor(i / 4 / c.width) + .5; }
        return n ? { x: b.left + x / n * k, y: b.top + y / n * k, n } : null;
      },
      anchor() { const a = eye.projectDamage(20, [0, 0, 0]), b = box(eye.damageLayer()); return a && { x: b.left + a.x, y: b.top + a.y }; },
      paintedNumbers() { return Array.from(eye.damageLayer().children).filter(n => { const r = box(n); return n.style.visibility !== 'hidden' && r.width > 0 && r.height > 0; }).length; } };
    eye.open(false); // Settled at once: the reveal front is not what this test measures.
  });
  await page.waitForFunction(() => document.querySelector('.combat-window').dataset.odinEye === 'open' && f.stats().enabled && f.stats().assets >= 3 && f.stats().pending === 0 && f.eye.state().frames > 0, null, WAIT);
  return { page, errors };
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

for (const throttle of [1, 4]) void test(`FX production condition in real WebGL2 at CPU ${throttle}x: observed false, monsters null, sight holds the monster`, { timeout: 180000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openPage(browser, throttle);
    // Each poll fires a hit, so one slow frame cannot pass over a short effect. The drawing buffer is only readable in the frame it was drawn: keep the peak.
    await page.waitForFunction(() => { f.made += f.eye.effect(0, 20) + f.eye.effect(1, 20); f.peak = Math.max(f.peak, f.pixels()); return f.stats().gl.draws > 0 && f.made > 0 && f.peak > 0; }, null, WAIT);
    const fx = await page.evaluate(() => ({ made: f.made, draws: f.stats().gl.draws, pixels: f.peak, glError: document.querySelector('.odin-eye-fx').getContext('webgl2').getError() }));
    assert.ok(fx.made > 0, 'a hit on the monster builds instances');
    assert.ok(fx.draws > 0, 'WebGL draws them');
    assert.ok(fx.pixels > 0, 'the canvas holds non-transparent pixels');
    assert.equal(fx.glError, 0);

    await page.evaluate(() => f.view.onCue({ kind: 'hit', entity: 20, damage: 246, t: performance.now(), facts: { s: 10, t: 20, tk: 'mob' } }));
    await page.waitForFunction(() => f.paintedNumbers() > 0, null, WAIT);

    await page.waitForFunction(() => f.paintedMonster() !== null, null, WAIT);
    const place = await page.evaluate(() => ({ anchor: f.anchor(), monster: f.paintedMonster() }));
    assert.ok(place.anchor, 'the monster has an anchor');
    const off = distance(place.anchor, place.monster);
    assert.ok(off <= HALF_CELL, `anchor ${JSON.stringify(place.anchor)} is ${off.toFixed(2)} px from the painted monster ${JSON.stringify(place.monster)}, over half a cell ${HALF_CELL}`);
    console.log(`FACT throttle=${throttle} made=${fx.made} draws=${fx.draws} pixels=${fx.pixels} anchor-off=${off.toFixed(2)}px`);
    if (process.env.G211_FX_SIGHT_SHOT) await page.screenshot({ path: process.env.G211_FX_SIGHT_SHOT });

    await page.evaluate(() => f.eye.close());
    await page.waitForFunction(() => !f.eye.isOpen(), null, WAIT);
    const closed = await page.evaluate(() => ({ made: f.eye.effect(0, 20), anchor: f.eye.projectDamage(20, [0, 0, 0]) }));
    assert.deepEqual(closed, { made: 0, anchor: null }, 'a closed eye draws nothing');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
