// G8L-211 裝備 and 道具 pages (12/24) in a real browser: the shared bag of pictures (order, marks, counts, foot), the comparison with what is worn, the wear word, and
// the glass canvas. The expected values come from 道具頁規格-1224 and the user's words, not from the code. Then each mutant (in memory) must fail an assertion.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createDashboardFixture} from './lib/dashboard-browser-fixture.mjs';
import {DESKTOP, PHONE, openPage} from './lib/top-bar-browser-checks.mjs';

const slot = (i, category, name, more = {}) => ({itemId: 90000 + i, inventoryIndex: i, inventoryGeneration: 1, category, name, amount: 1, refine: 0, cardIds: [], equipped: false, equipMask: 0, equipTarget: 0, usable: category === 'consumable', ...more});
const gear = (i, name, place, more = {}) => slot(i, 'equipment', name, {equipTarget: place, canEquip: true, ...more});
const BAG = [
  slot(2, 'etc', '礦石', {amount: 1234, fv: 1}), gear(3, '厚衣', 16, {refine: 4, fv: 0}), slot(4, 'consumable', '藥水', {amount: 86}), gear(5, '劍', 2),
  slot(6, 'card', '波利卡', {equipLocations: ['Armor']}), gear(7, '甲衣', 16, {equipped: true, equipMask: 16}), gear(8, '戒指一', 136, {equipped: true, equipMask: 8}), gear(9, '戒指二', 136), gear(10, '鞋', 64),
  ...Array.from({length: 60}, (_, i) => slot(20 + i, 'etc', `材料${i}`, {amount: 2})),
];
const FIGURES = {90003: {defense: 20, slots: 0}, 90007: {defense: 15, slots: 0}, 90005: {attack: 50}, 90010: {}, 90008: {}, 90009: {}};

