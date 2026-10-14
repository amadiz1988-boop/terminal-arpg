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
    await rows.first().fill('1'); await rows.first().dispatchEvent('input');
    await page.locator('.town-service-foot button.primary').click();
    await page.waitForFunction(() => window.fixture.controller.state === 'CONFIRMED');
    assert.equal(fixture.metrics.postCount, posts + 1);
    assert.ok(metrics().slice(beforeTransaction).every(r => r.category === null && r.buyRows === 0));
    assert.equal(count('popular'), 1);
    assert.match(await page.locator('#merchantStatus').textContent(), /資料已更新/);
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
    await config({ delay: { category: 'weapons', ms: 350 } });
    await category('weapons').click(); await category('consumables').click(); await settled();
    await page.waitForTimeout(450);
    assert.equal(await rows.count(), 15); assert.equal(await category('consumables').getAttribute('aria-selected'), 'true');
    const weaponsCount = count('weapons'); await select('weapons'); assert.equal(count('weapons'), weaponsCount);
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
        categoryRows: new Set(buttons.map(b => Math.round(b.top))).size,
        listHeight: document.querySelector('.town-service-trade-list').getBoundingClientRect().height,
        rows: document.querySelectorAll('.town-service-trade-row').length };
    });
    assert.ok(layout.scrollWidth <= device.width + 1, JSON.stringify(layout));
    assert.ok(layout.frameLeft >= 0 && layout.frameRight <= device.width + 1, JSON.stringify(layout));
    if (device.name === 'desktop') assert.ok(layout.clippedCategories === 0 && layout.categoryRows === 3 && layout.truncatedLabels === 0, JSON.stringify(layout));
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
