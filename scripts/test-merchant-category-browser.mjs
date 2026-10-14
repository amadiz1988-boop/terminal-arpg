// Real Chromium/DOM against an isolated HTTP fixture. No Production URL option.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMerchantFixture } from './merchant-category-browser-fixture.mjs';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : 'playwright');
const output = resolve(process.env.MERCHANT_BROWSER_EVIDENCE || '.local/g8l90-category-browser');
await mkdir(output, { recursive: true });
const fixture = createMerchantFixture();
await new Promise((r,j) => { fixture.server.once('error', j); fixture.server.listen(0, '127.0.0.1', r); });
const origin = `http://127.0.0.1:${fixture.server.address().port}`;
let browser;
const report = { result: 'FAIL', evidenceScope: 'ISOLATED_BROWSER_FIXTURE', nativeGameplay: 'NOT_RUN', firstBrokenLayer: 'BROWSER', cases: [], pageErrors: [], failedRequests: [] };
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  for (const device of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport: { width: device.width, height: device.height }, isMobile: device.name === 'mobile', hasTouch: device.name === 'mobile' });
    context.setDefaultTimeout(10000);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => { errors.push(e.message); report.pageErrors.push({ device: device.name, error: e.message }); });
    page.on('requestfailed', r => report.failedRequests.push({ device: device.name, url: r.url(), error: r.failure()?.errorText }));
    const start = fixture.metrics.catalogRequests.length;
    const metrics = () => fixture.metrics.catalogRequests.slice(start);
    const count = category => metrics().filter(r => r.category === category).length;
    const config = body => fetch(`${origin}/fixture/config`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
    const category = id => page.locator(`[data-category="${id}"]`);
    const rows = page.locator('.town-service-trade-list input');
    const settled = () => page.waitForFunction(() => !window.fixture.controller.stateLoading && !window.fixture.controller.categoryLoading);
    const select = async id => { await category(id).click(); await settled(); };
    const cases = [];
    await page.goto(origin); await page.waitForFunction(() => window.fixtureReady);
    if (process.env.MERCHANT_INJECT_COLUMNS) await page.addStyleTag({ content: `[aria-label="商品分類"]{grid-template-columns:repeat(${Number(process.env.MERCHANT_INJECT_COLUMNS)},minmax(0,1fr)) !important}` });
    assert.equal(await rows.count(), 8); assert.equal(count('popular'), 1);
    assert.equal(await page.locator('[data-category]').count(), 9);
    assert.equal(await page.getByText('全部商品', { exact: true }).count(), 0);
    assert.equal(metrics().filter(r => r.category && r.category !== 'popular').length, 0);
    cases.push('INITIAL_POPULAR8_UNCLICKED0');
    for (const [id,size] of [['consumables',15],['ammunition',10],['weapons',106],['armor',73],['skills',25],['cooking',27],['pets',29],['misc',55]]) {
      await select(id); assert.equal(await rows.count(), size); assert.equal(count(id), 1);
    }
    cases.push('ALL_NINE_SERVER_SUBSETS');
    await select('popular'); await rows.first().fill('2'); await rows.first().dispatchEvent('input');
    await select('weapons'); assert.equal(await rows.first().inputValue(), '0');
    await select('popular'); assert.equal(await rows.first().inputValue(), '0');
    assert.equal(count('popular'), 1); assert.equal(count('weapons'), 1);
    cases.push('CACHED_SWITCH0_SELECTION_CLEAR');
    await page.locator('#close').click(); await page.locator('#open').click(); await settled();
    assert.equal(await rows.count(), 8); assert.equal(count('popular'), 1);
    cases.push('REOPEN_STATE_ONLY_CACHE_REUSE');
    const beforeTransaction = metrics().length, posts = fixture.metrics.postCount;
    const wallet = page.locator('.town-service-foot > span').first();
    const readZeny = async () => Number((await wallet.textContent()).replace(/[^0-9]/g, ''));
    const buyRow = rows.first().locator('xpath=ancestor::*[contains(@class,"town-service-trade-row")][1]');
    const buyName = (await buyRow.locator('.town-service-trade-name').textContent()).trim();
    const buyPrice = Number((await buyRow.locator('.town-service-price').textContent()).replace(/[^0-9]/g, ''));
    const buyQty = 2, itemId = Number(await rows.first().getAttribute('data-item-id'));
    const bagCount = async () => page.evaluate(n => [...document.querySelectorAll('.town-service-bag-grid .town-service-slot')]
      .map(b => b.getAttribute('aria-label').match(/^背包 (.+) (\d+) 個/)).filter(m => m && m[1] === n).reduce((t, m) => t + Number(m[2]), 0), buyName);
    const zenyBeforeBuy = await readZeny(), bagBeforeBuy = await bagCount();
    assert.ok(zenyBeforeBuy > 0 && buyPrice > 0, JSON.stringify({ zenyBeforeBuy, buyPrice }));
    await rows.first().fill(String(buyQty)); await rows.first().dispatchEvent('input');
    await page.locator('.town-service-foot button.primary').click();
    await page.waitForFunction(() => window.fixture.controller.state === 'CONFIRMED');
    assert.equal(fixture.metrics.postCount, posts + 1);
    const buyIntent = fixture.metrics.intents.at(-1);
    assert.equal(buyIntent.action, 'service_shop_buy'); assert.equal(buyIntent.itemId, itemId); assert.equal(buyIntent.quantity, buyQty);
    const readbacks = metrics().slice(beforeTransaction);
    assert.ok(readbacks.length > 0 && readbacks.every(r => r.category === null && r.buyRows === 0 && r.status === 200 && r.bytes > 0), 'BUY requires non-empty state readback');
    assert.equal(count('popular'), 1);
    assert.match(await page.locator('#merchantStatus').textContent(), /資料已更新/);
    const zenyAfterBuy = await readZeny(), bagAfterBuy = await bagCount();
    assert.equal(zenyAfterBuy, zenyBeforeBuy - buyPrice * buyQty, `DOM Zeny ${zenyBeforeBuy} -> ${zenyAfterBuy}, expected -${buyPrice * buyQty}`);
    assert.equal(bagAfterBuy, bagBeforeBuy + buyQty, `DOM backpack ${buyName} ${bagBeforeBuy} -> ${bagAfterBuy}, expected +${buyQty}`);
    report.buyEffect = { itemId, buyName, buyPrice, buyQty, zenyBeforeBuy, zenyAfterBuy, bagBeforeBuy, bagAfterBuy };
    cases.push('BUY_RECEIPT_STATE_READBACK_NO_CATEGORY_FETCH');
    await page.getByRole('tab', { name: '販賣', exact: true }).click();
    assert.equal(await page.locator('[aria-label="商品分類"]').isVisible(), false);
    const beforeSell = metrics().length;
    const sellBefore = await page.evaluate(() => {
      const snapshot = window.fixture.controller.snapshot, row = snapshot.shops[0].sell[0];
      const slot = snapshot.inventory.find(item => item.itemId === row.itemId && item.inventoryIndex === row.inventoryIndex);
      return { itemId: row.itemId, index: row.inventoryIndex, amount: slot.amount, unitPrice: row.unitPrice,
        zeny: snapshot.zeny, generation: snapshot.inventoryGeneration };
    });
    await rows.first().fill('1'); await rows.first().dispatchEvent('input');
    await page.locator('.town-service-foot button.primary').click();
    await page.waitForFunction(() => !window.fixture.controller.pending && !window.fixture.controller.busy);
    const sellAfter = await page.evaluate(({ itemId, index }) => {
      const controller = window.fixture.controller, snapshot = controller.snapshot;
      return { state: controller.state, zeny: snapshot.zeny,
        amount: snapshot.inventory.find(item => item.itemId === itemId && item.inventoryIndex === index)?.amount ?? 0 };
    }, sellBefore);
    assert.equal(sellAfter.state, 'CONFIRMED');
    const sellReadbacks = metrics().slice(beforeSell);
    assert.ok(sellReadbacks.length > 0, 'SELL requires authoritative state readback');
    assert.ok(sellReadbacks.every(r => r.category === null && r.buyRows === 0));
    assert.equal(fixture.metrics.intents.at(-1).action, 'service_shop_sell');
    assert.equal(fixture.metrics.intents.at(-1).inventoryIndex, sellBefore.index);
    assert.equal(fixture.metrics.intents.at(-1).inventoryGeneration, sellBefore.generation);
    assert.equal(sellAfter.zeny, sellBefore.zeny + sellBefore.unitPrice);
    assert.equal(sellAfter.amount, sellBefore.amount - 1);
    cases.push('SELL_SLOT_GENERATION_STATE_READBACK');
    await page.getByRole('tab', { name: '購買', exact: true }).click();
    await config({ version: true }); await page.locator('#refresh').click(); await settled();
    assert.equal(count('popular'), 2); assert.equal(count('armor'), 1);
    cases.push('CONTENT_VERSION_INVALIDATES_NO_PREFETCH');
    await config({ fail: 'armor' }); await select('armor');
    assert.equal(await rows.count(), 0);
    assert.match(await page.locator('#merchantStatus').textContent(), /讀取失敗/);
    await page.getByRole('button', { name: '重試分類', exact: true }).click(); await settled();
    assert.equal(await rows.count(), 73); assert.equal(count('armor'), 3);
    cases.push('ERROR_RETRY');
    // Deterministic gate: the earlier weapons response is held until the later consumables one completed.
    const raceStart = fixture.metrics.raceLog.length, weaponsCount = count('weapons');
    await config({ hold: 'weapons' });
    await category('weapons').click(); await category('consumables').click();
    await page.waitForFunction(() => window.fixture.controller.category === 'consumables' && !window.fixture.controller.categoryLoading);
    await page.waitForTimeout(100);
    await config({ release: 'weapons' });
    await page.waitForFunction(() => !window.fixture.controller.inflight.size);
    await page.waitForTimeout(200);
    const raceLog = fixture.metrics.raceLog.slice(raceStart);
    const w = raceLog.find(r => r.category === 'weapons'), c = raceLog.find(r => r.category === 'consumables');
    assert.ok(w && c, JSON.stringify(raceLog));
    const race = { requestOrder: ['weapons', 'consumables'], completionOrder: [...raceLog].sort((x, y) => x.end - y.end).map(r => r.category),
      overlapMs: Math.min(w.end, c.end) - Math.max(w.start, c.start), weaponsStart: w.start, weaponsEnd: w.end, consumablesStart: c.start, consumablesEnd: c.end };
    assert.ok(w.start < c.start && c.end < w.end && race.overlapMs > 0 && w.end - c.start < 1500, JSON.stringify(race));
    report.race = race; console.log('RACE_ORDER ' + JSON.stringify(race));
    assert.equal(await rows.count(), 15, 'stale weapons response must not replace the latest consumables request');
    assert.equal(await category('consumables').getAttribute('aria-selected'), 'true');
    assert.equal(await category('weapons').getAttribute('aria-selected'), 'false');
    assert.equal(await page.evaluate(() => window.fixture.controller.category), 'consumables');
    assert.equal(count('weapons'), weaponsCount + 1); await select('weapons'); assert.equal(count('weapons'), weaponsCount + 1);
    cases.push('FAST_SWITCH_OUT_OF_ORDER_CACHE');
    // Use one real character identity with distinct synthetic auth sessions.
    await page.evaluate(() => window.fixture.controller.reset());
    assert.equal(await rows.count(), 0);
    assert.equal(await page.locator('.town-service-foot button.primary').isDisabled(), true);
    await config({ session: `${device.name}-new-session` }); await page.locator('#refresh').click(); await settled();
    assert.equal(await rows.count(), 8); assert.equal(count('popular'), 3);
    cases.push('SESSION_ISOLATION');
    await page.locator('#logout').click();
    assert.equal(await page.evaluate(() => window.fixture.controller.cache.size), 0);
    await page.locator('#open').click(); await settled(); assert.equal(count('popular'), 4);
    cases.push('LOGOUT_CLEAR');
    await select('misc'); assert.equal(await rows.count(), 55);
    const layout = await page.evaluate(() => {
      const frame = document.querySelector('.shop-scene > .town-service-window'), r = frame.getBoundingClientRect();
      const strip = document.querySelector('[aria-label="商品分類"]'), category = strip.getBoundingClientRect();
      const buttons = [...strip.querySelectorAll('[data-category]')].map(b => b.getBoundingClientRect());
      return { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        frameLeft: r.left, frameRight: r.right, categoryRight: category.right, categoryHeight: category.height,
        clippedCategories: buttons.filter(b => b.left < category.left - 1 || b.right > category.right + 1).length,
        truncatedLabels: [...strip.querySelectorAll('[data-category]')].filter(b => b.scrollWidth > b.clientWidth + 1).length,
        selectedVisible: (() => { const a = strip.querySelector('[aria-selected="true"]').getBoundingClientRect();
          return a.left >= category.left - 1 && a.right <= category.right + 1; })(),
        rowCounts: Object.values(Object.groupBy(buttons, b => Math.round(b.top))).map(g => g.length),
        columnXs: [...new Set(buttons.map(b => Math.round(b.left)))].sort((x, y) => x - y),
        alignedButtons: (() => { const xs = [...new Set(buttons.slice(0, 3).map(b => Math.round(b.left)))];
          return buttons.filter(b => xs.some(x => Math.abs(x - b.left) <= 1)).length; })(),
        categoryRows: new Set(buttons.map(b => Math.round(b.top))).size,
        listHeight: document.querySelector('.town-service-trade-list').getBoundingClientRect().height,
        rows: document.querySelectorAll('.town-service-trade-row').length };
    });
    assert.ok(layout.scrollWidth <= device.width + 1, JSON.stringify(layout));
    assert.ok(layout.frameLeft >= 0 && layout.frameRight <= device.width + 1, JSON.stringify(layout));
    if (device.name === 'desktop') {
      assert.ok(layout.clippedCategories === 0 && layout.categoryRows === 3 && layout.truncatedLabels === 0, JSON.stringify(layout));
      assert.deepEqual(layout.rowCounts, [3, 3, 3], JSON.stringify(layout));
      assert.equal(layout.columnXs.length, 3, JSON.stringify(layout));
      assert.ok(layout.alignedButtons === 9, JSON.stringify(layout));
    }
    else assert.ok(layout.categoryRows === 1 && layout.categoryHeight <= 40, JSON.stringify(layout));
    assert.ok(layout.selectedVisible && layout.listHeight >= 100, JSON.stringify(layout));
    assert.deepEqual(errors, []);
    assert.ok(metrics().every(r => r.buyRows <= 106));
    await page.screenshot({ path: join(output, `${device.name}.png`), fullPage: true });
    report.cases.push({ device: device.name, result: 'PASS', cases, layout, catalogRequests: metrics().map(r => ({...r})), errors });
    await context.close();
  }
  report.result = 'PASS'; report.firstBrokenLayer = null;
} catch (error) { report.error = error.stack; process.exitCode = 1; }
finally {
  await browser?.close(); await new Promise(r => fixture.server.close(r));
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, firstBrokenLayer: report.firstBrokenLayer, devices: report.cases.map(c => c.device), evidence: join(output, 'report.json'), error: report.error }, null, 2));
}
