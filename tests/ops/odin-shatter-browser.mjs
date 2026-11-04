// Real Canvas2D + actual Odin entry/button. No game runtime, requests, sleeps or real-time animation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const source = new URL('../../ops/ro-stack/dashboard/odin-eye.js', import.meta.url);
const css = new URL('../../ops/ro-stack/dashboard/odin-eye.css', import.meta.url);
export async function shatterPage(browser, { width = 390, height = 844, safe = true, code = fs.readFileSync(source, 'utf8') } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(`<style>
    *{box-sizing:border-box}body{margin:0;background:transparent;color:#e8eef6;font:14px Consolas,monospace}
    #game{padding-top:${safe ? 59 : 0}px;padding-bottom:${safe ? 34 : 0}px}
    .combat-window{position:relative;overflow:hidden}.titlebar{height:29px;background:#4a293c;display:flex;justify-content:space-between;align-items:center}
    #log{height:${width > 500 ? 520 : 610}px;overflow:hidden;background:#15131e;padding:9px;line-height:23px}
    small{color:#cdd3cf;margin-right:8px}button{color:#ffd682;background:#2a2636}
    #stamp{position:fixed;bottom:2px;right:3px;background:#15131e;color:white;font:10px monospace;z-index:100}
    </style><div id="game"><section class="combat-window"><div class="titlebar">LOG · 離線效果驗收<button id="odinEyeToggle">ᛟ</button></div><div id="log" class="console">${Array.from({ length: 28 }, (_, i) => `<div class="event hurt"><small>18:09:${String(i).padStart(2, '0')}</small><span>你對 波利 造成 120 點傷害</span></div>`).join('')}</div></section></div><div id="stamp"></div>`);
  await page.addStyleTag({ content: fs.readFileSync(css, 'utf8') });
  await page.evaluate(() => {
    let clock = 1000, id = 0;
    const queue = new Map();
    const transforms = [];
    const fill = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'fill').value;
    CanvasRenderingContext2D.prototype.fill = function (...args) {
      if (this.fillStyle === '#1c1828') transforms.push(Array.from(this.getTransform().toFloat64Array()));
      return fill.apply(this, args);
    };
    let timerCalls = 0;
    window.setTimeout = window.setInterval = () => { timerCalls++; throw Error('unexpected animation timer'); };
    window.fixture = {
      transforms,
      options: {
        now: () => clock,
        requestAnimationFrame: fn => { queue.set(++id, fn); return id; },
        cancelAnimationFrame: key => queue.delete(key),
        storage: null,
      },
      step(ms) { clock += ms; transforms.length = 0; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); },
      stats: () => ({ queued: queue.size, timerCalls }),
    };
  });
  await page.addScriptTag({ content: code });
  await page.evaluate(() => { window.eye = window.roOdinEye.mount(window.fixture.options); });
  // Click the real DOM button without auto-waiting for moving graphics.
  page.toggle = () => page.evaluate(() => document.getElementById('odinEyeToggle').click());
  page.step = ms => page.evaluate(ms => window.fixture.step(ms), ms);
  page.snapshot = () => page.evaluate(() => ({
    mask: document.getElementById('log').style.maskImage,
    transforms: window.fixture.transforms,
    state: window.eye.state(), stats: window.fixture.stats(),
  }));
  return page;
}

export async function opaquePixels(page) {
  // Browser screenshots exercise the actual CSS mask composite, not a duplicate mask formula.
  const box = await page.locator('#log').boundingBox();
  const png = await page.screenshot({ clip: box, omitBackground: true });
  return page.evaluate(async base64 => {
    const img = new Image(); img.src = 'data:image/png;base64,' + base64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const p = g.getImageData(0, 0, c.width, c.height).data;
    let holes = 0, minimum = 255;
    const points = [];
    for (let i = 3; i < p.length; i += 4) {
      if (p[i] !== 255) { holes++; if (points.length < 20) points.push([((i - 3) / 4) % c.width, Math.floor((i - 3) / 4 / c.width), p[i]]); }
      minimum = Math.min(minimum, p[i]);
    }
    return { holes, minimum, pixels: c.width * c.height, points };
  }, png.toString('base64'));
}

