/* eslint-disable no-undef -- page.evaluate bodies run in the page, where combatCueSinks and presentCombatCue are classic-script globals */
// G8L-211 S13 R3: real Chromium layout of the damage numbers. The fake-DOM suites cannot see CSS, decoded images or hidden tabs.
// Sizes come from the runtime PNGs measured in R2/R3 and G1 (digits 6x11, 8x11, 10x13; msg-3, bluemsg-3 and critical-bg 70x60; msg-0 49x16) and RBL:
// Damage.js:588 starting size 4, :375-385 background x.6 offset -6, :308 digit padding 2; SpriteRenderer.js:88-89 1 cell = 35 px.
// The licensed PNGs are not in Git, so same-sized opaque white stand-ins are served by the page route.
// serviceWorkers 'block': the asset worker (asset-sw.js) would fetch /ro/client/ itself, past the page route, and get the fixture's 404.
import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';
import { DESKTOP } from './lib/top-bar-browser-checks.mjs';

const VIEWPORTS = { 'phone-59-34': { width: 390, height: 844, mobile: true, insets: { top: 59, bottom: 34, left: 0, right: 0 } },
  'phone-no-safe': { width: 390, height: 844, mobile: true, insets: null },
  // Narrower than a 1000% critical background (336 px): the size clamp itself has to work here.
  'phone-narrow': { width: 320, height: 640, mobile: true, insets: null }, desktop: DESKTOP };
