// G8L-211 lobby full-bleed: with index.html's black-translucent status bar the page is drawn behind the iPhone status bar, so the lobby
// stage and its film must start at y=0 (normal and HUD-hidden), while the top HUD keeps clear of the safe-area inset.
// Real Chromium on the real Dashboard through the public lobby entry; waits are conditions with a cap, never fixed sleeps.
// requestFullscreen is a stand-in (headless cannot enter real full screen): the contract is "one call on hide, one exitFullscreen on restore".
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {withFolderLobby} from './lobby-folder-check.mjs';

const repo = path.resolve(import.meta.dirname, '../..');
export const INSETS = {top: 59, bottom: 34, left: 0, right: 0};
export const VIEWPORTS = [{name: 'portrait', width: 393, height: 852}, {name: 'landscape', width: 852, height: 393}];
// Top HUD pieces that must clear the status bar in the normal state: avatar, HP/SP, right-hand buttons.
export const TOP_HUD = ['#topBarAvatar', '#topBarVitals', '#topBarMore', '#quickAudio'];
const CAP = {timeout: 15000};

export function checkStatusBarMeta() {
  const html = readFileSync(path.join(repo, 'ops/ro-stack/dashboard/index.html'), 'utf8');
  const tag = html.match(/<meta\s+name="apple-mobile-web-app-status-bar-style"\s+content="([^"]*)"\s*\/?>/);
  assert.ok(tag, 'STATUS_BAR_STYLE_META_MISSING');
  assert.equal(tag[1], 'black-translucent', 'STATUS_BAR_STYLE_NOT_BLACK_TRANSLUCENT');
}

const setInsets = async page => {
  await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: INSETS});
  await page.waitForFunction(top => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top)';
    document.body.append(probe);
    const px = parseFloat(getComputedStyle(probe).paddingTop);
    probe.remove();
    return px === top;
  }, INSETS.top, CAP);
};

const measure = (page, selectors) => page.evaluate(list => Object.fromEntries(list.map(sel => {
  const node = document.querySelector(sel);
  if (!node) return [sel, null];
  const r = node.getBoundingClientRect();
  return [sel, {top: r.top, left: r.left, bottom: r.bottom, right: r.right}];
})), selectors);

export async function checkLobbyFullBleed() {
  for (const viewport of VIEWPORTS) {
    await withFolderLobby(async page => {
      await setInsets(page);
      const vh = await page.evaluate(() => innerHeight), vw = await page.evaluate(() => innerWidth);
      for (const state of ['normal', 'hidden']) {
        if (state === 'hidden') {
          await page.locator('.lobby-eye').click();
          await page.waitForFunction(() => document.body.classList.contains('lobby-eye-off'), null, CAP);
        }
        const tag = `${viewport.name}/${state}`;
        const m = await measure(page, ['.lobby-stage', '.lobby-stage video', ...TOP_HUD]);
        assert.equal(m['.lobby-stage']?.top, 0, `STAGE_TOP_NOT_ZERO ${tag}: ${JSON.stringify(m['.lobby-stage'])}`);
        assert.equal(m['.lobby-stage video']?.top, 0, `FILM_TOP_NOT_ZERO ${tag}: ${JSON.stringify(m['.lobby-stage video'])}`);
        assert.deepEqual([m['.lobby-stage'].left, m['.lobby-stage'].right, m['.lobby-stage'].bottom], [0, vw, vh], `STAGE_NOT_FULL_BLEED ${tag}`);
        if (state === 'normal') {
          for (const sel of TOP_HUD) {
            assert.ok(m[sel], `TOP_HUD_MISSING ${sel} ${tag}`);
            assert.ok(m[sel].top >= INSETS.top, `TOP_HUD_UNDER_STATUS_BAR ${sel} ${tag}: top ${m[sel].top} < ${INSETS.top}`);
          }
        }
      }
    }, {viewport, waitForMedia: true});
  }
}

// Stand-ins installed before the page scripts run. mode: 'works' | 'unsupported' | 'refused'.
const installFullscreen = mode => context => context.addInitScript(fsMode => {
  const log = window.__fs = {request: 0, exit: 0};
  if (fsMode === 'unsupported') { delete Element.prototype.requestFullscreen; delete document.exitFullscreen; return; }
  Element.prototype.requestFullscreen = function () { log.request += 1; return fsMode === 'refused' ? Promise.reject(new TypeError('denied')) : Promise.resolve(); };
  document.exitFullscreen = () => { log.exit += 1; return Promise.resolve(); };
}, mode);

const counts = page => page.evaluate(() => window.__fs ?? null);

