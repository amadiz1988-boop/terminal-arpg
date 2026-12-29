// G8L-211 service-fixes: four things of the service pages that must stay true in the shared frame (service-shell.mjs, trade-list.mjs), on the real page at iPhone size,
// Chromium and WebKit: 1 a refused storage trade can be read  2 a ticked row is marked  3 no program word on 精煉  4 confirm keys are 44 px and nothing covers them.
// Synthetic character and data only (world-tree fixture); no Native, DB or Production transport. SERVICE_FIXES_SHOTS=<folder> keeps a picture of every page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium, webkit} from 'playwright';
import {eventually, openPhonePage, refineBody} from './lib/refine-mobile-list-check.mjs';
import {projectMerchantCategory} from '../ops/ro-stack/merchant-category-projection.mjs';
import {identity} from './kafra-test-data.mjs';

const TALL = {width: 390, height: 844, insets: {top: 47, bottom: 34, left: 0, right: 0}}, SE = {width: 375, height: 667, insets: {top: 20, bottom: 0, left: 0, right: 0}};
const CATALOG = Object.keys(JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/merchant-category-map.json', import.meta.url), 'utf8')).items).map(Number);
const GOODS = [501, 502, 909, 914, 935, 938, 949, 919, 955, 713, 757, 756], shots = process.env.SERVICE_FIXES_SHOTS;
const json = (route, body, status = 200) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
const swap = (text, {from, to}) => { assert.equal(text.split(from).length, 2, `anchor once: ${from.slice(0, 60)}`); return text.replace(from, () => to); };

async function open(engine, vp, change) {
  const browser = await ({chromium, webkit})[engine].launch();
  // A program file is changed before the page is opened: a route added later comes too late, the modules are loaded by then.
  const changed = {newContext: async options => {
    const context = await browser.newContext(options);
    if (change?.file.endsWith('.mjs')) await context.route(url => url.pathname === change.file, async route => { const response = await route.fetch(); await route.fulfill({response, body: swap(await response.text(), change)}); });
    return context;
  }};
  try {
    const phone = await openPhonePage({browser: changed, engine, vp, items: 6, transform: (path, text) => (change?.file === path ? swap(text, change) : text)});
    const {page, fixture: {state}} = phone, context = page.context();
    state.zeny = 90000; state.inventory = GOODS.map((itemId, i) => ({inventoryIndex: i + 2, itemId, amount: 5 + i, equipMask: 0, itemIdentity: identity(itemId)}));
    const base = () => ({charId: 9, accountId: 3, revision: state.rev, inventoryGeneration: state.gen, consistent: true, available: true, map: 'g8l_hub'});
    const bag = () => state.inventory.map(row => ({...row, inventoryGeneration: state.gen}));
    await context.route(url => url.pathname === '/api/refine', route => json(route, {...refineBody(state, 6), refineTen: {count: 3, waitMs: 0}}));
    await context.route(url => url.pathname === '/api/merchant', route => json(route, projectMerchantCategory({...base(), zeny: state.zeny, inventory: bag(),
      shops: [{npcName: 'G8L_HubMerchant', targetMap: 'g8l_hub', shopType: 'NORMAL_ZENY', buy: CATALOG.map(itemId => ({itemId, unitPrice: 50, maxQuantityPerCommand: 99})),
        sell: bag().map(({inventoryIndex, inventoryGeneration, itemId, amount}) => ({inventoryIndex, inventoryGeneration, itemId, amount, unitPrice: 3}))}]},
      {accountId: 3, sessionScope: 'x', params: new URL(route.request().url()).searchParams})));
    await context.route(url => url.pathname === '/api/kafra', route => json(route, {...base(), storId: 0, storageGeneration: 30, capacity: 600, usedSlots: 1,
      service: {npc: '#G8L_HubStorage', map: 'g8l_hub', storageMenuIndex: 1}, inventory: bag(), storage: [{storageIndex: 1, itemId: 501, amount: 40, itemIdentity: identity(501)}]}));
    // The server refuses every trade; entering a service stays the fixture's.
    await context.route(url => url.pathname === '/api/ro/agents/9/ownership/commands', route => {
      const {action, commandId} = route.request().postDataJSON();
      return action === 'service_enter' ? route.fallback() : json(route, {command: {commandId, charId: 9, action, status: 'REJECTED', reasonCode: action === 'service_refine' ? 'ZENY_INSUFFICIENT' : 'STORAGE_FULL'}}, 202);
    });
    return {...phone, shot: name => shots && page.screenshot({path: `${shots}/${engine}-${vp.height}-${name}.png`}), close: async () => { await phone.close(); await browser.close(); }};
  } catch (error) { await browser.close(); throw error; }
}

// On screen, and what a finger on its middle, top and bottom edge would hit.
const seen = async (locator, what) => {
  await assert.doesNotReject(() => locator.waitFor({timeout: 10000}), `${what}: not shown`);
  assert.ok(await locator.evaluate(async el => {
    const free = () => { const r = el.getBoundingClientRect(); return r.height > 0 && [r.top + 3, r.top + r.height / 2, r.bottom - 3].every(y => el.contains(document.elementFromPoint(r.x + r.width / 2, y))); };
    for (const end = performance.now() + 5000; performance.now() < end; await new Promise(requestAnimationFrame)) if (free()) return true; // the board opens with a transition
    return false;
  }), `${what}: covered`);
};
const key = async (locator, what) => { await seen(locator, what); const {height} = await locator.boundingBox(); assert.ok(height >= 44, `${what}: ${height} px high`); };

async function storage({page, enter, shot}) {
  await enter('kafra'); const list = page.locator('#kafra .trade-list:visible'), go = list.locator('.trade-keys .lg-key');
  await list.locator('.trade-hit').first().click(); assert.equal(await go.textContent(), '存入 1 種'); await key(go, '存入'); await go.click();
  await seen(page.locator('#kafra :is(.trade-note, #kafraStatus):visible').filter({hasText: '倉庫空間不足'}), 'the refusal'); await shot('kafra-refused');
}
async function selling({page, enter, shot}) {
  await enter('merchant'); await page.locator('#merchant .town-service-trade-row').first().waitFor(); await key(page.locator('#merchant .town-service-foot .svc-key'), '購買'); await shot('merchant-buy');
  await page.locator('#merchant .svc-seg [data-view=sell]').click(); await page.locator('#merchant .trade-tabs button').first().click();
  const list = page.locator('#merchant .trade-list'), go = list.locator('.trade-keys .lg-key'), hits = list.locator('.trade-hit'), look = n => list.locator('.trade-tick').nth(n).evaluate(el => { const c = getComputedStyle(el); return [c.backgroundColor, c.backgroundImage]; });
  for (const hit of await hits.all()) if (await hit.getAttribute('aria-pressed') === 'true') await hit.click();
  await hits.nth(1).click(); assert.deepEqual([await hits.nth(1).getAttribute('aria-pressed'), await go.textContent()], ['true', '賣出 1 種']);
  await eventually(page, async () => { // a name that comes late draws the rows again
    const [picked, plain] = [await look(1), await look(2)]; assert.match(picked[1], /svg/, 'the tick'); assert.equal(plain[1], 'none'); assert.notEqual(picked[0], plain[0]);
  });
  await key(go, '賣出'); await shot('merchant-sell');
}
async function refining({page, enter, shot}) {
  await enter('refine'); const button = page.locator('#refine .refine-button'); await page.locator('#refine .forge-list-row').first().click(); await key(button, '強化'); await key(page.locator('#refine .refine-ten'), '全身一鍵 +10');
  const clean = async () => assert.doesNotMatch(await page.locator('#refine .service-entry-host .svc-board').innerText(), /costType|[A-Z]+_[A-Z]+/); await clean(); await shot('refine');
  await button.click(); await page.locator('#refineStatus').filter({hasText: /\S/}).filter({hasNotText: '確認中'}).waitFor(); await clean(); assert.match(await page.locator('#refineStatus').innerText(), /[\u4e00-\u9fff]/);
}
const run = async (engine, vp, check, change) => { const phone = await open(engine, vp, change); try { await check(phone); assert.deepEqual(phone.errors, []); } finally { await phone.close(); } };
for (const engine of ['chromium', 'webkit']) for (const vp of [TALL, SE]) for (const check of [storage, selling, refining]) test(`${engine} ${vp.height}: ${check.name}`, {timeout: 240000}, () => run(engine, vp, check));

for (const [name, check, file, from, to, vp = TALL] of [
  ['the refusal is not shown', storage, '/trade-list.mjs', 'note.hidden = !note.textContent;', 'note.hidden = true;'],
  ['no mark on a ticked row', selling, '/world-tree-portal.css', ".trade-hit[aria-pressed='true'] + .trade-tick { background:", '.x { background:'],
  ['a program word is back', refining, '/refine-frozen-ui.mjs', "fact('每次',`", "fact('每次',`costType ${option.costType}・"],
  ['a refusal shows its code', refining, '/refine-frozen-ui.mjs', "state==='CLOSED'?said(detail)", "state==='CLOSED'?detail"],
  ['small key in the frame', refining, '/liquid-glass.css', '.svc .svc-key { position: relative; flex: none; height: 46px;', '.svc .svc-key { position: relative; flex: none; height: 36px;'],
  ['small key in the list', selling, '/world-tree-portal.css', '.trade-keys { grid-area: 5 / 2; }', '.trade-keys { grid-area: 5 / 2; align-self: center; } .trade-list:not(#x.x) .trade-keys button { min-height: 36px; }'],
  ['small 全身一鍵 +10 on a short phone', refining, '/refine-ten.css', '#game .svc .refine-ten { height: 44px; }', '#game .svc .refine-ten { height: 40px; }', SE],
]) test(`broken on purpose must fail: ${name}`, {timeout: 240000}, () => assert.rejects(run('chromium', vp, check, {file, from, to}), {code: 'ERR_ASSERTION'}));