const SIZES = { 0: [8, 11], 1: [6, 11], 2: [8, 11], 3: [10, 13], 4: [10, 13], 5: [10, 13], 6: [10, 13], 7: [10, 13], 8: [10, 13], 9: [10, 13] };
// critical-bg.png is still what the settings reference sample asks for (app.js); the live numbers ask for the msg/bluemsg frames.
const FRAMES = { 'critical-bg.png': [70, 60], 'msg-3.png': [70, 60], 'bluemsg-3.png': [70, 60], 'msg-0.png': [49, 16] };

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
async function serveAssets(page) {
  await page.route('**/ro/client/damage/*', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop(), digit = /^number-(\d)\.png$/.exec(name);
    const size = digit ? SIZES[digit[1]] : FRAMES[name] ?? null;
    return size ? route.fulfill({ status: 200, contentType: 'image/png', body: png(...size) }) : route.fulfill({ status: 404, body: '' });
  });
  await page.route('**/api/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"preferences":{}}' }));
}
// Since G1 every number is drawn from images, so the text the font tests need is the missing-frame fallback: without the page route the
// fixture server answers 404 for the licensed PNGs and each number becomes its text at 13 px. The wait is on that state, capped at 5 s.
const withTextFallback = page => page.addInitScript(() => {
  window.damageTextFallback = async nodes => {
    const images = nodes.flatMap(node => [...node.querySelectorAll('img')]), end = performance.now() + 5000; // collected while still attached
    while (!(images.every(image => image.complete) && nodes.every(node => node.dataset.damageFallback))) {
      if (performance.now() > end) throw new Error('the missing-frame text fallback never arrived');
      await new Promise(requestAnimationFrame);
    }
  };
});
const setPrefs = (page, prefs) => page.evaluate(values => {
  for (const [id, value] of Object.entries(values)) {
    const input = document.getElementById(id); input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}, prefs);
async function openPreview(page) {
  await page.waitForFunction(() => typeof combatCueSinks !== 'undefined' && !!combatCueSinks?.preview);
  await page.click('#topBarMore');
  await page.click('#system [data-subtab="combat-display"]');
  await page.locator('#damageFloatPreview').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const samples = [...document.querySelectorAll('#damageFloatPreview .damage-preview')];
    return samples.length === 3 && samples.every(n => n.getAnimations().length > 0 && [...n.querySelectorAll('img')].every(i => i.complete && i.naturalWidth > 0))
      && document.querySelector('.damage-preview.critical').dataset.damageBackgroundWidth;
  });
  await page.evaluate(() => new Promise(requestAnimationFrame));
}
// Seek each looping animation across its whole cycle; report the widest visible box of a sample and every box outside the frame.
const measurePreview = page => page.evaluate(() => {
  const preview = document.querySelector('#damageFloatPreview'), frame = preview.getBoundingClientRect(), out = {};
  for (const node of preview.querySelectorAll('.damage-preview')) {
    const animations = [node, ...node.querySelectorAll('img')].flatMap(n => n.getAnimations()), kind = node.className.match(/segment|total|critical/)[0];
    const result = out[kind] = { outside: [], poses: 0, largest: null };
    for (const animation of animations) animation.pause();
    const steps = 360, duration = Number(animations[0].effect.getTiming().duration);
    for (let i = 0; i <= steps; i++) {
      for (const animation of animations) animation.currentTime = duration * i / steps - (i === steps ? .01 : 0);
      if (Number(getComputedStyle(node).opacity) <= .001) continue;
      result.poses++;
      const boxes = [node, ...node.querySelectorAll('img')].map(n => n.getBoundingClientRect()).filter(b => b.width || b.height);
      const box = { left: Math.min(...boxes.map(b => b.left)), right: Math.max(...boxes.map(b => b.right)), top: Math.min(...boxes.map(b => b.top)), bottom: Math.max(...boxes.map(b => b.bottom)) };
      box.width = box.right - box.left; box.height = box.bottom - box.top;
      if (!result.largest || box.width > result.largest.width) result.largest = box;
      if (box.left < frame.left || box.right > frame.right || box.top < frame.top || box.bottom > frame.bottom) result.outside.push({ step: i, ...box });
    }
    for (const animation of animations) animation.play();
  }
  return out;
});
// Live numbers through the view's public render(t), across the effect's whole life, at their real layout.
const measureLog = (page, facts, damage) => page.evaluate(async ({ facts, damage }) => {
  const layer = document.querySelector('#damageFloatLayer'), t = performance.now();
  layer.replaceChildren();
  combatCueSinks.damage.clear();
  presentCombatCue({ kind: 'hit', t, entity: 2, damage, eventId: 'bounds', segment: 0, facts });
  const node = layer.lastElementChild;
  await Promise.all([...node.querySelectorAll('img')].map(i => i.decode()));
  await new Promise(requestAnimationFrame);
  const frame = layer.getBoundingClientRect(), out = { outside: [], first: null, layer: [frame.width, frame.height] };
  const duration = 1500;
  for (let i = 0; i <= 60; i++) {
    combatCueSinks.damage.render(t + duration * i / 60);
    if (getComputedStyle(node).visibility === 'hidden') continue;
    const boxes = [node, ...node.querySelectorAll('img')].map(n => n.getBoundingClientRect()).filter(b => b.width || b.height);
    const box = { left: Math.min(...boxes.map(b => b.left)), right: Math.max(...boxes.map(b => b.right)), top: Math.min(...boxes.map(b => b.top)), bottom: Math.max(...boxes.map(b => b.bottom)) };
    box.width = box.right - box.left; box.height = box.bottom - box.top;
    out.first ??= box;
    if (box.left < frame.left || box.right > frame.right || box.top < frame.top || box.bottom > frame.bottom) out.outside.push({ i, ...box });
  }
  combatCueSinks.damage.clear();
  return out;
}, { facts, damage });
const within = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} != ${expected}`);

test('damage numbers stay inside the frame at RBL size in a real browser', { timeout: 35000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    for (const [name, viewport] of Object.entries(VIEWPORTS)) {
      const page = await fixture.browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.mobile, hasTouch: viewport.mobile, serviceWorkers: 'block' });
      page.errors = [];
      page.on('pageerror', error => page.errors.push(error.message));
      await serveAssets(page);
      await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'domcontentloaded' });
      if (viewport.insets) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: viewport.insets });
      // No backend: once the login probe has settled, show the game shell as top-bar-browser-checks' openPage does.
      // The probe's own completion signal: app.js paintLoginServerStatus sets data-state, then showLoginPage runs in the same task. networkidle only guessed at it.
      await page.waitForFunction(() => !!document.getElementById('game') && !!document.getElementById('loginServerStatus')?.dataset.state);
      await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
      await openPreview(page);

      // Untouched preference 500% = RBL 1:1, measured through the settings tab that was hidden when the app started.
      // The size handle sits at the grey digit's lower right corner, also when the sheet was still growing out of its key as the preview was laid out.
      const handle = await page.evaluate(() => { const box = id => document.getElementById(id).getBoundingClientRect(), d = box('damagePreviewPositionHandle'), h = box('damagePreviewResizeHandle'); return [h.x + h.width / 2 - d.right, h.y + h.height / 2 - d.bottom]; });
      for (const off of handle) assert.ok(Math.abs(off - 9) <= 1, `${name}: the size handle is at the digit's corner (${handle})`);
      let preview = await measurePreview(page);
      for (const [kind, box] of Object.entries(preview)) {
        assert.ok(box.poses > 0, `${name} ${kind} was never visible`);
        assert.deepEqual(box.outside, [], `${name} default ${kind} left the preview`);
      }
      // "60": (10+2 + 8+2) x 4 by 13 x 4; total "120": (6+2 + 8+2 + 8+2) x 3.5 (Damage.js:574); critical: 70x.6x4 by 60x.6x4.
      within(preview.segment.largest.width, 88, `${name} normal width`);
      within(preview.segment.largest.height, 52, `${name} normal height`);
      within(preview.total.largest.width, 98, `${name} total width`);
      within(preview.critical.largest.width, 168, `${name} critical width`);
      within(preview.critical.largest.height, 144, `${name} critical height, the background holds the digits`);

      // Largest and corner preferences still fit: the guard works on real boxes.
      await setPrefs(page, { damageFloatScale: 1000, damageFloatPositionX: 95, damageFloatPositionY: 95 });
      await page.waitForFunction(() => document.querySelector('#damagePreviewResizeHandle').getAttribute('aria-valuenow') === '1000');
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await page.evaluate(() => new Promise(requestAnimationFrame));
      preview = await measurePreview(page);
      for (const [kind, box] of Object.entries(preview)) assert.deepEqual(box.outside, [], `${name} 1000% ${kind} left the preview`);

      await setPrefs(page, { damageFloatScale: 500, damageFloatPositionX: 72, damageFloatPositionY: 72 });
      await page.evaluate(() => document.getElementById('topBarMore').click());
      await page.evaluate(() => document.querySelector('[data-tab=hunt]')?.click());
      await page.waitForFunction(() => document.querySelector('#damageFloatLayer')?.clientWidth > 0);
      const normal = await measureLog(page, { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, 246);
      assert.deepEqual(normal.outside, [], `${name} LOG normal left the panel`);
      within(normal.first.height, 52, `${name} LOG normal height`);
      within(normal.first.width, (8 + 2 + 10 + 2 + 10 + 2) * 4, `${name} LOG normal width`);
      const critical = await measureLog(page, { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 13, skl: 0 }, 493);
      assert.deepEqual(critical.outside, [], `${name} LOG critical left the panel`);
      within(critical.first.width, 168, `${name} LOG critical width`);
      within(critical.first.height, 144, `${name} LOG critical height`);
      await setPrefs(page, { damageFloatScale: 1000, damageFloatPositionX: 95, damageFloatPositionY: 95 });
      const large = await measureLog(page, { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 13, skl: 0 }, 493);
      assert.deepEqual(large.outside, [], `${name} LOG 1000% critical left the panel`);
      assert.deepEqual(page.errors, [], `${name} page errors`);
      await page.close();
    }
  } finally { await fixture.close(); }
});