// Geometry locates the real shared boundary; the screenshot independently proves coverage.
export async function seamPixels(page) {
  const geometry = await page.evaluate(() => {
    const f = window.eye.field(), edges = new Map(), coordinates = new Set();
    for (let el = document.getElementById('log').parentElement; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (style.backgroundImage !== 'none' || !['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor)) throw Error('opaque ancestor invalidates seam alpha oracle');
      if (style.filter !== 'none' || style.transform !== 'none') throw Error('post displacement must be isolated for seam alpha oracle');
    }
    const mask = document.getElementById('log').style.maskImage;
    const radius = Number(/transparent ([\d.]+)px/.exec(mask)?.[1] ?? Infinity);
    for (const s of f.shards) for (let i = 0; i < 3; i++) {
      const a = s.p[i], b = s.p[(i + 1) % 3], key = [a.join(','), b.join(',')].sort((left, right) => left.localeCompare(right)).join('|');
      if (!edges.has(key)) edges.set(key, { a, b, sides: [] });
      edges.get(key).sides.push(s.rev);
    }
    const boundary = [...edges.values()].filter(e => e.sides.length === 2 && e.sides[0] !== e.sides[1]);
    for (const e of boundary) {
      const steps = Math.ceil(Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) * 2);
      for (let i = 0; i <= steps; i++) {
        const x = Math.floor(e.a[0] + (e.b[0] - e.a[0]) * i / steps), y = Math.floor(e.a[1] + (e.b[1] - e.a[1]) * i / steps);
        // Outside the reveal front is intentionally retained smoked glass, not a seam hole.
        if (x >= 0 && x < f.W && y >= 0 && y < f.H && Math.hypot(x + 0.5 - f.W, y + 0.5) < radius - 2) coordinates.add(y * f.W + x);
      }
    }
    return { width: f.W, height: f.H, edges: boundary.length, coordinates: [...coordinates] };
  });
  const png = await page.screenshot({ clip: await page.locator('#log').boundingBox(), omitBackground: true });
  return page.evaluate(async ({ data, geometry }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    if (img.width !== geometry.width || img.height !== geometry.height) throw Error('seam screenshot coordinate mismatch');
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const pixels = g.getImageData(0, 0, c.width, c.height).data;
    let holes = 0, minimum = 255;
    const examples = [];
    for (const i of geometry.coordinates) {
      const a = pixels[i * 4 + 3];
      if (a < 255) { holes++; if (examples.length < 10) examples.push([i % c.width, Math.floor(i / c.width), a]); }
      minimum = Math.min(minimum, a);
    }
    return { holes, minimum, samples: geometry.coordinates.length, edges: geometry.edges, examples };
  }, { data: png.toString('base64'), geometry });
}

export async function checkSeam(browser, options = {}) {
  const page = await shatterPage(browser, options);
  try {
    // Isolate shard composition from the approved whole-panel SVG displacement and shake.
    // Without this, screenshot clipping mistakes the displaced outer edge for a diagonal seam.
    await page.addStyleTag({ content: '.combat-window{filter:none!important;transform:none!important}' });
    const initial = await page.locator('#log').screenshot();
    await page.toggle();
    for (const ms of [480, 480, 960]) {
      await page.step(ms);
      const pixels = await opaquePixels(page);
      assert.equal(pixels.holes, 0, 'opening seam exposes background: ' + JSON.stringify(pixels));
    }
    await page.step(4000);
    await page.toggle();
    for (const ms of [180, 180, 180]) {
      await page.step(ms);
      const pixels = await opaquePixels(page);
      assert.equal(pixels.holes, 0, 'closing seam exposes background: ' + JSON.stringify(pixels));
    }
    await page.step(1000);
    const end = await page.snapshot();
    assert.equal(end.mask, '', 'closed LOG mask must equal original');
    assert.equal(end.stats.queued, 0, 'closed animation must stop rAF');
    assert.equal(end.stats.timerCalls, 0, 'animation must not install timers');
    assert.equal(end.state.phase, 'closed');
    assert.deepEqual(await page.locator('#log').screenshot(), initial, 'closed LOG pixels must equal the initial LOG');
    // Production smoked glass stays translucent away from the seam. Check only the
    // actual shared-edge pixels, including vertices, rather than blackening all LOG.
    await page.evaluate(() => { document.getElementById('log').style.background = 'rgba(12,18,30,.62)'; });
    await page.toggle();
    for (const ms of [960, 640, 3200]) {
      await page.step(ms);
      const seam = await seamPixels(page);
      assert.ok(seam.edges > 30 && seam.samples > 100, 'nonvacuous revealed seam samples');
      assert.equal(seam.holes, 0, 'glass opening seam leaks: ' + JSON.stringify(seam));
    }
    assert.ok((await opaquePixels(page)).holes > 100, 'retained smoked glass must not become an opaque blanket');
    await page.toggle();
    for (const ms of [180, 180, 180]) {
      await page.step(ms);
      const seam = await seamPixels(page);
      assert.ok(seam.samples > 100, 'closing samples must remain inside the revealed front');
      assert.equal(seam.holes, 0, 'glass closing seam leaks: ' + JSON.stringify(seam));
    }
    await page.step(1000);
    assert.equal((await page.snapshot()).stats.queued, 0);
  } finally { await page.close(); }
}

export async function checkReverse(browser, options = {}) {
  const page = await shatterPage(browser, options);
  try {
    await page.toggle();
    const opening = [];
    for (const ms of [240, 120, 120, 120]) { await page.step(ms); opening.push(await page.snapshot()); }
    const forward = opening[3];
    assert.ok(forward.transforms.length > 0, 'opening has moving shards');
    await page.toggle();
    await page.step(0);
    const turn = await page.snapshot();
    assert.deepEqual(turn.transforms, forward.transforms, 'close must reverse the SAME shard trajectories without a jump');
    assert.ok(turn.mask === forward.mask, 'turnaround must preserve the current mask');
    let reverse;
    for (const earlier of opening.slice(0, 3).reverse()) {
      await page.step(180);
      reverse = await page.snapshot();
      assert.deepEqual(reverse.transforms, earlier.transforms, 'closing must replay the earlier opening trajectory');
      assert.ok(reverse.mask === earlier.mask, 'closing must replay the earlier reveal mask');
    }
    await page.toggle();
    await page.step(0);
    const reopened = await page.snapshot();
    assert.deepEqual(reopened.transforms, reverse.transforms, 'reopening during close must reverse from the current position');
    assert.ok(reopened.mask === reverse.mask, 'reopening must preserve the current mask');
    assert.equal(reopened.state.open, true);
    await page.step(360);
    assert.deepEqual((await page.snapshot()).transforms, forward.transforms, 'reopened shards must retrace the same forward trajectory');
    await page.step(4000); await page.toggle(); await page.step(1000);
    assert.equal((await page.snapshot()).stats.queued, 0);
  } finally { await page.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browser = await chromium.launch({ headless: true });
  try {
    const options = process.argv[3] ? { code: fs.readFileSync(process.argv[3], 'utf8') } : {};
    if (process.argv[2] !== 'reverse') for (const viewport of [
      { width: 390, height: 844, safe: true },
      { width: 390, height: 844, safe: false },
      { width: 1280, height: 900, safe: false },
    ]) await checkSeam(browser, { ...options, ...viewport });
    if (process.argv[2] !== 'seam') await checkReverse(browser, options);
    console.log('PASS real canvas seam + reversible public button; timers=0; queuedAfterClose=0');
  } finally { await browser.close(); }
}
