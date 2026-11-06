// G8L-211 lobby full-bleed: with index.html's black-translucent status bar the page is drawn behind the iPhone status bar, so the lobby
// stage and its film must start at y=0 (normal and HUD-hidden), while the top HUD keeps clear of the safe-area inset.
// Real Chromium on the real Dashboard through the public lobby entry; waits are conditions with a cap, never fixed sleeps.
// requestFullscreen is a stand-in (headless cannot enter real full screen): the contract is "one call on hide, one exitFullscreen on restore".
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