// R5: actual Chromium fonts, through public onCue/render. No fake widths or calls to the cache helper.
test('font cache: fallback, applied family/weight/size, preferences and loadingdone all refit without clipping', { timeout: 35000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fixture.browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await withTextFallback(page);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'networkidle' });
    const result = await page.evaluate(async () => {
      const { createDamageFxView } = await import('/damage-fx-view.mjs');
      const container = document.createElement('div');
      container.style.cssText = 'position:fixed;left:0;top:200px;width:340px;height:418px;overflow:hidden;font:400 13px Arial;--damage-float-family:Arial';
      document.body.append(container);
      const prefs = { damageFloatScale: 500, damageFloatPositionX: 100, damageFloatPositionY: 50, damageFloatWeight: 800, damageFloatFont: 'classic' };
      const view = createDamageFxView({ document, now: () => 0, requestFrame: () => {}, logLayer: () => container, settings: () => prefs });
      view.onCue({ kind: 'combo', blue: true, damage: 123456789, entity: 20, t: 0, final: true });
      const node = container.firstElementChild, samples = [];
      await damageTextFallback([node]);
      const snap = label => {
        view.render(75);
        const b = node.getBoundingClientRect(), p = container.getBoundingClientRect();
        samples.push({ label, width: node.offsetWidth, left: b.left - p.left, right: b.right - p.left, top: b.top - p.top, bottom: b.bottom - p.top, font: getComputedStyle(node).font });
      };
      snap('first styled frame'); snap('cached styled frame');
      // The family var is set by the app together with the damageFloatFont preference; both change here, as in the page.
      container.style.setProperty('--damage-float-family', 'Courier New'); prefs.damageFloatFont = 'courier'; snap('changed actual family');
      // Size can also change when a missing digit switches to text. Computed size is read at the preference event, not on a frame.
      node.style.fontSize = '18px'; prefs.damageFloatFont = 'courier-big'; snap('changed actual size');
      // A resize of the layer is an event point too: restyle the size, resize, and the next frames refit without a preference change.
      node.style.fontSize = '13px'; container.style.height = '419px';
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      snap('size restored by resize event');
      node.style.fontSize = '18px'; container.style.height = '418px';
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      snap('size changed by resize event');
      node.style.fontSize = '13px'; container.style.height = '419px';
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      container.style.height = '418px';
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      container.style.setProperty('--damage-float-family', 'Arial'); prefs.damageFloatFont = 'classic';
      prefs.damageFloatWeight = 400; snap('weight 400');
      prefs.damageFloatWeight = 900; snap('weight 900');
      // A delayed face keeps exactly the same CSS family string while replacing its fallback metrics.
      container.style.setProperty('--damage-float-family', 'DamageCacheLoaded, Courier New'); prefs.damageFloatFont = 'delayed';
      snap('unloaded face fallback');
      const face = new FontFace('DamageCacheLoaded', 'local("Arial")', { weight: '900' });
      document.fonts.add(face);
      const loaded = new Promise(resolve => document.fonts.addEventListener('loadingdone', resolve, { once: true }));
      await document.fonts.load('900 13px DamageCacheLoaded');
      await loaded;
      snap('loadingdone actual face'); snap('cached loaded face');
      view.clear(); container.remove(); document.fonts.delete(face);
      return { samples };
    });
    console.log('FONT_CACHE ' + JSON.stringify(result));
    const byName = Object.fromEntries(result.samples.map(s => [s.label, s]));
    assert.notEqual(byName['cached styled frame'].width, byName['changed actual family'].width, 'real family metrics differ');
    assert.notEqual(byName['changed actual family'].width, byName['changed actual size'].width, 'real font size differs');
    assert.notEqual(byName['size restored by resize event'].width, byName['size changed by resize event'].width, 'a resize event re-reads the font size');
    assert.notEqual(byName['weight 400'].width, byName['weight 900'].width, 'real weight metrics differ');
    assert.notEqual(byName['unloaded face fallback'].width, byName['loadingdone actual face'].width, 'real font loading replaces fallback metrics');
    for (const sample of result.samples) {
      assert.ok(sample.left >= 0 && sample.right <= 340 && sample.top >= 0 && sample.bottom <= 418, `${sample.label} clipped: ${JSON.stringify(sample)}`);
      within(sample.right, 335, `${sample.label} refits to the five-pixel inset`);
    }
    await page.close();
  } finally { await fixture.close(); }
});

