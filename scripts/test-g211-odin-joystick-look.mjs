// G8L-211 joystick look (12/05 user, odin_joystick_c_floating_ghost_v2 then its correction): the stick stays in the bottom-left corner, a 120 px
// ring of a 1 px white line at 38 % and a 44 px knob (line 55 %, fill 6 %), no backdrop glass behind it and only the toolbar's faint dark disc (#843), opacity .6 at rest and 1 while held,
// the knob goes 38 px at most and goes back in .18 s. Only a press inside the ring steers; a press beside it (anywhere else, either half of the
// screen) neither steers nor moves the stick. In real Chromium on the real sources at a phone's 390 x 844, Playwright's manual clock.
// Expected values come from the user's spec in the task (G8L-211 R2 and its correction), not from the code.
// JOYSTICK_SHOTS=<dir> also writes the two screenshots the task asks for (rest, dragging).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const EXPLORE = 'odin-explore.mjs', CSS = 'game-glass.css', W = 390, H = 844;
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/${CSS}"></head>
<body style="margin:0;background:#5f8a4a"><section class="window combat-window" id="win" style="position:relative;height:${H}px"></section></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true });
  const page = await ctx.newPage();
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: overrides[path] ?? read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto('http://localhost/');
  await page.evaluate(async () => {
    const m = await import('/odin-explore.mjs');
    window.sent = [];
    window.x = m.createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', storage: null,
      post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
    const w = document.getElementById('win'); w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
    window.x.update({ allowed: true, dir: null, near: [] });
  });
  await page.clock.runFor(50);
  try { return await script(page); } finally { await ctx.close(); }
}
// The stick as drawn (transitions finished): its box, opacity, ring and knob lines, the knob's offset, and anything glassy or filled behind it.
const look = page => page.evaluate(() => {
  for (const a of document.getAnimations()) a.finish();
  const stick = document.querySelector('.odin-explore-stick'), knob = document.querySelector('.odin-explore-knob');
  const r = stick.getBoundingClientRect(), k = getComputedStyle(knob), s = getComputedStyle(stick), t = new DOMMatrix(k.transform);
  const nodes = [document.querySelector('.odin-explore-zone'), stick, knob];
  const probe = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'height: var(--bottom-reserve, 0px)' }));
  const reserve = probe.getBoundingClientRect().height; probe.remove(); // the phone's bottom bar (game-glass.css --bottom-reserve)
  return { left: r.left, bottom: innerHeight - reserve - r.bottom, size: [r.width, r.height], opacity: Number(s.opacity), ring: `${s.borderTopWidth} ${s.borderTopColor}`,
    knob: [knob.getBoundingClientRect().width, `${k.borderTopWidth} ${k.borderTopColor}`, k.backgroundColor], knobBack: k.transitionDuration,
    at: [Math.round(t.m41 * 10) / 10, Math.round(t.m42 * 10) / 10],
    glass: nodes.some(n => { const c = getComputedStyle(n); return c.backdropFilter !== 'none' || c.backgroundImage !== 'none'; }),
    fill: [getComputedStyle(nodes[0]).backgroundColor, s.backgroundColor] };
});
const moves = page => page.evaluate(() => window.sent.filter(s => s.action === 'explore_move').map(s => s.dir ?? null));
// 12/11 drone-ui-unify (#843, user: one style with the toolbar): the ring's disc is the toolbar's dark glass (--glass-icon-fill rgb(12 20 38 / 58%), game-glass.css:22) at half strength = rgb(12 20 38 / 29%); no backdrop-filter or image, so `glass` stays false.
const STICK_FILL = 'color(srgb 0.0470588 0.0784314 0.14902 / 0.29)';
const REST = { left: 24, bottom: 28, size: [120, 120], opacity: 0.6, ring: '1px rgba(255, 255, 255, 0.38)',
  knob: [44, '1px rgba(255, 255, 255, 0.55)', 'rgba(255, 255, 255, 0.06)'], knobBack: '0.18s', at: [0, 0], glass: false, fill: ['rgba(0, 0, 0, 0)', STICK_FILL] };
const CX = 24 + 60, CY = H - 73 - 28 - 60; // the ring's centre at rest: 28 px above the 73 px bottom bar (asserted in REST)

