/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and roOdin* are globals */
// G8L-211 Q1 (review R1, lessons M70 / M36): the inputs that reach the decisions of select() which no mutant can be told from through the page,
// fed through the public entries (roOdinEye.mount -> ground.draw, and provider.draw itself): map names every object inherits, live maps that
// are no map, and a load superseded at each of its awaits and while old textures are still being released. The index contents of the same
// kind (maps absent, null, 0, '', false) are rows of scripts/test-odin-ground-light-web.mjs "select: index (...)".
// Equivalent rows and what feeds each: scripts/lib/odin-ground-light-mutants.mjs WEB_EQUIVALENT. Real Chromium, manual clock, no timed waits.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, pageFixture } from './lib/odin-ground-browser.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const plain = async (config, fn) => { const page = await pageFixture(browser, config); try { await fn(page); } finally { await page.close(); } };
const indexUrl = '/ro/data/odin-ground-index.json', southUrl = '/ro/client/ground/layouts/south.json', textureUrl = '/ro/client/ground/textures/fixture.png';

// Names every object inherits (toString, constructor, __proto__, ...) are maps only when the index has them as its own keys.
for (const name of ['toString', '__proto__', 'constructor', 'hasOwnProperty', 'valueOf']) for (const own of [false, true]) {
  test(`select: a map named ${name} ${own ? 'that the index has as its own key loads' : 'is not in the index, whatever an object inherits'}`, { timeout: 60000 }, async () => {
    await plain({}, async (page) => {
      const seen = await page.evaluate(async ({ url, name, own, south }) => {
        // Written as text: JSON.parse makes "__proto__" an own key, which an object literal would not.
        if (own) f.files[url] = new Blob([`{"version":1,"maps":{${JSON.stringify(name)}:"${south}","prt_fild08":"${south}"}}`]);
        const urls = () => f.requests.map((r) => String(r.url).split('/').pop());
        f.live.map = name; await f.open();
        const first = [f.state().status, f.state().map, urls()];
        for (let i = 0; i < 5; i++) f.step();
        const frames = f.requests.length, minimap = f.draws.some((d) => d.kind === 'minimap');
        f.live.map = 'prt_fild08'; f.step(); await f.provider.settled(); f.step();
        return { first, frames, minimap, then: [f.state().status, f.state().map, urls().slice(frames), f.bitmaps.filter((b) => !b.closed).length] };
      }, { url: indexUrl, name, own, south: southUrl });
      if (own) assert.deepEqual({ ...seen, minimap: null }, { first: ['ready', name, ['odin-ground-index.json', 'south.json', 'fixture.png']], frames: 3, minimap: null,
        then: ['ready', 'prt_fild08', ['south.json', 'fixture.png'], 1] });
      else assert.deepEqual(seen, { first: ['failed', name, ['odin-ground-index.json']], frames: 1, minimap: true, then: ['ready', 'prt_fild08', ['south.json', 'fixture.png'], 1] });
    });
  });
}

// No map at all. draw() takes a view without a map as nothing to draw (odin-eye.js:380 passes live?.map as it is): the ground is not asked to
// select anything, so what it had stays as it was and what was closed stays closed.
const NO_MAP = ['null', 'undefined', '0', 'empty text', 'false', 'NaN'];
for (const [which, label] of NO_MAP.entries()) test(`select: a live map that is ${label} is no map: nothing is asked for, a closed ground stays closed and a ready one stays`, { timeout: 60000 }, async () => {
  await plain({}, async (page) => {
    const rows = await page.evaluate(async (which) => {
      const odd = () => [null, undefined, 0, '', false, NaN][which], rows = [];
      const row = () => { const s = f.state(); return [s.status, s.map, f.requests.length, f.bitmaps.filter((b) => !b.closed).length]; };
      f.live.map = odd(); await f.open(); for (let i = 0; i < 3; i++) f.step(); rows.push(row());
      f.live.map = 'prt_fild08'; f.step(); await f.provider.settled(); f.step(); rows.push(row());
      f.live.map = odd(); for (let i = 0; i < 3; i++) f.step(); await f.provider.settled(); rows.push(row());
      f.eye.close(); f.step(1000); rows.push(row());
      await f.open(); for (let i = 0; i < 3; i++) f.step(); rows.push(row());
      f.live.map = 'prt_fild08'; f.step(); await f.provider.settled(); f.step(); rows.push(row());
      return rows;
    }, which);
    assert.deepEqual(rows, [['closed', null, 0, 0], ['ready', 'prt_fild08', 3, 1], ['ready', 'prt_fild08', 3, 1], ['closed', null, 3, 0], ['closed', null, 3, 0], ['ready', 'prt_fild08', 5, 1]], label);
  });
});

