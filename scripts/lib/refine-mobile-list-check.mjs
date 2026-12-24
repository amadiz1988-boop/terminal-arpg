// G8L-211 UI-3 phone layout checks for the 精煉 page, shared by test-refine-mobile-list-browser.mjs and
// test-refine-mobile-list-mutations.mjs. Real index.html/app.js/service-entry in a real browser against the synthetic
// fixture server: real login, real 世界樹 → 精煉 entry (service_enter command), synthetic /api/refine read model.
// Positions are judged with getBoundingClientRect / elementFromPoint only, never by reading CSS or source text.
// Playwright WebKit on Windows is not iOS Safari: these checks do not replace a look on a real iPhone.
// `transform(pathname, text)` lets the mutation test change a served file in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {refineSnapshot} from '../../ops/ro-stack/dashboard/refine-contract.mjs';
const require = createRequire(import.meta.url), playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
// Independent source: READY「UI-3 精煉頁手機版」(user report 2026-10-28, iPhone portrait): the 可精煉裝備 list was cut
// off; every item must be reachable and the list uses all the room there is. Since the shared service frame (使用者 12/24「統一 UI」)
// the 精煉 key sits under the list, so the list ends at the key and the board ends above the menu (before: at the menu itself).
export const TOLERANCE_PX = 2;
export const KEY_GAP_PX = 12; // list to key: one gap of the frame, no lost room
export const MENU_GAP_PX = 12; // board to the wallet strip above the menu (user 12/25), the same for the seven services (the chat bubble moved above the name plate)
export const ITEM_COUNT = 14; // more rows than any phone can show at once, so the list must scroll
export const FEW_ROWS_VIEWPORT = 'iphone-393x852';
export const MIN_ROWS_PX = 92; // two 46px rows stay in view even on a short screen
export const VIEWPORTS = [
  {name: 'iphone-375x812', width: 375, height: 812, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'iphone-393x852', width: 393, height: 852, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'nosafe-393x852', width: 393, height: 852, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  // 加入主畫面 (COMMON-RULES 10/30): 393x805 web view, no top inset, Home bar 34.
  {name: 'standalone-393x805', width: 393, height: 805, insets: {top: 0, bottom: 34, left: 0, right: 0}, standalone: true},
  // Too short for stage + list: the list keeps its floor and the forge window scrolls.
  {name: 'short-320x480', width: 320, height: 480, insets: {top: 0, bottom: 0, left: 0, right: 0}},
];
const HUB_REFINE = {npcName: 'G8L_HubRefine', targetMap: 'g8l_hub'}; // the fixture's service_enter receipt (LEGACY_NPCS.REFINE)
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function refineBody(state, count) {
  const option = {costType: 0, materialItemId: 1010, materialAmount: 1, zeny: 50, eligible: true, reason: '',
    blessingAllowed: true, blessingItemId: 6635, blessingAmount: 2, blessingEligible: true, blessingReason: '',
    risks: [false, true].map(useBlessing => ({useBlessing, riskKnown: true, mayBreak: false, mayDowngrade: false, riskReason: ''}))};
  const items = Array.from({length: count}, (_, i) => ({inventoryIndex: 100 + i, itemId: 1201 + i, inventoryGeneration: String(state.gen),
    currentRefine: i % 10, identity: {nameid: 1201 + i}, eligible: true, reason: '', options: [{...option}]}));
  const owner = {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: state.rev};
  return refineSnapshot({charId: 9, accountId: 3, maxAgeMs: 60000, services: [HUB_REFINE], state: owner,
    live: {accountId: 3, resident: true, revision: state.rev, zeny: state.zeny, map: 'g8l_hub', ageMs: 0},
    model: {character: {revision: state.rev, inventoryGeneration: state.gen},
      inventory: items.map(i => ({inventoryIndex: i.inventoryIndex, itemId: i.itemId, inventoryGeneration: state.gen, amount: 1, refine: i.currentRefine}))},
    row: {revision: String(state.rev), inventoryGeneration: String(state.gen), ageMs: 0,
      catalog: {schemaVersion: 1, available: true, accountId: 3, charId: 9, revision: String(state.rev), inventoryGeneration: String(state.gen), items}}});
}

// Safe-area insets: Chromium has a real override (CDP). WebKit has none, so the served CSS gets the same px values in place of env().
const cssInsets = insets => text => text.replace(/env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^)]*)?\)/g, (_m, side) => `${insets[side]}px`);

