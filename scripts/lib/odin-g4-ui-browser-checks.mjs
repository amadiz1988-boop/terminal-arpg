// G8L-211 Odin G4 (UI): two real-browser checks on the real page. Static dashboard files only: no backend, database or Native.
// Rule 1 (W-PREVIEW-CROP): in the 更多 menu nothing a player uses is cut off sideways. Every control of every sub-page, and the
//   damage number preview frame, lies inside the menu, also when the menu shows a classic 17px scrollbar.
// Rule 2: the Odin Eye switch is one button named 奧丁之眼 whose pressed state says on / off, at every width (the visible words
//   are hidden at <= 420px, so the name cannot come from them).
// Expected numbers are hand-computed from the layout rules, not read from the code under test:
//   two setting columns of 90 + 100 + 44 (label, slider, value) + 2 x 8 gaps = 250 each, 10 between them: the preview is >= 510 wide;
//   around it 24 (settings padding) + 2 (window border) + 12 (menu padding) + 2 (menu border) = 550, + 17 for a classic scrollbar
//   = 567, rounded up to 568: the desktop menu width. It sits under 更多, on the right edge of the 980px column (top-bar.css).
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createDashboardFixture} from './dashboard-browser-fixture.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');

const WAIT = 15000; // upper bound of every conditional wait; reaching it fails the check
const SAFE = {top: 59, bottom: 34, left: 0, right: 0};
export const MENU_WIDTH = 568, PREVIEW_MIN = 510, CLASSIC_SCROLLBAR = 17;
/** classic: a browser whose scrollbars take space, as desktop Chrome / Firefox on Windows (15 / 17px); Playwright's headless default hides them.
 *  scrollbar: force that width; without it the browser's own classic scrollbar (>= 15px) is used. */
export const MENU_VIEWPORTS = {
  'desktop-1280': {width: 1280, height: 800},
  'desktop-1440': {width: 1440, height: 900},
  'desktop-1280-short-scrollbar': {width: 1280, height: 560, classic: true},
  'desktop-721-scrollbar-17': {width: 721, height: 560, classic: true, scrollbar: CLASSIC_SCROLLBAR},
  'tablet-720': {width: 720, height: 800},
  'phone-375-safe': {width: 375, height: 812, mobile: true, insets: SAFE},
  'phone-375-no-safe': {width: 375, height: 812, mobile: true},
};
export const TOGGLE_VIEWPORTS = {
  'phone-375-safe': {width: 375, height: 812, mobile: true, insets: SAFE, words: false},
  'phone-375-no-safe': {width: 375, height: 812, mobile: true, words: false},
  'narrow-420': {width: 420, height: 812, mobile: true, words: false},
  'narrow-421': {width: 421, height: 812, mobile: true, words: true},
  'desktop-1280': {width: 1280, height: 800, words: true},
};
const SUBTABS = ['sound', 'combat-display', 'interface', 'account', 'server']; // 寵物 is hidden without the pet feature

// A conditional wait that fails as an assertion (so a mutant is killed by a check, never by a crash).
async function must(wait, message) {
  try { return await wait(); }
  catch (error) { if (error?.name !== 'TimeoutError') throw error; return assert.fail(`${message} (waited ${WAIT}ms)`); }
}

export async function openGame(fixture, {width, height, mobile = false, insets}, browser = fixture.browser) {
  const page = await browser.newPage({viewport: {width, height}, isMobile: mobile, hasTouch: mobile});
  page.errors = [];
  page.on('pageerror', error => page.errors.push(error.message));
  await page.route('**/api/**', route => route.fulfill({status: 200, contentType: 'application/json', body: '{"preferences":{}}'}));
  await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, {waitUntil: 'domcontentloaded'});
  if (insets) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets});
  // No backend: the login probe's own completion signal (app.js paintLoginServerStatus sets data-state), then show the game shell.
  await page.waitForFunction(() => !!document.getElementById('game') && !!document.getElementById('loginServerStatus')?.dataset.state, null, {timeout: WAIT});
  await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
  // Load reruns: the same conditional waits must hold with the page's CPU slowed down.
  if (process.env.ODIN_G4_CPU) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', {rate: Number(process.env.ODIN_G4_CPU)});
  return page;
}

export async function openMenu(page, {scrollbar} = {}) {
  if (scrollbar) await page.addStyleTag({content: `#topBarMenu::-webkit-scrollbar { width: ${scrollbar}px; }`});
  await page.click('#topBarMore');
  await must(() => page.locator('#topBarMenu').waitFor({state: 'visible', timeout: WAIT}), '更多 opens the menu');
  // The sheet grows out of its key for 440 ms (glass-motion.css): measure it at rest.
  await page.evaluate(() => Promise.all(document.getElementById('topBarMenu').getAnimations().map(a => a.finished.catch(() => {}))));
}
export async function openSubtab(page, tab) {
  await page.click(`#system [data-subtab="${tab}"]`);
  await must(() => page.locator(`#system [data-subtab-group="${tab}"]:not([hidden])`).first().waitFor({state: 'visible', timeout: WAIT}), `sub-page ${tab} shows`);
}

