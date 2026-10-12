import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.KAFRA_BROWSER_ORIGIN || 'http://127.0.0.1:8926';
if (new URL(origin).hostname !== '127.0.0.1' || new URL(origin).port !== '8926') throw new Error('ISOLATED_FIXTURE_ONLY');
const output = new URL('../.local/kafra-browser/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.KAFRA_BROWSER_CHANNEL || 'msedge' });
const evidence = [];
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    async function reset(mode) {
      await context.request.get(`${origin}/test/reset?mode=${mode}`);
      await page.goto(origin); await page.evaluate(() => sessionStorage.clear()); await page.reload();
      await page.getByRole('button', { name: '倉庫', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#kafra').dataset.state === 'READY');
      assert.equal(await page.locator('.kafra-line').count(), 4);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    async function wait(state) { await page.waitForFunction(s => document.querySelector('#kafra').dataset.state === s, state); }
    await reset('CONFIRMED');
    await page.getByRole('spinbutton', { name: '背包欄位 4 數量' }).fill('2');
    await page.locator('[data-operation="DEPOSIT"][data-index="4"]').dblclick();
    await wait('WAITING_CONFIRMATION');
    assert.equal(await page.locator('[data-operation]:enabled').count(), 0);
    await wait('CONFIRMED');
    let metrics = await (await context.request.get(`${origin}/metrics`)).json();
    assert.equal(metrics.posts, 1); assert.equal(metrics.intents[0].inventoryIndex, 4);
    assert.equal(metrics.intents[0].itemIdentity.refine, 1);
    assert.equal(metrics.view.inventory[1].amount, 3); assert.equal(metrics.view.storage[1].amount, 6);
    assert.match(await page.locator('#kafraContent').innerText(), /精煉 \+1/);
    await page.locator('[data-operation="WITHDRAW"][data-index="3"]').click(); await wait('CONFIRMED');
    metrics = await (await context.request.get(`${origin}/metrics`)).json();
    assert.equal(metrics.posts, 2); assert.equal(metrics.intents[1].storageIndex, 3);
    assert.equal(metrics.view.inventory[1].amount, 4); assert.equal(metrics.view.storage[1].amount, 5);
    await page.screenshot({ path: new URL(`confirmed-${viewport.width}.png`, output).pathname.replace(/^\/([A-Z]:)/, '$1'), fullPage: true });
    evidence.push({ viewport, case: 'deposit_withdraw_exact_slot_double_click_dual_readback', pass: true });
    for (const mode of ['STALE_INVENTORY_GENERATION','STALE_STORAGE_GENERATION','STORAGE_FULL','INVENTORY_FULL','OVERWEIGHT']) {
      await reset(mode); await page.locator('[data-operation="WITHDRAW"][data-index="3"]').click(); await wait('REJECTED');
      metrics = await (await context.request.get(`${origin}/metrics`)).json();
      assert.equal(metrics.posts, 1); assert.equal(metrics.view.storage[1].amount, 4);
      assert.ok((await page.locator('#kafraStatus').innerText()).includes('交易遭拒絕'));
      evidence.push({ viewport, case: mode, pass: true });
    }
    await reset('FULL'); assert.match(await page.locator('#kafraCapacity').innerText(), /2 \/ 2/);
    assert.equal(await page.locator('[data-operation="DEPOSIT"]:enabled').count(), 2);
    evidence.push({ viewport, case: 'full_capacity_display_native_admission', pass: true });
    await reset('UNCERTAIN'); await page.locator('[data-operation="DEPOSIT"][data-index="4"]').click(); await wait('UNCERTAIN');
    const oldId = (await (await context.request.get(`${origin}/metrics`)).json()).intents[0].commandId;
    await page.reload(); await page.getByRole('button', { name: '倉庫', exact: true }).click(); await wait('UNCERTAIN');
    await page.getByRole('button', { name: '檢查交易結果' }).click(); await wait('UNCERTAIN');
    metrics = await (await context.request.get(`${origin}/metrics`)).json();
    assert.equal(metrics.posts, 1); assert.equal(metrics.intents[0].commandId, oldId);
    assert.equal(await page.locator('[data-operation]:enabled').count(), 0);
    await page.screenshot({ path: new URL(`uncertain-${viewport.width}.png`, output).pathname.replace(/^\/([A-Z]:)/, '$1'), fullPage: true });
    evidence.push({ viewport, case: 'uncertain_reload_same_command_no_retry', pass: true });
    assert.deepEqual(errors, []); await context.close();
  }
} finally { await browser.close(); }
await writeFile(new URL('results.json', output), JSON.stringify({ type: 'SYNTHETIC_BROWSER_PRESENTATION_ONLY', realTransaction: 'NOT_RUN', evidence }, null, 2));
console.log(`KAFRA_BROWSER_PRESENTATION_PASS cases=${evidence.length} desktop=1440x1000 mobile=390x844 real_transaction=NOT_RUN`);
