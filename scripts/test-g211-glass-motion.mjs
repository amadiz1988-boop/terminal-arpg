// G8L-211 glass motion (glass-motion.css; 12/08 user: six Kites Motion prompts, spec in the g211-ui-motion work order).
// Rule: the module only draws states other code owns. Every motion is finite (a resting screen runs no animation), the springs are the
// prompts' values, reduced motion drops every transform and animation, and no key moves, resizes or changes what it does.
// Real Chromium, the real index.html markup and the real stylesheets; module-built scenes use the modules' own classes and nesting
// (merchant-frozen-ui.mjs:7,18, job-change-ui.mjs:113-149, krm-frozen-shared.mjs:20-24). No sleeps: animations are finished through the
// Web Animations API (Animation.finish() throws on an infinite one, so it doubles as the "no endless loop" check).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const ROOT = join(import.meta.dirname, '..');
const DASH = join(ROOT, 'ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const CSS = read('glass-motion.css');
const TYPES = { '.css': 'text/css', '.html': 'text/html' };

// Damped spring sampled at even steps (independent of the CSS): x(t) = 1 - e^(-z w t) (cos wd t + z w / wd sin wd t).
const spring = (w0, z, ms, n) => {
  const wd = w0 * Math.sqrt(1 - z * z), x = t => 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t));
  return Array.from({ length: n + 1 }, (_, i) => (i === n ? 1 : x((ms / 1000) * (i / n))));
};
const k = Math.sqrt(500);
const SPRINGS = { // prompt values: 1 response 0.45 / damping 0.55; 3 response 0.35 / 0.75; 5 stiffness 500 / damping 30; 4 stiffness 500 / damping 25
  '--gm-jelly': spring((2 * Math.PI) / 0.45, 0.55, 800, 40),
  '--gm-morph': spring((2 * Math.PI) / 0.35, 0.75, 440, 24),
  '--gm-pop': spring(k, 30 / (2 * k), 440, 24),
  '--gm-badge': spring(k, 25 / (2 * k), 440, 24),
};

test('the springs are the prompts\' parameters', () => {
  const block = CSS.slice(CSS.indexOf('@supports (transition-timing-function: linear(0, 1))'));
  for (const [name, want] of Object.entries(SPRINGS)) {
    const m = block.match(new RegExp(`${name}: linear\\(([^)]*)\\)`));
    assert.ok(m, `${name} has a linear() curve`);
    const got = m[1].split(',').map(Number);
    assert.equal(got.length, want.length, `${name} point count`);
    got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 0.0015, `${name}[${i}] ${v} != ${want[i].toFixed(3)}`));
  }
});

test('the page loads the module after every other stylesheet and publishes it', () => {
  const sheets = [...read('index.html').matchAll(/<link rel="stylesheet" href="\/([^"]+)"/g)].map(m => m[1]);
  assert.equal(sheets.at(-1), 'glass-motion.css');
  assert.match(readFileSync(join(ROOT, 'ops/ro-stack/dashboard-static-files.mjs'), 'utf8'), /"glass-motion\.css"/);
  assert.match(readFileSync(join(ROOT, 'scripts/dashboard-static-files.json'), 'utf8'), /"glass-motion\.css"/);
});

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// The real header, hunt toolbar and LOG title bar out of index.html (not hand-written), plus module-shaped scenes.
const html = read('index.html');
const slice = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, `index.html anchor moved: ${from}`); return html.slice(a, b); };
const TOP = slice('<header id="topBar"', '<section id="system"') + '</div></header>';
const HUNT = slice('<div class="hunt-toolbar">', '<div class="console" id="log">') + '</section>';
const SCENES = `<div class="service-entry-host town-service-open" style="position:relative;height:768px"><div class="town-service-surface"><div class="town-service-scene shop-scene" data-state="READY">
<section class="window town-service-window"><div class="titlebar"><span>道具商人</span></div><div class="town-service-foot"><span>持有</span><button type="button" class="primary" id="shopKey">確定</button></div></section></div></div></div>
<section id="job_change"><div class="town-service-scene job-change-scene" data-state="READY"><section class="window job-change-service-window"><div class="job-change-choices">
<button class="job-change-choice" role="radio" aria-checked="false" data-next-job="1">劍士</button><button class="job-change-choice" role="radio" aria-checked="false" data-next-job="19">詩人</button></div>
<div class="job-change-footer"><button class="job-change-confirm" id="jobKey">確定轉職</button></div></section></div></section>
<div class="world-map-floor-buttons"><button class="world-map-floor-button" aria-pressed="false">1F</button><button class="world-map-floor-button" aria-pressed="false">2F</button></div>
<div class="combat-window"><div class="odin-fs-bar"><button class="odin-fs-immersive" aria-pressed="false"><i><svg viewBox="0 0 24 24"></svg></i></button></div></div>`;
const SHEETS = ['styles.css', 'game-glass.css', 'top-bar.css', 'odin-eye.css', 'krm-frozen.css', 'job-change-ui.css'];
const PAGE = withMotion => `<!doctype html><html><head><meta charset="utf-8">${SHEETS.map(f => `<link rel="stylesheet" href="/${f}">`).join('')}
${withMotion ? '<link rel="stylesheet" href="/glass-motion.css">' : ''}</head><body class="nav-float"><main id="game" class="desktop">${TOP}<section id="hunt" class="panel active" style="margin-top:140px">${HUNT}<div style="position:relative;z-index:0">${SCENES}</div></section></main></body></html>`;

async function open({ withMotion = true, reduced = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!path) return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE(withMotion) });
    if (TYPES[extname(path)]) { try { return route.fulfill({ status: 200, contentType: TYPES[extname(path)], body: read(path) }); } catch { /* not ours */ } }
    return route.fulfill({ status: 404, body: '' });
  });
  const page = await ctx.newPage();
  await page.goto('http://motion.test/');
  return { ctx, page };
}