test('select: provider.draw without a map draws nothing and asks for nothing, before any load and after a close; the same map loads again after a close', { timeout: 60000 }, async () => {
  await plain({}, async (page) => {
    const seen = await page.evaluate(async () => {
      const ctx = f.makeCanvas(400, 400).getContext('2d'), odd = [null, undefined, 0, '', false, NaN], view = { map: 'prt_fild08', x: 20, y: 20 };
      const before = odd.map((map) => f.provider.draw(ctx, { map, x: 20, y: 20 })), fresh = [f.state().status, f.state().map, f.requests.length];
      const loading = f.provider.draw(ctx, view); await f.provider.settled();
      const ready = [f.provider.draw(ctx, view), f.state().status, f.requests.length];
      const kept = odd.map((map) => f.provider.draw(ctx, { map, x: 20, y: 20 })), still = [f.state().status, f.state().map, f.requests.length];
      f.provider.close();
      const after = odd.map((map) => f.provider.draw(ctx, { map, x: 20, y: 20 })), closed = [f.state().status, f.state().map, f.requests.length, f.bitmaps.every((b) => b.closed)];
      const reloading = f.provider.draw(ctx, view); await f.provider.settled();
      return { before, fresh, loading, ready, kept, still, after, closed, reloading, again: [f.provider.draw(ctx, view), f.state().status, f.state().map, f.requests.length] };
    });
    const none = Array(6).fill(false);
    assert.deepEqual(seen, { before: none, fresh: ['closed', null, 0], loading: false, ready: [true, 'ready', 3], kept: none, still: ['ready', 'prt_fild08', 3],
      after: none, closed: ['closed', null, 3, true], reloading: false, again: [true, 'ready', 'prt_fild08', 5] });
  });
});

