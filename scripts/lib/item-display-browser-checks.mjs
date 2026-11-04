import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {createDashboardFixture} from './dashboard-browser-fixture.mjs';
import {readFileSync, existsSync, mkdtempSync, mkdirSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {serveGachaMedia} from '../../ops/ro-stack/gacha-media.mjs';

// Node's loader supplies the same classic-script bytes the browser receives.
// Mutations never touch the working tree or replace a product function with a stub.
async function appSource(mutant) {
  const url = new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url).href;
  let hits = 0;
  const hook = registerHooks({load(specifier, context, next) {
    const result = next(specifier, context);
    if (!specifier.startsWith(url)) return result;
    let source = String(result.source);
    if (mutant === 'before') {
      source = execFileSync('git', ['show', '2309e03b3:ops/ro-stack/dashboard/app.js'], {cwd: import.meta.dirname, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024});
      hits++;
    }
    if (mutant === 'fallback') {
      const anchor = 'const displayName = localizedItemDisplayName(item);';
      assert.ok(source.includes(anchor), 'fallback mutation anchor');
      source = source.replace(anchor, 'const displayName = resolved?.name ?? item.name;');
      hits++;
    }
    if (mutant === 'cards') {
      const anchor = 'const counts = new Map();';
      assert.ok(source.includes(anchor), 'card mutation anchor');
      source = source.replace(anchor, "return '';\n  " + anchor);
      hits++;
    }
    if (mutant === 'classification') {
      const anchor = 'const category = equipment ? \'equipment\' : resolved?.category ?? item.category;';
      assert.ok(source.includes(anchor), 'classification mutation anchor');
      source = source.replace(anchor, 'const category = resolved?.category ?? item.category;');
      hits++;
    }
    return {...result, format: 'module', source: `export default ${JSON.stringify(source)}`};
  }});
  try {
    const source = (await import(`${url}?display-check=${encodeURIComponent(mutant ?? 'normal')}`)).default;
    if (mutant) assert.equal(hits, 1, 'mutant applied through registerHooks');
    return source;
  } finally { hook.deregister(); }
}

