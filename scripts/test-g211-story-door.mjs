// G8L-211 手札的入口（小皮書）：真的 Chromium、真的 odin-story-ui.mjs 和樣式；伺服器是假的、圖是占位圖。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' }, TEXT = '這本手札，是給你的';
const PIC = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect x="18" y="8" width="60" height="80" rx="5" fill="#7a4526"/></svg>', ART = '<style>.story-open.story-open{--door-book:url("/art/b.svg");--door-lift:url("/art/b.svg");--door-glint:url("/art/b.svg")}</style>';
let browser; before(async () => { browser = await chromium.launch(); }); after(async () => { await browser?.close(); });
async function open({ art = true, view = { width: 393, height: 805 }, calm = false } = {}, script) {
  const ctx = await browser.newContext({ viewport: view, hasTouch: true, reducedMotion: calm ? 'reduce' : 'no-preference' }), page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(5000);
  await page.route('http://localhost/**', r => { const p = new URL(r.request().url()).pathname.slice(1); if (!p) return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8">${['liquid-glass', 'game-glass', 'hero-card', 'odin-story'].map(n => `<link rel="stylesheet" href="/${n}.css">`).join('')}${art ? ART : ''}</head><body style="margin:0"><div class="odin-explore" style="position:fixed;inset:0"></div></body></html>` }); if (p === 'art/b.svg') return r.fulfill({ contentType: 'image/svg+xml', body: PIC }); try { return r.fulfill({ contentType: TYPES[extname(p)] ?? 'application/octet-stream', body: readFileSync(join(DASH, p)) }); } catch { return r.fulfill({ status: 404, body: '' }); } });
  const boot = id => page.evaluate(async id => { const { mountStory } = await import('/odin-story-ui.mjs'), w = window.w = { map: 'a' }, layer = document.querySelector('.odin-explore'); w.push = story => window.dispatchEvent(new CustomEvent('native:social', { detail: { story } }));
    w.go = map => { w.map = map; window.dispatchEvent(new Event('native:state')); }; w.show = () => document.querySelector('.story-open').dataset.show ?? ''; w.ui = mountStory({ map: () => w.map, layer: () => layer, me: () => ({ id, name: '測試' }), post: async b => { const r = b.op === 'look' ? { people: [], marks: { map: w.map, all: true, on: {} } } : b.op === 'open' ? { npc: 'T', name: '阿匙', line: { id: 'q', text: '好。' }, asks: [], gained: [{ id: 'C1', name: '測試頁' }] } : b.op === 'bye' ? { ...(w.twin && { twin: 1 }) } : b.op === 'book' ? { book: { chapter: 1, name: '一', chapters: [{ chapter: 1, name: '一' }], puzzles: [], clues: [] } } : null; if (r) queueMicrotask(() => w.push({ commandId: b.commandId, status: 'CONFIRMED', ...r })); } }); w.ui.allow({ towns: ['a', 'b', 'c'] }); }, id);
  try { await page.goto('http://localhost/'); await boot(7); await page.waitForSelector('.story-open'); await script(page, async id => { await page.reload(); await boot(id); await page.waitForSelector('.story-open'); }); assert.deepEqual(errors, []); } finally { await ctx.close(); }
}
const shows = (page, what) => page.waitForFunction(s => w.show() === s, what), tip = page => page.locator('.story-door-tip').count();

test('沒打開過：每次進場景掀書角加一行字；打開過一次就只剩金光，重開網頁也不再出；別的角色照樣提醒', { timeout: 60000 }, () => open({}, async (page, again) => {
  assert.equal(await page.evaluate(() => w.show()), '', '剛進來先安靜'); await shows(page, 'lift'); assert.equal(await page.textContent('.story-door-tip'), TEXT); await page.waitForFunction(() => w.show() === '' && !document.querySelector('.story-door-tip'), null, { timeout: 6000 });
  await page.evaluate(() => w.go('a')); await page.waitForTimeout(2300); assert.equal(await page.evaluate(() => w.show()), '', '同一個場景不再動'); await page.evaluate(() => w.go('b')); await shows(page, 'lift');
  await page.tap('.story-open'); await page.waitForSelector('.story-book'); assert.equal(await tip(page), 0); await page.tap('.story-book-back'); await page.evaluate(() => w.go('c')); await shows(page, 'glint'); assert.equal(await tip(page), 0); await shows(page, '');
  await again(7); await shows(page, 'glint'); assert.equal(await tip(page), 0); await again(8); await shows(page, 'lift');
}));
test('拿到新線索才有紙片：飛進書裡、書跳一下、收乾淨；減少動態時只淡入', { timeout: 60000 }, async () => {
  for (const calm of [false, true]) await open({ calm }, async page => {
    assert.equal(await page.locator('.story-door-slip').count(), 0); await page.evaluate(() => { void w.ui.open({ key: 'a:1:1,1', id: 1, card: { show: () => true, face() {}, expand: box => document.querySelector('.odin-explore').append(box) }, done() {} }); });
    await page.waitForSelector('.story-door-slip', { state: 'attached' }); assert.equal(await page.evaluate(() => document.querySelector('.story-door-slip').getAnimations()[0].effect.getKeyframes().some(k => k.transform && k.transform !== 'none')), !calm); await shows(page, 'hop'); await shows(page, ''); assert.equal(await page.locator('.story-door-slip').count(), 0);
    if (calm) assert.equal(await page.evaluate(() => { const e = document.querySelector('.story-open'); return ['glint', 'lift', 'hop'].flatMap(s => { e.dataset.show = s; return e.getAnimations({ subtree: true }); }).length; }), 0, '其他都不動');
  });
});
test('有圖是小皮書、載不到退回線條圖示；按得到 56 點、有「手札」兩個字、沒有紅點和常駐動畫', { timeout: 60000 }, async () => {
  for (const [art, view] of [[true, { width: 393, height: 805 }], [false, { width: 393, height: 805 }], [true, { width: 320, height: 568 }], [true, { width: 852, height: 393 }]]) await open({ art, view }, async page => {
    if (art) await page.waitForSelector('.story-open[data-art]'); else await page.waitForTimeout(300) /* 正式圖檔不在公開倉庫：這裡就是載不到 */;
    const s = await page.evaluate(() => { const e = document.querySelector('.story-open'), r = e.getBoundingClientRect(), on = q => getComputedStyle(e.querySelector(q)).display !== 'none'; return { w: r.width, h: r.height, inside: r.right <= innerWidth && r.left >= 0, lines: on('i'), book: on('.story-door-book'), size: e.querySelector('.story-door-book').getBoundingClientRect().width, text: e.querySelector('small').textContent, dot: [getComputedStyle(e, '::after').content, getComputedStyle(e, '::before').content], moving: e.getAnimations({ subtree: true }).length }; });
    assert.ok(s.w >= 56 && s.h >= 56 && s.inside); assert.deepEqual([s.lines, s.book, s.text, s.dot, s.moving], [!art, art, '手札', ['none', 'none'], 0]); if (art) assert.equal(s.size, view.width === 320 ? 48 : 56);
  });
});
test('沒開劇情的地圖（沒有記號）手札也在、打得開；來回換圖都是同一顆，不閃不重複；劇情關掉才收', { timeout: 60000 }, () => open({}, async page => {
  await page.evaluate(() => { w.el = document.querySelector('.story-open'); w.gone = 0; new MutationObserver(l => { for (const m of l) for (const n of m.removedNodes) if (n === w.el) w.gone++; }).observe(document.body, { childList: true, subtree: true }); });
  const seen = () => page.evaluate(() => { const all = [...document.querySelectorAll('.story-open')]; return [all.length, all[0] === w.el, w.gone]; });
  for (const map of ['hub', 'field', 'b', 'hub']) { await page.evaluate(map => w.go(map), map); await page.waitForTimeout(60); assert.deepEqual(await seen(), [1, true, 0], map); }
  await page.tap('.story-open'); await page.waitForSelector('.story-book'); await page.tap('.story-book-back');
  await page.evaluate(() => w.push({ off: true })); await page.waitForFunction(() => !document.querySelector('.story-open'));
}));
test('跟同名的另一位聊完：伺服器說 twin 才出一行提示', { timeout: 60000 }, () => open({}, async page => {
  const talk = async twin => { await page.evaluate(twin => { w.twin = twin; void w.ui.open({ key: 'a:1:1,1', id: 1, card: { show: () => true, face() {}, expand: box => document.querySelector('.odin-explore').append(box) }, done() { document.querySelector('.odin-story')?.remove(); } }); }, twin); await page.waitForSelector('.odin-story-bye'); await page.evaluate(() => document.querySelector('.odin-story-bye').click()); await page.waitForTimeout(100); return page.textContent('.story-gained'); };
  assert.doesNotMatch(await talk(false), /另一位/); assert.equal(await talk(true), '你要找的是另一位，頭上有驚嘆號。');
}));
