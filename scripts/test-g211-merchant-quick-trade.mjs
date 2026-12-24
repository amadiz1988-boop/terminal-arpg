// G8L-211: the merchant in the shared service frame (merchant-frozen-ui.mjs), in a browser.
// 販賣 (user, 12/24) is the list shared with the storage: it replaced the bag window, its quantity box and its 多選. Native without batchMax takes one row per
//     command, so the ticked rows go out one confirmed trade after another; a refusal stops the rest and is told in the list.
// 購買: a non-stackable offer double-clicked opens the purchase question (quantity 1); a stackable offer keeps the quantity flow.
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
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ro-ui-kit.css"><link rel="stylesheet" href="/ui-theme.css"><link rel="stylesheet" href="/krm-frozen.css"><link rel="stylesheet" href="/world-tree-portal.css"><link rel="stylesheet" href="/liquid-glass.css">
<style>:root { --bottom-bar-h: 64px; --bottom-edge: 0px; }</style></head><body><div id="game"><div class="place"></div></div>
<script type="module">
const STACK = {2609: false, 1505: false, 1201: false, 501: true, 502: true};
window.roAssetResolver = {resolveItemAsset: q => ({stackable: STACK[Number(q?.itemId ?? q)], category: STACK[Number(q?.itemId ?? q)] ? 'consumable' : 'equipment'}), resolveItemIcon: () => null};
window.audioPrefs = {soundEnabled: false, muted: true, soundVolume: 0};
const {merchantSurface} = await import('/merchant-frozen-ui.mjs');
window.mount = ({rejectSecond = false} = {}) => {
  document.querySelector('.place').replaceChildren();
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
  const c = {state: 'IDLE', snapshot: snap(10), detail: null, stoppedAt: null, busy: false, pending: null, stateLoading: false, categoryLoading: false,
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
  document.querySelector('.place').append(scene);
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
const row = (page, name) => page.locator('.trade-row', {hasText: name}), main = page => page.locator('.trade-keys .lg-key').last();
const sell = async (page, names) => {
  await page.getByRole('tab', {name: '販賣', exact: true}).click(); await page.getByRole('tab', {name: /^全部/}).last().click();
  for (const name of names) await row(page, name).locator('.trade-hit').click();
};
const shot = async (page, name) => { if (shots) await page.screenshot({path: path.join(shots, `${name}.png`)}); };
const submissions = page => page.evaluate(() => window.submissions);

for (const viewport of VIEWPORTS) {
  test(`sell ${viewport.name}: the ticked rows go out one confirmed trade after another; equipment is asked about first`, {timeout: 60_000}, async () => {
    const {page, context, errors} = await open(viewport);
    await sell(page, ['骷髏戒指', '鐵錘', '紅色藥水']);
    assert.equal(await page.locator('.svc-foot').isVisible(), false, 'the purchase line belongs to 購買');
    assert.equal(await main(page).innerText(), '賣出 3 種'); assert.match(await page.locator('.trade-sum').innerText(), /合計 4,650 Z/); // 3750 + 600 + 12 x 25
    assert.equal((await submissions(page)).length, 0, 'ticking sends nothing');
    await main(page).click();
    const ask = page.locator('.trade-confirm'); for (const name of ['骷髏戒指', '鐵錘']) assert.match(await ask.innerText(), new RegExp(name));
    assert.equal((await submissions(page)).length, 0, 'nothing before the answer'); await shot(page, `sell-${viewport.name}-ask`);
    await ask.locator('.lg-key').click();
    await page.waitForFunction(() => window.submissions.length === 3 && window.controller.state === 'CONFIRMED' && !window.controller.busy);
    assert.deepEqual((await submissions(page)).sort((a, b) => a.gen - b.gen).map(s => s.gen), [10, 11, 12], 'each trade after the previous one was confirmed and pushed');
    assert.deepEqual((await submissions(page)).map(({gen, ...s}) => s).sort((a, b) => a.inventoryIndex - b.inventoryIndex), [
      {operation: 'SELL', itemId: 2609, inventoryIndex: 3, quantity: 1}, {operation: 'SELL', itemId: 1505, inventoryIndex: 4, quantity: 1},
      {operation: 'SELL', itemId: 501, inventoryIndex: 6, quantity: 12}]);
    await page.locator('.trade-note', {hasText: '已賣'}).waitFor();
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
    assert.match(await dialog.textContent(), /7,500 Zeny/);
    await shot(page, `u4-${viewport.name}-buy-confirm`);
    await dialog.getByRole('button', {name: '確定購買'}).click();
    await page.waitForFunction(() => window.submissions.length === 1);
    assert.deepEqual((await submissions(page)).map(({gen, ...s}) => s), [{operation: 'BUY', itemId: 2609, inventoryIndex: null, quantity: 1}]);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('sell: a refused trade stops the rest and says so in the list', {timeout: 60_000}, async () => {
  const {page, context, errors} = await open(VIEWPORTS[0], {rejectSecond: true});
  await sell(page, ['骷髏戒指', '鐵錘', '短劍']); await main(page).click(); await page.locator('.trade-confirm .lg-key').click();
  await page.waitForFunction(() => window.controller.state === 'REJECTED'); await page.waitForTimeout(200);
  assert.equal((await submissions(page)).length, 2);
  assert.match(await page.locator('.trade-note').innerText(), /已賣 1 種，剩 2 種/);
  assert.deepEqual(errors, []);
  await context.close();
});