// M01/M02 through the page's own globals and the app's real project wrapper, on real layout.
test('real page: a new number forces no layout and only appears on its frame; a placed eye number outlives its entity', { timeout: 35000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fixture.browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await serveAssets(page);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!document.getElementById('game'));
    await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
    await page.waitForFunction(() => typeof combatCueSinks !== 'undefined' && !!combatCueSinks?.damage);
    await page.evaluate(() => document.querySelector('[data-tab=hunt]')?.click());
    await page.waitForFunction(() => document.querySelector('#damageFloatLayer')?.clientWidth > 0);
    const queued = await page.evaluate(async () => {
      const layer = document.querySelector('#damageFloatLayer'); let reads = 0;
      const spies = [[HTMLElement.prototype, 'offsetWidth'], [HTMLElement.prototype, 'offsetHeight'], [Element.prototype, 'clientWidth'], [Element.prototype, 'clientHeight']]
        .map(([proto, key]) => { const original = Object.getOwnPropertyDescriptor(proto, key);
          Object.defineProperty(proto, key, { ...original, get() { reads++; return original.get.call(this); } }); return () => Object.defineProperty(proto, key, original); });
      // The layer is sized once when its first number arrives; every later number and every frame reads nothing.
      createDamageFloat('246', 'segment', 0, 0, 'queued-warm', 0);
      const firstAdd = reads;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame); // the layer observer reports its first size after layout, still outside the counted window
      reads = 0;
      for (let i = 0; i < 5; i++) createDamageFloat('246', 'segment', 0, 0, `queued-${i}`, 0);
      const afterAdd = reads, node = layer.lastElementChild;
      const before = { visibility: getComputedStyle(node).visibility, transform: node.style.transform }; // B2: the pose is one transform (left/top stay 0)
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      // The two awaits above only step past the layer observer's first report. Every frame after it is counted one by one.
      const perFrame = [];
      for (let i = 0; i < 12; i++) { const mark = reads; await new Promise(requestAnimationFrame); perFrame.push(reads - mark); }
      for (const restore of spies) restore();
      const box = node.getBoundingClientRect(), frame = layer.getBoundingClientRect();
      const after = { visibility: getComputedStyle(node).visibility, transform: node.style.transform, inside: box.left >= frame.left && box.right <= frame.right };
      combatCueSinks.damage.clear();
      return { firstAdd, afterAdd, framesRead: reads - afterAdd, perFrame, before, after };
    });
    assert.ok(queued.firstAdd <= 2, 'the first number sizes its layer once (clientWidth + clientHeight)');
    assert.equal(queued.afterAdd, 0, 'createDamageFloat reads no geometry');
    assert.equal(queued.framesRead, 0, 'a frame draws from the sizes decided at creation: zero layout reads');
    assert.deepEqual(queued.perFrame, Array(12).fill(0), 'every frame after the observer first report reads zero');
    assert.deepEqual(queued.before, { visibility: 'hidden', transform: '' });
    assert.equal(queued.after.visibility, 'visible');
    assert.notEqual(queued.after.transform, '');
    assert.equal(queued.after.inside, true);
    const kept = await page.evaluate(async () => {
      const layer = document.createElement('div');
      layer.style.cssText = 'position:absolute;left:0;top:0;width:300px;height:300px';
      document.body.append(layer);
      let live = true; const seen = [];
      // R5: the number keeps one hold from its spawn and the app hands it to trackDamage every frame; the stub eye writes the entity into
      // it while the entity is listed and answers the hold's place after, as the real eye does. 'kept' marks a hold handed back already placed.
      const where = (entity, hold) => {
        seen.push(entity);
        if (hold?.known) seen.push('kept');
        if (entity === 20 && live) Object.assign(hold, { x: 150, y: 150, known: true });
        return hold?.known ? { x: hold.x, y: hold.y } : null;
      };
      odinDamageView = { isOpen: () => true, damageLayer: () => layer, projectDamage: () => null, trackDamage: where };
      const t = performance.now();
      presentCombatCue({ kind: 'hit', t, entity: 20, damage: 246, eventId: 'kept', segment: 0, facts: { s: 1, t: 20, sk: 'pc', tk: 'mob', ty: 0, skl: 0 } });
      const node = layer.lastElementChild;
      await new Promise(requestAnimationFrame);
      live = false;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const out = { visibility: getComputedStyle(node).visibility, askedKept: seen.includes('kept'), logNumbers: document.querySelector('#damageFloatLayer').childElementCount };
      combatCueSinks.damage.clear(); odinDamageView = null; layer.remove();
      return out;
    });
    assert.deepEqual(kept, { visibility: 'visible', askedKept: true, logNumbers: 0 }, 'the app wrapper hands the kept position back to the eye');
    await page.close();
  } finally { await fixture.close(); }
});

