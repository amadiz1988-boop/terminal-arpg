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
import {ensureFilm, installLobbyAssets, manifest, IDS, NAMES, WEDNESDAY, SUNDAY, MONDAY, CUTOUT_PATH, dayOf} from './lobby-film-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright'), sharp = require('sharp');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
// Independent sources: the task statement (DESIGN 3 P2-C, DECISIONS 2026-10-29 "大廳＋全站介面改版" and "七大罪破框").
const KEY = 'ghost-island.lobby-showcase.v1';
// User 11/02: beauty / party / guardians / Kafra roots; categories below guardians, films inside their category folders.
// This fixture has only the sin manifest: unavailable beauty / party / culture films stay absent (fail closed), not stand-ins.
const GUARDIANS = '守護神（即將開放）';
const MENU = ['隨機', GUARDIANS, '卡普拉'];
const GUARDIAN_MENU = ['七大罪'];
const GUARDIAN_MENU_WITH_OTHERS = ['七大罪', '五疼遊戲', '女武神', '川普'];
// Film labels from data: Kafra's second-layer ids (kafra-themes-manifest.json) and the valkyries' third-layer codes (valkyrie-film.mjs).
const KAFRA_IDS = JSON.parse(read('ops/ro-stack/dashboard/kafra-themes-manifest.json')).themes.find(t => t.kind === 'film').films.map(f => f.id);
const KAFRA_VERSIONS = KAFRA_IDS.map(id => 'kafra:' + id);
const VALKYRIE_IDS = ['v1', 'v2', 'v3', 'v4', 'v5'];
const BAD_VALUES = ['{bad', 'null', '[]', '""', '{"mode":"npc"}', '{"mode":"npc","sin":5}', '{"mode":"character","sin":"pride"}', '{"mode":"npc","sin":""}', '{"mode":"npc","sin":"rotate","off":"x"}'];
export const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];

