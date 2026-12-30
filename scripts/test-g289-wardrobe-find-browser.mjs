// G8L-289 圖鑑好找又好玩，在真瀏覽器裡：篩選、最近使用、搜尋、隨機搭配、試穿還沒取得的、收集進度。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openWardrobePage, fakeWardrobe} from './lib/g289-wardrobe-page.mjs';
import {costumeIds, costumeSlots} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';
import {costumeSource} from '../ops/ro-stack/dashboard/wardrobe-sources.generated.mjs';
import {bookItems, categoryOf} from '../ops/ro-stack/dashboard/wardrobe-list.mjs';
import {wardrobeProgress} from '../ops/ro-stack/dashboard/wardrobe-progress.mjs';
import {loadSearch, searchCostumes} from '../ops/ro-stack/dashboard/wardrobe-search.mjs';

const can = costumeIds().filter(costumeSource), kind = slots => can.filter(id => costumeSlots(id).join() === slots), tops = kind('1'), mids = kind('2'), lows = kind('3'), backs = kind('4'), whole = can.filter(id => categoryOf(id) === 'set');
const some = [...tops.slice(0, 12), ...mids.slice(0, 6), ...lows.slice(0, 6), ...backs.slice(0, 6), ...whole.slice(0, 2)];
async function use(options, run) {
  const bench = await openWardrobePage(options), {page} = bench;
  const book = async () => { await page.locator('.wear .svc-seg button', {hasText: '圖鑑'}).click(); await page.locator('.wear-line:not([hidden])').waitFor(); }, pick = async id => { await page.locator('.wear-drop').first().click(); await page.locator(`.wear-menu [data-pick="${id}"]`).click(); };
  try { await run({...bench, book, pick, now: () => page.locator('.wear-drop').first().innerText()}); assert.deepEqual(bench.control.errors, [], '頁面沒有錯誤'); } finally { await bench.close(); }
}
const run = (name, body) => test(name, {timeout: 90_000}, body);
const number = async (page, selector) => Number(await page.locator(selector).innerText());

run('篩選：件數、清單、進度是同一個數；換分類保留，重開還在；兩頁各記各的', async () => {
  await use({native: fakeWardrobe({owned: some, stars: [tops[3]]})}, async ({page, open, book, pick, now, tap, control}) => {
    await open(); assert.equal(await now(), '已擁有'); await page.locator('.wear-drop').first().click(); assert.deepEqual(await page.$$eval('.wear-menu button', all => all.map(one => one.dataset.pick)), ['own', 'recent', 'star']);
    await page.locator('.wear-doll').click(); assert.equal(await page.locator('.wear-menu').count(), 0, '點別的地方就關'); await pick('star'); await page.waitForTimeout(50); assert.equal(await page.locator('.wear-tile').count(), 1); await pick('own');
    await book(); assert.equal(await now(), '全部'); await page.locator('.wear-drop').first().click();
    const lack = await number(page, '.wear-menu [data-pick="lack"] small'), all = await number(page, '.wear-menu [data-pick="all"] small'); assert.deepEqual([all, lack], [tops.length, tops.length - 12]);
    await page.locator('.wear-menu [data-pick="lack"]').click(); assert.equal(await page.locator('.wear-tile:not(.off)').count(), 0); assert.ok(await page.locator('.wear-tile.off').count()); assert.equal(await page.locator('.wear-have').innerText(), `已取得 12 / ${tops.length}`);
    await page.locator('.wear-kinds [data-kind="mid"]').click(); assert.equal(await now(), '未取得'); assert.equal(await page.locator('.wear-tile:not(.off)').count(), 0);
    await tap('#wardrobe .svc-x'); await open(); assert.equal(await now(), '已擁有'); await book(); assert.equal(await now(), '未取得'); assert.equal(control.posts.length, 0);
  });
});

