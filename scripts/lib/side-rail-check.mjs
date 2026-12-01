// G8L-211 P1-D behaviour checks, shared by test-side-rail-browser.mjs and test-side-rail-mutations.mjs.
// Real index.html/app.js in a real Chromium against the synthetic fixture server; real login (character select -> enter).
// Positions are judged with getBoundingClientRect and elementFromPoint only, never by reading CSS or source text.
// `transform(pathname, text)` lets the mutation test change a served file in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {auctionAssetHtml} from '../../ops/ro-stack/auction-media.mjs';
import {HANG_CEILING_MS} from './hang-ceiling.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
const dashboard = path.join(repo, 'ops/ro-stack/dashboard');
const CONTENT_TYPE = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8'};
// Independent source: DECISIONS 2026-10-29 "大廳＋全站介面改版" (right-side icons only in the lobby; 排行榜 switches to its
// page, 拍賣場／組隊 only announce 即將開放) and "追加 P1-H" (地圖情報 moved to the 掛機 toolbar, so the rail has three) and DESIGN 6.4 (right edge max(4px, inset), 44px tap area,
// between the top bar and the bottom bar, scrolls vertically when it does not fit).
// r3c (user 10/30): the rail is 拍賣場, 組隊, 排行榜 in this order, drawn exactly like the bottom bar's keys (no panel, no key plate, the same
// colour/shadow/size, an outline icon that turns solid while pressed) and every entry is equally bright: 即將開放 is only the notice on tap.
const RAIL = ['拍賣場', '組隊', '排行榜'];
export const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  {name: 'phone-landscape-740x230', width: 740, height: 230, mobile: true, insets: {top: 0, bottom: 21, left: 47, right: 47}, short: true},
  // F2-d: portrait PWA, no top inset but a real 5px top margin. Saturate the rail's scroll budget so an extra 5px
  // from env-only max-height physically enters the required 8px clearance above the bottom keys (DESIGN 6.4).
  {name: 'pwa-393x300', width: 393, height: 300, mobile: true, insets: {top: 0, bottom: 34, left: 0, right: 0}, short: true},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];