// Opens the real page on a phone viewport and logs in. `enter(id)` walks 世界樹 → that service and waits for its scene.
export async function openPhonePage({browser, engine, vp, transform = (_p, text) => text, cpuRate = 1, items = ITEM_COUNT}) {
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const fixture = createFixture({realPage, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  let context;
  const close = async () => { await context?.close(); await new Promise(resolve => fixture.server.close(resolve)); };
  try {
    context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, ...(engine === 'chromium' ? {isMobile: true} : {}),
      hasTouch: true, userAgent: IPHONE_UA, reducedMotion: 'reduce', serviceWorkers: 'block'});
    if (vp.standalone) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', {get: () => true}));
    const viaCss = engine === 'chromium' ? text => text : cssInsets(vp.insets);
    await context.route(url => url.pathname === '/' || /\.(css|html)$/.test(url.pathname), async route => {
      const pathname = new URL(route.request().url()).pathname;
      const response = await route.fetch();
      await route.fulfill({response, body: viaCss(transform(pathname, await response.text()))});
    });
    await context.route(url => url.pathname === '/api/refine', route => route.fulfill({status: 200, contentType: 'application/json',
      headers: {'cache-control': 'no-store'}, body: JSON.stringify(refineBody(fixture.state, items))}));
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (engine === 'chromium') {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
      if (cpuRate > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate: cpuRate});
    }
    // Not the window's load event: that also waits for every picture and manifest of the lobby, which this layout does not need
    // (one WebKit run sat 30 s in page.goto). The conditions below are the ones the checks depend on.
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, {waitUntil: 'commit'});
    await page.waitForFunction(() => { const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')]; return sheets.length > 0 && sheets.every(link => link.sheet); });
    await page.locator('#selectEnter').waitFor({state: 'visible'});
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
    const enter = async id => {
      await page.locator('#game .tabs > button[data-tab="quests"]').click();
      await page.locator(`.world-tree-portal [data-tab="${id}"]`).click();
      await page.locator(`#${id}.active .service-entry-host .svc`).waitFor();
    };
    return {page, fixture, errors, enter, close};
  } catch (error) { await close(); throw error; }
}

// Everything the player sees of the list against the bottom menu, in CSS px of the visible viewport.
export const measureRefine = page => page.evaluate(() => {
  const box = el => { const r = el.getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height}; };
  const list = document.querySelector('#refine .forge-list-rows'), rows = list, key = document.querySelector('#refine .refine-button');
  const all = [...rows.querySelectorAll('.forge-list-row')], last = all.at(-1);
  // The menu's top edge is the top of its keys: on a phone the bar is a transparent strip and the keys float (mobile-nav.js).
  const keys = [...document.querySelectorAll('#game .tabs > button')].filter(b => b.getClientRects().length);
  const strip = document.getElementById('walletBar').getBoundingClientRect(); // on a phone it stands right above the keys, from 721px it is in the top bar
  const navTop = Math.min(...keys.map(b => b.getBoundingClientRect().top), strip.top > innerHeight / 2 ? strip.top : Infinity);
  const lastBox = last ? box(last) : null;
  // The topmost element at the last row's centre: the row itself (or its content) when the player can really see and tap it.
  const hit = lastBox ? document.elementFromPoint((lastBox.left + lastBox.right) / 2, (lastBox.top + lastBox.bottom) / 2) : null;
  // Where the list really ends on screen: the lowest pixel of its centre column that still shows the list (a clipping
  // window or anything drawn over it ends it earlier than its own box).
  const x = (box(list).left + box(list).right) / 2;
  let visibleBottom = null;
  for (let y = Math.max(0, Math.floor(box(list).top)); y < innerHeight; y += 1) if (list.contains(document.elementFromPoint(x, y + 0.5))) visibleBottom = y + 1;
  return {innerHeight, scrollY, navTop, visibleBottom, list: box(list), rows: box(rows), board: box(document.querySelector('#refine .svc-board')), key: box(key),
    keyHit: key.contains(document.elementFromPoint((box(key).left + box(key).right) / 2, (box(key).top + box(key).bottom) / 2)),
    host: box(document.querySelector('#refine .service-entry-host')), stage: box(document.querySelector('#refine .forge-stage')),
    rowCount: all.length, rowsScrollTop: rows.scrollTop, rowsScrollHeight: rows.scrollHeight, rowsClientHeight: rows.clientHeight,
    last: lastBox, lastHit: Boolean(hit && last && (hit === last || last.contains(hit))),
    gap: visibleBottom === null ? null : box(list).bottom - visibleBottom};
});

// Retrying assertion (the web-first pattern): the late service mount and mobile-nav's follow-up alignment finish on their
// own schedule, so `check` (measure + assert) is repeated once per animation frame until it holds. It has an upper bound:
// after SETTLE_MS the last assertion error fails the test with its own message.
export const SETTLE_MS = 10000;
export async function eventually(page, check, ms = SETTLE_MS) {
  const deadline = Date.now() + ms;
  for (;;) {
    try { return await check(); }
    catch (error) {
      if (Date.now() >= deadline) throw error;
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    }
  }
}

