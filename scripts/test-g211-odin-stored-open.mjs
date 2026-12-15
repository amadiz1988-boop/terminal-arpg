// G8L-211 map-stuck（使用者 12/06 08:28 實機：殺掉 App 重開、奧丁之眼記得是開的，進掛機分頁停在載入圖＋「地圖準備中 0%」，手動關再開就好）。
// 規則（出處：工作單 g211-map-stuck；原廠對照見 REPORT）：
//   1. 眼記住開啟的頁面一載入就要開始接視野（去要 odin-sight-link.mjs），跟手動按下去走同一條路；記住關著的頁面不要（沒開過眼不多載東西）。
//      原廠是模組全部定義完才開始跑（roBrowserLegacy src/Engine/GameEngine.js:91-145 init 在 require 完成後）；app.js 是一支由上往下執行的腳本，
//      掛載（roOdinEye.mount）在中段，記住開啟時會當場呼叫 odinSightIntent，它碰到的變數都得在那之前就能用。
//   2. 卡在 0%（統推掃尾 V4，中控 12/15 裁定；原本是 12/06 的「滿 20 秒自動關再開視野意圖」）：頁面**不再自己重送任何東西**。等待畫面停在 0% 滿 20 秒
//      （比視野請求自己的三次重試 3×5 s＋2×1 s＝17 s 長，odin-sight-link.mjs:18，連線層的退避重連已經走完）才把洞裡的字換成「結果確認中」並出現「重試」鈕；
//      玩家按了才重送（關再開視野意圖並記 ODIN_SIGHT/map_wait_retry）。有進度就收起來並重新計時；分頁隱藏的時間不算。
//      原廠載入失敗是跳錯誤框停在 loading（Renderer/MapRenderer.js:600-603），沒有自動重試。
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
// 回傳頁面載入完成後 asked：有沒有去要視野連線模組（動態 import 的網路請求）；seen：頁面自己的「這次登入開過眼」旗標（換圖預抓只在開過眼後做，#772）。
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
    return { asked: asked.includes('/odin-sight-link.mjs'), seen: await page.evaluate(() => odinEyeSeen) }; // eslint-disable-line no-undef
  } finally { await context.close(); }
}
const storedOpen = async sources => assert.deepEqual(await pageLoad('1', sources), { asked: true, seen: true }, '眼記住開啟：頁面一載入就去要視野連線（odin-sight-link.mjs），並算開過眼');

void test('眼記住開啟的頁面載入後開始接視野；記住關著的不載', { timeout: 120000 }, async () => {
  await storedOpen();
  assert.deepEqual(await pageLoad('0'), { asked: false, seen: false }, '眼記住關著：不載視野連線、不算開過眼');
});
void test('變異（規則 1）必須紅', { timeout: 240000 }, async () => {
  // 12/06 正式機的樣子（#772）：宣告在掛載之後的 let，記住開啟時碰到還沒初始化的變數，錯誤被眼吞掉。
  await assert.rejects(() => storedOpen(swap('app.js', 'var odinEyeSeen = odinEyeSeen === true;', 'let odinEyeSeen = false;')), red('seenLetAfterMount'));
  // var 但照舊設回 false：視野接上了，可是記住開啟那次的「開過眼」被這行洗掉。
  await assert.rejects(() => storedOpen(swap('app.js', 'var odinEyeSeen = odinEyeSeen === true;', 'var odinEyeSeen = false;')), red('seenResetAfterMount'));
  await assert.rejects(async () => assert.deepEqual(await pageLoad('0', swap('app.js', 'var odinEyeSeen = odinEyeSeen === true;', 'var odinEyeSeen = odinEyeSeen !== true;')), { asked: false, seen: false }), red('seenWithoutOpen'));
});

