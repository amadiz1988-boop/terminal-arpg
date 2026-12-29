// G8L-211 TW monster cards on the player's screens (user, 12/24: 「做跟RO卡片一樣的事情」「該出現美術圖的地方，就用美術圖」; 12/25: one small icon, the RO card's in blue).
// The real page (index.html and its modules) in a real Chromium against the synthetic server; expected values are the user's words, not the code's. Then each mutant must fail (TW_CARD_MUTANTS=all).
// TW_CARD_SHOTS=<dir> and TW_CARD_PUBLIC=<public dirs, ;> take pictures with the real private files; without them every picture is a blank of its size.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
import {portableWorld, CID, AID} from './lib/portable-service-data.mjs';
import {portableWindow} from '../ops/ro-stack/persistent-agent/portable-window.mjs';
import {projectMerchantCategory} from '../ops/ro-stack/merchant-category-projection.mjs';
import {auctionCatalog} from '../ops/ro-stack/auction-service.mjs';
import {replaceTwTexts, twCardRow} from './build-tw-card-index.mjs';
import {getItemDescriptions, getRoAssetPublicSnapshot, resolveItemAsset, resolveItemIcon} from '../ops/ro-stack/ro-asset-resolver.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '..'), read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const shotDir = process.env.TW_CARD_SHOTS || null, publicDirs = (process.env.TW_CARD_PUBLIC || '').split(';').filter(Boolean);
const TW = 61001, ELITE = 61004, RO = 4001, BOX = 60101, NAME = '葉子精卡片';
const BIG = /^\/ro\/client\/items\/tw-card\/[CT]\d{3}\.[0-9a-f]{16}\.webp$/u, TILE = /^\/ro\/client\/items\/tw-card\/tile\/[CT]\d{3}\.[0-9a-f]{16}\.webp$/u;
// The four cards on the screens get their kind here, from the builder itself, whatever the signed table says: one of each, and 葉子精 without (the page still draws a card that has none).
const KINDS = {61002: ['active', '主動技', '蜜蜂卡片'], 61003: ['support', '輔助', '飛天豬卡片'], [ELITE]: ['passive', '被動', '布布國王卡片']};
const typed = new Map(Object.entries({...KINDS, [TW]: [null, '', NAME]}).map(([id, [type, , name]]) => { const card = resolveItemAsset(Number(id)), file = at => at.split('tw-card/')[1];
  return [Number(id), twCardRow({card: `C${String(id - 61000).padStart(3, '0')}`, name}, [name.replace('卡片', '')], {big: file(card.cardArt.webPath), tile: file(card.tileArt)}, type)]; }));
const typedText = new Map(JSON.parse(replaceTwTexts('{"stats":{},"entries":[\n[1,["x"]]\n]}', [...typed.values()])).entries), withKind = row => typed.has(row.itemId) ? {...row, cardType: typed.get(row.itemId).cardType, description: typed.get(row.itemId).description} : row;
const published = getRoAssetPublicSnapshot(), snapshot = JSON.stringify({...published, indexes: {...published.indexes, items: published.indexes.items.map(withKind)}});
const ICON = resolveItemIcon(TW), catalog = auctionCatalog([TW, 61002, 61003, ELITE, RO, BOX].map(id => withKind(resolveItemAsset(id))));
const listing = (id, itemId) => ({id, version: 1, itemId, amount: 1, unitPrice: 1200, seller: '別人', state: 'ACTIVE', itemJson: '{}', expiresAt: Date.now() / 1000 + 9e4});
const AUCTION = {charId: CID, accountId: AID, consistent: true, available: true, map: 'g8l_hub', revision: 5, name: 'fixture', zeny: 99999, items: catalog, market: [listing(1, TW), listing(2, RO), listing(3, ELITE), listing(4, 61002), listing(5, 61003), listing(6, BOX)], myListings: [], orders: [], myOrders: [],
  inventory: [[1, TW, 3], [2, 61002, 12], [3, 61003, 99], [4, ELITE, 1]].map(([inventoryIndex, itemId, amount]) => ({inventoryIndex, itemId, amount, itemJson: '{}'})), watches: [], watchListings: [], watchOrders: [], watchCounts: {market: 0, orders: 0}, attachments: [{id: 9, version: 1, mailId: 7, kind: 'ITEM', itemId: TW, amount: 1, state: 'PENDING', itemJson: '{}'}],
  mail: [{id: '7', sender_kind: 'SYSTEM', sender_name: '拍賣場', title: '成交', body: '', read: 0, starred: 0, createdAt: 1}], mailSummary: [{unread: 1, count: 1}], slots: 1, maxSlots: 100, weight: 1, maxWeight: 1000};