export async function runSideRailChecks({transform = (_p, text) => text, shotDir = null, viewports = VIEWPORTS} = {}) {
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch();
  try {
    for (const vp of viewports) {
      const fixture = createFixture({realPage, services: []});
      let context;
      try {
        await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
        context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
        await context.route(/\/(index\.html)?$|\/(side-rail\.(mjs|css)|lobby-stage\.(mjs|css)|mobile-nav\.(js|css))(\?.*)?$/, async route => {
          const pathname = new URL(route.request().url()).pathname;
          // Answered from the same bytes the fixture would serve, with no HTTP hop: route.fetch() reuses a keep-alive socket
          // that the fixture server may be closing (idle timeout), and fails that one request with ECONNRESET (G8L-211).
          const file = pathname === '/' ? 'index.html' : decodeURIComponent(pathname);
          const text = pathname === '/' ? auctionAssetHtml(realPage.index).toString() : fs.readFileSync(path.join(dashboard, file), 'utf8');
          await route.fulfill({status: 200, contentType: CONTENT_TYPE[path.extname(file)], body: transform(pathname, text)});
        });
        const page = await context.newPage();
        // Hang ceiling only (scripts/lib/hang-ceiling.mjs): Playwright's auto-waits (page load, enabled, stable, hit-testable) end on the
        // state they wait for, however slow the host is. A missing element or notice still fails fast: it is asserted in the state the
        // page is in right after the step that must have produced it (`here`, `attached`, the notice read inside the click), not by a
        // clock that a loaded host overruns (8 s did).
        page.setDefaultTimeout(HANG_CEILING_MS);
        const here = async (locator, what) => assert.ok(await locator.count() > 0 && await locator.first().isVisible(), `${vp.name}: ${what} is there`);
        const attached = async (locator, what) => assert.equal(await locator.count(), 1, `${vp.name}: ${what} is there`);
        const origin = `http://127.0.0.1:${fixture.server.address().port}/`;
        const login = async () => {
          await page.goto(origin); // resolves on the load event: the static markup and the module scripts are in
          await attached(page.locator('#selectEnter'), 'the enter button');
          await page.locator('#selectEnter').click(); // waits until it is visible and enabled (the character list arrives over the network)
          await page.locator('#game:not(.hidden)').waitFor();
          if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
        };
        // Everything about the rail as a player sees it: which items are on screen, where, and whether a tap reaches them.
        const probe = () => page.evaluate(() => {
          const box = e => { const r = e.getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height}; };
          const shown = e => !!e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getClientRects().length > 0;
          const look = b => { const cs = getComputedStyle(b), icon = b.querySelector('svg.ui-ico'), part = sel => icon?.querySelector(sel);
            return {color: cs.color, filter: cs.filter, plate: cs.backgroundColor + '|' + cs.backdropFilter + '|' + cs.boxShadow + '|' + cs.borderTopWidth, labelShadow: getComputedStyle(b.querySelector('.nav-lbl')).textShadow, labelSize: getComputedStyle(b.querySelector('.nav-lbl')).fontSize, iconSize: icon ? icon.getBoundingClientRect().width : 0,
              pair: !!icon && !!part('.ico-r') && !!part('.ico-f') && part('.ico-r').innerHTML !== part('.ico-f').innerHTML, outline: part('.ico-r') ? getComputedStyle(part('.ico-r')).display : null, solid: part('.ico-f') ? getComputedStyle(part('.ico-f')).display : null, fill: part('.ico-f') ? getComputedStyle(part('.ico-f')).fill : null}; };
          const hits = e => { const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && e.contains(t); };
          const bar = document.querySelector('#game .tabs'), rail = document.querySelector('.side-rail');
          const items = rail ? [...rail.querySelectorAll('button')].map(b => ({name: b.textContent.trim(), shown: shown(b), hit: shown(b) && hits(b),
            ariaDisabled: b.getAttribute('aria-disabled'), opacity: Number(getComputedStyle(b).opacity), disabledAttr: b.disabled, ...look(b), ...box(b)})) : [];
          return {
            active: [...document.querySelectorAll('.panel')].filter(shown).map(p => p.id),
            activeTab: document.querySelector('.tabs [data-tab].active')?.dataset.tab,
            bar: box(bar), barShown: shown(bar), innerWidth, innerHeight,
            rail: rail && {shown: shown(rail), ...box(rail), scrolls: rail.scrollHeight > rail.clientHeight + 1, plate: getComputedStyle(rail).backgroundColor + '|' + getComputedStyle(rail).backdropFilter + '|' + getComputedStyle(rail).boxShadow + '|' + getComputedStyle(rail).borderTopWidth},
            bottomKey: (() => { const k = document.querySelector('#game .tabs > button[data-tab="equipment"]'); return k && look(k); })(),
            items,
            current: [...document.querySelectorAll('.tabs [aria-current="page"]')].map(b => b.dataset.tab),
            hint: [...document.querySelectorAll('.side-rail-hint,[role="status"]')].filter(shown).map(e => e.textContent.trim()).filter(Boolean),
          };
        });
        const label = `${vp.name}: `;
        const inset = vp.insets ?? {top: 0, bottom: 0, left: 0, right: 0};
        const goLobby = async () => {
          await attached(page.locator('#game .tabs > button[data-tab="lobby"]'), 'the lobby key');
          await page.locator('#game .tabs > button[data-tab="lobby"]').click();
          // The tab handler marks the panel before its first await, so the state is there when the click returns.
          // attached, not visible: once the stage is fixed (P2-C) the panel itself has no box
          await attached(page.locator('#lobby.active'), 'the lobby panel');
        };
        const railButton = name => page.locator('.side-rail button', {hasText: name});
        await login();

        // Lobby: the rail is there with the three entries in order, every one tappable, in the right place.
        let m = await probe();
        assert.deepEqual(m.active, ['lobby'], label + 'login lands in the lobby');
        assert.ok(m.rail?.shown, label + 'the right-side rail is shown in the lobby');
        assert.deepEqual(m.items.map(i => i.name), RAIL, label + 'rail entries in order');
        // On a screen too short for all three, the ones scrolled out of the rail are checked after scrolling (below).
        assert.ok(m.items.slice(0, vp.short ? 1 : 3).every(i => i.shown && i.hit), label + 'every rail entry is hit by a tap at its centre');
        assert.ok(m.items.every(i => i.width >= 44 && i.height >= 44), label + 'every rail entry tap area is at least 44x44');
        assert.ok(m.items.every(i => i.left >= 0 && i.right <= m.innerWidth), label + 'rail entries stay on screen horizontally');
        const edge = m.innerWidth - m.rail.right;
        assert.ok(edge >= Math.max(4, inset.right) - 0.5, label + `rail keeps max(4px, right inset) from the edge (got ${edge})`);
        assert.ok(edge <= Math.max(4, inset.right) + 0.5, label + `rail hugs the right edge (got ${edge})`);
        assert.ok(m.rail.top >= inset.top + 44, label + 'rail starts below the top bar area');
        assert.ok(m.rail.bottom <= (m.bar.top > m.innerHeight / 2 ? m.bar.top : m.innerHeight) - 8 + 0.5, // the bar is a ceiling only where it sits at the bottom (phone layout); from 721px it is a strip under the top bar, see the covered-keys check below
           label + `rail stops 8px above the bottom bar (rail bottom ${m.rail.bottom}, bar top ${m.bar.top})`);
        // Wherever the nav keys are (bottom bar on a phone, a strip under the top bar from 721px), nothing of the rail or the left keys covers one of them.
        const covered = await page.evaluate(() => [...document.querySelectorAll('#game .tabs > button[data-tab]')].filter(b => b.getClientRects().length).map(b => { const r = b.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && b.contains(t) ? null : b.dataset.tab; }).filter(Boolean));
        assert.deepEqual(covered, [], label + 'no nav key is covered by the rail or the lobby keys');
        // A nav strip under the top bar (from 721px) must not even share space with the rail or the left keys.
        const overlap = await page.evaluate(() => { const bar = document.querySelector('#game .tabs').getBoundingClientRect(); if (bar.top > innerHeight / 2) return []; // bar at the bottom: the ceiling check above covers it
          return ['#lobby .side-rail', '.lobby-show', '.lobby-eye'].filter(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return r.left < bar.right && r.right > bar.left && r.top < bar.bottom && r.bottom > bar.top; }); });
        assert.deepEqual(overlap, [], label + 'the rail and the left keys stay clear of the nav strip');
        assert.deepEqual([...m.items].sort((a, b) => a.top - b.top).map(i => i.name), RAIL, label + 'on screen the order is 拍賣場, 組隊, 排行榜 from top to bottom');
        if (vp.short) {
          // Not enough height for three entries: the rail scrolls by itself and the last entry is still reachable.
          assert.ok(m.rail.scrolls, label + 'a short screen makes the rail scroll vertically');
          console.log('SHORT-RAIL', JSON.stringify({viewport: vp.name, railTop: m.rail.top, railBottom: m.rail.bottom, navTop: m.bar.top, clearance: m.bar.top - m.rail.bottom}));
          await railButton('排行榜').scrollIntoViewIfNeeded();
          assert.ok((await probe()).items.at(-1).hit, label + 'the last entry is reachable after scrolling the rail');
          await page.locator('.side-rail').evaluate(r => { r.scrollTop = 0; });
        }
        // Unavailable entries are announced (aria-disabled), not the `disabled` attribute (a tap must still produce the notice), and are NOT dimmed.
        assert.deepEqual(m.items.map(i => i.ariaDisabled), ['true', 'true', null], label + 'only 拍賣場 and 組隊 are marked unavailable');
        assert.deepEqual(m.items.map(i => i.disabledAttr), [false, false, false], label + 'none is the disabled attribute');
        assert.ok(m.items.every(i => i.opacity === 1 && i.filter === 'none'), label + 'every entry is equally bright: no opacity, no grey filter');
        assert.equal(new Set(m.items.map(i => i.color)).size, 1, label + 'one colour for all three entries: ' + m.items.map(i => i.color));
        // The look is the bottom bar's key look (phone), with no plate anywhere: not behind the rail, not behind a key.
        assert.equal(m.rail.plate, 'rgba(0, 0, 0, 0)|none|none|0px', label + 'no panel behind the rail: ' + m.rail.plate);
        assert.deepEqual(m.items.map(i => i.plate), m.items.map(() => 'rgba(0, 0, 0, 0)|none|none|0px'), label + 'no plate behind a key: ' + m.items.map(i => i.plate));
        if (m.innerWidth <= 720) { // the phone layout: the bottom bar is the floating keys; from 721px the page nav is a strip with its own look
          const key = m.bottomKey;
          assert.ok(key, label + 'the bottom bar key to compare with exists');
          for (const i of m.items) assert.deepEqual({color: i.color, shadow: i.labelShadow, label: i.labelSize, icon: i.iconSize}, {color: key.color, shadow: key.labelShadow, label: key.labelSize, icon: key.iconSize}, label + i.name + ': colour, label shadow, label and icon size are the bottom keys\'');
        }
        // r4 lobby-glass: the pair is two different drawings (not one filled in by code); at rest the solid glass silhouette (gradient fill) is shown, the outline is not.
        assert.ok(m.items.every(i => i.pair && i.outline === 'none' && i.solid === 'inline' && i.fill === 'url("#uiGlassSolidA")'), label + 'each icon is a pair of drawings, the glass silhouette shown at rest: ' + m.items.map(i => [i.outline, i.solid, i.fill]));
        {
          await page.locator('.side-rail-item').last().scrollIntoViewIfNeeded(); // a short screen scrolls the rail
          const rect = await page.locator('.side-rail-item').last().boundingBox();
          await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
          await page.mouse.down();
          const pressed = (await probe()).items.at(-1);
          assert.ok(pressed.outline === 'none' && pressed.solid === 'inline' && pressed.fill === 'rgb(255, 255, 255)', label + 'a finger on the key turns its glass silhouette solid white');
          await page.mouse.move(rect.x - 120, rect.y + rect.height / 2); await page.mouse.up(); // released elsewhere: not a tap
          const released = (await probe()).items.at(-1);
          assert.ok(released.outline === 'none' && released.solid === 'inline' && released.fill === 'url("#uiGlassSolidA")', label + 'released, it is the glass silhouette again');
        }
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-lobby.png`)});

        // 拍賣場／組隊: only a 即將開放 notice. No panel opens, the lobby stays, and no request goes to the server.
        for (const name of ['拍賣場', '組隊']) {
          // Requests made while the click is being dispatched. The page keeps loading its own art and config after login,
          // so a network log of the whole window would blame the click for them; this only counts what the click's
          // handlers start (fetch, XHR, beacon, EventSource) between the capture and the last bubble listener.
          await page.evaluate(() => {
            if (!window.__clickNet) {
              window.__clickNet = {open: false, urls: []};
              const note = u => { if (window.__clickNet.open) window.__clickNet.urls.push(String(u)); };
              const f = window.fetch; window.fetch = function (u, ...a) { note(u?.url ?? u); return f.call(this, u, ...a); };
              // Forward with the real XHR instance; capturing the descriptor does not bind the method to its prototype.
              const openDescriptor = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'open');
              const open = (xhr, args) => Reflect.apply(openDescriptor.value, xhr, args);
              XMLHttpRequest.prototype.open = function (mth, u, ...a) { note(u); return open(this, [mth, u, ...a]); };
              const b = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, ...a) => { note(u); return b(u, ...a); };
              const E = window.EventSource; window.EventSource = function (u, ...a) { note(u); return new E(u, ...a); };
              // The notice is read where the tap produced it, not polled for afterwards: it is on screen for 2.4 s only, and a host that
              // stalls the page for longer would miss a notice that was shown.
              const status = () => [...document.querySelectorAll('[role="status"]')].filter(e => getComputedStyle(e).visibility === 'visible' && e.getClientRects().length).map(e => e.textContent);
              addEventListener('click', () => { window.__clickNet.open = true; window.__clickNet.urls = []; window.__clickNet.notice = null; }, true);
              addEventListener('click', () => { window.__clickNet.open = false; window.__clickNet.notice = status(); });
            }
          });
          // aria-disabled makes Playwright refuse the click; force still sends the real mouse click at the entry's centre.
          await attached(railButton(name), name + ' in the rail');
          await railButton(name).click({force: true});
          const {urls: requests, notice} = await page.evaluate(() => window.__clickNet);
          assert.ok(notice?.some(t => t.includes(name + '即將開放')), label + `${name}: tapping it shows the 即將開放 notice (on screen: ${JSON.stringify(notice)})`);
          m = await probe();
          assert.deepEqual(m.active, ['lobby'], label + `${name}: no panel opens`);
          assert.equal(m.activeTab, 'lobby', label + `${name}: the bar still says 大廳`);
          assert.ok(m.rail.shown, label + `${name}: the rail stays`);
          assert.deepEqual(requests, [], label + `${name}: no network request`);
          if (shotDir && name === '拍賣場') await page.screenshot({path: path.join(shotDir, `${vp.name}-lobby-soon.png`)});
          // The notice fades by itself (a 2.4 s CSS animation) and stays hidden once it has: wait for that state.
          await page.waitForFunction(() => ![...document.querySelectorAll('[role="status"]')].some(e => getComputedStyle(e).visibility === 'visible' && e.getClientRects().length && e.textContent.includes('即將開放')));
        }

        // 排行榜: switch to that page, show its original content only, and the rail goes away with the lobby.
        for (const [name, tab] of [['排行榜', 'rankings']]) {
          await goLobby();
          assert.ok((await probe()).rail.shown, label + `${name}: rail is back in the lobby`);
          await attached(railButton(name), name + ' in the rail');
          await railButton(name).click();
          await here(page.locator(`#${tab}.active`), `the ${name} page`); // the tab handler marks the panel before its first await
          m = await probe();
          assert.deepEqual(m.active, [tab], label + `${name}: shows only its own page`);
          assert.ok(!m.rail?.shown, label + `${name}: the rail disappears with the lobby`);
          assert.ok(m.barShown, label + `${name}: the bottom bar stays`);
          // The page was entered through data-tab, so the switcher marks it as the current page.
          assert.deepEqual(m.current, [tab], label + `${name}: its switcher entry is the current page`);
          const rect = {x: vp.width - 24, y: vp.height / 2};
          const stray = await page.evaluate(({x, y}) => !!document.elementFromPoint(x, y)?.closest('.side-rail'), rect);
          assert.ok(!stray, label + `${name}: nothing of the rail is hit on this page`);
          if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-rankings.png`)});
        }

        // Other bar pages never show the rail either, and coming back to the lobby brings it back.
        for (const tab of ['hunt', 'quests', 'equipment', 'inventory']) {
          await attached(page.locator(`#game .tabs > button[data-tab="${tab}"]`), `the ${tab} key`);
          await page.locator(`#game .tabs > button[data-tab="${tab}"]`).click();
          await here(page.locator(`#${tab}.active`), `the ${tab} page`);
          m = await probe();
          assert.ok(!m.rail?.shown, label + `${tab}: no rail`);
        }
        await goLobby();
        assert.ok((await probe()).rail.shown, label + 'rail returns with the lobby');

        // Not remembered: log in again after visiting another page and the lobby (with its rail) is back.
        await page.locator('#game .tabs > button[data-tab="hunt"]').click();
        await login();
        m = await probe();
        assert.deepEqual(m.active, ['lobby'], label + 're-login lands in the lobby');
        assert.ok(m.rail?.shown, label + 're-login shows the rail');
      } finally {
        try { await context?.unrouteAll({behavior: 'wait'}); }
        finally {
          try { await context?.close(); }
          finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
        }
      }
    }
  } finally { await browser.close(); }
}
