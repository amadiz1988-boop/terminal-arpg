// The shared sell / store list (trade-list.mjs) in a real page: what a wrong sale cannot undo — locked rows, the second question for equipment and cards, typed amounts.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {chromium} from 'playwright';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url), type = {mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', html: 'text/html'};
test('locked stays, valuables are asked about, 全選 keeps to its group, a stop keeps the ticks', {timeout: 120000}, async () => {
  const browser = await chromium.launch(), errors = [];
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 436}}); page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (!path) return route.fulfill({contentType: type.html, body: '<meta charset=utf-8><link rel=stylesheet href=/liquid-glass.css><link rel=stylesheet href=/world-tree-portal.css><body style="margin:0"><div class=place style="display:flex;flex-direction:column;box-sizing:border-box;height:436px;padding:10px 10px 12px">'});
      if (path.startsWith('art-')) return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="4"/>'}); // a picture that fails gives way to the icon
      try { await route.fulfill({contentType: type[path.split('.').pop()] ?? 'image/png', body: await readFile(new URL(path, root))}); } catch { await route.fulfill({status: 404, body: ''}); }
    });
    await page.goto('http://trade-list.test/');
    await page.evaluate(async () => {
      const {createTradeList} = await import('/trade-list.mjs');
      const line = (id, group, quantity, unitPrice, over) => ({key: `${id}`, item: {itemId: id, name: `物${id}`, amount: quantity}, quantity, unitPrice, group, locked: false, unsure: false, valuable: false, ticked: group === '雜物', fixed: over?.locked === true, ...over}); // selling: a locked row cannot be ticked (bag-junk.mjs sellLines)
      window.started = []; window.lines = [line(1, '雜物', 145, 4), line(2, '雜物', 3, 10), line(3, '雜物', 22, 9, {locked: true, ticked: false}), line(4, '裝備', 1, 25, {valuable: true}), line(5, '裝備', 1, 30, {valuable: true, locked: true})];
      window.list = createTradeList({verb: '賣出', first: '雜物', start: picked => window.started.push(picked.map(l => [l.itemId ?? l.item.itemId, l.quantity])), stop() {}, done: () => { window.ended = true; }});
      document.querySelector('.place').append(window.list.element); window.list.setLines(window.lines);
    });
    const main = page.locator('.trade-keys .lg-key').last(), tab = name => page.locator('[role=tab]', {hasText: name}).click(), all = page.locator('.trade-bar button'), started = () => page.evaluate(() => window.started);
    assert.equal(await main.innerText(), '賣出 2 種'); assert.equal(await page.locator('.trade-row').last().getAttribute('class'), 'trade-row locked');
    assert.ok(await page.locator('.trade-row.locked .trade-hit').isDisabled(), 'locked cannot be ticked');
    await tab('全部'); const box = height => page.evaluate(height => { document.querySelector('.place').style.height = height + 'px'; const rows = document.querySelector('.trade-rows'), end = document.querySelector('.trade-keys').getBoundingClientRect(); return {scrolls: rows.scrollHeight > rows.clientHeight, rows: rows.clientHeight, end: end.bottom}; }, height);
    const five = await box(436), short = await box(340); // the board of a phone, and one of a short screen
    assert.ok(!five.scrolls && five.end <= 436, `436 high: five rows without scrolling (${JSON.stringify(five)})`);
    assert.ok(short.scrolls && short.rows >= 52 && short.end <= 340, `340 high: only the rows scroll, the key stays (${JSON.stringify(short)})`); await box(436); await tab('雜物');

    await page.locator('.trade-count', {hasText: '×145'}).click(); const number = page.locator('.trade-amount .qty-number'), input = page.locator('.trade-amount input'), enter = async value => { await number.click(); await input.fill(value); await input.press('Enter'); }; await enter('100');
    assert.match(await page.locator('.trade-sum').innerText(), /合計 430 Z/); await enter('999'); assert.equal(await number.textContent(), '145', 'never more than there is'); await enter('100');
    await tab('裝備'); await all.click(); assert.equal(await main.innerText(), '賣出 3 種', '全選 adds this group without its locked row');
    await main.click(); const ask = page.locator('.trade-confirm'); assert.match(await ask.innerText(), /這 1 樣[\s\S]*物4[\s\S]*另外還有 2 種，合計 455 Z/); assert.deepEqual(await started(), []);
    await ask.locator('.trade-plain').click(); await all.click(); assert.equal(await main.innerText(), '賣出 2 種');
    await main.click(); assert.deepEqual(await started(), [[[1, 100], [2, 3]]], 'junk is not asked about');
    await page.evaluate(() => window.list.progress({running: false, reason: '倉庫滿了', done: 1, left: 1, total: 2, doneLines: [window.lines[0]]}));
    await page.evaluate(() => window.list.setLines(window.lines.slice(1))); assert.equal(await page.locator('.trade-row', {hasText: '物1'}).count(), 0, 'what was sold leaves the list under the result');
    assert.match(await page.locator('.trade-note').innerText(), /已賣 1 種，剩 1 種：倉庫滿了/); await main.click(); assert.equal(await main.innerText(), '賣出 1 種'); assert.equal(await page.evaluate(() => window.ended), undefined);
    // a lock that arrives with the next bag takes the tick away
    await page.evaluate(() => window.list.setLines(window.lines.slice(1).map(l => ({...l, locked: true, fixed: true})))); assert.equal(await main.innerText(), '賣出 0 種'); assert.ok(await main.isDisabled());
    await page.evaluate(() => window.list.progress({running: false, reason: '', done: 2, left: 0, total: 2, doneLines: []})); await main.click(); assert.equal(await page.evaluate(() => window.ended), true);
    // the group and 'ask first' of a row that come later are shown, though nothing else of the row changed
    await page.evaluate(() => { const plain = {...window.lines[0], key: 'late', group: '其他', locked: false, fixed: false}; window.list.setLines([plain]); window.list.setLines([{...plain, group: '卡片', valuable: true}]); });
    assert.match(await page.locator('[role=tab]', {hasText: '卡片'}).innerText(), /1/);
    // 存入 in a short service frame: 全選 beside the key, the storage's use, the lock's reminder only while a locked one is ticked, the card pictures only in 卡片
    await page.evaluate(async () => {
      const {createTradeList} = await import('/trade-list.mjs'); document.querySelector('.place').replaceChildren(); document.querySelector('.place').style.height = '300px';
      window.roAssetResolver = {resolveItemAsset: item => ({itemId: item.itemId, category: item.itemId > 4000 ? 'card' : 'etc', equipLocations: ['Shoes'], asset: {webPath: '/x.png'}}), resolveItemIcon: () => '/icon.png'};
      window.verifiedCardArt = resolved => (resolved.category === 'card' ? {source: `/art-${resolved.itemId}.png`} : null); window.attachItemDetailData = () => true;
      window.list = createTradeList({verb: '存入', start() {}, stop() {}, done() {}, meter: () => ({text: '倉庫 300 / 600 格', used: 300, max: 600})});
      const line = (id, group, over) => ({key: `${id}`, item: {itemId: id, name: `物${id}`}, quantity: 2, group, ...over});
      document.querySelector('.place').append(window.list.element); window.kept = line(602, '雜物', {fixed: true, tag: '不能存倉'}); window.list.setLines([window.kept, line(1, '雜物'), line(2, '雜物', {locked: true}), ...[4001, 4002, 4003, 4004, 4005, 4006].map(id => line(id, '卡片'))]);
    });
    const key = page.locator('.trade-keys .lg-key').last(), same = await page.evaluate(() => [document.querySelector('.trade-bar button'), document.querySelector('.trade-keys .lg-key:last-child')].map(e => Math.round(e.getBoundingClientRect().y)));
    assert.equal(same[0], same[1]); assert.match(await page.locator('.trade-sum').innerText(), /倉庫 300 \/ 600 格/); assert.equal(await page.locator('.trade-art').count(), 0);
    await page.locator('.trade-bar button').click(); assert.equal(await key.innerText(), '存入 7 種'); assert.ok(await page.locator('.trade-note').isHidden());
    await page.locator('.trade-row.locked .trade-hit').click(); assert.equal(await key.innerText(), '存入 8 種'); assert.match(await page.locator('.trade-note').innerText(), /星星會不見/);
    const kept = page.locator('.trade-row', {hasText: '物602'}); assert.match(await kept.innerText(), /不能存倉/); assert.ok(await kept.locator('.trade-hit').isDisabled()); assert.ok((await kept.boundingBox()).y > (await page.locator('.trade-row', {hasText: '物1'}).first().boundingBox()).y, 'after what can be stored');
    await tab('卡片'); assert.equal(await page.locator('.trade-art[loading=lazy]').count(), 6); assert.match(await page.locator('.trade-part').first().innerText(), /鞋子/);
    const cards = await page.evaluate(() => [...document.querySelectorAll('.trade-row')].map(e => e.getBoundingClientRect())); assert.equal(cards[0].y, cards[1].y);
    assert.ok(cards.find(box => box.y > cards[0].y).y >= cards[0].y + cards[0].height, 'the second line of cards is below the first');
    await page.evaluate(() => window.list.setReady(false)); assert.ok(await key.isDisabled());
    // the star: shown at once, a locked item loses its tick, a refusal puts it back; no star key without the server's fv
    await page.evaluate(async () => {
      const {createTradeList} = await import('/trade-list.mjs'), root = document.querySelector('.place'); root.replaceChildren(); root.style.height = '436px'; window.locks = [];
      window.list = createTradeList({verb: '賣出', first: '雜物', start() {}, stop() {}, done() {}, lock: (item, locked) => new Promise(resolve => { window.locks.push([item.itemId, locked]); window.answer = resolve; })});
      window.bag = locked => [1, 2, 3].map(id => ({key: `${id}`, item: {itemId: id, name: `物${id}`, ...(id < 3 && {fv: Number(id === 1 && locked)})}, quantity: 1, unitPrice: 5, group: '雜物', locked: id === 1 && locked, fixed: id === 1 && locked, ticked: !(id === 1 && locked)}));
      root.append(window.list.element); window.list.setLines(window.bag(false));
    });
    const star = page.locator('.trade-row', {hasText: '物1'}).locator('button.trade-star'), on = () => star.getAttribute('aria-pressed'); assert.equal(await page.locator('button.trade-star').count(), 2);
    const size = await star.boundingBox(); assert.ok(size.width >= 44 && size.height >= 44); assert.equal(await key.innerText(), '賣出 3 種');
    await star.click(); assert.deepEqual([await on(), await key.innerText()], ['true', '賣出 2 種']); await star.click(); assert.deepEqual(await page.evaluate(() => window.locks), [[1, true]], 'one at a time');
    await page.evaluate(() => window.answer('背包剛更新')); await page.locator('.trade-note', {hasText: '背包剛更新'}).waitFor(); assert.equal(await on(), 'false');
    await star.click(); await page.evaluate(() => { window.answer(''); window.list.setLines(window.bag(true)); }); assert.equal(await on(), 'true'); assert.ok(await page.locator('.trade-row', {hasText: '物1'}).locator('.trade-hit').isDisabled());
    await star.click(); assert.equal(await on(), 'false'); assert.deepEqual(await page.evaluate(() => window.locks.at(-1)), [1, false]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
