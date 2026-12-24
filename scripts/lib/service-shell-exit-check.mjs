// G8L-211 service shell: leaving a World Tree service, shared by test-service-shell-exit-browser.mjs and its mutations.
// Independent source: the user, 12/24 — 「任何服務按 ×，一律原地回世界樹七張卡片」, wherever it was opened from; no reload, no new login, no new
// connection, and the next card opens at once. Real index.html and modules in a real Chromium against the synthetic fixture server.
// Judged by what the player sees and what the page sends. `transform(pathname, text)` changes a served file in memory (mutations).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const read = file => fs.readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8');
export const SERVICES = ['merchant', 'kafra', 'refine', 'card_synthesis', 'job_change', 'gacha', 'auction'];
const HERE = {charId: 9, accountId: 3, consistent: true, available: true, map: 'g8l_hub', revision: 5};
const AUCTION = {...HERE, name: 'fixture', zeny: 100, items: {}, market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: [],
  watchCounts: {market: 0, orders: 0}, attachments: [], mail: [], mailSummary: [{unread: 0, count: 0}], slots: 1, maxSlots: 100, weight: 1, maxWeight: 1000};
const GACHA = {...HERE, onHub: true, native: {revision: 5, wallet: {balance: 9}, admission: {service_gacha_draw: true}, machines: {refine: {available: true, prices: {1: 1, 10: 10}}},
  inventory: [], inventoryGeneration: 1, poolVersion: 'g8l125-pools-v1'}};

