// G8L-289 圖鑑頁在真瀏覽器裡：換裝、連點、失敗換回、斷線重連、方案、登錄、幾千件的捲動、各種尺寸不擠字。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openWardrobePage, fakeWardrobe} from './lib/g289-wardrobe-page.mjs';
import {costumeIds, costumeSlots} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';
import {costumeLook} from '../ops/ro-stack/dashboard/wardrobe-looks.generated.mjs';

const every = costumeIds(), kind = slots => every.filter(id => costumeSlots(id).join() === slots && costumeLook(id) > 0), tops = kind('1'), backs = kind('4'), sets = kind('1,2,3');
const pad = ids => [...ids, ...Array(16 - ids.length).fill(0)];
const lastLook = page => page.evaluate(() => window.dollLooks.filter(row => row.stage.includes('wear-doll')).at(-1)?.look);
// 等一格影格：畫面在下一次重畫時更新。
const frame = page => page.evaluate(() => new Promise(done => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
const worn = async page => { await frame(page); return page.$$eval('.wear-tile.on', nodes => nodes.map(node => Number(node.dataset.item))); };
const said = (page, text) => page.waitForFunction(want => document.querySelector('.wear-toast.on')?.textContent.includes(want), text);
async function use(options, run) {
  const bench = await openWardrobePage(options);
  try { await run(bench); assert.deepEqual(bench.control.errors, [], '頁面沒有錯誤'); } finally { await bench.close(); }
}
const run = (name, body) => test(name, {timeout: 90_000}, body);

run('點一下立刻換：結果還沒回來，格子和人物已經換了；伺服器只收到一筆', async () => {
  await use({native: fakeWardrobe({owned: tops.slice(0, 9)}), delayMs: 1500}, async ({page, control, native, tile, open}) => {
    await open(); const id = tops[4]; await tile(id).locator('.wear-pick').click();
    await page.waitForFunction(want => document.querySelector(`.wear-tile[data-item="${want}"]`).classList.contains('on'), id, {timeout: 500});
    assert.equal((await lastLook(page)).headTop, costumeLook(id)); assert.equal(native.w.worn[0], 0, '這時伺服器還沒做');
    await page.waitForFunction(() => !document.querySelector('.wear-unsaved').hidden); for (let i = 0; i < 20 && !control.posts.length; i += 1) await page.waitForTimeout(25);
    assert.deepEqual(control.posts.map(({action, slot, itemId}) => [action, slot, itemId]), [['wardrobe_wear', 1, id]]);
    await page.waitForTimeout(1900); assert.equal(native.w.worn[0], id); assert.deepEqual(await worn(page), [id]);
    await page.locator('.wear-slot').click(); assert.deepEqual(await worn(page), []); assert.equal((await lastLook(page)).headTop, 0, '脫下也立刻'); await page.waitForTimeout(1900); assert.equal(native.w.worn[0], 0);
  });
});

run('失敗換回原本的，用白話說原因', async () => {
  const [ok, no] = tops; await use({native: fakeWardrobe({owned: tops.slice(0, 6), worn: [ok], forbid: [no]}), delayMs: 300}, async ({page, tile, open, control}) => {
    await open(); await tile(no).locator('.wear-pick').click(); assert.deepEqual(await worn(page), [no]);
    await said(page, '不能'); assert.deepEqual(await worn(page), [ok]); assert.equal((await lastLook(page)).headTop, costumeLook(ok)); assert.match(await page.textContent('.wear-toast'), /^[^A-Z_]+$/);
    control.refuse = 'WARDROBE_OFF'; await tile(tops[2]).locator('.wear-pick').click(); await said(page, '還沒開放'); assert.deepEqual(await worn(page), [ok]);
  });
});

run('同一格連點 10 下：畫面每一下都跟，伺服器只做頭一次和最後一次', async () => {
  const ids = tops.slice(0, 10); await use({native: fakeWardrobe({owned: ids}), delayMs: 400}, async ({page, native, control, open}) => {
    await open(); const order = await page.$$eval('.wear-tile', nodes => nodes.map(node => Number(node.dataset.item))), rows = [...order].slice(0, 9);
    const seen = await page.evaluate(async list => { const out = []; for (const id of list) { document.querySelector(`.wear-tile[data-item="${id}"] .wear-pick`).click(); await new Promise(done => { setTimeout(done, 30); }); out.push([...document.querySelectorAll('.wear-tile.on')].map(node => Number(node.dataset.item)).join()); } return out; }, [...rows, rows[0]]);
    assert.deepEqual(seen, [...rows, rows[0]].map(String)); await page.waitForTimeout(1300);
    assert.deepEqual(control.posts.map(post => post.itemId), [rows[0], rows[0]]); assert.equal(native.w.worn[0], rows[0]); assert.deepEqual(await worn(page), [rows[0]]);
  });
});

run('套裝占三格，換掉其中一格整套脫下', async () => {
  const set = sets[0], mid = kind('2')[0]; await use({native: fakeWardrobe({owned: [set, mid, tops[0]], worn: [set, set, set]})}, async ({page, native, tile, open}) => {
    await open(); assert.equal(await page.locator('.wear-slot').count(), 1); await page.locator('[data-kind="mid"]').click(); await tile(mid).locator('.wear-pick').click(); await page.waitForTimeout(400);
    assert.deepEqual(native.w.worn.slice(0, 4), [0, mid, 0, 0]); const look = await lastLook(page); assert.deepEqual([look.headTop, look.headMid], [0, costumeLook(mid)]);
  });
});

run('斷線重連：伺服器的樣子為準，圖鑑還在，不用重開', async () => {
  await use({native: fakeWardrobe({owned: tops.slice(0, 6)})}, async ({page, native, fixture, subscribe, open, tile}) => {
    await open(); native.w.worn[0] = tops[3]; const before = fixture.viewers.size; assert.ok(before > 0);
    fixture.viewers.forEach(viewer => viewer.destroy()); for (let i = 0; i < 200 && fixture.viewers.size === 0; i += 1) await page.waitForTimeout(50);
    await page.waitForTimeout(400); subscribe(); await page.waitForFunction(id => document.querySelector(`.wear-tile[data-item="${id}"]`)?.classList.contains('on'), tops[3]);
    assert.match(await page.textContent('.wear-count'), /^6 \//); await tile(tops[1]).locator('.wear-pick').click(); await page.waitForTimeout(400); assert.equal(native.w.worn[0], tops[1]);
  });
});

run('方案：沒存就換要先問；先存再換、直接換、還原', async () => {
  const [a, b, c] = tops; await use({native: fakeWardrobe({owned: tops.slice(0, 6), worn: [a], src: 1, cabinets: [[1, pad([a])], [2, pad([b])]]})}, async ({page, native, open, tile, control}) => {
    await open(); const plans = () => page.locator('.wear-tool').nth(0).click(), choose = async n => { await plans(); await page.locator(`.wear-plan[data-plan="${n}"]`).click(); await page.locator('.wear-plan-sheet .svc-key').click(); };
    await choose(2); await page.waitForTimeout(400); assert.deepEqual([native.w.src, native.w.worn[0]], [2, b]);
    await tile(c).locator('.wear-pick').click(); await choose(1); await page.locator('.wear-ask', {hasText: '還沒存'}).waitFor(); assert.equal(control.posts.filter(post => post.action === 'wardrobe_apply').length, 1, '問完才送');
    await page.locator('.wear-ask .svc-key').click(); await page.waitForTimeout(600); assert.deepEqual([native.w.cabinets.get(2)[0], native.w.src, native.w.worn[0]], [c, 1, a]);
    await tile(c).locator('.wear-pick').click(); await choose(2); await page.locator('.wear-ask .svc-plain', {hasText: '直接換'}).click(); await page.waitForTimeout(500); assert.deepEqual([native.w.cabinets.get(1)[0], native.w.src], [a, 2]);
    await tile(a).locator('.wear-pick').click(); await page.waitForTimeout(300); await page.locator('.wear-tool').nth(1).click(); await page.waitForTimeout(400); assert.equal(native.w.worn[0], c, '還原');
    await plans(); assert.equal(await page.locator('.wear-plan[data-plan="5"]').innerText(), '空的\n方案 5'); await page.locator('.wear-plan[data-plan="5"]').click(); assert.ok(await page.locator('.wear-plan-sheet .svc-key').isDisabled());
    await page.locator('.wear-plan[data-plan="1"]').click(); await page.locator('.wear-plan-sheet .svc-plain', {hasText: '蓋掉方案 1'}).waitFor(); await page.locator('.wear-plan[data-plan="5"]').click();
    await page.locator('.wear-plan-sheet .svc-plain', {hasText: '存到方案 5'}).click(); await said(page, '方案 5'); assert.equal(native.w.cabinets.get(5)[0], c);
  });
});

run('3,243 件：只畫看得到的格子，捲到底也找得到最後一件，開著不輪詢', async () => {
  await use({native: fakeWardrobe({owned: every})}, async ({page, control, open}) => {
    await open(); let most = 0; const list = page.locator('.wear-list'); await page.waitForTimeout(300); control.reads.length = 0;
    const steps = await page.evaluate(async () => { const box = document.querySelector('.wear-list'), out = []; for (let i = 0; i <= 40; i += 1) { box.scrollTop = box.scrollHeight * i / 40; await new Promise(done => { requestAnimationFrame(() => requestAnimationFrame(done)); }); const r = box.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + 30); out.push([document.querySelectorAll('.wear-tile').length, Boolean(hit?.closest('.wear-tile, .wear-sheet'))]); } return out; });
    for (const [tiles, painted] of steps) { most = Math.max(most, tiles); assert.ok(painted); } assert.ok(most <= 24, `最多 ${most} 格`);
    assert.equal(Number(await list.locator('.wear-tile').last().getAttribute('data-item')) > 0, true); assert.ok(await page.locator(`.wear-tile[data-item="${tops[0]}"]`).count(), '最舊的那一件在最後');
    await page.waitForTimeout(3000); assert.deepEqual(control.reads.filter(path => !/ro-item|ro-assets/.test(path)), []); assert.equal(control.posts.length, 0);
  });
});

run('從背包登錄：有附魔先說清楚，登錄後圖鑑有「新」，道具不見', async () => {
  const [have, plain, enchanted] = tops, native = fakeWardrobe({owned: [have]});
  native.bag.push({inventoryIndex: 30, itemId: plain, amount: 1, equipMask: 0, category: 'equipment'}, {inventoryIndex: 31, itemId: enchanted, amount: 1, equipMask: 0, category: 'equipment', cardIds: [0, 0, 0, 4700]});
  await use({native, storage: {'wardrobe-seen-9': '[]'}}, async ({page, control, tap, open}) => {
    const show = async id => { await tap('#game .tabs > button[data-tab="inventory"]'); await page.waitForFunction(want => [...document.querySelectorAll('.inventory-item')].some(node => node.__roItemDetail?.item.itemId === want), id);
      await page.evaluate(want => [...document.querySelectorAll('.inventory-item')].find(node => node.__roItemDetail?.item.itemId === want).click(), id); await page.locator('#cardArtPreviewWardrobe:not(.hidden)').waitFor(); };
    await show(plain); assert.ok(await page.locator('#cardArtPreviewAction').evaluate(node => node.classList.contains('hidden')), '圖鑑開放後不能直接穿'); await page.locator('#cardArtPreviewWardrobe').click();
    assert.match(await page.textContent('.wear-bag'), /道具會消失/); assert.equal(await page.locator('.wear-warn').count(), 0); await page.locator('.wear-bag .svc-plain').click(); assert.equal(control.posts.length, 0, '取消就不送');
    await page.locator('#cardArtPreviewWardrobe').click(); await page.locator('.wear-bag .svc-key').click(); await page.waitForTimeout(400); assert.deepEqual([native.w.owned.has(plain), 'dropEnchant' in control.posts[0]], [true, false]);
    await page.evaluate(() => window.closeCardArtPreview?.()); await page.waitForTimeout(300); await show(enchanted); await page.locator('#cardArtPreviewWardrobe').click(); assert.match(await page.textContent('.wear-warn'), /附魔也會消失/);
    await page.locator('.wear-bag .svc-key').click(); await page.waitForTimeout(400); assert.equal(control.posts.at(-1).dropEnchant, true); assert.ok(native.w.owned.has(enchanted)); assert.equal(native.bag.length, 0);
    await page.evaluate(() => window.closeCardArtPreview?.()); await open(); await page.waitForTimeout(200); assert.match(await page.textContent('.wear-count'), /^3 \//); assert.equal(await page.locator('.wear-tag.new').count(), 3);
  });
});

run('登入時脫下的：提醒一次，一鍵登錄並穿上；先放背包就不再問；附魔的不問', async () => {
  const [plain, enchanted] = tops, [back] = backs, row = (inventoryIndex, itemId, more = {}) => ({inventoryIndex, itemId, amount: 1, equipMask: 0, category: 'equipment', ...more});
  const make = () => { const native = fakeWardrobe({off: [[1, plain], [2, enchanted], [4, back]]}); native.bag.push(row(30, plain), row(31, enchanted, {cardIds: [0, 0, 0, 4700]}), row(32, back)); return native; };
  const native = make(); await use({native}, async ({page, control, subscribe}) => {
    await page.locator('.wear-taken').waitFor(); assert.equal(await page.locator('.wear-taken span').count(), 2); assert.match(await page.textContent('.wear-bag'), /不能賣，也不能換回/); assert.equal(control.posts.length, 0, '還沒按不送');
    await page.locator('.wear-bag .svc-key').click(); await page.locator('.wear-bag').waitFor({state: 'detached'});
    assert.deepEqual(control.posts.map(({action, itemId}) => [action, itemId]), [['costume_register', plain], ['wardrobe_wear', plain], ['costume_register', back], ['wardrobe_wear', back]]); assert.deepEqual(native.w.worn.slice(0, 4), [plain, 0, 0, back]);
    subscribe(); await page.waitForTimeout(300); assert.equal(await page.locator('.wear-bag').count(), 0, '只剩附魔的，不問');
  });
  await use({native: make()}, async ({page, control, subscribe}) => {
    await page.locator('.wear-bag .svc-plain').click(); subscribe(); await page.waitForTimeout(300); assert.equal(await page.locator('.wear-bag').count(), 0, '同一件不再問'); assert.equal(control.posts.length, 0);
  });
  await use({native: make()}, async ({page, control}) => {
    control.refuse = 'WARDROBE_SAVE_FULL'; await page.locator('.wear-bag .svc-key').click(); await page.waitForFunction(() => document.querySelector('.wear-bag .svc-key')?.textContent === '再試一次');
    assert.match(await page.textContent('.wear-bag .wear-warn'), /^[^A-Z_]+$/); control.refuse = null; await page.locator('.wear-bag .svc-key').click(); await page.locator('.wear-bag').waitFor({state: 'detached'});
  });
});

run('內容沒到：說清楚並可以重開，重開就好', async () => {
  await use({native: fakeWardrobe({owned: tops.slice(0, 3)}), snapshot: false}, async ({page, control, open}) => {
    await open(); assert.match(await page.textContent('.wear-empty'), /讀取中/); await page.locator('.wear-empty button').waitFor({timeout: 11_000}); control.snapshot = true; await page.waitForTimeout(900); await page.locator('.wear-empty button').click();
    await page.waitForFunction(() => document.querySelectorAll('.wear-tile').length === 3);
  });
});

run('× 回到世界樹，再進來是新的一次；沒開放時沒有卡片，背包也沒有登錄鈕', async () => {
  await use({native: fakeWardrobe({owned: tops.slice(0, 3)})}, async ({page, tap, open}) => {
    await open(); await tap('#wardrobe .svc-x'); await page.locator('.world-tree-portal [data-world-tree-service="wardrobe"]').waitFor(); assert.equal(await page.locator('.svc.wear').count(), 0); assert.equal(await page.locator('.wear-doll canvas').count(), 0, '人物的畫布收掉');
    await open(); await page.waitForFunction(() => document.querySelectorAll('.wear-tile').length === 3);
  });
  const native = fakeWardrobe(); native.bag.push({inventoryIndex: 30, itemId: tops[0], amount: 1, equipMask: 0, category: 'equipment'});
  await use({native, card: false, transform: (path, text) => (path === '/app.js' ? text.replace('data.f?.cw', 'undefined') : text)}, async ({page, tap}) => {
    assert.equal(await page.locator('[data-world-tree-service="wardrobe"]').count(), 0); await tap('#game .tabs > button[data-tab="inventory"]');
    await page.waitForFunction(want => { const row = [...document.querySelectorAll('.inventory-item')].find(node => node.__roItemDetail?.item.itemId === want); row?.click(); return row; }, tops[0]);
    await page.locator('#cardArtPreview:not(.hidden)').waitFor(); assert.equal(await page.locator('#cardArtPreviewWardrobe:not(.hidden)').count(), 0); assert.equal(await page.locator('#cardArtPreviewAction').evaluate(node => node.classList.contains('hidden')), false, '照舊可以穿');
  });
});

for (const [width, height] of [[390, 844], [320, 568], [360, 640], [844, 390], [1280, 800]]) run(`${width}×${height}：字不擠、按鈕夠大、不互相蓋住`, async () => {
  const native = fakeWardrobe({owned: every.filter((_id, at) => at % 3), worn: [tops[1], kind('2')[1], kind('3')[1], backs[1]], src: 1, cabinets: [[1, pad([tops[1]])]]});
  await use({native, viewport: {width, height}, storage: {'wardrobe-seen-9': '[]'}}, async ({page, open}) => {
    await open(); await page.waitForTimeout(400);
    const check = () => page.evaluate(() => {
      const shown = node => node.getClientRects().length > 0, box = node => node.getBoundingClientRect(), root = document.querySelector('.svc.wear'), out = [];
      for (const node of root.querySelectorAll('button')) if (shown(node)) { const r = box(node), name = node.textContent || node.className;
        if (!node.closest('.wear-tile, .wear-slot') && (node.scrollWidth > node.clientWidth + 1 || node.offsetHeight < 28)) out.push('擠 ' + name); if (r.height < 40 && !node.matches('.wear-unsaved, .wear-kinds button, .svc-seg button')) out.push(`矮 ${name} ${r.height}`);
        if (!node.closest('.wear-list, .wear-kinds') && (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight)) out.push('出界 ' + name); }
      const hits = [...root.querySelectorAll('.wear-tool, .wear-slot, .svc-seg button, .svc-x, .wear-kinds button, .wear-filter button')].filter(shown).filter(node => { const r = box(node), x = Math.min(r.left + r.width / 2, innerWidth - 4), top = document.elementFromPoint(x, r.top + r.height / 2); return !node.closest('.wear-kinds') && !node.contains(top) && top !== node; }).map(node => '被蓋住 ' + (node.textContent || node.className));
      const list = root.querySelector('.wear-list'), tile = root.querySelector('.wear-tile'); if (list.clientHeight < tile.offsetHeight - 2) out.push(`清單不到一排 ${list.clientHeight}/${tile.offsetHeight}`);
      if (document.documentElement.scrollWidth > innerWidth) out.push('整頁會左右晃'); return [...out, ...hits];
    });
    assert.deepEqual(await check(), []); await page.locator('.wear-tool').first().click(); assert.deepEqual((await check()).filter(row => !row.startsWith('被蓋住')), []);
  });
});
