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
    const fill = CanvasRenderingContext2D.prototype.fill;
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
    for (let i = 3; i < p.length; i += 4) { if (p[i] !== 255) holes++; minimum = Math.min(minimum, p[i]); }
    return { holes, minimum, pixels: c.width * c.height };
  }, png.toString('base64'));
}

export async function checkSeam(browser) {
  const page = await shatterPage(browser);
  try {
    await page.toggle();
    for (const ms of [240, 240, 240]) {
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
  } finally { await page.close(); }
}

export async function checkReverse(browser) {
  const page = await shatterPage(browser);
  try {
    await page.toggle();
    await page.step(600);
    const forward = await page.snapshot();
    assert.ok(forward.transforms.length > 0, 'opening has moving shards');
    await page.toggle();
    await page.step(0);
    const turn = await page.snapshot();
    assert.deepEqual(turn.transforms, forward.transforms, 'close must reverse the SAME shard trajectories without a jump');
    assert.equal(turn.mask, forward.mask, 'turnaround must preserve the current mask');
    await page.step(120);
    const reverse = await page.snapshot();
    assert.notDeepEqual(reverse.transforms, turn.transforms, 'closing must actually move shards');
    await page.toggle();
    await page.step(0);
    const reopened = await page.snapshot();
    assert.deepEqual(reopened.transforms, reverse.transforms, 'reopening during close must reverse from the current position');
    assert.equal(reopened.mask, reverse.mask, 'reopening must preserve the current mask');
    assert.equal(reopened.state.open, true);
    await page.step(4000); await page.toggle(); await page.step(1000);
    assert.equal((await page.snapshot()).stats.queued, 0);
  } finally { await page.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browser = await chromium.launch({ headless: true });
  try {
    if (process.argv[2] !== 'reverse') await checkSeam(browser);
    if (process.argv[2] !== 'seam') await checkReverse(browser);
    console.log('PASS real canvas seam + reversible public button; timers=0; queuedAfterClose=0');
  } finally { await browser.close(); }
}
