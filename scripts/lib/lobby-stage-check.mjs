// G8L-211 P2-C behaviour checks, shared by test-lobby-stage-browser.mjs and test-lobby-stage-mutations.mjs.
// Real index.html/app.js in a real Chromium against the synthetic fixture server (real login), the sin films replaced by the
// synthetic 8 s film (scripts/lib/lobby-film-fixture.mjs). Screen positions are judged with getBoundingClientRect and
// elementFromPoint; the shock-segment clock is the video's own (requestVideoFrameCallback), never a timer of the test.
// `transform(pathname, text)` lets the mutation test change a served file in memory (nothing is written to the product tree).
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {ensureFilm, installLobbyAssets, manifest, IDS, NAMES, WEDNESDAY, SUNDAY} from './lobby-film-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
// Independent sources: the task statement (DESIGN 3 P2-C, DECISIONS 2026-10-29 "大廳＋全站介面改版" and "七大罪破框").
const KEY = 'ghost-island.lobby-showcase.v1';
const MENU = ['今日輪替', ...NAMES, '卡普拉', '五疼遊戲', '女武神', '川普'];
const BAD_VALUES = ['{bad', 'null', '[]', '""', '{"mode":"npc"}', '{"mode":"npc","sin":5}', '{"mode":"character","sin":"pride"}', '{"mode":"npc","sin":""}'];
export const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];