export async function itemDisplayChecks({scenario = 'missing', mutant, screenshot, head, base} = {}) {
  const source = await appSource(mutant);
  const kinds = mutant === 'before' ? ['items', 'equipment'] : ['items', 'equipment', 'itemMetadata'];
  const payload = {version: 'item-display-check', indexes: Object.fromEntries(kinds.map(kind => {
    const file = `docs/ro-asset-index/${kind === 'itemMetadata' ? 'item-metadata' : kind}.json`;
    const body = mutant === 'before'
      ? execFileSync('git', ['show', `2309e03b3:${file}`], {cwd: import.meta.dirname, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024})
      : readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    return [kind, JSON.parse(body).entries];
  }))};
  const fixture = await createDashboardFixture((file, body) => {
    if (file === 'app.js') return source;
    if (mutant === 'before' && file === 'state-delta.js') return execFileSync('git', ['show', `2309e03b3:ops/ro-stack/dashboard/${file}`], {cwd: import.meta.dirname, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024});
    return body;
  });
  const staticRequest = fixture.server.listeners('request')[0];
  let temporaryMediaRoot;
  fixture.server.removeListener('request', staticRequest);
  fixture.server.on('request', async (request, response) => {
    const prefix = '/api/gacha/assets/';
    if (!request.url.startsWith(prefix)) return staticRequest(request, response);
    try {
      const relative = request.url.slice(prefix.length);
      let root = process.env.GACHA_PRIVATE_ASSET_ROOT;
      if (!root) {
        assert.match(relative, /^gods\/item-icons\/\d+(?:-client-[0-9a-f]{16})?\.png$/u);
        temporaryMediaRoot ??= mkdtempSync(path.join(tmpdir(), 'item-display-media-'));
        root = temporaryMediaRoot;
        const target = path.join(root, relative);
        if (!existsSync(target)) {
          const source = path.join(process.env.ROIMG_ROOT ?? 'C:/Users/Administrator/Pictures/ROIMG',
            'gacha-lucky-gods', relative.slice('gods/'.length));
          mkdirSync(path.dirname(target), {recursive: true});
          copyFileSync(source, target);
        }
      }
      await serveGachaMedia(request, response, relative, root);
    } catch (error) {
      response.writeHead(error.status ?? 500, {'Content-Type': 'text/plain'});
      response.end(error.message);
    }
  });
  try {
    const page = await fixture.browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
    await page.addInitScript(() => {
      window.displayLongTasks = [];
      new PerformanceObserver(list => window.displayLongTasks.push(...list.getEntries().map(entry => entry.duration)))
        .observe({type: 'longtask', buffered: true});
    });
    const missingNames = [];
    page.on('console', message => { if (message.text().includes('MISSING_ITEM_NAME')) missingNames.push(message.text()); });
    await page.route('**/api/ro-assets', route => route.fulfill({json: payload}));
    await page.route('**/api/gacha/assets/**', route => route.continue());
    const publicRoot = path.resolve(process.env.RO_PUBLIC_ASSET_ROOT ?? fileURLToPath(new URL('../../public/', import.meta.url)));
    await page.route('**/ro/**', route => {
      const filename = path.resolve(publicRoot, '.' + decodeURIComponent(new URL(route.request().url()).pathname));
      if (!filename.startsWith(publicRoot + path.sep) || !existsSync(filename)) return route.fallback();
      return route.fulfill({body: readFileSync(filename), contentType: 'image/png'});
    });
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof setEquipment === 'function');
    await page.evaluate(async () => {
      await loadRoAssetResolver();
      document.getElementById('auth').classList.add('hidden');
      document.getElementById('game').classList.remove('hidden');
      document.querySelector('[data-tab="equipment"]')?.click();
    });
    if (scenario === 'evidence') {
      await page.evaluate(() => {
        const character = {charId: 150021, name: 'GateTwoNovice01', classId: 0, sex: 'M', hair: 1, hairColor: 0};
        const bag = [[1264, 34, 10], [2477, 64, 0], [2577, 4, 0], [2886, 128, 0], [15038, 16, 0], [2626, 8, 0]]
          .map(([itemId, equipMask, refine], inventoryIndex) => ({itemId, equipMask, refine, inventoryIndex, amount: 1,
            equipped: true, category: 'etc', cardIds: itemId === 1264 ? [4025, 4025, 4025, 4025] : []}));
        const client = StateDelta.createDeltaClient({getState: () => lastState, apply: body => applyPushed(body),
          fullState: body => applyPushed(body), reconnect() {throw Error('unexpected reconnect');}});
        client.handle('full', {v: 1, cid: 150021, epoch: 'display-evidence', seq: 1,
          f: {name: character.name, phase: 'IDLE', hp: [100, 100], sp: [50, 50], zeny: 5154,
            inv: {gen: 1, d: [{i: 10, id: 60000, n: 20053, eq: 0}]}}});
        setInventoryLoading(false);
        setInventory(bag);
        setEquipment(character, bag.map(itemEquipmentEntry));
      });
      if (mutant !== 'before') {
        assert.equal(await page.locator('.equip-slot[data-slot="rightHand"] b').textContent(), '+10 多變拳刃');
        assert.match(await page.locator('.equip-slot[data-slot="rightHand"]').textContent(), /邪骸戰士卡片 ×4/u);
        assert.equal(await page.locator('#topBarTokenCount').textContent(), '20K');
        const icons = page.locator('#equipmentInventoryList .inventory-item img');
        assert.equal(await icons.count(), 6, 'all six sample equipment items have real catalog icons');
        await icons.evaluateAll(images => Promise.all(images.map(image => image.decode())));
        assert.ok(await icons.evaluateAll(images => images.every(image => image.naturalWidth > 0)), 'all sample icons decode');
      }
      await page.evaluate(({head, base, before}) => {
        const label = document.createElement('small');
        label.textContent = `${before ? '改前' : '改後'} · head ${head} · base ${base} · is_test 150021 · 本機推送重播`;
        label.style.cssText = 'position:fixed;bottom:38px;left:4px;right:4px;z-index:99999;background:#111;color:white;font:9px monospace';
        document.body.append(label);
      }, {head, base, before: mutant === 'before'});
      const cdp = await page.context().newCDPSession(page), reactions = [];
      for (const [name, top, bottom] of [['safe', 59, 34], ['plain', 0, 0]]) {
        await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top, bottom, left: 0, right: 0}});
        for (const tab of ['equipment', 'inventory']) {
          const started = performance.now();
          await page.locator(`[data-tab="${tab}"]`).click();
          if (tab === 'inventory') await page.locator(`[data-inventory="${mutant === 'before' ? 'etc' : 'equipment'}"]`).click();
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          reactions.push(performance.now() - started);
          await page.screenshot({path: `${screenshot}-${tab}-${name}.png`});
        }
      }
      console.log('LOCAL_FIXTURE_METRICS', JSON.stringify(await page.evaluate(reactions => ({
        navigationMs: performance.getEntriesByType('navigation')[0].duration,
        clickToPaintMs: reactions.sort((a, b) => a - b),
        longTasksMs: window.displayLongTasks,
      }), reactions)));
      return;
    }
    const itemId = scenario === 'known' ? 1264 : scenario === 'untranslated' ? 1100 : 999999999;
    if (scenario === 'cards') {
      await page.evaluate(() => {
        setInventoryLoading(false);
        const item = {itemId: 1264, inventoryIndex: 0, amount: 1, category: 'equipment', equipMask: 34, equipped: true,
          cardIds: [4025, 4025, 4025, 4025]};
        setInventory([item]);
        setEquipment({charId: 150021, name: 'GateTwoNovice01', classId: 0, sex: 'M'}, [itemEquipmentEntry(item)]);
      });
      assert.match(await page.locator('.equip-slot[data-slot="rightHand"]').textContent(), /邪骸戰士卡片 ×4/u);
      assert.match(await page.locator('#equipmentInventoryList').textContent(), /邪骸戰士卡片 ×4/u);
      const slot = page.locator('.equip-slot[data-slot="rightHand"]');
      assert.match(await slot.getAttribute('title'), /邪骸戰士卡片 ×4/u);
      for (const marker of [254, 255, 256]) {
        await page.evaluate(marker => {
          const item = {itemId: 1264, inventoryIndex: 0, amount: 1, equipMask: 34, cardIds: [marker, 4025, 4025, 4025]};
          setInventory([item]);
          setEquipment({name: 'GateTwoNovice01', classId: 0, sex: 'M'}, [itemEquipmentEntry(item)]);
        }, marker);
        assert.equal(await slot.locator('.inserted-cards').count(), 0, 'special-card metadata is not inserted cards');
        assert.equal(await page.locator('#equipmentInventoryList .inserted-cards').count(), 0);
      }
      await page.evaluate(() => {
        const item = {itemId: 1264, inventoryIndex: 0, amount: 1, equipMask: 34, card0: 999999998, card1: 0, card2: 0, card3: 0};
        setInventory([item]);
        setEquipment({name: 'GateTwoNovice01', classId: 0, sex: 'M'}, [itemEquipmentEntry(item)]);
      });
      assert.equal(await slot.locator('.inserted-cards').textContent(), '卡片：未知物品 #999999998 ×1');
      assert.equal(await page.locator('#equipmentInventoryList .inserted-cards').textContent(), '卡片：未知物品 #999999998 ×1');
      await page.evaluate(() => setEquipment({name: 'GateTwoNovice01', classId: 0, sex: 'M'}, []));
      assert.equal(await slot.locator('.inserted-cards').count(), 0, 'empty equipment clears old cards');
      return;
    }
    if (scenario === 'inventory') {
      await page.evaluate(() => {
        setInventoryLoading(false);
        setInventory([{itemId: 999999999, inventoryIndex: 0, amount: 1, category: 'etc', equipMask: 2, equipped: true}]);
      });
      const equipped = page.locator('#equipmentInventoryList .inventory-item');
      assert.equal(await equipped.count(), 1, 'a Native worn position classifies missing-catalog equipment');
      assert.equal(await equipped.getAttribute('data-category'), 'equipment');
      assert.equal(await equipped.locator('b').textContent(), '未知物品 #999999999');
      assert.equal(await equipped.locator('.item-icon-missing').count(), 1, 'missing icon has an explicit placeholder');
      assert.equal(await equipped.locator('.item-icon-missing').textContent(), '?');
      for (const type of [4, 5, 8, 10, 12, 'Weapon', 'Armor', 'PetArmor', 'Ammo', 'ShadowGear']) {
        await page.evaluate(type => setInventory([{itemId: 999999999, inventoryIndex: 0, amount: 1, category: 'etc', type}]), type);
        assert.equal(await equipped.count(), 1, `Native type ${type} classifies unworn equipment`);
      }
      await page.evaluate(() => setInventory([{itemId: 4025, inventoryIndex: 0, amount: 1, category: 'etc'}]));
      assert.equal(await equipped.count(), 0, 'a card is not reclassified as equipment');
      return;
    }
    await page.evaluate(id => setEquipment({charId: 150021, name: 'GateTwoNovice01', classId: 0, sex: 'M', hair: 1, hairColor: 0},
      [{itemId: id, slot: 'rightHand', refine: 10}]), itemId);
    const slot = page.locator('.equip-slot[data-slot="rightHand"]');
    if (scenario === 'known') {
      assert.equal(await slot.locator('b').textContent(), '+10 多變拳刃');
      assert.equal(await slot.locator('img').count(), 1, 'catalog gives the equipped weapon an icon');
      const iconUrl = payload.indexes.itemMetadata.find(item => item.itemId === 1264).icon.webPath;
      assert.equal(await slot.locator('img').getAttribute('src'), iconUrl, 'real catalog icon URL');
      const response = await page.request.get(new URL(iconUrl, page.url()).href);
      assert.equal(response.status(), 200, 'private media validates recorded size and SHA-256');
      await slot.locator('img').evaluate(image => image.decode());
      assert.ok(await slot.locator('img').evaluate(image => image.naturalWidth > 0), 'real client icon decoded');
    } else {
      assert.equal(await slot.locator('b').textContent(), `+10 未知物品 #${itemId}`);
      assert.doesNotMatch(await slot.getAttribute('title'), /undefined|Unknown|English/u);
      assert.equal(missingNames.length, 1, 'missing item name is diagnosed');
      await page.evaluate(id => setEquipment({name: 'GateTwoNovice01', classId: 0, sex: 'M'},
        [{itemId: id, slot: 'rightHand', refine: 10, name: 'Unknown English Weapon'}]), itemId);
      assert.equal(await slot.locator('b').textContent(), `+10 未知物品 #${itemId}`, 'no English runtime fallback');
      assert.equal(missingNames.length, 1, 'repeated name miss is deduplicated');
    }
    if (screenshot) {
      await page.evaluate(({head, base}) => {
        const label = document.createElement('small');
        label.textContent = `head ${head} · base ${base} · is_test 150021 · 推送重播`;
        label.style.cssText = 'position:fixed;bottom:38px;left:4px;z-index:99999;background:#111;color:white;font:9px monospace';
        document.body.append(label);
      }, {head, base});
      const cdp = await page.context().newCDPSession(page);
      for (const [name, top, bottom] of [['safe', 59, 34], ['plain', 0, 0]]) {
        await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top, bottom, left: 0, right: 0}});
        await page.screenshot({path: `${screenshot}-${name}.png`});
      }
    }
  } finally {
    try { await fixture.close(); }
    finally { if (temporaryMediaRoot) rmSync(temporaryMediaRoot, {recursive: true, force: true}); }
  }
}