// R3: nothing announces these size changes (no resize, no preference): a node's inline size, its class, and an ancestor's CSS
// variable. Chromium's MutationObserver marks the number dirty and the next frame re-measures it, so it never leaves the layer.
test('style-only font size changes (inline, class, ancestor variable) refit from the next frame without any resize or preference event', { timeout: 35000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fixture.browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await withTextFallback(page);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'networkidle' });
    const result = await page.evaluate(async () => {
      const { createDamageFxView } = await import('/damage-fx-view.mjs');
      const style = document.createElement('style');
      style.textContent = '.damage-fx-number.r3big{font-size:18px !important}.r3var .damage-fx-number{font-size:var(--r3-size,13px) !important}';
      document.head.append(style);
      const frames = n => new Promise(resolve => { let left = n; const step = () => --left ? requestAnimationFrame(step) : resolve(); requestAnimationFrame(step); });
      const run = async (label, change) => {
        const container = document.createElement('div');
        container.style.cssText = 'position:fixed;left:0;top:200px;width:340px;height:418px;overflow:hidden;font:400 13px Arial;--damage-float-family:Arial';
        document.body.append(container);
        const prefs = { damageFloatScale: 500, damageFloatPositionX: 100, damageFloatPositionY: 50, damageFloatWeight: 800, damageFloatFont: 'classic' };
        const view = createDamageFxView({ document, now: () => 75, requestFrame: requestAnimationFrame, logLayer: () => container, settings: () => prefs });
        view.onCue({ kind: 'combo', blue: true, damage: 123456789, entity: 20, t: 0, final: true });
        const node = container.firstElementChild;
        await damageTextFallback([node]);
        const measure = () => {
          const b = node.getBoundingClientRect(), p = container.getBoundingClientRect();
          return { width: node.offsetWidth, left: b.left - p.left, right: b.right - p.left, size: getComputedStyle(node).fontSize };
        };
        // condition wait (2s cap, fails with the last state), not a fixed frame count
        const until = async (what, ready) => {
          const end = performance.now() + 2000;
          let m = null;
          do {
            await frames(1);
            m = measure();
            if (ready(m)) return m;
          } while (performance.now() <= end);
          return { ...m, timedOut: what }; // the Node side turns this into assert.fail with the last state
        };
        const before = await until('the first fit at 13px', m => m.size === '13px' && m.width > 0 && m.right <= 335.1);
        change(node, container);
        const after = await until('the refit at 18px', m => m.size === '18px' && m.width !== before.width && m.right <= 335.1);
        view.clear(); container.remove(); document.documentElement.classList.remove('r3var'); document.documentElement.style.removeProperty('--r3-size');
        return { label, before, after };
      };
      return [
        await run('node inline fontSize', node => { node.style.fontSize = '18px'; }),
        await run('node class', node => { node.classList.add('r3big'); }),
        await run('ancestor CSS variable', () => { document.documentElement.classList.add('r3var'); document.documentElement.style.setProperty('--r3-size', '18px'); }),
      ];
    });
    for (const { label, before, after } of result) {
      for (const state of [before, after]) if (state.timedOut) assert.fail(`${label}: timed out waiting for ${state.timedOut}: ${JSON.stringify({ before, after })}`);
      console.log('NO_EVENT_FONT ' + JSON.stringify({ label, before, after }));
      assert.equal(before.size, '13px', `${label}: starts at 13px`);
      assert.equal(after.size, '18px', `${label}: the change really took effect`);
      assert.notEqual(after.width, before.width, `${label}: the width follows the new size`);
      assert.ok(after.left >= 0 && after.right <= 335.1 && after.left >= 4.9, `${label}: stays inside the layer (inset 5): ${JSON.stringify(after)}`);
      within(after.right, 335, `${label} refits to the five-pixel inset`);
    }
    await page.close();
  } finally { await fixture.close(); }
});

