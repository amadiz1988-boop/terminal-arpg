// G8L-108 isolated real-app Browser acceptance for the World Tree portal, Job Change and
// Card Synthesis Tier 1 bulk UI. Real index.html, app.js and modules; synthetic HTTP authority.
// Not Native, MariaDB, TEST_PLAYER or Production acceptance.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
import {loadCardSynthesisCatalog} from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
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
const catalog = loadCardSynthesisCatalog();
const [n1, n2, n3, n4] = catalog.pools.NORMAL.cards, b1 = catalog.pools.BOSS.cards[0];
const results = [], errors = [], consoleErrors = [];
let browser, pass = false;
try {
  browser = await chromium.launch({headless: true, channel: process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
  for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    const fixture = createFixture({realPage, services: []});
    fixture.state.delayMs = 300;
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${fixture.server.address().port}`;
    const context = await browser.newContext({viewport}); const page = await context.newPage();
    const w = viewport.width;
    page.on('pageerror', e => errors.push({width: w, error: e.stack}));
    page.on('response', r => { if (r.status() >= 400) errors.push({width: w, url: r.url(), status: r.status()}); });
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push({width: w, error: m.text()}); });
    const step = name => results.push({width: w, step: name, result: 'PASS'});
    const shot = name => page.screenshot({path: path.join(output, `${w}-${name}.png`), fullPage: true});
    const noOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow ' + label);
    const film = () => page.evaluate(() => document.body.classList.contains('service-entry-film-active') || document.querySelector('.service-entry-cinematic')?.hidden === false);
    // Auto-focus: the selected panel rests right above the nav bar (desktop: viewport bottom), keeping the
    // content above it visible; a panel taller than the room keeps its title in view instead.
    const focused = async id => {
      let m = null; const innerW = w;
      for (let i = 0; i < 40; i++) {
        m = await page.locator('#' + id).evaluate(e => {
          const r = e.getBoundingClientRect(), bar = document.querySelector('#game .tabs');
          const navTop = innerWidth <= 720 ? bar.getBoundingClientRect().top : innerHeight;
          return {top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), navTop: Math.round(navTop),
            atEnd: scrollY >= document.documentElement.scrollHeight - innerHeight - 1, atStart: scrollY <= 0};
        });
        const fits = m.h <= m.navTop - 16;
        const resting = m.bottom <= m.navTop + 1 && m.bottom >= m.navTop - 32;
        const titleKept = !fits && m.top >= 0 && m.top <= 24;
        // A page shorter than the screen cannot scroll further; the panel then rests where it is, fully visible.
        const shortPage = (m.atStart || m.atEnd) && m.top >= 0 && m.bottom <= m.navTop + 1;
        if (resting || titleKept || shortPage) return m;
        await page.waitForTimeout(100);
      }
      assert.fail(id + ' not focused ' + JSON.stringify(m));
    };
    // Center targets first so the fixed mobile nav never covers them (a player scrolls the same way).
    const tap = async locator => { await locator.evaluate(e => e.scrollIntoView({block: 'center'})); await locator.click(); };
    const worldTree = async () => {
      const tab = page.locator('#game .tabs > button[data-tab="quests"]');
      if (!await tab.isVisible()) await page.locator('.nav-more-button').click();
      await tab.click(); await page.locator('#quests.active .world-tree-portal').waitFor();
    };
    const open = async (id, scene) => {
      await worldTree(); await page.locator(`.world-tree-portal [data-tab="${id}"]`).click();
      await page.locator(`#${id} ${scene}`).first().waitFor();
      await focused(id);
      assert.equal(await film(), false, 'Hub entry must not play the transition');
    };
    const login = async () => {
      await page.locator('#selectEnter').waitFor({state: 'visible'}); await page.locator('#selectEnter').click();
      await page.locator('#game:not(.hidden)').waitFor();
      await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
    };
    // The fixture has no Merchant/Kafra/Refine read models: this proves the portal button reaches the
    // shared service-entry command and panel, then resets the page. Their surfaces have their own suites.
    const sharedEntry = async (id, kind) => {
      const before = fixture.metrics.entryPosts.length;
      await worldTree(); await page.locator(`.world-tree-portal [data-tab="${id}"]`).click();
      await page.locator(`#${id}.active .service-entry-host`).waitFor();
      for (let i = 0; i < 50 && fixture.metrics.entryPosts.length === before; i++) await page.waitForTimeout(100);
      assert.equal(fixture.metrics.entryPosts.length, before + 1, kind + ' one entry command');
      assert.equal(fixture.metrics.entryPosts.at(-1).serviceKind, kind);
      assert.equal(await page.locator('#game .tabs > button[data-tab="quests"]').getAttribute('aria-selected'), 'true');
      assert.equal(await film(), false); await noOverflow(kind);
      await page.evaluate(() => sessionStorage.clear()); await page.reload(); await login();
    };
    try {
      await page.goto(origin);
      await login();
      const nav = await page.locator('#game .tabs > button[data-tab]').evaluateAll(b => b.map(x => x.dataset.tab));
      assert.deepEqual(nav, ['hunt', 'quests', 'character', 'skills', 'equipment', 'inventory', 'mapInfo', 'rankings', 'system']);
      for (const id of ['merchant', 'refine', 'kafra', 'card_synthesis', 'job_change'])
        assert.equal(await page.locator(`#game .tabs > [data-tab="${id}"]`).count(), 0, id + ' not top-level');
      assert.match(await page.locator('#game .tabs > button[data-tab="quests"]').textContent(), /世界樹/);
      if (w >= 720) assert.equal(await page.locator('#game .tabs > button[data-tab]:visible').count(), 9);
      else {
        const bar = await page.locator('#game .tabs > button:visible').evaluateAll(b =>
          b.map(x => [Math.round(x.getBoundingClientRect().left), x.textContent.trim()]).sort((a, c) => a[0] - c[0]).map(x => x[1]));
        assert.deepEqual(bar, ['掛機', '世界樹', '道具', '裝備', '更多']);
        await page.locator('.nav-more-button').click();
        assert.equal(await page.locator('#game .tabs > button[data-tab]:visible').count(), 9);
        await noOverflow('more sheet'); await shot('more-sheet');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.nav-more-button').getAttribute('aria-expanded'), 'false');
      }
      step('top navigation is exactly nine destinations; mobile bar is 掛機/世界樹/道具/裝備/更多');
      for (const id of ['inventory', 'character']) {
        const tab = page.locator(`#game .tabs > button[data-tab="${id}"]`);
        if (!await tab.isVisible()) await page.locator('.nav-more-button').click();
        await tab.click(); await focused(id);
      }
      step('any function tab, from the bar or 更多, scrolls its panel to the top');
      await worldTree();
      const wt = await focused('quests');
      if (w < 720) { assert.ok(wt.top > 120, 'chat stays visible above World Tree'); await shot('world-tree-focused'); }
      const labels = await page.locator('.world-tree-portal > button b').allTextContents();
      assert.deepEqual(labels, ['商人', '倉庫', '精煉', '卡片合成', '轉職']);
      assert.equal(await page.locator('#quests .legacy-retired').isVisible(), false);
      assert.doesNotMatch(await page.locator('#quests').innerText(), /任務日誌|新手任務/);
      await noOverflow('portal'); await shot('world-tree-portal');
      step('World Tree in the Quest slot; portal lists five services; quest log hidden; no overflow');

      fixture.state.job = {classId: 0, baseLevel: 8, jobLevel: 10};
      await open('job_change', '.job-change-scene');
      const blocked = await page.locator('.job-change-scene').innerText();
      assert.match(blocked, /Base Lv 還需要 2 級/); assert.doesNotMatch(blocked, /Job Lv 還需要/);
      assert.doesNotMatch(blocked, /任務|材料|技能點|考試/);
      assert.equal(await page.locator('.job-change-choice').count(), 0);
      assert.equal(await page.locator('#game .tabs > button[data-tab="quests"]').getAttribute('aria-selected'), 'true');
      if (w < 720) {
        assert.equal(await page.locator('#game .tabs > button[data-tab="quests"]').isVisible(), true);
        assert.match(await page.locator('.nav-more-button').textContent(), /更多/);
      }
      await noOverflow('job blocked'); await shot('job-change-level-required');
      step('Hub job change opens without animation; shows only the Base Lv gap');

      fixture.state.job = {classId: 6, baseLevel: 40, jobLevel: 40};
      await open('job_change', '.job-change-choice');
      assert.deepEqual(await page.locator('.job-change-choice').allTextContents(), ['刺客', '流氓']);
      assert.match(await page.locator('.job-change-stats').innerText(), /盜賊[\s\S]*40[\s\S]*40/);
      await page.locator('.job-change-choice', {hasText: '刺客'}).click();
      await page.locator('.job-change-confirm').click();
      await page.locator('.town-service-quantity-window', {hasText: '盜賊 → 刺客'}).waitFor();
      await noOverflow('job confirm'); await shot('job-change-confirm');
      await page.locator('.town-service-quantity-window button.primary').dblclick();
      await page.locator('.job-change-success', {hasText: '轉職成功：刺客'}).waitFor();
      assert.equal(fixture.metrics.jobPosts.length, 1); assert.equal(fixture.metrics.jobPosts[0].nextJob, 12);
      assert.equal(fixture.state.job.classId, 12);
      assert.equal(await page.evaluate(() => localStorage.getItem('job-change-pending-9')), null);
      await shot('job-change-success');
      step('Thief sees only 刺客/流氓; one confirmation; double click sends once; receipt + readback success');

      fixture.state.zeny = 1000000;
      fixture.state.inventory = [
        {inventoryIndex: 10, itemId: n1, amount: 10, equipMask: 0}, {inventoryIndex: 11, itemId: n2, amount: 13, equipMask: 0},
        {inventoryIndex: 12, itemId: n3, amount: 5, equipMask: 0, itemIdentity: {favorite: 1, bound: 0, expireTime: 0}},
        {inventoryIndex: 13, itemId: n4, amount: 5, equipMask: 0, itemIdentity: {favorite: 0, bound: 1, expireTime: 0}},
        {inventoryIndex: 14, itemId: b1, amount: 3, equipMask: 0}];
      await open('card_synthesis', '.card-synthesis-scene');
      await page.locator('.card-synthesis-holdings .card-synthesis-row').first().waitFor();
      assert.match(await page.locator('.card-synthesis-tier').textContent(), /一階卡池/);
      assert.match(await page.locator('.card-synthesis-bulk-note').textContent(), /可放入 20 張（4 次），保留 3 張；綁定或限時卡 5 張不列入/);
      await page.locator('.card-synthesis-bulk-button').click();
      assert.match(await page.locator('.card-synthesis-count').textContent(), /已選 20 張｜4 次合成/);
      await page.locator('.card-synthesis-submit').click();
      const dialog = page.locator('.town-service-quantity-window', {hasText: '確認批次合成'});
      await dialog.waitFor();
      const text = await dialog.innerText();
      for (const expected of ['即將消耗 20 張一階卡', '將進行 4 次卡片合成', '總費用：40,000 Zeny']) assert.ok(text.includes(expected), expected);
      assert.equal(fixture.metrics.cardPosts.length, 0);
      await noOverflow('card confirm'); await shot('card-tier1-batch-confirm');
      await dialog.locator('button.primary').dblclick();
      await page.locator('.card-synthesis-result', {hasText: '取得 4 張'}).waitFor();
      assert.equal(fixture.metrics.cardPosts.length, 1); assert.equal(fixture.metrics.cardPosts[0].batchCount, 4);
      assert.equal(fixture.metrics.cardPosts[0].inputs.reduce((n, l) => n + l.quantity, 0), 20);
      assert.ok(fixture.metrics.cardPosts[0].inputs.every(l => ![12, 13].includes(l.inventoryIndex)));
      assert.equal(fixture.state.zeny, 960000);
      assert.equal(fixture.state.inventory.find(r => r.inventoryIndex === 11)?.amount, 3);
      await shot('card-tier1-batch-result');
      step('Tier 1 bulk: 23 legal → 20 cards, 4 syntheses, 3 kept; protected/bound skipped; one confirm; one batch command');

      await tap(page.locator('.card-synthesis-pool[data-tier="2"]'));
      assert.equal(await page.locator('.card-synthesis-bulk').isVisible(), false);
      assert.match(await page.locator('.card-synthesis-tier').textContent(), /二階卡池/);
      for (let i = 0; i < 3; i++) await tap(page.locator('.card-synthesis-step[aria-label^="增加"]').first());
      await tap(page.locator('.card-synthesis-submit'));
      const single = page.locator('.town-service-quantity-window', {hasText: '確認合成'});
      await single.waitFor();
      assert.ok((await single.innerText()).includes('即將消耗 3 張二階卡'));
      await noOverflow('tier2'); await shot('card-tier2-manual-confirm');
      await single.locator('button', {hasText: '取消'}).click();
      await tap(page.locator('.card-synthesis-pool[data-tier="3"]'));
      assert.equal(await page.locator('.card-synthesis-bulk').isVisible(), false);
      assert.equal(fixture.metrics.cardPosts.length, 1);
      step('Tier 2/3 have no bulk control; Tier 2 requires manual 3 cards and its own confirmation');

      for (const [id, kind] of [['merchant', 'MERCHANT'], ['kafra', 'KAFRA'], ['refine', 'REFINE']]) await sharedEntry(id, kind);
      step('World Tree 商人／倉庫／精煉 open their panels through the shared service-entry command');
    } catch (error) { await shot('failure'); errors.push({width: w, error: error.stack}); throw error; }
    finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
  }
  assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  pass = true;
} finally {
  await browser?.close();
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({result: pass ? 'PASS' : 'FAIL',
    layer: 'ISOLATED_REAL_APP_BROWSER', results, errors, consoleErrors, nativeAuthority: 'MOCK_ONLY',
    note: 'Synthetic HTTP authority mirrors receipts; Native, MariaDB, TEST_PLAYER and Production are not exercised',
    productionTouched: false}, null, 2));
}
console.log(`G108_WORLD_TREE_BROWSER PASS steps=${results.length}`);