async function checks(transform) {
  const fixture = await createDashboardFixture(transform), {server, browser} = fixture;
  try {
    const page = await openPage(browser, server, PHONE), posts = [], J = (f, a) => page.evaluate(f, a);
    page.on('request', request => { if (request.method() === 'POST' && /item-action/.test(request.url())) posts.push(request.url()); });
    const set = (bag, loading = false) => J(([list, wait]) => { inventoryLoading = wait; setInventory(list); }, [bag, loading]);
    const order = (list = '#inventoryList') => J(q => [...document.querySelectorAll(`${q} .inventory-item`)].map(n => Number(n.dataset.inventoryIndex)), list);
    const tile = (i, part, list = '#inventoryList') => J(([q, n, s]) => { const e = document.querySelector(`${q} .inventory-item[data-inventory-index="${n}"] ${s}`); return e ? e.textContent : null; }, [list, i, part]);
    await J(() => loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0')); // the login path loads it
    await J(figures => { const real = window.roAssetResolver, mine = {resolveEquipmentAsset: item => figures[item.itemId] ?? null, resolveItemAsset: () => null}; window.roAssetResolver = new Proxy({}, {get: (_, key) => mine[key] ?? (typeof real[key] === 'function' ? real[key].bind(real) : real[key])}); }, FIGURES);
    const show = tab => page.click(`#game .tabs > button[data-tab="${tab}"]`);
    await show('inventory');
    await J(() => TopBar.render({gachaTokens: 37}));
    await set([...BAG, slot(99, 'etc', '轉蛋代幣', {itemId: 60000, amount: 37})]);
    assert.equal((await order()).includes(99), false);
    assert.equal(await J(() => document.querySelector('#topBarTokenCount').textContent), '37');
    assert.equal(await J(() => document.querySelector('[data-inventory="all"] small').textContent), '69');
    await page.click('[data-inventory="etc"]');
    assert.equal((await order()).length, 61);
    await page.click('[data-inventory="all"]');
    assert.deepEqual(await J(() => {
      const desc = document.createElement('div');
      RoOriginalUiKit.RoItemDetail.renderDescription(desc, ['服飾：<NAVI>造型師<INFO>prontera,', '12,34</INFO></NAVI>可染色']);
      const fallback = RoOriginalUiKit.RoItemDetail.buildModel({description: '<NAVI>染色<INFO>map,1,2</INFO></NAVI>'});
      return [desc.textContent, fallback.description];
    }), ['服飾：造型師可染色', '染色']);
    await set([], true); assert.equal(await J(() => document.getElementById('inventoryTotal').textContent), '背包讀取中');
    await set(BAG);

    // Order: consumables, equipment by place (weapon, armour, shoes, accessory), cards, the rest; within a place as the server keeps it.
    const first = [4, 5, 3, 7, 10, 8, 9, 6, 2, 20];
    assert.deepEqual((await order()).slice(0, 10), first, 'the same kind of equipment stands together');
    const swapped = BAG.map(item => item.inventoryIndex === 3 ? {...item, equipped: true, equipMask: 16} : item.inventoryIndex === 7 ? {...item, equipped: false, equipMask: 0} : item);
    await set(swapped); assert.deepEqual((await order()).slice(0, 10), first, 'putting one on moves no tile'); assert.equal(await tile(3, 's'), '穿'); assert.equal(await tile(7, 's'), null); await set(BAG);
    await page.click('#bagSort'); assert.deepEqual((await order()).slice(1, 4), [5, 7, 3], '整理: by name inside a place'); assert.equal(await J(() => document.getElementById('bagSort').getAttribute('aria-pressed')), 'true');
    await page.click('#bagSort'); assert.deepEqual((await order()).slice(0, 10), first, '整理 again: back'); assert.deepEqual(posts, [], '整理 sends nothing');

    // Marks, counts, foot.
    assert.deepEqual([await tile(2, 'strong'), await tile(3, 'em'), await tile(7, 's'), await tile(6, 'em'), await tile(5, 'strong')], ['1,234', '+4', '穿', '鎧甲', null], 'amount, refine, worn, card place; no "1"');
    assert.deepEqual([await tile(2, 'q'), await tile(3, 'q'), await tile(4, 'q')], ['★', null, null], 'a star only where the server says locked');
    assert.deepEqual(await J(() => [...document.querySelectorAll('[data-inventory]')].map(b => b.textContent)), ['全部69', '消耗1', '裝備6', '卡片1', '其他61'], 'five kinds with their counts');
    assert.equal(await J(() => document.getElementById('inventoryTotal').textContent), '背包 69／100');
    await page.click('[data-inventory="equipment"]'); assert.deepEqual(await order(), [5, 3, 7, 10, 8, 9]); await page.click('[data-inventory="all"]');
    assert.equal(await J(() => [...document.querySelectorAll('[data-bag-service]')].filter(b => b.getClientRects().length).length), 0, '倉庫 / 商店 wait for the server');
    const services = (derived, opener) => J(([d, has]) => { window.opened = []; globalThis.openPortableService = has ? kind => opened.push(kind) : undefined; lastState = {derived: d}; renderInventory(); return [...document.querySelectorAll('[data-bag-service]')].filter(b => b.getClientRects().length).map(b => b.textContent).join(); }, [derived, opener]);
    assert.deepEqual([await services({}, true), await services({portableService: false}, true), await services({portableService: true}, false), await services({portableService: true}, true)], ['', '', '', '倉庫,商店'], 'shown only when the server has it on and there is a window to open');
    assert.deepEqual(await J(() => [{portable: true, field: true}, {portable: false}, {}].map(supply => StateDelta.project({supply}, 1).derived.portableService)), [true, false, false], 'supply.portable');
    await page.click('[data-bag-service="KAFRA"]'); await page.click('[data-bag-service="MERCHANT"]'); assert.deepEqual(await J(() => opened), ['KAFRA', 'MERCHANT']);

    // Layout: five across, inside the plate, above the bottom keys, nothing cut.
    for (const [width, height] of [[393, 852], [375, 667], [320, 568]]) {
      await page.setViewportSize({width, height});
      const at = await J(() => {
        const box = e => e.getBoundingClientRect(), tiles = [...document.querySelectorAll('#inventoryList .inventory-item')].map(box), plate = box(document.querySelector('#inventory .gear-plate')), list = document.getElementById('inventoryList');
        return {across: tiles.filter(r => Math.abs(r.top - tiles[0].top) < 1).length, size: tiles[0].width, bottom: plate.bottom, keys: box(document.querySelector('#game > .tabs')).top, bar: box(document.getElementById('topBar')).bottom, top: plate.top,
          wide: document.documentElement.scrollWidth - innerWidth, scrolls: list.scrollHeight > list.clientHeight, cut: [...document.querySelectorAll('#inventory .gear-plate button, #inventoryTotal')].filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)};
      });
      assert.equal(at.across, 5, `${width}: five across`); assert.ok(at.size >= 44, `${width}: a finger fits a tile (${at.size})`); assert.ok(at.bottom <= at.keys && at.top >= 59, `${width}: between the bars ${JSON.stringify(at)}`);
      assert.ok(at.wide <= 0 && at.scrolls && !at.cut.length, `${width}: the bag scrolls, the page does not, no word is cut ${JSON.stringify(at)}`);
    }
    await page.setViewportSize({width: 393, height: 852});

    // The wear word and the comparison: only figures both have.
    assert.deepEqual(await J(() => [3, 7, 9, 10].map(i => wearWord(inventoryItems.find(item => item.inventoryIndex === i)))), ['換上', '卸下', '穿上', '穿上'], 'another worn / this worn / a free accessory side / nothing there');
    const compare = i => J(n => { const item = inventoryItems.find(row => row.inventoryIndex === n); showWornComparison({item, resolved: window.roAssetResolver.resolveEquipmentAsset(item)}, document.querySelector(`#inventoryList [data-inventory-index="${n}"]`), true); const box = document.getElementById('itemDetailCompare'); return box.hidden ? '' : box.textContent; }, i);
    const armour = await compare(3); assert.match(armour, /甲衣比.*▲ 防禦多 5.*20（身上 15）/); assert.doesNotMatch(armour, /卸下|攻擊多|卡片洞/);
    assert.equal(await J(() => document.querySelector('#inventoryList .is-compared')?.dataset.inventoryIndex), '3');
    assert.equal(await compare(9), '', 'no figures: no comparison'); await J(() => showWornComparison()); assert.equal(await J(() => document.querySelectorAll('.is-compared, .is-under-sheet').length), 0);

    // A tap opens 道具說明 also for an item with no picture (the tiles carry no names); the next tile can be tapped beside it; its button says the wear word.
    const detail = () => J(() => { const w = document.getElementById('cardArtPreview'); return w.classList.contains('hidden') ? null : [document.getElementById('itemDetailName').textContent, document.getElementById('cardArtPreviewAction').textContent.trim()]; });
    const tap = async i => { await page.click(`#inventoryList [data-inventory-index="${i}"]`); await page.waitForFunction(n => document.querySelector('#inventoryList .is-compared')?.dataset.inventoryIndex === String(n), i, {timeout: 3000}).catch(() => {}); return detail(); };
    assert.deepEqual(await tap(5), ['劍', '穿上']); assert.deepEqual(await tap(3), ['厚衣', '換上'], 'the next tile, with the window open');
    const listed = () => J(() => [...document.querySelectorAll('#itemDetailStats > li')].map(row => row.firstChild.textContent)); // a figure stands once: in the comparison, or in the list when there is none
    assert.ok(!(await listed()).includes('防禦'), 'compared: not listed as well'); assert.deepEqual(await tap(7), ['甲衣', '卸下']); assert.ok((await listed()).includes('防禦'), 'nothing to compare: listed');
    await page.keyboard.press('Escape'); assert.equal(await detail(), null);

    // 裝備: the same tiles by kind, and 服飾 on its own page.
    await show('equipment');
    assert.deepEqual(await order('#equipmentInventoryList'), [5, 3, 7, 10, 8, 9]); await page.click('[data-gear-kind="card"]'); assert.deepEqual(await order('#equipmentInventoryList'), [6]); assert.equal(await tile(6, 'em', '#equipmentInventoryList'), '鎧甲');
    await page.click('[data-gear-kind="equipment"]'); assert.equal(await J(() => getComputedStyle(document.getElementById('equipmentInventoryList')).gridTemplateColumns.split(' ').length), 6, 'six across in the shorter bag');
    assert.notEqual(await J(() => getComputedStyle(document.querySelector('#equipment .gear-drop')).backgroundColor), 'rgba(0, 0, 0, 0)', 'without liquid glass the chosen page still has its drop');
    const seen = q => J(s => Boolean(document.querySelector(s)?.getClientRects().length), q);
    assert.deepEqual([await seen('#costumeEquipment .equip-slot'), await seen('#equipment [data-slot="armor"]')], [false, true]); await page.click('[data-gear-tab="costume"]');
    assert.deepEqual([await seen('#costumeEquipment .equip-slot'), await seen('#equipment [data-slot="armor"]')], [true, false], '服飾 is a page of its own'); await page.click('[data-gear-tab="gear"]');

    // 12/25 (user's phone): three whole rows of the bag under the character, with the wallet strip there too; the figures fold away above it.
    await J(() => { gearKind = 'etc'; renderGearBag(); });
    const rows = () => J(() => { const box = e => e.getBoundingClientRect(), bag = box(document.getElementById('equipmentInventoryList')), plate = document.querySelector('#equipment .gear-plate'), low = Math.min(bag.bottom, box(plate).bottom);
      return {rows: new Set([...document.querySelectorAll('#equipmentInventoryList .inventory-item')].map(box).filter(r => r.top >= bag.top - 1 && r.bottom <= low + 1).map(r => Math.round(r.top))).size, clear: box(plate).bottom <= box(document.querySelector('#walletBar')).top, still: plate.scrollHeight <= plate.clientHeight + 1}; });
    for (const [width, height] of [[393, 852], [390, 844], [430, 932]]) { await page.setViewportSize({width, height}); const at = await rows(); assert.ok(at.rows >= 3 && at.clear && at.still, `${width}x${height}: ${JSON.stringify(at)}`); }
    await page.setViewportSize({width: 375, height: 667}); await J(() => { const plate = document.querySelector('#equipment .gear-plate'); plate.scrollTop = plate.scrollHeight; }); assert.ok((await rows()).rows >= 3, 'a short phone: the plate scrolls to three whole rows');
    await page.setViewportSize({width: 393, height: 852});
    const figures = () => J(() => [...document.querySelectorAll('#equipmentStats > div')].map(row => row.textContent));
    const push = stats => J(sent => { const {character, derived} = StateDelta.project({stats: sent, hp: [40, 50], sp: [5, 9]}, 1); setCharacter({charId: 1, name: '小茶', classId: 1, ...character}, derived); return [document.querySelector('#gearStatsToggle > b').textContent, document.getElementById('derivedStats').hidden]; }, stats);
    const base = {str: 9, agi: 8, vit: 7, int: 6, dex: 5, luk: 4, points: 3};
    assert.deepEqual(await push(base), ['力量\u00a09　敏捷\u00a08　體質\u00a07', true], 'the server sends no fighting figures: none are drawn'); assert.ok((await figures()).length >= 9 && (await figures()).every(text => !text.includes('—') || text.startsWith('技能點')), String(await figures()));
    assert.deepEqual(await push({...base, strBonus: 2, attack: 148, attackBonus: 37, def: 42, defBonus: 58, matk: 21, matkBonus: 3, mdef: 4, mdefBonus: 17, hit: 164, flee: 132, fleeBonus: 12, critical: 6, aspd: 168}), ['攻擊\u00a0148+37　防禦\u00a042+58', false]);
    for (const text of ['力量9+2', '攻擊148+37', '魔攻21+3', '迴避132+12', '攻速168']) assert.ok((await figures()).includes(text), `${text}: ${await figures()}`);
    await push({...base, strBonus: -3, agiBonus: 0, attack: 148, attackBonus: 0, def: 42, defBonus: -5, matk: 0, matkBonus: 0}); for (const text of ['力量9−3', '敏捷8', '攻擊148', '防禦42−5', '魔攻0']) assert.ok((await figures()).includes(text), `a bonus below or at 0, ${text}: ${await figures()}`);
    assert.equal(await seen('#equipmentStats'), false); await page.click('#gearStatsToggle'); assert.equal(await seen('#equipmentStats'), true); assert.equal(await J(() => document.getElementById('gearStatsToggle').getAttribute('aria-expanded')), 'true');
    assert.ok((await rows()).still, 'open: the bag gives way, the plate does not scroll'); await page.click('#gearStatsToggle'); assert.equal(await seen('#equipmentStats'), false);
    // What just happened is said over the plate and goes away; what waits for the server stays.
    const place = () => J(() => document.getElementById('equipmentInventoryList').getBoundingClientRect().height), before = await place();
    await J(() => setItemActionNotice('已使用 紅色藥水')); assert.equal(await seen('#equipmentItemNotice'), true); assert.equal(await place(), before, 'it takes no room');
    await page.waitForTimeout(4400); assert.equal(await seen('#equipmentItemNotice'), false, 'gone by itself');
    await J(() => setItemActionNotice('正在送出操作', true)); await page.waitForTimeout(4400); assert.equal(await seen('#equipmentItemNotice'), true, 'still waiting'); await J(() => setItemActionNotice(''));
    await J(() => { gearKind = 'equipment'; renderGearBag(); });

    // Glass: one canvas, on the page being looked at; none when leaving it or while the eye is open.
    await page.emulateMedia({reducedMotion: 'no-preference'});
    await J(() => { const c = document.createElement('canvas'); c.width = 90; c.height = 160; document.body.style.setProperty('background-image', `url("${c.toDataURL()}")`, 'important'); document.documentElement.dataset.liquidGlass = 'on'; });
    const canvases = () => J(() => ['equipment', 'inventory'].map(id => document.querySelectorAll(`#${id} .lg-canvas`).length).join());
    const settles = async (want, why) => { await page.waitForFunction(w => ['equipment', 'inventory'].map(id => document.querySelectorAll(`#${id} .lg-canvas`).length).join() === w, want, {timeout: 6000}).catch(() => {}); assert.equal(await canvases(), want, why); };
    await show('inventory'); await settles('0,1', 'only the page on screen has a canvas');
    await J(() => { document.querySelector('.combat-window').dataset.odinEye = 'on'; }); await settles('0,0', 'the eye is open: no second WebGL');
    await J(() => { delete document.querySelector('.combat-window').dataset.odinEye; }); await settles('0,1', 'the eye closed');
    await show('equipment'); await settles('1,0', 'left the page: its canvas is gone');
    assert.deepEqual(page.errors, []);
  } finally { await fixture.close(); }
}

