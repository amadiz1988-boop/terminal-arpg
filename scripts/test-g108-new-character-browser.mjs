// G8L-108 isolated real-app Browser: a brand-new account creates a character through the real
// form, lands outside the South Gate and enters the game with no novice quest or onboarding call.
// Real index.html/app.js; synthetic HTTP authority. Not Native, MariaDB, TEST_PLAYER or Production.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
const repo = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const index = process.argv.indexOf('--output');
assert.ok(index > 0, 'An explicit non-production evidence --output is required');
const output = path.resolve(process.argv[index + 1]);
assert.ok(!/ghost-island-production/i.test(output));
fs.mkdirSync(output, {recursive: true});
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
const results = [], errors = [], consoleErrors = [];
let browser, pass = false;
try {
  browser = await chromium.launch({headless: true, channel: process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
  for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    const fixture = createFixture({realPage, services: [], newAccount: true});
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${fixture.server.address().port}`;
    const context = await browser.newContext({viewport}); const page = await context.newPage();
    const w = viewport.width;
    page.on('pageerror', e => errors.push({width: w, error: e.stack}));
    page.on('response', r => { if (r.status() >= 400) errors.push({width: w, url: r.url(), status: r.status()}); });
    let offline = false; // the reconnect step disconnects on purpose; only that window's network errors are expected
    page.on('console', m => { if (m.type() === 'error' && !(offline && /ERR_INTERNET_DISCONNECTED/.test(m.text())))
      consoleErrors.push({width: w, error: m.text()}); });
    const step = name => results.push({width: w, step: name, result: 'PASS'});
    const shot = name => page.screenshot({path: path.join(output, `${w}-${name}.png`), fullPage: false});
    const enterGame = async () => {
      await page.locator('#selectEnter').waitFor({state: 'visible'}); await page.locator('#selectEnter').click();
      await page.locator('#game:not(.hidden)').waitFor();
      await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
    };
    const quiet = async () => {
      await page.waitForTimeout(2500);
      assert.deepEqual(fixture.metrics.onboardingRequests, []);
      assert.deepEqual(fixture.metrics.questRequests, []);
    };
    try {
      await page.goto(origin);
      await page.locator('#characterForm:not(.hidden)').waitFor();
      await page.locator('#characterName').fill('G108South');
      await shot('create-form');
      await page.locator('#characterForm button[type="submit"]').click();
      await enterGame();
      assert.equal(fixture.metrics.createPosts.length, 1);
      assert.equal(fixture.metrics.createPosts[0].name, 'G108South');
      step('real create form posts once and the character enters the game');
      await quiet();
      const nav = await page.locator('#game .tabs > button[data-tab]').evaluateAll(b => b.map(x => x.dataset.tab));
      assert.deepEqual(nav, ['hunt', 'quests', 'character', 'skills', 'equipment', 'inventory', 'mapInfo', 'rankings', 'system']);
      assert.match(await page.locator('#game .tabs > button[data-tab="quests"]').textContent(), /世界樹/);
      assert.equal(await page.locator('#quests .legacy-retired').isVisible(), false);
      assert.equal(await page.locator('.job-change-window').isVisible(), false);
      assert.match(await page.locator('#game').innerText(), /普隆德拉原野|prt_fild08/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot('first-entry');
      step('first entry at the South Gate field: no onboarding/quest request, 9-slot nav, quest UI hidden, no overflow');
      await page.reload(); await enterGame(); await quiet();
      assert.equal(fixture.metrics.createPosts.length, 1);
      step('refresh right after first entry: no new creation, onboarding or quest request');
      offline = true; await context.setOffline(true); await page.waitForTimeout(800); await context.setOffline(false);
      await page.waitForTimeout(300); offline = false;
      await page.reload(); await enterGame(); await quiet();
      step('reconnect: same character, still no onboarding or quest request');
      await page.locator(`#game .tabs > button[data-tab="quests"]`).isVisible() || await page.locator('.nav-more-button').click();
      await page.locator('#game .tabs > button[data-tab="quests"]').click();
      await page.locator('#quests.active .world-tree-portal').waitFor();
      assert.deepEqual(await page.locator('.world-tree-portal > button b').allTextContents(), ['商人', '倉庫', '精煉', '卡片合成', '轉職']);
      await shot('world-tree');
      step('World Tree portal intact for the new character');
    } catch (error) { await shot('failure'); errors.push({width: w, error: error.stack}); throw error; }
    finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
  }
  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  pass = true;
} finally {
  await browser?.close();
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({result: pass ? 'PASS' : 'FAIL',
    layer: 'ISOLATED_REAL_APP_BROWSER', results, errors, consoleErrors, nativeAuthority: 'MOCK_ONLY',
    note: 'Creation, spawn and direct Auto Farm authority are Dashboard/Native; this proves the Browser path only',
    productionTouched: false}, null, 2));
}
console.log(`G108_NEW_CHARACTER_BROWSER PASS steps=${results.length}`);