// The menu box, the part of it that shows content, every control sticking out of that part, and the preview frame.
export const measureMenu = page => page.evaluate(() => {
  const menu = document.getElementById('topBarMenu'), box = menu.getBoundingClientRect(), style = getComputedStyle(menu);
  const left = box.left + menu.clientLeft + parseFloat(style.paddingLeft), right = box.left + menu.clientLeft + menu.clientWidth - parseFloat(style.paddingRight);
  const preview = document.getElementById('damageFloatPreview'), name = el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`;
  const controls = [...menu.querySelectorAll('#system :is(.window, .titlebar, label, input, select, output, button, p, #damageFloatPreview)')]
    .filter(el => el.getClientRects().length && (el === preview || !preview.contains(el)));
  const out = {vw: innerWidth, menu: {left: box.left, right: box.right, width: box.width}, scrollbar: menu.offsetWidth - menu.clientWidth - 2 * menu.clientLeft,
    scrolls: menu.scrollHeight > menu.clientHeight, sideScroll: menu.scrollWidth - menu.clientWidth, controls: controls.length, cut: [], preview: null};
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (r.left < left - 0.5 || r.right > right + 0.5) out.cut.push(`${name(el)} ${r.left.toFixed(1)}..${r.right.toFixed(1)} outside ${left.toFixed(1)}..${right.toFixed(1)}`);
  }
  if (preview.getClientRects().length) {
    preview.scrollIntoView({block: 'nearest', inline: 'nearest'});
    const r = preview.getBoundingClientRect(), y = Math.max(r.top, box.top) + Math.min(r.height, box.height) / 2;
    // What is really painted at the frame's two side edges: an ancestor that clips shows something else there.
    const seen = x => { const hit = document.elementFromPoint(x, y); return !!hit && preview.contains(hit); };
    const pane = preview.closest('.window').getBoundingClientRect();
    out.preview = {left: r.left, right: r.right, width: r.width, gapLeft: r.left - pane.left, gapRight: pane.right - r.right, leftEdgeSeen: seen(r.left + 2), rightEdgeSeen: seen(r.right - 2), label: preview.getAttribute('aria-label')};
  }
  return out;
});

// placement: also check where the menu sits and how wide it is. The mutation check turns it off to prove that the "nothing is cut off"
// checks kill a too-narrow menu on their own; the behaviour test always runs with it on.
export async function menuChecks({transform, viewports = MENU_VIEWPORTS, log, placement = true, tabs = SUBTABS} = {}) {
  const fixture = await createDashboardFixture(transform);
  let classic;
  try {
    for (const [name, viewport] of Object.entries(viewports)) {
      // The classic-scrollbar browser loads the same served bytes (and the same mutation) over HTTP from the fixture's server.
      if (viewport.classic) classic ??= await chromium.launch({ignoreDefaultArgs: ['--hide-scrollbars']});
      const page = await openGame(fixture, viewport, viewport.classic ? classic : fixture.browser), desktop = viewport.width >= 721;
      await openMenu(page, viewport);
      for (const tab of tabs) {
        await openSubtab(page, tab);
        const m = await measureMenu(page), where = `${name} ${tab}`;
        log?.({viewport: name, tab, ...m});
        assert.ok(m.controls > 0, `${where}: the sub-page has controls`);
        assert.deepEqual(m.cut, [], `${where}: controls cut off at the side of the menu`);
        assert.ok(m.sideScroll <= 0, `${where}: the menu scrolls sideways by ${m.sideScroll}px`);
        // A scrollbar row only proves something where the page is taller than the menu: the preview page (420px frame on a 560px screen) must be.
        if (viewport.classic && tab === 'combat-display') assert.ok(m.scrolls, `${where}: this row needs the menu to scroll`);
        if (viewport.classic && m.scrolls) assert.ok(viewport.scrollbar ? m.scrollbar === viewport.scrollbar : m.scrollbar >= 15, `${where}: the classic scrollbar takes ${m.scrollbar}px, expected ${viewport.scrollbar ?? '>= 15'}`);
        if (!placement) { /* fit checks only */ } else if (desktop) {
          // Desktop: a compact panel under 更多, its right edge on the right edge of the 980px column (never closer than 4px to the screen).
          const right = m.vw - Math.max(4, (m.vw - 980) / 2);
          assert.ok(Math.abs(m.menu.width - MENU_WIDTH) <= 0.5, `${where}: desktop menu is ${m.menu.width}px wide, expected ${MENU_WIDTH}`);
          assert.ok(Math.abs(m.menu.right - right) <= 0.5, `${where}: desktop menu right edge ${m.menu.right}, expected ${right}`);
        } else {
          assert.ok(Math.abs(m.menu.left - 4) <= 0.5 && Math.abs(m.vw - m.menu.right - 4) <= 0.5, `${where}: the menu hugs both sides (4px): ${m.menu.left} / ${m.vw - m.menu.right}`);
        }
        if (tab !== 'combat-display') continue;
        assert.ok(m.preview, `${where}: the damage number preview frame shows`);
        assert.equal(m.preview.label, '傷害跳字預覽');
        assert.ok(m.preview.leftEdgeSeen, `${where}: the left edge of the preview frame is covered or cut off`);
        assert.ok(m.preview.rightEdgeSeen, `${where}: the right edge of the preview frame is covered or cut off`);
        // The frame keeps the same margin on both sides of its window: a frame pushed into the right margin is about to be cut.
        assert.ok(Math.abs(m.preview.gapLeft - m.preview.gapRight) <= 0.5, `${where}: preview frame margins differ, left ${m.preview.gapLeft} right ${m.preview.gapRight}`);
        // Above 650px the settings keep two columns, so the frame keeps its full two-column width.
        if (viewport.width > 650) assert.ok(m.preview.width >= PREVIEW_MIN - 0.5, `${where}: preview frame is ${m.preview.width}px wide, two columns need ${PREVIEW_MIN}`);
      }
      assert.deepEqual(page.errors, [], `${name}: page errors`);
      await page.close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { try { await classic?.close(); } finally { await fixture.close(); } }
}

const NAME = '奧丁之眼';
export async function toggleChecks({transform, viewports = TOGGLE_VIEWPORTS, log} = {}) {
  const fixture = await createDashboardFixture(transform);
  try {
    for (const [name, viewport] of Object.entries(viewports)) {
      const page = await openGame(fixture, viewport);
      await page.locator('#game .tabs > button[data-tab="hunt"]').click();
      await must(() => page.locator('#odinEyeToggle').waitFor({state: 'visible', timeout: WAIT}), `${name}: the switch shows on the 掛機 page`);
      // The row really is the layout it claims: at <= 420px only the rune and the lamp are left.
      assert.equal(await page.locator('#odinEyeToggle .odin-eye-label').isVisible(), viewport.words, `${name}: the words 奧丁之眼 are ${viewport.words ? 'shown' : 'hidden'} at ${viewport.width}px`);
      const named = pressed => page.getByRole('button', {name: NAME, exact: true, pressed});
      const all = page.getByRole('button', {name: NAME, exact: true});
      const state = async () => ({count: await all.count(), id: await all.first().getAttribute('id', {timeout: 1000}).catch(() => null),
        off: await named(false).count(), on: await named(true).count()});
      const before = await state();
      log?.({viewport: name, step: 'start', ...before});
      assert.deepEqual(before, {count: 1, id: 'odinEyeToggle', off: 1, on: 0}, `${name}: one button named ${NAME}, not pressed`);

      await named(false).click();
      await must(() => named(true).waitFor({state: 'visible', timeout: WAIT}), `${name}: after a tap the button named ${NAME} is pressed`);
      const opened = await state();
      log?.({viewport: name, step: 'tap', ...opened});
      assert.deepEqual(opened, {count: 1, id: 'odinEyeToggle', off: 0, on: 1}, `${name}: the name stays ${NAME} while on; only the pressed state changes`);

      // Three steps (12/01): half open -> full -> closed; the button is disabled while a step plays. Full keeps the name and stays pressed.
      // While the map's first frame loads the button works but a press closes the eye (test-g211-odin-smooth.mjs, R3 2(a)), so wait for the title
      // that says what the next press does, as a player reads it.
      const press = async (level, message) => {
        await must(() => page.waitForFunction(next => { const b = document.querySelector('#odinEyeToggle'); return !b.disabled && b.title === next; }, level ? '全開奧丁之眼' : '關閉奧丁之眼', {timeout: WAIT}), `${name}: the switch works again before ${message}`);
        await named(true).focus();
        await page.keyboard.press('Enter');
        if (level) await must(() => page.waitForFunction(() => Boolean(document.querySelector('.combat-window.odin-eye-full')), null, {timeout: WAIT}), `${name}: ${message}`);
      };
      await press('full', 'Enter on the half-open eye opens it fully');
      assert.deepEqual(await state(), {count: 1, id: 'odinEyeToggle', off: 0, on: 1}, `${name}: fully open is the same pressed button`);
      await press('', 'Enter closes the full eye');
      await must(() => named(false).waitFor({state: 'visible', timeout: WAIT}), `${name}: Enter on the button named ${NAME} turns it off`);
      const closed = await state();
      log?.({viewport: name, step: 'Enter', ...closed});
      assert.deepEqual(closed, {count: 1, id: 'odinEyeToggle', off: 1, on: 0}, `${name}: off again under the same name`);
      assert.deepEqual(page.errors, [], `${name}: page errors`);
      await page.close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
}
