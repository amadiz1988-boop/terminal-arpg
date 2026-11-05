// G8L-212 iPhone viewport check: login, character select and game main on the real index.html/app.js,
// served by the synthetic world-tree fixture (no Native, MariaDB, account or Production).
// Usage: node scripts/mobile-viewport-check.mjs --output <dir> [--diagnose]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
const repo = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const index = process.argv.indexOf('--output');
assert.ok(index > 0, 'An explicit non-production evidence --output is required');
const output = path.resolve(process.argv[index + 1]);
assert.ok(!/ghost-island-production/i.test(output));
const diagnose = process.argv.includes('--diagnose');
fs.mkdirSync(output, {recursive: true});
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
const sizes = [{width: 390, height: 844}, {width: 430, height: 932}];
const results = [];
const PLACEHOLDER_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const measure = page => page.evaluate(diag => {
  const out = {scrollWidth: document.documentElement.scrollWidth, innerWidth, bodyScrollWidth: document.body.scrollWidth};
  out.smallInputs = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]),select,textarea')]
    .filter(e => e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 16)
    .map(e => (e.id || e.name || e.className || e.tagName) + ':' + getComputedStyle(e).fontSize);
  if (diag) out.wide = [...document.querySelectorAll('body *')].filter(e => {
    if (!e.getClientRects().length) return false;
    const r = e.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5;
  }).slice(0, 40).map(e => {
    const r = e.getBoundingClientRect();
    return `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : ''} L${Math.round(r.left)} R${Math.round(r.right)} W${Math.round(r.width)}`;
  });
  return out;
}, diagnose);
const browser = await chromium.launch({headless: true, channel: process.env.MOBILE_CHECK_CHANNEL || 'msedge'});
try {
  for (const viewport of sizes) {
    const fixture = createFixture({realPage, services: []});
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${fixture.server.address().port}`;
    const context = await browser.newContext({viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 3,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'});
    const page = await context.newPage();
    const tag = `${viewport.width}x${viewport.height}`;
    const record = async name => {
      await page.waitForTimeout(600);
      await page.screenshot({path: path.join(output, `${name}-${tag}.png`), fullPage: false});
      const m = await measure(page);
      const pass = m.scrollWidth <= m.innerWidth && m.smallInputs.length === 0;
      results.push({page: name, size: tag, ...m, result: pass ? 'PASS' : 'FAIL'});
    };
    // Licensed runtime art is not in Git; the fixture answers 204 for it. Substitute a 1x1 PNG so
    // image preloads resolve. Layout under test is CSS-sized, not art-sized.
    await page.route(url => /\.(png|jpe?g|webp|bmp|gif)$/i.test(url.pathname), async route => {
      const response = await route.fetch();
      if (response.status() !== 204) return route.fulfill({response});
      return route.fulfill({status: 200, contentType: 'image/png', body: PLACEHOLDER_PNG});
    });
    try {
      // Login: the session endpoint answers without an account, the app's logged-out contract.
      let loggedOut = true;
      await page.route(url => url.pathname === '/api/session', route => loggedOut
        ? route.fulfill({status: 200, contentType: 'application/json', body: '{}'}) : route.fallback());
      await page.goto(origin);
      await page.locator('#loginForm:not(.hidden)').waitFor({state: 'visible', timeout: 15000});
      await page.locator('#loginSubmit:not([disabled])').waitFor();
      await record('login');
      loggedOut = false;
      await page.reload();
      await page.locator('#characterSelectForm:not(.hidden)').waitFor();
      await page.locator('#selectEnter').waitFor({state: 'visible'});
      await record('select');
      await page.locator('#selectEnter').click();
      await page.locator('#game:not(.hidden)').waitFor();
      await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
      await record('game');
      // Only the minimap zooms, inside its own window; the page itself stays at scale 1.
      const zoom = await page.evaluate(async () => {
        const view = document.querySelector('#minimapZoom'), plus = view?.querySelector('[aria-label="小地圖放大"]');
        const reset = view?.querySelector('[aria-label="小地圖重設"]');
        if (!plus || !reset) return {error: 'MINIMAP_ZOOM_CONTROLS_MISSING'};
        plus.click(); plus.click();
        const zoomed = view.dataset.mapZoom, page = {scrollWidth: document.documentElement.scrollWidth, innerWidth,
          scale: visualViewport?.scale ?? 1, touchAction: getComputedStyle(view).touchAction};
        reset.click();
        return {zoomed, reset: view.dataset.mapZoom, ...page};
      });
      const zoomPass = zoom.zoomed === '2.25' && zoom.reset === '1.00' && zoom.scale === 1 &&
        zoom.scrollWidth <= zoom.innerWidth && zoom.touchAction === 'none';
      results.push({page: 'minimap-zoom', size: tag, ...zoom, result: zoomPass ? 'PASS' : 'FAIL'});
    } finally {
      try { await page.unrouteAll({ behavior: 'ignoreErrors' }); }
      finally { await context.close(); await new Promise(r => fixture.server.close(r)); }
    }
  }
} finally { await browser.close(); }
for (const r of results) console.log(JSON.stringify(r));
const failed = results.filter(r => r.result !== 'PASS');
console.log(JSON.stringify({scope: 'G8L_212_MOBILE_VIEWPORT', checks: results.length, failures: failed.length}));
process.exitCode = failed.length ? 1 : 0;
