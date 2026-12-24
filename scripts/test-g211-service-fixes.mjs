// G8L-211 service-fixes: four small service-page fixes, on the real page at iPhone size (390x844), Chromium and WebKit.
// 1 a refused storage trade is always readable (the bag window used to cover #kafraStatus)  2 a multi-sell pick is marked
// 3 no program word (costType) in the refine window  4 confirm keys are 44 px, name their action, and scrolling never puts them under the menu.
// Synthetic character and data only (world-tree fixture); no Native, DB or Production transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium, webkit} from 'playwright';
import {openPhonePage} from './lib/refine-mobile-list-check.mjs';
import {projectMerchantCategory} from '../ops/ro-stack/merchant-category-projection.mjs';
import {identity} from './kafra-test-data.mjs';

const VP = {width: 390, height: 844, insets: {top: 47, bottom: 34, left: 0, right: 0}};
const CATALOG = Object.keys(JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/merchant-category-map.json', import.meta.url), 'utf8')).items).map(Number);
const GOODS = [501, 502, 909, 914, 935, 938, 949, 919, 955, 713, 757, 756];
const json = (route, body) => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(body)});

async function open(engine, change = null) {
  const browser = await ({chromium, webkit})[engine].launch({headless: true});
  try {
    const phone = await openPhonePage({browser, engine, vp: VP, items: 6, transform: (path, text) => (change?.file === path ? swap(text, change) : text)});
    const {page, fixture: {state}} = phone, context = page.context();
    state.zeny = 90000; state.job = {classId: 1, baseLevel: 62, jobLevel: 45, skillPoint: 0}; state.inventory = GOODS.map((itemId, i) => ({inventoryIndex: i + 2, itemId, amount: 5 + i, equipMask: 0, itemIdentity: identity(itemId)}));
    const base = () => ({charId: 9, accountId: 3, revision: state.rev, inventoryGeneration: state.gen, consistent: true, available: true, map: 'g8l_hub'});
    const bag = () => state.inventory.map(r => ({...r, inventoryGeneration: state.gen}));
    if (change?.file.endsWith('.mjs')) await context.route(url => url.pathname === change.file, async route => { const response = await route.fetch(); await route.fulfill({response, body: swap(await response.text(), change)}); });
    await context.route(url => url.pathname === '/api/merchant', route => json(route, projectMerchantCategory({...base(), zeny: state.zeny, inventory: bag(),
      shops: [{npcName: 'G8L_HubMerchant', targetMap: 'g8l_hub', shopType: 'NORMAL_ZENY', buy: CATALOG.map(itemId => ({itemId, unitPrice: 50, maxQuantityPerCommand: 99})),
        sell: bag().map(r => ({inventoryIndex: r.inventoryIndex, inventoryGeneration: state.gen, itemId: r.itemId, amount: r.amount, unitPrice: 3}))}]},
      {accountId: 3, sessionScope: 'x', params: new URL(route.request().url()).searchParams})));
    await context.route(url => url.pathname === '/api/kafra', route => json(route, {...base(), storId: 0, storageGeneration: 30, capacity: 600, usedSlots: 1,
      service: {npc: '#G8L_HubStorage', map: 'g8l_hub', storageMenuIndex: 1}, inventory: bag(), storage: [{storageIndex: 1, itemId: 501, amount: 40, itemIdentity: identity(501)}]}));
    return {...phone, close: async () => { await phone.close(); await browser.close(); }};
  } catch (error) { await browser.close(); throw error; }
}
const swap = (text, {from, to}) => { assert.equal(text.split(from).length, 2, `anchor once: ${from.slice(0, 60)}`); return text.replace(from, () => to); };

// Page scrolled to the top, the middle and the end: is the whole element (top and bottom edge) what a finger would hit?
async function scrolled(page, locator, what) {
  for (const share of [0, 0.5, 1]) {
    await page.evaluate(share => { const s = document.scrollingElement; s.scrollTo({top: (s.scrollHeight - innerHeight) * share, behavior: 'instant'}); }, share);
    await assert.doesNotReject(() => locator.evaluate(el => new Promise((ok, no) => { // the bag follows the scroll event: wait for the state, not for a time
      const end = performance.now() + 3000, seen = () => { const r = el.getBoundingClientRect(), at = y => el.contains(document.elementFromPoint(r.x + r.width / 2, y)); return r.height > 0 && at(r.top + 3) && at(r.bottom - 3); };
      const look = () => (seen() ? ok() : performance.now() > end ? no(Error('covered')) : requestAnimationFrame(look)); look();
    })), `${what}: covered with the page scrolled to ${share}`);
  }
}
const tall = async (locator, what) => { const {height} = await locator.boundingBox(); assert.ok(height >= 44, `${what}: ${height} px high`); };

