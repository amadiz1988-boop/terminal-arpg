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
      // Glass flow: an account without a character lands on the select page's empty slot first.
      await page.locator('#characterSelectForm:not(.hidden)').waitFor();
      await page.locator('#emptyCharacterSlot').waitFor({state: 'visible'});
      await shot('select-empty');
      await page.getByRole('button', {name: '創造角色'}).click();
      await page.locator('#characterForm:not(.hidden)').waitFor();
      assert.equal(await page.locator('#characterForm [name="targetJob"], #characterForm .create-job').count(), 0);
      assert.doesNotMatch(await page.locator('#characterForm').innerText(), /一轉|志願|劍士|盜賊|超級初心者/);
      for (const sel of ['#characterName', '[name=createSex]', '#hairStyleGrid', '#hairColorSwatches', 'button[type="submit"]'])
        assert.ok(await page.locator('#characterForm ' + sel).count() > 0, sel);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      // Hair picker: all 42 styles at once, original-palette colour swatches, click to apply.
      await page.waitForFunction(() => document.querySelectorAll('#hairStyleGrid .ro-hair-cell').length === 42 &&
        document.querySelector('#hairColorSwatches .ro-hair-swatch')?.style.background);
      const swatchCount = await page.locator('#hairColorSwatches .ro-hair-swatch').count();
      assert.ok(swatchCount === 8 || swatchCount === 9, 'swatches ' + swatchCount);
      await page.locator('#hairStyleGrid [data-hair-style="7"]').click();
      await page.locator('#hairColorSwatches [data-hair-color="4"]').click();
      assert.equal(await page.locator('#hairStyleGrid [aria-checked="true"]').getAttribute('data-hair-style'), '7');
      assert.equal(await page.locator('#hairColorSwatches [aria-checked="true"]').getAttribute('data-hair-color'), '4');
      assert.match(await page.locator('#createPaperdoll').getAttribute('src'), /hair-color\/novice-male-hair-7-c4\.png$/);
      // Only the selected style is recoloured; the rest keep their default colour.
      assert.match(await page.locator('#hairStyleGrid [data-hair-style="7"]').getAttribute('style'), /novice-male-hair-7-c4\.png/);
      assert.match(await page.locator('#hairStyleGrid [data-hair-style="12"]').getAttribute('style'), /novice-male-hair-12-c0\.png/);
      assert.equal(await page.locator('#hairValue').textContent(), '7 / 42');
      assert.ok(await page.locator('#createPaperdoll').evaluate(i => i.complete && i.naturalWidth === 64));
      await page.locator('#characterName').fill('G108South');
      await shot('create-form');
      step('hair picker shows 42 styles and palette swatches; style 7 + colour 4 update preview and grid');
      step('create form has no first-job intent UI; name/sex/hair controls intact; no overflow');
      await page.locator('#characterForm button[type="submit"]').click();
      await enterGame();
      assert.equal(fixture.metrics.createPosts.length, 1);
      assert.equal(fixture.metrics.createPosts[0].name, 'G108South');
      assert.deepEqual(Object.keys(fixture.metrics.createPosts[0]).sort(), ['hair', 'hairColor', 'name', 'sex']);
      assert.equal(fixture.metrics.createPosts[0].hair, 7); assert.equal(fixture.metrics.createPosts[0].hairColor, 4);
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
      // In-game paperdoll: anchored render with the chosen style and colour (no floating legacy head).
      await page.waitForFunction(() => /hair-color\/novice-male-hair-7-c4\.png$/.test(document.querySelector('#paperdollBody')?.getAttribute('src') ?? ''));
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
      const openJob = async scene => {
        const tab = page.locator('#game .tabs > button[data-tab="quests"]');
        if (!await tab.isVisible()) await page.locator('.nav-more-button').click();
        await tab.click(); await page.locator('#quests.active .world-tree-portal').waitFor();
        await page.waitForTimeout(800); // service activation cooldown between the two entries
        await page.locator('.world-tree-portal [data-tab="job_change"]').click();
        await page.locator('#job_change ' + scene).first().waitFor({timeout: 15000});
      };
      // A legacy creation-time intent (thief) is still projected; it must not constrain anything.
      fixture.state.historicalTargetJob = 'thief';
      // Outside-hub travel (Heimdall film + teleport) is covered by the G107 real-app suite; here the
      // character already stands in g8l_hub so 轉職 opens HUB_DIRECT.
      fixture.state.map = 'g8l_hub'; await page.reload(); await enterGame();
      fixture.state.job = {classId: 0, baseLevel: 8, jobLevel: 10};
      await openJob('.job-change-scene');
      const blocked = await page.locator('.job-change-scene').innerText();
      assert.match(blocked, /Base Lv 還需要 2 級/); assert.doesNotMatch(blocked, /Job Lv 還需要|任務|材料|技能點|志願/);
      assert.equal(await page.locator('.job-change-choice').count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot('first-job-level-required');
      step('Novice below Base10/Job10: World Tree 轉職 shows only the exact level gap');
      fixture.state.job = {classId: 0, baseLevel: 10, jobLevel: 10};
      await openJob('.job-change-choice');
      assert.deepEqual(await page.locator('.job-change-choice').allTextContents(), ['劍士', '魔法師', '弓箭手', '服事', '商人', '盜賊']);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot('first-job-choices');
      await page.locator('.job-change-choice', {hasText: '劍士'}).click();
      await page.locator('.job-change-confirm').click();
      await page.locator('.town-service-quantity-window', {hasText: '初心者 → 劍士'}).waitFor();
      await shot('first-job-confirm');
      await page.locator('.town-service-quantity-window button.primary').dblclick();
      await page.locator('.job-change-success', {hasText: '轉職成功：劍士'}).waitFor();
      assert.equal(fixture.metrics.jobPosts.length, 1); assert.equal(fixture.metrics.jobPosts[0].nextJob, 1);
      assert.equal(fixture.state.job.classId, 1);
      assert.deepEqual(fixture.metrics.onboardingRequests, []); assert.deepEqual(fixture.metrics.questRequests, []);
      await shot('first-job-success');
      step('Base10/Job10 Novice sees all six first jobs despite historical thief intent; picks 劍士 with one confirmation');
    } catch (error) { await shot('failure'); errors.push({width: w, error: error.stack}); throw error; }
    finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
  }
  // Private hair set unavailable: only the default colour is offered, preview uses the same style's
  // legacy default-colour paperdoll, never a different colour.
  {
    const fixture = createFixture({realPage, services: [], newAccount: true});
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const context = await browser.newContext({viewport: {width: 390, height: 844}}); const page = await context.newPage();
    await page.route('**/ro/client/paperdoll/hair-color/**', route => route.fulfill({status: 404, body: ''}));
    try {
      await page.goto(`http://127.0.0.1:${fixture.server.address().port}`);
      await page.getByRole('button', {name: '創造角色'}).click();
      await page.waitForFunction(() => document.querySelectorAll('#hairStyleGrid .ro-hair-cell').length === 42);
      await page.waitForTimeout(500);
      assert.equal(await page.locator('#hairColorSwatches .ro-hair-swatch').count(), 1);
      assert.equal(await page.locator('#hairColorSwatches .ro-hair-swatch').getAttribute('data-hair-color'), '0');
      await page.locator('#hairStyleGrid [data-hair-style="7"]').click();
      assert.match(await page.locator('#createPaperdoll').getAttribute('src'), /paperdoll\/novice-male-hair-7\.png$/);
      assert.equal(await page.locator('#hairColor').inputValue(), '0');
      await page.screenshot({path: path.join(output, '390-hair-assets-unavailable.png')});
      results.push({width: 390, step: 'private hair set missing: default colour only, same-style legacy preview', result: 'PASS'});
    } finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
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
