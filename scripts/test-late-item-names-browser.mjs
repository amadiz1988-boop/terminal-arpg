// G8L-211: item names a page has to ask the server for arrive after it opened. Independent source: the user's rule 「物品名不准英文／不露編號」
// and the report of 12/24 (商店、合成、整理背包、道具交換 stayed on 「道具 #2403」). Real index.html and page modules on a phone, a made-up snapshot,
// and a name request the test holds back. 精煉 has the same check in lib/refine-mobile-list-check.mjs.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {createRequire} from 'node:module';
import {openPhonePage, eventually, VIEWPORTS} from './lib/refine-mobile-list-check.mjs';
const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const NAMED = 2403, NAMELESS = 2404, CARD = 4001, NO_CARD = 4002, NAMES = {[NAMED]: '測試披肩', [CARD]: '測試波利卡片'};

// Puts one page of the game on screen, with `ids` as what the character has.
const mount = async ([kind, NAMED, NAMELESS, CARD, NO_CARD]) => {
  document.querySelector('#lateNames')?.remove();
  const host = document.createElement('div'); host.id = 'lateNames'; host.className = 'service-entry-host'; document.querySelector('.panel.active').append(host);
  const {openSurface} = await import('/krm-frozen-shared.mjs'), off = {busy: false, pending: null, state: 'READY', detail: null, submit() {}, applyInventory() {}, open() {}};
  const quiet = {quiet: /^portable/.test(kind), leave() {}}; // 隨身倉庫、隨身商店 (portable-service.mjs): the same two pages without the film
  // The server writes 「道具 #編號」 or 「物品 #編號」 where it knows no name (dashboard.mjs).
  const own = (id, i) => ({inventoryIndex: 10 + i, itemId: id, name: `${/afra/.test(kind) ? '物品' : '道具'} #${id}`, amount: 1, category: 'equipment', itemIdentity: {itemId: id, favorite: 0}});
  if (kind === 'exchange') {
    const ui = await import('/world-tree/handlers/item_exchange-ui.mjs');
    for (const id of [NAMED, NAMELESS]) {
      const view = ui.renderSelection({snapshot: {consistent: true, options: {inputItemId: id, inputQuantity: 1, owned: 1, rows: []}}});
      host.append(view.node, view.describe({inputs: [{quantity: 1}]}), ui.renderResult({resultItemId: id, resultAmount: 1}));
    }
  } else if (kind === 'card') {
    const {cardSynthesisSurface} = await import('/card-synthesis-ui.mjs');
    openSurface(cardSynthesisSurface({...off, snapshot: {consistent: true, available: true, expiresInMs: 60000, charId: 9, accountId: 3, inventoryGeneration: 1, services: [{}],
      pools: [{name: 'NORMAL', label: '普通卡池', inputCount: 3, poolSize: 2, cards: [CARD, NO_CARD]}],
      holdings: [CARD, NO_CARD].map((itemId, i) => ({inventoryIndex: 20 + i, itemId, amount: 3, pool: 'NORMAL', synthesisEligible: true}))}}), host);
  } else if (kind === 'kafra' || kind === 'portableKafra') {
    const {kafraSurface, kafraManifest} = await import('/kafra-surface.mjs');
    openSurface(kafraSurface({...off, snapshot: {consistent: true, available: true, inventory: [NAMED, NAMELESS].map(own), storage: [], usedSlots: 0, capacity: 600, service: {batchMax: 20}}}, kind === 'kafra' ? await kafraManifest() : null, quiet), host);
  } else {
    const {merchantSurface} = await import('/merchant-frozen-ui.mjs');
    openSurface(merchantSurface({...off, snapshot: {consistent: true, available: true, zeny: 1000, inventory: [NAMED, NAMELESS].map(own), batchMax: 20, shops: [{displayName: '測試商店',
      buy: [NAMED, NAMELESS].map(itemId => ({itemId, unitPrice: 10, maxQuantityPerCommand: 100})), sell: [NAMED, NAMELESS].map((itemId, i) => ({inventoryIndex: 10 + i, itemId, amount: 1, unitPrice: 5, locked: false, plain: true}))}]}}, quiet), host);
    if (/sell/i.test(kind)) host.querySelector('.svc-seg [data-view="sell"]').click();
  }
};
const PAGES = {buy: {word: '道具', name: NAMES[NAMED]}, sell: {word: '裝備', name: NAMES[NAMED]}, kafra: {word: '裝備', name: NAMES[NAMED]}, card: {word: '卡片', name: NAMES[CARD]}, exchange: {word: '道具', name: NAMES[NAMED]},
  portableKafra: {word: '裝備', name: NAMES[NAMED]}, portableBuy: {word: '道具', name: NAMES[NAMED]}, portableSell: {word: '裝備', name: NAMES[NAMED]}};

for (const engine of ['chromium', 'webkit']) await test(`${engine}: names that arrive late are filled in, and no page shows an item number`, {timeout: 300000}, async () => {
  const browser = await playwright[engine].launch();
  try {
    for (const [kind, {word, name}] of Object.entries(PAGES)) {
      const {page, errors, close} = await openPhonePage({browser, engine, vp: VIEWPORTS[0]}); // a page of its own: the resolver keeps what it has asked
      try {
        let release; const held = new Promise(resolve => { release = resolve; });
        await page.context().route(url => url.pathname === '/api/ro-item-names', async route => {
          const ids = new URL(route.request().url()).searchParams.get('ids').split(',');
          await held; await route.fulfill({json: {names: Object.fromEntries(ids.filter(id => NAMES[id]).map(id => [id, NAMES[id]]))}});
        });
        await page.evaluate(mount, [kind, NAMED, NAMELESS, CARD, NO_CARD]);
        // What the player reads, and what a screen reader says.
        const seen = () => page.evaluate(() => { const host = document.querySelector('#lateNames'); return host.innerText + ' ' + [...host.querySelectorAll('[aria-label]')].filter(e => e.getClientRects().length).map(e => e.getAttribute('aria-label')).join(' '); });
        await eventually(page, async () => assert.ok((await seen()).includes(word), `${kind}: before the answer it is called ${word}: ${await seen()}`));
        assert.doesNotMatch(await seen(), /#\s?\d/, `${kind}: no number while waiting`);
        const amount = page.locator('#lateNames input.qty-number').first();
        if (/buy/i.test(kind)) { await page.locator('#lateNames .qty-more').first().click(); await page.locator('#lateNames button.qty-number').first().click(); await amount.fill('7'); }
        release();
        await eventually(page, async () => assert.ok((await seen()).includes(name), `${kind}: the name fills itself in: ${await seen()}`));
        const after = await seen();
        assert.ok(after.replaceAll(name, '').includes(word), `${kind}: the one without a Chinese name stays ${word}: ${after}`);
        assert.doesNotMatch(after, /#\s?\d|24(03|04)|400[12]/, `${kind}: no number afterwards`);
        if (/buy/i.test(kind)) assert.deepEqual([await amount.inputValue(), await amount.evaluate(e => e === document.activeElement)], ['7', true], 'the amount being typed is left alone');
        if (process.env.LATE_NAMES_SHOT_DIR) await page.screenshot({path: path.join(process.env.LATE_NAMES_SHOT_DIR, `n-${engine}-${kind}.png`)});
        assert.deepEqual(errors, [], `${kind}: no page errors`);
      } finally { await close(); }
    }
  } finally { await browser.close(); }
});
