// G8L-211 stick feel (12/06 user: 按住上下左右走會「左右左右」蛇行; a real thumb rests on the edge of two sectors and must not send two
// directions in turn). Real Chromium on the real odin-explore.mjs, Playwright's manual clock, a recording transport. Expected values come from
// the rule in RESEARCH.md, not from the code: on the screen the straight sectors are 60 deg wide and the diagonals 30 (CARDINAL_DEG); a held
// direction stays until the thumb is 10 deg past its sector's edge (HYSTERESIS_DEG); sends are a change only, 150 ms apart at least
// (SEND_GAP_MS), the last direction of a gap. Thumb tracks: scripts/lib/stick-thumb-model.mjs (edge dwell, 0.5..2 deg / 100 ms drift, arc; 3
// radii). ?stickdbg=1 keeps a phone's own tracks in localStorage only, and such a track replays here the same as a model's.
// Every rule has a mutant below (the source changed in memory, served instead of the file): each must turn a scenario red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { INTENTS, MODELS, RADII, recordedTrack, thumbTrack } from './lib/stick-thumb-model.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const EXPLORE = 'odin-explore.mjs';
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"></head><body style="margin:0">
<section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;height:400px"><div class="console" id="log">log</div></section></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script, query = '') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto(`http://localhost/${query}`);
  try { return await script(page); } finally { await ctx.close(); }
}
async function mount(page) {
  await page.evaluate(async () => {
    const m = await import('/odin-explore.mjs');
    Object.assign(window, { m, sent: [], cam: 0 });
    window.x = m.createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', camera: () => window.cam,
      post: (cid, body) => { window.sent.push({ dir: body.dir ?? null, at: performance.now() }); return Promise.resolve({}); }, storage: localStorage });
    window.x.update({ allowed: true, dir: null, near: [] });
  });
  return page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
}
// One press along rows [[ms, dx, dy]], then the release; the sends of this press [dir, ms from the press]. The press and the release are the
// mouse's (pointer 1, so the stick's setPointerCapture holds as on a phone); the moves between are that pointer's pointermove events, queued on
// the page's clock at their own ms (one round trip per press, not per sample).
async function press(page, c, rows) {
  const [[, dx0, dy0]] = rows;
  await page.evaluate(() => { window.sent.length = 0; });
  await page.mouse.move(c.x + dx0, c.y + dy0); await page.mouse.down();
  const t0 = await page.evaluate(([c, rows]) => {
    const zone = document.querySelector('.odin-explore-zone'), t0 = performance.now();
    for (const [t, dx, dy] of rows.slice(1)) setTimeout(() => zone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', isPrimary: true,
      clientX: c.x + dx, clientY: c.y + dy, buttons: 1, bubbles: true, cancelable: true })), t);
    return t0;
  }, [c, rows]);
  await page.clock.runFor(rows.at(-1)[0]);
  await page.mouse.up();
  await page.clock.runFor(400); // the stop leaves; the next press starts clear of this one's gap
  return page.evaluate(t => window.sent.map(s => [s.dir, Math.round(s.at - t)]), t0);
}
// rAthena dir (path.hpp:16-27, counter-clockwise from north) of a screen angle clockwise from up, camera 0.
const dirOf = deg => ((8 - Math.round(deg / 45)) % 8 + 8) % 8;
const at = (deg, r = 30) => [r * Math.sin(deg * Math.PI / 180), -r * Math.cos(deg * Math.PI / 180)];