// ── 規則 2：卡在 0%：結果確認中＋手動重試鈕（真 odin-eye.js，手動時鐘）──────────────────────────
function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  // 頁面（app.js）的三個接點由測試扮演：sceneWait＝還在等第一幀、loadPercent＝載圖進度、sceneRetry＝玩家按了「重試」。
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<link rel="stylesheet" href="/${file}">`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script>
window.wait = true; window.pct = 0; window.retried = 0;
window.eye = window.roOdinEye.mount({ storage: null, legacyScene: () => ({ active: () => false, loadPercent: () => window.pct }), sceneWait: () => window.wait, sceneRetry: () => { window.retried++; } });
window.hide = on => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (on ? 'hidden' : 'visible') }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); document.dispatchEvent(new Event('visibilitychange')); };
</script></body></html>`;
}
const retryShown = page => page.evaluate(() => { const b = document.querySelector('.odin-eye-retry'); return Boolean(b) && !b.hidden && getComputedStyle(b).display !== 'none'; });
// steps：[動作, 參數]…；'run' 推時鐘（毫秒）、'set' 改頁面狀態、'hide' 分頁隱藏／回來、'click' 玩家按「重試」、'expect' 核對頁面被叫去重送的次數、
// 'btn' 核對「重試」鈕有沒有出現、'close' 玩家關眼、'shot' 存 390 寬截圖（EYE_STUCK_SHOTS=<dir>）。
async function stuckCase(steps, sources = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await serve(context, { root: eyePage(), sources });
    const page = await context.newPage();
    const sent = []; // 頁面主動發的請求（樣式附屬的圖不算）：這條規則下，等再久也不該有任何一筆
    page.on('request', request => { if (['fetch', 'xhr', 'eventsource'].includes(request.resourceType())) sent.push(new URL(request.url()).pathname); });
    await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000); // 暫停：時間只由測試推進（不暫停的話真實經過的毫秒也會算進去，負載下提早觸發）
    await page.goto('http://localhost/', { waitUntil: 'load' });
    await page.evaluate(() => window.eye.open(true));
    assert.equal(await page.evaluate(() => window.eye.state().open), true, '眼開著');
    const frames = () => page.clock.runFor(50); // 眼只在畫面幀裡看狀態：開眼與每次改狀態之後都先跑幾幀
    await frames();
    for (const [action, value, note] of steps) {
      // 逐幀推 60 秒要畫 3600 幀：先快轉（計時器各跑一次），只把最後 100 ms 逐幀跑完，眼在那幾幀讀到新的時間。
      if (action === 'run') { await page.clock.fastForward(value - 100); await page.clock.runFor(100); }
      else if (action === 'set') { await page.evaluate(state => Object.assign(window, state), value); await frames(); }
      else if (action === 'hide') { await page.evaluate(on => window.hide(on), value); await frames(); }
      else if (action === 'click') { await page.evaluate(() => document.querySelector('.odin-eye-retry').click()); await frames(); }
      else if (action === 'close') { await page.evaluate(() => window.eye.close()); await page.clock.runFor(2000); }
      else if (action === 'shot') { if (process.env.EYE_STUCK_SHOTS) await page.screenshot({ path: join(process.env.EYE_STUCK_SHOTS, value) }); }
      else if (action === 'btn') assert.equal(await retryShown(page), value, note);
      else assert.equal(await page.evaluate(() => window.retried), value, note);
    }
    assert.deepEqual(sent, [], '等待期間頁面自己沒發任何請求');
  } finally { await context.close(); }
}
const STUCK_CASES = {
  // 20 秒整才出現；出現後等再久也不自己重送（V4 的核心）
  once: [['run', 19800], ['btn', false, '0% 還不到 20 秒：沒有重試鈕'], ['run', 300], ['btn', true, '0% 滿 20 秒：出現重試鈕'], ['shot', 'eye-stuck-390x844.png'],
    ['run', 120000], ['expect', 0, '不管等多久，頁面都不自己重送'], ['btn', true, '鈕留著等玩家']],
  // 玩家按下才重送；按下後重新計 20 秒，再卡再出現，仍然只有玩家按才重送
  click: [['run', 21000], ['click'], ['expect', 1, '玩家按下：重送一次'], ['btn', false, '按下後鈕收起來'], ['run', 19000], ['btn', false, '重新計 20 秒'],
    ['run', 2000], ['btn', true, '又卡滿 20 秒：鈕再出現'], ['expect', 1, '沒按就不重送'], ['click'], ['expect', 2, '再按再送']],
  // 有進度就收起來並重新計時；停在別的百分比不是這條的事
  progress: [['run', 21000], ['btn', true], ['set', { pct: 5 }], ['btn', false, '有進度：鈕收起來'], ['run', 1000], ['set', { pct: 0 }], ['run', 15000], ['btn', false, '回到 0% 重新算'], ['run', 6000], ['btn', true, '回到 0% 又滿 20 秒'], ['expect', 0]],
  nonZero: [['set', { pct: 37 }], ['run', 60000], ['btn', false, '停在 37% 不算卡在 0%'], ['expect', 0]],
  // 沒在等（地圖已出、或頁面沒接 sceneWait）不計時；眼關掉鈕跟著收
  idle: [['set', { wait: false }], ['run', 60000], ['btn', false, '沒在等：沒有鈕'], ['expect', 0]],
  closes: [['run', 21000], ['btn', true], ['close'], ['btn', false, '關眼：鈕收起來'], ['expect', 0]],
  // 分頁隱藏時關眼：畫面幀都停了，鈕要靠關眼那一刻自己收，不能等下一幀
  closesHidden: [['run', 21000], ['btn', true], ['hide', true], ['close'], ['btn', false, '隱藏中關眼：鈕也收起來'], ['expect', 0]],
  // 分頁隱藏的時間不算（隱藏時畫面不跑，回來重新算）
  hidden: [['run', 10000], ['hide', true], ['run', 30000], ['hide', false], ['run', 15000], ['btn', false, '隱藏的 30 秒不算'], ['run', 6000], ['btn', true, '回來後滿 20 秒才出現'], ['expect', 0]],
};
for (const [name, steps] of Object.entries(STUCK_CASES)) void test(`卡在 0% ${name}：滿 20 秒出現重試鈕、不自動重送`, { timeout: 120000 }, () => stuckCase(steps));