// ---- A load that is superseded: by a close, a map change, a close and reopen in one frame, or a change there and back, while select waits at
// each of its awaits. Whatever the moment, at rest there is one ground: the last map asked for, one set of textures, and no request left
// alive but that load's own (every earlier one carries an aborted signal).
const WAITS = /** @type {any[][]} */ ([['index', { defer: 'index.json' }], ['layout', { defer: 'south.json' }], ['texture', { defer: 'fixture.png' }], ['decode', { deferDecode: true }]]);
// Held requests and decodes are let go, and every later one passes at once; then every load that was ever started is waited for (no time is waited).
const letGo = async (page) => page.evaluate(async () => {
  f.gates.push = (resolve) => { resolve(); return 0; };
  while (f.gates.length) f.gates.shift()();
  await Promise.all(f.loads); await f.provider.settled(); f.step(); await f.provider.settled();
});
const atRest = (page) => page.evaluate(() => {
  const s = f.state(), alive = f.requests.filter((r) => !r.signal.aborted);
  return { status: s.status, map: s.map, kept: [s.dataBytes > 0, s.textureBytes, s.cacheTiles > 0], textures: f.bitmaps.filter((b) => !b.closed).length,
    alive: alive.map((r) => String(r.url).split('/').pop()), loads: new Set(alive.map((r) => r.signal)).size };
});
const READY = (map, files) => ({ status: 'ready', map, kept: [true, 4096, true], textures: 1, alive: files, loads: 1 });
const CLOSED = { status: 'closed', map: null, kept: [false, 0, false], textures: 0, alive: [], loads: 0 };
for (const [where, config] of WAITS) test(`select: superseded while it waits for the ${where}: close, map change, close and reopen in one frame, there and back`, { timeout: 120000 }, async () => {
  // The index is asked for again only by a load that starts before any index has arrived.
  const first = where === 'index' ? ['odin-ground-index.json'] : [];
  const waiting = async (page) => page.evaluate(async () => { f.loads = []; f.act = (fn) => { f.loads.push(f.provider.settled()); fn(); }; f.eye.open(false); f.step(); await f.deferred; f.loads.push(f.provider.settled()); });
  await plain(config, async (page) => {
    await waiting(page);
    await page.evaluate(() => f.act(() => { f.eye.close(); }));
    await letGo(page);
    assert.deepEqual(await atRest(page), CLOSED, 'closed while waiting: nothing lands');
    await page.evaluate(async () => { f.step(1000); await f.open(); });
    assert.deepEqual(await atRest(page), READY('prt_fild08', [...first, 'south.json', 'fixture.png']), 'and the reopened eye has its ground');
  });
  await plain(config, async (page) => {
    await waiting(page);
    await page.evaluate(() => f.act(() => { f.live.map = 'pay_fild01'; f.step(); }));
    await letGo(page);
    assert.deepEqual(await atRest(page), READY('pay_fild01', [...first, 'pay.json', 'fixture.png']), 'the map changed to is the one that lands');
    await page.evaluate(async () => { f.live.map = 'prt_fild08'; f.step(); await f.provider.settled(); f.step(); });
    assert.deepEqual(await atRest(page), READY('prt_fild08', ['south.json', 'fixture.png']), 'and back');
  });
  await plain(config, async (page) => {
    await waiting(page);
    await page.evaluate(() => f.act(() => { f.eye.close(); f.eye.open(false); f.step(); }));
    await letGo(page);
    assert.deepEqual(await atRest(page), READY('prt_fild08', [...first, 'south.json', 'fixture.png']), 'closed and reopened in one frame: one ground, from the second load');
  });
  await plain(config, async (page) => {
    await waiting(page);
    await page.evaluate(() => { f.act(() => { f.live.map = 'pay_fild01'; f.step(); }); f.act(() => { f.live.map = 'prt_fild08'; f.step(); }); });
    await letGo(page);
    assert.deepEqual(await atRest(page), READY('prt_fild08', [...first, 'south.json', 'fixture.png']), 'there and back: the map in between never lands');
  });
});

test('select: superseded while the old textures are still being released: the map in between is never asked for, a close ends the wait', { timeout: 120000 }, async () => {
  const textures = Array.from({ length: 6 }, () => ({ path: textureUrl, width: 32, height: 32 })), six = Array(6).fill('fixture.png');
  const ready = (map, files) => ({ ...READY(map, files), kept: [true, 6 * 4096, true], textures: 6 });
  // Two textures are released a frame: after a change at frame 1 and the change back at frame 2, two of the six are still open.
  await plain({ layout: { textures } }, async (page) => {
    await page.evaluate(() => f.open());
    const held = await page.evaluate(async () => {
      f.loads = [f.provider.settled()];
      f.live.map = 'pay_fild01'; f.step(); f.loads.push(f.provider.settled());
      f.live.map = 'prt_fild08'; f.step(); f.loads.push(f.provider.settled());
      const held = [f.bitmaps.filter((b) => !b.closed).length, f.requests.length];
      f.step(); await Promise.all(f.loads); f.step();
      return held;
    });
    assert.deepEqual(held, [2, 8], 'nothing is asked for while old textures are open');
    assert.deepEqual(await atRest(page), ready('prt_fild08', ['south.json', ...six]));
    assert.deepEqual(await page.evaluate(() => [f.requests.length, f.requests.some((r) => r.url.endsWith('pay.json'))]), [15, false]);
  });
  await plain({ layout: { textures } }, async (page) => {
    await page.evaluate(() => f.open());
    const closed = await page.evaluate(async () => {
      f.loads = [f.provider.settled()];
      f.live.map = 'pay_fild01'; f.step(); f.loads.push(f.provider.settled());
      f.eye.close(); await Promise.all(f.loads);
      return f.requests.length;
    });
    assert.equal(closed, 8, 'the load that waited is over without a request');
    assert.deepEqual(await atRest(page), CLOSED);
    await page.evaluate(async () => { f.step(1000); await f.open(); });
    assert.deepEqual(await atRest(page), ready('pay_fild01', ['pay.json', ...six]));
  });
});