// S1 sectors and hysteresis (the rule's own numbers): [deg clockwise from up, camera, held, want].
const sectors = async page => {
  await mount(page);
  const rows = [[0, 0, null, 0], [29, 0, null, 0], [31, 0, null, 7], [45, 0, null, 7], [59, 0, null, 7], [61, 0, null, 6], [-29, 0, null, 0], [-31, 0, null, 1],
    [180, 0, null, 4], [211, 0, null, 3], [269, 0, null, 2], [301, 0, null, 1], // no held: straight +-30, diagonal +-15
    [39, 0, 0, 0], [41, 0, 0, 7], [-39, 0, 0, 0], [-41, 0, 0, 1], // held straight: 30 + 10
    [21, 0, 7, 7], [19, 0, 7, 0], [69, 0, 7, 7], [71, 0, 7, 6], // held diagonal: 15 + 10 around 45
    [39, 2, 2, 2], [41, 2, 2, 1], [0, 2, null, 2], [21, 2, 1, 1], [19, 2, 1, 2], // the camera turns screen and held alike
    [90, 0, 0, 6], [0, 0, 9, 0], [0, 0, -1, 0], [0, 0, 1.5, 0]]; // a far thumb leaves; a held out of 0..7 is none
  for (const [deg, cam, held, want] of rows) assert.equal(await page.evaluate(a => window.m.stickDir(...a), [...at(deg), cam, held]), want, `${deg} deg camera ${cam} held ${held}`);
  assert.equal(await page.evaluate(() => window.m.stickDir(3, -3, 0, 0)), null, 'the dead zone wins over held');
};
// S2 thumb replay: every model x aim x radius. A straight aim (the user's up/down/left/right) sends exactly that one direction while held
// (edge: 22 deg off, drift <= 25, arc +-20 are all inside 30 + 10); every press: no direction twice in a row, sends >= 150 ms apart, one stop.
const replay = async page => {
  const c = await mount(page);
  for (const intent of Object.keys(INTENTS)) for (const model of MODELS) for (const radius of RADII) {
    const sends = await press(page, c, thumbTrack({ intent, model, radius }));
    const name = `${intent}/${model}/r${radius}`, walk = sends.slice(0, -1);
    assert.deepEqual(sends.at(-1)?.[0], null, `${name}: the release stops`);
    for (let i = 1; i < sends.length; i++) {
      assert.notEqual(sends[i][0], sends[i - 1][0], `${name}: no repeat ${JSON.stringify(sends)}`);
      assert.ok(sends[i][1] - sends[i - 1][1] >= 150, `${name}: 150 ms apart ${JSON.stringify(sends)}`);
    }
    if (INTENTS[intent] % 90 === 0) assert.deepEqual(walk.map(s => s[0]), [dirOf(INTENTS[intent])], `${name}: one direction ${JSON.stringify(sends)}`);
  }
};
// S2b a thumb resting on a new edge (30 deg off a straight aim, wobbling +-3, every aim's side and 3 radii) sends one direction while held:
// whichever side it first fell on stays, as the wobble never reaches 10 deg past the edge (HYSTERESIS_DEG).
const seam = async page => {
  const c = await mount(page);
  for (const intent of Object.keys(INTENTS)) for (const radius of RADII) {
    const sends = await press(page, c, thumbTrack({ intent, model: 'seam', radius, holdMs: 1500 }));
    assert.equal(sends.length, 2, `${intent}/seam/r${radius}: one direction, then the stop ${JSON.stringify(sends)}`);
  }
};
// S3 the gap merges: a quick turn through two sectors within 150 ms sends only the last; a thumb back on the sent one sends nothing.
const merge = async page => {
  const c = await mount(page);
  const sends = await press(page, c, [[0, ...at(0)], [40, ...at(-90)], [80, ...at(-135)], [200, ...at(-135)], [220, ...at(-90)], [240, ...at(-135)], [500, ...at(-135)]]);
  assert.deepEqual(sends.map(s => s[0]), [0, 3, null], `${JSON.stringify(sends)}`);
  assert.equal(sends[1][1], 150, 'the turn leaves when the gap ends');
};
// S4 ?stickdbg=1: a press is kept in localStorage (offsets, camera, sends, the release row) and replays to the same sends; the export link is
// there. Without the flag nothing is kept and no link is made.
const recorder = async page => {
  const c = await mount(page);
  const track = thumbTrack({ intent: 'up', model: 'edge', radius: 22, holdMs: 600 });
  const sends = await press(page, c, track);
  const kept = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), 'ghost-island.stickdbg.v1');
  assert.equal(kept?.v, 1); assert.equal(kept.presses.length, 1);
  const [p] = kept.presses;
  assert.equal(p.p.length, track.length + 1, 'every sample and the release');
  assert.deepEqual(p.p.at(-1).slice(1, 3), [null, null]);
  assert.deepEqual(p.s.map(s => s[1]), sends.map(s => s[0]), 'the sends are kept');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.odin-explore-stickdbg').length), 1, 'the export link');
  const again = recordedTrack(p);
  assert.deepEqual((await press(page, c, again.rows)).map(s => s[0]), sends.map(s => s[0]), 'the kept track replays to the same sends');
  assert.equal((await page.evaluate(k => JSON.parse(localStorage.getItem(k)), 'ghost-island.stickdbg.v1')).presses.length, 2);
};
const noRecorder = async page => {
  const c = await mount(page);
  await press(page, c, thumbTrack({ intent: 'up', model: 'edge', radius: 22, holdMs: 300 }));
  assert.equal(await page.evaluate(k => localStorage.getItem(k), 'ghost-island.stickdbg.v1'), null, 'nothing kept without the flag');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.odin-explore-stickdbg').length), 0);
};

