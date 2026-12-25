// G8L-108 isolated real-app Browser: a brand-new account creates a character through the real
// form, lands outside the South Gate and enters the game with no novice quest or onboarding call.
// Real index.html/app.js; synthetic HTTP authority. Not Native, MariaDB, TEST_PLAYER or Production.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
import {m1ConfigExecutionCapabilities} from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import {newCharacterSql} from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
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
// What a new character has once it is online: the rows of the real creation SQL (switch WebPotionEnabled) and, with the endless potions on
// (battle config potion), the three that Native potion_login gives and the field it pushes (checked in Native tools/pa-command-contract/test-potion.py).
const newCharacter = potions => {
  const was = process.env.PA_POTION_ENABLED; process.env.PA_POTION_ENABLED = potions ? '1' : '0';
  const sql = newCharacterSql({accountId: 3, name: 'G108South', hair: 7, hairColor: 4, sex: 'M', now: 1}).join('\n');
  if (was === undefined) delete process.env.PA_POTION_ENABLED; else process.env.PA_POTION_ENABLED = was;
  const rows = [...sql.matchAll(/INSERT INTO inventory .*? SELECT char_id,(\d+),(\d+),(\d+),1 /g)].map(([, ...row]) => row.map(Number));
  if (potions) rows.push([60201, 1, 0], [60202, 1, 0], [60203, 1, 0]);
  return {hunting: true, execution: {applied: true, editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, true)}, inventory: rows.map(([itemId, amount, equipMask], inventoryIndex) => ({inventoryIndex, itemId, amount, equipMask})),
    push: {inv: {gen: 7, d: rows.map(([id, n, eq], i) => ({i, id, n, eq, category: eq ? 'equipment' : 'consumable'}))}, slots: [potions ? 2 : 5, 100],
      potion: potions ? {price: [0, 0, 0], until: [0, 0], red: 100} : null}};
};
const publicRoot = process.env.WORLD_TREE_FIXTURE_PUBLIC_ROOT ?? fileURLToPath(new URL('../public', import.meta.url)); // as createFixture
const missing = new Set(), results = [], errors = [], consoleErrors = [];
let browser, pass = false;
try {
  browser = await chromium.launch({headless: true, channel: process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
  for (const [viewport, potions] of [[{width: 1440, height: 900}, false], [{width: 390, height: 844}, false], [{width: 390, height: 844}, true]]) {
    const fixture = createFixture({realPage, services: [], newAccount: true});
    Object.assign(fixture.state, newCharacter(potions));
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${fixture.server.address().port}`;
    const context = await browser.newContext({viewport}); const page = await context.newPage();
    const w = viewport.width;
    page.on('pageerror', e => errors.push({width: w, error: e.stack}));
    // A private picture, film or song (not in Git) that the public root given lacks: noted in the evidence, no error. What the test looks at it checks itself.
    const absent = url => { const p = new URL(url || origin).pathname; return /^\/(ro\/client|assets\/ui-themes)\//.test(p) && !fs.existsSync(path.join(publicRoot, p)) && Boolean(missing.add(p)); };
    page.on('response', r => { if (r.status() >= 400 && !absent(r.url())) errors.push({width: w, url: r.url(), status: r.status()}); });
    let offline = false; // the reconnect step disconnects on purpose; only that window's network errors are expected
    page.on('console', m => { if (m.type() === 'error' && !absent(m.location().url) && !(offline && /ERR_INTERNET_DISCONNECTED/.test(m.text())))
      consoleErrors.push({width: w, error: m.text(), url: m.location().url}); });
    const step = name => results.push({width: w, potions, step: name, result: 'PASS'});
    const shot = name => page.screenshot({path: path.join(output, `${w}${potions ? '-potions' : ''}-${name}.png`), fullPage: false});
    const enterGame = async (created = false) => { // a character just created goes straight into the game (app.js autoEnter)
      if (!created) { await page.locator('#selectEnter').waitFor({state: 'visible'}); await page.locator('#selectEnter').click(); }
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
      await page.getByRole('button', {name: '創造角色', exact: true}).click();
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
      await page.waitForFunction(() => { const i = document.querySelector('#createPaperdoll'); return i.complete && i.naturalWidth === 64; });
      await page.locator('#characterName').fill('G108South');
      await shot('create-form');
      step('hair picker shows 42 styles and palette swatches; style 7 + colour 4 update preview and grid');
      step('create form has no first-job intent UI; name/sex/hair controls intact; no overflow');
      await page.locator('#characterForm button[type="submit"]').click();
      await enterGame(true);
      assert.equal(fixture.metrics.createPosts.length, 1);
      assert.equal(fixture.metrics.createPosts[0].name, 'G108South');
      assert.deepEqual(Object.keys(fixture.metrics.createPosts[0]).sort(), ['hair', 'hairColor', 'name', 'sex']);
      assert.equal(fixture.metrics.createPosts[0].hair, 7); assert.equal(fixture.metrics.createPosts[0].hairColor, 4);
      step('real create form posts once and the character enters the game');
      await quiet();
      const nav = await page.locator('#game .tabs > button[data-tab]').evaluateAll(b => b.map(x => x.dataset.tab));
      assert.deepEqual(nav, ['hunt', 'quests', 'lobby', 'equipment', 'inventory', 'mapInfo', 'rankings', 'mail']);
      assert.match(await page.locator('#game .tabs > button[data-tab="quests"]').textContent(), /世界樹/);
      assert.equal(await page.locator('#quests .legacy-retired').isVisible(), false);
      assert.equal(await page.locator('.job-change-window').isVisible(), false);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot('first-entry');
      // In-game paperdoll: anchored render with the chosen style and colour (no floating legacy head).
      await page.waitForFunction(() => /hair-color\/novice-male-hair-7-c4\.png$/.test(document.querySelector('#paperdollBody')?.getAttribute('src') ?? ''));
      step('first entry at the South Gate field: no onboarding/quest request, 8-slot nav, quest UI hidden, no overflow');
      // What it was given, on the 道具 page, and which potions the hunt settings speak of.
      await page.locator('#game .tabs > button[data-tab="inventory"]').click();
      const count = potions ? '背包 2／100' : '背包 5／100'; // the wings and the three potions take no slot, only while the switch is on
      await page.waitForFunction(text => document.getElementById('inventoryTotal').textContent === text, count);
      const has = await page.evaluate(() => inventoryItems.map(item => [item.itemId, item.amount]));
      assert.deepEqual(has, potions ? [[1201, 1], [2301, 1], [601, 8], [602, 8], [60201, 1], [60202, 1], [60203, 1]]
        : [[1201, 1], [2301, 1], [501, 88], [601, 8], [602, 8]]);
      assert.equal(await page.locator('#inventoryList .inventory-item').count(), has.length);
      await shot('bag');
      await page.locator('#game .tabs > button[data-tab="hunt"]').click();
      const editor = page.locator('#configEditor');
      await page.waitForFunction(() => document.querySelector('#configEditor')?.textContent.includes('攻擊方式'));
      assert.match(await page.locator('#game').innerText(), /普隆德拉原野|prt_fild08/); // the lobby it enters on names no map
      const settings = await editor.evaluate(node => node.textContent);
      if (potions) {
        for (const text of ['勇敢藥水', '紅色藥水', '藍色藥水', '免費・喝不完']) assert.ok(settings.includes(text), text);
        assert.equal(await page.evaluate(() => lastState.derived.potion.red), 100);
        assert.doesNotMatch(settings, /已停|藥水使用順序/);
      } else { assert.match(settings, /藥水使用順序/); assert.doesNotMatch(settings, /勇敢藥水/); }
      step(potions ? 'endless potions on: no red potions, all three, the first red bottle full and free' : 'endless potions off: 88 red potions and the old settings');
      await page.reload(); await enterGame(); await quiet();
      assert.equal(fixture.metrics.createPosts.length, 1);
      step('refresh right after first entry: no new creation, onboarding or quest request');
      offline = true; await context.setOffline(true); await page.waitForTimeout(800); await context.setOffline(false);
      await page.waitForTimeout(300); offline = false;
      await page.reload(); await enterGame(); await quiet();
      step('reconnect: same character, still no onboarding or quest request');
      await page.locator('#game .tabs > button[data-tab="quests"]').click();
      await page.locator('#quests.active .world-tree-portal').waitFor();
      assert.deepEqual(await page.locator('.world-tree-portal > button b').allTextContents(), ['回世界樹', '商人', '倉庫', '精煉', '卡片合成', '轉職', '轉蛋', '拍賣場']);
      await shot('world-tree');
      step('World Tree portal intact for the new character');
      const openJob = async scene => {
        const tab = page.locator('#game .tabs > button[data-tab="quests"]');
        await tab.click(); await page.locator('#quests.active .world-tree-portal').waitFor();
        await page.waitForTimeout(800); // service activation cooldown between the two entries
        await page.locator('.world-tree-portal [data-tab="job_change"]').click();
        await page.locator('#job_change ' + scene).first().waitFor({timeout: 15000});
      };
      // A legacy creation-time intent (thief) is still projected; it must not constrain anything.
      fixture.state.historicalTargetJob = 'thief';
      // Outside-hub travel (Heimdall film + teleport) is covered by the G107 real-app suite; here the
      // character already stands in g8l_hub so 轉職 opens HUB_DIRECT.
      Object.assign(fixture.state, {map: 'g8l_hub', hunting: false, push: null}); await page.reload(); await enterGame();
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
      await page.locator('.svc-sheet', {hasText: '初心者 → 劍士'}).waitFor();
      await shot('first-job-confirm');
      await page.locator('.svc-sheet button.primary').dblclick();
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
    const context = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block'}); const page = await context.newPage();
    await page.route('**/ro/client/paperdoll/hair-color/**', route => route.fulfill({status: 404, body: ''}));
    try {
      await page.goto(`http://127.0.0.1:${fixture.server.address().port}`);
      await page.getByRole('button', {name: '創造角色', exact: true}).click();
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
    layer: 'ISOLATED_REAL_APP_BROWSER', results, errors, consoleErrors, missingPrivateAssets: [...missing], nativeAuthority: 'MOCK_ONLY',
    note: 'Creation, spawn and direct Auto Farm authority are Dashboard/Native; this proves the Browser path only',
    productionTouched: false}, null, 2));
}
console.log(`G108_NEW_CHARACTER_BROWSER PASS steps=${results.length}`);
