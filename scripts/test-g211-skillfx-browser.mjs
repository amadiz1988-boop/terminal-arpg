/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and the product modules are page globals */
// G8L-211 S15: the real odin-eye.js frame and the real sight lane (odin-sight-link.mjs), in Chromium, wired as app.js wires them.
// A Bash hit (skill 5, hitEffectId 1), a cast that arrives later (skill 271, beginCastEffectId 12) and a skill unit (kind 127, effect 25,
// stopped by its unitdel) show up in fx stats. A cast already in the store when the scene arrives does not. Every wait is a condition
// with an upper bound. No damage number is projected: the lane's tick presents skills on its own (R4, Legacy plays on packet arrival).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const ORIGIN = 'http://localhost:4799'; // a secure context, as the HTTPS page is (crypto.randomUUID in odin-sight-link.mjs)
const CLASSIC = ['archive/self-written/odin-ground.js', 'odin-skill-tables.generated.js', 'odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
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
    const { createOdinCombatView } = await import('/d/archive/self-written/odin-combat-view.mjs');
    const { createOdinSightLink } = await import('/d/odin-sight-link.mjs');
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const loadImage = () => { const c = makeCanvas(8, 8); return c; };
    // app.js's wiring: the eye's frame ticks the lane, the lane hands its tick's view to the mounted eye (odin-sight-link.mjs tick).
    // charId 0 and ready false: the lane sends no request; Native's state push and frames are fed below.
    let eye = null;
    const link = createOdinSightLink({ charId: () => 0, viewerToken: () => '', ready: () => false, closeView() {}, changed() {}, notify() {}, trace() {},
      commands: undefined, eye: () => eye, mapCellsFetch: () => Promise.resolve(new Response(new Uint8Array(4), { status: 404 })) });
    const server = Date.now() - performance.now(), at = () => server + performance.now();
    let ss = 0, cue = 0, presents = 0;
    const frame = (k, rest) => link.frame({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k, ts: at(), ...rest }, performance.now(), '');
    const ev = event => frame('ev', { ss: ++ss, ev: [{ at: at(), ...event }] });
    const unit = (id, kd, x, y) => ({ e: 'in', at: at(), id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 2, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
    const cast = () => ev({ e: 'cast', s: 10, t: 20, x: 100, y: 100, sk: 271, ms: 0, el: 0 });
    const painter = createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 }, identity: () => ({ charId: 150160, heroId: 10, session: 'skillfx' }), now: () => performance.now(),
      sight: t => link.view(t), loadMonsters: async () => ({ monsters: {} }), loadImage: async () => loadImage(), makeCanvas });
    const present = painter.presentSkillSight;
    painter.presentSkillSight = (view, sink, t) => { presents += 1; return present(view, sink, t); };
    // The page's scene is a promise (app.js roOdinScene): it is held back until the cast below is already in the lane's store.
    let installScene;
    const scene = new Promise(resolve => { installScene = () => resolve(painter); });
    eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => 10, makeCanvas, scene,
      observed: () => false, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] }),
      sightActive: () => link.isOpen(), sightFrame: t => link.tick(t), sight: t => link.view(t), fx: { loadImage } });
    const has = id => eye.fxStats().effects.some(effect => effect.effectId === id);
    globalThis.f = { eye, has, frames: () => eye.state().frames, presents: () => presents,
      castStored: () => link.view(performance.now()).entities.some(row => row.id === 10 && row.cast?.sk === 271),
      installScene: () => installScene(),
      arm: () => {
        f.marked = presents; f.seen = false;
        const look = () => { if (has(12)) f.seen = true; if (!f.seen) requestAnimationFrame(look); };
        requestAnimationFrame(look);
      },
      newCast: () => cast(),
      unit: () => ev({ e: 'unit', id: 50, x: 101, y: 100, kind: 127, src: 10, lv: 1 }),
      unitdel: () => ev({ e: 'unitdel', id: 50 }),
      bash: () => eye.onCombatCue({ kind: 'hit', entity: 20, damage: 120, t: performance.now(), eventId: `bash${++cue}`, segment: 0, hand: 0,
        facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 1, dmo: 1, dmg: 120, dmg2: 0, div: 1, ty: 0, skl: 5, lv: 1 } }) };
    eye.open(false);
    link.setWanted(true);
    link.state({ eye: { on: true } });
    frame('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' });
    ev(unit(20, 'mob', 102, 101));
    cast();
  });
  await page.waitForFunction(() => document.querySelector('.combat-window').dataset.odinEye === 'open' && f.eye.fxStats().enabled && f.frames() > 0, null, WAIT);
  return { page, errors };
}

test('skillfx page frame: the lane tick keeps a stored cast quiet, plays a later cast, a unit and a Bash hit', { timeout: 180000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openPage(browser);
    await page.waitForFunction(() => f.castStored(), null, WAIT);
    await page.evaluate(() => { f.arm(); f.installScene(); });
    await page.waitForFunction(() => f.presents() >= f.marked + 5, null, WAIT);
    const held = await page.evaluate(() => ({ cast: f.seen || f.has(12), bash: f.has(1) }));
    assert.equal(held.cast, false, 'skill 271 beginCastEffectId 12 was already in the store when the scene arrived');
    assert.equal(held.bash, false);
    await page.evaluate(() => f.newCast());
    await page.waitForFunction(() => f.has(12), null, WAIT);
    await page.evaluate(() => f.unit());
    await page.waitForFunction(() => f.has(25), null, WAIT);
    await page.evaluate(() => f.unitdel());
    await page.waitForFunction(() => !f.has(25), null, WAIT);
    await page.evaluate(() => f.bash());
    await page.waitForFunction(() => f.has(1), null, WAIT);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
