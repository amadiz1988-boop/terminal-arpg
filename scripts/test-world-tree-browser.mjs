// CI-824-TW World Tree Browser acceptance on the isolated fixture (desktop + mobile).
// PLAYWRIGHT_MODULE=<path to playwright> node scripts/test-world-tree-browser.mjs --output <dir>
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {createFixture} from './world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const outIndex = process.argv.indexOf('--output');
const output = path.resolve(outIndex > 0 ? process.argv[outIndex + 1] : '.local/world-tree-browser');
mkdirSync(output, {recursive: true});
const evidence = [];
const browser = await chromium.launch({headless: true, channel: process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
try {
  for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    const {server, state, metrics} = createFixture();
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const config = body => fetch(base + '/fixture/config', {method: 'POST', body: JSON.stringify(body)});
    const context = await browser.newContext({viewport});
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const shot = name => page.screenshot({path: path.join(output, `${viewport.width}-${name}.png`), fullPage: true});
    const notice = () => page.locator('.world-tree-notice').textContent();
    const step = (name, pass = true) => evidence.push({viewport: viewport.width, step: name, pass});
    try {
      await page.goto(base + '/fixture/page'); await page.waitForFunction(() => window.fixtureReady === true);
      const submit = page.locator('.world-tree-submit');
      assert.match(await page.locator('.world-tree-fee').textContent(), /費用：500 Zeny/);
      assert.equal(await submit.isEnabled(), true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, 'horizontal overflow ' + overflow);
      const box = await submit.boundingBox(); assert.ok(box.height >= 36 && box.width >= (viewport.width < 480 ? 300 : 88));
      await shot('01-selection'); step('fee preview, requirement, enabled confirm, no overflow');

      await submit.click();
      const dialog = page.locator('.town-service-quantity-window');
      assert.match(await dialog.textContent(), /費用：500 Zeny（目前 10,000 Zeny）/);
      await shot('02-confirm'); step('confirm dialog shows server fee and rule');
      // 211 contract: the result arrives by push, so the success path is SUBMITTING -> CONFIRMED. WAITING_CONFIRMATION
      // appears only when the push has not arrived in time and is therefore optional here.
      const admissions = [];
      page.on('response', async r => {
        if (r.request().method() === 'POST' && r.url().endsWith('/ownership/commands')) admissions.push({status: r.status(), body: await r.json()});
      });
      await page.evaluate(() => {
        const scene = document.querySelector('.world-tree-scene'), button = document.querySelector('.world-tree-submit');
        window.__wtStates = [{state: scene.dataset.state, disabled: button.disabled}];
        new MutationObserver(() => window.__wtStates.push({state: scene.dataset.state, disabled: button.disabled}))
          .observe(scene, {attributes: true, attributeFilter: ['data-state']});
      });
      await dialog.locator('button.primary').dblclick();
      await page.waitForFunction(() => window.__wtStates.some(s => s.state === 'SUBMITTING'));
      if (await page.evaluate(() => document.querySelector('.world-tree-scene').dataset.state) === 'SUBMITTING') await shot('03-processing');
      await page.waitForFunction(() => document.querySelector('.world-tree-scene')?.dataset.state === 'CONFIRMED');
      const states = await page.evaluate(() => window.__wtStates);
      const names = states.map(s => s.state);
      assert.ok(names.indexOf('SUBMITTING') >= 0 && names.indexOf('SUBMITTING') < names.lastIndexOf('CONFIRMED'), 'SUBMITTING then CONFIRMED: ' + names);
      assert.equal(names.at(-1), 'CONFIRMED');
      assert.deepEqual(names.filter(n => !['IDLE', 'READY', 'SUBMITTING', 'WAITING_CONFIRMATION', 'CONFIRMED'].includes(n)), [], 'no failure or recovery state on the push path: ' + names);
      assert.ok(states.filter(s => s.state === 'SUBMITTING').every(s => s.disabled === true), 'submit stays disabled while submitting');
      assert.equal(admissions.length, 1); assert.equal(admissions[0].status, 202); assert.equal(admissions[0].body.command.status, 'QUEUED');
      step('double click sends one request; HTTP 202 QUEUED; form locked while submitting; pushed CONFIRMED (' + names.join('>') + ')');

      await page.locator('.world-tree-reveal').waitFor();
      await shot('04-reveal'); await page.locator('.world-tree-reveal').click();
      const result = await page.locator('.world-tree-result-body').textContent();
      const m = await (await fetch(base + '/fixture/metrics')).json();
      assert.equal(m.posts, 1); assert.deepEqual(Object.values(m.executions), [1]);
      assert.deepEqual(m.pollIds, [], 'result came by push, no GET');
      assert.equal(m.commandEvents.length, 1); assert.equal(m.commandEvents[0].command.status, 'CONFIRMED'); assert.ok(m.commandEvents[0].command.receipt);
      const rewarded = m.inventory.find(r => [607, 608, 985].includes(r.itemId)).itemId;
      assert.match(result, /取得：/); assert.match(await notice(), /伺服器已確認結果/);
      await shot('05-result'); step(`reveal skipped; result shown; server executed once (item ${rewarded})`);

      await page.evaluate(() => window.closeService());
      assert.equal(await page.locator('.world-tree-scene').count(), 0);
      await page.evaluate(() => window.openService());
      await page.locator('.world-tree-result-body').waitFor();
      assert.equal(await page.locator('.world-tree-reveal').count(), 0);
      assert.equal(await page.locator('.world-tree-result-body').textContent(), result);
      assert.equal((await (await fetch(base + '/fixture/metrics')).json()).posts, 1);
      step('close and reopen shows the same result without a request or reveal');
      await page.locator('.world-tree-acknowledge').click();
      assert.equal(await page.locator('.world-tree-result-body').count(), 0);
      step('acknowledge clears the kept result');

      await config({mode: 'INVENTORY_FULL', delayMs: 300});
      await submit.click(); await dialog.locator('button.primary').click();
      await page.waitForFunction(() => document.querySelector('.world-tree-scene')?.dataset.state === 'REJECTED');
      assert.match(await notice(), /服務遭拒絕：背包沒有空格；物品與 Zeny 未變動/);
      await shot('06-rejected'); step('Native capacity rejection shown; nothing changed');

      await config({mode: 'DROP_POST'});
      await submit.click(); await dialog.locator('button.primary').click();
      await page.waitForFunction(() => document.querySelector('.world-tree-scene')?.dataset.state === 'PENDING_VERIFICATION');
      assert.match(await notice(), /結果待確認/);
      const postsBefore = (await (await fetch(base + '/fixture/metrics')).json()).posts;
      await page.reload(); await page.waitForFunction(() => window.fixtureReady === true);
      await page.locator('.world-tree-result-body').waitFor({timeout: 15000});
      const after = await (await fetch(base + '/fixture/metrics')).json();
      assert.equal(after.posts, postsBefore, 'reload must not resend');
      assert.ok(Object.values(after.executions).every(n => n === 1));
      await shot('07-recovered'); step('lost response + reload: same command recovered, no resend, executed once');
      await page.locator('.world-tree-acknowledge').click();

      await config({zeny: 100});
      await page.evaluate(() => { window.closeService(); return window.openService(); });
      assert.equal(await page.locator('.world-tree-submit').isDisabled(), true);
      assert.equal(await page.locator('.world-tree-submit').getAttribute('title'), 'Zeny 不足');
      step('insufficient Zeny keeps confirm disabled');

      await config({zeny: 10000, pending: true});
      await page.evaluate(() => { window.closeService(); return window.openService(); });
      assert.match(await notice(), /此服務目前未開放/); assert.equal(await page.locator('.world-tree-submit').isDisabled(), true);
      assert.equal(await page.locator('.world-tree-fee').textContent(), '');
      await shot('08-not-open'); step('fee-pending service never opens');
      assert.deepEqual(errors, []);
    } finally { await context.close(); server.close(); }
  }
} finally { await browser.close(); }
writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
console.log(`WORLD_TREE_BROWSER PASS steps=${evidence.length} layer=ISOLATED_FIXTURE_BROWSER output=${output}`);