// L1 rest: bottom-left, visible (.6), thin white ring and knob, no glass, no fill.
const rest = async page => { assert.deepEqual(await look(page), REST); };
// L2 inside the ring: it steers at once from the ring's centre (a press right of centre is east, rAthena path.hpp 6), shows at 1, the knob
// stops at 38 px, the stick stays where it is; letting go stops the walk and brings it back to rest.
const inside = async page => {
  await page.mouse.move(CX + 30, CY); await page.mouse.down();
  assert.deepEqual(await moves(page), [6], 'a press right of the centre walks east at once');
  await page.mouse.move(CX, CY - 100); await page.clock.runFor(200); // past the 125 ms send gap
  const held = await look(page);
  if (process.env.JOYSTICK_SHOTS) await page.screenshot({ path: join(process.env.JOYSTICK_SHOTS, 'joystick-dragging-390x844.png') });
  assert.deepEqual(held, { ...REST, knobBack: '0s', opacity: 1, at: [0, -38] }, 'held: 1, knob 38 px north, not moved');
  await page.mouse.up(); await page.clock.runFor(200);
  assert.deepEqual(await moves(page), [6, 0, null], 'east, north, then stop');
  assert.deepEqual(await look(page), REST, 'back to rest');
};
// L3 beside the ring: the left half above it, the right half, and the corner of the ring's square (sent straight to the stick's element, so
// the page's own check is what holds it) - nothing is sent, the stick neither moves nor lights up.
const outside = async page => {
  for (const [x, y] of [[100, 500], [CX, CY - 75], [300, CY], [W - 10, H - 10]]) {
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40, y - 40);
    assert.deepEqual(await look(page), REST, `press at (${x},${y})`);
    await page.mouse.up();
  }
  // 12/10 stick-stuck: a made-up pointerId cannot be captured (InvalidStateError) and owns nothing, so the corner press gets a capture that works (the zone is round: a real mouse never hits the corner).
  await page.evaluate(([x, y]) => { const zone = document.querySelector('.odin-explore-zone'); zone.setPointerCapture = () => {};
    zone.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, clientX: x, clientY: y })); }, [CX + 55, CY + 55]);
  assert.equal(await page.evaluate(() => window.x.diagnostics().pointer), null, "the ring's square corner does not take the finger");
  await page.clock.runFor(200);
  assert.deepEqual(await moves(page), [], 'nothing sent');
  assert.deepEqual(await look(page), REST);
  if (process.env.JOYSTICK_SHOTS) await page.screenshot({ path: join(process.env.JOYSTICK_SHOTS, 'joystick-rest-390x844.png') });
};
const SCENARIOS = { rest, inside, outside };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`joystick look ${name}`, { timeout: 60000 }, () => run({}, scenario));

const mutate = (path, from, to) => () => { const source = read(path); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [path]: source.replace(from, () => to) }; };
const MUTANTS = {
  floatsToFinger: [mutate(EXPLORE, 'origin = centre;', 'origin = { x: event.clientX, y: event.clientY };'), inside],
  travel40: [mutate(EXPLORE, 'TRAVEL = 38', 'TRAVEL = 40'), inside],
  cornerTakes: [mutate(EXPLORE, 'if (Math.hypot(event.clientX - centre.x, event.clientY - centre.y) > box.width / 2) return;', ''), outside],
  halfScreenZone: [mutate(CSS, 'bottom: calc(var(--bottom-reserve, 0px) + 28px); width: 120px; height: 120px;', 'bottom: var(--bottom-reserve, 0px); width: 50%; height: 40%;'), outside],
  restOpaque: [mutate(CSS, 'transparent); opacity: 0.6;', 'transparent); opacity: 1;'), rest],
  heldDim: [mutate(CSS, '.odin-explore-stick.is-active { opacity: 1; transition: none; }', ''), inside],
  glassBack: [mutate(EXPLORE, '<div class="odin-explore-stick is-rest">', '<div class="odin-explore-stick glass-pane is-rest">'), rest],
  knobSnapsBack: [mutate(CSS, 'background: rgb(255 255 255 / 6%); transition: transform 180ms ease;', 'background: rgb(255 255 255 / 6%);'), rest],
};
for (const [name, [overrides, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 60000 }, async () => {
  await assert.rejects(run(overrides(), scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
