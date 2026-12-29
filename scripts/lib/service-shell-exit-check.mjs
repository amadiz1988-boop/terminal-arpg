// G8L-211 service shell: leaving a World Tree service, shared by test-service-shell-exit-browser.mjs and its mutations.
// Independent source: the user, 12/24 — 「任何服務按 ×，一律原地回世界樹七張卡片」, wherever it was opened from; no reload, no new login, no new
// connection, and the next card opens at once. Real index.html and modules in a real Chromium against the synthetic fixture server.
// Judged by what the player sees and what the page sends. beforeOpen/afterOpen(page, service): around the first opening of each (test-g211-npc-stand-service.mjs). `transform(pathname, text)` changes a served file in memory (mutations).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {identity} from '../kafra-test-data.mjs';
import {getRoAssetPublicSnapshot} from '../../ops/ro-stack/ro-asset-resolver.mjs';
import {GACHA_POLICY} from '../../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const read = file => fs.readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8');
export const SERVICES = ['merchant', 'kafra', 'refine', 'card_synthesis', 'job_change', 'gacha', 'auction'];
const HERE = {charId: 9, accountId: 3, consistent: true, available: true, map: 'g8l_hub', revision: 5};
const AUCTION = {...HERE, name: 'fixture', zeny: 100, items: {}, market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: [],
  watchCounts: {market: 0, orders: 0}, attachments: [], mail: [], mailSummary: [{unread: 0, count: 0}], slots: 1, maxSlots: 100, weight: 1, maxWeight: 1000};
const row = (inventoryIndex, itemId, amount) => ({inventoryIndex, itemId, amount, itemIdentity: identity(itemId)});
const COIN = 60000, PRIZE = 984, MACHINES = ['refine', 'head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'], each = make => Object.fromEntries(MACHINES.map(key => [key, make(key)]));
const gachaEntry = (revision, coins, prizes) => ({...HERE, onHub: true, revision, native: {...HERE, revision, wallet: {balance: coins}, inventoryGeneration: revision, poolVersion: GACHA_POLICY.poolVersion,
  admission: {service_gacha_draw: true, service_gacha_redeem: true}, machines: each(() => ({available: true, prices: {1: 1, 10: 10}, admission: {1: true, 10: true}})),
  inventory: [row(2, COIN, coins), ...(prizes ? [row(3, PRIZE, prizes)] : [])]}});
const drawn = body => ({commandId: body.commandId, charId: 9, status: 'CONFIRMED', expectedRevision: body.expectedRevision, reasonCode: 'OK', confirmedAt: 1, resultingRevision: 6, receipt: {schema: 'g8l125-gacha-receipt/1', operation: 'GACHA_DRAW', status: 'CONFIRMED', outcome: 'CONFIRMED',
  reason: 'OK', mutated: true, requestId: body.commandId, commandId: body.commandId, accountId: 3, charId: 9, resultingRevision: 6,
  request: {machineId: body.machineId, drawCount: body.drawCount, poolVersion: body.poolVersion, inventoryGeneration: body.inventoryGeneration}, inventoryGenerationBefore: 5, inventoryGenerationAfter: 6,
  currencyItemId: COIN, currencySpent: 1, currencyBefore: 9, currencyAfter: 8, currencyDelta: -1, weekStartUtc: 1, weeklyCountBefore: 0, weeklyCountAfter: body.machineId === 'refine' ? 1 : 0, prices: [1], rewards: [{itemId: PRIZE, amount: 1, tier: 'E'}]}});
const ART = {'gods/pools.json': {machines: each(key => ({label: key, prizes: [{id: PRIZE, n: '神之金屬', qty: 1, pct: 100}], tiers: {E: 100}, D: [], E: [{id: PRIZE, n: '神之金屬'}]})), shared: [{id: PRIZE, n: '神之金屬', t: 'E'}]},
  'gods/manifest-r2.json': {machines: MACHINES.map(name => ({name, machine: name, video: 'film.mp4', poster: 'film.jpg', idleFocus: [0.5, 0.5]})), timeline: {}},
  'exchange/manifest.json': {scene: {name: '兌換', video: 'film.mp4', poster: 'film.jpg', idleFocus: [0.5, 0.5]}}};

