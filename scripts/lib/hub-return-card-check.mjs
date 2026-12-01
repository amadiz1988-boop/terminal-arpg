// G8L-211 P1-H behaviour checks, shared by test-hub-return-card-browser.mjs and test-hub-return-card-mutations.mjs.
// Real index.html/app.js/world-tree-return.mjs in a real Chromium against the synthetic fixture server; real login.
// Judged by what a player sees and what the page sends (requests), never by reading source text.
// `transform(pathname, text)` lets the mutation test change a served file in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
// Independent source: DECISIONS 2026-10-29 "追加 P1-H" and the user's words (10/29): the 4th 掛機 toolbar slot is 地圖情報 and switches
// to that page; 回世界樹 is a World Tree service on the same level as 商人／倉庫 whose press stops the hunt and sends one
// world-map-teleport to g8l_hub; only that card travels, opening the bottom 世界樹 tab does not (READY UI-1); while any teleport
// holds the lock every World Tree entry is disabled (G8L-197 2026-10-14 13:21).
const AWAY = {charId: 9, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, agentMode: 'AUTO_FARM',
  revision: 5, liveStatus: {fresh: true, resident: true, revision: 5, map: 'prt_fild08', x: 100, y: 100, mode: 'AUTO_FARM'}};
const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];

export async function runHubReturnCardChecks({transform = (_p, text) => text, shotDir = null} = {}) {
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch();
  try {
    for (const vp of VIEWPORTS) {
      const fixture = createFixture({realPage, services: []});
      let context;
      try {
        await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
        context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
        await context.route(/(\/|index\.html|world-tree-return\.mjs|world-tree-teleport-lock\.mjs)(\?.*)?$/, async route => {
          const pathname = new URL(route.request().url()).pathname;
          const response = await route.fetch();
          await route.fulfill({response, body: transform(pathname, await response.text())});
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const teleports = [], controllerReads = [];
        let holdTeleport = null, onTeleport = null;
        await context.route('**/api/world-map-teleport', async route => {
          teleports.push({method: route.request().method(), body: route.request().postData()});
          onTeleport?.();
          await new Promise(resolve => { holdTeleport = resolve; });
          // A proven admission refusal (409, admission:'refused', a reason code): the request id is finished and the lock is released.
          await route.fulfill({status: 409, contentType: 'application/json', body: JSON.stringify({admission: 'refused', error: 'WORLD_MAP_BUSY'})});
        });
        await context.route('**/api/ro/agents/*/controller', async route => {
          controllerReads.push(route.request().url());
          await route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(AWAY)});
        });
        const origin = `http://127.0.0.1:${fixture.server.address().port}/`;
        await page.goto(origin);
        await page.locator('#selectEnter').waitFor({state: 'visible'});
        await page.locator('#selectEnter').click();
        await page.locator('#game:not(.hidden)').waitFor();
        if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
        const label = `${vp.name}: `;
        const barTab = tab => page.locator(`#game .tabs > button[data-tab="${tab}"]`);
        const shown = (sel) => page.evaluate(s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; }, sel);
        const activePanels = () => page.evaluate(() => [...document.querySelectorAll('.panel')].filter(p => p.getClientRects().length > 0).map(p => p.id));
        // The page has handled everything the click started: a round trip through the same server after the click.
        const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => fetch('/api/config').then(() => resolve()))));

        // 1. 掛機 toolbar: the 4th slot is 地圖情報; there is no 回世界樹 there; tapping it shows only the 地圖情報 page.
        await barTab('hunt').click();
        await page.locator('#hunt.active').waitFor();
        const slots = await page.evaluate(() => [...document.querySelectorAll('#hunt .hunt-actions button')].map(b => b.textContent.trim()));
        assert.equal(slots.length, 4, label + 'the toolbar keeps four slots');
        assert.equal(slots[3], '地圖情報', label + '4th toolbar slot is 地圖情報');
        assert.ok(!slots.includes('回世界樹'), label + 'no 回世界樹 in the toolbar');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-hunt-toolbar.png`)});
        await page.locator('#hunt .hunt-actions button', {hasText: '地圖情報'}).click();
        await page.locator('#mapInfo.active').waitFor();
        assert.deepEqual(await activePanels(), ['mapInfo'], label + '地圖情報 button shows only the 地圖情報 page');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-mapInfo.png`)});
        await settled();
        assert.equal(teleports.length, 0, label + 'the toolbar button sends no teleport');

        // 2. Bottom 世界樹 tab (the character is away from the World Tree): shows the page, starts nothing.
        await barTab('quests').click();
        await page.locator('#quests.active').waitFor();
        await settled();
        assert.deepEqual(await activePanels(), ['quests'], label + 'the 世界樹 tab shows its own page');
        assert.equal(teleports.length, 0, label + 'opening the 世界樹 tab sends 0 teleport requests');
        assert.equal(controllerReads.length, 0, label + 'opening the 世界樹 tab does not even start a return');
        assert.equal(await shown('.world-tree-travel-overlay'), false, label + 'no travel overlay after opening the tab');

        // 3. The page lists 回世界樹 as a service of the same kind as 商人 and 倉庫, in the first slot.
        const cards = await page.evaluate(() => [...document.querySelectorAll('.world-tree-portal > button')].map(b => {
          const r = b.getBoundingClientRect(), s = getComputedStyle(b);
          return {name: b.querySelector('b')?.textContent.trim(), left: r.left, top: r.top, width: r.width, look: [s.backgroundColor, s.backgroundImage, s.borderTopWidth, s.borderTopColor, s.padding, s.display, s.color].join('|'), icon: !!b.querySelector('.world-tree-service-icon svg'), height: r.height, radius: s.borderRadius, shown: r.height > 0,
            disabled: b.disabled, tab: b.dataset.tab ?? null};
        }));
        cards.sort((x, y) => Math.round(x.top) - Math.round(y.top) || x.left - y.left); // what the player sees first, not DOM order
        const names = cards.map(c => c.name);
        assert.equal(names[0], '回世界樹', label + '回世界樹 is the first World Tree service');
        for (const peer of ['商人', '倉庫']) {
          const a = cards[0], b = cards[names.indexOf(peer)];
          assert.ok(b, label + `${peer} card exists`);
          assert.equal(a.radius, b.radius, label + `回世界樹 has the same card shape as ${peer}`);
          assert.equal(a.look, b.look, label + `回世界樹 is painted like ${peer} (same service card style)`);
          assert.ok(a.icon, label + '回世界樹 has the service icon like the other cards');
          assert.ok(Math.abs(a.width - b.width) < 1, label + `回世界樹 is as wide as ${peer} (same grid column width)`);
          assert.ok(Math.abs(a.height - b.height) < 24, label + `回世界樹 is as tall as ${peer} (a service card, not a toolbar button)`);
        }
        assert.equal(cards[0].tab, null, label + '回世界樹 opens no service page (not a data-tab service)');
        assert.ok(cards.every(c => c.shown && !c.disabled), label + 'every card is usable at rest');
        if (shotDir) { await page.locator('#hubReturnService').scrollIntoViewIfNeeded(); await page.screenshot({path: path.join(shotDir, `${vp.name}-world-tree.png`)}); }

        // 4. While another teleport holds the lock (World Map travel flags #worldMapOverlay aria-busy), the card is disabled like the others.
        const entriesDisabled = () => page.evaluate(() => [...document.querySelectorAll('.world-tree-portal > button')].map(b => b.disabled));
        await page.evaluate(() => document.querySelector('#worldMapOverlay').setAttribute('aria-busy', 'true'));
        await page.waitForFunction(() => document.querySelector('.world-tree-portal > button:nth-child(2)').disabled);
        assert.ok((await entriesDisabled()).every(Boolean), label + 'a held teleport lock disables every World Tree card, 回世界樹 included');
        await page.evaluate(() => document.querySelector('#worldMapOverlay').removeAttribute('aria-busy'));
        await page.waitForFunction(() => !document.querySelector('.world-tree-portal > button:nth-child(2)').disabled);
        assert.ok((await entriesDisabled()).every(d => !d), label + 'releasing the lock enables them again');

        // 5. Pressing the card: one world-map-teleport to g8l_hub; the other cards are locked while it is out; a refusal frees them.
        const sent = new Promise(resolve => { onTeleport = resolve; });
        await page.locator('#hubReturnService').click();
        // Bounded failure only: a press that never sends must fail here instead of waiting for the test timeout.
        await Promise.race([sent, new Promise((_, reject) => setTimeout(() => reject(new Error(label + 'pressing the card sent no teleport request')), 8000).unref())]);
        await page.waitForFunction(() => document.querySelector('#hubReturnService').disabled);
        await page.waitForFunction(() => document.querySelector('.world-tree-portal > button:nth-child(2)').disabled);
        assert.equal(teleports.length, 1, label + 'one press sends exactly one teleport');
        assert.equal(teleports[0].method, 'POST', label + 'teleport is a POST');
        assert.equal(JSON.parse(teleports[0].body).mapId, 'g8l_hub', label + 'teleport goes to g8l_hub');
        assert.ok((await entriesDisabled()).every(Boolean), label + 'every card is locked while the trip is out');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-hub-return-busy.png`)});
        await page.locator('#hubReturnService').click({force: true});
        await settled();
        assert.equal(teleports.length, 1, label + 'pressing again while it is out does not send a second teleport');
        holdTeleport();
        await page.waitForFunction(() => !document.querySelector('#hubReturnService').disabled);
        assert.ok((await entriesDisabled()).every(d => !d), label + 'a refused trip unlocks the cards');
        assert.equal(teleports.length, 1, label + 'a refusal is not retried by itself');
        await page.reload();
        await page.locator('#selectEnter').waitFor({state: 'visible'});
        await page.locator('#selectEnter').click();
        await page.locator('#game:not(.hidden)').waitFor();
        await settled();
        assert.equal(teleports.length, 1, label + 'a reload does not send the trip again');
      } finally {
        try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
        finally {
          try { await context?.close(); }
          finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
        }
      }
    }
  } finally { await browser.close(); }
}