export async function checkLobbyFullscreen() {
  await withFolderLobby(async page => {
    await page.locator('.lobby-eye').click();
    await page.waitForFunction(() => window.__fs.request === 1, null, CAP);
    assert.deepEqual(await counts(page), {request: 1, exit: 0}, 'FULLSCREEN_REQUESTED_ONCE_ON_HIDE');
    await page.locator('.lobby-eye').click();
    await page.waitForFunction(() => window.__fs.exit === 1, null, CAP);
    assert.deepEqual(await counts(page), {request: 1, exit: 1}, 'FULLSCREEN_EXITED_ONCE_ON_RESTORE');
    assert.equal(await page.evaluate(() => document.body.classList.contains('lobby-eye-off')), false, 'HUD_RESTORED');
  }, {configure: installFullscreen('works')});

  await withFolderLobby(async page => {
    assert.equal(await page.evaluate(() => typeof document.documentElement.requestFullscreen), 'undefined', 'STUB_UNSUPPORTED');
    await page.locator('.lobby-eye').click();
    await page.waitForFunction(() => document.body.classList.contains('lobby-eye-off'), null, CAP);
    await page.locator('.lobby-eye').click();
    await page.waitForFunction(() => !document.body.classList.contains('lobby-eye-off'), null, CAP);
  }, {configure: installFullscreen('unsupported')});

  await withFolderLobby(async page => {
    await page.locator('.lobby-eye').click();
    await page.waitForFunction(() => window.__fs.request === 1 && document.body.classList.contains('lobby-eye-off'), null, CAP);
    await page.locator('.lobby-eye').click();
    await page.waitForFunction(() => !document.body.classList.contains('lobby-eye-off'), null, CAP);
    assert.deepEqual(await counts(page), {request: 1, exit: 0}, 'REFUSED_FULLSCREEN_IS_NOT_EXITED');
  }, {configure: installFullscreen('refused')});
}

// G8L-211 bottom gap: iOS 26 lays a black-translucent home-screen app out one status bar short of the screen while the page is shorter than
// the screen (WebKit 301108 reports), and fixed content stops at that short edge. Windows WebKit has no such behaviour, so MODELS encode the
// reports: the viewport starts as `start` and grows to the screen once the page is as tall as the screen; vh/lvh mean the screen (WebKit 316008),
// env() is substituted at the serving boundary (WebKit has no safe-area override). A pass proves the CSS answers this model, not the iPhone.
export const STANDALONE_SCREENS = [{name: '390x844', width: 390, height: 844}, {name: '430x932', width: 430, height: 932}];
export const STANDALONE_SURFACES = ['select', 'lobby', 'lobby-hidden', 'function-page'];
export const STANDALONE_MODELS = {
  'translucent-short': {top: INSETS.top, bottom: INSETS.bottom, start: screen => screen.height - INSETS.top, grows: true},
  'translucent-fixed-webkit': {top: INSETS.top, bottom: INSETS.bottom, start: screen => screen.height, grows: false},
  'opaque-status-bar': {top: 0, bottom: INSETS.bottom, start: screen => screen.height - INSETS.top, grows: false},
};
const BOTTOM_ROWS = INSETS.bottom;
const isLobby = surface => surface === 'lobby' || surface === 'lobby-hidden';

const resize = async (page, width, height) => {
  await page.setViewportSize({width, height});
  await page.waitForFunction(h => innerHeight === h, height, CAP);
};

// Rows the app does not paint are outside the web view: the phone shows them black. A band is a row of one colour; the test wallpaper is diagonal.
export async function bottomRows(png, screenHeight) {
  const {data, info} = await createRequire(import.meta.url)('sharp')(png).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const rows = [];
  for (let y = screenHeight - BOTTOM_ROWS; y < screenHeight; y++) {
    if (y >= info.height) { rows.push({y, black: true, band: true}); continue; }
    let spread = 0, peak = 0;
    const at = (x, c) => data[(y * info.width + x) * 4 + c];
    for (let x = 0; x < info.width; x++) for (let c = 0; c < 3; c++) {
      spread = Math.max(spread, Math.abs(at(x, c) - at(0, c)));
      peak = Math.max(peak, at(x, c));
    }
    rows.push({y, black: peak === 0, band: spread <= 2});
  }
  return rows;
}

