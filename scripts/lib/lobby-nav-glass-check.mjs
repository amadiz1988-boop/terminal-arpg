// Real lobby navigation in both engines. The synthetic wallpaper makes backdrop leaks measurable
// without private art or video timing. Screenshot evidence may instead supply the real asset tree.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright'), sharp = require('sharp');
const repo = path.resolve(import.meta.dirname, '../..');
const KEYS = '#game .ui-key, #game .tabs > button';
const ICONS = '#game .ui-key .nav-ico svg.ui-ico, #game .tabs > button .nav-ico svg.ui-ico';
const raw = async png => sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject: true});

export async function measureNavGlass({engine = 'webkit', insets = {top: 59, bottom: 34}, transform = (_p, text) => text,
  shotDir = null, tag = '', assetRoot = null} = {}) {
  const realPage = {index: fs.readFileSync(path.join(repo, 'ops/ro-stack/dashboard/index.html'), 'utf8'),
    registry: fs.readFileSync(path.join(repo, 'ops/ro-stack/dashboard/world-tree/registry.generated.mjs'), 'utf8')};
  const fixture = createFixture({realPage, services: []});
  let browser, context;
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    browser = await playwright[engine].launch();
    context = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 1, isMobile: true, hasTouch: true});
    context.setDefaultTimeout(120000);
    // WebKit has no CDP safe-area override. Substitute only CSS env() at the serving boundary,
    // identically in both engines; production files and layout rules remain untouched.
    await context.route(/\/(index\.html)?$|\/[\w.-]+\.(css|mjs|js)(\?.*)?$/, async route => {
      const pathname = new URL(route.request().url()).pathname, response = await route.fetch();
      let body = transform(pathname, await response.text());
      if (pathname.endsWith('.css')) body = body.replace(/env\(safe-area-inset-(top|bottom|left|right)(?:\s*,[^)]*)?\)/g, (_m, side) => `${insets[side] || 0}px`);
      await route.fulfill({response, body});
    });
    if (assetRoot) {
      const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'manifest.json'), 'utf8'));
      const poster = manifest.sins.find(s => s.id === 'lust').poster;
      assert.ok(poster && !poster.split('/').includes('..'), 'poster stays in the supplied tree');
      await context.route('**/fixture-lobby-poster.jpg', route => route.fulfill({contentType: 'image/jpeg', body: fs.readFileSync(path.join(assetRoot, poster))}));
    }
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').waitFor({state: 'visible'});
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    await page.waitForFunction(selector => [...document.querySelectorAll(selector)].filter(e => e.getBoundingClientRect().width > 0).length === 10, ICONS);
    await page.evaluate(() => document.fonts.ready);
    // Use the delivered still poster for evidence: Windows WebKit cannot decode all private MP4s.
    if (assetRoot) await page.evaluate(async () => { const image = new Image(); image.src = '/fixture-lobby-poster.jpg'; await image.decode(); });
    await page.addStyleTag({content: `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
      .lobby-stage { background: ${assetRoot ? 'center / cover no-repeat url(/fixture-lobby-poster.jpg)' : 'linear-gradient(135deg, #ae6343, #5d417d 55%, #bf794d)'} !important; }
      .lobby-stage video { visibility: hidden !important; }`});
    await page.evaluate(() => { for (const v of document.querySelectorAll('video')) v.pause(); });
    if (tag) await page.evaluate(text => {
      const stamp = document.createElement('div'); stamp.textContent = text;
      stamp.style.cssText = 'position:fixed;left:2px;top:2px;z-index:2147483647;font:9px monospace;color:white;background:#000b;pointer-events:none';
      document.body.append(stamp);
    }, tag);
    const icons = await page.locator(ICONS).evaluateAll(elements => elements.filter(e => e.getBoundingClientRect().width > 0).map(svg => {
      const r = svg.getBoundingClientRect();
      return {label: svg.closest('button').textContent.trim(), x: r.x, y: r.y, width: r.width, height: r.height, drawing: svg.querySelector('.ico-f').innerHTML};
    }));
    const filters = await page.locator(KEYS).evaluateAll(keys => keys.flatMap(key => [key, ...key.querySelectorAll('*')].flatMap(element =>
      [null, '::before', '::after'].flatMap(pseudo => {
        const cs = getComputedStyle(element, pseudo), backdrop = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
        return backdrop === 'none' ? [] : [{key: key.textContent.trim(), element: element.tagName, pseudo, backdrop}];
      }))));
    const screenshot = async suffix => page.screenshot({animations: 'disabled', ...(shotDir ? {path: path.join(shotDir, `${engine}-${insets.top}-${insets.bottom}-${suffix}.png`)} : {})});
    const withGlass = await screenshot('lobby');
    // The counterfactual removes only the offending layers, preserving glyph, fill, shadows and layout.
    await page.addStyleTag({content: `${KEYS.split(',').map(s => `${s}, ${s} *, ${s}::before, ${s}::after, ${s} *::before, ${s} *::after`).join(',')} { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }`});
    await page.locator('.ico-glass').evaluateAll(elements => elements.forEach(e => { e.style.visibility = 'hidden'; }));
    const withoutGlass = await screenshot('no-layer');
    const a = await raw(withGlass), b = await raw(withoutGlass), metrics = [];
    for (const icon of icons) {
      // Rasterize the actual silhouette at viewport coordinates. Exclude a 3px halo so glyph
      // antialiasing and its unchanged shadows cannot masquerade as a rectangular backdrop leak.
      const mask = await raw(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844"><svg x="${icon.x}" y="${icon.y}" width="${icon.width}" height="${icon.height}" viewBox="0 0 256 256" fill="white">${icon.drawing}</svg></svg>`)).png().toBuffer());
      let samples = 0, sum = 0, changed = 0, max = 0;
      for (let y = Math.ceil(icon.y + 1); y < Math.floor(icon.y + icon.height - 1); y++) for (let x = Math.ceil(icon.x + 1); x < Math.floor(icon.x + icon.width - 1); x++) {
        let outside = true;
        for (let dy = -3; dy <= 3 && outside; dy++) for (let dx = -3; dx <= 3; dx++) if (mask.data[((y + dy) * 390 + x + dx) * 4 + 3]) { outside = false; break; }
        if (!outside) continue;
        const i = (y * a.info.width + x) * 4;
        const delta = [0, 1, 2].map(c => Math.abs(a.data[i + c] - b.data[i + c]));
        samples++; sum += delta.reduce((s, v) => s + v, 0); max = Math.max(max, ...delta);
        if (Math.max(...delta) > 2) changed++;
      }
      assert.ok(samples > 0, `${icon.label}: exterior pixel samples exist`);
      metrics.push({label: icon.label, samples, meanAbsRgb: sum / (samples * 3), changed, max});
    }
    const result = {engine, version: browser.version(), insets, filters, metrics};
    if (shotDir) fs.writeFileSync(path.join(shotDir, `${engine}-${insets.top}-${insets.bottom}-metrics.json`), JSON.stringify(result, null, 2) + '\n');
    return result;
  } finally {
    try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
    finally {
      try { await browser?.close(); }
      finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
    }
  }
}

export function assertNoNavGlass(result) {
  for (const icon of result.metrics) {
    assert.equal(icon.changed, 0, `${result.engine} ${icon.label}: no square outside the silhouette (${icon.changed}/${icon.samples}, mean RGB delta ${icon.meanAbsRgb})`);
  }
  assert.deepEqual(result.filters, [], `${result.engine}: no backdrop-filter on navigation keys, descendants or pseudo-elements`);
}
