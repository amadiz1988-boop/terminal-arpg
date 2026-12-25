// G8L-211 「＋」: the amount control shared by 購買 and the list for 販賣／存入／取出, on the real merchant surface with a fake controller (records, confirms, pushes the bag).
// `transform(pathname, text)` changes a served file in memory (mutations). No Native, DB or Production.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';

const dash = path.resolve(import.meta.dirname, '../../ops/ro-stack/dashboard');
const TYPES = {'.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json'};
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
${['styles', 'ro-ui-kit', 'ui-theme', 'krm-frozen', 'world-tree-portal', 'liquid-glass'].map(name => `<link rel="stylesheet" href="/${name}.css">`).join('')}
<style>:root { --bottom-bar-h: 64px; --bottom-edge: 0px; }</style></head><body><div id="game"><div class="place"></div></div>
<script>var lastState = {derived: {}}; window.audioPrefs = {soundEnabled: false, muted: true, soundVolume: 0};
window.roAssetResolver = {resolveItemAsset: q => ({category: Number(q?.itemId ?? q) > 1000 ? 'equipment' : 'consumable'}), resolveItemIcon: () => null};</script>
<script type="module">
const {merchantSurface} = await import('/merchant-frozen-ui.mjs');
const GROUPS = [['popular', '熱門補給'], ['consumables', '消耗道具'], ['cooking', '料理材料'], ['weapons', '武器'], ['armor', '防具'], ['ammunition', '彈藥箭矢'], ['skills', '技能用品']].map(([id, label]) => ({id, label}));
const goods = (from, n, price, most) => Array.from({length: n}, (_, i) => ({itemId: from + i, name: (most === 1 ? '劍' : '瓶') + (from + i), unitPrice: price, maxQuantityPerCommand: most}));
const SHELVES = {popular: goods(501, 9, 50, 30000), weapons: goods(1201, 9, 100, 1)};
window.mount = ({zeny = 1000000, slots = 5, max = 100, batch, answer = 'ok', bag = [[4, 501, 12], [5, 909, 40]]} = {}) => {
  document.querySelector('.place').replaceChildren(); lastState.derived = {inventorySlots: slots, inventoryMaxSlots: max};
  bag = bag.map(([inventoryIndex, itemId, amount]) => ({inventoryIndex, itemId, amount, name: '瓶' + itemId, unitPrice: 5})); let gen = 1;
  const snap = () => ({charId: 7, consistent: true, available: true, revision: gen, inventoryGeneration: gen, zeny, categories: GROUPS, ...(batch ? {buyBatchMax: batch} : {}), inventory: bag.map(i => ({...i, inventoryGeneration: gen})),
    shops: [{npcName: '道具商人', buy: SHELVES[c.category], sell: bag.map(i => ({...i, inventoryGeneration: gen}))}]});
  const draw = () => scene.render(c.state, c.snapshot, c.detail);
  const c = {state: 'IDLE', detail: null, stoppedAt: null, busy: false, pending: null, category: 'popular', scopeKey: 's', refresh: async () => {}, applyInventory() {},
    async selectCategory(id) { c.category = id; c.snapshot = snap(); draw(); },
    async submit(shop, row, operation, quantity) {
      if (c.busy || c.pending) return false;
      const lines = Array.isArray(row) ? row.map(l => [l.row.itemId, l.quantity]) : [[row.itemId, quantity]], commandId = 'cmd-' + (sent.length + 1);
      sent.push({operation, lines, many: Array.isArray(row)}); c.busy = true; c.pending = {commandId}; c.state = 'SUBMITTING'; draw();
      const done = () => {
        c.busy = false; c.pending = null;
        if (answer === 'refused' || answer === 'second' && sent.length === 2) { c.state = 'REJECTED'; c.detail = 'INSUFFICIENT_ZENY'; return draw(); }
        c.state = 'CONFIRMED'; c.detail = {commandId, operation, ...(Array.isArray(row) ? {lines: lines.map(([id, n]) => [id, n, 50])} : {itemId: row.itemId, quantity})};
        if (operation === 'BUY') for (const [id, n] of lines) { zeny -= n * (id > 1000 ? 100 : 50); const have = id < 1000 && bag.find(i => i.itemId === id); if (have) have.amount += n; else bag.push({inventoryIndex: 20 + bag.length, itemId: id, amount: n, name: '新', unitPrice: 5}); }
        gen += 1; lastState.derived = {...lastState.derived, inventorySlots: slots + bag.length - 2}; c.snapshot = snap(); draw();
      };
      if (answer === 'late') { setTimeout(() => { c.busy = false; c.state = 'UNCERTAIN'; draw(); }, 40); window.lateAnswer = done; } else setTimeout(done, 40);
      return true;
    }};
  const sent = window.sent = []; c.snapshot = snap();
  window.kill = () => { bag[1].amount += 1; gen += 1; c.snapshot = snap(); draw(); }; // a hunting character's bag changes
  window.spend = left => { zeny = left; c.snapshot = snap(); draw(); };
  const scene = merchantSurface(c); window.controller = c; document.querySelector('.place').append(scene);
};
window.ready = true;
</script></body></html>`;

export async function runShopPlusChecks({transform = (_p, text) => text, viewport = {width: 393, height: 852}, engine = 'chromium'} = {}) {
  const server = createServer(async (req, res) => {
    try {
      const p = new URL(req.url, 'http://x').pathname; if (p === '/') { res.writeHead(200, {'content-type': TYPES['.html']}); return res.end(PAGE); }
      const file = path.join(dash, p); if (!path.resolve(file).startsWith(dash + path.sep)) throw Error('path escape');
      const type = TYPES[path.extname(file)], data = await fs.readFile(file); res.writeHead(200, {'content-type': type || 'application/octet-stream'}); res.end(type ? transform(p, data.toString('utf8')) : data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')[engine].launch();
  try {
    const context = await browser.newContext({viewport, hasTouch: true, reducedMotion: 'reduce'}), page = await context.newPage(), errors = [], origin = `http://127.0.0.1:${server.address().port}/`;
    page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(6000);
    await page.goto(origin); await page.waitForFunction(() => window.ready);
    const mount = options => page.evaluate(o => window.mount(o), options ?? {}), text = selector => page.locator(selector).innerText().then(t => t.replace(/\s+/g, ' ').trim());
    const row = id => page.locator(`.town-service-trade-row[data-item-id="${id}"]`), more = id => row(id).locator('.qty-more'), less = id => row(id).locator('.qty-less'), number = id => row(id).locator('.qty-number'), buy = page.locator('.town-service-foot .primary');
    const amount = async id => Number((await number(id).textContent()).replaceAll(',', '')), sent = () => page.evaluate(() => window.sent), confirmed = n => page.waitForFunction(k => window.sent.length === k && window.controller.state === 'CONFIRMED' && !window.controller.busy, n);
    const hold = async (key, until) => { const b = await key.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); try { await until(); } finally { await page.mouse.up(); } };

    // One ＋; pressed it is − 1 ＋ with the badge and the bright frame; back at 0 it is ＋ again.
    await mount(); assert.ok(await less(501).isHidden() && await number(501).isHidden() && await more(501).isVisible(), 'untouched: one ＋'); assert.equal(await page.locator('.town-service-trade-list input').count(), 0, 'no box to type in');
    assert.ok(await buy.isDisabled(), 'nothing chosen, nothing to buy'); assert.match(await text('.town-service-foot'), /持有 1,000,000 Zeny 背包 5／100 還沒選/);
    await more(501).tap(); assert.equal(await amount(501), 1); assert.ok(await less(501).isVisible() && await number(501).isVisible(), 'the same key opened'); assert.equal(await row(501).locator('.town-service-badge').textContent(), '1');
    assert.ok(await row(501).getAttribute('data-chosen') !== null && await row(502).getAttribute('data-chosen') === null, 'only that row is lit');
    for (const key of [more(501), less(501), more(502), page.locator('.svc-swipe-on')]) { const b = await key.boundingBox(); assert.ok(b.width >= 44 && b.height >= 44, `${await key.getAttribute('aria-label')}: ${b.width} x ${b.height}`); }
    const fits = () => page.evaluate(() => { const board = document.querySelector('.svc-board').getBoundingClientRect(); return [...document.querySelectorAll('.town-service-foot > *, .town-service-trade-row, .town-service-trade-row .qty')].every(n => { const r = n.getBoundingClientRect(); return r.left >= board.left && r.right <= board.right; }) && document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.town-service-foot > *')].every((n, i, all) => n.scrollWidth <= n.clientWidth && (!i || (([a, b]) => b.left >= a.right || b.top >= a.bottom)([all[i - 1].getBoundingClientRect(), n.getBoundingClientRect()]))); }); const fitting = async what => assert.ok(await fits(), `${what}: nothing sticks out or overlaps`);
    await fitting('one potion'); assert.match(await text('.town-service-foot'), /買完剩 999,950 Zeny 背包 5／100 1 件 50 Zeny/);
    await less(501).tap(); assert.ok(await less(501).isHidden(), 'back to ＋'); assert.equal(await row(501).getAttribute('data-chosen'), null); assert.ok(await buy.isDisabled());

    // Held: it goes on alone and faster, a kill in between neither stops it nor swaps the key; released, it stops.
    const node = await more(501).elementHandle();
    await hold(more(501), async () => { await page.waitForFunction(() => Number(document.querySelector('[data-item-id="501"] .qty-number').textContent.replace(',', '')) >= 5); await page.evaluate(() => window.kill()); await page.waitForFunction(() => Number(document.querySelector('[data-item-id="501"] .qty-number').textContent) >= 200, null, {timeout: 6000}); });
    const held = await amount(501); assert.equal(held % 10, 0, `round steps: ${held}`); assert.ok(await node.evaluate(n => n.isConnected), 'the key under the finger stayed'); await page.waitForTimeout(400); assert.equal(await amount(501), held, 'released: it stops');
    await hold(less(501), () => page.waitForFunction(() => document.querySelector('[data-item-id="501"]').dataset.chosen === undefined, null, {timeout: 6000}));

    // Only a tap on the number opens the keyboard.
    await more(501).tap(); await number(501).tap(); const input = row(501).locator('input'); assert.equal(await input.getAttribute('inputmode'), 'numeric'); await input.fill('250'); await page.evaluate(() => window.kill()); assert.equal(await input.inputValue(), '250', 'a kill does not clear the typing'); await input.press('Enter'); assert.equal(await amount(501), 250);
    await number(501).tap(); await input.fill(''); await input.press('Enter'); assert.equal(await amount(501), 250, 'nothing typed changes nothing');

    // Other groups keep what was chosen; 件數 shows only that. More groups than fit are announced by an arrow.
    await page.locator('.svc-swipe-on').tap(); await page.waitForFunction(() => document.querySelector('.svc-swipe').hasAttribute('data-back')); await page.locator('[data-category="weapons"]').click(); await row(1201).waitFor(); await more(1201).tap(); await more(1201).tap(); await more(1202).tap();
    assert.match(await text('.town-service-foot'), /背包 5 → 8／100 253 件 12,800 Zeny/, 'each piece of equipment takes a place, a potion already owned none');
    await page.locator('.town-service-total').tap(); assert.deepEqual(await page.locator('.town-service-trade-row').evaluateAll(all => all.map(n => n.dataset.itemId)), ['501', '1201', '1202']); await page.locator('.town-service-total').tap(); assert.equal(await page.locator('.town-service-trade-row').count(), 9);

    // An old server takes one kind per command: one after another, and the paid amounts leave the list.
    await buy.tap(); await confirmed(4); assert.deepEqual((await sent()).map(s => [s.operation, s.many, ...s.lines]), [['BUY', false, [501, 250]], ['BUY', false, [1201, 1]], ['BUY', false, [1201, 1]], ['BUY', false, [1202, 1]]]);
    await page.waitForFunction(() => /買好了/.test(document.querySelector('#merchantStatus').textContent)); assert.match(await text('#merchantStatus'), /買好了 253 件，花了 12,800 Zeny/); assert.match(await text('.town-service-foot'), /還沒選/); assert.equal(await page.locator('.town-service-trade-row[data-chosen]').count(), 0);
    assert.ok(await page.getByRole('tab', {name: '販賣', exact: true}).isEnabled() && await page.locator('[data-category="popular"]').isEnabled(), 'bought: the other keys answer at once');
    // A new one takes all kinds at once.
    await mount({batch: 50}); await more(501).tap(); await more(502).tap(); await page.evaluate(() => window.controller.selectCategory('weapons')); await more(1201).tap(); await more(1201).tap(); await buy.tap(); await confirmed(1);
    assert.deepEqual(await sent(), [{operation: 'BUY', many: true, lines: [[501, 1], [502, 1], [1201, 1], [1201, 1]]}]); assert.match(await text('.town-service-foot'), /還沒選/);
    // Refused: what was not bought stays chosen, the reason is said; in the middle of several, what was paid is gone from the list.
    await mount({answer: 'refused'}); await more(501).tap(); await buy.tap(); await page.waitForFunction(() => /沒有買成/.test(document.querySelector('#merchantStatus').textContent)); assert.equal(await amount(501), 1); assert.ok(await buy.isEnabled());
    await mount({answer: 'second'}); await more(501).tap(); await more(502).tap(); await buy.tap(); await page.waitForFunction(() => /剩下的沒買/.test(document.querySelector('#merchantStatus').textContent)); assert.deepEqual([await row(501).getAttribute('data-chosen'), await amount(502)], [null, 1]);
    // An answer that comes after the wait was given up takes its amount out, once: nobody buys it twice.
    await mount({answer: 'late'}); await more(501).tap(); await buy.tap(); await page.waitForFunction(() => window.controller.state === 'UNCERTAIN'); assert.equal(await amount(501), 1); assert.ok(await buy.isDisabled(), 'not again while the result is open'); await page.evaluate(() => window.lateAnswer()); assert.equal(await row(501).getAttribute('data-chosen'), null); assert.equal((await sent()).length, 1);

    // ＋ that cannot go on says why, and the amount stays.
    await mount({zeny: 120}); await more(502).tap(); await more(502).tap(); assert.ok(await more(502).getAttribute('data-full') !== null); await more(502).tap(); assert.equal(await amount(502), 2); assert.match(await text('#merchantStatus'), /Zeny 不夠，最多買 2 個/); await more(503).tap(); assert.match(await text('#merchantStatus'), /Zeny 不夠，不能再加/); assert.ok(await less(503).isHidden());
    await page.evaluate(() => window.spend(60)); await buy.tap(); assert.match(await text('#merchantStatus'), /Zeny 不夠/); assert.equal((await sent()).length, 0, 'spent meanwhile: nothing goes out'); await less(502).tap(); assert.equal(await amount(502), 1, 'fewer is always taken');
    await mount({slots: 99}); await more(503).tap(); await more(504).tap(); assert.match(await text('#merchantStatus'), /背包滿了/); assert.ok(await less(504).isHidden()); await more(501).tap(); assert.equal(await amount(501), 1, 'an owned kind needs no new place'); await page.evaluate(() => window.controller.selectCategory('weapons')); await more(1201).tap(); assert.match(await text('#merchantStatus'), /背包滿了/); assert.ok(await less(1201).isHidden());
    await mount({slots: 98}); await page.evaluate(() => window.controller.selectCategory('weapons')); for (let i = 0; i < 3; i++) await more(1201).tap(); assert.equal(await amount(1201), 2, 'two places, two swords'); assert.match(await text('#merchantStatus'), /背包滿了，最多買 2 個/);
    await mount({zeny: 1e9}); await more(501).tap(); await number(501).tap(); await input.fill('99999'); await input.press('Enter'); await fitting('a great sum'); assert.equal(await amount(501), 29988, 'with the 12 owned one stack is full'); assert.match(await text('#merchantStatus'), /同一種最多帶 30,000 個/);

    // 販賣 (and the storage: the same list): the same control, never below 1 or over what there is; a kill waits until the finger is up.
    await mount(); await page.getByRole('tab', {name: '販賣', exact: true}).click(); await page.locator('.trade-tabs button', {hasText: '全部'}).click(); await page.locator('.trade-count', {hasText: '×40'}).click(); const step = page.locator('.trade-amount .qty'), now = () => step.locator('.qty-number').textContent().then(Number);
    assert.equal(await now(), 40); await step.locator('.qty-more').tap(); assert.equal(await now(), 40); await step.locator('.qty-less').tap(); assert.equal(await now(), 39);
    await hold(step.locator('.qty-less'), async () => { await page.waitForFunction(() => Number(document.querySelector('.trade-amount .qty-number').textContent) <= 35); await page.evaluate(() => window.kill()); await page.waitForFunction(() => document.querySelector('.trade-amount .qty-number').textContent === '1', null, {timeout: 6000}); });
    await page.locator('.trade-count', {hasText: '共 41'}).waitFor(); assert.equal(await now(), 1, 'the new bag came in after the hold'); await step.locator('.qty-less').tap(); assert.equal(await now(), 1); await page.locator('.trade-amount').getByRole('button', {name: '全部'}).tap(); assert.equal(await now(), 41);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