async function storage({page, enter}) {
  await enter('kafra'); await page.locator('#kafra .town-service-slot').first().waitFor();
  await page.locator('#kafra .town-service-slot').first().click(); await tall(page.getByRole('button', {name: '確定存入'}), '確定存入'); await page.getByRole('button', {name: '取消', exact: true}).click();
  const refuse = () => page.locator('#kafra .kafra-scene').evaluate(scene => scene.render('REJECTED', {consistent: true}, 'STORAGE_FULL')), status = page.locator('#kafraStatus');
  await refuse(); assert.match(await status.textContent(), /^交易遭拒絕：/); await scrolled(page, status, 'the refusal');
  await scrolled(page, page.locator('#kafra .town-service-foot button'), '更新／核對');
  await page.locator('.kafra-bag-resize').press('End'); await scrolled(page, status, 'the refusal with the bag drawn all the way up');
  await page.locator('#kafra .town-service-bag-window').getByRole('button', {name: /最小化|縮小/}).click(); await scrolled(page, status, 'the refusal with the bag folded');
}
async function selling({page, enter}) {
  await enter('merchant'); const at = text => page.locator('#merchant button').getByText(text, {exact: true}).first(); await page.locator('#merchant .town-service-trade-row').first().waitFor();
  const key = page.locator('#merchant .shop-scene > .town-service-window:not(.town-service-bag-window) .town-service-foot button'); assert.equal(await key.textContent(), '購買');
  await page.locator('#merchant').getByRole('tab', {name: '販賣', exact: true}).or(page.locator('#merchant .town-service-tabs button', {hasText: /^販賣$/})).first().click(); assert.equal(await key.textContent(), '販賣'); await tall(key, '販賣'); await scrolled(page, key, '販賣');
  await at('多選').click(); const slots = page.locator('#merchant .town-service-slot'); await slots.nth(1).click();
  const look = n => slots.nth(n).evaluate(el => { const c = getComputedStyle(el), mark = getComputedStyle(el, '::after'); return {border: c.borderTopColor, width: c.borderTopWidth, back: c.backgroundColor, mark: mark.content}; });
  const picked = await look(1), plain = await look(2); assert.equal(picked.border, 'rgb(47, 110, 165)'); assert.equal(picked.width, '2px'); assert.match(picked.mark, /✓/); assert.notEqual(picked.back, plain.back); assert.doesNotMatch(plain.mark, /✓/);
  await tall(at('賣出所選（1）'), '賣出所選'); await scrolled(page, at('賣出所選（1）'), '賣出所選'); await at('賣出所選（1）').click(); await tall(at('確定販賣'), '確定販賣'); await scrolled(page, at('確定販賣'), '確定販賣');
}
async function refining({page, enter}) {
  await enter('refine'); await page.locator('#refine .forge-list-row').first().click(); const key = page.locator('#refine .refine-button');
  assert.equal(await key.getAttribute('aria-label'), '精煉 50 Zeny'); assert.equal((await key.innerText()).replace(/\s+/g, ' ').trim(), '精煉 50'); await tall(key, '精煉'); await scrolled(page, key, '精煉');
  await key.click(); const dialog = page.getByRole('dialog', {name: '精煉方式'}), words = await dialog.innerText(); assert.doesNotMatch(words, /costType/i); assert.match(words, /50 Zeny · 一般精煉/); await tall(dialog.getByRole('button', {name: '確定精煉'}), '確定精煉');
}
async function others({page, enter}) {
  await enter('card_synthesis'); const mix = page.locator('#card_synthesis .card-synthesis-submit'); await mix.waitFor(); await tall(mix, '合成'); await scrolled(page, mix, '合成');
  await enter('job_change'); const job = page.locator('#job_change .job-change-confirm'); await job.waitFor(); await tall(job, '轉職'); await scrolled(page, job, '轉職');
}
const run = async (engine, check, change) => { const phone = await open(engine, change); try { await check(phone); assert.deepEqual(phone.errors, []); } finally { await phone.close(); } };
for (const engine of ['chromium', 'webkit']) for (const [name, check] of Object.entries({storage, selling, refining, others})) test(`${engine}: ${name}`, {timeout: 240000}, () => run(engine, check));

const GLASS = '/game-glass.css', KRM = '/krm-frozen.css';
for (const [name, check, file, from, to] of [
  ['status back in the covered window', storage, '/kafra-surface.mjs', 'frame.append(body,breakdown,foot);bagFrame.append(notice,check,', 'frame.append(body,breakdown,foot,notice,check);bagFrame.append('],
  ['folded bag hides the status', storage, '/service-audio.css', '.kafra-check:not([hidden])) { display: block !important; }', '.kafra-check:not([hidden])) { }'],
  ['storage window runs under the bag', storage, '/kafra-ui.css', 'bottom: calc(228px + var(--kafra-bag-bottom, 8px));', 'bottom: 168px;'],
  ['one id loses to the glass button rule', selling, GLASS, '#game #merchant .town-service-slot.selected {', '#game .town-service-slot.selected {'],
  ['no tick', selling, GLASS, "content: '✓';", "content: '';"],
  ['small keys', selling, KRM, 'min-height: 44px; padding: 2px 14px;', 'padding: 2px 14px;'],
  ['key does not follow the tab', selling, '/merchant-frozen-ui.mjs', "confirm.textContent=mode==='buy'?'購買':'販賣';", ''],
  ['bar scrolls under the menu', selling, GLASS, 'position: sticky; bottom: var(--bottom-reserve);', ''],
  ['synthesis key scrolls under the menu', others, GLASS, 'position: sticky; bottom: var(--bottom-reserve);', ''],
  ['program word is back', refining, '/refine-frozen-ui.mjs', "${COST_NAMES[candidate.costType]?` · ${COST_NAMES[candidate.costType]}`:''}", ' · costType ${candidate.costType}'],
  ['refine key without its verb', refining, '/refine-frozen-ui.mjs', "button.append(create('span','refine-verb','精煉'),cost)", 'button.append(cost)'],
]) test(`broken on purpose must fail: ${name}`, {timeout: 240000}, () => assert.rejects(run('chromium', check, {file, from, to}), {code: 'ERR_ASSERTION'}));
