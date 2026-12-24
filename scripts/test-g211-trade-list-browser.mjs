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
      if (!path) return route.fulfill({contentType: type.html, body: '<link rel=stylesheet href=/liquid-glass.css><link rel=stylesheet href=/world-tree-portal.css><body style="margin:0"><div class=bag-tidy-sheet style="height:436px">'});
      try { await route.fulfill({contentType: type[path.split('.').pop()] ?? 'image/png', body: await readFile(new URL(path, root))}); } catch { await route.fulfill({status: 404, body: ''}); }
    });
    await page.goto('http://trade-list.test/');
    await page.evaluate(async () => {
      const {createTradeList} = await import('/trade-list.mjs');
      const line = (id, group, quantity, unitPrice, over) => ({key: `${id}`, item: {itemId: id, name: `物${id}`, amount: quantity}, quantity, unitPrice, group, locked: false, unsure: false, valuable: false, ticked: group === '雜物', ...over});
      window.started = []; window.lines = [line(1, '雜物', 145, 4), line(2, '雜物', 3, 10), line(3, '雜物', 22, 9, {locked: true, ticked: false}), line(4, '裝備', 1, 25, {valuable: true}), line(5, '裝備', 1, 30, {valuable: true, locked: true})];
      window.list = createTradeList({verb: '賣出', start: picked => window.started.push(picked.map(l => [l.itemId ?? l.item.itemId, l.quantity])), stop() {}, done: () => { window.ended = true; }});
      document.querySelector('.bag-tidy-sheet').append(window.list.element); window.list.setLines(window.lines);
    });
    const main = page.locator('.trade-keys .lg-key').last(), tab = name => page.locator('[role=tab]', {hasText: name}).click(), all = page.locator('.trade-bar button'), started = () => page.evaluate(() => window.started);
    assert.equal(await main.innerText(), '賣出 2 種'); assert.equal(await page.locator('.trade-row').last().getAttribute('class'), 'trade-row locked');
    assert.ok(await page.locator('.trade-row.locked .trade-hit').isDisabled(), 'locked cannot be ticked');
    await tab('全部'); const box = await page.evaluate(() => { const rows = document.querySelector('.trade-rows'), end = document.querySelector('.trade-keys').getBoundingClientRect(); return {scrolls: rows.scrollHeight > rows.clientHeight, rows: rows.clientHeight, end: end.bottom}; });
    assert.ok(box.scrolls && box.rows >= 52 && box.end <= 436, `436 high: only the rows scroll, the key stays (${JSON.stringify(box)})`); await tab('雜物');

    await page.locator('.trade-count', {hasText: '×145'}).click(); const input = page.locator('.trade-amount input'); await input.fill('100'); await input.press('Enter');
    assert.match(await page.locator('.trade-sum').innerText(), /合計 430 Z/); await input.fill('999'); await input.press('Enter'); assert.equal(await input.inputValue(), '145', 'never more than there is'); await input.fill('100'); await input.press('Enter');
    await tab('裝備'); await all.click(); assert.equal(await main.innerText(), '賣出 3 種', '全選 adds this group without its locked row');
    await main.click(); const ask = page.locator('.trade-confirm'); assert.match(await ask.innerText(), /這 1 樣[\s\S]*物4[\s\S]*另外還有 2 種，合計 455 Z/); assert.deepEqual(await started(), []);
    await ask.locator('.trade-plain').click(); await all.click(); assert.equal(await main.innerText(), '賣出 2 種');
    await main.click(); assert.deepEqual(await started(), [[[1, 100], [2, 3]]], 'junk is not asked about');
    await page.evaluate(() => window.list.progress({running: false, reason: '倉庫滿了', done: 1, left: 1, total: 2, doneLines: [window.lines[0]]}));
    assert.match(await page.locator('.trade-note').innerText(), /已賣 1 種，剩 1 種：倉庫滿了/); await main.click(); assert.equal(await main.innerText(), '賣出 1 種'); assert.equal(await page.evaluate(() => window.ended), undefined);
    // a lock that arrives with the next bag takes the tick away
    await page.evaluate(() => window.list.setLines(window.lines.slice(1).map(l => ({...l, locked: true})))); assert.equal(await main.innerText(), '賣出 0 種'); assert.ok(await main.isDisabled());
    await page.evaluate(() => window.list.progress({running: false, reason: '', done: 2, left: 0, total: 2, doneLines: []})); await main.click(); assert.equal(await page.evaluate(() => window.ended), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
