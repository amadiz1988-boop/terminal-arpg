// G8L-108 isolated real-app Browser acceptance for the World Tree portal, Job Change and
// Card Synthesis Tier 1 bulk UI. Real index.html, app.js and modules; synthetic HTTP authority.
// Not Native, MariaDB, TEST_PLAYER or Production acceptance.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {createFixture, loadFixtureAudioSources} from './world-tree-browser-fixture.mjs';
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
const audioSources = loadFixtureAudioSources();
let browser, pass = false;
try {
  browser = await chromium.launch({headless: true, channel: process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
  for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    const fixture = createFixture({realPage, services: [], userAudioSources: audioSources});
    fixture.state.delayMs = 300;
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${fixture.server.address().port}`;
    const context = await browser.newContext({viewport}); const page = await context.newPage();
    const w = viewport.width;
    page.on('pageerror', e => errors.push({width: w, error: e.stack}));
    page.on('response', r => { if (r.status() >= 400) errors.push({width: w, url: r.url(), status: r.status()}); });
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push({width: w, error: m.text()}); });
    const step = name => results.push({width: w, step: name, result: 'PASS'});
    const shot = name => page.screenshot({path: path.join(output, `${w}-${name}.png`), fullPage: true, animations: 'disabled'});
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
      await tab.click(); await page.locator('#quests.active .world-tree-portal').waitFor();
    };
    const open = async (id, scene) => {
      await worldTree(); await page.locator(`.world-tree-portal [data-tab="${id}"]`).click();
      await page.locator(`#${id} ${scene}`).first().waitFor();
      await focused(id);
      assert.equal(await film(), false, 'Hub entry must not play the transition');
    };
    const login = async () => {
      await page.locator('#selectEnter').waitFor({state: 'visible'});
      const hydration = page.waitForResponse(r => new URL(r.url()).pathname === '/api/state');
      await page.locator('#selectEnter').click();
      await (await hydration).finished();
      await page.locator('#game:not(.hidden)').waitFor();
      await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9 &&
        document.querySelector('#game')?.dataset.hydrationState === 'background-ready');
    };
    // The fixture has no Merchant/Kafra/Refine read models: this proves the portal button reaches the
    // shared service-entry command and panel, then resets the page. Their surfaces have their own suites.
    const sharedEntry = async (id, kind) => {
      const before = fixture.metrics.entryPosts.length;
      await worldTree();
      const readback = page.waitForResponse(r => new URL(r.url()).pathname === `/api/${id}`);
      await page.locator(`.world-tree-portal [data-tab="${id}"]`).click();
      await page.locator(`#${id}.active .service-entry-host`).waitFor();
      await (await readback).finished();
      await page.waitForFunction(id => ['READY', 'ERROR'].includes(document.querySelector(`#${id}`)?.dataset.serviceState), id);
      for (let i = 0; i < 50 && fixture.metrics.entryPosts.length === before; i++) await page.waitForTimeout(100);
      assert.equal(fixture.metrics.entryPosts.length, before + 1, kind + ' one entry command');
      assert.equal(fixture.metrics.entryPosts.at(-1).serviceKind, kind);
      assert.equal(await page.locator('#game .tabs > button[data-tab="quests"]').getAttribute('aria-selected'), 'true');
      assert.equal(await film(), false); await noOverflow(kind);
      // This invocation's service response and session completion above, not the login's old background flag,
      // form the barrier before leaving the page. The fixture intentionally has no shared-service read models.
      await page.evaluate(() => sessionStorage.clear()); await page.reload(); await login();
    };
    try {
      await page.goto(origin);
      await login();
      for (const [url, expected] of Object.entries(audioSources)) {
        const digest = await page.evaluate(async url => {
          const response = await fetch(url);
          if (!response.ok) throw Error(`Required audio HTTP ${response.status}: ${url}`);
          const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
          return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
        }, url);
        assert.equal(digest, createHash('sha256').update(expected).digest('hex'), url);
        assert.ok(!fixture.metrics.missingAssets.includes(url), url);
      }
      // Independent of index.html: a copied declaration that the product later drifts from still fails.
      // Order is the shipped document order of #game .tabs (G8L-108). Mail stays; it is a destination, not a stale extra.
      const pageNav = ['hunt', 'quests', 'lobby', 'equipment', 'inventory', 'character', 'skills', 'mapInfo', 'rankings', 'mail']; // 系統 is the 更多 menu (G8L-211 P1-B)
      const nav = await page.locator('#game .tabs > button[data-tab]').evaluateAll(b => b.map(x => x.dataset.tab));
      assert.deepEqual(nav, pageNav);
      for (const id of ['merchant', 'refine', 'kafra', 'card_synthesis', 'job_change'])
        assert.equal(await page.locator(`#game .tabs > [data-tab="${id}"]`).count(), 0, id + ' not top-level');
      assert.match(await page.locator('#game .tabs > button[data-tab="quests"]').textContent(), /世界樹/);
      {
        assert.equal(await page.locator('#game .tabs > button[data-tab]:visible').count(), 5, 'five bar keys on every width');
        const bar = await page.locator('#game .tabs > button:visible').evaluateAll(b =>
          b.map(x => [Math.round(x.getBoundingClientRect().left), x.textContent.trim()]).sort((a, c) => a[0] - c[0]).map(x => x[1]));
        assert.deepEqual(bar, ['冒險', '世界樹', '大廳', '裝備', '道具']); // 12/06 user: the first key is 冒險 (was 掛機)
        await page.locator('#topBarMore').click(); // 更多 is the top bar's system menu now (G8L-211 P1-B)
        assert.equal(await page.locator('#topBarMenu').isVisible(), true);
        await noOverflow('system menu'); await shot('system-menu');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#topBarMore').getAttribute('aria-expanded'), 'false');
      }
      step('top navigation exactly matches the page source; the bar is 掛機/世界樹/大廳/裝備/道具; 更多 opens the system menu');
      for (const id of ['inventory', 'character']) {
        const tab = page.locator(`#game .tabs > button[data-tab="${id}"]`);
        if (await tab.isVisible()) await tab.click(); else await tab.evaluate(el => el.click()); // off-bar pages have no phone entrance until P1-C/D/F (P1-B retired the 更多 drawer): DOM click
        await focused(id);
      }
      step('any function tab, from the bar or off the bar, scrolls its panel to the top');
      await worldTree();
      const wt = await focused('quests');
      if (w < 720) { assert.ok(wt.top > 120, 'chat stays visible above World Tree'); await shot('world-tree-focused'); }
      const portalStart = realPage.index.indexOf('class="world-tree-portal"');
      const portalHtml = realPage.index.slice(portalStart, realPage.index.indexOf('</div>', portalStart));
      const pageServices = [...portalHtml.matchAll(/data-world-tree-service="[^"]+"[\s\S]*?<b>([^<]+)<\/b>/g)].map((match) => match[1]);
      const labels = await page.locator('.world-tree-portal > button b').allTextContents();
      assert.deepEqual(labels, pageServices);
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
        assert.equal(await page.locator('.nav-more-button').count(), 0); // the bottom bar has no 更多 any more (G8L-211 P1-B)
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
      // open() rests the panel above the nav bar, which on a phone puts this dialog below the viewport.
      await page.locator('#job_change').evaluate(e => e.scrollIntoView({block: 'center'}));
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
      // The panel now names pools 普通/Boss/MVP (card-synthesis-ui.mjs SHORT) instead of the removed .card-synthesis-tier.
      assert.match(await page.locator('.card-synthesis-pool[aria-selected="true"]').innerText(), /普通[\s\S]*5 換 1/);
      // 最愛 stays listed but is excluded from the fill; the bound card is not offered at all.
      assert.equal(await page.locator('.card-synthesis-row[data-protected="true"]').count(), 1);
      assert.equal(await page.locator('.card-synthesis-row').count(), 3);
      await page.locator('.card-synthesis-most').click();
      // 23 eligible normal cards fill 4 groups of 5 and keep 3 (tier1BulkSelection).
      assert.match(await page.locator('.card-synthesis-count').textContent(), /已選 20 \/ 20/);
      assert.equal(await page.locator('.card-synthesis-batch-value').textContent(), '4');
      await page.locator('.card-synthesis-submit').click();
      const dialog = page.locator('.town-service-quantity-window', {hasText: '確認合成'});
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /普通卡池：20 張換 4 張/);
      assert.equal(fixture.metrics.cardPosts.length, 0);
      await noOverflow('card confirm'); await shot('card-tier1-batch-confirm');
      await dialog.locator('button.primary').dblclick();
      // The reel art is a private asset not in the working tree, so the reveal falls back to its confirmed-result list.
      const revealed = page.locator('.csr-stage');
      await revealed.locator('button', {hasText: '查看已確認卡片'}).click();
      await revealed.locator('.csr-show-count', {hasText: '1 / 4'}).waitFor();
      assert.equal(fixture.metrics.cardPosts.length, 1); assert.equal(fixture.metrics.cardPosts[0].batchCount, 4);
      assert.equal(fixture.metrics.cardPosts[0].inputs.reduce((n, l) => n + l.quantity, 0), 20);
      assert.ok(fixture.metrics.cardPosts[0].inputs.every(l => ![12, 13].includes(l.inventoryIndex)));
      // Card synthesis no longer charges zeny (parseCardSynthesisReceipt requires zenyAfter === zenyBefore).
      assert.equal(fixture.state.zeny, 1000000);
      assert.equal(fixture.state.inventory.find(r => r.inventoryIndex === 11)?.amount, 3);
      await shot('card-tier1-batch-result');
      step('Tier 1 bulk: 23 legal → 20 cards, 4 syntheses, 3 kept; protected/bound skipped; one confirm; one batch command');

      await page.locator('.csr-show-skip, .csr-show-ok').first().click();
      await page.locator('.csr-show-ok').click();
      await tap(page.locator('.card-synthesis-pool[aria-label^="非 MVP Boss"]'));
      assert.equal(await page.locator('.card-synthesis-most').isVisible(), false);
      assert.match(await page.locator('.card-synthesis-pool[aria-selected="true"]').innerText(), /Boss[\s\S]*3 換 1/);
      for (let i = 0; i < 3; i++) await tap(page.locator('.card-synthesis-step[aria-label^="增加"]').first());
      await tap(page.locator('.card-synthesis-submit'));
      const single = page.locator('.town-service-quantity-window', {hasText: '確認合成'});
      await single.waitFor();
      assert.match(await single.innerText(), /非 MVP Boss 卡池：3 張換 1 張/);
      await noOverflow('tier2'); await shot('card-tier2-manual-confirm');
      await single.locator('button', {hasText: '返回'}).click();
      await tap(page.locator('.card-synthesis-pool[aria-label^="MVP"]'));
      assert.equal(await page.locator('.card-synthesis-most').isVisible(), false);
      assert.equal(fixture.metrics.cardPosts.length, 1);
      step('Tier 2/3 have no bulk control; Tier 2 requires manual 3 cards and its own confirmation');

      for (const [id, kind] of [['merchant', 'MERCHANT'], ['kafra', 'KAFRA'], ['refine', 'REFINE']]) await sharedEntry(id, kind);
      step('World Tree 商人／倉庫／精煉 open their panels through the shared service-entry command');
    } catch (error) { await shot('failure').catch(() => {}); errors.push({width: w, error: error.stack}); throw error; }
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