export async function runServiceExitChecks({transform = (_p, text) => text, services = SERVICES, shotDir = null} = {}) {
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  const browser = await chromium.launch();
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    fixture.state.map = 'g8l_hub';
    const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}), page = await context.newPage();
    page.setDefaultTimeout(12000);
    const json = body => route => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(body)});
    await context.route('**/api/gacha', json(GACHA)); await context.route('**/api/auction/snapshot*', json(AUCTION));
    await context.route(/\/(service-(entry|back|shell)|gacha-shell|auction-shell|poc\/gacha-v1\/app|poc\/auction-v1\/(app|live-bootstrap))\.m?js(\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())});
    });
    const sent = [], errors = []; let documents = 0, refuse = false;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { sent.push(`${request.method()} ${new URL(request.url()).pathname}`); if (request.isNavigationRequest()) documents++; });
    await context.route('**/ownership/commands', async route => {
      if (!refuse) return route.fallback();
      if (refuse.lost) await route.fetch(); // the server took it, the page never hears so
      await route.fulfill({status: refuse.lost ? 503 : 403, contentType: 'application/json', body: JSON.stringify(refuse)});
    });
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor(); await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
    const tap = selector => page.evaluate(s => { const node = document.querySelector(s); if (!node) throw Error('NO_NODE ' + s); node.click(); }, selector);
    const bar = tab => tap(`#game .tabs > button[data-tab="${tab}"]`), card = service => tap(`.world-tree-portal [data-world-tree-service="${service}"]`);
    const opened = service => page.waitForFunction(id => document.querySelector(`#${id}.active button[aria-label="關閉"]`)?.getClientRects().length > 0
      && !document.querySelector(`#${id} [inert]`), service).catch(() => { throw Error(`${service} did not open`); });
    const cross = service => page.evaluate(id => { // a finger on the X: what is really on top there gets the tap
      const r = document.querySelector(`#${id}.active button[aria-label="關閉"]`).getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2), hit = top?.closest('button');
      if (hit?.getAttribute('aria-label') !== '關閉') throw Error(`X_COVERED ${id} by ${top?.id || top?.className || top?.tagName} at ${Math.round(r.x)},${Math.round(r.y)}`); hit.click(); }, service);
    const atHome = async why => {
      await page.waitForFunction(() => document.querySelector('#quests')?.classList.contains('active'), null, {timeout: 5000}).catch(async () => { throw Error(`${why}: not the World Tree page but ${await page.evaluate(() => [...document.querySelectorAll('.panel.active')].map(p => `${p.id} ${p.dataset.serviceState ?? ''} ${p.innerText.slice(0, 60)}`).join('|'))}`); });
      const seen = await page.evaluate(ids => ({cards: [...document.querySelectorAll('.world-tree-portal > button')].filter(b => b.getClientRects().length && !b.disabled).length,
        panels: [...document.querySelectorAll('.panel')].filter(p => p.getClientRects().length).map(p => p.id),
        left: ids.filter(id => document.querySelector(`#${id} :is(.svc, .town-service-surface, .service-entry-host, video)`)), path: location.pathname + location.search}), SERVICES);
      assert.deepEqual(seen, {cards: 8, panels: ['quests'], left: [], path: '/'}, `${why}: the seven cards and 回世界樹, nothing of the service left`);
    };
    const mark = await page.evaluate(() => (window.exitCheckMark = Math.random()));
    const streams = sent.filter(line => line.endsWith('/api/state-stream')).length, documentsBefore = documents;
    await bar('quests');

    // ×, 上一頁 and the other menu keys, each service; the next card right after the ×.
    for (const service of services) {
      await card(service); await opened(service);
      if (shotDir) await page.screenshot({path: path.join(shotDir, `exit-${service}.png`)});
      await cross(service); await atHome(`${service} ×`);
      await card(service); await opened(service); await page.evaluate(() => history.back()); await atHome(`${service} 上一頁`);
      await card(service); await opened(service); await bar('hunt');
      await page.waitForFunction(() => document.querySelector('#hunt')?.classList.contains('active'));
      assert.equal(await page.evaluate(id => Boolean(document.querySelector(`#${id}.active, #${id} video, #${id} .svc`)), service), false, `${service}: 選單切走 puts it away`);
      await bar('quests'); await atHome(`${service} 切選單再回來`);
    }
    // One after another without a pause: × and the next card in the same moment.
    for (const [i, service] of services.entries()) {
      if (!i) await card(service);
      await opened(service);
      await cross(service); if (services[i + 1]) await card(services[i + 1]);
    }
    await atHome('連續開關');
    // Opened while another page is up (信件、大廳、裝備): × still ends on the World Tree, not on that page.
    for (const from of ['mail', 'lobby', 'equipment'])
      for (const service of services) { await tap(`[data-tab="${from}"]`); await card(service); await opened(service); await cross(service); await atHome(`${service} 從 ${from}`); }
    // The server refuses the entry: the way out is the World Tree too.
    refuse = {error: 'SERVICE_NOT_OPEN', admission: 'refused'};
    for (const service of services.filter(id => id !== 'gacha')) {
      await card(service); await page.locator(`#${service} .service-entry-back`).click(); await atHome(`${service} 開失敗`);
    }
    // No verdict from the server (結果確認中, 逾時): the way out works while it is still being asked, and the same card asks with the same command.
    const asked = []; page.on('request', request => { if (/ownership\/commands$/.test(request.url())) asked.push(request.postDataJSON()?.commandId); });
    if (services.includes('kafra')) {
      refuse = {error: 'UNAVAILABLE', lost: true};
      await card('kafra'); await page.locator('#kafra[data-service-state="CHECKING"] .service-entry-back').click(); await atHome('kafra 結果確認中');
      refuse = false;
      await card('kafra'); await opened('kafra'); await cross('kafra'); await atHome('kafra 確認中離開後再開');
      assert.equal(new Set(asked).size, 1, 'an entry without a verdict is never replaced by a second one');
    }
    refuse = false;
    assert.equal(await page.evaluate(() => window.exitCheckMark), mark, 'the page never reloaded'); assert.equal(documents, documentsBefore, 'no document was requested');
    assert.equal(sent.filter(line => line.endsWith('/api/state-stream')).length, streams, 'the connection was never reopened');
    assert.deepEqual([...new Set(sent.filter(line => line.startsWith('POST') && /teleport|session|login|enter/.test(line)))], [], 'leaving moves no character and logs nobody in');
    assert.deepEqual(errors, [], 'no page error');
    return {streams, services: services.length};
  } finally { await browser.close(); fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
}