// R3: 100 dirty marks over the most numbers the view can hold (MAX_NUMBERS 36 since #567): a frame re-measures at most 8.
test('dirty numbers are re-measured at most 8 per frame and a frame never reads layout', { timeout: 35000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fixture.browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await withTextFallback(page);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'networkidle' });
    // Count only once the dashboard itself has settled: goto's networkidle can resolve while the document is still 'interactive',
    // and its own boot (map zoom, status/equipment fit, preview layout) reads layout until the load event and the first frame after it.
    await page.waitForLoadState('load', { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    // The settings preview lays itself out once when the lazily imported combat modules arrive (app.js combatCuesStarted.then) and
    // again as its digit images settle; both are the dashboard's own reads, so they must be over before the window opens.
    await page.waitForFunction(() => typeof combatCueSinks !== 'undefined' && !!combatCueSinks?.preview
      && [...document.querySelectorAll('#damageFloatPreview img')].every(image => image.complete), null, { timeout: 20000 });
    const result = await page.evaluate(async () => {
      const { createDamageFxView } = await import('/damage-fx-view.mjs');
      const style = document.createElement('style');
      style.textContent = '.r3all .damage-fx-number{font-size:var(--r3-size,13px) !important}';
      document.head.append(style);
      const container = document.createElement('div');
      container.style.cssText = 'position:fixed;left:0;top:200px;width:340px;height:418px;overflow:hidden;font:400 13px Arial;--damage-float-family:Arial';
      document.body.append(container);
      const prefs = { damageFloatScale: 500, damageFloatPositionX: 100, damageFloatPositionY: 50, damageFloatWeight: 800, damageFloatFont: 'classic' };
      const view = createDamageFxView({ document, now: () => 75, requestFrame: requestAnimationFrame, logLayer: () => container, settings: () => prefs });
      for (let i = 0; i < 100; i++) view.onCue({ kind: 'combo', blue: true, damage: 123456789, entity: 100 + i, t: 0, final: true });
      const nodes = [...container.children].filter(n => n.isConnected);
      await damageTextFallback(nodes);
      const frames = n => new Promise(resolve => { let left = n; const step = () => --left ? requestAnimationFrame(step) : resolve(); requestAnimationFrame(step); });
      await frames(4);
      let measured = 0, layoutReads = 0;
      const original = window.getComputedStyle;
      window.getComputedStyle = function (element, ...rest) { if (element?.classList?.contains('damage-fx-number')) measured++; return original.call(this, element, ...rest); };
      const spies = [[HTMLElement.prototype, 'offsetWidth'], [HTMLElement.prototype, 'offsetHeight'], [Element.prototype, 'clientWidth'], [Element.prototype, 'clientHeight']]
        .map(([proto, key]) => { const d = Object.getOwnPropertyDescriptor(proto, key);
          Object.defineProperty(proto, key, { ...d, get() { layoutReads++; return d.get.call(this); } }); return () => Object.defineProperty(proto, key, d); });
      const live = nodes.filter(n => n.isConnected).length, steady = [];
      for (let i = 0; i < 3; i++) { const m = measured; await frames(1); steady.push(measured - m); }
      // 100 dirty marks (every number, several times) plus an ancestor change that restyles all of them.
      const liveNodes = nodes.filter(n => n.isConnected);
      for (let i = 0; i < 100; i++) liveNodes[i % liveNodes.length].style.letterSpacing = `${i % 2}px`;
      document.documentElement.classList.add('r3all'); document.documentElement.style.setProperty('--r3-size', '18px');
      await Promise.resolve();
      const perFrame = []; let last = measured;
      for (let i = 0; i < 10; i++) { await frames(1); perFrame.push(measured - last); last = measured; }
      const reads = layoutReads;
      window.getComputedStyle = original; for (const restore of spies) restore();
      const sizes = new Set(liveNodes.map(n => getComputedStyle(n).fontSize));
      view.clear(); container.remove(); document.documentElement.classList.remove('r3all'); document.documentElement.style.removeProperty('--r3-size');
      return { live, steady, perFrame, layoutReads: reads, sizes: [...sizes] };
    });
    console.log('DIRTY_CAP ' + JSON.stringify(result));
    assert.equal(result.live, 36, 'the view holds at most MAX_NUMBERS numbers');
    assert.deepEqual(result.steady, [0, 0, 0], 'no dirty mark, no per-number read');
    assert.ok(Math.max(...result.perFrame) <= 8, `a frame re-measures at most 8: ${result.perFrame}`);
    assert.equal(result.perFrame.reduce((a, b) => a + b, 0), 36, 'every dirty number is re-measured exactly once, not rebuilt');
    assert.ok(result.perFrame.filter(n => n > 0).length >= 5, 'the work is spread over frames, not done at once');
    assert.equal(result.layoutReads, 0, 'no offset/client read on any frame');
    await page.close();
  } finally { await fixture.close(); }
});