test('cold equipment and costume icons recover after the index, and a delayed TW name follows the current weapon', {timeout: 45000}, async () => {
  const fixture = await createDashboardFixture();
  try {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await openPage({newPage: options => fixture.browser.newPage({...options, serviceWorkers: 'block'})}, fixture.server, viewport);
      try {
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        await page.route('**/api/ro-assets', async route => {
          await gate;
          await route.fulfill({json: {version: 'cold', itemIconIds: [1704, 19501, 2302], indexes: {items: [], equipment: [
            {itemId: 1704, enName: 'Composite Bow', slots: 3, translationStatus: 'english-fallback'}
          ]}}});
        });
        await page.route('**/api/ro-item-names?*', route => route.fulfill({json: {names: {1704: '坎普茲弓', 4002: '綠棉蟲卡片'}}}));
        await page.route('**/ro/client/rbl/item/**', route => route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="8"/></svg>'}));
        await page.click('[data-tab="equipment"]');
        await page.evaluate(async () => {
          await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0');
          inventoryLoading = false;
          const worn = [[1704, 2], [19501, 1024], [2302, 16]].map(([itemId, equipMask], inventoryIndex) => ({
            itemId, equipMask, category: 'equipment', equipped: true, amount: 1, inventoryIndex, inventoryGeneration: 1,
            name: inventoryIndex ? '測試' : 'Composite Bow', slotCount: inventoryIndex ? 0 : 3, cardIds: inventoryIndex ? [] : [4002, 4002, 0]
          }));
          setInventory(worn);
          setEquipment({charId: 7}, worn);
          setEquipment({charId: 7}, worn.slice(0, 2));
        });
        release();
        await page.waitForFunction(() => document.querySelectorAll('.equip-slot[data-asset-status="ready"] img').length === 2);
        assert.equal(await page.locator('.equip-slot[data-slot="armor"] img').count(), 0);
        await page.click('[data-gear-tab="costume"]');
        assert.equal(await page.locator('[data-slot="costumeHeadTop"] img').isVisible(), true);
        await page.click('[data-gear-tab="gear"]');
        await page.click('.equip-slot[data-slot="rightHand"]');
        await page.waitForFunction(() => document.querySelector('#itemDetailName').textContent === '雙倍生的 坎普茲弓');
        assert.match(await page.locator('#itemDetailCards').textContent(), /綠棉蟲卡片 × 2/);
        assert.deepEqual(page.errors, []);
      } finally { await page.close(); }
    }
  } finally { await fixture.close(); }
});

