/* global setInventory, loadDeferredScript, inventoryLoading:writable -- page bodies run in the page */
// G8L-211 長按不反白（使用者 12/26，iPhone）：裝備頁長按轉角色鈕，整頁變藍、跳出「拷貝／翻譯」。真 index.html＋全部樣式，Chromium 用真的觸控長按、WebKit 用滑鼠連點三下與拖選（Playwright 的 WebKit 沒有觸控長按）。桌機版 Chromium 放手就清掉選取，所以連「開始選字」也算。
// 對照組：把 game-glass.css 那一條拿掉，同樣的動作要選得到字，不然等於沒驗。WebKit 另外看 -webkit- 前綴算出來的值（Safari 只認它）。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { webkit } from 'playwright';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';
import { PHONE, openPage } from './lib/top-bar-browser-checks.mjs';

const RULE = /^html \{ -webkit-user-select: none;.*\r?\n/m, SHOTS = process.env.SHOTS;
const without = (name, body) => (name.endsWith('game-glass.css') ? (assert.match(body, RULE), body.replace(RULE, '')) : body);
const BAG = Array.from({ length: 12 }, (_, i) => ({ itemId: 90000 + i, inventoryIndex: i, inventoryGeneration: 1, category: 'etc', name: `材料${i}`, amount: 1234, refine: 0, cardIds: [], equipped: false, equipMask: 0, equipTarget: 0 }));
const PLACES = [['裝備頁轉向鈕', 'equipment', '#paperdollRotateRight'], ['道具格', 'inventory', '#inventoryList .inventory-item'], ['戰鬥訊息', 'hunt', '#log'], ['對話框標題', null, '#characterReleaseTitle']];

async function each(page, press) {
  const got = {};
  for (const [name, tab, at] of PLACES) {
    if (tab) await page.evaluate(t => document.querySelector(`#game .tabs > button[data-tab="${t}"]`).click(), tab); else await page.evaluate(() => { const box = document.getElementById('characterReleaseDialog'); document.body.append(box); box.classList.remove('hidden'); });
    if (tab === 'inventory') await page.evaluate(async bag => { await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0'); inventoryLoading = false; setInventory(bag); }, BAG);
    if (tab === 'hunt') await page.evaluate(() => { const log = document.getElementById('log'); log.textContent = '你對波利造成了 123 點傷害'; });
    await page.waitForTimeout(150); await page.evaluate(() => { window.counting ??= document.addEventListener('selectstart', () => { window.started++; }, true) ?? true; }); const target = page.locator(at).first(); await target.scrollIntoViewIfNeeded(); await page.evaluate(() => { getSelection().removeAllRanges(); window.started = 0; });
    const b = await target.boundingBox(); assert.ok(b?.width, `${name} 要在畫面上`);
    await press(b.x + Math.min(b.width / 2, 60), b.y + Math.min(b.height / 2, 12)); got[name] = await page.evaluate(() => getSelection().toString().trim() || (window.started ? '開始選字' : ''));
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${page.tag}.png` }); }
  }
  await page.evaluate(() => document.getElementById('characterReleaseDialog').classList.add('hidden')); return got;
}
// 打字、全選、貼上都要照常
async function typing(page) {
  await page.evaluate(() => { const box = document.createElement('div'); box.id = 'typing'; box.style.cssText = 'position:fixed;inset:0 0 auto;z-index:99999;background:#fff'; box.innerHTML = '<input><textarea></textarea><div contenteditable>　</div><input type="password"><input type="search"><input type="number">'; document.body.append(box); });
  for (const [i, word] of ['abc', 'def', 'ghi', 'pw1', 'find', '42'].entries()) {
    const box = page.locator('#typing > *').nth(i), value = () => box.evaluate(e => (e.value ?? e.textContent)); await box.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(word); assert.equal(await value(), word, `第 ${i} 種輸入框打字`);
    await page.keyboard.press('Control+A'); if (i < 3) { await page.keyboard.press('Control+C'); await page.keyboard.press('End'); await page.keyboard.press('Control+V'); assert.equal(await value(), word + word, `第 ${i} 種輸入框選字貼上`); }
  }
  const all = await page.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox], [type=range]), textarea')].filter(e => getComputedStyle(e).webkitUserSelect !== 'text').map(e => e.id || e.className)); assert.deepEqual(all, [], '頁上每個輸入框都能選字');
  await page.evaluate(() => document.getElementById('typing').remove());
}
const styles = page => page.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend', '<div class="odin-fs-sheet" id="sheet"><div><img></div></div><img id="art">'); const at = q => getComputedStyle(document.querySelector(q)), one = q => ({ select: at(q).webkitUserSelect, callout: at(q).webkitTouchCallout, drag: at(q).webkitUserDrag, tap: at(q).webkitTapHighlightColor });
  const out = { art: one('#art'), photo: one('#sheet img') }; document.getElementById('sheet').remove(); document.getElementById('art').remove(); return out;
});

for (const [engine, own] of [['Chromium', null], ['WebKit', webkit]]) test(`${engine}：長按四處都不反白，輸入框照常`, async () => {
  for (const [tag, transform] of [['改前', without], ['改後', undefined]]) {
    const f = await createDashboardFixture(transform), other = await own?.launch();
    try {
      const page = await openPage(other ?? f.browser, f.server, { ...PHONE, mobile: !own, insets: own ? null : PHONE.insets }); page.tag = `${engine}-${tag}`; let press;
      if (own) press = async (x, y) => { await page.mouse.click(x, y, { clickCount: 3 }); if (await page.evaluate(() => getSelection().toString().trim())) return; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 120, y + 160, { steps: 6 }); await page.mouse.up(); };
      else { const cdp = await page.context().newCDPSession(page); press = async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await page.waitForTimeout(1100); const kept = await page.evaluate(() => getSelection().toString().trim()); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(100); if (kept) await page.evaluate(() => { window.started++; }); }; }
      const got = await each(page, press), s = await styles(page); console.log(page.tag, JSON.stringify(got), JSON.stringify(s));
      if (tag === '改前') { assert.ok(Object.values(got).some(Boolean), `對照組要選得到字：${JSON.stringify(got)}`); continue; }
      assert.deepEqual(Object.values(got), ['', '', '', '']); assert.deepEqual([s.art.select, s.art.drag, s.art.tap ?? 'rgba(0, 0, 0, 0)', s.photo.select, s.photo.drag], ['none', 'none', 'rgba(0, 0, 0, 0)', 'text', 'auto']);
      if (s.art.callout !== undefined) assert.deepEqual([s.art.callout, s.photo.callout], ['none', 'default']);
      await typing(page);
    } finally { await other?.close(); await f.close(); }
  }
});