// R3: a media query changes the font size with no attribute change at all; only the layer's resize reports it.
test('media-query font size change refits through the layer resize event', { timeout: 35000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fixture.browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await withTextFallback(page);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'networkidle' });
    const measureIn = () => page.evaluate(async () => {
      const node = document.querySelector('#r3mq .damage-fx-number'), p = document.querySelector('#r3mq').getBoundingClientRect(), b = node.getBoundingClientRect();
      await new Promise(requestAnimationFrame);
      return { size: getComputedStyle(node).fontSize, width: node.offsetWidth, right: b.right - p.left, layer: p.width };
    });
    await page.evaluate(async () => {
      const { createDamageFxView } = await import('/damage-fx-view.mjs');
      const style = document.createElement('style');
      style.textContent = '@media (max-width: 380px){.damage-fx-number{font-size:18px !important}}';
      document.head.append(style);
      const container = document.createElement('div'); container.id = 'r3mq';
      container.style.cssText = 'position:fixed;left:0;top:200px;width:90vw;height:418px;overflow:hidden;font:400 13px Arial;--damage-float-family:Arial';
      document.body.append(container);
      const prefs = { damageFloatScale: 500, damageFloatPositionX: 100, damageFloatPositionY: 50, damageFloatWeight: 800, damageFloatFont: 'classic' };
      const view = createDamageFxView({ document, now: () => 75, requestFrame: requestAnimationFrame, logLayer: () => container, settings: () => prefs });
      view.onCue({ kind: 'combo', blue: true, damage: 123456789, entity: 20, t: 0, final: true });
      await damageTextFallback([container.firstElementChild]);
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
    });
    const wide = await measureIn();
    await page.setViewportSize({ width: 370, height: 844 });
    const deadline = Date.now() + 2000;
    let narrow = await measureIn();
    // the target state is the refit one: the size flips first, the number is pulled back inside the layer on a later frame
    while (!(narrow.size === '18px' && narrow.width !== wide.width && narrow.right <= narrow.layer - 4.9)) {
      if (Date.now() > deadline) assert.fail(`timed out waiting for the media-query refit: ${JSON.stringify({ wide, narrow })}`);
      narrow = await measureIn();
    }
    console.log('MEDIA_QUERY_FONT ' + JSON.stringify({ wide, narrow }));
    assert.equal(wide.size, '13px'); assert.equal(narrow.size, '18px');
    assert.notEqual(narrow.width, wide.width, 'the width follows the media-query size');
    assert.ok(narrow.right <= narrow.layer - 4.9 && narrow.right >= 0, `inside the layer: ${JSON.stringify(narrow)}`);
    await page.close();
  } finally { await fixture.close(); }
});

