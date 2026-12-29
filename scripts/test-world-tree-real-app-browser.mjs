// Real committed index.html + unmodified app.js + generated registrations.
// The HTTP authority is isolated and synthetic. This is not Native or Production acceptance.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {run, apply, WEB_PATHS} from './world-tree-service-gen.mjs';
import {createFixture} from './world-tree-browser-fixture.mjs';
const repo = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const index = process.argv.indexOf('--output');
assert.ok(index > 0, 'An explicit non-production evidence --output is required');
const output = path.resolve(process.argv[index + 1]);
const identityTimeoutOnly=process.argv.includes('--identity-timeout-only');
const restoreOnly=process.argv.includes('--restore-only') || identityTimeoutOnly;
assert.ok(!/ghost-island-production/i.test(output));
fs.mkdirSync(output, {recursive: true});
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'world-tree-real-app-'));
const web = path.join(temp, 'web'), configs = path.join(temp, 'configs');
const results = [], errors = [], consoleErrors = [], missingAssets = new Set();
let browser, pass = false;
const hash = r => createHash('sha256').update(fs.readFileSync(path.join(repo, r))).digest('hex');
const sourceHashes = Object.fromEntries(['ops/ro-stack/dashboard/app.js', WEB_PATHS.dashboard,
  'ops/ro-stack/dashboard/service-entry.mjs','ops/ro-stack/dashboard/service-entry-session.mjs',
  'ops/ro-stack/dashboard/world-tree/core.mjs', 'ops/ro-stack/dashboard/world-tree/handlers/item_exchange.mjs'].map(r => [r, hash(r)]));