// Every state the owning modules write, in the order a player meets them.
const STATES = [
  ['hunt press', async page => { const b = await page.locator('#start').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    assert.ok(await page.evaluate(() => document.getElementById('start').matches(':active')), 'the press lands on 玩家狩獵'); }],
  ['hunt release', page => page.mouse.up()],
  ['eye on', page => page.evaluate(() => { const b = document.getElementById('odinEyeToggle'); b.classList.add('is-on'); b.setAttribute('aria-pressed', 'true'); })],
  ['immersive on', page => page.evaluate(() => document.querySelector('.odin-fs-immersive').setAttribute('aria-pressed', 'true'))],
  ['more open', page => page.evaluate(() => { document.getElementById('topBarMenu').hidden = false; document.getElementById('topBarMore').setAttribute('aria-expanded', 'true'); })],
  ['more closed', page => page.evaluate(() => { document.getElementById('topBarMenu').hidden = true; document.getElementById('topBarMore').setAttribute('aria-expanded', 'false'); })],
  ['job pick', page => page.evaluate(() => document.querySelector('[data-next-job="19"]').setAttribute('aria-checked', 'true'))],
  ['floor pick', page => page.evaluate(() => document.querySelector('.world-map-floor-button').setAttribute('aria-pressed', 'true'))],
  ['job in flight', page => page.evaluate(() => { document.querySelector('.job-change-scene').dataset.state = 'SUBMITTING'; })],
  ['shop in flight', page => page.evaluate(() => { document.querySelector('.shop-scene').dataset.state = 'WAITING_CONFIRMATION'; })],
  ['shop confirmed', page => page.evaluate(() => { document.querySelector('.shop-scene').dataset.state = 'CONFIRMED'; })],
];
// Finish what runs; Animation.finish() throws InvalidStateError for an infinite animation.
const settle = page => page.evaluate(() => { const names = []; for (const a of document.getAnimations()) { names.push(a.animationName || a.transitionProperty); a.finish(); }
  return { names, left: document.getAnimations().filter(a => a.playState === 'running').length }; });

test('every motion is finite: after each state the screen comes to rest with nothing running', { timeout: 60000 }, async () => {
  const { ctx, page } = await open();
  try {
    let animated = 0;
    for (const [label, step] of STATES) {
      const name = String(label);
      await step(page);
      const { names, left } = await settle(page);
      animated += names.length;
      assert.equal(left, 0, `${name}: still running after finish()`);
    }
    assert.ok(animated >= STATES.length, `the states drive motion (${animated} animations/transitions)`);
  } finally { await ctx.close(); }
});

test('reduced motion: no animation and no transform in any state', { timeout: 60000 }, async () => {
  const { ctx, page } = await open({ reduced: true });
  try {
    for (const [label, step] of STATES) {
      const name = String(label);
      await step(page);
      const running = await page.evaluate(() => document.getAnimations().filter(a => a.animationName).map(a => a.animationName));
      assert.deepEqual(running, [], `${name}: CSS animations under reduced motion`);
      await settle(page);
      const moved = await page.evaluate(() => ['#start', '#odinEyeToggle .odin-eye-rune', '#topBarMenu', '[data-next-job="19"]', '.odin-fs-immersive svg', '#shopKey', '#jobKey']
        .flatMap(q => { const e = document.querySelector(q), t = getComputedStyle(e).transform; return t === 'none' ? [] : [`${q} ${t}`]; }));
      assert.deepEqual(moved, [], `${name}: transformed under reduced motion`);
    }
    await page.mouse.up();
  } finally { await ctx.close(); }
});

test('keys keep their place and size; the shop tick only on CONFIRMED; a closed menu is gone once its exit ends', { timeout: 60000 }, async () => {
  const rects = async withMotion => {
    const { ctx, page } = await open({ withMotion });
    try {
      await settle(page);
      return await page.evaluate(() => Object.fromEntries(['#start', '#stop', '#openWorldMap', '#openMapInfo', '#odinEyeToggle', '#topBarMore', '#topBarAvatar', '#shopKey']
        .map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [q, [r.x, r.y, r.width, r.height].map(Math.round)]; })));
    } finally { await ctx.close(); }
  };
  assert.deepEqual(await rects(true), await rects(false));

  const { ctx, page } = await open();
  try {
    const badge = () => page.evaluate(() => { const s = getComputedStyle(document.getElementById('shopKey'), '::after'); return { tick: s.backgroundImage.includes('svg'), shown: s.transform !== 'matrix(0, 0, 0, 0, 0, 0)' }; });
    for (const state of ['SUBMITTING', 'REJECTED', 'UNCERTAIN', 'CLOSED']) {
      await page.evaluate(s => { document.querySelector('.shop-scene').dataset.state = s; }, state); await settle(page);
      assert.equal((await badge()).tick, false, `${state} shows no tick`);
    }
    await page.evaluate(() => { document.querySelector('.shop-scene').dataset.state = 'CONFIRMED'; });
    assert.equal((await badge()).tick, true, 'CONFIRMED draws the tick');
    await settle(page);
    assert.equal((await badge()).shown, false, 'the badge shrinks away when the 1.5 s hold ends');

    await page.evaluate(() => { document.getElementById('topBarMenu').hidden = false; }); await settle(page);
    await page.evaluate(() => { document.getElementById('topBarMenu').hidden = true; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('topBarMenu')).pointerEvents), 'none', 'a closing menu takes no taps');
    await settle(page);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('topBarMenu')).display), 'none');
  } finally { await ctx.close(); }
});
