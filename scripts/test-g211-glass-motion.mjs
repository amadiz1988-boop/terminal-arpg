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
const TYPES = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript' };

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
  // batch 2: 7 stiffness 320 / damping 14; 11 response 0.45 / 0.7; 17 stiffness 400 / damping 22
  '--gm-trophy': spring(Math.sqrt(320), 14 / (2 * Math.sqrt(320)), 900, 36),
  '--gm-island': spring((2 * Math.PI) / 0.45, 0.7, 600, 24),
  '--gm-fab': spring(20, 22 / 40, 520, 26),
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
  assert.match(read('index.html'), /<script src="\/glass-motion\.js" defer><\/script>/);
  for (const file of ['glass-motion.js', 'glass-motion-demo.html', 'glass-motion-demo.css', 'glass-motion-demo.js'])
    assert.ok(readFileSync(join(ROOT, 'scripts/dashboard-static-files.json'), 'utf8').includes(`"${file}"`), `${file} is published`);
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
<div class="forge-actions"><button type="button" class="refine-button" data-state="normal" id="refineKey">精煉</button></div>
<div class="csr-show" data-pool="MVP"><div class="csr-show-stage"><div class="csr-show-card" id="holoCard" style="position:relative;width:120px;height:160px">卡</div></div></div>
<button type="button" class="gm-hold" id="holdKey"><span>按住 2 秒</span></button>
<div class="gm-fab" id="fab"><div class="gm-fab-veil"></div><button type="button" class="gm-fab-item" style="--i: 0"><i>+</i>補給</button><button type="button" class="gm-fab-key" aria-expanded="false" aria-label="快捷動作"><span>+</span></button></div>
<div class="combat-window"><div class="odin-fs-bar"><button class="odin-fs-immersive" aria-pressed="false"><i><svg viewBox="0 0 24 24"></svg></i></button></div></div>`;
const SHEETS = ['styles.css', 'game-glass.css', 'top-bar.css', 'odin-eye.css', 'krm-frozen.css', 'job-change-ui.css'];
const PAGE = withMotion => `<!doctype html><html><head><meta charset="utf-8">${SHEETS.map(f => `<link rel="stylesheet" href="/${f}">`).join('')}
${withMotion ? '<link rel="stylesheet" href="/glass-motion.css"><script src="/glass-motion.js" defer></script>' : ''}</head><body class="nav-float"><main id="game" class="desktop">${TOP}<section id="hunt" class="panel active" style="margin-top:140px">${HUNT}<div style="position:relative;z-index:0">${SCENES}</div></section></main></body></html>`;

async function open({ withMotion = true, reduced = false, clock = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!path) return route.fulfill({ status: 200, contentType: 'text/html', body: PAGE(withMotion) });
    if (TYPES[extname(path)]) { try { return route.fulfill({ status: 200, contentType: TYPES[extname(path)], body: read(path) }); } catch { /* not ours */ } }
    return route.fulfill({ status: 404, body: '' });
  });
  const page = await ctx.newPage();
  if (clock) await page.clock.install(); // timers and frames on a test clock (no sleeps)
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

// ===== Batch 2 (prompts 7-19, glass-motion.js + the batch 2 CSS). Values are written the way their owners write them (top-bar.mjs set() writes
// textContent, render() writes style.width; app.js calls glassMotion.levelUp / dust; job-change-ui.mjs calls glassMotion.flood). =====
const write = (page, id, text) => page.evaluate(([i, t]) => { document.getElementById(i).textContent = t; }, [id, text]);
const STATES2 = [
  ['zeny short', page => write(page, 'topBarZeny', '12.5K')],
  ['zeny grows a digit', page => write(page, 'topBarZeny', '123.4K')],
  ['exp bar', page => page.evaluate(() => { document.getElementById('topBarBaseBar').style.width = '42%'; })],
  ['hp low', page => write(page, 'topBarHp', '12%')],
  ['level up', page => page.evaluate(() => globalThis.glassMotion.levelUp('12:00:01[升級] 人物等級 31'))],
  ['holo drag', async page => { await page.locator('#holoCard').scrollIntoViewIfNeeded(); const b = await page.locator('#holoCard').boundingBox(); await page.mouse.move(b.x + 10, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + b.width - 10, b.y + 20, { steps: 3 }); }],
  ['holo let go', page => page.mouse.up()],
  ['flood', page => page.evaluate(() => globalThis.glassMotion.flood('轉職成功！'))],
];

test('batch 2: every motion is finite too', { timeout: 60000 }, async () => {
  const { ctx, page } = await open();
  try {
    let animated = 0;
    for (const [label, step] of [...STATES, ...STATES2]) {
      await step(page);
      const { names, left } = await settle(page);
      animated += names.length;
      assert.equal(left, 0, `${String(label)}: still running after finish()`);
    }
    assert.ok(animated >= STATES.length + STATES2.length, `the states drive motion (${animated})`);
  } finally { await ctx.close(); }
});

test('batch 2 under reduced motion: no animation and no movement', { timeout: 60000 }, async () => {
  const { ctx, page } = await open({ reduced: true });
  try {
    for (const [label, step] of STATES2) {
      await step(page);
      const running = await page.evaluate(() => document.getAnimations().filter(a => a.animationName).map(a => a.animationName));
      assert.deepEqual(running, [], `${String(label)}: CSS animations under reduced motion`);
      const moved = await page.evaluate(() => ['#holoCard', '#refineKey', '.gm-island', '.gm-trophy > svg', '.gm-flood-title'].flatMap(q => [...document.querySelectorAll(q)])
        .flatMap(e => { const s = getComputedStyle(e); return s.transform === 'none' && s.rotate === 'none' ? [] : [`${e.className} ${s.transform} ${s.rotate}`]; }));
      assert.deepEqual(moved, [], `${String(label)}: moved under reduced motion`);
    }
    assert.equal(await page.evaluate(() => document.querySelectorAll('.gm-confetti').length), 0, 'no confetti');
    assert.equal(await page.evaluate(() => globalThis.glassMotion.dust(document.getElementById('holdKey'))), false, 'no dust: the owner just hides it');
    assert.equal(await page.evaluate(() => document.querySelectorAll('canvas.gm-overlay-canvas').length), 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#topBarZeny .gm-digit'), '::before').display), 'none', 'plain digits, no wheel');
  } finally { await ctx.close(); }
});

test('number flow: the written text stays the text, each digit wheel stops on its digit, screen readers get the value', { timeout: 60000 }, async () => {
  const { ctx, page } = await open();
  try {
    for (const value of ['1,234,567', '98.7K', '—', '5']) {
      await write(page, 'topBarZeny', value); await settle(page);
      const got = await page.evaluate(() => { const el = document.getElementById('topBarZeny');
        return { text: el.textContent, wheels: [...el.querySelectorAll('.gm-flow > .gm-digit')].map(d => { const b = getComputedStyle(d, '::before'), h = parseFloat(b.height);
          return { d: d.textContent, step: Math.round(-new DOMMatrix(b.transform).m42 / (h / 10)), alt: b.content.endsWith('/ ""') }; }) }; });
      assert.equal(got.text, value, 'textContent is the written value');
      assert.deepEqual(got.wheels.map(w => w.d).join(''), value.replace(/\D/g, ''));
      for (const w of got.wheels) { assert.equal(w.step, Number(w.d), `wheel stops on ${w.d}`); assert.ok(w.alt, 'the wheel has empty alt text'); }
      assert.match(await page.locator('#topBarZeny').ariaSnapshot(), new RegExp(`button "${value.replace(/[.]/g, '\\.')}"`));
    }
    // the wheel turns from the digit that stood in the same place (units under units) to the new one; a new leading digit grows in
    // write and read in one task (the observer is a microtask): no frame can pass between them, so the wheel is read where it starts
    const wheel = value => page.evaluate(async v => { if (v !== undefined) { document.getElementById('topBarZeny').textContent = v; await Promise.resolve(); }
      return [...document.querySelectorAll('#topBarZeny .gm-digit')].map(d => { const b = getComputedStyle(d, '::before');
        return `${Math.round(-new DOMMatrix(b.transform).m42 / (parseFloat(b.height) / 10))}${d.classList.contains('gm-grow') ? '+' : ''}`; }).join(''); }, value);
    await write(page, 'topBarZeny', '1,239'); await settle(page);
    assert.equal(await wheel('12,340'), '1+1239', 'starts on the old digits, shifted to the right; the new leading one grows in on its own digit');
    await settle(page);
    assert.equal(await wheel(), '1+2340');
    assert.equal(await wheel('12,340'), '12340', 'the same value again: nothing turns, nothing grows');
  } finally { await ctx.close(); }
});

test('batch 2 keeps every key in place: marked numbers and bars measure the same with and without the module', { timeout: 60000 }, async () => {
  const rects = async withMotion => {
    const { ctx, page } = await open({ withMotion });
    try {
      for (const [id, v] of [['topBarZeny', '12,345'], ['topBarHp', '87%'], ['topBarSp', '100%'], ['topBarBaseLabel', 'Lv 31'], ['topBarJobLabel', 'Job 11']]) await write(page, id, v);
      await page.evaluate(() => { document.getElementById('topBarBaseBar').style.width = '42%'; });
      await settle(page);
      return await page.evaluate(() => Object.fromEntries(['#topBarZeny', '#topBarHp', '#topBarSp', '#topBarBaseLabel', '#topBarJobLabel', '#topBarExp', '#topBarBaseBar', '#topBarMore', '#refineKey', '#holoCard']
        .map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [q, [r.x, r.y, r.width, r.height].map(Math.round)]; })));
    } finally { await ctx.close(); }
  };
  assert.deepEqual(await rects(true), await rects(false));
});

test('edge light: 沉浸 lights nothing (使用者 12/23), HP under 30 % lights Sunset brighter the lower, a dash or 30 % and up clears it', { timeout: 60000 }, async () => {
  const { ctx, page } = await open();
  try {
    const edge = async () => { await settle(page); return page.evaluate(() => { const s = getComputedStyle(document.body, '::after');
      return { low: document.documentElement.hasAttribute('data-gm-hp-low'), opacity: Number(s.opacity), c1: s.getPropertyValue('--gm-c1').trim() }; }); };
    assert.deepEqual(await edge(), { low: false, opacity: 0, c1: 'rgb(255, 122, 217)' });
    await page.evaluate(() => document.querySelector('.odin-fs-immersive').setAttribute('aria-pressed', 'true'));
    assert.equal((await edge()).opacity, 0, 'immersive leaves the edge dark');
    await write(page, 'topBarHp', '29%');
    const at29 = await edge();
    assert.equal(at29.low, true); assert.equal(at29.c1, 'rgb(255, 154, 60)', 'Sunset');
    assert.ok(at29.opacity < 0.5, `in 沉浸 too the light follows HP (${at29.opacity})`);
    await page.evaluate(() => document.querySelector('.odin-fs-immersive').setAttribute('aria-pressed', 'false'));
    const dim = (await edge()).opacity;
    await write(page, 'topBarHp', '6%');
    const bright = (await edge()).opacity;
    assert.ok(dim >= 0.45 && bright > dim && bright <= 1, `brighter the lower (${dim} -> ${bright})`);
    for (const v of ['30%', '—', '100%', '12', '']) { await write(page, 'topBarHp', v); assert.deepEqual(await edge(), { low: false, opacity: 0, c1: 'rgb(255, 122, 217)' }, v); }
  } finally { await ctx.close(); }
});

test('level-up island: only [升級] rows, one at a time, a bounded queue, each folds away; dust and flood clean up after themselves', { timeout: 60000 }, async () => {
  const { ctx, page } = await open({ clock: true });
  try {
    const islands = () => page.evaluate(() => [...document.querySelectorAll('.gm-island')].map(e => e.textContent));
    await page.evaluate(() => { for (const t of ['[掉落] 紅色藥水 × 2', '[經驗] 人物 +5，職業 +3', '[公告] 人物等級 99 慶祝活動']) globalThis.glassMotion.levelUp(t); });
    assert.deepEqual(await islands(), [], 'other rows raise nothing');
    await page.evaluate(() => { for (let n = 31; n <= 36; n++) globalThis.glassMotion.levelUp(`[升級] 人物等級 ${n}`); globalThis.glassMotion.levelUp('[升級] 職業等級 12'); });
    assert.deepEqual(await islands(), ['升級！等級 31'], 'one capsule at a time');
    assert.equal(await page.evaluate(() => globalThis.glassMotion.dropped), 2, '6 raised (a job level raises nothing: it is not shown to players), 1 shown, 3 waiting: the 2 oldest waiting are dropped and counted');
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await page.clock.runFor(2700); await settle(page);
      await page.waitForFunction(() => !document.querySelector('.gm-island.gm-out'), null, { polling: 50 });
      seen.push(...await islands());
    }
    assert.deepEqual(seen, ['升級！等級 34', '升級！等級 35', '升級！等級 36']);
    await page.clock.runFor(2700); await settle(page);
    assert.deepEqual(await islands(), []);

    assert.equal(await page.evaluate(() => globalThis.glassMotion.dust(document.getElementById('holoCard'))), true);
    assert.equal(await page.evaluate(() => document.querySelectorAll('canvas.gm-overlay-canvas').length), 1);
    await page.clock.runFor(1400);
    assert.equal(await page.evaluate(() => document.querySelectorAll('canvas.gm-overlay-canvas').length), 0, 'the dust canvas goes when the grains are gone');

    await page.evaluate(() => globalThis.glassMotion.flood('轉職成功！'));
    assert.equal(await page.evaluate(() => document.querySelector('.gm-flood')?.getAttribute('aria-hidden')), 'true', 'decoration only: the scene\'s own status text announces');
    await page.clock.runFor(2500); await settle(page);
    await page.waitForFunction(() => !document.querySelector('.gm-flood'), null, { polling: 50 });
  } finally { await ctx.close(); }
});

test('holo card: a drag leans it at most 15 deg and moves the foil; letting go lays it flat', { timeout: 60000 }, async () => {
  const { ctx, page } = await open();
  try {
    const tilt = () => page.evaluate(() => { const s = getComputedStyle(document.getElementById('holoCard')); return { rotate: s.rotate, px: s.getPropertyValue('--gm-px').trim() }; });
    await page.locator('#holoCard').scrollIntoViewIfNeeded();
    const b = await page.locator('#holoCard').boundingBox();
    await page.mouse.move(b.x + 10, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + b.width - 10, b.y + b.height - 10, { steps: 4 }); await settle(page); // inside the rounded corners
    const leaned = await tilt();
    const deg = Number(/(-?[\d.]+)deg$/.exec(leaned.rotate)?.[1]);
    assert.ok(deg > 10 && deg <= 15, `leans (${leaned.rotate})`);
    assert.notEqual(leaned.px, '50%', 'the foil follows');
    await page.mouse.up(); await settle(page);
    assert.match((await tilt()).rotate, /^(none|0deg|0 0 1 0deg)$/);
  } finally { await ctx.close(); }
});

test('hold to commit: a tap or a short hold commits nothing, 2 s of holding commits once, Space works too', { timeout: 60000 }, async () => {
  const { ctx, page } = await open({ clock: true });
  try {
    await page.evaluate(() => { window.__commits = 0; globalThis.glassMotion.hold(document.getElementById('holdKey'), () => { window.__commits++; }); });
    const commits = () => page.evaluate(() => window.__commits);
    await page.locator('#holdKey').scrollIntoViewIfNeeded();
    const b = await page.locator('#holdKey').boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(400);
    assert.equal(await commits(), 0, 'a tap commits nothing');
    await page.mouse.down(); await page.clock.runFor(1500); await page.mouse.up(); await page.clock.runFor(400);
    assert.equal(await commits(), 0, 'let go at 1.5 s: drains back, nothing');
    await page.mouse.down(); await page.clock.runFor(1000); await page.mouse.up(); await page.clock.runFor(400);
    assert.equal(await commits(), 0, 'it drained: a new 1 s hold starts from empty');
    await page.mouse.down(); await page.clock.runFor(2100);
    assert.equal(await commits(), 1, 'two seconds of holding commits');
    await page.clock.runFor(1500); await page.mouse.up(); await settle(page);
    assert.equal(await commits(), 1, 'once');
    await page.locator('#holdKey').focus(); await page.keyboard.down('Space'); await page.clock.runFor(1000); await page.keyboard.up('Space'); await page.clock.runFor(1500);
    assert.equal(await commits(), 1, 'letting Space go at 1 s lets go');
    await page.keyboard.down('Space'); await page.clock.runFor(2100); await page.keyboard.up('Space');
    assert.equal(await commits(), 2, 'holding Space commits too');
  } finally { await ctx.close(); }
});

test('quick-action button: the key opens it, the veil, Esc or an item closes it', { timeout: 60000 }, async () => {
  const { ctx, page } = await open();
  try {
    await page.evaluate(() => globalThis.glassMotion.fab(document.getElementById('fab')));
    const state = () => page.evaluate(() => ({ open: document.querySelector('#fab .gm-fab-key').getAttribute('aria-expanded'), item: getComputedStyle(document.querySelector('#fab .gm-fab-item')).visibility }));
    await page.locator('#fab .gm-fab-key').click(); await settle(page);
    assert.deepEqual(await state(), { open: 'true', item: 'visible' });
    await page.mouse.click(20, 400); await settle(page);
    assert.deepEqual(await state(), { open: 'false', item: 'hidden' }, 'a tap outside (on the veil) folds it');
    await page.locator('#fab .gm-fab-key').click(); await page.keyboard.press('Escape'); await settle(page);
    assert.equal((await state()).open, 'false', 'Esc folds it');
    await page.locator('#fab .gm-fab-key').click(); await page.locator('#fab .gm-fab-item').first().click(); await settle(page);
    assert.equal((await state()).open, 'false', 'an item folds it');
  } finally { await ctx.close(); }
});

test('living bars: a new width plays the edge texture once, the same width again does not, reduced motion never', { timeout: 60000 }, async () => {
  for (const reduced of [false, true]) {
    const { ctx, page } = await open({ reduced });
    try {
      const live = width => page.evaluate(w => { const bar = document.getElementById('topBarBaseBar'); bar.style.width = w; return new Promise(r => setTimeout(() => r(bar.dataset.gmLive ?? ''), 0)); }, width);
      const seen = [await live('42%'), await live('42%'), await live('50%'), await live('50%')];
      assert.deepEqual(seen, reduced ? ['', '', '', ''] : ['a', 'a', 'b', 'b']);
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('topBarBaseBar'), '::after').animationName), reduced ? 'none' : 'gm-live-b');
    } finally { await ctx.close(); }
  }
});