const shown = page => page.waitForFunction(() => !document.querySelector('#cardArtPreview').classList.contains('hidden') && !/載入中/.test(document.querySelector('#cardArtPreviewDescription').textContent));
async function open({map, transform}) {
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []}), browser = await chromium.launch();
  const w = portableWorld({map}); w.price[TW] = 10; w.price[RO] = 10; w.price[61003] = 10;
  for (const [inventoryIndex, itemId, amount, fv] of [[40, TW, 3, 0], [41, ELITE, 1, 0], [42, RO, 2, 0], [43, 61002, 12, 1], [44, 61003, 99, 0]]) w.bag.push({inventoryIndex, itemId, amount, fv, category: 'card'});
  Object.assign(fixture.state, {hunting: map !== 'g8l_hub', map, zeny: w.zeny, gen: w.generation, rev: w.revision, inventory: w.state().inventory.map(({inventoryGeneration, ...row}) => row)});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext({viewport: {width: 393, height: 805}, deviceScaleFactor: shotDir ? 3 : 1, isMobile: true, hasTouch: true}), page = await context.newPage(); page.setDefaultTimeout(10000);
  page.errors = []; page.pictures = []; page.on('pageerror', error => page.errors.push(error.message));
  const json = (route, body) => route.fulfill({contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body)});
  await context.route(/\.(m?js|css)(\?.*)?$/u, async route => {
    const response = await route.fetch(); await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())}); });
  await context.route('**/ro/client/**', async route => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname); page.pictures.push(name);
    const sha = /^\/ro\/client\/rbl\/item\/(\d+)\.png$/u.exec(name), stored = sha ? resolveItemIcon(Number(sha[1])) : name, file = stored?.replace(/\/rbl\/item\/([0-9a-f]{64})\.png$/u, '/rbl/obj/$1.bin');
    if (page.hold && BIG.test(name)) await page.hold;
    for (const dir of publicDirs) if (file && fs.existsSync(path.join(dir, file))) return route.fulfill({contentType: /\.(bin|png)$/u.test(file) ? 'image/png' : 'image/webp', body: fs.readFileSync(path.join(dir, file))});
    const [width, height] = BIG.test(name) ? [600, 800] : TILE.test(name) ? [240, 320] : /tw-box\//u.test(name) ? [75, 100] : /items\//u.test(name) ? [300, 400] : [24, 24];
    return route.fulfill({contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#7aa"/></svg>`});
  });
  await context.route('**/ro/data/**', route => { const file = path.join(repo, 'public', new URL(route.request().url()).pathname); return fs.existsSync(file) ? route.fulfill({contentType: 'application/json', body: fs.readFileSync(file)}) : route.fulfill({status: 404, body: ''}); });
  await context.route('**/api/ro-assets', route => json(route, snapshot));
  await context.route('**/api/ro-item-desc?*', route => { const body = getItemDescriptions(new URL(route.request().url()).searchParams.get('ids').split(',')); for (const id of Object.keys(body.descriptions)) if (typedText.has(Number(id))) body.descriptions[id] = typedText.get(Number(id)); return json(route, body); });
  await context.route('**/api/auction/snapshot*', route => { const sub = JSON.parse(new URL(route.request().url()).searchParams.get('filter') ?? '{}').market?.sub ?? 'all'; return json(route, {...AUCTION, market: AUCTION.market.filter(l => sub === 'all' || catalog[l.itemId].sub === sub)}); }); // as auction-service.mjs marketIds
  await context.route('**/api/portable?*', route => {
    const params = new URL(route.request().url()).searchParams, body = portableWindow(w.body(params.get('kind')), {charId: CID, accountId: AID});
    for (const item of [...(body.inventory ?? []), ...(body.storage ?? [])]) item.name = resolveItemAsset(item.itemId)?.name;
    return json(route, params.get('kind') === 'KAFRA' ? body : projectMerchantCategory(body, {accountId: AID, sessionScope: 's', params, resolveMetadata: resolveItemAsset}));
  });
  await context.route('**/ownership/commands', async route => {
    const {action, commandId, payload} = route.request().postDataJSON(); page.posts = [...(page.posts ?? []), {action, payload}];
    if (action !== 'portable_open') return route.fallback();
    await json(route, {command: {commandId, charId: CID, action, status: 'CONFIRMED', reasonCode: 'OK', receipt: null, resultingRevision: w.revision}});
    setTimeout(() => void page.evaluate(detail => window.dispatchEvent(new CustomEvent('native:service', {detail})), {type: 'service', cid: CID, serviceKind: payload?.serviceKind ?? route.request().postDataJSON().serviceKind, sid: page.posts.length}).catch(() => {}), 60);
  });
  await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`); await page.locator('#selectEnter').click();
  await page.locator('#game:not(.hidden)').waitFor(); await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9 && window.roAssetResolver?.resolveItemAsset({itemId: 61001})?.name);
  const head = process.env.TW_CARD_HEAD;
  if (head) await page.evaluate(text => { const tag = Object.assign(document.createElement('b'), {textContent: text}); tag.style.cssText = 'position:fixed;left:2px;top:2px;z-index:99999;font:10px monospace;color:#fff;background:#000a;padding:1px 3px;pointer-events:none'; document.body.append(tag); }, head);
  page.bar = tab => page.evaluate(id => document.querySelector(`#game .tabs > button[data-tab="${id}"]`).click(), tab);
  page.shot = async name => { if (shotDir) { await page.waitForTimeout(700); await page.screenshot({path: path.join(shotDir, `${name}.png`)}); } };
  page.src = selector => page.evaluate(q => { const image = document.querySelector(q); return image ? new URL(image.src, location.href).pathname : null; }, selector);
  // 道具說明 as the player sees it: what is on top of the screen, the picture and its box.
  page.detail = () => page.evaluate(() => {
    const window_ = document.querySelector('#cardArtPreview'), image = document.querySelector('#cardArtPreviewImage'); if (window_.classList.contains('hidden')) return null;
    const box = image.getBoundingClientRect(), top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2), key = document.querySelector('#cardArtPreviewAction');
    return {title: document.querySelector('#cardArtPreviewTitle').textContent, name: document.querySelector('#itemDetailName').textContent, src: new URL(image.src).pathname, width: Math.round(box.width), height: Math.round(box.height), loaded: image.naturalWidth,
      onTop: window_.contains(top), whole: (() => { const t = document.querySelector('#cardArtPreviewDescription').getBoundingClientRect(), b = document.querySelector('#cardArtPreview .ro-item-detail-body').getBoundingClientRect(); return t.bottom <= b.bottom + 1 && t.right <= b.right + 1; })(), text: document.querySelector('#cardArtPreviewDescription').innerText, action: key.getClientRects().length ? key.textContent.trim() : ''};
  });
  page.close = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#cardArtPreview').classList.contains('hidden')); };
  // The word that says what kind of card it is: its place, and how it reads on what is behind it (WCAG contrast; the panel is taken at its lightest, white behind the glass).
  page.kindOf = selector => page.evaluate(q => {
    const node = document.querySelector(q), ink = document.createElement('canvas').getContext('2d', {willReadFrequently: true}); ink.fillStyle = '#fff'; ink.fillRect(0, 0, 1, 1); const parents = [];
    for (let n = node; n; n = n.parentElement) parents.unshift(getComputedStyle(n).backgroundColor);
    for (const color of parents) { ink.fillStyle = color; ink.fillRect(0, 0, 1, 1); }
    const light = () => { const [r, g, b] = [...ink.getImageData(0, 0, 1, 1).data].map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
    const pixel = () => [...ink.getImageData(0, 0, 1, 1).data].slice(0, 3), under = light(), ground = pixel(); ink.fillStyle = getComputedStyle(node).color; ink.fillRect(0, 0, 1, 1);
    const over = light(), text = pixel(), [r, g, b] = text.every(v => v === 255) ? ground : text; // the colour is the letter's or, on a white letter, the square's
    return {text: node.textContent, spoken: node.getAttribute('aria-label'), contrast: (Math.max(over, under) + .05) / (Math.min(over, under) + .05), hue: [r, g, b].indexOf(Math.max(r, g, b))};
  }, selector);
  page.kind = async (why, selector, text, spoken = text) => { const at = await page.kindOf(selector); assert.deepEqual([at.text, at.spoken ?? spoken], [text, spoken], why); assert.ok(at.contrast >= 4.5, `${why}: contrast ${at.contrast.toFixed(2)}`); return at.hue; };
  // The letter in the corner of each cell: about 14 px square, inside, and clear of the amount, the star and the tick.
  page.corners = (cells, name) => page.evaluate(([q, name]) => [...document.querySelectorAll(q)].filter(n => n.getClientRects().length).map(cell => {
    const box = n => n.getBoundingClientRect(), mark = cell.querySelector('.card-kind'), label = (name ? cell.querySelector(name) : cell).textContent; if (!mark) return [label, null];
    const m = box(mark), c = box(cell), star = cell.querySelector('.trade-star'), apart = o => o.right <= m.left || o.left >= m.right || o.bottom <= m.top || o.top >= m.bottom, mid = star && {x: box(star).x + box(star).width / 2, y: box(star).y + box(star).height / 2};
    const others = [...cell.querySelectorAll('strong, q, i:not(.trade-star), .trade-part')].filter(n => n.textContent.trim() || n.matches('.trade-tick')).map(box).concat(star ? [{left: mid.x - 9, right: mid.x + 9, top: mid.y - 9, bottom: mid.y + 9}] : []);
    return [label, mark.textContent, mark.getAttribute('aria-label'), others.length, m.width >= 14 && m.width <= 17 && m.height >= 14 && m.height <= 17 && m.left >= c.left - 1 && m.top >= c.top - 1 && m.right <= c.right && others.every(apart)];
  }), [cells, name]);
  page.cornersAre = async (why, cells, name) => {
    const seen = await page.corners(cells, name), of = text => seen.find(([label]) => label.includes(text.replace('卡片', ''))); assert.equal(of(NAME)[1], null, `${why}: no use yet, no letter`);
    for (const [, spoken, card] of Object.values(KINDS)) { const [label, letter, said, others, clear] = of(card); assert.deepEqual([letter, said], [spoken[0], spoken], `${why} ${card}`); assert.ok(clear, `${why} ${label}: ${others} other marks, none under it`); }
  };
  page.isTwCard = async (why, name = NAME) => {
    await shown(page); const at = await page.detail();
    assert.deepEqual([at.title, at.name, at.action, at.onTop], ['卡片說明', name, '', true], `${why}: 卡片說明, no 插卡 key, nothing over it`);
    assert.match(at.src, BIG, `${why}: the 600x800 picture`); assert.ok(at.width >= 160 && Math.abs(at.width * 4 - at.height * 3) <= 4, `${why}: 3:4 and large (${at.width}x${at.height})`);
    assert.equal(at.whole, true, `${why}: all of the text without a scroll`); assert.equal(at.text, `天翼之鍊的怪物卡片。\n由${name.replace('卡片', '')}掉落。\n用途之後開放。`, why);
  };
  return {page, close: async () => { await browser.close(); fixture.server.closeAllConnections?.(); await new Promise(resolve => fixture.server.close(resolve)); }};
}