test('carded weapon details are visible from the bag and the worn slot on phone and desktop', {timeout: 45000}, async () => {
  const fixture = await createDashboardFixture();
  try {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await openPage(fixture.browser, fixture.server, viewport);
      try {
        const weapon = gear(5, '短劍', 2, {itemId: 1201, slotCount: 3, refine: 4,
          equipped: true, equipMask: 2, cardIds: [4006, 4006, 4006, 4700]});
        await page.evaluate(async item => {
          await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0');
          const real = window.roAssetResolver;
          const overrides = {
            resolveEquipmentAsset: () => ({name: '短劍', attack: 17, slots: 3}),
            loadItemDescription: async id => id === 4006 ? ['LUK+1。', '必殺攻擊+1。'] : null,
            bindItemName(node, row, format = name => name) {
              node.textContent = format(row.itemId === 4006 ? '瘋兔卡片' : row.name ?? '短劍');
              return node;
            }
          };
          window.roAssetResolver = new Proxy({}, {get: (_, key) => overrides[key] ?? real[key]});
          inventoryLoading = false;
          setInventory([item]);
          setEquipment({charId: 7}, [{...item, slot: 'rightHand', cardIds: undefined}]);
        }, weapon);
        const verify = async selector => {
          await page.locator(selector).click({timeout: 5000});
          await page.waitForFunction(() => !document.querySelector('#cardArtPreview').classList.contains('hidden'));
          assert.equal(await page.locator('#itemDetailName').textContent(), '+4 三倍幸運的 短劍');
          assert.match(await page.locator('#itemDetailCards').textContent(), /已插入的卡片.*瘋兔卡片 × 3.*LUK\+1。/u);
          assert.doesNotMatch(await page.locator('#itemDetailCards').textContent(), /4700/);
          await page.keyboard.press('Escape');
        };
        await page.locator('#game .tabs > button[data-tab="inventory"]').click();
        await verify('#inventoryList [data-inventory-index="5"]');
        await page.locator('#game .tabs > button[data-tab="equipment"]').click();
        await verify('#equipment .equip-slot[data-slot="rightHand"]');
        assert.deepEqual(page.errors, []);
      } finally { await page.close(); }
    }
  } finally { await fixture.close(); }
});

