// G8L-211 the portable storage and shop in the real page (index.html and its modules, real Chromium, synthetic server): opened from 道具, everything a trade needs, and every way
// out ends on 道具 with the hunt untouched. `transform(pathname, text)` changes a served file in memory (mutations).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {portableWorld, received, real407, fullRows, CID, AID} from './portable-service-data.mjs';
import {portableBig} from './portable-live-check.mjs';
import {createServiceSnapshots} from '../../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import {portablePayload, portableWindow} from '../../ops/ro-stack/persistent-agent/portable-window.mjs';
import {projectMerchantCategory} from '../../ops/ro-stack/merchant-category-projection.mjs';
import {getRoAssetPublicSnapshot, resolveItemAsset} from '../../ops/ro-stack/ro-asset-resolver.mjs';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const read = file => fs.readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8');

export async function runPortableChecks({transform = (_p, text) => text, shotDir = null, paged = true, viewport = {width: 390, height: 844}} = {}) {
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  const w = portableWorld({paged}), sent = [], posts = [], errors = [], browser = await chromium.launch(), out = {};
  const snapshots = createServiceSnapshots({relay: {onEvent() {}, position: () => ({epoch: 'e1'})}}); let asked = {};
  const mirror = () => { const bag = w.state(); Object.assign(fixture.state, {hunting: true, map: 'prt_fild08', zeny: w.zeny, gen: w.generation, rev: w.revision, inventory: bag.inventory.map(({inventoryGeneration, ...row}) => row)}); };
  try {
    mirror(); await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const context = await browser.newContext({viewport, isMobile: viewport.width < 600, hasTouch: true}), page = await context.newPage(); page.setDefaultTimeout(8000);
    const json = (route, body, status = 200) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
    await context.route('**/api/ro-assets', route => json(route, getRoAssetPublicSnapshot()));
    await context.route(/\/(portable-(service|session)|service-(back|shell)|merchant-frozen-ui|qty-stepper|kafra-surface|bag-tidy|trade-(list|queue)|liquid-glass)\.(mjs|css)/, async route => {
      const response = await route.fetch(); await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())}); });
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { const url = new URL(request.url()); sent.push(`${request.method()} ${url.pathname}`); });
    await context.route('**/api/portable?*', route => {
      const params = new URL(route.request().url()).searchParams, kind = params.get('kind'), window = portableWindow(snapshots.latest(CID, kind), {charId: CID, accountId: AID, page: Number(params.get('page') ?? 0), view: snapshots.view(CID, kind)});
      if (params.get('bag') === String(window.inventoryGeneration)) delete window.inventory;
      for (const item of window.inventory ?? []) item.name = resolveItemAsset(item.itemId)?.name; for (const item of window.storage ?? []) item.name = resolveItemAsset(item.itemId)?.name;
      return json(route, params.get('kind') === 'KAFRA' ? window : projectMerchantCategory(window, {accountId: AID, sessionScope: 's', params, resolveMetadata: resolveItemAsset}));
    });
    await context.route('**/ownership/commands', async route => {
      const {action, commandId, ...rest} = route.request().postDataJSON(), kindOf = rest.operation === 'SELL' ? 'MERCHANT' : 'KAFRA', payload = portablePayload(action, rest, {body: snapshots.latest(CID, kindOf), view: snapshots.view(CID, kindOf)}); posts.push({action, payload}); asked = {page: payload?.storId ?? 0, bag: payload?.bag !== false};
      assert.ok(!payload?.moved, 'the rows are the ones the page read');
      if (!payload || !/^portable_/.test(action)) return json(route, {error: 'invalid_payload', admission: 'refused'}, 422);
      const kind = payload.serviceKind ?? (['BUY', 'SELL'].includes(payload.operation) ? 'MERCHANT' : 'KAFRA'), done = action === 'portable_open' ? {} : w.transact(payload); mirror();
      await json(route, {command: {commandId, charId: CID, action, ...(done.reason ? {status: 'REJECTED', reasonCode: done.reason} : {status: 'CONFIRMED', reasonCode: 'OK', receipt: done.receipt ?? null, resultingRevision: w.revision})}});
      if (!done.reason) setTimeout(() => { snapshots.accept({type: 'svcsnap', cid: CID, epoch: 'e1', serviceKind: kind, sid: posts.length, body: received(w.body(kind, asked))}); void page.evaluate(detail => window.dispatchEvent(new CustomEvent('native:service', {detail})), {type: 'service', cid: CID, serviceKind: kind, sid: posts.length}).catch(() => {}); }, 60);
    });
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`); await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor(); await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9 && window.openPortableService);
    const bar = tab => page.evaluate(id => document.querySelector(`#game .tabs > button[data-tab="${id}"]`).click(), tab), shot = async name => { if (shotDir) { await page.waitForTimeout(500); await page.screenshot({path: path.join(shotDir, `${name}.png`)}); } };
    await bar('inventory'); await page.waitForFunction(() => lastState?.inventory?.length === 5).catch(async () => { throw Error('the bag did not come: ' + await page.evaluate(() => JSON.stringify([lastState?.inventory, lastState?.character?.map]))); });
    const mark = sent.length;
    const open = async kind => { await page.evaluate(k => window.openPortableService(k), kind); await page.locator('.svc-quiet').waitFor(); await page.waitForFunction(() => document.querySelectorAll('.svc-quiet .trade-row, .svc-quiet .town-service-trade-row').length > 0); };
    const hit = async (selector, text = null) => { // what a finger would touch there
      const target = page.locator(`.svc-quiet ${selector}`).filter({visible: true, ...(text ? {hasText: text} : {})}).first(); await target.waitFor();
      const box = await target.boundingBox(), covered = await target.evaluate((node, [x, y]) => { const top = document.elementFromPoint(x, y); return node.contains(top) || top?.contains(node) ? null : top?.id || top?.className || 'nothing'; }, [box.x + box.width / 2, box.y + box.height / 2]);
      assert.equal(covered, null, `${selector} ${text ?? ''} is covered by ${covered}`); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
    const away = async (why, page0 = 'inventory') => { await page.waitForFunction(() => !document.querySelector('.svc-quiet, .service-entry-host'), null, {timeout: 3000}).catch(() => { throw Error(`${why}: the window is still there`); });
      assert.equal(await page.evaluate(() => document.querySelector('.panel.active')?.id), page0, `${why}: back where it was opened`);
      await page.waitForFunction(() => !history.state?.service, null, {timeout: 3000}).catch(() => { throw Error(`${why}: its history entry is left`); }); };
    const main = verb => page.waitForFunction(v => [...document.querySelectorAll('.svc-quiet .trade-keys .lg-key')].some(b => b.getClientRects().length && b.textContent.includes(v) && !b.disabled), verb);

    // 倉庫: store two kinds and a sword at once, take some out of the second storage.
    await open('KAFRA');
    out.board = await page.evaluate(() => { const r = document.querySelector('.svc-quiet .svc-board').getBoundingClientRect(), menu = Math.min(...['#game > .tabs', '#walletBar'].map(q => document.querySelector(q).getBoundingClientRect().top).filter(top => top > innerHeight / 2)) /* the wallet strip stands above the menu */, list = [...document.querySelectorAll('.svc-quiet .trade-rows')].find(n => n.clientHeight); return {top: Math.round(r.top), gap: Math.round(menu - r.bottom), list: list.clientHeight, wide: document.documentElement.scrollWidth - innerWidth}; });
    assert.ok(out.board.list >= 220 && (viewport.width >= 900 || out.board.gap >= 0 && out.board.gap <= 12) && out.board.wide <= 0, `the board fits: ${JSON.stringify(out.board)}`);
    assert.equal(await page.locator('.svc-quiet .portable-hint').textContent(), '掛機中拿出來的道具可能會被自動賣掉或存回，要留在身上請上鎖。');
    assert.equal(await page.locator('.svc-quiet .trade-row').filter({visible: true}).count(), 4, 'what is worn is not offered'); await shot('portable-store');
    assert.notEqual(await page.evaluate(() => { const r = document.querySelector('#chatDockToggle').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#chatDockToggle')?.id; }), 'chatDockToggle', 'the chat key is not on the board');
    for (const id of [909, 1201]) await hit('.trade-hit >> nth=' + await page.evaluate(name => [...document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-hit')].findIndex(b => b.getAttribute('aria-label') === name), resolveItemAsset(id).name));
    // A kill in the middle: the ticks stay, the new stack comes by itself.
    w.loot({inventoryIndex: 9, itemId: 938, amount: 3}); mirror(); await page.waitForFunction(() => [...document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-row')].length === 5);
    assert.equal(await page.locator('.svc-quiet .trade-hit[aria-pressed="true"]').count(), 2, 'the ticks survive a kill');
    await hit('.trade-keys .lg-key'); await main('完成').catch(async () => { throw Error(`the deposit did not end: ${await page.locator('.svc-quiet').innerText()}`); });
    assert.deepEqual(posts.at(-1).payload.inputs.map(line => [line.inventoryIndex, line.itemId, line.quantity, line.itemIdentity?.uniqueId]).sort(), [[3, 909, 40, undefined], [4, 1201, 1, '71']]);
    await shot('portable-stored');
    await hit('.svc-seg button', '取出'); await shot('portable-take'); const taking = page.locator('.svc-quiet .trade-list:not([hidden]) .trade-row');
    assert.deepEqual(await page.locator('.svc-quiet .kafra-pages button').allTextContents(), ['主倉・4/600', '擴充倉 1・1/600']); assert.equal(await taking.count(), 4, 'one storage at a time');
    await hit('.kafra-pages button', '擴充倉 1'); await page.waitForFunction(() => document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-row').length === 1); assert.equal(await page.locator('.svc-quiet .trade-list:not([hidden]) .trade-tabs small').first().textContent(), '1', 'the counts are this storage\'s');
    await shot('portable-take-second'); assert.deepEqual(posts.at(-1).payload, paged ? {serviceKind: 'KAFRA', storId: 1, bag: false} : posts.at(-1).payload); await hit('.trade-list:not([hidden]) .trade-hit >> nth=0'); await hit('.trade-list:not([hidden]) .trade-keys .lg-key'); await main('完成');
    assert.deepEqual([posts.at(-1).payload.operation, posts.at(-1).payload.storId], ['WITHDRAW', 1]); const before = posts.length;
    await hit('.trade-keys .lg-key'); await away('完成'); assert.equal(posts.length, before);

    // 商店: a typed amount outlives a kill, buy, then sell two kinds.
    await open('MERCHANT'); await shot('portable-buy');
    const row = page.locator('.svc-quiet .town-service-trade-row').first(), amount = row.locator('.qty-number'); for (let i = 0; i < 3; i++) await hit('.town-service-trade-row .qty-more'); await amount.click(); await row.locator('input').fill('3'); await page.locator('.svc-quiet h2').click();
    w.loot({inventoryIndex: 12, itemId: 914, amount: 5}); mirror(); await page.waitForFunction(() => lastState.inventory.some(r => r.inventoryIndex === 12)); await page.waitForTimeout(2600);
    assert.equal(await amount.textContent(), '3', 'the amount typed stays after a kill'); await hit('.town-service-foot .primary'); await page.waitForFunction(() => document.querySelector('.svc-quiet').dataset.state === 'CONFIRMED');
    assert.deepEqual(posts.at(-1).payload, {operation: 'BUY', itemId: 501, quantity: 3});
    // A potion, and two swords of another group: one command where Native takes several, else one after another.
    const from = posts.length, plus = page.locator('.svc-quiet .town-service-trade-row .qty-more'); await plus.first().click(); await page.locator('.svc-quiet [data-category="weapons"]').click(); const sword = page.locator('.svc-quiet [data-item-id="1201"] .qty-more'); await sword.click(); await sword.click(); await hit('.town-service-foot .primary'); await page.waitForFunction(() => /買好了 3 件，花了 150 Zeny/.test(document.querySelector('#merchantStatus').textContent));
    const swords = [{itemId: 1201, quantity: 1}, {itemId: 1201, quantity: 1}], bought = [{itemId: 501, quantity: 1}, ...swords]; assert.deepEqual(posts.slice(from).map(p => p.payload), paged ? [{operation: 'BUY', inputs: bought}] : bought.map(line => ({operation: 'BUY', ...line})));
    await hit('.svc-seg button', '販賣'); await shot('portable-sell'); await hit('.trade-tabs button', '全部');
    await page.evaluate(() => { for (const b of document.querySelectorAll('.svc-quiet .trade-list .trade-hit[aria-pressed="false"]')) if (b.closest('.trade-row').textContent.includes('Z')) b.click(); });
    await hit('.trade-keys .lg-key'); await page.waitForTimeout(100); if (await page.locator('.svc-quiet .trade-confirm').count()) await hit('.trade-confirm .lg-key');
    await main('完成'); assert.equal(posts.at(-1).payload.operation, 'SELL'); assert.ok(posts.at(-1).payload.inputs.some(line => line.inventoryIndex === 12), 'the stack that came since is sold too'); await shot('portable-sold');
    await hit('.svc-x'); await away('×');
    // What the server lets nobody store cannot be ticked; a kind it refuses all the same is named at the end and the rest are stored.
    w.loot({inventoryIndex: 30, itemId: 602, amount: 1}); w.loot({inventoryIndex: 31, itemId: 909, amount: 5, full: true}); w.loot({inventoryIndex: 32, itemId: 938, amount: 2}); mirror(); await open('KAFRA');
    const wing = page.locator('.svc-quiet .trade-list:not([hidden]) .trade-row', {hasText: resolveItemAsset(602).name}); await wing.waitFor(); assert.match(await wing.innerText(), /不能存倉/); assert.ok(await wing.locator('.trade-hit').isDisabled());
    await hit('.trade-list:not([hidden]) .trade-bar button', '全選'); await shot('portable-no-storage'); await hit('.trade-list:not([hidden]) .trade-keys .lg-key'); await main('完成');
    assert.ok(posts.every(p => !p.payload.inputs?.some(line => line.itemId === 602)), '全選 leaves it out'); assert.ok(!w.bag.some(row => row.inventoryIndex === 32) && w.bag.some(row => row.inventoryIndex === 31), 'the rest are stored');
    assert.ok((await page.locator('.svc-quiet .trade-list:not([hidden]) .trade-note').innerText()).includes(`沒存進去：「${resolveItemAsset(909).name}」`)); await shot('portable-skipped'); await hit('.svc-x'); await away('× after a skip');
    // The other ways out.
    await open('KAFRA'); await page.evaluate(() => history.back()); await away('上一頁');
    await open('KAFRA'); await bar('hunt'); await page.waitForFunction(() => !document.querySelector('.svc-quiet')); assert.equal(await page.evaluate(() => document.querySelector('.panel.active')?.id), 'hunt'); await bar('inventory');
    await open('KAFRA'); await open('MERCHANT'); assert.equal(await page.locator('.svc').count(), 1, 'one window at a time'); await hit('.svc-x'); await away('× after a second one');
    // 整理背包 on the World Tree home (user, 12/25): its keys open the same two windows there. Nobody travels, the hunt goes on, and × is back on the home.
    await bar('quests'); const tidy = nth => page.locator('.world-tree-tidy button').nth(nth), able = on => page.evaluate(value => { lastState.derived = {...lastState.derived, portableService: value}; }, on), why = page.locator('.world-tree-tidy-why');
    const pressed = async (nth, what) => { await able(true); const at = sent.length, was = posts.length; await tidy(nth).click(); await page.locator('.svc-quiet').waitFor(); await page.waitForFunction(() => document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-row').length > 0); await page.waitForTimeout(300);
      assert.deepEqual(posts.slice(was).map(p => p.action), ['portable_open'], `${what}: no travel, no stop`); assert.deepEqual(sent.slice(at).filter(line => !line.startsWith('GET ')).map(line => line.replace(/.*\//, '')), ['commands'], `${what}: nothing else is sent`); };
    const chosen = () => page.locator('.svc-quiet .trade-list:not([hidden]) .trade-row').evaluateAll(all => all.filter(n => n.querySelector('.trade-hit').getAttribute('aria-pressed') === 'true').map(n => n.querySelector('.trade-hit').getAttribute('aria-label')));
    w.bag = w.bag.filter(row => row.itemId === 501 || row.itemId === 1201 || row.itemId === 2301); w.loot({inventoryIndex: 40, itemId: 501, amount: 2}); mirror(); await page.waitForFunction(() => lastState.inventory.some(r => r.inventoryIndex === 40) && !lastState.inventory.some(r => r.itemId === 914)); await pressed(0, '賣雜物 without any');
    assert.equal(await page.locator('.svc-quiet [data-view="sell"]').getAttribute('aria-selected'), 'true', 'opens on 販賣'); assert.deepEqual(await chosen(), []); await hit('.svc-x'); await away('賣雜物 ×', 'quests');
    w.loot({inventoryIndex: 41, itemId: 914, amount: 6}); w.loot({inventoryIndex: 42, itemId: 914, amount: 4, fv: 1}); mirror(); await page.waitForFunction(() => lastState.inventory.some(r => r.inventoryIndex === 42)); await pressed(0, '賣雜物'); assert.deepEqual([await chosen(), await page.locator('.svc-quiet .trade-list:not([hidden]) .trade-row').count()], [[resolveItemAsset(914).name], 2], 'junk is ticked, a starred one is not'); await shot('tidy-sell'); await hit('.svc-x'); await away('賣雜物 ×', 'quests');
    await pressed(1, '存進倉庫'); assert.match(await page.locator('.svc-quiet .trade-list:not([hidden]) .trade-keys').innerText(), /存入/); await shot('tidy-store'); await hit('.svc-x'); await away('存進倉庫 ×', 'quests');
    for (const [on, text] of [[false, /目前沒有開放/], [undefined, /還在讀取/]]) { await able(on); const at = sent.length; await tidy(0).click(); assert.match(await why.innerText(), text); await page.waitForTimeout(300); assert.equal(await page.locator('.svc').count(), 0); assert.deepEqual(sent.slice(at).filter(line => !line.startsWith('GET ')), [], 'the reason, not a flight'); }
    assert.equal(await page.evaluate(() => document.querySelector('.panel.active')?.id), 'quests'); await bar('inventory');
    // Nothing but the two commands, no film, no travel, one read per content.
    assert.deepEqual([...new Set(posts.map(p => p.action))].sort(), ['portable_open', 'portable_transact']); assert.ok(posts.every(p => p.payload));
    const since = sent.slice(mark); assert.deepEqual(since.filter(line => !line.includes('/rainbow-bridge/') /* the page's own idle preload after login */ && /\.(mp4|webm|mp3|ogg|wav)$|service_entry|\/api\/(kafra|merchant)$/.test(line)), [], 'no film, no music, no World Tree window');
    out.reads = since.filter(line => line === 'GET /api/portable').length; assert.ok(out.reads <= posts.length * 2, `${out.reads} reads for ${posts.length} commands`); out.posts = posts.length;
    // The release's own check with a big character, against a big one: 407 slots, a second storage, 100 pieces stored, taken and sold in one command each. A small one fails it.
    if (paged) {
      const swords = fullRows(100, 'inventoryIndex', 1201); for (const row of swords) row.identity = {...row.identity, bound: 0, equipSwitch: 0, expireTime: 0};
      await assert.rejects(portableBig(page), /too small to prove anything/); w.bag.splice(0, Infinity, ...swords); w.storage.splice(0, Infinity, ...real407().storage); w.revision += 1; w.generation += 1; mirror();
      await page.waitForFunction(() => lastState.inventory.length === 100); out.big = await portableBig(page, {lookMs: 4000, tradeMs: 8000, trade: true, sell: [1201]});
      assert.deepEqual([out.big.pages[0][1], out.big.trades.map(t => t.moved)], [407, [100, 100, 100]]);
    }
    assert.deepEqual(errors, []); return out;
  } finally { await browser.close(); fixture.server.closeAllConnections?.(); await new Promise(resolve => fixture.server.close(resolve)); }
}