async function bagAndStores(transform) {
  const {page, close} = await open({map: 'prt_fild08', transform});
  try {
    // 道具: the 卡片 page, the picture in the cell, 天翼 where an RO card says its place.
    await page.bar('inventory'); await page.waitForFunction(() => lastState?.inventory?.length === 10); await page.evaluate(() => { for (const item of lastState.inventory) Object.assign(item, StateDelta.nativeSlot(item, item.inventoryGeneration, {category: item.category, equipLocations: roAssetResolver.resolveItemAsset(item).equipLocations})); setInventoryLoading(false); }); // the fixture never sends the whole read of the entry
     await page.click('[data-inventory="card"]');
    const cell = i => page.evaluate(n => { const c = document.querySelector(`#inventoryList [data-inventory-index="${n}"]`); return [new URL(c.querySelector('img').src).pathname, c.querySelector('em')?.textContent, c.querySelector('strong')?.textContent, c.dataset.action, c.querySelector('.card-art-trigger')?.getAttribute('aria-label')]; }, i);
    const mine = await cell(40), theirs = await cell(42);
    assert.match(mine[0], TILE, 'the cell shows the card picture, in the size of a list'); assert.deepEqual(mine.slice(1), [undefined, '3', '', `查看${NAME}卡片美術`]);
    assert.deepEqual(theirs.slice(1, 4), ['鎧甲', '2', 'card'], 'an RO card is as before'); await page.shot('bag');
    // A tap: the box of the big picture stands before the file is there, and does not move when it comes.
    let release; page.hold = new Promise(resolve => { release = resolve; });
    await page.click('#inventoryList [data-inventory-index="40"]'); await page.waitForFunction(() => !document.querySelector('#cardArtPreview').classList.contains('hidden'));
    const before = await page.detail(); assert.equal(before.loaded, 0); release(); page.hold = null; await page.waitForFunction(() => document.querySelector('#cardArtPreviewImage').naturalWidth > 0);
    const after = await page.detail(); assert.deepEqual([before.width, before.height], [after.width, after.height], 'no jump when the picture comes'); await page.isTwCard('道具'); await page.shot('detail');
    await page.close(); await page.click('#inventoryList [data-inventory-index="42"]'); await page.waitForFunction(() => !document.querySelector('#cardArtPreview').classList.contains('hidden')); assert.match((await page.detail()).action, /插/, 'an RO card keeps its key'); await page.close();
    // 主動＝主, 輔助＝輔, 被動＝被 in the corner, the whole word for a screen reader; the window says it in its first line, in the colour of the card.
    assert.equal((await cell(43))[4], '查看蜜蜂卡片卡片美術，主動技'); const hues = [];
    for (const [i, [, word, name]] of [[43, KINDS[61002]], [44, KINDS[61003]], [41, KINDS[ELITE]]]) {
      await page.click(`#inventoryList [data-inventory-index="${i}"]`); await shown(page); await page.setViewportSize({width: 375, height: 667}); const said = await page.detail(); assert.equal(said.whole, true, `${name}: all four lines without a scroll on the smallest iPhone`); await page.setViewportSize({width: 393, height: 805}); assert.equal(said.text, `${word}\n天翼之鍊的怪物卡片。\n由${name.replace('卡片', '')}掉落。\n用途之後開放。`);
      hues.push(await page.kind('道具說明', '#cardArtPreviewDescription > span:first-child', word)); if (i === 43) await page.shot('detail-kind'); await page.close();
    }
    assert.deepEqual(hues, [0, 2, 1], 'red, blue, green'); assert.deepEqual([await page.kind('格子', '[data-inventory-index="43"] .card-kind', '主', '主動技'), await page.kind('格子', '[data-inventory-index="44"] .card-kind', '輔', '輔助'), await page.kind('格子', '[data-inventory-index="41"] .card-kind', '被', '被動')], [0, 2, 1]);
    await page.cornersAre('道具', '#inventoryList .inventory-item'); await page.setViewportSize({width: 320, height: 640}); await page.cornersAre('道具 320', '#inventoryList .inventory-item'); await page.shot('bag-320'); await page.setViewportSize({width: 393, height: 805});
    // 獲得道具: the word beside the name.
    assert.deepEqual(await page.evaluate(ids => ids.map(id => { const row = eventNode(`拾取 甲 (${id}) × 1`); return row.querySelector('.card-kind')?.textContent ?? ''; }), [61002, 61003, ELITE, TW, RO]), ['主動', '輔助', '被動', '', '']);

    // 隨身倉庫 and 商店 (trade-list.mjs, the World Tree's storage and merchant use the same list): the picture in 卡片, the icon in 全部, a sale is asked about first.
    const services = async kind => { await page.evaluate(k => window.openPortableService(k), kind); await page.locator('.svc-quiet .trade-row, .svc-quiet .town-service-trade-row').first().waitFor(); };
    const tab = name => page.locator('.svc-quiet .trade-list:not([hidden]) .trade-tabs button', {hasText: name}).first().click();
    const row = () => page.evaluate(name => { const r = [...document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-row')].find(n => n.textContent.includes(name)); const i = r.querySelector('img'); return {src: new URL(i.src).pathname, part: r.querySelector('.trade-part')?.textContent ?? '', ticked: r.querySelector('.trade-hit').getAttribute('aria-pressed')}; }, NAME);
    await services('KAFRA'); await tab('全部'); assert.equal((await row()).src, `/ro/client/rbl/item/${TW}.png`, '全部: the small icon');
    const words = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-row')].filter(r => /卡片/.test(r.textContent)).map(r => [r.querySelector('.trade-hit').getAttribute('aria-label'), [r.querySelector('.trade-name .card-kind')?.textContent ?? '', Boolean(r.querySelector('.trade-icon .card-kind'))]])));
    assert.deepEqual(await words(), {[NAME]: ['', false], '布布國王卡片，被動': ['被動', false], '波利卡片': ['', false], '蜜蜂卡片，主動技': ['主動', false], '飛天豬卡片，輔助': ['輔助', false]}, '全部: a word beside the name, none on the icon');
    await page.evaluate(() => document.querySelector('.svc-quiet .trade-list:not([hidden]) .trade-rows').scrollTo(0, 9999)); await page.shot('storage-all');
    await tab('卡片'); const kept = await row(); assert.match(kept.src, TILE); assert.equal(kept.part, ''); const cells = '.svc-quiet .trade-list:not([hidden]) .trade-row'; await page.cornersAre('倉庫', cells, '.trade-name'); await page.shot('storage-cards');
    await page.setViewportSize({width: 320, height: 640}); await page.cornersAre('倉庫 320', cells, '.trade-name'); await page.shot('storage-320'); await page.setViewportSize({width: 393, height: 805});
    await page.evaluate(name => [...document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-row')].find(n => n.textContent.includes(name)).querySelector('.trade-icon').click(), NAME); await page.isTwCard('倉庫'); await page.close();
    await page.locator('.svc-quiet .svc-x').click(); await page.waitForFunction(() => !document.querySelector('.svc-quiet'));
    await services('MERCHANT'); await page.locator('.svc-quiet .svc-seg button', {hasText: '販賣'}).click(); await tab('卡片');
    assert.equal((await row()).ticked, 'false', '一鍵賣雜物 leaves cards alone'); await page.locator('.svc-quiet .trade-bar button', {hasText: '全選'}).filter({visible: true}).click();
    const posts = page.posts?.length ?? 0; await page.locator('.svc-quiet .trade-list:not([hidden]) .trade-keys .lg-key').last().click();
    assert.match(await page.locator('.svc-quiet .trade-confirm').innerText(), new RegExp(NAME), '全賣 asks first and names it'); assert.match(await page.locator('.svc-quiet .trade-confirm').innerText(), /飛天豬卡片 ×99\s*輔助/u); assert.equal((page.posts ?? []).slice(posts).filter(p => p.payload?.operation === 'SELL').length, 0); await page.shot('sell-asks');
    assert.deepEqual(page.errors, []);
  } finally { await close(); }
}
async function hubAndMaps(transform) {
  const {page, close} = await open({map: 'g8l_hub', transform});
  try {
    // 拍賣: under 卡片 with a page of its own, the icon in the row, the picture in the sheet and behind a tap; the mail's attachment too.
    await page.bar('quests'); await page.evaluate(() => document.querySelector('.world-tree-portal [data-world-tree-service="auction"]').click());
    await page.locator('#kinds [data-kind="card"]').click(); await page.locator('#subs [data-sub="tw"]').waitFor(); assert.equal(await page.locator('#subs [data-sub="accessory"]').count(), 0, 'not an accessory card'); await page.shot('auction-list');
    await page.locator('#subs [data-sub="tw"]').click(); await page.waitForFunction(() => document.querySelectorAll('#list .svc-row').length === 4);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#list .svc-row')].map(r => r.querySelector('.name .card-kind')?.textContent ?? '').sort()), ['', '主動', '被動', '輔助'].sort()); const line = page.locator('#list .svc-row', {hasText: NAME});
    assert.equal(new URL(await line.locator('img').first().evaluate(n => n.src)).pathname, ICON); assert.doesNotMatch(await line.innerText(), /插|效果資料缺漏/, 'it is not said to go anywhere');
    await line.locator('.ico').click(); await page.isTwCard('拍賣列表'); await page.close();
    await line.locator('.name').click(); await page.locator('.hero img').waitFor(); assert.match(await page.src('.hero img'), TILE, 'the sheet shows the picture'); await page.shot('auction-sheet'); await page.locator('.hero .ico').click(); await page.isTwCard('拍賣詳細'); await page.close();
    await page.evaluate(() => { const x = document.querySelector('#sheetClose'); if (x?.getClientRects().length) x.click(); }); await page.locator('#list .svc-row', {hasText: '蜜蜂卡片'}).locator('.name').click(); await page.locator('.hero .card-kind').waitFor(); assert.equal(await page.kind('拍賣詳細', '.hero .card-kind', '主動', '主動技'), 0); assert.match(await page.locator('.hero').innerText(), /主動技/u); await page.shot('auction-kind');
    await page.evaluate(() => { const x = document.querySelector('#sheetClose'); if (x?.getClientRects().length) x.click(); });

    // 盲盒: under 箱子, 隨機箱, with its own icon in the row and in the sheet, its picture behind a tap.
    await page.locator('#kinds [data-kind="box"]').click(); await page.locator('#subs [data-sub="random"]').click(); const box = page.locator('#list .svc-row', {hasText: '路西安盲盒'}); await box.waitFor(); await page.waitForFunction(() => document.querySelectorAll('#list .svc-row').length === 1);
    assert.equal(await box.locator('img').evaluate(n => new URL(n.src).pathname), resolveItemIcon(BOX)); await page.shot('box-auction');
    await box.locator('.name').click(); await page.locator('.hero img').waitFor(); assert.equal(await page.src('.hero img'), resolveItemIcon(BOX)); await page.locator('.hero .ico').click(); await shown(page); assert.match((await page.detail()).src, /\/items\/tw-box\/01\./u); await page.shot('box-auction-detail'); await page.close();
    await page.evaluate(() => { const x = document.querySelector('#sheetClose'); if (x?.getClientRects().length) x.click(); });

    await page.locator('.svc-seg button', {hasText: '寄售'}).click(); await page.locator('.grid-pick button').first().waitFor(); await page.cornersAre('上架', '.grid-pick button'); await page.shot('auction-sell');
    await page.setViewportSize({width: 320, height: 640}); await page.cornersAre('上架 320', '.grid-pick button'); await page.setViewportSize({width: 393, height: 805});

    // 地圖情報: which monster on this map drops it, 5 %.
    await page.evaluate(async () => { const map = await (await fetch('/ro/data/map-info/prt_fild05.json')).json(); mapInfoCache.set(map.id, map); renderMapInfo(map.id, map); });
    const drop = await page.evaluate(id => { const n = document.querySelector(`#mapMonsterList [data-card-art-item-id="${id}"]`); const e = n.closest('.drop-entry'); return [e.querySelector('b').textContent, e.querySelector('.drop-rate').textContent, new URL(e.querySelector('img').src).pathname, e.querySelector('button').getAttribute('aria-label')]; }, TW);
    assert.deepEqual(drop, [NAME, '5%', `/ro/client/rbl/item/${TW}.png`, `查看${NAME}卡片美術`]);

    // 彩虹橋 item search: the card's own icon, the kind beside the name, its monster at 5 %; one hit lists its maps at once.
    await page.evaluate(async () => {
      for (let n = document.querySelector('#worldMapOverlay'); n; n = n.parentElement) n.classList.remove('hidden');
      rainbowBridge.rows = [['prt_fild05', '普隆德拉原野 05'], ['gef_fild00', '妙勒尼山脈 01'], ['mjolnir_09', '妙勒尼山脈 09'], ['prt_fild07', '普隆德拉原野 07']].map(([map, name]) => ({map, name, kind: 'wild', family: '', range: {min: 1, max: 20}, fits: true, mobs: []}));
      await loadRainbowItems(); });
    const search = async text => { await page.evaluate(q => { document.querySelector('#worldMapRegionSearch').value = q; rainbowBridge.hitTab = 'items'; drawRainbowBridge(); }, text); const hit = page.locator('.rainbow-hit').first(); await hit.waitFor(); return {name: await hit.locator('b').innerText(), text: await hit.innerText(), icon: new URL(await hit.locator('img').evaluate(n => n.src)).pathname}; };
    const plain = await search(NAME), bee = await search('蜜蜂卡片'); await page.shot('rainbow-search');
    assert.equal(plain.name, NAME); assert.equal(plain.icon, `/ro/client/rbl/item/${TW}.png`); assert.match(plain.text, /葉子精 5(?:\.0+)?%/u); assert.equal(bee.name.replace(/\s/gu, ''), '蜜蜂卡片主動');
    assert.deepEqual(page.errors, []);
  } finally { await close(); }
}

// 盲盒 60101 in the bag: under 消耗, its five names in the window, 使用道具 sends that slot, and the line under the bag says which card came out.
async function heroBox(transform) {
  const {page, close} = await open({map: 'prt_fild08', transform});
  try {
    let sent = null; await page.context().route('**/api/item-action', async route => { sent = route.request().postDataJSON(); await route.fulfill({status: 202, contentType: 'application/json', body: JSON.stringify({command: {commandId: sent.commandId, charId: CID, action: 'use_item', status: 'QUEUED', reasonCode: null}})}); });
    await page.bar('inventory'); await page.waitForFunction(() => lastState?.inventory?.length === 10);
    await page.evaluate(() => { globalThis.GhostIslandItemActions = ['use']; const slot = {i: 45, id: 60101, n: 2}; lastState.inventory.push(StateDelta.nativeSlot(slot, lastState.inventory[0].inventoryGeneration, roAssetResolver.resolveItemAsset({itemId: 60101}))); setInventory(lastState.inventory); setInventoryLoading(false); });
    await page.click('[data-inventory="consumable"]'); await page.click('#inventoryList [data-inventory-index="45"]'); await shown(page); const at = await page.detail();
    assert.deepEqual([at.name, at.action], ['路西安盲盒', '使用道具']); assert.match(at.src, /^\/ro\/client\/items\/tw-box\/01\.[0-9a-f]{16}\.png$/u, 'the 75x100 picture'); assert.equal(await page.src('#inventoryList [data-inventory-index="45"] img'), '/ro/client/rbl/item/60101.png'); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#cardArtPreviewImage')).backgroundColor), 'rgba(0, 0, 0, 0)', 'a cut-out: no white paper'); assert.match(at.text, /^打開後隨機得到路西安的一張卡片：(\n路西安．[^\n]+卡片){5}\n五張機會相同。\n卡片可以先收集，用途之後開放。\n野外掛機時偶爾會遇到路西安，打倒後有機會掉落。$/u); await page.shot('box-detail');
    await page.waitForFunction(() => { const b = document.querySelector('#cardArtPreviewAction').getBoundingClientRect(); return b.height > 0 && b.top >= 0 && b.bottom <= innerHeight; }); // the sheet is up, 使用道具 on the screen
    assert.ok(await page.evaluate(() => { const b = document.querySelector('#cardArtPreview .ro-item-detail-body'); return b.scrollHeight <= b.clientHeight; }), 'the whole text shows without a scroll');
    await page.click('#cardArtPreviewAction'); await page.waitForFunction(() => document.querySelector('#inventoryList [data-inventory-index="45"] strong') === null); // two, then one
    for (let i = 0; i < 50 && !sent; i++) await page.waitForTimeout(50); assert.deepEqual([sent.action, sent.inventoryIndex], ['use', 45]);
    await page.evaluate(([commandId, charId]) => StateDelta.commands.deliver({command: {commandId, charId, action: 'use_item', status: 'CONFIRMED', reasonCode: null, receipt: {got: [[61401, 1]]}}}), [sent.commandId, CID]);
    await page.waitForFunction(() => /獲得/.test(document.querySelector('#itemNotice').textContent)); assert.equal(await page.locator('#itemNotice').textContent(), '獲得 路西安．圓月斬卡片 × 1');
    assert.ok(await page.evaluate(() => { const n = document.querySelector('#itemNotice'), b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.top >= 0 && b.bottom <= innerHeight; }), 'the line is on the screen'); await page.shot('box-opened');
    // The card that came out: its small picture in the cell, the big one behind a tap.
    await page.evaluate(() => { const gen = lastState.inventory[0].inventoryGeneration; [61401, 61402, 61403].forEach((id, i) => { if (roAssetResolver.resolveItemAsset({itemId: id})?.name) lastState.inventory.push(StateDelta.nativeSlot({i: 46 + i, id, n: 1}, gen, roAssetResolver.resolveItemAsset({itemId: id}))); }); setInventory(lastState.inventory); setInventoryLoading(false); });
    await page.click('[data-inventory="card"]'); const hero = '#inventoryList [data-inventory-index="46"]'; assert.equal(await page.src(`${hero} img`), resolveItemAsset(61401).tileArt); await page.shot('hero-bag');
    await page.click(hero); await shown(page); await page.waitForFunction(() => document.querySelector('#cardArtPreviewImage').naturalWidth > 0); const card = await page.detail();
    assert.deepEqual([card.name, card.src], ['路西安．圓月斬卡片', resolveItemAsset(61401).cardArt.webPath]); assert.match(card.text, /天翼之鍊的主角卡片。\n用途之後開放。$/u); await page.shot('hero-detail');
    assert.deepEqual(page.errors, []);
  } finally { await close(); }
}

const same = (_path, text) => text, only = process.env.TW_CARD_MUTANTS; // all, or a part of one's name; without it the two screens alone (30 s of CI, not 6 min)
test('道具、說明視窗、倉庫、商店', {timeout: 120000}, () => bagAndStores(same));
test('拍賣、地圖情報、彩虹橋', {timeout: 120000}, () => hubAndMaps(same));
test('盲盒', {timeout: 60000}, () => heroBox(same));
const MUTANTS = [
  [bagAndStores, 'the cell loads the 600x800 file', 'player-items.js', 'src: cardArt.tile', 'src: cardArt.source'],
  [bagAndStores, 'only 300x400 counts as a card picture', 'player-items.js', 'Number(asset.sourceWidth) < 300 ||', 'Number(asset.sourceWidth) !== 300 ||'],
  [bagAndStores, 'it offers 插卡', 'state-delta.js', ' && catalog.equipLocations?.length !== 0', ''],
  [bagAndStores, 'no letter in the cell', 'player-items.js', 'if (kind) icon.append(kind);', ''],
  [bagAndStores, 'the letter lies on the star', 'gear-page.css', 'em.card-kind { padding: 0;', 'em.card-kind { left: auto !important; right: 3px; padding: 0;'],
  [bagAndStores, 'the letter lies on the tick', 'world-tree-portal.css', '.trade-icon > .card-kind { top: 7px; left: 30px; }', '.trade-icon > .card-kind { top: 3px; left: 3px; }'],
  [bagAndStores, 'three kinds, one colour', 'game-glass.css', "[data-kind='support'] { --kind: #2c5cbc; }", ''],
  [bagAndStores, 'a screen reader hears one letter', 'ro-asset-resolver.js', "['aria-label', kind.name]", "['aria-label', kind.name[0]]"],
  [bagAndStores, 'a card without a use gets a letter', 'ro-asset-resolver.js', 'return row?.cardType ? { type: row.cardType,', "return row?.cardSet ? { type: 'active',"],
  [bagAndStores, 'nothing in the log', 'native-log-presentation.js', "if (kind) message.append(' ', kind);", ''],
  [hubAndMaps, 'no letter in 上架', 'poc/auction-v1/app.js', "kindTag(v.item, true)", "''"],
  [bagAndStores, 'the picture is as small as an RO one', 'game-glass.css', 'width: 168px; height: auto;', 'width: auto; height: auto;'],
  [bagAndStores, 'the box is not kept', 'game-glass.css', 'aspect-ratio: 3 / 4; background', 'aspect-ratio: auto; background'],
  [bagAndStores, 'the last line is cut', 'game-glass.css', 'grid-column: 2; align-self: start; } /* beside', 'color: inherit; } /* beside'],
  [bagAndStores, 'no word beside the name', 'trade-list.mjs', "if (kind && tab !== '卡片') name.append(kind);", ''],
  [bagAndStores, 'the list loads the big file', 'trade-list.mjs', 'art.tile ?? art.source', 'art.source'],
  [hubAndMaps, 'no page of its own in 拍賣', 'poc/auction-v1/app.js', ", ['tw', '天翼卡']", ''],
  [hubAndMaps, 'the sheet shows the small icon', 'poc/auction-v1/app.js', 'ico(k, item(k).art)', 'ico(k)'],
  [bagAndStores, 'the kind is not in its colour', 'ro-ui-kit.js', 'span.style.color = `color-mix(in oklab, ${color} 42%, white)`', 'span.style.color = ""'],
  [bagAndStores, 'the kind is too dark to read', 'ro-ui-kit.js', '${color} 42%, white', '${color} 42%, black'],
  [hubAndMaps, 'the sheet does not say the kind', 'poc/auction-v1/app.js', 'esc(label(k, refine, cards)) + kindTag(k)', 'esc(label(k, refine, cards))'],
  [hubAndMaps, 'called 原廠 in 地圖情報', 'player-map-info.js', "${resolvedDrop?.cardSet === 'tw' ? '' : '原廠'}", '原廠'],
  [heroBox, 'the notice does not say the card', 'app.js', 'settled.confirmed.receipt?.got?.map(', '[]?.map('],
  [hubAndMaps, 'no word in 彩虹橋', 'player-rainbow-bridge.js', 'cardKindMark?.({ itemId: hit.item.id })', 'none'],
];
for (const [run, why, file, from, to] of MUTANTS) if (only && (only === 'all' || why.includes(only))) test(`mutant: ${why}`, {timeout: 120000}, async () => {
  let changed = 0;
  await assert.rejects(run((name, text) => { if (!name.endsWith(`/${file}`) || !text.includes(from)) return text; changed++; return text.replaceAll(from, to); }), error => { assert.ok(changed, `the mutant was served: ${error.message}`); return true; });
});