run('打開時停在第一個有時裝的部位；點過的下次照舊；一件都沒有停頭飾', async () => {
  const on = page => page.locator('.wear-kinds [aria-pressed="true"]').getAttribute('data-kind'), again = async ({tap, open}) => { await tap('#wardrobe .svc-x'); await open(); };
  await use({native: fakeWardrobe({owned: whole.slice(0, 2)})}, async bench => {
    const {page, open} = bench; await open(); assert.equal(await on(page), 'set', '只有套裝就停套裝'); assert.equal(await page.locator('.wear-tile').count(), 2);
    await page.locator('.wear-kinds [data-kind="mid"]').click(); await again(bench); assert.equal(await on(page), 'mid', '自己點過的優先，就算是空的');
  });
  await use({native: fakeWardrobe({owned: [...backs.slice(0, 1), ...mids.slice(0, 1)]})}, async bench => { await bench.open(); assert.equal(await on(bench.page), 'mid', '照部位順序，不照取得先後'); });
  await use({native: fakeWardrobe()}, async bench => { await bench.open(); assert.equal(await on(bench.page), 'top'); });
});

run('最近使用：確定穿上的才記，新的在前；重開還在', async () => {
  await use({native: fakeWardrobe({owned: some})}, async ({page, open, tile, pick, tap}) => {
    await open(); for (const id of [tops[1], tops[5], tops[2]]) { await tile(id).locator('.wear-pick').click(); await page.waitForTimeout(400); }
    await tap('#wardrobe .svc-x'); await open(); await pick('recent'); await page.waitForFunction(() => document.querySelectorAll('.wear-tile').length === 3);
    const seen = await page.$$eval('.wear-tile', all => all.map(one => [new DOMMatrix(getComputedStyle(one).transform).m41, Number(one.dataset.item)]).sort((a, b) => a[0] - b[0]).map(one => one[1])); assert.deepEqual(seen, [tops[2], tops[5], tops[1]]);
  });
});

run('搜尋：打開才下載標籤；顏色找得到；跨分類、可以再縮小；找不到有說；一鍵離開回到原處', async () => {
  const look = await loadSearch(), owned = new Set(some), want = searchCostumes({query: '紅色', ids: bookItems(owned), nameOf: () => '', look, owned}).ids;
  await use({native: fakeWardrobe({owned: some})}, async ({page, open, book, pick, control}) => {
    let got = false; page.on('request', one => { got ||= one.url().includes('wardrobe-search-data'); });
    await open(); await book(); assert.equal(got, false, '還沒打開搜尋就不下載'); await page.locator('.wear-lens').click(); await page.locator('.wear-hints').waitFor(); assert.equal(await page.locator('.wear-dots button').count(), 12); assert.equal(await page.locator('.wear-list').isVisible(), false);
    await page.locator('.wear-dots button[aria-label="紅色"]').click(); assert.equal(await page.locator('.wear-field input').inputValue(), '紅色');
    // 名字裡有「紅」的也算，所以至少和只看圖的顏色一樣多。
    const found = async () => Number(/^找到 (\d+) 件$/.exec((await page.locator('.wear-line').innerText()).trim())?.[1]); await page.waitForFunction(least => Number(/找到 (\d+) 件/.exec(document.querySelector('.wear-line').innerText)?.[1]) >= least, want.length); assert.equal(got, true); assert.ok(want.length > 50);
    const all = await found(); await page.locator('.wear-kinds [data-kind="back"]').click(); const back = await found(); assert.ok(back < all && back >= want.filter(id => categoryOf(id) === 'back').length, String([all, back]));
    await pick('own'); assert.equal(await page.locator('.wear-tile.off').count(), 0); await pick('all'); await page.locator('.wear-kinds [data-kind=""]').click();
    await page.locator('.wear-field input').fill('xyz'); await page.waitForTimeout(100); assert.match(await page.locator('.wear-empty').innerText(), /找不到/); assert.equal(await page.locator('.wear-line').isVisible(), false);
    await page.locator('.wear-wipe').click(); assert.ok(await page.locator('.wear-hints').isVisible()); await page.locator('.wear-leave').click(); assert.equal(await page.locator('.wear-find').isVisible(), false); assert.ok(await page.locator('.wear-tile').count() > 3); assert.equal(control.posts.length, 0);
  });
});