export async function runLobbyStageChecks({transform = (_p, text) => text, shotDir = null, viewports = VIEWPORTS, mediaDir = process.env.LOBBY_OUT || path.join(repo, '.local/lobby-stage')} = {}) {
  const media = await ensureFilm(mediaDir);
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  const fixture = createFixture({realPage, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${fixture.server.address().port}/`;
  const errors = [];
  try {
    // One browser context per scenario: its own localStorage, clock, routes and viewport.
    const session = async (vp, {manifestBody, initScript, reducedMotion = 'no-preference', now = WEDNESDAY} = {}) => {
      const context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile, reducedMotion});
      await context.route(/\/(index\.html)?$|\/(lobby-stage\.(mjs|css)|film-stage\.mjs|lobby-npc-registry\.mjs)(\?.*)?$/, async route => {
        const pathname = new URL(route.request().url()).pathname;
        const response = await route.fetch();
        await route.fulfill({response, body: transform(pathname, await response.text())});
      });
      await installLobbyAssets(context, media, manifestBody === undefined ? {} : {manifestBody});
      if (initScript) await context.addInitScript(initScript);
      await context.clock.setFixedTime(new Date(now));
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(`${vp.name}: ${e.message}`));
      const login = async () => {
        await page.goto(origin);
        await page.locator('#selectEnter').waitFor({state: 'visible'});
        await page.locator('#selectEnter').click();
        await page.locator('#game:not(.hidden)').waitFor();
        if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
      };
      return {context, page, login};
    };
    const film = page => page.evaluate(() => { const v = document.querySelector('.lobby-stage video'); return v ? {id: v.dataset.film, src: v.getAttribute('src'), paused: v.paused} : null; });
    const showing = (page, id) => page.waitForFunction(want => document.querySelector('.lobby-stage video.lobby-film')?.dataset.film === want, id, {timeout: 20000});
    const stored = page => page.evaluate(key => localStorage.getItem(key), KEY);
    const stage = page => page.evaluate(() => { const s = document.querySelector('.lobby-stage'); return s && {mode: s.dataset.lobbyMode, children: s.children.length, media: s.querySelectorAll('video,img,canvas').length}; });
    const menuLabels = async page => {
      if (await page.locator('.lobby-menu').isHidden()) await page.locator('.lobby-switch').click();
      await page.locator('.lobby-menu button').first().waitFor();
      return page.locator('.lobby-menu button').allTextContents();
    };
    const choose = async (page, label) => {
      await menuLabels(page);
      await page.locator('.lobby-menu button', {hasText: new RegExp('^' + label + '$')}).click();
    };
    const bodyClasses = page => page.evaluate(() => [...document.body.classList].filter(c => c.startsWith('lobby-')).sort());
    // Park the (paused) lobby video at time t on a presented frame. Every wait is bounded so a stuck player fails loudly.
    const park = (page, t) => page.evaluate(time => (async () => {
      const v = document.querySelector('.lobby-stage video'), within = (what, wait) => Promise.race([wait, new Promise((_r, rej) => setTimeout(() => rej(new Error('stuck waiting for ' + what + ' at t=' + time)), 15000))]);
      v.pause();
      const seeked = new Promise(r => v.addEventListener('seeked', r, {once: true})), frame = new Promise(r => v.requestVideoFrameCallback(r));
      v.currentTime = time;
      await within('seeked', seeked); await within('a presented frame', frame);
      return v.currentTime;
    })(), t);
    // The chrome is the real thing from every P1 package (top bar P1-A, bottom bar P1-C/I, right rail P1-D, chat icon P1-E). The
    // chat icon shows only while the dock is minimised, so this minimises it.
    const RAIL = '#lobby .side-rail', TOP = '#game > #topBar.top-bar';
    const chromeReady = async page => {
      if (await page.locator('#chatDockToggle').isHidden()) await page.locator('#chatDockMinimize').click();
      await page.locator('#chatDockToggle').waitFor({state: 'visible'});
    };
    const hit = (page, selector) => page.evaluate(sel => {
      const e = document.querySelector(sel);
      if (!e) return 'missing';
      const r = e.getBoundingClientRect();
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!t && e.contains(t);
    }, selector);
    const CHROME = ['#game .tabs > button[data-tab="hunt"]', '#game > .nav-more-button', '#chatDockToggle', RAIL + ' .side-rail-item', TOP + ' #topBarMore', '.lobby-switch', '.lobby-modes button'];

    for (const vp of viewports) {
      const label = `${vp.name}: `;
      // ---- default rotation, menu list, pin, remember, rotate again, background mode, 我的角色 grey ---------------------------
      {
        const {context, page, login} = await session(vp);
        const requests = [];
        // The playing film keeps issuing media range requests by itself; only script-visible traffic (fetch, XHR, navigation) counts.
        page.on('request', r => { if (['fetch', 'xhr', 'document'].includes(r.resourceType())) requests.push(r.url()); });
        await login();
        await showing(page, 'envy');
        const first = await film(page);
        assert.equal(first.src, '/api/auction/assets/films/sin-3-envy.mp4', label + 'Wednesday (Taipei) plays the weekday 3 film from the manifest');
        assert.equal(await stored(page), null, label + 'merely looking does not store a choice');
        assert.deepEqual(await stage(page), {mode: 'npc', children: 1, media: 1}, label + 'one film on the stage');
        assert.equal(await page.locator('.lobby-stage audio, .valkyrie-bgm, .service-bgm').count(), 0, label + 'the lobby adds no audio element');
        assert.deepEqual(await bodyClasses(page), ['lobby-live'], label + 'only the live marker while idle');
        if (shotDir) {
          // Screenshots (no stand-ins): idle at t=2.0, then inside the shock segment once the UI has finished stepping back.
          await page.waitForFunction(() => document.querySelector('.lobby-stage video').readyState >= 2);
          await park(page, 2.0); await page.screenshot({path: path.join(shotDir, `${vp.name}-idle.png`)});
          await park(page, 6.0);
          await page.waitForFunction(() => document.querySelector('#game .tabs').getBoundingClientRect().width < innerWidth * 0.9, null, {timeout: 5000});
          await page.screenshot({path: path.join(shotDir, `${vp.name}-shock.png`)});
          await page.evaluate(() => document.querySelector('.lobby-stage video').play());
        }

        assert.deepEqual(await menuLabels(page), MENU, label + 'menu: 今日輪替, the seven sins by weekday, then the other NPCs');
        await choose(page, '憤怒');
        await showing(page, 'wrath');
        assert.deepEqual(JSON.parse(await stored(page)), {mode: 'npc', sin: 'wrath'}, label + 'pin is stored');
        assert.ok(await page.locator('.lobby-menu').isHidden(), label + 'menu closes after a choice');

        await context.clock.setFixedTime(new Date(SUNDAY));
        await login();
        await showing(page, 'wrath');
        assert.equal((await film(page)).id, 'wrath', label + 'pinned film survives a reload and another weekday');
        await choose(page, '今日輪替');
        await showing(page, 'sloth');
        assert.deepEqual(JSON.parse(await stored(page)), {mode: 'npc', sin: 'rotate'}, label + 'rotation chosen again');

        await page.locator('.lobby-modes [data-lobby-mode-btn="background"]').click();
        await page.waitForFunction(() => !document.querySelector('.lobby-stage video'));
        assert.deepEqual(await stage(page), {mode: 'background', children: 0, media: 0}, label + 'background mode: empty stage');
        assert.equal(JSON.parse(await stored(page)).mode, 'background');
        await login();
        assert.deepEqual(await stage(page), {mode: 'background', children: 0, media: 0}, label + 'background mode is remembered');
        await page.locator('.lobby-modes [data-lobby-mode-btn="npc"]').click();
        await showing(page, 'sloth');

        // 我的角色 is announced grey: no mode change, no storage write, no request, no panel.
        const character = page.locator('.lobby-modes [data-lobby-mode-btn="character"]');
        assert.equal(await character.getAttribute('aria-disabled'), 'true', label + '我的角色 button is grey');
        const before = {stored: await stored(page), requests: requests.length, stage: await stage(page)};
        await character.click({force: true}); // Playwright treats aria-disabled as not enabled
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.match(await page.locator('.lobby-hint').textContent(), /我的角色.*即將開放/, label + 'the grey button only announces 即將開放');
        assert.deepEqual({stored: await stored(page), requests: requests.length, stage: await stage(page)}, before, label + 'nothing changed: no mode, no storage, no request');
        await context.close();
      }

      // ---- bad or throwing storage falls back to the rotation ---------------------------------------------------------------
      {
        const {context, page, login} = await session(vp, {now: SUNDAY});
        await login();
        for (const raw of BAD_VALUES) {
          await page.evaluate(([key, value]) => localStorage.setItem(key, value), [KEY, raw]);
          await login();
          await showing(page, 'sloth');
          assert.equal((await film(page)).id, 'sloth', label + `bad stored value ${raw} falls back to today's rotation`);
        }
        await context.close();
      }
      {
        const key = KEY;
        const {context, page, login} = await session(vp, {now: SUNDAY, initScript: `(() => { const key = ${JSON.stringify(key)}, get = Storage.prototype.getItem, set = Storage.prototype.setItem;
          Storage.prototype.getItem = function (k) { if (k === key) throw new Error('denied'); return get.call(this, k); };
          Storage.prototype.setItem = function (k, v) { if (k === key) throw new Error('denied'); return set.call(this, k, v); }; })();`});
        await login();
        await showing(page, 'sloth');
        await choose(page, '憤怒');
        await showing(page, 'wrath');
        assert.equal((await film(page)).id, 'wrath', label + 'a storage that throws on read and write still lets the player switch for this page');
        await context.close();
      }

      // ---- leaving the lobby releases the film, coming back mounts again; the eye ----------------------------------------------
      {
        const {context, page, login} = await session(vp);
        await login();
        await showing(page, 'envy');
        await chromeReady(page);
        await page.evaluate(() => { window.firstVideo = document.querySelector('.lobby-stage video'); });
        for (const selector of CHROME) assert.equal(await hit(page, selector), true, label + selector + ' is hit before the eye');

        await page.locator('.lobby-eye').click();
        assert.ok((await bodyClasses(page)).includes('lobby-eye-off'), label + 'the eye marks the body');
        for (const selector of CHROME) assert.equal(await hit(page, selector), false, label + selector + ' is not reachable while the eye is closed');
        assert.equal(await hit(page, '.lobby-eye'), true, label + 'the eye itself stays reachable');
        assert.equal((await film(page)).id, 'envy', label + 'the film keeps playing under a closed eye');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-eye-closed.png`)});
        await page.locator('.lobby-eye').click();
        for (const selector of CHROME) assert.equal(await hit(page, selector), true, label + selector + ' is back after one more click');
        assert.ok(!(await bodyClasses(page)).includes('lobby-eye-off'));

        // Closed eye, then another tab (programmatic: the bar is hidden): everything is back, the film is released.
        await page.locator('.lobby-eye').click();
        await page.evaluate(() => document.querySelector('#game .tabs [data-tab="hunt"]').click());
        await page.locator('#hunt.active').waitFor();
        const away = await page.evaluate(() => { const v = window.firstVideo; return {src: v.getAttribute('src'), paused: v.paused, stages: document.querySelectorAll('.lobby-stage').length, videos: document.querySelectorAll('.lobby-film').length, controls: document.querySelectorAll('.lobby-controls').length, classes: [...document.body.classList].filter(c => c.startsWith('lobby-'))}; });
        assert.deepEqual(away, {src: null, paused: true, stages: 0, videos: 0, controls: 0, classes: []}, label + 'on another tab the video src is released, the stage and controls are gone, the body classes are cleared');
        assert.equal(await hit(page, '#game .tabs > button[data-tab="lobby"]'), true, label + 'the bar is visible again on the other tab');
        await page.locator('#game .tabs > button[data-tab="lobby"]').click();
        await showing(page, 'envy');
        const back = await film(page);
        assert.ok(back.src, label + 'coming back mounts a fresh film');
        assert.deepEqual(await bodyClasses(page), ['lobby-live'], label + 'the eye state is not kept when the lobby is left');
        await context.close();
      }

      // ---- shock segment: the UI steps back from shockAt to returnAt (sins only) ---------------------------------------------
      for (const reducedMotion of ['no-preference', 'reduce']) {
        const {context, page, login} = await session(vp, {reducedMotion});
        await login();
        await showing(page, 'envy');
        await chromeReady(page);
        await page.waitForFunction(() => document.querySelector('.lobby-stage video').readyState >= 2);
        const measure = () => page.evaluate(() => {
          const bar = document.querySelector('#game .tabs'), rail = document.querySelector('#lobby .side-rail');
          return {barWidth: bar.getBoundingClientRect().width, railWidth: rail.getBoundingClientRect().width, railOpacity: +getComputedStyle(rail).opacity, barEvents: getComputedStyle(bar).pointerEvents, shade: getComputedStyle(bar, "::after").content === "none" ? null : +getComputedStyle(bar, "::after").opacity, classes: [...document.body.classList].filter(c => c.startsWith('lobby-')).sort(), innerWidth};
        });
        await park(page, 2.0);
        const idle = await measure();
        assert.deepEqual(idle.classes, ['lobby-live'], label + `idle: no recede class (${reducedMotion})`);
        assert.equal(idle.railOpacity, 1);
        assert.ok(idle.shade === null || idle.barEvents === 'none', label + `idle: the phone bar container passes taps to the page, only its keys take them (${idle.barEvents})`);
        assert.ok(idle.shade === null || idle.shade === 1, label + `idle: the bar's bottom gradient is on (${idle.shade})`);
        await park(page, 6.0);
        await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'));
        // let the CSS transition finish: opacity first (both modes), then size (only without reduced motion)
        await page.waitForFunction(() => +getComputedStyle(document.querySelector('#lobby .side-rail')).opacity < 0.9, null, {timeout: 5000});
        if (reducedMotion === 'no-preference') await page.waitForFunction(w => document.querySelector('#lobby .side-rail').getBoundingClientRect().width < w * 0.9, idle.railWidth, {timeout: 5000});
        else await page.evaluate(() => new Promise(r => setTimeout(r, 600)));
        // the bar's page-darkening gradient is a child of the scaled bar: left on, it would show as a faint box under the stepped-back keys
        await page.waitForFunction(() => { const s = getComputedStyle(document.querySelector("#game .tabs"), "::after"); return s.content === "none" || +s.opacity < 0.05; }, null, {timeout: 5000});
        const shock = await measure();
        assert.ok(shock.classes.includes('lobby-shock-back'), label + `shock segment: UI has the step-back class (${reducedMotion})`);
        assert.ok(shock.shade === null || shock.shade < 0.05, label + `shock segment: the bottom gradient is off, no box behind the keys (${shock.shade})`);
        assert.ok(shock.railOpacity < 0.9, label + `shock segment: UI is dimmed (${reducedMotion}) ${shock.railOpacity}`);
        if (reducedMotion === 'no-preference') {
          assert.ok(shock.railWidth < idle.railWidth * 0.9 && shock.barWidth < idle.barWidth * 0.9, label + `shock segment: UI shrinks (rail ${idle.railWidth}->${shock.railWidth}, bar ${idle.barWidth}->${shock.barWidth})`);
        } else assert.ok(Math.abs(shock.railWidth - idle.railWidth) < 0.5 && Math.abs(shock.barWidth - idle.barWidth) < 0.5, label + 'reduced motion: dimmed but not scaled');
        assert.equal(await hit(page, '#game .tabs > button[data-tab="hunt"]'), true, label + 'a stepped-back key can still be tapped');
        await park(page, 7.5);
        await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-back'));
        await page.waitForFunction(() => +getComputedStyle(document.querySelector('#lobby .side-rail')).opacity === 1, null, {timeout: 5000});
        const after = await measure();
        assert.deepEqual(after.classes, ['lobby-live'], label + 'after returnAt the class is removed');
        if (reducedMotion === 'no-preference') {
          await page.waitForFunction(w => document.querySelector('#lobby .side-rail').getBoundingClientRect().width === w, idle.railWidth, {timeout: 5000});
          // Boundaries come from the manifest timeline: shockAt 5 (in), returnAt 7.35 (out).
          await park(page, 5.0); await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'));
          await park(page, 7.34); assert.ok((await bodyClasses(page)).includes('lobby-shock-back'), label + 'still back just before returnAt');
          await park(page, 7.4); await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-back'));
        }
        if (vp.name === 'iphone-393x852' && reducedMotion === 'no-preference') {
          // Free run on the video's own clock: the class follows every presented frame across a whole loop.
          await page.evaluate(() => {
            const v = document.querySelector('.lobby-stage video'); window.samples = [];
            const f = (_n, meta) => { samples.push([meta.mediaTime, document.body.classList.contains('lobby-shock-back')]); v.requestVideoFrameCallback(f); };
            v.requestVideoFrameCallback(f); v.currentTime = 0; v.play();
          });
          await page.waitForFunction(() => { let top = false; for (const [t] of window.samples) { if (t > 7.4) top = true; else if (top && t < 1) return true; } return false; }, null, {timeout: 40000});
          const samples = await page.evaluate(() => window.samples);
          const wrong = samples.filter(([t, on]) => (t >= 5.1 && t < 7.3 && !on) || ((t < 4.95 || t >= 7.4) && on));
          assert.deepEqual(wrong, [], label + `class matches the video clock on all ${samples.length} frames of a loop`);
          assert.ok(samples.some(([t, on]) => on && t > 5 && t < 7.35) && samples.some(([t, on]) => !on && t < 4.9), label + 'the loop passed both phases');
          // A click on the stage plays the shock segment at once, and the UI steps back with it.
          await page.evaluate(() => { const v = document.querySelector('.lobby-stage video'); v.pause(); v.currentTime = 1.0; });
          await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-back'));
          await page.mouse.click(vp.width / 2, vp.height / 2);
          await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'), null, {timeout: 10000});
        }
        await context.close();
      }

      // ---- NPC showcases do not step back (only the seven sins have the shock segment contract) -------------------------------
      {
        const {context, page, login} = await session(vp);
        await login();
        await choose(page, '女武神');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video.valkyrie-film')?.currentTime > 5.5, null, {timeout: 20000});
        const npc = await page.evaluate(() => ({t: document.querySelector('.lobby-stage video').currentTime, classes: [...document.body.classList].filter(c => c.startsWith('lobby-'))}));
        assert.ok(npc.t >= 5.5 && npc.t < 7.35, label + 'Valkyrie is inside its own shock segment');
        assert.deepEqual(npc.classes, ['lobby-live'], label + 'an NPC shock segment does not push the UI back');
        await context.close();
      }

      // ---- damaged manifest: the list is the NPCs only, the stage stays empty, nothing stands in --------------------------------
      for (const [name, body] of [['not found', null], ['not JSON', 'oops'], ['no timeline', manifest({timeline: undefined})]]) {
        const {context, page, login} = await session(vp, {manifestBody: body});
        await login();
        await page.locator('.lobby-switch').click();
        await page.locator('.lobby-menu button').first().waitFor();
        assert.deepEqual(await menuLabels(page), ['卡普拉', '五疼遊戲', '女武神', '川普'], label + `manifest ${name}: only the NPCs are offered`);
        assert.deepEqual(await stage(page), {mode: 'npc', children: 0, media: 0}, label + `manifest ${name}: empty stage, no poster, no stand-in`);
        await page.evaluate(([key]) => localStorage.setItem(key, JSON.stringify({mode: 'npc', sin: 'pride'})), [KEY]);
        await login();
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.deepEqual(await stage(page), {mode: 'npc', children: 0, media: 0}, label + `manifest ${name}: a pinned sin gives an empty stage, not another film`);
        await context.close();
      }
    }
    assert.deepEqual(errors, [], 'no page errors');
  } finally { fixture.server.close(); await browser.close(); }
}