// One frame (user, 12/24: 「跟商人還有倉庫是統一一種 UI」): the board's edges, the × and the sound key at the same place in all seven, every key a thumb high, and room for five
// 44 px rows in each list. The two small targets inside a row of the shared list and the two 「!」 reach 44 by their own pseudo-element.
const frameOf = id => {
  const root = document.querySelector(`#${id} .svc`), box = selector => { const r = root.querySelector(selector)?.getBoundingClientRect(); return r && [r.left, r.top, r.right, r.bottom].map(Math.round); };
  const list = root.querySelector('.trade-rows, .forge-list, .town-service-trade-list, #list');
  // The fixture's storage is not confirmed: its status line stands above the list, and is counted as list here.
  return {short: root.classList.contains('svc-short'), board: box('.svc-board'), close: box('.svc-x'), fold: box('.svc-min'), sound: box('.svc-sound .service-audio-button'), tabs: box('.svc-seg:not([hidden])'),
    menu: Math.round(Math.min(...['#game > .tabs', '#walletBar'].map(s => document.querySelector(s).getBoundingClientRect().top).filter(top => top > innerHeight / 2))), // the wallet strip stands above the menu (user 12/25) list: list && Math.round(list.clientHeight + (root.querySelector('.kafra-state')?.offsetHeight || -8) + 8),
    low: [...root.querySelectorAll('.svc-board button:not(.trade-icon, .trade-count, .info, .card-synthesis-info)')].filter(b => b.getClientRects().length && b.getBoundingClientRect().height < 40).map(b => `${b.className} ${b.textContent.trim()} ${b.getBoundingClientRect().height}`)};
};
function checkFrames(frames) {
  const tall = Object.entries(frames).filter(([, f]) => !f.short), [, first] = tall[0] ?? Object.entries(frames)[0];
  for (const [service, f] of Object.entries(frames)) {
    const same = (key, from = 0) => assert.deepEqual(f[key]?.slice(from), first[key].slice(from), `${service}: ${key} at the same place`);
    if (f.short) assert.deepEqual([f.board[0], f.board[2], f.board[3]], [first.board[0], first.board[2], first.board[3]], `${service}: the short board has the same sides and foot`);
    else for (const key of ['board', 'close', 'fold', 'sound']) same(key);
    if (f.tabs && first.tabs && !f.short) same('tabs');
    assert.ok(f.menu - f.board[3] >= 0 && f.menu - f.board[3] <= 12, `${service}: the board ends at the wallet strip above the menu (${f.menu - f.board[3]} px)`);
    assert.deepEqual(f.low, [], `${service}: every key is at least 40 px high`);
    if (f.list != null) assert.ok(f.list >= 220, `${service}: five rows fit (${f.list} px)`);
  }
}
// The home with cards that are not open yet (user, 12/24: 附魔, then 時裝圖鑑 and 美容): each last row is full and no text is cut, on the narrowest phone too.
const homeOf = more => {
  const grid = document.querySelector('.world-tree-portal'), cards = () => [...grid.querySelectorAll(':scope > [data-world-tree-service]:not(#hubReturnService)')], added = [];
  for (let i = 0; i < more; i++) { const b = cards()[0].cloneNode(true); b.removeAttribute('data-tab'); b.dataset.worldTreeService = 'more-' + i; cards()[3].before(b); added.push(b); }
  const inside = grid.getBoundingClientRect(), boxes = cards().map(c => c.getBoundingClientRect()), first = boxes[0];
  const rowEnds = [...new Set(boxes.map(b => b.top))].map(top => Math.max(...boxes.filter(b => b.top === top).map(b => b.right))); // every row, not only the last one
  const out = {count: cards().length, left: Math.round(first.left - inside.left), right: Math.round(inside.right - Math.min(...rowEnds)), wide: document.documentElement.scrollWidth - innerWidth,
    cut: cards().filter(c => { const r = c.getBoundingClientRect(), t = c.querySelector('.world-tree-service-text').getBoundingClientRect(); return t.top < r.top || t.bottom > r.bottom || t.right > r.right; }).length};
  added.forEach(b => b.remove()); return out;
};
// A service whose upper part is one page to drag on (service-shell.mjs play): a finger on it moves nothing of the frame.
const playOf = async () => {
  const {createServiceShell} = await import('/service-shell.mjs'), seen = window.playSeen = {move: 0, cancel: 0, close: 0};
  const shell = window.playShell = createServiceShell({title: '附魔', play: true, stage: film => { film.addEventListener('pointermove', () => seen.move++); film.addEventListener('pointercancel', () => seen.cancel++); }, onClose: () => seen.close++});
  document.querySelector('#quests').append(shell.root); document.querySelector('.world-tree-window').style.minHeight = '200dvh'; // something behind it that could scroll
  const film = shell.film.getBoundingClientRect(), board = shell.board.getBoundingClientRect();
  return {top: film.top, free: board.top - film.top, above: shell.film.contains(document.elementFromPoint(195, 100)), inside: shell.film.contains(document.elementFromPoint(195, film.top + 60))};
};
export async function runServiceExitChecks({transform = (_p, text) => text, services = SERVICES, shotDir = null, beforeOpen = null, afterOpen = null} = {}) {
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  const browser = await chromium.launch(); let context;
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    fixture.state.map = 'g8l_hub'; fixture.state.inventory.push({...row(40, 4001, 5), equipMask: 0}); // five 波利卡片 for the synthesis case
    context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}); const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const json = body => route => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(body)});
    let gacha = gachaEntry(5, 9, 0);
    await context.route('**/api/gacha', route => json(gacha)(route)); await context.route('**/api/gacha/assets/**', route => { const art = ART[new URL(route.request().url()).pathname.slice('/api/gacha/assets/'.length)]; return art ? json(art)(route) : route.fulfill({status: 404, body: ''}); });
