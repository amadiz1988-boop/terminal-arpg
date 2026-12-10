// G8L-211 web-perf-bisect r9（r8.9 第 2 點）：遊戲背景設定（game-background.js build）在頁面閒置時建一次，不再掛「#game 底下每次 class 變動
// 就強制排版（getClientRects）」的觀察者——那個觀察者是冷快取抵達換頁時 239～283 ms 長任務的根呼叫（runs/r8 剖析）。
// 真 Chromium、真 game-background.js：設定面板藏著也在閒置時建好；之後 #game 底下改 class 不再讀排版；點磚照舊存選擇。變異必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const SOURCE = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/game-background.js'), 'utf8');
const PAGE = `<!doctype html><html><body><main id="game"><section class="panel" hidden><div class="game-background-settings"></div></section><div id="x"></div></main>
<script>window.reads = 0; const r = Element.prototype.getClientRects; Element.prototype.getClientRects = function () { window.reads++; return r.call(this); };</script>
<script src="/game-background.js"></script></body></html>`;

async function check(source) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://t/**', route => route.fulfill(route.request().url().endsWith('.js') ? { contentType: 'text/javascript', body: source } : { contentType: 'text/html', body: PAGE }));
    await page.goto('http://t/');
    await page.waitForFunction(() => document.querySelectorAll('.game-bg-tile').length > 0, null, { timeout: 5000 }).catch(() => {});
    assert.equal(await page.evaluate(() => document.querySelectorAll('.game-bg-tile').length), 11, '設定面板藏著也在閒置時建好（隨機＋10 張）');
    const before = await page.evaluate(() => window.reads);
    await page.evaluate(async () => { for (let i = 0; i < 20; i++) { document.getElementById('x').className = `c${i}`; await new Promise(r => setTimeout(r, 0)); } });
    assert.equal(await page.evaluate(() => window.reads) - before, 0, '#game 底下改 class：不再讀排版（getClientRects）');
    await page.evaluate(() => { document.querySelector('.panel').hidden = false; document.querySelector('.game-bg-tile[data-scene="05"]').click(); });
    assert.equal(await page.evaluate(() => localStorage.getItem('ghost-island.game-background.v1')), '05', '點磚照舊存選擇');
  } finally { await browser.close(); }
}

void test('r9 遊戲背景設定：閒置時建一次，不靠 #game 的 class 觀察者', () => check(SOURCE));
const mutant = (from, to) => { assert.equal(SOURCE.split(from).length, 2, `anchor: ${from}`); return SOURCE.replace(from, () => to); };
for (const [name, source] of Object.entries({
  visibleOnly: mutant('    if (!settings || settings.dataset.gameBackground) return;', '    if (!settings || settings.dataset.gameBackground || !settings.getClientRects().length) return;'), // 改前：只在看得到時建
  observerBack: mutant("  if ('requestIdleCallback' in window) requestIdleCallback(build, { timeout: 3000 }); else setTimeout(build, 1500);", "  new MutationObserver(() => { document.querySelector('.game-background-settings')?.getClientRects(); build(); }).observe(document.querySelector('#game'), { attributes: true, attributeFilter: ['class', 'hidden'], subtree: true }); build();"), // 改前：每次 class 變動都讀排版
  neverBuilt: mutant("  if ('requestIdleCallback' in window) requestIdleCallback(build, { timeout: 3000 }); else setTimeout(build, 1500);", ''),
})) void test(`變異 ${name} 必須紅`, () => assert.rejects(() => check(source), assert.AssertionError));
