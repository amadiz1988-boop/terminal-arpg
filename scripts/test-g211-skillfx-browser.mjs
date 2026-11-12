/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and the product modules are page globals */
// G8L-211 S15 R1: the real odin-eye.js frame, in Chromium. A Bash hit (skill 5, hitEffectId 1)
// and a cast that arrives after the eye is open (skill 271, beginCastEffectId 12) show up in fx stats.
// A cast already in the store when the eye opens does not. Every wait is a condition with an upper bound.
// R3: no damage number is projected first; the page frame alone has to read sight (Legacy plays on packet arrival).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const ORIGIN = 'http://odin-skillfx.test';
const CLASSIC = ['odin-ground.js', 'odin-skill-tables.generated.js', 'odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const WAIT = { timeout: 30000 };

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

async function openPage(browser) {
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
  await page.evaluate(async () => {
    const { createOdinCombatView } = await import('/d/odin-combat-view.mjs');
    const { createTimeline } = await import('/d/rift-viewer/rift-core.js');
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const loadImage = () => { const c = makeCanvas(8, 8); return c; };
    const lane = createTimeline();
    let at = Date.now(), ss = 0, cue = 0;
    const unit = (id, kd, x, y) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 2, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
    const frame = (k, rest) => lane.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k, ts: at, ...rest }, at);
    at += 1; ss = 0;
    frame('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' });
    frame('ev', { ss: ++ss, ev: [unit(20, 'mob', 102, 101)] });
    const cast = (sk) => { at += 1; frame('ev', { ss: ++ss, ev: [{ e: 'cast', at, s: 10, t: 20, x: 100, y: 100, sk, ms: 0, el: 0 }] }); };
    cast(271);
    const sight = t => lane.view(performance.timeOrigin + t + 1000);
    const painter = createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 }, identity: () => ({ charId: 150160, heroId: 10, session: 'skillfx' }), now: () => performance.now(), sight,
      loadMonsters: async () => ({ monsters: {} }), loadImage: async () => loadImage(), makeCanvas });
    const eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => 10, makeCanvas, scene: painter,
      observed: () => false, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] }),
      sight, fx: { loadImage } });
    const has = id => eye.fxStats().effects.some(effect => effect.effectId === id);
    globalThis.f = { eye, has, frames: () => eye.state().frames,
      arm: () => {
        f.marked = eye.state().frames; f.seen = false;
        const look = () => { if (has(12)) f.seen = true; if (!f.seen) requestAnimationFrame(look); };
        requestAnimationFrame(look);
      },
      newCast: () => cast(271),
      bash: () => eye.onCombatCue({ kind: 'hit', entity: 20, damage: 120, t: performance.now(), eventId: `bash${++cue}`, segment: 0, hand: 0,
        facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 1, dmo: 1, dmg: 120, dmg2: 0, div: 1, ty: 0, skl: 5, lv: 1 } }) };
    eye.open(false);
  });
  await page.waitForFunction(() => document.querySelector('.combat-window').dataset.odinEye === 'open' && f.eye.fxStats().enabled && f.frames() > 0, null, WAIT);
  return { page, errors };
}

test('skillfx page frame: stored cast stays quiet, a later cast and a Bash hit play', { timeout: 180000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openPage(browser);
    await page.evaluate(() => f.arm());
    await page.waitForFunction(() => f.frames() >= f.marked + 5, null, WAIT);
    const held = await page.evaluate(() => ({ cast: f.seen || f.has(12), bash: f.has(1) }));
    assert.equal(held.cast, false, 'skill 271 beginCastEffectId 12 was already in the store when the eye opened');
    assert.equal(held.bash, false);
    await page.evaluate(() => f.newCast());
    await page.waitForFunction(() => f.has(12), null, WAIT);
    await page.evaluate(() => f.bash());
    await page.waitForFunction(() => f.has(1), null, WAIT);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