run('隨機搭配：連按 30 下不送伺服器；還原回到原本；穿上這套才送，每格最多一個', async () => {
  await use({native: fakeWardrobe({owned: some, worn: [tops[0], 0, 0, backs[0]]})}, async ({page, native, open, control}) => {
    const dice = page.locator('.wear-tool', {hasText: '隨機'}), look = () => page.evaluate(() => JSON.stringify(window.dollLooks.filter(row => row.stage.includes('wear-doll')).at(-1)?.look)), sets = new Set();
    await open(); await page.waitForTimeout(300); const first = await look();
    for (let i = 0; i < 30; i += 1) { await dice.click(); if (i % 6 === 5) { await page.waitForTimeout(800); sets.add(await look()); } }
    assert.equal(control.posts.length, 0); assert.ok(sets.size >= 4, '每次不一樣'); assert.deepEqual(native.w.worn.slice(0, 4), [tops[0], 0, 0, backs[0]]);
    await page.locator('.wear-tool', {hasText: '還原'}).click(); await page.waitForTimeout(100); assert.equal(await look(), first); assert.equal(control.posts.length, 0);
    await dice.click(); await page.waitForTimeout(900); const now = await look(); await page.locator('.wear-unsaved', {hasText: '穿上這套'}).click(); await page.waitForTimeout(1500);
    assert.ok(control.posts.length >= 1 && control.posts.length <= 4 && control.posts.every(one => one.action === 'wardrobe_wear'), String(control.posts.length)); assert.equal(await look(), now, '穿上以後就是剛才看到的樣子');
    assert.ok(native.w.worn.slice(0, 4).every((id, at) => !id || (some.includes(id) && costumeSlots(id).includes(at + 1))), '都是自己有的，沒有衝突');
  });
});

run('隨機搭配：不到 3 件是暗的，點了有說明；減少動態時直接換好', async () => {
  await use({native: fakeWardrobe({owned: tops.slice(0, 2)})}, async ({page, open}) => { await open(); await page.locator('.wear-tool.dim', {hasText: '隨機'}).click(); await page.waitForFunction(() => /多收集幾件再來試手氣/.test(document.querySelector('.wear-toast.on')?.textContent)); });
  await use({native: fakeWardrobe({owned: some})}, async ({page, open}) => { await open(); await page.emulateMedia({reducedMotion: 'reduce'}); await page.locator('.wear-tool', {hasText: '隨機'}).click(); await page.waitForTimeout(50); assert.equal(await page.locator('.wear-reel').count(), 0); assert.ok(await page.locator('.wear-slot').count()); });
});

run('還沒取得的可以試穿：說從哪裡拿，不送伺服器；再點一次取下', async () => {
  await use({native: fakeWardrobe({owned: some})}, async ({page, open, book, pick, control}) => {
    await open(); await book(); await pick('lack'); const one = page.locator('.wear-tile .wear-pick').first(); await one.click(); assert.match(await page.locator('.wear-about').innerText(), /還沒取得　頭上\([AB]\)時裝轉蛋　[DE] 級/); assert.equal(await page.locator('.wear-tag', {hasText: '試穿中'}).count(), 1);
    await one.click(); assert.equal(await page.locator('.wear-about').isVisible(), false); assert.equal(control.posts.length, 0);
  });
});