const SCENARIOS = { sectors, replay, seam, merge, noRecorder };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`stick feel ${name}`, { timeout: 300000 }, () => run({}, scenario));
void test('stick feel recorder', { timeout: 120000 }, () => run({}, recorder, '?stickdbg=1'));

const mutate = (path, from, to) => {
  const text = read(path);
  if (text.split(from).length !== 2) throw new Error(`mutation anchor not unique: ${from}`);
  return { [path]: text.replace(from, () => to) };
};
const MUTANTS = {
  eightEqualSectors: [mutate(EXPLORE, 'CARDINAL_DEG = 60', 'CARDINAL_DEG = 45'), sectors],
  noHysteresis: [mutate(EXPLORE, 'HYSTERESIS_DEG = 10', 'HYSTERESIS_DEG = 0'), seam],
  hysteresisTooWide: [mutate(EXPLORE, 'HYSTERESIS_DEG = 10', 'HYSTERESIS_DEG = 20'), sectors],
  hysteresisIgnoresCamera: [mutate(EXPLORE, 'const screen = (((held - cam) % 8) + 8) % 8;', 'const screen = held;'), sectors],
  diagonalHalfWrong: [mutate(EXPLORE, '(screen % 2 ? 90 - CARDINAL_DEG : CARDINAL_DEG) / 2', 'CARDINAL_DEG / 2'), sectors],
  moveForgetsHeld: [mutate(EXPLORE, 'steer(stickDir(dx, dy, camera(), want));', 'steer(stickDir(dx, dy, camera()));'), seam],
  beatForgetsHeld: [mutate(EXPLORE, 'stickDir(sx, sy, camera(), want) : keysDir', 'stickDir(sx, sy, camera()) : keysDir'), seam],
  gapBack125: [mutate(EXPLORE, 'SEND_GAP_MS = 150', 'SEND_GAP_MS = 125'), merge],
  recorderAlwaysOn: [mutate(EXPLORE, "if (!/[?&]stickdbg=1(&|$)/.test(view.location?.search ?? '') || !storage) return off;", 'if (!storage) return off;'), noRecorder],
  recorderDropsRelease: [mutate(EXPLORE, 'press.p.push([ms(), null, null, camera() | 0]); save();', 'save();'), 'recorder'],
  recorderDuplicates: [mutate(EXPLORE, '...load().filter(row => row?.at !== press.at), press]', '...load(), press]'), 'recorder'],
};
for (const [name, [overrides, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 300000 }, async () => {
  const query = scenario === 'recorder' ? '?stickdbg=1' : '';
  await assert.rejects(run(overrides, scenario === 'recorder' ? recorder : scenario, query), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