const copy = r => { const to = path.join(web, r); fs.mkdirSync(path.dirname(to), {recursive: true}); fs.cpSync(path.join(repo, r), to, {recursive: true}); };
try {
  for (const r of [WEB_PATHS.index, WEB_PATHS.dashboard, 'ops/ro-stack/dashboard/world-tree',
    'ops/ro-stack/dashboard/refine-contract.mjs', 'ops/ro-stack/world-tree-services']) copy(r);
  fs.mkdirSync(path.join(web, 'scripts')); fs.mkdirSync(configs);
  const a = JSON.parse(fs.readFileSync(path.join(repo, 'ops/ro-stack/world-tree-services/examples/exchange_test_a.json')));
  fs.writeFileSync(path.join(configs, 'exchange_pending.json'), JSON.stringify({...a, serviceId: 'exchange_pending',
    npcId: 'G8L_WtPending', title: '未開放測試', position: {x: 29, y: 24, approachX: 29, approachY: 23}, open: 'DISABLED', fee: {status: 'PENDING'}}));
  fs.writeFileSync(path.join(configs, 'exchange_test_a.json'), JSON.stringify(a));
  const generate = async () => { const r = await run({webRoot: web, profile: 'test', extraDirs: [configs]}); assert.deepEqual(r.errors, []); apply(r); return r; };
  await generate();
  browser = await chromium.launch({headless: true, channel: process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
  for (const phase of restoreOnly?['A']:['A', 'A+B']) {
    if (phase === 'A+B') {
      fs.copyFileSync(path.join(repo, 'ops/ro-stack/world-tree-services/examples/exchange_test_b.json'), path.join(configs, 'exchange_test_b.json'));
      const r = await generate();
      const changes = r.plan.filter(i => ['CREATE', 'UPDATE'].includes(i.action));
      assert.ok(changes.every(i => ['FULL', 'BLOCK'].includes(i.mode)));
      fs.writeFileSync(path.join(output, 'second-npc-file-set.json'), JSON.stringify({addedConfig: 'exchange_test_b.json',
        generatedChanges: [...new Set(changes.map(i => i.path))], newCoreFiles: [], sourceHashes}, null, 2));
    }
    const registryPath = path.join(web, WEB_PATHS.registry);
    const registry = await import(pathToFileURL(registryPath).href + '?phase=' + phase);
    const realPage = {index: fs.readFileSync(path.join(web, WEB_PATHS.index), 'utf8'), registry: fs.readFileSync(registryPath, 'utf8')};
    for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
      let stateGate=null,releaseState;
      const fixture = createFixture({realPage, services: registry.WORLD_TREE_SERVICES,beforeState:()=>stateGate});
      await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
      const origin = `http://127.0.0.1:${fixture.server.address().port}`;
      const context = await browser.newContext({viewport}); const page = await context.newPage();
      page.on('pageerror', e => errors.push({phase, width: viewport.width, error: e.stack}));
      page.on('response', response => { if (response.status() >= 400) errors.push({phase, width: viewport.width, url: response.url(), status: response.status()}); });
      page.on('console', m => { if (m.type() === 'error') consoleErrors.push({phase, width: viewport.width, error: m.text()}); });
      const step = name => results.push({phase, width: viewport.width, step: name, result: 'PASS'});
      const shot = name => page.screenshot({path: path.join(output, `${phase.replace('+', '-')}-${viewport.width}-${name}.png`), fullPage: true});
      // G8L-108: template services are World Tree portal entries; G95 nav keeps its slots.
      const navTab = async id => {
        const tab = page.locator(`#game .tabs > button[data-tab="${id}"]`);
        if (await tab.isVisible()) await tab.click(); else await tab.evaluate(el => el.click()); // off-bar pages have no phone entrance until P1-C/D/F (P1-B retired the 更多 drawer): DOM click
      };
      const enter = async id => {
        await navTab('quests'); await page.locator(`.world-tree-portal [data-tab="${id}"]`).click();
        await page.locator(`#${id} .world-tree-scene`).waitFor();
      };
      try {
        await page.goto(origin);
        await page.locator('#selectEnter').waitFor({state: 'visible'}); await page.locator('#selectEnter').click();
        await page.locator('#game:not(.hidden)').waitFor();
        await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
        for (const id of ['merchant', 'refine', 'kafra', 'card_synthesis'])
          assert.equal(await page.locator(`#game .tabs > [data-tab="${id}"]`).count(), 0, id);
        for (const id of ['merchant', 'refine', 'kafra', 'card_synthesis', 'job_change', 'exchange_test_a'])
          assert.equal(await page.locator(`.world-tree-portal [data-tab="${id}"]`).count(), 1, id);
        assert.equal(await page.locator('[data-tab="exchange_test_b"]').count(), phase === 'A+B' ? 1 : 0);
        assert.equal(await page.locator('[data-tab="exchange_pending"]').count(), 0);
        step('real app identity; services only in World Tree portal; enabled entries listed once; pending absent');
        if(identityTimeoutOnly){
          await page.evaluate(()=>sessionStorage.setItem('service-entry-view-9','EXCHANGE_TEST_A'));
          stateGate=new Promise(r=>{releaseState=r;});
          await page.reload();await page.locator('#selectEnter').waitFor({state:'visible'});await page.locator('#selectEnter').click();
          await page.waitForFunction(()=>document.querySelector('#exchange_test_a')?.dataset.serviceRestoreState==='WAITING_IDENTITY');
          assert.equal(fixture.metrics.entryPosts.length,0);
          await page.waitForFunction(()=>document.querySelector('#exchange_test_a')?.dataset.serviceError==='SERVICE_IDENTITY_WAIT_TIMEOUT');
          assert.equal(await page.locator('#exchange_test_a').evaluate(n=>n.classList.contains('active')),true,
            'identity failure must remain on the restored service page');
          assert.equal(await page.locator('#hunt').count(),0,'Farm and its combat log must stay isolated on restore failure');
          assert.equal(await page.locator('#exchange_test_a .service-entry-status').isVisible(),true);
          assert.equal(fixture.metrics.entryPosts.length,0);
          assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('service-entry-film-active')),false);
          await page.locator('#exchange_test_a .service-entry-retry').click();
          assert.equal(fixture.metrics.entryPosts.length,0,'retry before exact identity must not admit a command');
          step('held real-app identity expires into visible service failure with no command or Farm/log fallback');
          await shot('identity-timeout');
          stateGate=null;releaseState();
          await page.waitForFunction(()=>window.getServiceEntryIdentity?.()===9);
          assert.equal(fixture.metrics.entryPosts.length,0,'late identity must not repeat initial restore');
          await page.locator('#exchange_test_a .service-entry-retry').click();
          await page.locator('#exchange_test_a .world-tree-scene').waitFor();
          assert.equal(fixture.metrics.entryPosts.length,1);
          assert.equal(await page.locator('#hunt').count(),0);
          step('late identity waits for explicit retry; retry uses normal authoritative receipt/readback gates');
          continue;
        }
        if(restoreOnly){
          assert.equal(fixture.metrics.entryPosts.length,0);
          step('fresh real app shell without persisted view has no restore activation');
          await page.evaluate(()=>sessionStorage.setItem('service-entry-view-9','EXCHANGE_TEST_A'));
          stateGate=new Promise(r=>{releaseState=r;});
          await page.reload();await page.locator('#selectEnter').waitFor({state:'visible'});await page.locator('#selectEnter').click();
          await page.waitForFunction(()=>document.querySelector('#exchange_test_a')?.dataset.serviceRestoreState==='WAITING_IDENTITY');
          assert.equal(await page.evaluate(()=>Number.isSafeInteger(Number(window.getServiceEntryIdentity?.()))),false);
          assert.equal(fixture.metrics.entryPosts.length,0);
          assert.equal(await page.locator('#exchange_test_a').getAttribute('data-service-error'),null);
          step('real bootstrap persisted view waits for held authoritative identity; no invalid command');
          stateGate=null;releaseState();
          await page.locator('#exchange_test_a .world-tree-scene').waitFor();
          assert.equal(fixture.metrics.entryPosts.length,1);
          const ready=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('service-entry-ready-9')));
          assert.ok(ready.commandId);
          assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('service-entry-film-active')),false);
          step('identity readiness restores exactly once; validated same-map receipt opens without animation');
          await shot('identity-ready');
          await page.reload();await page.locator('#selectEnter').waitFor({state:'visible'});await page.locator('#selectEnter').click();
          await page.locator('#exchange_test_a .world-tree-scene').waitFor();
          assert.equal(fixture.metrics.entryPosts.length,1);
          assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('service-entry-ready-9')).commandId),ready.commandId);
          await page.evaluate(()=>{window.dispatchEvent(new Event('pagehide'));for(let i=0;i<3;i++)window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
          await page.locator('#exchange_test_a .world-tree-scene').waitFor();
          assert.equal(fixture.metrics.entryPosts.length,1);
          assert.equal(await page.locator('#exchange_test_a .world-tree-scene').count(),1);
          step('READY refresh and repeated BFCache event restore keep commandId; no new POST or duplicate surface');
        }
        await enter('exchange_test_a');
        assert.match(await page.locator('.world-tree-fee').textContent(), /500 Zeny/);
        await page.locator('.world-tree-submit').click();
        await page.locator('.town-service-quantity-window button.primary').dblclick();
        await page.locator('.world-tree-reveal').waitFor(); await page.locator('.world-tree-reveal').click();
        const result = await page.locator('.world-tree-result-body').textContent();
        assert.equal(fixture.metrics.posts, 1); assert.deepEqual(Object.values(fixture.metrics.executions), [1]);
        assert.match(await page.locator('.world-tree-notice').textContent(), /背包與 Zeny 已核對/);
        step('A confirms through actual service-entry and shared core; double confirm sends once; skip shows result');
        await shot('result-a');
        await page.evaluate(() => window.ServiceEntryContext.close());
        assert.equal(await page.locator('.world-tree-scene').count(), 0);
        // User, 12/24: leaving any service lands on the World Tree page; its card opens the service again.
        assert.equal(await page.locator('#quests').evaluate(n => n.classList.contains('active')), true);
        await enter('exchange_test_a'); await page.locator('.world-tree-result-body').waitFor();
        assert.equal(await page.locator('.world-tree-result-body').textContent(), result);
        assert.equal(fixture.metrics.posts, 1); step('modal closes and reopens with the same kept receipt');
        await page.locator('.world-tree-acknowledge').click();
        if (phase === 'A+B') {
          // Test-only prerequisite: example B consumes item 914 (examples/exchange_test_b.json).
          fixture.state.inventory.push({inventoryIndex: 6, itemId: 914, amount: 5, equipMask: 0});
          await enter('exchange_test_b');
          assert.match(await page.locator('.world-tree-fee').textContent(), /1,200 Zeny/);
          await page.locator('.world-tree-submit').click(); await page.locator('.town-service-quantity-window button.primary').click();
          await page.locator('.world-tree-reveal').waitFor(); await page.locator('.world-tree-reveal').click();
          assert.equal(fixture.metrics.posts, 2); assert.equal(fixture.state.zeny, 8300);
          step('B shares handler and core; B fee 1200 exact; source hashes unchanged');
          await page.locator('.world-tree-acknowledge').click();
          // Restore test-only prerequisites for an independent ambiguous-result case.
          fixture.state.inventory = [{inventoryIndex: 0, itemId: 909, amount: 7, equipMask: 0}];
        }
        fixture.state.mode = 'UNKNOWN'; fixture.state.delayMs = 0;
        await enter('exchange_test_a');
        await page.locator('.world-tree-submit').click(); await page.locator('.town-service-quantity-window button.primary').click();
        await page.waitForFunction(() => document.querySelector('.world-tree-scene')?.dataset.state === 'PENDING_VERIFICATION');
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('world-tree-pending-exchange_test_a-9')));
        const posts = fixture.metrics.posts;
        assert.ok(saved.commandId); // kept under its id: what the refresh below asks for again
        await page.reload(); await page.locator('#selectEnter').waitFor({state: 'visible'}); await page.locator('#selectEnter').click();
        await page.waitForFunction(() => document.querySelector('.world-tree-scene')?.dataset.state === 'PENDING_VERIFICATION');
        const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('world-tree-pending-exchange_test_a-9')));
        assert.equal(kept.commandId, saved.commandId); assert.equal(fixture.metrics.posts, posts);
        assert.equal(await page.locator('.world-tree-submit').isDisabled(), true);
        // The POST answer already said UNKNOWN and the result is pushed: the reopened page asks for that same id, and besides it only for its own way in.
        const asked = fixture.metrics.pollIds, entries = fixture.metrics.entryPosts.map(p => p.commandId);
        assert.ok(asked.includes(saved.commandId) && asked.every(id => id === saved.commandId || entries.includes(id)), JSON.stringify({asked, saved: saved.commandId, entries}));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        step('pending verification survives refresh; same request asked; no resend; no overflow');
        await shot('pending-verification');
        fixture.metrics.missingAssets.forEach(p => missingAssets.add(p));
      } catch (error) { await shot('failure'); errors.push({phase, width: viewport.width, error: error.stack,
        dom: await page.evaluate(() => ({auth: document.querySelector('#authError')?.textContent,
          service: document.querySelector('.panel.active')?.dataset.serviceError}))}); throw error; }
      finally { releaseState?.();await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
    }
  }
  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  for (const [r, expected] of Object.entries(sourceHashes)) assert.equal(hash(r), expected, r + ' changed');
  pass = true;
} finally {
  await browser?.close();
  fs.rmSync(temp, {recursive: true, force: true});
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({result: pass ? 'PASS' : 'FAIL',
    layer: 'ISOLATED_REAL_APP_BROWSER', sourceHashes, results, errors, consoleErrors,
    missingAssets: [...missingAssets], assetCoverage: 'NOT_MEASURED; unavailable private media receive empty 204 responses',
    nativeAuthority: 'MOCK_ONLY', productionTouched: false, restoreOnly, identityTimeoutOnly,
    skillArtwork:'NOT_MEASURED; explicit empty fixture skill index',BFCache:'actual app persisted-event replay; browser cache eligibility NOT_MEASURED',
    tempCleanup: !fs.existsSync(temp)}, null, 2));
}
console.log(`WORLD_TREE_REAL_APP_BROWSER PASS steps=${results.length}`);