const eyeMutant = (from, to) => () => swap('odin-eye.js', from, to); // 跑到才取錨點
// 被改函式（setStuck、stuckWatch、holdShatter 的呼叫、pause 的歸零、waitBar 的收鈕）每個判斷／比較／敘述各一個；每個變異指定會紅的情境。
const STUCK_MUTANTS = {
  autoRetry: [eyeMutant('if (!stuck && t - stuckAt >= STUCK_MS) setStuck(true);', 'if (!stuck && t - stuckAt >= STUCK_MS) { setStuck(true); safe(options.sceneRetry); }'), 'once'], // 舊行為：自己重送
  autoRetryOnShow: [eyeMutant("retry.hidden = !on; if (on)", "retry.hidden = !on; if (on) safe(options.sceneRetry); if (on)"), 'once'],
  progressKeepsClock: [eyeMutant('if (pct !== 0) { stuckAt = null; setStuck(false); return; }', 'if (pct < 0) { stuckAt = null; setStuck(false); return; }'), 'nonZero'],
  progressNoReset: [eyeMutant('if (pct !== 0) { stuckAt = null; setStuck(false); return; }', 'if (pct !== 0) { setStuck(false); return; }'), 'progress'],
  progressKeepsButton: [eyeMutant('if (pct !== 0) { stuckAt = null; setStuck(false); return; }', 'if (pct !== 0) { stuckAt = null; return; }'), 'progress'],
  clockRestartsEachFrame: [eyeMutant('stuckAt ??= t;', 'stuckAt = t;'), 'once'],
  compareFlipped: [eyeMutant('t - stuckAt >= STUCK_MS) setStuck(true)', 't - stuckAt <= STUCK_MS) setStuck(true)'), 'once'],
  tooSoon: [eyeMutant('const STUCK_MS = 20000;', 'const STUCK_MS = 2000;'), 'once'],
  tooLate: [eyeMutant('const STUCK_MS = 20000;', 'const STUCK_MS = 200000;'), 'once'],
  clickNotTold: [eyeMutant("setStuck(false); stuckAt = null; safe(options.sceneRetry); });", "setStuck(false); stuckAt = null; });"), 'click'],
  clickNoClock: [eyeMutant("setStuck(false); stuckAt = null; safe(options.sceneRetry); });", "setStuck(false); safe(options.sceneRetry); });"), 'click'],
  clickKeepsButton: [eyeMutant("setStuck(false); stuckAt = null; safe(options.sceneRetry); });", "stuckAt = null; safe(options.sceneRetry); });"), 'click'],
  buttonNeverHidden: [eyeMutant('retry.hidden = !on;', 'retry.hidden = false;'), 'progress'],
  watchNotCalled: [eyeMutant('stuckWatch(t, st.waitPct);', ''), 'once'],
  idleCounts: [eyeMutant('stuckWatch(t, st.waitPct);', 'stuckWatch(t, Math.max(0, st.waitPct));'), 'idle'], // 沒在等（-1）也當成 0%
  closeKeepsButton: [eyeMutant('if (pct < 0) setStuck(false);', ''), 'closesHidden'],
  hiddenCounts: [eyeMutant('st.sightAt = null; st.hold = null; stuckAt = null;', 'st.sightAt = null; st.hold = null;'), 'hidden'],
};
void test('變異（規則 2，眼）必須紅', { timeout: 900000 }, async () => {
  for (const [name, [sources, scenario]] of Object.entries(STUCK_MUTANTS)) await assert.rejects(() => stuckCase(STUCK_CASES[scenario], sources()), red(name));
});