// G1: what Chromium really paints. The stand-ins are opaque white, so a painted pixel is exactly the multiplier put on the frame:
// a backdrop under the .66 of Damage.js:378/:406 is 255 x .66 = 168 (darkened twice it is 111), and a MISS frame is the number's colour.
const TO_MOB = { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 };
const G1_CASES = [
  // [name, cue, render time, frame files, first glyph box (w, h), glyph colour, backdrop box (w, h) or null]. Alpha is 1 - perc (Damage.js:660):
  // the title is sampled at perc .05, where its size has reached 3.5 (Damage.js:574), so it is painted at .95 over the blue layer.
  ['MISS by a player: red msg.spr #0', { kind: 'hit', entity: 1, damage: 0, t: 0, facts: TO_MOB }, 0, ['msg-0.png'], [49 * .5, 16 * .5], [255, 0, 0], null],
  ['MISS by a monster: white msg.spr #0', { kind: 'hit', entity: 1, damage: 0, t: 0, facts: { ...TO_MOB, sk: 'mob', tk: 'pc' } }, 0, ['msg-0.png'], [49 * .5, 16 * .5], [255, 255, 255], null],
  ['critical: msg.spr #3 under yellow digits', { kind: 'hit', entity: 2, damage: 123, t: 0, facts: { ...TO_MOB, ty: 10 } }, 0,
    ['number-1.png', 'number-2.png', 'number-3.png', 'msg-3.png'], [6 * 4, 11 * 4], [230, 230, 38], [70 * .6 * 4, 60 * .6 * 4]],
  ['blue title: bluemsg.spr #3 under white digits', { kind: 'combo', entity: 2, damage: 123, blue: true, final: true, t: 0 }, 75,
    ['number-1.png', 'number-2.png', 'number-3.png', 'bluemsg-3.png'], [6 * 3.5, 11 * 3.5], [255, 255, 255], [70 * .6 * 3.5, 60 * .6 * 3.5]],
];
test('G1 real browser: MISS and both backdrops are painted from their original frames, a backdrop darkened exactly once', { timeout: 60000 }, async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fixture.browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.message));
    await serveAssets(page);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, { waitUntil: 'domcontentloaded' });
    for (const [name, cue, at, files, glyph, colour, backdrop] of G1_CASES) {
      const alpha = 1 - at / 1500, over = rgb => rgb.map((value, i) => value * alpha + [0, 0, 255][i] * (1 - alpha));
      const shown = await page.evaluate(async ({ cue, at }) => {
        const { createDamageFxView } = await import('/damage-fx-view.mjs');
        document.querySelector('#g1Layer')?.remove();
        const container = document.createElement('div');
        container.id = 'g1Layer';
        container.style.cssText = 'position:fixed;left:0;top:0;width:340px;height:418px;overflow:hidden;background:rgb(0,0,255);z-index:2147483647';
        document.body.append(container);
        const view = createDamageFxView({ document, now: () => at, requestFrame: () => {}, logLayer: () => container, settings: () => ({}) });
        view.onCue(cue);
        const node = container.firstElementChild, images = [...node.querySelectorAll('img')];
        await Promise.all(images.map(image => image.decode())); // the frames' own completion; a 404 rejects and fails the case
        view.render(at);
        const rect = element => { const box = element.getBoundingClientRect(); return { x: box.x, y: box.y, w: box.width, h: box.height }; };
        const bg = node.querySelector(':scope > img'), glyph = node.querySelector(':scope > span');
        return { fallback: node.dataset.damageFallback ?? null, text: node.textContent, files: images.map(image => new URL(image.src).pathname.split('/').pop()),
          opacity: getComputedStyle(node).opacity, glyph: glyph ? rect(glyph) : null, bg: bg ? rect(bg) : null, filter: bg ? getComputedStyle(bg).filter : null };
      }, { cue, at });
      const { data, info } = await sharp(await page.screenshot({ clip: { x: 0, y: 0, width: 340, height: 418 } })).raw().toBuffer({ resolveWithObject: true });
      const pixel = (x, y) => { const at = (Math.round(y) * info.width + Math.round(x)) * info.channels; return [...data.subarray(at, at + 3)]; };
      const sameColour = (actual, expected, label) => assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= 2), `${name} ${label}: painted ${actual}, expected ${expected}`);
      assert.deepEqual([shown.fallback, shown.text, shown.files, Number(shown.opacity)], [null, '', files, alpha], `${name}: images, no text`);
      assert.ok(shown.glyph, `${name}: a glyph image`);
      const glyphPixel = pixel(shown.glyph.x + shown.glyph.w / 2, shown.glyph.y + shown.glyph.h / 2), bgPixel = shown.bg && pixel(shown.bg.x + 4, shown.bg.y + 4);
      console.log('G1_PAINT ' + JSON.stringify({ name, ...shown, glyphPixel, bgPixel }));
      within(shown.glyph.w, glyph[0], `${name} glyph width`); within(shown.glyph.h, glyph[1], `${name} glyph height`);
      sameColour(glyphPixel, over(colour), 'glyph');
      if (!backdrop) { assert.equal(shown.bg, null, `${name}: no backdrop`); continue; }
      within(shown.bg.w, backdrop[0], `${name} backdrop width`); within(shown.bg.h, backdrop[1], `${name} backdrop height`);
      assert.equal(shown.filter, 'brightness(0.66)', `${name}: one multiplier`);
      sameColour(bgPixel, over([168, 168, 168]), 'backdrop corner, clear of the digits');
    }
    assert.deepEqual(page.errors, [], 'page errors');
    await page.close();
  } finally { await fixture.close(); }
});