const only = process.env.GEAR_PAGES_ONLY; // part of a mutant's name: run that one
test('裝備 and 道具 pages', {timeout: 120000, skip: Boolean(only)}, () => checks());

const MUTANTS = [
  ['worn equipment jumps to the front', 'gear-bag.js', 'a.place - b.place ||', 'a.place - b.place || Number(b.item.equipped) - Number(a.item.equipped) ||'],
  ['equipment in arrival order', 'gear-bag.js', 'a.place - b.place ||', ''],
  ['整理 does nothing', 'gear-bag.js', "(bagSorted ? a.name", '(false ? a.name'],
  ['every item is starred', 'player-items.js', 'if (Number(item.fv) === 1) icon.append', 'if (true) icon.append'],
  ['the worn mark is gone', 'player-items.js', "if (item.equipped) icon.append(mark('s', '穿'));", ''],
  ['no picture, no window', 'player-items.js', "node.dataset.cardArtSource = asset?.webPath ?? '';", "if (!asset) return null; node.dataset.cardArtSource = asset.webPath;"],
  ['the card place is gone', 'player-items.js', "if (place) icon.append(mark('em', place[1]));", ''],
  ['倉庫 shows before the server can', 'gear-bag.js', 'lastState?.derived?.portableService === true && globalThis', 'globalThis'],
  ['倉庫 shows with no window to open', 'gear-bag.js', 'portableService === true && globalThis.openPortableService)', 'portableService === true)'],
  ['four across', 'gear-page.css', 'flex: 1 0 66px; grid-template-columns: repeat(5,', 'flex: 1 0 66px; grid-template-columns: repeat(4,'],
  ['the plate runs under the keys', 'gear-page.css', '  & .gear-bag { display: grid; flex: 1 0 66px;', '  & .gear-bag { display: grid; flex: 1 0 900px;'],
  ['the bag gives up its three rows', 'gear-page.css', 'flex-basis: calc((min(100vw, 496px) - 75px) / 2 + 22px);', 'flex: 0 0 66px;'],
  ['a missing figure is a dash', 'player-character.js', ".filter(([, , value]) => value !== '—')", ''],
  ['the fighting figures are dropped', 'state-delta.js', "if (f.stats[key] !== undefined) derived[key] = f.stats[key];\n      if", 'if (false) derived[key] = 0;\n      if'],
  ['the notice stays', 'app.js', 'if (message && !keep) setItemActionNotice.timer', 'if (false) setItemActionNotice.timer'],
  ['a free accessory side says 換上', 'gear-bag.js', 'compared.target === 136 &&', 'false &&'],
  ['a missing figure is compared as 0', 'gear-bag.js', "mine !== null && have !== null && (mine || have)", 'true'],
  ['the eye keeps the page canvas', 'liquid-page.mjs', '|| eye?.dataset.odinEye', ''],
  ['a left page keeps its canvas', 'liquid-page.mjs', '!host.getClientRects().length ||', 'false ||'],
  ['a figure stands in the list and in the comparison', 'gear-bag.js', "'卡片洞'))) row.remove();", "'卡片洞'))) row.isConnected;"],
];
for (const [name, file, from, to] of process.env.GEAR_PAGES_CLEAN ? [] : MUTANTS.filter(([name]) => !only || new RegExp(only).test(name))) test(`mutant killed: ${name}`, {timeout: 120000}, async () => {
  let hits = 0;
  await assert.rejects(() => checks((served, body) => { if (served !== file) return body; hits += body.split(from).length - 1; return body.replace(from, () => to); }), error => {
    assert.ok(hits >= 1, `mutation anchor not found in ${file}: ${from}`);
    assert.ok(error instanceof assert.AssertionError, `killed by a crash, not an assertion: ${error?.message}`);
    return true;
  }, `mutant survived: ${name}`);
});

