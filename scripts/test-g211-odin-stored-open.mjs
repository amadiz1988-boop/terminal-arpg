// G8L-211 map-stuck（使用者 12/06 08:28 實機：殺掉 App 重開、奧丁之眼記得是開的，進掛機分頁停在載入圖＋「地圖準備中 0%」，手動關再開就好）。
// 規則（出處：工作單 g211-map-stuck；原廠對照見 REPORT）：
//   1. 眼記住開啟的頁面一載入就要開始接視野（去要 odin-sight-link.mjs），跟手動按下去走同一條路；記住關著的頁面不要（沒開過眼不多載東西）。
//      原廠是模組全部定義完才開始跑（roBrowserLegacy src/Engine/GameEngine.js:91-145 init 在 require 完成後）；app.js 是一支由上往下執行的腳本，
//      掛載（roOdinEye.mount）在中段，記住開啟時會當場呼叫 odinSightIntent，它碰到的變數都得在那之前就能用。
//   2. 保險：等待畫面停在 0% 滿 20 秒（比視野請求自己的三次重試 3×5 s＋2×1 s＝17 s 長，odin-sight-link.mjs:18）自動重試一次並回報；
//      有進度就重新計時；同一次等待只重試一次；等待結束後的下一次等待可以再重試一次。原廠載入失敗是跳錯誤框停在 loading（Renderer/MapRenderer.js:600-603），沒有重試。
// 真 Chromium＋真 index.html＋真 app.js 與全部真前端檔（API 一律 404，不需要伺服器）；規則 2 用真 odin-eye.js＋Playwright 手動時鐘（不 sleep）。
// 變異在記憶體內改送出的原始碼，不寫檔進產品目錄。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const STORED = 'ghostIsland.odinEye.open'; // odin-eye.js STORAGE_KEY
const swap = (file, from, to) => { const source = read(file); assert.equal(source.split(from).length, 2, `mutation anchor (${file}): ${from}`); return { [`/${file}`]: source.replace(from, () => to) }; };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 160)}`); return error instanceof assert.AssertionError; };
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function serve(context, { root = null, sources = {} } = {}) {
  await context.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path === '/' && root) return route.fulfill({ contentType: 'text/html', body: root });
    if (Object.hasOwn(sources, path)) return route.fulfill({ contentType: TYPES[extname(path)], body: sources[path] });
    const file = join(DASH, path === '/' ? 'index.html' : path);
    if (path.startsWith('/api/') || !existsSync(file) || statSync(file).isDirectory()) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });
}

// ── 規則 1：真頁面載入 ─────────────────────────────────────────────────────
// 回傳頁面載入完成後有沒有去要視野連線模組（動態 import 的網路請求：公開行為，不讀原始碼）。
async function pageLoad(stored, sources = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await serve(context, { sources });
    await context.addInitScript(([key, value]) => { try { localStorage.setItem(key, value); } catch { /* about:blank */ } }, [STORED, stored]);
    const page = await context.newPage();
    const asked = [];
    page.on('request', request => { const path = new URL(request.url()).pathname; if (path === '/odin-sight-link.mjs' || path === '/app.js') asked.push(path); });
    await page.goto('http://localhost/', { waitUntil: 'load' });
    // app.js 是 defer 腳本：load 之後它已整支執行完（掛載是同步的），再等一輪網路閒置讓動態 import 的請求送出。
    await page.waitForLoadState('networkidle', { timeout: 30000 });
    assert.ok(asked.includes('/app.js'), '頁面有載入真 app.js');
    return asked.includes('/odin-sight-link.mjs');
  } finally { await context.close(); }
}
const storedOpen = async sources => assert.equal(await pageLoad('1', sources), true, '眼記住開啟：頁面一載入就去要視野連線（odin-sight-link.mjs）');

void test('眼記住開啟的頁面載入後開始接視野；記住關著的不載', { timeout: 120000 }, async () => {
  await storedOpen();
  assert.equal(await pageLoad('0'), false, '眼記住關著：不載視野連線');
});
void test('變異（規則 1）必須紅', { timeout: 240000 }, async () => {
  // 12/06 正式機的樣子（#772）：宣告在掛載之後的 let，記住開啟時碰到還沒初始化的變數，錯誤被眼吞掉。
  await assert.rejects(() => storedOpen(swap('app.js', 'var odinEyeSeen = odinEyeSeen === true;', 'let odinEyeSeen = false;')), red('seenLetAfterMount'));
});