// Centre and size of the magenta stand-in character in a screenshot (the film and the cutout both draw it in #ff00ff; while the
// cutout fades in out of the flash it is magenta blended into the page, still far redder and bluer than green).
export async function magenta(png) {
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] - data[i + 1] > 60 && data[i + 2] - data[i + 1] > 60) { const p = i / info.channels; n++; sx += p % info.width; sy += Math.floor(p / info.width); }
  }
  return {n, x: sx / n, y: sy / n};
}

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
    // Inject only into the guardians builder, never into LOBBY_LIST (whose old final-sins anchor no longer exists).
    const GUARDIAN_GROUPS = "const groups = await listGroups([{id: 'sins'}, {id: 'cultures'}], options);";
    const withGroups = (text, groups) => {
      assert.equal(text.split(GUARDIAN_GROUPS).length - 1, 1, 'exactly one guardians child-list injection anchor');
      return text.replace(GUARDIAN_GROUPS, () => "const groups = await listGroups([{id: 'sins'}, {id: 'cultures'}, " + groups.map(id => `{id: '${id}'}`).join(', ') + '], options);');
    };
    const session = async (vp, {manifestBody, cutoutPath, initScript, reducedMotion = 'no-preference', now = WEDNESDAY, extraGroups = []} = {}) => {
      const context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile, reducedMotion});
      await context.route(/\/(index\.html)?$|\/(lobby-stage\.(mjs|css)|film-stage\.mjs|lobby-npc-registry\.mjs)(\?.*)?$/, async route => {
        const pathname = new URL(route.request().url()).pathname;
        const response = await route.fetch();
        const text = await response.text();
        await route.fulfill({response, body: transform(pathname, extraGroups.length && pathname.endsWith('lobby-npc-registry.mjs') ? withGroups(text, extraGroups) : text)});
      });
      await installLobbyAssets(context, media, {...(manifestBody === undefined ? {} : {manifestBody}), ...(cutoutPath === undefined ? {} : {cutoutPath})});
      // Keep these legacy weekday/cutout scenarios independent of private NPC assets and the layout's Draconia default.
      await context.route('**/api/auction/assets/npcs/*', route => route.fulfill({status: 404, body: ''}));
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
    // The flyout (展示 key -> panel -> 清單 list). Every helper opens only what is closed, so the checks do not depend on the previous state.
    const openFlyout = async page => { if (await page.locator('.lobby-flyout').isHidden()) await page.locator('.lobby-show').click(); };
    const modeButton = async (page, mode) => { await openFlyout(page); return page.locator('.lobby-modes [data-lobby-mode-btn="' + mode + '"]'); };
    const openList = async page => {
      await openFlyout(page);
      if (await page.locator('.lobby-list').isHidden()) await page.locator('.lobby-modes [data-lobby-mode-btn="npc"]').click();
      await page.locator('.lobby-list .lobby-item').first().waitFor();
      for (let depth = 0; depth < 3 && await page.locator('[data-lobby-back]').count(); depth++) await page.locator('[data-lobby-back]').click();
      assert.equal(await page.locator('[data-lobby-back]').count(), 0, '返回 reaches the root within the three-layer list');
      await page.locator('.lobby-random').waitFor();
    };
    const labels = page => page.locator('.lobby-list .lobby-item .lobby-item-label').allTextContents();
    const item = (page, label) => page.locator('.lobby-list .lobby-item', {has: page.locator('.lobby-item-label', {hasText: new RegExp('^' + label + '$')})});
    const firstLayer = async page => { await openList(page); return labels(page); };
    const enterGuardians = async page => { await openList(page); await item(page, GUARDIANS).click(); await page.locator('[data-lobby-back]').waitFor(); return labels(page); };
    const enterGroup = async (page, group) => { if (group === '卡普拉') await openList(page); else await enterGuardians(page); await item(page, group).click(); await page.locator('[data-lobby-back]').waitFor(); return labels(page); };
    // pin = the player's way: 展示 -> 清單 -> category folder (under guardians except Kafra) -> version, even for a singleton.
    const pin = async (page, group, version) => { if (group === '隨機') { await openList(page); await item(page, group).click(); } else { await enterGroup(page, group); await item(page, version).click(); } };
    const poolRings = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.lobby-list .lobby-check')].map(r => [r.dataset.check ?? r.dataset.checkGroup, r.dataset.state])));
    const saved = async page => JSON.parse(await stored(page));
    const bodyClasses = page => page.evaluate(() => [...document.body.classList].filter(c => c.startsWith('lobby-')).sort());
    // Park the (paused) lobby video at time t on a presented frame. Every wait is bounded so a stuck player fails loudly.
    const park = (page, t) => page.evaluate(time => (async () => {
      const v = document.querySelector('.lobby-stage video'), within = (what, wait) => Promise.race([wait, new Promise((_r, rej) => setTimeout(() => rej(new Error('stuck waiting for ' + what + ' at t=' + time)), 15000))]);
      v.pause();
      const seeked = new Promise(r => v.addEventListener('seeked', r, {once: true})), frame = new Promise(r => { const on = (_now, meta) => Math.abs(meta.mediaTime - time) < 0.1 ? r() : v.requestVideoFrameCallback(on); v.requestVideoFrameCallback(on); }); // the frame of THIS time, not a stale one in flight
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
    // How the video itself is framed (its box, object-fit/position, any transform): the cutout must change none of it.
    const framing = page => page.evaluate(() => { const v = document.querySelector('.lobby-stage video'), recede = v.classList.contains('lobby-film-recede'); v.classList.remove('lobby-film-recede'); // depth separation scales the film on purpose: judged on its own below
      const r = v.getBoundingClientRect(), c = getComputedStyle(v), out = {box: [r.x, r.y, r.width, r.height].map(n => +n.toFixed(2)), fit: c.objectFit, position: v.style.objectPosition, transform: c.transform, scale: c.scale};
      if (recede) v.classList.add('lobby-film-recede'); return out; });
    let framedWithCutout = null;
    const CHROME = ['#game .tabs > button[data-tab="hunt"]', '#chatDockToggle', RAIL + ' .side-rail-item', TOP + ' #topBarMore', '.lobby-show'];

    // F2-b / r3d-7: the installed PWA's 0px inset and a 5px browser inset have the same approved top edge.
    // Fill the real third-layer character scroller on a short portrait viewport; the short root list never reaches
    // max-height. Larger top insets move its top down and must consume exactly that much scroll space, not move its
    // bottom down too. Compare physical list edges, not CSS text or a copy of the product's height formula.
    {
      const vp = {name: 'pwa-list-393x400', width: 393, height: 400, mobile: true, insets: {top: 0, bottom: 34, left: 0, right: 0}};
      const {context, page, login} = await session(vp);
      try {
        await login(); await showing(page, 'envy'); await park(page, 2.0);
        await enterGroup(page, '七大罪');
        const cdp = await context.newCDPSession(page);
        let bottom;
        for (const inset of [5, 0, 24, 59]) {
          await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {...vp.insets, top: inset}});
          const geometry = await page.locator('.lobby-list').evaluate(e => {
            const r = e.getBoundingClientRect();
            return {top: r.top, bottom: r.bottom, height: r.height, scrolls: e.scrollHeight > e.clientHeight};
          });
          assert.ok(geometry.scrolls, `PWA inset ${inset}: the seven-sin list fills and scrolls within its height budget`);
          bottom ??= geometry.bottom;
          assert.equal(geometry.bottom, bottom, `PWA list keeps the same bottom edge at inset ${inset}: the top edge and scroll budget agree`);
          const last = page.locator('.lobby-list .lobby-item').last();
          await last.scrollIntoViewIfNeeded();
          assert.ok(await last.evaluate(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), `PWA inset ${inset}: the last sin remains hit-testable after scrolling`);
          console.log('PWA-LIST', JSON.stringify({inset, ...geometry}));
        }
      } finally { await context.close(); }
    }

    for (const vp of viewports) {
      const label = `${vp.name}: `;
      // ---- P3 breakout: the pride cutout is over the UI from the hit frame to returnAt, on the video's character pixel for pixel ----
      {
        const {context, page, login} = await session(vp, {now: MONDAY});
        const pngs = [];
        page.on('request', r => { if (/shock-cutout|missing/.test(r.url())) pngs.push(r.url()); });
        await login();
        await showing(page, 'pride');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video').readyState >= 2);
        await page.locator('.lobby-eye').click(); // chrome out of the way: only the film and the cutout are left to compare
        await page.addStyleTag({content: '.lobby-film-recede { scale: none !important; filter: none !important; } .lobby-cutout { filter: none !important; }'}); // geometry only; depth separation has its own block
        const cutout = () => page.evaluate(() => { const e = document.querySelector('.lobby-cutout'); return e && {shown: getComputedStyle(e).display !== 'none', opacity: +getComputedStyle(e).opacity, parent: e.parentElement.tagName}; });
        const shot = async hide => { // hide: the layer taken out of the picture ('film' or 'cutout')
          const set = h => page.evaluate(h => { document.querySelector('.lobby-stage').style.visibility = h === 'film' ? 'hidden' : ''; document.querySelector('.lobby-cutout').style.visibility = h === 'cutout' ? 'hidden' : ''; }, h);
          await set(hide); const png = await page.screenshot(); await set('');
          return magenta(png);
        };
        for (const [t, want] of [[2.0, false], [5.0, false], [5.3, true], [5.5, true], [6.0, true], [7.0, true], [7.34, true], [7.4, false]]) {
          await park(page, t);
          const c = await cutout();
          assert.ok(c, label + 'the pride film (layout shockCutout) mounts a cutout');
          assert.equal(c.shown, want, label + `cutout ${want ? 'shown' : 'hidden'} at t=${t} (hit 5.18, returnAt 7.35)`);
          assert.equal(c.parent, 'BODY', label + 'the cutout lives outside the stage, whose stacking context would trap it under the UI');
          if (!want) continue;
          if (t === 6.0) framedWithCutout = await framing(page);
          const film = await shot('cutout'), over = await shot('film');
          assert.ok(film.n > 200 && over.n > 200, label + `both layers draw the character at t=${t} (${film.n}/${over.n} px)`);
          assert.ok(Math.hypot(film.x - over.x, film.y - over.y) <= 2.5, label + `t=${t}: cutout centre within 2.5 px of the video's (video ${film.x.toFixed(1)},${film.y.toFixed(1)} cutout ${over.x.toFixed(1)},${over.y.toFixed(1)})`);
          assert.ok(Math.abs(over.n / film.n - 1) < (c.opacity > 0.99 ? 0.03 : 0.06), label + `t=${t}: cutout size matches the video's character (${over.n} vs ${film.n} px)`);
          // (the bound is looser while the cutout is still fading in out of the flash: its edge pixels blend into the page)
        }
        // Above the whole UI: a stand-in as high as the bottom bar (z 20) under the character is still covered. The cutout takes no taps.
        await park(page, 6.0);
        const top = await page.evaluate(() => {
          const e = document.querySelector('.lobby-cutout'), r = e.getBoundingClientRect(), x = r.left + r.width * 0.7, y = r.top + r.height * 0.45;
          const under = Object.assign(document.createElement('div'), {id: 'standInUnder'});
          under.style.cssText = `position:fixed;z-index:20;left:${x - 40}px;top:${y - 40}px;width:80px;height:80px;background:#fff`; document.body.append(under);
          const taps = getComputedStyle(e).pointerEvents, hitNormal = document.elementFromPoint(x, y)?.id;
          e.style.pointerEvents = 'auto'; const hitCutout = document.elementFromPoint(x, y) === e; e.style.pointerEvents = ''; under.remove();
          return {taps, hitNormal, hitCutout};
        });
        assert.equal(top.hitCutout, true, label + 'the cutout is above a z-index 20 element (the bottom bar level)');
        assert.equal(top.taps, 'none', label + 'the cutout takes no taps: the buttons behind it stay usable');
        assert.equal(top.hitNormal, 'standInUnder', label + 'a tap goes to the element under the cutout');
        assert.equal(new Set(pngs).size, 1, label + 'one cutout request per mount');
        // Leaving the lobby takes the cutout with it.
        await page.evaluate(() => document.querySelector('#game .tabs [data-tab="hunt"]').click());
        await page.locator('#hunt.active').waitFor();
        assert.equal(await page.locator('.lobby-cutout').count(), 0, label + 'on another tab the cutout is gone');
        await context.close();
      }
      // No requestVideoFrameCallback: no cutout at all (not even requested); the film and the UI step-back are as before.
      // A sin without shockCutout, a malformed one and one that fails to load: no cutout, the film still plays.
      for (const [name, init, cutoutPath, now, id, loadFails] of [
        ['no requestVideoFrameCallback', 'HTMLVideoElement.prototype.requestVideoFrameCallback = undefined;', undefined, MONDAY, 'pride', false],
        ['a sin without shockCutout', '', null, WEDNESDAY, 'envy', false],
        ['a pride layout entry without shockCutout', '', null, MONDAY, 'pride', false],
        ['a malformed shockCutout', '', '../' + CUTOUT_PATH, MONDAY, 'pride', false],
        ['a cutout that fails to load', '', 'frames/missing-cutout.png', MONDAY, 'pride', true],
      ]) {
        const {context, page, login} = await session(vp, {now, cutoutPath, initScript: init || undefined});
        const requested = [];
        page.on('request', r => { if (/shock-cutout|missing/.test(r.url())) requested.push(r.url()); });
        const seen = loadFails ? page.waitForRequest(/missing/) : null;
        await login();
        await showing(page, id);
        await page.evaluate(() => { document.querySelector('.lobby-stage video').currentTime = 6.0; });
        await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'), null, {timeout: 10000});
        if (loadFails) await seen; // the 404 arrives, then the failed image drops itself
        await page.waitForFunction(() => !document.querySelector('.lobby-cutout'), null, {timeout: 10000}).catch(() => {}); // asserted next
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.equal(await page.locator('.lobby-cutout').count(), 0, label + `${name}: no cutout in the page`);
        assert.equal(requested.length, loadFails ? 1 : 0, label + `${name}: ${loadFails ? 'asked for the cutout once' : 'never asked for a cutout'}`);
        assert.equal((await film(page)).id, id, label + `${name}: the film is still there`);
        await context.close();
      }

      // ---- every sin: a cutout over the shock segment, depth separation with it (film steps back, cutout stays), none after the return ----
      for (const id of IDS) {
        const {context, page, login} = await session(vp, {now: dayOf(id)});
        await login();
        await showing(page, id);
        await page.waitForFunction(() => document.querySelector('.lobby-stage video').readyState >= 2);
        const look = () => page.evaluate(() => { const v = document.querySelector('.lobby-stage video'), c = document.querySelector('.lobby-cutout'), vs = getComputedStyle(v);
          return {cutout: c && {shown: getComputedStyle(c).display !== 'none', src: new URL(c.src).pathname, scale: getComputedStyle(c).scale, shadow: getComputedStyle(c).filter},
            recede: v.classList.contains('lobby-film-recede'), scale: vs.scale, filter: vs.filter, k: v.style.getPropertyValue('--breakout-k')}; });
        const want = new RegExp('^/api/auction/assets/frames/' + id + '-shock-cutout[A-Za-z0-9_-]*\\.png$');
        await park(page, 2.0);
        let l = await look();
        assert.ok(l.cutout && !l.cutout.shown, label + id + ': the cutout is mounted and hidden in the idle');
        assert.ok(want.test(l.cutout.src), label + id + ': the cutout is its own frames/' + id + '-shock-cutout* file (' + l.cutout.src + ')');
        assert.ok(!l.recede && l.scale === 'none' && l.filter === 'none', label + id + ': idle: the film is not set back');
        await park(page, 6.0);
        l = await look();
        assert.equal(l.cutout.shown, true, label + id + ': the cutout is up at t=6.0');
        assert.equal(l.recede, true, label + id + ': the film steps back behind its cutout');
        assert.equal(+l.scale, 0.97, label + id + ': set back to --breakout-recede-scale (0.97)');
        assert.equal(l.filter, 'brightness(0.8)', label + id + ': darkened to --breakout-recede-brightness (0.8), never blurred');
        assert.ok(/drop-shadow/.test(l.cutout.shadow), label + id + ': the cutout has its soft shadow');
        assert.equal(l.cutout.scale, 'none', label + id + ': the cutout is not scaled down with the film');
        await park(page, 5.24); l = await look();
        assert.ok(l.recede && +l.k > 0 && +l.k < 1, label + id + ': 60 ms after the hit the step-back is on its way (k=' + l.k + ')');
        await park(page, 7.2); l = await look();
        assert.ok(l.recede && +l.k > 0 && +l.k < 1, label + id + ': 150 ms before the return the film is coming back (k=' + l.k + ')');
        await park(page, 7.4); l = await look();
        assert.ok(!l.cutout.shown && !l.recede && l.scale === 'none' && l.filter === 'none' && l.k === '', label + id + ': after the return the film is as before and the cutout is gone');
        await context.close();
      }
      // No cutout, no depth separation: a sin whose layout has none is not set back.
      {
        const {context, page, login} = await session(vp, {now: dayOf('envy'), cutoutPath: null});
        await login();
        await showing(page, 'envy');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video').readyState >= 2);
        await park(page, 6.0);
        assert.deepEqual(await page.evaluate(() => { const v = document.querySelector('.lobby-stage video'); return [v.classList.contains('lobby-film-recede'), getComputedStyle(v).scale, getComputedStyle(v).filter]; }), [false, 'none', 'none'], label + 'a sin without a cutout is not set back');
        await context.close();
      }

      // The cutout lays over the page without touching the cover frame: the video is framed exactly as when there is no cutout.
      {
        const {context, page, login} = await session(vp, {now: MONDAY, cutoutPath: null});
        await login();
        await showing(page, 'pride');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video').readyState >= 2);
        await park(page, 6.0);
        assert.equal(await page.locator('.lobby-cutout').count(), 0, label + 'no cutout in the page for the comparison');
        assert.deepEqual(framedWithCutout, await framing(page), label + 'the video is framed the same with and without the cutout (the cutout never changes the cover scale or position)');
        await context.close();
      }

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

        // 展示 key -> panel (清單, 我的角色, 背景) -> 清單 -> first layer; the pre-r3c 今日輪替 row is gone, nothing chosen = the weekday default (above).
        assert.ok(await page.locator('.lobby-flyout').isHidden(), label + 'the flyout is folded at rest');
        assert.equal(await page.locator('.lobby-show').getAttribute('aria-expanded'), 'false');
        await page.locator('.lobby-show').click();
        assert.equal(await page.locator('.lobby-show').getAttribute('aria-expanded'), 'true', label + '展示 opens the flyout');
        assert.deepEqual(await page.locator('.lobby-modes button').allTextContents(), ['清單', '我的角色', '背景'], label + 'panel: 清單, 我的角色, 背景 in a row');
        await page.locator('.lobby-show').click();
        assert.ok(await page.locator('.lobby-flyout').isHidden(), label + '展示 again folds it');
        await openFlyout(page); await page.mouse.click(vp.width / 2, vp.height / 2);
        assert.ok(await page.locator('.lobby-flyout').isHidden(), label + 'a tap outside folds it');
        assert.deepEqual(await firstLayer(page), MENU, label + 'first layer: 隨機, guardians and Kafra (beauty / party have no films in this fixture)');
        assert.deepEqual(await enterGuardians(page), GUARDIAN_MENU, label + 'guardians second layer: 七大罪; no Kafra, unlisted legacy groups or unavailable cultures');
        assert.deepEqual(await enterGroup(page, '七大罪'), NAMES, label + '七大罪 third layer: the seven sins by weekday');
        const thumbs = await page.locator('.lobby-list .lobby-thumb').evaluateAll(imgs => imgs.map(i => ({loading: i.loading, w: i.getAttribute('width'), h: i.getAttribute('height'), boxW: i.offsetWidth, boxH: i.offsetHeight, src: i.getAttribute('src')})));
        assert.deepEqual(thumbs, manifest().sins.map(sin => ({loading: 'lazy', w: '44', h: '28', boxW: 44, boxH: 28, src: '/api/auction/assets/' + sin.poster})), label + 'thumbnails: lazy, width/height attributes and a fixed 44x28 box (no jump when the poster arrives), the manifest poster of each sin');
        await page.locator('[data-lobby-back]').click();
        assert.deepEqual(await labels(page), GUARDIAN_MENU, label + '返回 from characters goes back one level to guardian categories');
        await page.locator('[data-lobby-back]').click();
        assert.deepEqual(await labels(page), MENU, label + '返回 again goes back to the first layer');
        await pin(page, '七大罪', '憤怒');
        await showing(page, 'wrath');
        assert.deepEqual(await saved(page), {mode: 'npc', sin: 'wrath'}, label + 'pin is stored (no empty off list)');
        assert.ok(await page.locator('.lobby-flyout').isHidden(), label + 'the flyout folds after a choice');
        await openList(page);
        assert.equal(await item(page, GUARDIANS).getAttribute('aria-current'), 'true', label + 'the root of the current film is marked');
        assert.match(await item(page, GUARDIANS).textContent(), /目前在這群/);
        await enterGuardians(page);
        assert.equal(await item(page, '七大罪').getAttribute('aria-current'), 'true', label + 'the category of the current film is marked');
        assert.match(await item(page, '七大罪').textContent(), /目前在這群/);
        await enterGroup(page, '七大罪');
        assert.equal(await item(page, '憤怒').getAttribute('aria-current'), 'true', label + 'the current character is marked on the third layer');
        assert.match(await item(page, '憤怒').textContent(), /目前/);

        await context.clock.setFixedTime(new Date(SUNDAY));
        await login();
        await showing(page, 'wrath');
        assert.equal((await film(page)).id, 'wrath', label + 'pinned film survives a reload and another weekday');
        await pin(page, '隨機');
        assert.deepEqual(await saved(page), {mode: 'npc', sin: 'random'}, label + '隨機 is stored');

        await (await modeButton(page, 'background')).click();
        await page.waitForFunction(() => !document.querySelector('.lobby-stage video'));
        assert.deepEqual(await stage(page), {mode: 'background', children: 0, media: 0}, label + 'background mode: empty stage');
        assert.equal((await saved(page)).mode, 'background');
        await login();
        assert.deepEqual(await stage(page), {mode: 'background', children: 0, media: 0}, label + 'background mode is remembered');
        await (await modeButton(page, 'npc')).click();
        await page.waitForFunction(() => document.querySelector('.lobby-stage video'));

        // 我的角色 is announced grey: no mode change, no storage write, no request, no panel.
        const character = await modeButton(page, 'character');
        assert.equal(await character.getAttribute('aria-disabled'), 'true', label + '我的角色 button is announced only (aria-disabled), not dimmed');
        const before = {stored: await stored(page), requests: requests.length, stage: await stage(page)};
        await character.click({force: true}); // Playwright treats aria-disabled as not enabled
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.match(await page.locator('.lobby-hint').textContent(), /我的角色.*即將開放/, label + 'the button only announces 即將開放');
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
        await pin(page, '七大罪', '憤怒');
        await showing(page, 'wrath');
        assert.equal((await film(page)).id, 'wrath', label + 'a storage that throws on read and write still lets the player switch for this page');
        await context.close();
      }

      // ---- 隨機 and the check rings: the pool, "at least one stays", memory across a reload, a new roll on every visit ----------------
      {
        const {context, page, login} = await session(vp);
        await login();
        await showing(page, 'envy');
        await openList(page);
        assert.deepEqual(Object.values(await poolRings(page)).filter(state => state !== 'all'), [], label + 'by default every group is fully checked');
        assert.deepEqual(Object.keys(await poolRings(page)), ['guardians', 'kafra'], label + 'the root rings cover guardian and Kafra versions independently');
        // Preserve the seven-sin-only random / last-candidate oracle by explicitly excluding the newly listed Kafra versions.
        await page.locator('.lobby-list [data-check-group="kafra"]').click();
        assert.equal((await poolRings(page)).kafra, 'none', label + 'Kafra is explicitly excluded, not silently missing from the new pool');
        assert.deepEqual((await saved(page)).off, KAFRA_VERSIONS, label + 'Kafra version ids are the explicit exclusions');
        await page.locator('.lobby-list [data-check-group="kafra"]').click();
        assert.equal((await saved(page)).off, undefined, label + 'nothing unchecked, no exclusion list stored');
        await page.locator('.lobby-list [data-check-group="kafra"]').click();
        await enterGuardians(page);
        assert.deepEqual(Object.keys(await poolRings(page)), ['sins'], label + 'guardian category rings retain their compatible group ids without Kafra');
        // one sin unchecked -> its ring is empty and the group ring is half; checking it again -> full; then unchecked again for the rest of this scenario
        await item(page, '七大罪').click(); await page.locator('[data-lobby-back]').waitFor();
        await page.locator('.lobby-list [data-check="gluttony"]').click();
        assert.equal((await poolRings(page)).gluttony, 'none', label + 'an unchecked version has an empty ring');
        await page.locator('[data-lobby-back]').click();
        assert.equal((await poolRings(page)).sins, 'some', label + 'a partly checked group shows a half ring');
        await item(page, '七大罪').click();
        await page.locator('.lobby-list [data-check="gluttony"]').click();
        await page.locator('[data-lobby-back]').click();
        assert.equal((await poolRings(page)).sins, 'all');
        assert.deepEqual((await saved(page)).off, KAFRA_VERSIONS, label + 'rechecking the sin leaves only the explicit Kafra exclusions');
        // the group ring: with Kafra explicitly excluded, unchecking the fully checked sins would empty the pool, so it is refused
        await page.locator('.lobby-list [data-check-group="sins"]').click();
        assert.match(await page.locator('.lobby-hint').textContent(), /至少要留一個/, label + 'the group ring cannot empty the pool either');
        assert.equal((await poolRings(page)).sins, 'all');
        await item(page, '七大罪').click(); await page.locator('[data-lobby-back]').waitFor();
        await page.locator('.lobby-list [data-check="gluttony"]').click();
        await page.locator('[data-lobby-back]').click();
        await page.locator('[data-lobby-back]').click(); // guardians -> root, where 隨機 lives
        await page.locator('.lobby-random').click(); // pin 隨機
        assert.equal((await saved(page)).sin, 'random');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video.lobby-film')?.dataset.film);
        const seen = [(await film(page)).id];
        assert.ok(IDS.includes(seen[0]), label + 'random takes a version that is checked (a sin here)');
        // the pool survives a reload and so does 隨機; every later visit to the lobby plays a different film than the visit before
        await login();
        assert.equal((await saved(page)).sin, 'random', label + '隨機 is remembered after a reload');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video.lobby-film')?.dataset.film);
        seen[0] = (await film(page)).id;
        assert.ok(IDS.includes(seen[0]), label + 'after the reload random still plays a checked version');
        await openList(page);
        assert.deepEqual((await saved(page)).off, [...KAFRA_VERSIONS, 'gluttony'], label + 'the explicit Kafra and sin exclusions survive a reload');
        assert.equal((await poolRings(page)).guardians, 'some', label + 'the root keeps its half ring');
        assert.equal((await poolRings(page)).kafra, 'none', label + 'the independent Kafra root stays unchecked after a reload');
        await enterGuardians(page);
        assert.equal((await poolRings(page)).sins, 'some', label + 'and so does the category half ring');
        for (let visit = 0; visit < 4; visit++) {
          await page.evaluate(() => document.querySelector('#game .tabs [data-tab="hunt"]').click());
          await page.locator('#hunt.active').waitFor();
          await page.evaluate(() => document.querySelector('#game .tabs [data-tab="lobby"]').click());
          await page.waitForFunction(prev => { const id = document.querySelector('.lobby-stage video.lobby-film')?.dataset.film; return id && id !== prev; }, seen.at(-1), {timeout: 20000});
          seen.push((await film(page)).id);
        }
        assert.ok(seen.every(id => IDS.includes(id) && id !== 'gluttony'), label + 'every visit plays a checked version, never the unchecked one: ' + seen);
        // the pool shrinks to one sin: every visit plays it, and the last check cannot be removed
        await enterGroup(page, '七大罪');
        for (const id of IDS.filter(id => id !== 'greed' && id !== 'gluttony')) await page.locator('.lobby-list [data-check="' + id + '"]').click();
        const before = await saved(page);
        await page.locator('.lobby-list [data-check="greed"]').click();
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        assert.match(await page.locator('.lobby-hint').textContent(), /至少要留一個/, label + 'unchecking the last version is refused with a notice');
        assert.deepEqual(await saved(page), before, label + 'the refused toggle stored nothing');
        assert.equal((await poolRings(page)).greed, 'all', label + 'the last version stays checked');
        for (let visit = 0; visit < 2; visit++) {
          await page.evaluate(() => document.querySelector('#game .tabs [data-tab="hunt"]').click());
          await page.locator('#hunt.active').waitFor();
          await page.evaluate(() => document.querySelector('#game .tabs [data-tab="lobby"]').click());
          await showing(page, 'greed');
        }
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

        await openList(page);
        assert.equal(await page.locator('.lobby-flyout').isVisible(), true, label + 'the flyout is visibly open before hiding the UI');
        assert.equal(await page.locator('.lobby-list').isVisible(), true, label + 'the list is visibly open before hiding the UI');
        assert.equal(await page.locator('.lobby-show').getAttribute('aria-expanded'), 'true');
        await page.locator('.lobby-eye').click();
        assert.ok((await bodyClasses(page)).includes('lobby-eye-off'), label + 'the eye marks the body');
        assert.equal(await page.evaluate(() => document.querySelector('.lobby-flyout').hidden), true, label + 'closing the eye folds an open flyout');
        assert.equal(await page.locator('.lobby-show').getAttribute('aria-expanded'), 'false', label + 'the hidden UI announces a folded flyout');
        for (const selector of CHROME) assert.equal(await hit(page, selector), false, label + selector + ' is not reachable while the eye is closed');
        assert.equal(await hit(page, '.lobby-eye'), true, label + 'the eye itself stays reachable');
        assert.equal(await page.locator('.lobby-eye').getAttribute('aria-pressed'), 'true', label + 'the eye is pressed (solid icon) while the UI is hidden');
        assert.equal((await film(page)).id, 'envy', label + 'the film keeps playing under a closed eye');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-eye-closed.png`)});
        await page.locator('.lobby-eye').click();
        for (const selector of CHROME) assert.equal(await hit(page, selector), true, label + selector + ' is back after one more click');
        assert.ok(!(await bodyClasses(page)).includes('lobby-eye-off'));
        assert.equal(await page.locator('.lobby-flyout').isVisible(), false, label + 'restoring the UI does not reopen the flyout');
        assert.equal(await page.locator('.lobby-list').isVisible(), false, label + 'restoring the UI does not reopen the list');
        assert.equal(await page.locator('.lobby-show').getAttribute('aria-expanded'), 'false');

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

      // ---- legacy groups explicitly listed under guardians: third-layer labels, singleton folders, the pool ---------------------
      {
        const {context, page, login} = await session(vp, {extraGroups: ['card-alchemist', 'valkyrie', 'merchant']});
        await login();
        assert.deepEqual(await firstLayer(page), MENU, label + 'extra guardian categories do not leak into the first layer');
        assert.deepEqual(await enterGuardians(page), GUARDIAN_MENU_WITH_OTHERS, label + 'a session listing the legacy groups keeps them under guardians');
        assert.deepEqual(await enterGroup(page, '卡普拉'), KAFRA_IDS, label + 'Kafra second layer: one row per film, labelled with the manifest id');
        assert.deepEqual(await enterGroup(page, '女武神'), VALKYRIE_IDS, label + 'Valkyrie third layer: one row per film, labelled with its code');
        const before = await stored(page);
        assert.deepEqual(await enterGroup(page, '五疼遊戲'), ['五疼遊戲'], label + 'a single-version category still opens its character folder');
        assert.equal(await page.locator('[data-lobby-back]').count(), 1, label + 'a singleton folder has 返回');
        assert.equal(await stored(page), before, label + 'opening a singleton folder does not pin or save its character');
        await item(page, '五疼遊戲').click();
        assert.deepEqual(await saved(page), {mode: 'npc', sin: 'card-alchemist'}, label + 'only tapping the singleton character pins its compatible version id');
        assert.ok(await page.locator('.lobby-flyout').isHidden(), label + 'choosing the singleton character folds the flyout');
        await openList(page);
        await page.locator('.lobby-list [data-check-group="kafra"]').click();
        assert.equal((await poolRings(page)).kafra, 'none', label + 'a group ring unchecks the whole group');
        await enterGuardians(page);
        for (const group of ['card-alchemist', 'valkyrie', 'merchant']) await page.locator('.lobby-list [data-check-group="' + group + '"]').click();
        assert.equal((await saved(page)).off.length, KAFRA_IDS.length + 1 + VALKYRIE_IDS.length + 1, label + 'the unchecked versions are stored as an exclusion list');
        await page.locator('[data-lobby-back]').click();
        assert.equal((await poolRings(page)).guardians, 'some', label + 'descendant exclusions make the guardian root half checked');
        await page.locator('.lobby-list [data-check-group="guardians"]').click();
        assert.equal((await poolRings(page)).guardians, 'all', label + 'checking guardians restores every descendant version');
        assert.deepEqual((await saved(page)).off, KAFRA_VERSIONS, label + 'restoring every guardian leaves the independent Kafra exclusions');
        await page.locator('.lobby-list [data-check-group="kafra"]').click();
        assert.equal((await poolRings(page)).kafra, 'all', label + 'checking Kafra separately restores its versions');
        assert.equal((await saved(page)).off, undefined, label + 'restoring guardians and Kafra removes the exclusion list');
        await context.close();
      }
      // a stored choice that points at a showcase that is not listed reads as nothing chosen (the weekday sin)
      {
        const {context, page, login} = await session(vp, {initScript: `localStorage.setItem(${JSON.stringify(KEY)}, JSON.stringify({mode: 'npc', sin: 'valkyrie:v1'}))`});
        await login();
        await showing(page, 'envy');
        assert.equal((await film(page)).id, 'envy', label + 'a stored valkyrie (no longer listed) plays the weekday default');
        await context.close();
      }
      // ---- NPC showcases do not step back (only the seven sins have the shock segment contract) -------------------------------
      {
        const {context, page, login} = await session(vp, {extraGroups: ['valkyrie']});
        await login();
        await pin(page, '女武神', 'v1');
        await page.waitForFunction(() => document.querySelector('.lobby-stage video.valkyrie-film')?.currentTime > 5.5, null, {timeout: 20000});
        const npc = await page.evaluate(() => ({t: document.querySelector('.lobby-stage video').currentTime, classes: [...document.body.classList].filter(c => c.startsWith('lobby-'))}));
        assert.ok(npc.t >= 5.5 && npc.t < 7.35, label + 'Valkyrie is inside its own shock segment');
        assert.deepEqual(npc.classes, ['lobby-live'], label + 'an NPC shock segment does not push the UI back');
        await context.close();
      }

      // ---- damaged manifest: the list is the NPCs only, the stage stays empty, nothing stands in --------------------------------
      for (const {name, body} of [{name: 'not found', body: null}, {name: 'not JSON', body: 'oops'}, {name: 'no timeline', body: manifest({timeline: undefined})}]) {
        const {context, page, login} = await session(vp, {manifestBody: body});
        await login();
        assert.deepEqual(await firstLayer(page), ['隨機', '卡普拉'], label + `manifest ${name}: Kafra remains independently available at the root`);
        assert.equal(await item(page, GUARDIANS).count(), 0, label + `manifest ${name}: no guardian root without an available category`);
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