export async function stamp(page, text) {
  await page.evaluate(label => {
    document.querySelector('#shotStamp')?.remove();
    if (!label) return;
    const tag = document.createElement('div'); tag.id = 'shotStamp'; tag.textContent = label;
    tag.style.cssText = 'position:fixed;left:2px;top:2px;z-index:2147483647;font:9px/1.2 monospace;color:#fff;background:rgb(0 0 0 / 70%);padding:1px 3px;pointer-events:none';
    document.body.append(tag);
  }, text);
}

// Nothing cuts or covers the list, it ends right above the key, and the key and the board end above the menu.
function placed(m, where) {
  assert.ok(m.gap !== null && Math.abs(m.gap) <= TOLERANCE_PX, where + `the list is seen down to its own bottom ${m.list.bottom} (seen to ${m.visibleBottom})`);
  const toKey = m.key.top - m.list.bottom, toMenu = m.navTop - m.board.bottom;
  assert.ok(toKey >= 0 && toKey <= KEY_GAP_PX, where + `the list ends right above the key (${toKey}px)`);
  assert.ok(m.keyHit && m.key.bottom <= m.board.bottom, where + 'the key is whole and on top');
  assert.ok(toMenu >= 0 && toMenu <= MENU_GAP_PX, where + `the board ends just above the menu and the wallet strip (${toMenu}px)`);
}

// The behaviour under test, on every phone viewport: the whole list is usable and its last row can be reached.
export async function runRefineMobileListChecks({engine = 'chromium', transform, shotDir = null, label = '', cpuRate = 1, viewports = VIEWPORTS} = {}) {
  const browser = await playwright[engine].launch();
  const results = [];
  try {
    for (const vp of viewports) {
      const session = await openPhonePage({browser, engine, vp, transform, cpuRate});
      try {
        const {page} = session, where = `${engine} ${vp.name}: `;
        const shot = async name => {
          if (!shotDir) return;
          await stamp(page, `${label} ${engine} ${vp.name}`);
          await page.screenshot({path: path.join(shotDir, `${name}-${engine}-${vp.name}.png`)});
          await stamp(page, '');
        };
        await session.enter('refine');
        const open = await eventually(page, async () => {
          const m = await measureRefine(page);
          assert.equal(m.rowCount, ITEM_COUNT, where + 'every refinable item has a row');
          placed(m, where);
          assert.ok(m.rowsScrollHeight > m.rowsClientHeight + 1, where + `the rows scroll inside the list (${m.rowsScrollHeight} in ${m.rowsClientHeight})`);
          assert.ok(m.rowsClientHeight >= MIN_ROWS_PX, where + `at least two rows fit in the list (${m.rowsClientHeight}px)`);
          return m;
        });
        await shot('refine');
        // The player brings the last row into view. scrollIntoView moves whatever has to move; the checks below say what may.
        await page.locator('#refine .forge-list-row').last().evaluate(row => row.scrollIntoView({block: 'nearest'}));
        const end = await eventually(page, async () => {
          const m = await measureRefine(page);
          assert.equal(m.scrollY, open.scrollY, where + 'reaching the last row does not scroll the page');
          placed(m, where);
          assert.ok(m.last.bottom <= m.list.bottom + TOLERANCE_PX && m.last.top >= m.list.top, where + `last row ${m.last.top}-${m.last.bottom} is inside the list ${m.list.top}-${m.list.bottom}`);
          assert.ok(m.lastHit, where + 'last row is the topmost element at its centre (visible and tappable)');
          return m;
        });
        await shot('refine-end');
        results.push({engine, viewport: vp.name, open, end});
        await page.locator('#refine .forge-list-row').last().click();
        assert.equal(await page.locator('#refine .forge-list-row').last().evaluate(n => n.classList.contains('selected')), true, where + 'last row can be chosen');
        assert.deepEqual(session.errors, [], where + 'no page errors');
      } finally { await session.close(); }
    }
    // Two items only: the list still reaches the menu (it takes the remaining height, it is not sized by its rows).
    for (const vp of viewports.filter(v => v.name === FEW_ROWS_VIEWPORT)) {
      const session = await openPhonePage({browser, engine, vp, transform, cpuRate, items: 2});
      try {
        const where = `${engine} ${vp.name} two items: `;
        await session.enter('refine');
        const few = await eventually(session.page, async () => {
          const m = await measureRefine(session.page);
          assert.equal(m.rowCount, 2, where + 'both items have a row');
          placed(m, where + 'a short list: ');
          assert.ok(m.lastHit, where + 'last row is visible and tappable');
          return m;
        });
        results.push({engine, viewport: vp.name + '-two-items', open: few, end: few});
        assert.deepEqual(session.errors, [], where + 'no page errors');
      } finally { await session.close(); }
    }
  } finally { await browser.close(); }
  return results;
}
