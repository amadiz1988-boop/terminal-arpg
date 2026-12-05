// G8L-211 U3/U4 (12/05): merchant quick trade on the real merchant surface (merchant-frozen-ui.mjs + krm-frozen-shared.mjs)
// in a browser. Legacy NpcStore.js:1022 moves a single or non-stackable item without the quantity box; Store.js sends the whole
// list. Native sells one row per command, so a multi-sell goes out one confirmed trade after another.
// U3: a single (non-stackable) bag item double-clicked in Sell opens the sale confirm window; a stack keeps the quantity box;
//     the bag's multi-select sells the picked rows after one confirm window listing them and the total; a refusal stops the rest.
// U4: a non-stackable offer double-clicked in Buy opens the purchase confirm window (quantity 1); a stackable offer does not.
// The controller is a fake (records submissions, confirms, then pushes the bag); no Native, DB or Production transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(import.meta.dirname, '..'), dash = path.join(root, 'ops/ro-stack/dashboard');
const shots = process.env.MERCHANT_QT_SHOTS || '';
const TYPES = {'.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json'};

const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ro-ui-kit.css"><link rel="stylesheet" href="/ui-theme.css"><link rel="stylesheet" href="/krm-frozen.css">
</head><body><div class="window map-window"><div class="titlebar">即時小地圖</div><div class="minimap-wrap town-service-open"><div class="town-service-surface"></div></div></div>
<script type="module">
const STACK = {2609: false, 1505: false, 1201: false, 501: true, 502: true};
window.roAssetResolver = {resolveItemAsset: q => ({stackable: STACK[Number(q?.itemId ?? q)]}), resolveItemIcon: () => null};
window.audioPrefs = {soundEnabled: false, muted: true, soundVolume: 0};
const {merchantSurface} = await import('/merchant-frozen-ui.mjs');
window.mount = ({rejectSecond = false} = {}) => {
  document.querySelector('.town-service-surface').replaceChildren();
  const bag = [{inventoryIndex: 3, itemId: 2609, name: '骷髏戒指', amount: 1, unitPrice: 3750},
    {inventoryIndex: 4, itemId: 1505, name: '鐵錘', amount: 1, unitPrice: 600},
    {inventoryIndex: 5, itemId: 1201, name: '短劍', amount: 1, unitPrice: 25},
    {inventoryIndex: 6, itemId: 501, name: '紅色藥水', amount: 12, unitPrice: 25},
    {inventoryIndex: 7, itemId: 502, name: '橙色藥水', amount: 1, unitPrice: 100}];
  const snap = gen => ({charId: 7, consistent: true, available: true, revision: 20 + gen, inventoryGeneration: gen, zeny: 1000,
    inventory: bag.map(i => ({...i, inventoryGeneration: gen})),
    shops: [{npcName: '道具商人', buy: [{itemId: 2609, name: '骷髏戒指', unitPrice: 7500, maxQuantityPerCommand: 1},
      {itemId: 501, name: '紅色藥水', unitPrice: 50, maxQuantityPerCommand: 99}],
      sell: bag.map(i => ({...i, inventoryGeneration: gen}))}]});
  window.submissions = [];
  const c = {state: 'IDLE', snapshot: snap(10), detail: null, busy: false, pending: null, stateLoading: false, categoryLoading: false,
    categoryError: null, category: 'popular', scopeKey: null, selectCategory: async () => {}, refresh: async () => {}, applyInventory() {},
    async submit(shop, row, operation, quantity) {
      if (this.busy || this.pending) return false;
      const gen = this.snapshot.inventoryGeneration;
      if (row.inventoryGeneration !== undefined && row.inventoryGeneration !== gen) throw Error('MERCHANT_SELECTION_STALE');
      window.submissions.push({operation, itemId: row.itemId, inventoryIndex: row.inventoryIndex ?? null, quantity, gen});
      const n = window.submissions.length, id = 'cmd-' + n;
      this.busy = true; this.pending = {commandId: id}; this.state = 'SUBMITTING'; scene.render(this.state, this.snapshot);
      setTimeout(() => {
        this.busy = false; this.pending = null;
        if (rejectSecond && n === 2) { this.state = 'REJECTED'; this.detail = 'not_sellable'; scene.render(this.state, this.snapshot, this.detail); return; }
        // Receipt first (generation moves, sell rows still old), then the pushed bag (rows refreshed, the sold row gone).
        if (operation === 'SELL') { const i = bag.findIndex(b => b.inventoryIndex === row.inventoryIndex); bag.splice(i, 1); }
        this.state = 'CONFIRMED'; this.detail = {commandId: id};
        this.snapshot = {...this.snapshot, inventoryGeneration: gen + 1}; scene.render(this.state, this.snapshot, this.detail);
        setTimeout(() => { this.snapshot = snap(gen + 1); scene.render(this.state, this.snapshot, this.detail); }, 30);
      }, 30);
      return true;
    }};
  const scene = merchantSurface(c); window.controller = c;
  document.querySelector('.town-service-surface').append(scene);
};
window.ready = true;
</script></body></html>`;

let server, browser, port;
test.before(async () => {
  server = createServer(async (req, res) => {
    try {
      const p = new URL(req.url, 'http://x').pathname;
      if (p === '/') { res.writeHead(200, {'content-type': TYPES['.html']}); return res.end(PAGE); }
      const file = path.join(dash, p);
      if (!path.resolve(file).startsWith(dash + path.sep)) throw Error('path escape');
      const data = await fs.readFile(file);
      res.writeHead(200, {'content-type': TYPES[path.extname(file)] || 'application/octet-stream'}); res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  browser = await chromium.launch({headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge'});
});
test.after(async () => { await browser?.close(); server?.closeAllConnections(); await new Promise(r => server?.close(r)); });

const VIEWPORTS = [{name: 'desktop', width: 1280, height: 800}, {name: 'mobile', width: 390, height: 844}];
async function open(viewport, options = {}) {
  const context = await browser.newContext({viewport, reducedMotion: 'reduce'}), page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.ready);
  await page.evaluate(o => window.mount(o), options);
  return {page, context, errors};
}
const slot = (page, name) => page.locator(`.town-service-slot[aria-label^="背包 ${name} "]`);
const shot = async (page, name) => { if (shots) await page.screenshot({path: path.join(shots, `${name}.png`)}); };
const submissions = page => page.evaluate(() => window.submissions);

for (const viewport of VIEWPORTS) {
  test(`U3 ${viewport.name}: a single item double-clicked in Sell opens the sale confirm; a stack keeps the quantity box`, {timeout: 60_000}, async () => {
    const {page, context, errors} = await open(viewport);
    await page.getByRole('tab', {name: '販賣', exact: true}).click();
    await slot(page, '骷髏戒指').dblclick();
    const dialog = page.getByRole('dialog', {name: '確認販賣'});
    await dialog.waitFor();
    assert.match(await dialog.textContent(), /骷髏戒指 ×1/);
    assert.match(await dialog.textContent(), /合計 3,750 Zeny/);
    await shot(page, `u3-${viewport.name}-single-confirm`);
    await dialog.getByRole('button', {name: '確定販賣'}).click();
    await page.waitForFunction(() => window.submissions.length === 1);
    assert.deepEqual((await submissions(page)).map(({gen, ...s}) => s), [{operation: 'SELL', itemId: 2609, inventoryIndex: 3, quantity: 1}]);
    await page.waitForFunction(() => window.controller.state === 'CONFIRMED' && window.controller.snapshot.inventory.length === 4);
    await slot(page, '紅色藥水').dblclick();
    assert.equal(await page.getByRole('dialog', {name: '確認販賣'}).count(), 0, 'a stack does not skip the quantity box');
    assert.equal(await page.locator('.town-service-quantity input[aria-label="數量"]').count(), 1, 'the stack opens the quantity box');
    assert.equal((await submissions(page)).length, 1);
    await page.locator('.town-service-quantity button', {hasText: '取消'}).click();
    // Legacy NpcStore.js:1022 also skips the box for a stack of one (item.count === 1).
    await slot(page, '橙色藥水').dblclick();
    assert.match(await page.getByRole('dialog', {name: '確認販賣'}).textContent(), /橙色藥水 ×1/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`U3 ${viewport.name}: multi-select sells the picked rows one confirmed trade after another, after one confirm window`, {timeout: 60_000}, async () => {
    const {page, context, errors} = await open(viewport);
    await page.getByRole('tab', {name: '販賣', exact: true}).click();
    await page.getByRole('button', {name: '多選', exact: true}).click();
    await slot(page, '骷髏戒指').click();
    await slot(page, '鐵錘').click();
    await slot(page, '紅色藥水').click();
    assert.equal(await slot(page, '鐵錘').getAttribute('aria-pressed'), 'true');
    assert.equal((await submissions(page)).length, 0, 'picking sends nothing');
    await page.getByRole('button', {name: '賣出所選（3）'}).click();
    const dialog = page.getByRole('dialog', {name: '確認販賣'});
    await dialog.waitFor();
    const text = await dialog.textContent();
    for (const line of ['骷髏戒指 ×1', '鐵錘 ×1', '紅色藥水 ×12']) assert.ok(text.includes(line), line);
    assert.match(text, /合計 4,650 Zeny/); // 3750 + 600 + 12 x 25
    await shot(page, `u3-${viewport.name}-multi-confirm`);
    await dialog.getByRole('button', {name: '確定販賣'}).click();
    await page.waitForFunction(() => window.submissions.length === 3 && window.controller.state === 'CONFIRMED' && !window.controller.busy);
    assert.deepEqual(await submissions(page), [
      {operation: 'SELL', itemId: 2609, inventoryIndex: 3, quantity: 1, gen: 10},
      {operation: 'SELL', itemId: 1505, inventoryIndex: 4, quantity: 1, gen: 11},
      {operation: 'SELL', itemId: 501, inventoryIndex: 6, quantity: 12, gen: 12}], 'each trade after the previous one was confirmed and pushed');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`U4 ${viewport.name}: a non-stackable offer double-clicked in Buy opens the purchase confirm; a stackable one does not`, {timeout: 60_000}, async () => {
    const {page, context, errors} = await open(viewport);
    await page.locator('.town-service-trade-row', {hasText: '紅色藥水'}).dblclick();
    assert.equal(await page.getByRole('dialog').count(), 0, 'stackable offers keep the quantity flow');
    await page.locator('.town-service-trade-row', {hasText: '骷髏戒指'}).dblclick();
    const dialog = page.getByRole('dialog', {name: '確認購買'});
    await dialog.waitFor();
    assert.match(await dialog.textContent(), /骷髏戒指 ×1/);
    assert.match(await dialog.textContent(), /合計 7,500 Zeny/);
    await shot(page, `u4-${viewport.name}-buy-confirm`);
    await dialog.getByRole('button', {name: '確定購買'}).click();
    await page.waitForFunction(() => window.submissions.length === 1);
    assert.deepEqual((await submissions(page)).map(({gen, ...s}) => s), [{operation: 'BUY', itemId: 2609, inventoryIndex: null, quantity: 1}]);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('U3: a refused trade in a multi-sell stops the rest', {timeout: 60_000}, async () => {
  const {page, context, errors} = await open(VIEWPORTS[0], {rejectSecond: true});
  await page.getByRole('tab', {name: '販賣', exact: true}).click();
  await page.getByRole('button', {name: '多選', exact: true}).click();
  for (const name of ['骷髏戒指', '鐵錘', '短劍']) await slot(page, name).click();
  await page.getByRole('button', {name: '賣出所選（3）'}).click();
  await page.getByRole('dialog', {name: '確認販賣'}).getByRole('button', {name: '確定販賣'}).click();
  await page.waitForFunction(() => window.controller.state === 'REJECTED');
  await page.waitForTimeout(200);
  assert.deepEqual((await submissions(page)).map(s => s.itemId), [2609, 1505]);
  assert.match(await page.locator('#merchantStatus').textContent(), /其餘 1 項未賣出/);
  assert.deepEqual(errors, []);
  await context.close();
});