await context.route('**/api/auction/snapshot*', json(AUCTION)); await context.route('**/api/ro-assets', json(getRoAssetPublicSnapshot()));
    await context.route(/\/(service-(entry|back|shell)|merchant-frozen-ui|kafra-surface|bag-tidy|world-tree-portal|poc\/auction-v1\/styles|gacha-shell|auction-shell|card-synthesis-ui|refine-frozen-ui|job-change-ui|poc\/gacha-v1\/app|poc\/auction-v1\/(app|live-bootstrap)|liquid-glass)\.(m?js|css)(\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())});
    });
    const sent = [], errors = []; let documents = 0, refuse = false;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { sent.push(`${request.method()} ${new URL(request.url()).pathname}`); if (request.isNavigationRequest()) documents++; });
    await context.route('**/ownership/commands', async route => {
      if (!refuse) return route.fallback();
      if (refuse.lost) await route.fetch(); // the server took it, the page never hears so
      await route.fulfill({status: refuse.lost ? 503 : 403, contentType: 'application/json', body: JSON.stringify(refuse)});
    });
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor(); await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
    const tap = selector => page.evaluate(s => { const node = document.querySelector(s); if (!node) throw Error('NO_NODE ' + s); node.click(); }, selector);
    const bar = tab => tap(`#game .tabs > button[data-tab="${tab}"]`), card = service => tap(`.world-tree-portal [data-world-tree-service="${service}"]`);
    const opened = service => page.waitForFunction(id => document.querySelector(`#${id}.active button[aria-label="關閉"]:not(:disabled)`)?.getClientRects().length > 0
      && !document.querySelector(`#${id} [inert]`), service).catch(async () => { throw Error(`${service} did not open: ` + await page.evaluate(id => { const p = document.querySelector("#" + id); return p.className + " " + (p.dataset.serviceState ?? "") + " " + p.innerHTML.slice(0, 600); }, service)); });
    const cross = (service, extra = '') => page.evaluate(([id, extra]) => { // a finger on the X: what is really on top there gets the tap
      const r = document.querySelector(`#${id}.active button[aria-label="關閉"]:not(:disabled)${extra}`).getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2), hit = top?.closest('button');
      if (hit?.getAttribute('aria-label') !== '關閉') throw Error(`X_COVERED ${id} by ${top?.id || top?.className || top?.tagName} at ${Math.round(r.x)},${Math.round(r.y)}`); hit.click(); }, [service, extra]);
    const atHome = async why => {
      await page.waitForFunction(() => document.querySelector('#quests')?.classList.contains('active'), null, {timeout: 5000}).catch(async () => { throw Error(`${why}: not the World Tree page but ${await page.evaluate(() => [...document.querySelectorAll('.panel.active')].map(p => `${p.id} ${p.dataset.serviceState ?? ''} ${p.innerText.slice(0, 60)}`).join('|'))}`); });
      const seen = await page.evaluate(ids => ({cards: [...document.querySelectorAll('.world-tree-portal > button')].filter(b => b.getClientRects().length && !b.disabled).length,
        panels: [...document.querySelectorAll('.panel')].filter(p => p.getClientRects().length).map(p => p.id),
        left: ids.filter(id => document.querySelector(`#${id} :is(.svc, .town-service-surface, .service-entry-host, video)`)), path: location.pathname + location.search}), SERVICES);
      assert.deepEqual(seen, {cards: 8, panels: ['quests'], left: [], path: '/'}, `${why}: the seven cards and 回世界樹, nothing of the service left`);
      await page.waitForFunction(() => !history.state?.service, null, {timeout: 3000}).catch(() => { throw Error(`${why}: 上一頁 on the home would do nothing once (the service's own history entry is still there)`); });
    };
    const mark = await page.evaluate(() => (window.exitCheckMark = Math.random()));
    // The game's own connection first: counting before it has been asked for would take it for a second one.
    for (let i = 0; i < 200 && !sent.some(line => line.endsWith('/api/state-stream')); i++) await page.waitForTimeout(50);
    const streams = sent.filter(line => line.endsWith('/api/state-stream')).length, documentsBefore = documents; assert.equal(streams, 1, 'the game has its one connection');
    await bar('quests');

    // ×, 上一頁 and the other menu keys, each service; the next card right after the ×.
    const frames = {};
    for (const service of services) {
      await beforeOpen?.(page, service); await card(service); await opened(service); await afterOpen?.(page, service); frames[service] = await page.evaluate(frameOf, service);
      if (shotDir) await page.screenshot({path: path.join(shotDir, `exit-${service}.png`)});
      // A phone may refuse the first play(): the service music starts again on the first tap anywhere on the board (service-audio.mjs listens on its film).
      if (['card_synthesis', 'job_change'].includes(service)) assert.equal(await page.evaluate(id => { let heard = false; document.querySelector(`#${id} .svc-film`).addEventListener('pointerdown', () => { heard = true; }, {once: true});
        document.querySelector(`#${id} .svc-board`).dispatchEvent(new Event('pointerdown', {bubbles: true})); return heard; }, service), true, `${service}: a tap on the board restarts blocked music`);
      await cross(service); await atHome(`${service} ×`);
      await card(service); await opened(service); await page.evaluate(() => history.back()); await atHome(`${service} 上一頁`);
      await card(service); await opened(service); await bar('hunt');
      await page.waitForFunction(() => document.querySelector('#hunt')?.classList.contains('active'));
      assert.equal(await page.evaluate(id => Boolean(document.querySelector(`#${id}.active, #${id} video, #${id} .svc`)), service), false, `${service}: 選單切走 puts it away`);
      await bar('quests'); await atHome(`${service} 切選單再回來`);
    }
    checkFrames(frames);
    // One after another without a pause: × and the next card in the same moment.
    for (const [i, service] of services.entries()) {
      if (!i) await card(service);
      await opened(service);
      await cross(service); if (services[i + 1]) await card(services[i + 1]);
    }
    await atHome('連續開關');
    // … and the one opened in that same moment is still left by 上一頁.
    await card(services[0]); await opened(services[0]);
    await page.evaluate(id => { // a phone that reports the retired entry late: after the next card is already open
      const back = history.back.bind(history); history.back = () => { delete history.back; setTimeout(back, 1500); };
      window.addEventListener('popstate', () => { window.lateBack = true; }, {once: true});
      document.querySelector(`#${id}.active button[aria-label="關閉"]`).click(); document.querySelector(`.world-tree-portal [data-world-tree-service="${id}"]`).click(); }, services[0]);
    await opened(services[0]); await page.waitForFunction(() => window.lateBack); await opened(services[0]);
    await page.waitForFunction(() => history.state?.service); await page.evaluate(() => history.back()); await atHome(`${services[0]} × 後馬上再開，上一頁`);
    // Opened while another page is up (信件、大廳、裝備): × still ends on the World Tree, not on that page.
    // One page per service in turn: the way home is the same code for all of them.
    for (const [i, service] of services.entries()) { const from = ['mail', 'lobby', 'equipment'][i % 3]; await tap(`[data-tab="${from}"]`); await card(service); await opened(service); await cross(service); await atHome(`${service} 從 ${from}`); }
    // The server refuses the entry: the way out is the World Tree too.
    refuse = {error: 'SERVICE_NOT_OPEN', admission: 'refused'};
    for (const service of services.filter(id => id !== 'gacha')) {
      await card(service); await page.locator(`#${service} .service-entry-back`).click(); await atHome(`${service} 開失敗`);
    }
    // No verdict from the server (結果確認中, 逾時): the way out works while it is still being asked, and the same card asks with the same command.
    const asked = []; page.on('request', request => { if (/ownership\/commands$/.test(request.url())) asked.push(request.postDataJSON()?.commandId); });
    if (services.includes('kafra')) {
      refuse = {error: 'UNAVAILABLE', lost: true};
      await card('kafra'); await page.locator('#kafra[data-service-state="CHECKING"] .service-entry-back').click(); await atHome('kafra 結果確認中');
      refuse = false;
      await card('kafra'); await opened('kafra'); await cross('kafra'); await atHome('kafra 確認中離開後再開');
      assert.equal(new Set(asked).size, 1, 'an entry without a verdict is never replaced by a second one');
    }
    // A draw on its way, then a draw on screen: the × leaves at once, and the draw is never sent a second time.
    if (services.includes('gacha')) {
      let draws = 0, release; const held = new Promise(resolve => { release = resolve; });
      await context.route('**/api/gacha/draw', async route => {
        const body = route.request().postDataJSON(); draws++;
        if (draws === 1) { await held; return route.abort().catch(() => {}); }
        gacha = gachaEntry(6, 8, 1); return json({command: drawn(body)})(route);
      });
      const draw = () => page.waitForFunction(() => { const key = document.querySelector('#gacha .pull:enabled'); key?.click(); return Boolean(key); }).catch(async () => { throw Error('draw key stays off: ' + await page.locator('#gacha .svc-board').innerText()); });
      const until = async (test, why) => { for (let i = 0; i < 100 && !test(); i++) await page.waitForTimeout(50); assert.ok(test(), why); };
      await card('gacha'); await opened('gacha'); await draw(); await until(() => draws === 1, 'the draw was sent');
      await cross('gacha'); await atHome('gacha 抽獎送出中 ×');
      await card('gacha'); await opened('gacha');
      await page.locator('#gacha .svc-board', {hasText: '再確認一次'}).waitFor();
      assert.equal(await page.locator('#gacha .pull:enabled').count(), 0, 'no new draw while the first has no answer');
      assert.equal(draws, 1, 'closing and coming back never sends the draw again');
      await cross('gacha'); await atHome('gacha 有未確認指令時 ×'); release();
      await page.evaluate(() => sessionStorage.removeItem('ghost-island.gacha.pending.v1')); // the first case is over
      await card('gacha'); await opened('gacha'); await draw();
      await page.locator('#gacha .gr-stage').waitFor().catch(async () => { throw Error('no result on screen: ' + await page.locator('#gacha .svc-board').innerText()); });
      if (shotDir) await page.screenshot({path: path.join(shotDir, 'exit-gacha-result.png')});
      await page.waitForFunction(() => document.querySelector('#gacha .gr-show, #gacha .gr-item')); await cross('gacha', '.svc-over'); await atHome('gacha 開獎畫面 ×');
      assert.equal(draws, 2); assert.equal(await page.evaluate(() => document.querySelectorAll('.gr-stage, .csr-bb-effects').length), 0, 'the result and its canvas are gone');
    }
    // A confirmed 合成 on screen: the × of the draw leaves too, and leaving sends nothing again.
    if (services.includes('card_synthesis')) {
      refuse = false; const posted = () => asked.length, wait = selector => page.waitForSelector(selector).catch(async () => { throw Error(`no ${selector}: ${await page.locator('#card_synthesis').innerText()}`); });
      await card('card_synthesis'); await opened('card_synthesis');
      await wait('#card_synthesis .card-synthesis-autofill:enabled'); await tap('#card_synthesis .card-synthesis-autofill');
      await wait('#card_synthesis .card-synthesis-submit:enabled'); await tap('#card_synthesis .card-synthesis-submit');
      await wait('#card_synthesis .svc-dialog .primary'); await tap('#card_synthesis .svc-dialog .primary');
      await wait('#card_synthesis .csr-stage:not([data-phase="LOADING"]) .svc-over'); const before = posted();
      if (shotDir) { await page.waitForTimeout(800); await page.screenshot({path: path.join(shotDir, 'exit-card-result.png')}); }
      await cross('card_synthesis', '.svc-over'); await atHome('card_synthesis 開獎畫面 ×');
      assert.equal(posted(), before, 'leaving a result sends nothing'); assert.equal(await page.evaluate(() => document.querySelectorAll('.csr-stage, .csr-bb-effects').length), 0, 'the result and its canvas are gone');
    }
    refuse = false;
    assert.equal(await page.evaluate(() => window.exitCheckMark), mark, 'the page never reloaded'); assert.equal(documents, documentsBefore, 'no document was requested');
    assert.equal(sent.filter(line => line.endsWith('/api/state-stream')).length, streams, 'the connection was never reopened');
    assert.deepEqual([...new Set(sent.filter(line => line.startsWith('POST') && /teleport|session|login|enter/.test(line)))], [], 'leaving moves no character and logs nobody in');
    for (const width of [320, 390]) {
      await page.setViewportSize({width, height: 844});
      for (const more of [0, 1, 2, 3]) { const h = await page.evaluate(homeOf, more); assert.deepEqual([h.count, h.right, h.wide, h.cut], [7 + more, h.left, 0, 0], `${7 + more} cards fill the ${width} px home`); }
    }
    const play = await page.evaluate(playOf), touch = await context.newCDPSession(page), scrolls = () => page.evaluate(() => [scrollY, ...[...document.querySelectorAll('#game, #quests, .world-tree-window')].map(e => e.scrollTop)]);
    assert.deepEqual([play.above, play.inside], [false, true], 'the play area takes the finger, the character row above it stays free'); assert.ok(play.free >= 844 * 0.5, `the play area is the larger part of the screen (${play.free} px)`);
    const still = await scrolls(), y = play.top + 40;
    for (const [dx, dy] of [[0, 260], [0, -30], [120, 0], [-150, 0]]) {
      const x0 = 200, y0 = dy < 0 ? y + 260 : y;
      await touch.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x0, y: y0}]});
      for (let i = 1; i <= 12; i++) await touch.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x0 + dx * i / 12, y: y0 + dy * i / 12}]});
      await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    }
    const after = await page.evaluate(() => ({...window.playSeen, folded: window.playShell.root.classList.contains('svc-folded'), open: window.playShell.root.isConnected}));
    assert.ok(after.move >= 20, `the play area got the drag (${after.move} moves)`);
    assert.deepEqual([after.cancel, after.close, after.folded, after.open, await scrolls()], [0, 0, false, true, still], 'dragging neither scrolls, folds nor closes the frame');
    await page.evaluate(() => { window.playShell.close.click(); window.playShell.dispose(); document.querySelector('.world-tree-window').style.minHeight = ''; }); assert.equal(await page.evaluate(() => window.playSeen.close), 1, 'its × still closes');
    // The connection drops under an open service: the screen locks, the page takes the connection back, the service is still there and its × still goes home.
    const locked = on => page.waitForFunction(on => document.querySelector('#connectionLock').classList.contains('hidden') === !on, on, {timeout: 20000}).catch(() => { throw Error(on ? 'a lost connection did not lock the screen' : 'the connection never came back'); });
    let drops = 0;
    for (const service of services) {
      await card(service); await opened(service);
      const back = page.evaluate(() => new Promise(resolve => window.addEventListener('native:reenter', () => resolve(true), {once: true})));
      if (drops === 4) await page.waitForTimeout(10500); // state-delta.js: a seventh drop without ten quiet seconds between logs out
      for (const res of [...fixture.viewers]) res.destroy(); drops++;
      await locked(true); await locked(false); assert.equal(await back, true, `${service}: told that the connection is back`);
      await opened(service); assert.equal(await page.evaluate(id => document.querySelectorAll(`#${id} .svc:not([hidden])`).length, service), 1, `${service}: one frame after a reconnect`);
      await cross(service); await atHome(`${service} 斷線接回後 ×`);
    }
    assert.equal(sent.filter(line => line.endsWith('/api/state-stream')).length, streams + drops, 'one new connection for each drop');
    assert.equal(documents, documentsBefore, 'a reconnect loads no document');
    assert.deepEqual(errors, [], 'no page error');
    return {streams, services: services.length};
  } finally {
    try { await context?.close(); }
    finally { try { await browser.close(); } finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); } }
  }
}
