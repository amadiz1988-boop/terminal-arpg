/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and the product modules are page globals */
// G8L-211 #577: the production page's condition in real Chromium WebGL2. The deploy measured observed false and live.monsters null with every hit in sight,
// which the fixture rows without those flags cannot show (test-g211-fx-webgl-browser passes with the bug). Every wait is a condition with an upper bound.
// The painter is the product's createOdinCombatView on the real rift-core timeline, and its monster is read back as real pixels; hits enter through the page's route, eye.onCombatCue, which is fx.onCue.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const ORIGIN = 'http://odin-fx.test';
const CLASSIC = ['archive/self-written/odin-ground.js', 'odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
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
    const { createOdinCombatView } = await import('/d/archive/self-written/odin-combat-view.mjs');
    const { createTimeline } = await import('/d/rift-viewer/rift-core.js');
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const loadImage = () => { const c = makeCanvas(16, 16), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 16, 16); return c; };
    const lane = createTimeline();
    let view = null;
    let at = Date.now(), ss = 0, cue = 0;
    const unit = (id, kd, x, y) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 2, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
    const frame = (k, rest) => lane.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k, ts: at, ...rest }, at);
    const base = (x, y, mob, why) => {
      at += 1; ss = 0;
      frame('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', x, y), why });
      if (mob) frame('ev', { ss: ++ss, ev: [unit(20, 'mob', ...mob)] });
    };
    base(100, 100, [102, 101], 'OPEN');
    // Sight's delay does not matter to where things are: read ahead of it so the base applies at once.
    const sight = t => lane.view(performance.timeOrigin + t + 1000);
    const rects = Array.from({ length: 8 }, () => [[0, 0, 40, 40, 20, 40]]), action = { rects, delayMs: rects.map(() => 100) };
    const green = makeCanvas(40, 40), paint = green.getContext('2d');
    paint.fillStyle = '#00ff00'; paint.fillRect(0, 0, 40, 40);
    const painter = createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 }, identity: () => ({ charId: 1, heroId: 10, session: 's' }), now: () => performance.now(), sight,
      loadMonsters: async () => ({ monsters: { 1002: { file: 'a.png', actions: { stand: action, attack: action, die: action, move: action } } } }), loadImage: async () => green, makeCanvas });
    const eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => 10, makeCanvas, scene: painter,
      observed: () => false, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] }),
      sight, clearDamage: () => view?.clear(), prepareDamage: () => view?.prepareEye(), releaseDamage: () => view?.releaseEye(), fx: { loadImage } });
    view = createDamageFxView({ document, now: () => performance.now(), requestFrame: fn => requestAnimationFrame(fn), eyeLayer: eye.damageLayer, project: eye.projectDamage, layers: () => ({ log: false, eye: true }) });
    const box = element => element.getBoundingClientRect();
    globalThis.f = { eye, view, stats: () => eye.fxStats(), made: 0, peak: 0, warp: (x, y) => base(x, y, null, 'MAP'),
      hit: () => eye.onCombatCue({ kind: 'hit', entity: 20, damage: 246, t: performance.now(), eventId: `e${++cue}`, segment: 0, hand: 'r', facts: { s: 10, t: 20, tk: 'mob', skl: 0, ty: 10 } }),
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
      // The painted monster's feet, read back from the under canvas: the sprite is solid green, anchored at its bottom centre.
      paintedMonster() {
        const c = document.querySelector('.odin-eye-under'), data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, b = box(c), k = b.width / c.width;
        let n = 0, x = 0, bottom = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i + 1] > 240 && data[i] < 40 && data[i + 2] < 40 && data[i + 3] > 240) { n++; x += i / 4 % c.width + .5; bottom = Math.max(bottom, Math.floor(i / 4 / c.width) + 1); }
        return n ? { x: b.left + x / n * k, y: b.top + bottom * k, n } : null;
      },
      anchor() { const a = eye.projectDamage(20, [0, 0, 0]), b = box(eye.damageLayer()); return a && { x: b.left + a.x, y: b.top + a.y }; },
      // Q3: a number is a quad in the number layer's own WebGL canvas (damage-fx-gl.mjs), not an element. left/top are its centre in the layer.
      number() { const [n] = view.eyeStats().numbers; return n ? { left: n.x, top: n.y, visibility: n.shown ? '' : 'hidden' } : null; },
      // Painted = the view drew it this frame AND that canvas really holds pixels (its drawing buffer is only readable in the frame it was drawn).
      numberPixels() {
        const c = eye.damageLayer()?.querySelector('canvas');
        if (!c || !c.width || !c.height) return 0;
        const s = document.createElement('canvas');
        s.width = c.width; s.height = c.height;
        const g = s.getContext('2d');
        g.drawImage(c, 0, 0);
        const data = g.getImageData(0, 0, s.width, s.height).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]) n++;
        return n;
      },
      paintedNumbers() { return this.numberPixels() > 0 ? view.eyeStats().numbers.filter(n => n.shown).length : 0; } };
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
    await page.waitForFunction(() => { f.hit(); f.made = Math.max(f.made, f.stats().active); f.peak = Math.max(f.peak, f.pixels()); return f.stats().gl.draws > 0 && f.made > 0 && f.peak > 0; }, null, WAIT);
    const fx = await page.evaluate(() => ({ made: f.made, draws: f.stats().gl.draws, pixels: f.peak, glError: document.querySelector('.odin-eye-fx').getContext('webgl2').getError() }));
    assert.ok(fx.made > 0, 'a hit through the cue route builds instances');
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

// MapRenderer.js:238-240: a warp on one map frees the numbers and the effects, and the next hit plays. On the review's two directions: one was still on screen, in the corner, after the monster had gone.
for (const [label, x, y] of [['up-right', 200, 200], ['down-left', 0, 0]]) void test(`a same-map warp ${label} in real Chromium ends the number and the effects, and the next hit plays`, { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openPage(browser, 4);
    await page.evaluate(() => f.view.onCue({ kind: 'hit', entity: 20, damage: 246, t: performance.now(), facts: { s: 10, t: 20, tk: 'mob' } }));
    await page.waitForFunction(() => f.paintedNumbers() > 0, null, WAIT);
    await page.waitForFunction(() => { f.hit(); return f.stats().active > 0; }, null, WAIT);
    await page.evaluate(([nx, ny]) => { f.warp(nx, ny); f.warpAt = f.eye.state().frames; }, [x, y]);
    // Two frames, not until it is gone: a number ends by itself after 1500 ms (Damage.js:344), and that would pass with no free at all.
    await page.waitForFunction(() => f.eye.state().frames >= f.warpAt + 2, null, WAIT);
    // Q3: kids are the layer's children other than the numbers' one GL canvas (was: every child, when a number was an element); pixels: what that canvas shows.
    const after = await page.evaluate(() => ({ numbers: f.view.size(), effects: f.stats().active, kids: Array.from(f.eye.damageLayer().children).filter(n => n.tagName !== 'CANVAS').length, pixels: f.numberPixels() }));
    assert.deepEqual(after, { numbers: 0, effects: 0, kids: 0, pixels: 0 });
    // The engine reloads its assets: a later hit draws again.
    await page.waitForFunction(() => { f.eye.effect(0, 10); return f.stats().active > 0 && f.stats().gl.draws > 0; }, null, WAIT);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