// ── 規則 2：頁面接線（真 index.html＋真 app.js＋真眼＋真舞台模組；視野連線換成只記錄呼叫的替身）──────────
// 沒有狀態推送的頁面上，眼記住開啟→視野開了一個永遠等不到 base 的 session→等待畫面停在 0%。滿 20 秒後頁面：視野意圖**原封不動**（不關再開），出現「重試」鈕；
// 玩家按下才關掉再重開視野意圖（跟玩家手動關眼再開走同一條路：setWanted(false)→setWanted(true)），並記一筆 ODIN_SIGHT/map_wait_retry。
const LANE_DOUBLE = `export function createOdinSightLink({ rbl }) { let feed = null; const calls = globalThis.__lane = [];
  return { setWanted(on) { calls.push(on); feed?.close(); feed = on ? rbl() : null; }, state() {}, frame() { return false; }, streamClosed() {}, tick() {}, view() {}, accepting: () => false, isOpen: () => false, diagnostics: () => null, stateDiagnostics: () => null }; }`;
async function stuckPage(sources = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await serve(context, { sources: { '/odin-sight-link.mjs': LANE_DOUBLE, '/ro/client/rbl/scope.json': JSON.stringify({ scope: { maps: [] } }), ...sources } });
    await context.addInitScript(([key, value]) => { try { localStorage.setItem(key, value); } catch { /* about:blank */ } }, [STORED, '1']);
    // 遙測要登入後才上傳（player-web-observability.js eligible）：在頁面的記錄入口（playerWebObservability.record）旁聽它被叫了什麼，照樣轉給真的。
    await context.addInitScript(() => { globalThis.__rum = []; let real; Object.defineProperty(globalThis, 'playerWebObservability', { configurable: true, get: () => real && Object.freeze({ record(domain, metric, value, unit, context) { globalThis.__rum.push({ domain, metric, value, unit, context }); return real.record(domain, metric, value, unit, context); } }), set(value) { real = value; } }); });
    const page = await context.newPage();
    await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000); // 暫停：時間只由測試推進（不暫停的話真實經過的毫秒也會算進去，負載下提早觸發）
    await page.goto('http://localhost/', { waitUntil: 'load' });
    // 遊戲畫面與掛機分頁排出來（LOG 有尺寸，眼才開始畫）；不登入，所以沒有狀態推送。
    await page.evaluate(() => { document.querySelector('#game').classList.remove('hidden'); document.querySelector('[data-tab="hunt"]').click(); });
    const until = async (what, done) => { for (let i = 0; i < 300; i++) { await page.clock.runFor(50); if (await page.evaluate(done)) return; } assert.fail(`等不到：${what}`); };
    await until('視野替身收到開啟、眼開著', () => globalThis.__lane?.length === 1 && document.querySelector('#log').closest('.combat-window').dataset.odinEye === 'open');
    // 等待從「等待畫面出現」那一幀起算；每 50 ms 看一次，記下第一次看到時的（手動時鐘）時間，之後的快轉都從這個點量（機器忙時前面的輪詢可能跑很多輪，不能用固定秒數）。
    let waitSeen = null;
    for (let i = 0; i < 300 && waitSeen === null; i++) {
      await page.clock.runFor(50);
      if (await page.evaluate(() => document.querySelector('#odinEyeToggle').classList.contains('is-waiting'))) waitSeen = await page.evaluate(() => Date.now());
    }
    assert.notEqual(waitSeen, null, '等不到：等待畫面在 0%');
    const sinceWait = async ms => { const now = await page.evaluate(() => Date.now()); if (waitSeen + ms > now) await page.clock.fastForward(waitSeen + ms - now); await page.clock.runFor(100); };
    const shown = () => page.evaluate(() => { const b = document.querySelector('.odin-eye-retry'); return Boolean(b) && !b.hidden; });
    await sinceWait(19000);
    assert.equal(await shown(), false, '0% 還不到 20 秒：沒有重試鈕');
    await sinceWait(21500);
    assert.equal(await shown(), true, '0% 滿 20 秒：出現重試鈕');
    await sinceWait(141500);
    assert.deepEqual(await page.evaluate(() => globalThis.__lane), [true], '等再久頁面都不動視野意圖（V4：不自動重送）');
    assert.deepEqual((await page.evaluate(() => globalThis.__rum)).filter(row => row.domain === 'ODIN_SIGHT'), [], '沒按之前不記重試');
    await page.evaluate(() => document.querySelector('.odin-eye-retry').click()); await page.clock.runFor(100);
    assert.deepEqual(await page.evaluate(() => globalThis.__lane), [true, false, true], '玩家按下重試：視野意圖關掉再開一次');
    const rows = (await page.evaluate(() => globalThis.__rum)).filter(row => row.domain === 'ODIN_SIGHT');
    assert.deepEqual(rows.map(row => [row.metric, row.value, row.unit]), [['map_wait_retry', 1, 'count']], '記一筆 ODIN_SIGHT/map_wait_retry');
    return rows[0];
  } finally { await context.close(); }
}
void test('接線：真頁面卡在 0% 滿 20 秒只出現重試鈕，玩家按下視野意圖才關再開一次並記 ODIN_SIGHT/map_wait_retry；伺服器收這個事件', { timeout: 180000 }, async () => {
  await observatoryTakes(await stuckPage(), await import('../ops/ro-stack/web-experience/player-web-observatory.mjs'));
});
async function observatoryTakes(row, { createPlayerWebObservatory }) {
  const result = createPlayerWebObservatory({}).ingest({ ...row, kind: 'WEB_OBSERVABILITY', timestamp: Date.now(), sessionId: 's1', correlationId: 'c1', route: '/', visibility: 'visible' });
  assert.equal(result.ok, true, `觀測站收下頁面送的這一筆：${result.error}`);
}
const RETRY_WIRING = '  sceneRetry: () => { globalThis.playerWebObservability?.record(\'ODIN_SIGHT\', \'map_wait_retry\', 1, \'count\', { link: odinSightLink !== null, loading: odinRblStage?.loading?.() === true }); odinSightIntent(false); odinSightIntent(true); },\n';
void test('變異（規則 2，頁面接線）必須紅', { timeout: 600000 }, async () => {
  const wiring = (from, to) => swap('app.js', RETRY_WIRING, RETRY_WIRING.replace(from, to));
  for (const [name, sources] of Object.entries({
    notWired: swap('app.js', RETRY_WIRING, ''),
    notRecorded: wiring(/globalThis\.playerWebObservability\?\.record\([^;]*; /, ''),
    offOnly: wiring(' odinSightIntent(true);', ''),
    onOnly: wiring(' odinSightIntent(false);', ''), // 視野已存在時 setWanted(true) 不會重建 session
    onThenOff: wiring('odinSightIntent(false); odinSightIntent(true);', 'odinSightIntent(true); odinSightIntent(false);'),
    // 舊行為：眼一卡住頁面就自己重送（這次改成只有玩家按才送）
    autoOnStuck: swap('odin-eye.js', 'if (!stuck && t - stuckAt >= STUCK_MS) setStuck(true);', 'if (!stuck && t - stuckAt >= STUCK_MS) { setStuck(true); safe(options.sceneRetry); }'),
  })) await assert.rejects(() => stuckPage(sources), red(name));
  // 伺服器白名單沒有這個事件名：頁面送了也被丟掉。
  const file = '../ops/ro-stack/web-experience/player-web-observatory.mjs', source = readFileSync(join(import.meta.dirname, file), 'utf8');
  assert.equal(source.split(" 'map_wait_retry',").length, 2, 'mutation anchor (observatory)');
  assert.ok(!/^s*imports/m.test(source), '觀測站沒有 import（data: 載入不必改寫路徑）');
  const dropped = await import(`data:text/javascript;base64,${Buffer.from(source.replace(" 'map_wait_retry',", '')).toString('base64')}`);
  await assert.rejects(async () => observatoryTakes(await stuckPage(), dropped), red('serverDropsMetric'));
});