test('Native inventory and wardrobe drive the worn display on desktop and mobile', {timeout: 45000}, async () => {
  const fixture = await createDashboardFixture();
  try {
    for (const viewport of [DESKTOP, PHONE]) {
      const page = await openPage(fixture.browser, fixture.server, viewport);
      try {
        await page.evaluate(async () => {
          await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0');
          closeStateStream();
          authenticated = true;
          gameEntryBootstrap = {character: {charId: 7}};
          StateDelta.StateEventSource = class extends EventTarget { close() {} };
          openStateStream();
        });
        const frame = (type, seq, f, cid = 7, epoch = 'gear') => page.evaluate(({type, seq, f, cid, epoch}) =>
          stateStream.dispatchEvent(new MessageEvent(type, {data: JSON.stringify({v: 1, t: type, seq, f, cid, epoch})})),
        {type, seq, f, cid, epoch});
        const count = async n => assert.match(await page.locator('#paperdollDetails').textContent(), new RegExp(`已裝備 ${n} 件`));
        const bag = [2, 16, 32, 64, 128, 256].map((eq, i) => ({i, id: 90000 + i, n: 1, eq}));
        const look = [0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0];
        await frame('full', 1, {name: 'Fixture', job: 0, look});
        assert.equal(await page.locator('[data-slot="armor"]').getAttribute('aria-busy'), 'true');
        await frame('delta', 2, {inv: {gen: 2, d: bag}});
        await count(6);
        assert.equal(await page.locator('#equipment .equip-slot[data-action="unequip"]').count(), 6);
        await frame('full', 3, {inv: {gen: 2, n: 6}, equip: [[2, 90000, 0]]});
        await frame('delta', 4, {equip: [[2, 90000, 0]]});
        await count(6);
        await frame('delta', 5, {cw: {all: true, w: [[1, 90003], [2, 91002]], blocked: [2]}});
        const costume = page.locator('[data-slot="costumeHeadTop"]');
        await page.waitForFunction(() => document.querySelector('[data-slot="costumeHeadTop"]').classList.contains('equipped'));
        await count(7);
        for (const attr of ['data-action', 'data-item-action', 'data-inventory-index']) assert.equal(await costume.getAttribute(attr), null);
        assert.equal(await page.locator('[data-slot="costumeHeadMid"].equipped').count(), 0);
        assert.deepEqual(await costume.evaluate(slot => {
          openCardArtPreview(slot, true);
          const lock = document.getElementById('cardArtPreviewLock');
          const result = [document.getElementById('cardArtPreviewAction').classList.contains('hidden'),
            lock.classList.contains('hidden'), lock.onclick];
          closeCardArtPreview();
          return result;
        }), [true, true, null]);
        await page.evaluate(() => {
          hallSeen = () => false;
          document.documentElement.classList.add('odin-fs');
        });
        await frame('delta', 6, {inv: {gen: 3, d: bag.map(item => ({...item, eq: 0}))}, equip: [[2, 90000, 0]]});
        await frame('delta', 7, {cw: {w: [[1, 0]], blocked: []}});
        await page.waitForFunction(() => roWardrobeGear(7)?.[1] === 91002);
        await page.evaluate(() => { document.documentElement.classList.remove('odin-fs'); payHall(); });
        await page.waitForFunction(() => document.querySelector('[data-slot="costumeHeadMid"]').classList.contains('equipped'));
        await count(1);
        assert.equal(await page.locator('#equipment .equip-slot[data-action="unequip"]').count(), 0);
        await page.evaluate(() => { closeStateStreamTemporarily(); openStateStream(); });
        await frame('full', 8, {inv: {gen: 4, d: []}});
        await count(0);
        await frame('delta', 9, {cw: {all: true, w: [[4, 91004]]}});
        await page.waitForFunction(() => document.querySelector('[data-slot="costumeGarment"]').classList.contains('equipped'));
        await count(1);
        await frame('gone', 10, {});
        await count(0);
        assert.equal(await page.locator('[data-slot="armor"]').getAttribute('aria-busy'), 'true');
        await page.evaluate(() => {
          applyStateBody({character: {charId: 8, name: 'Other', classId: 0}, inventory: [], equipment: []});
          closeStateStream();
          openStateStream();
        });
        await frame('full', 1, {name: 'Other', job: 0, inv: {gen: 1, d: []}}, 8, 'other');
        await frame('delta', 2, {cw: {all: true, w: [[1, 90003]]}}, 7, 'other');
        await count(0);
        assert.equal(await page.locator('.equip-slot.equipped').count(), 0);
        assert.deepEqual(page.errors, []);
      } finally {
        await page.close();
      }
    }
  } finally {
    await fixture.close();
  }
});