run('收集進度：全部和分類是計算的同一個數；收齊有記號；開著時多拿到的會長上來', async () => {
  const owned = [...some, ...whole], sum = wardrobeProgress({catalog: costumeIds(), owned: new Set(owned), available: new Set(can)});
  await use({native: fakeWardrobe({owned})}, async ({page, open, book}) => {
    await open(); assert.equal(await page.locator('.wear-total').isVisible(), false, '更衣頁不放'); await book(); const still = text => page.waitForFunction(want => document.querySelector('.wear-have').innerText === want, text); await still(`已取得 ${sum.top.have} / ${sum.top.total}`);
    assert.equal((await page.locator('.wear-total').innerText()).trim(), `全部收集 ${sum.all.have} / ${can.length}　${sum.all.label}`); assert.deepEqual([await page.locator('.wear-percent').innerText(), await page.locator('.wear-have').innerText()], [sum.top.label, `已取得 ${sum.top.have} / ${sum.top.total}`]);
    assert.equal((await page.locator('.wear-kinds .done').innerText()).replace(/\s+/g, ' ').trim(), '套裝 ✓ 100%'); await page.locator('.wear-kinds [data-kind="set"]').click(); await still(`已取得 ${whole.length} / ${whole.length}`); assert.deepEqual([await page.locator('.wear-percent').innerText(), await page.locator('.wear-have').innerText()], ['100%', `已取得 ${whole.length} / ${whole.length}`]); assert.ok(await page.locator('.wear-line.done').count());
  });
  const native = fakeWardrobe({owned: some});
  await use({native}, async ({page, open, book, fixture}) => {
    const steps = () => page.evaluate(() => window.steps.size), end = count => page.waitForFunction(want => document.querySelector('.wear-total span').textContent.startsWith(want), `全部收集 ${count} / ${can.length}`);
    await open(); await page.evaluate(() => { window.steps = new Set(); new MutationObserver(() => window.steps.add(document.querySelector('.wear-total span').textContent)).observe(document.querySelector('.wear-total'), {subtree: true, childList: true, characterData: true}); });
    await book(); await end(some.length); assert.equal(await steps(), 1, '打開時直接是現在的數字');
    for (const id of tops.slice(12, 72)) native.w.owned.add(id); const {owned, order} = native.body(); fixture.pushFields({cw: {n: native.w.owned.size, u: owned, o: [0, order]}}); await end(some.length + 60); assert.ok(await steps() >= 5, '一格一格長上去');
  });
});

run('進度那一列：0 件、59 件、收滿，三段字的位置都不動，也不換行；直放橫放、最窄的手機都一樣', async () => {
  for (const viewport of [{width: 320, height: 568}, {width: 390, height: 844}, {width: 844, height: 390}]) {
    const seen = [];
    for (const owned of [[], tops.slice(0, 5), tops.slice(0, 59), tops]) await use({native: fakeWardrobe({owned}), viewport}, async ({page, open, book}) => {
      await open(); await book(); await page.waitForFunction(count => document.querySelector('.wear-have b').textContent === String(count), owned.length);
      seen.push(await page.evaluate(() => { const box = name => document.querySelector(name).getBoundingClientRect(), line = box('.wear-line'), track = box('.wear-track'), percent = box('.wear-percent'), have = box('.wear-have'); return {one: line.height < 20, track: Math.round(track.width), gap: Math.round(percent.left - track.right), percent: Math.round(percent.left), right: Math.round(line.right - have.right), apart: have.left >= percent.right}; }));
    });
    for (const row of seen) { assert.deepEqual(row, seen[0]); assert.ok(row.one && row.apart && row.gap === 8 && row.track >= 40 && row.right <= 6, JSON.stringify([viewport, row])); }
  }
});

run('展開清單會記住；名字前面不寫「租賃」，搜尋打「租賃」還是找得到', async () => {
  const rented = can.find(id => tops.includes(id));
  await use({native: fakeWardrobe({owned: some})}, async ({page, open, tap}) => {
    await open(); await page.evaluate(id => { const real = window.roAssetResolver; window.roAssetResolver = {...real, resolveItemName: (item, ...more) => (item?.itemId === id ? '(服飾)[租賃]皇家兔子王冠' : real.resolveItemName(item, ...more))}; }, rented);
    await page.locator('.wear-grow').click(); assert.ok(await page.locator('.wear.wear-tall').count()); await tap('#wardrobe .svc-x'); await open(); assert.ok(await page.locator('.wear.wear-tall').count(), '重開還是展開的'); assert.equal(await page.locator('.wear-grow').getAttribute('aria-label'), '收起清單');
    await page.locator('.wear-lens').click(); await page.locator('.wear-field input').fill('租賃'); await page.waitForTimeout(300); assert.match(await page.locator('.wear-line').innerText(), /找到 1 件/); assert.ok(await page.locator(`.wear-tile[data-item="${rented}"]`).count());
    assert.equal(await page.evaluate(async id => (await import('/wardrobe-ui.mjs')).costumeName(id), rented), '皇家兔子王冠');
  });
});
