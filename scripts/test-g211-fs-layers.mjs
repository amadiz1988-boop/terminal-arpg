// G8L-211 變熱（12/25）：眼睛全螢幕時看不到的疊層一層都不留（odin-eye.css、glass-motion.css），畫面逐點相同、手指照樣按得到、離開就回來。
// 真 index.html＋全部樣式＋真全螢幕鈕列（進法同 test-g211-chat-r4d-browser.mjs）；遊戲畫面用一張不透明的格紋代替，多蓋、少蓋一點都看得出來。每條規則各有一個故意改壞，必須紅。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';

const EYE = '/odin-eye.css', EDGE = '/glass-motion.css';
const LOG = 'opacity: 0; background: none !important; -webkit-mask-image: none !important; mask-image: none !important;', HALL = 'html.odin-fs :is(#topBar, #gameNavigation, #hunt > :is(.hunt-toolbar, .hunt-stats-window, .map-window)) { visibility: hidden; }';
async function run([file, from, to] = []) {
  const f = await createDashboardFixture();
  try {
    const ctx = await f.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }), p = await ctx.newPage();
    if (from) await p.route(`**${file}*`, async r => { const x = await r.fetch(), text = (await x.text()).replaceAll('\r\n', '\n'); assert.equal(text.split(from).length, 2, `變異錨點要剛好一處：${from}`); await r.fulfill({ response: x, body: text.replace(from, () => to) }); });
    await p.goto(`http://127.0.0.1:${f.server.address().port}/`, { waitUntil: 'load' });
    await p.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); }); await p.waitForFunction(() => document.getElementById('chatDock').dataset.dock);
    await p.evaluate(async () => {
      connectionLock = null; document.getElementById('connectionLock')?.remove(); document.querySelector('[data-tab="hunt"]').click(); // eslint-disable-line no-undef
      const log = document.getElementById('log'), win = log.closest('.combat-window'), c = document.createElement('canvas'), x = c.getContext('2d', { alpha: false }); win.dataset.odinEye = 'open'; win.classList.add('odin-eye-full', 'odin-eye-open');
      log.style.maskImage = 'linear-gradient(transparent, transparent)'; log.style.maskSize = '100% 100%'; // odin-eye.js FULL_GONE
      c.className = 'odin-eye-layer odin-eye-rbl'; c.style.cssText = 'left:0;top:0;width:100%;height:100%'; [c.width, c.height] = [780, 1688]; for (let i = 0; i < 1688; i += 8) for (let k = 0; k < 780; k += 8) { x.fillStyle = `rgb(${(i * 7 + k) % 256} ${(k * 5) % 256} ${(i + k * 3) % 256})`; x.fillRect(k, i, 8, 8); } win.prepend(c);
      const { createOdinFullscreen } = await import('/odin-fullscreen.mjs'); document.documentElement.requestFullscreen = document.documentElement.webkitRequestFullscreen = undefined;
      window.__fs = createOdinFullscreen({ win, canvas: () => c }); if (window.__fs.mode() === 'window') document.querySelector('.odin-fs-full').click();
    });
    const settle = () => p.waitForTimeout(800), see = () => p.evaluate(() => { const s = (e, ps) => getComputedStyle(e, ps), on = q => [...document.querySelectorAll(q)].filter(e => s(e).visibility !== 'hidden' && e.getClientRects().length).length, log = s(document.getElementById('log')), hit = document.elementsFromPoint(195, 420); return {
      hall: ['#topBar', '#gameNavigation', '.hunt-toolbar', '.hunt-stats-window', '.map-window'].map(on), log: [log.opacity, log.maskImage, log.backgroundColor], touch: hit.some(e => e.id === 'log'), edge: s(document.body, '::after').visibility, bar: on('.odin-fs-bar > button:not([hidden])') }; });
    await settle(); const full = await see(), shot = (await p.screenshot()).toString('base64');
    // 對照組：把這幾條規則的效果翻回去，截圖要逐點相同（LOG 的字本來就被遮罩挖空，所以對照組保留 opacity 之外的原樣）
    await p.addStyleTag({ content: `html.odin-fs #game .combat-window.odin-eye-full > #log { opacity: 1 !important; background: rgb(12 18 30 / 62%) !important; -webkit-mask-image: linear-gradient(transparent, transparent) !important; mask-image: linear-gradient(transparent, transparent) !important; } html.odin-fs :is(#topBar, #gameNavigation, .hunt-toolbar, .hunt-stats-window, .map-window) { visibility: visible !important; } body::after { visibility: visible !important; }` });
    await settle(); const same = (await p.screenshot()).toString('base64') === shot; await p.evaluate(() => document.head.lastElementChild.remove());
    await p.evaluate(() => { document.documentElement.dataset.gmHpLow = ''; }); await settle(); const low = (await see()).edge; await p.evaluate(() => { delete document.documentElement.dataset.gmHpLow; });
    await p.click('.odin-fs-eye'); await settle(); const bare = await see(); await p.evaluate(() => window.__fs.exit?.() ?? document.querySelector('.odin-fs-close').click()); await settle(); const out = await see();
    return { full, same, low, bare, out };
  } finally { await f.close(); }
}
const judge = r => {
  assert.deepEqual(r.full.hall, [0, 0, 0, 0, 0], '蓋住的大廳一層都不留'); assert.deepEqual(r.full.log, ['0', 'none', 'rgba(0, 0, 0, 0)'], 'LOG：沒有底、沒有遮罩'); assert.equal(r.full.touch, true, '手指照樣按得到 LOG 那塊');
  assert.equal(r.same, true, '畫面和原本逐點相同'); assert.equal(r.full.edge, 'hidden', '邊緣光平常不留層'); assert.equal(r.low, 'visible', '血量低照樣亮'); assert.ok(r.full.bar >= 5); assert.equal(r.bare.bar, 0, '隱藏介面：淡完整顆不算');
  assert.ok(r.out.hall.every(n => n > 0), '離開全螢幕都回來'); assert.notEqual(r.out.log[2], 'rgba(0, 0, 0, 0)');
};
test('全螢幕：看不到的疊層不留、畫面逐點相同、按得到、離開就回來', { timeout: 120000 }, async () => judge(await run()));
for (const [name, ...m] of [['LOG 照舊', EYE, LOG, ''], ['大廳照舊', EYE, HALL, ''], ['藏過頭：LOG 按不到', EYE, LOG, `visibility: hidden; ${LOG}`], ['邊緣光一直在', EDGE, '  visibility: hidden; /*', '  /*'], ['血量低也不亮', EDGE, '  visibility: visible;\n', ''], ['隱藏介面只變透明', EYE, '{ visibility: hidden; transition: opacity 250ms ease, visibility 0s 250ms; }', '{}']])
  test(`故意改壞要紅：${name}`, { timeout: 120000 }, async () => { const r = await run(m); assert.throws(() => judge(r)); });