export async function measureStandaloneBottom({screen, model, surface, transform = (_p, text) => text, shotPath = null}) {
  const {webkit} = createRequire(import.meta.url)('playwright');
  const {createFixture} = await import('../world-tree-browser-fixture.mjs');
  const spec = STANDALONE_MODELS[model], start = spec.start(screen), width = screen.width;
  const px = {top: spec.top, bottom: spec.bottom, left: 0, right: 0};
  const fixture = createFixture({realPage: {index: readFileSync(path.join(repo, 'ops/ro-stack/dashboard/index.html'), 'utf8'), registry: readFileSync(path.join(repo, 'ops/ro-stack/dashboard/world-tree/registry.generated.mjs'), 'utf8')}, services: []});
  let browser, context;
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    browser = await webkit.launch();
    context = await browser.newContext({viewport: {width, height: start}, deviceScaleFactor: 1, isMobile: true, hasTouch: true});
    context.setDefaultTimeout(CAP.timeout);
    await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value: true}));
    await context.route(/\/[\w.-]+\.css(\?.*)?$/, async route => {
      const response = await route.fetch();
      const body = transform(new URL(route.request().url()).pathname, await response.text())
        .replace(/env\(safe-area-inset-(top|bottom|left|right)(?:\s*,[^)]*)?\)/g, (_m, side) => `${px[side]}px`)
        .replace(/\b100l?vh\b/g, `${screen.height}px`);
      await route.fulfill({response, body});
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').waitFor({state: 'visible'});
    if (surface !== 'select') {
      await page.locator('#selectEnter').click();
      await page.locator('#game:not(.hidden)').waitFor();
      await page.addStyleTag({content: `*, *::before, *::after { animation: none !important; transition: none !important; }
        .lobby-stage { background: linear-gradient(135deg, #ae6343, #5d417d 55%, #bf794d) !important; }
        .lobby-stage video { visibility: hidden !important; }`});
    }
    if (surface === 'lobby-hidden') {
      await page.locator('.lobby-eye').click();
      await page.waitForFunction(() => document.body.classList.contains('lobby-eye-off'), null, CAP);
    }
    if (surface === 'function-page') {
      await page.locator('#game .tabs > button:not(.active)').first().click();
      await page.waitForFunction(() => !document.querySelector('#lobby')?.classList.contains('active'), null, CAP);
    }
    await resize(page, width, start);
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    if (spec.grows && tall >= screen.height) await resize(page, width, screen.height);
    if (shotPath) await page.screenshot({path: shotPath});
    const png = await page.screenshot();
    const m = await page.evaluate(() => {
      const rect = selector => {
        const node = document.querySelector(selector);
        if (!node || !node.getClientRects().length) return null;
        const r = node.getBoundingClientRect();
        return {top: r.top, bottom: r.bottom};
      };
      return {innerHeight, scrollHeight: document.documentElement.scrollHeight, root: rect('html'), stage: rect('.lobby-stage'), tabs: rect('#game .tabs'),
        hud: Object.fromEntries(['#topBarAvatar', '#topBarVitals', '#topBarMore', '#quickAudio'].map(s => [s, rect(s)])), standalone: navigator.standalone};
    });
    return {...m, screenHeight: screen.height, start, tall, errors, rows: await bottomRows(png, screen.height)};
  } finally {
    await context?.unrouteAll({behavior: 'ignoreErrors'});
    await browser?.close();
    fixture.server.closeAllConnections();
    await new Promise(resolve => fixture.server.close(resolve));
  }
}

export function assertStandaloneBottom(m, {model, surface}) {
  const tag = `${model}/${surface}/${m.screenHeight}`, spec = STANDALONE_MODELS[model];
  assert.equal(m.standalone, true, `NOT_STANDALONE ${tag}`);
  assert.deepEqual(m.errors, [], `PAGE_ERRORS ${tag}`);
  if (surface !== 'function-page') assert.equal(m.scrollHeight, m.innerHeight, `PAGE_GAINED_SCROLL ${tag}: ${m.scrollHeight} > ${m.innerHeight}`);
  if (model === 'opaque-status-bar') return;
  assert.equal(m.innerHeight, m.screenHeight, `VIEWPORT_STAYS_SHORT ${tag}: ${m.innerHeight} of ${m.screenHeight}`);
  assert.ok(m.root.bottom >= m.screenHeight, `ROOT_BOTTOM_ABOVE_SCREEN_BOTTOM ${tag}: ${JSON.stringify(m.root)}`);
  if (surface !== 'select') assert.equal(m.tabs?.bottom, m.screenHeight, `BOTTOM_BAR_NOT_AT_SCREEN_BOTTOM ${tag}: ${JSON.stringify(m.tabs)}`);
  if (!isLobby(surface)) return;
  assert.deepEqual(m.stage, {top: 0, bottom: m.screenHeight}, `STAGE_NOT_FULL_SCREEN ${tag}`);
  const bad = m.rows.filter(row => row.black || row.band);
  assert.deepEqual(bad, [], `BOTTOM_BAND_IN_LAST_${BOTTOM_ROWS}_ROWS ${tag}`);
  if (surface === 'lobby') for (const [selector, rect] of Object.entries(m.hud)) {
    assert.ok(rect, `TOP_HUD_MISSING ${selector} ${tag}`);
    assert.ok(rect.top >= spec.top, `TOP_HUD_UNDER_STATUS_BAR ${selector} ${tag}: ${rect.top} < ${spec.top}`);
  }
}
