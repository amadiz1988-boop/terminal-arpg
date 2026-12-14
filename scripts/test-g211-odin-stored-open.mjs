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

// ── 規則 2：卡在 0% 的保險（真 odin-eye.js，手動時鐘）──────────────────────────
function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  // 頁面（app.js）的三個接點由測試扮演：sceneWait＝還在等第一幀、loadPercent＝載圖進度、sceneStuck＝保險叫頁面重試。
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<link rel="stylesheet" href="/${file}">`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script>
window.wait = true; window.pct = 0; window.stuck = 0;
window.eye = window.roOdinEye.mount({ storage: null, legacyScene: () => ({ active: () => false, loadPercent: () => window.pct }), sceneWait: () => window.wait, sceneStuck: () => { window.stuck++; },
  scenePercent: window.SHARE ? () => window.share : undefined }); // web-perf-bisect r9: the page's share (app.js scenePercent) where a case gives one
window.hide = on => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (on ? 'hidden' : 'visible') }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); document.dispatchEvent(new Event('visibilitychange')); };
</script></body></html>`;
}
// steps：[動作, 參數]…；'run' 推時鐘（毫秒）、'set' 改頁面狀態、'hide' 分頁隱藏／回來、'expect' 核對到目前為止叫頁面重試了幾次。
async function stuckCase(steps, sources = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await serve(context, { root: eyePage(), sources });
    const page = await context.newPage();
    if (steps.share) await page.addInitScript(() => { window.SHARE = true; window.share = 0; });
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
      else assert.equal(await page.evaluate(() => window.stuck), value, note);
    }
  } finally { await context.close(); }
}
const STUCK_CASES = {
  // 20 秒整才動、只動一次
  once: [['run', 19800], ['expect', 0, '0% 還不到 20 秒：不重試'], ['run', 300], ['expect', 1, '0% 滿 20 秒：重試一次'], ['run', 60000], ['expect', 1, '同一次等待只重試一次']],
  // 有進度就重新計時；停在別的百分比不是這條保險的事
  progress: [['run', 15000], ['set', { pct: 5 }], ['run', 1000], ['set', { pct: 0 }], ['run', 15000], ['expect', 0, '中途有進度：從回到 0% 那刻重新算'], ['run', 6000], ['expect', 1, '回到 0% 又滿 20 秒'],],
  nonZero: [['set', { pct: 37 }], ['run', 60000], ['expect', 0, '停在 37% 不算卡在 0%']],
  // 沒在等（地圖已出、或頁面沒接 sceneWait）不計時；等待結束後的下一次等待可以再重試一次
  idle: [['set', { wait: false }], ['run', 60000], ['expect', 0, '沒在等：不重試']],
  rearm: [['run', 21000], ['expect', 1, '第一次等待重試一次'], ['set', { wait: false }], ['run', 1000], ['set', { wait: true }], ['run', 19000], ['expect', 1, '新的等待重新算 20 秒'], ['run', 2000], ['expect', 2, '新的等待可以再重試一次']],
  // 分頁隱藏的時間不算（隱藏時畫面不跑，回來重新算）
  hidden: [['run', 10000], ['hide', true], ['run', 30000], ['hide', false], ['run', 15000], ['expect', 0, '隱藏的 30 秒不算'], ['run', 6000], ['expect', 1, '回來後滿 20 秒才重試']],
};
for (const [name, steps] of Object.entries(STUCK_CASES)) void test(`保險 ${name}：等待畫面停在 0% 滿 20 秒重試一次`, { timeout: 120000 }, () => stuckCase(steps));

const eyeMutant = (from, to) => () => swap('odin-eye.js', from, to); // 跑到才取錨點
// 被改函式（stuckWatch、holdShatter 的呼叫、pause 的歸零）每個判斷／比較／敘述各一個；每個變異指定會紅的情境。
const STUCK_MUTANTS = {
  progressKeepsClock: [eyeMutant('if (pct !== 0) { stuckAt = null;', 'if (pct < 0) { stuckAt = null;'), 'nonZero'], // 有進度也照算
  progressNoReset: [eyeMutant('if (pct !== 0) { stuckAt = null;', 'if (pct !== 0) {'), 'progress'], // 進度不歸零時鐘
  neverRearmed: [eyeMutant(' if (pct < 0) stuckRetried = false;', ''), 'rearm'],
  rearmedByProgress: [eyeMutant(' if (pct < 0) stuckRetried = false;', ' stuckRetried = false;'), 'progressTwice'], // 有進度就重新武裝：同一次等待會重試第二次
  clockRestartsEachFrame: [eyeMutant('stuckAt ??= t;', 'stuckAt = t;'), 'once'],
  retriesForever: [eyeMutant('if (stuckRetried || t - stuckAt < STUCK_MS) return;', 'if (t - stuckAt < STUCK_MS) return;'), 'once'],
  compareFlipped: [eyeMutant('t - stuckAt < STUCK_MS) return;', 't - stuckAt > STUCK_MS) return;'), 'once'],
  tooSoon: [eyeMutant('const STUCK_MS = 20000;', 'const STUCK_MS = 2000;'), 'once'],
  tooLate: [eyeMutant('const STUCK_MS = 20000;', 'const STUCK_MS = 200000;'), 'once'],
  notMarked: [eyeMutant('stuckRetried = true; safe(options.sceneStuck);', 'safe(options.sceneStuck);'), 'once'],
  pageNotTold: [eyeMutant('stuckRetried = true; safe(options.sceneStuck);', 'stuckRetried = true;'), 'once'],
  watchNotCalled: [eyeMutant('stuckWatch(t, st.waitPct);', ''), 'once'],
  idleCounts: [eyeMutant('stuckWatch(t, st.waitPct);', 'stuckWatch(t, Math.max(0, st.waitPct));'), 'idle'], // 沒在等（-1）也當成 0%
  hiddenCounts: [eyeMutant('st.sightAt = null; st.hold = null; stuckAt = null;', 'st.sightAt = null; st.hold = null;'), 'hidden'],
};
// 同一次等待裡進度來回兩次：仍只重試一次（rearmedByProgress 專用）
// r9（使用者 12/10）：loading 頁的讀條＝頁面的份額（app.js scenePercent：預載真實位元組＋Legacy 進度，同 paintTravelHold）；頁面給了就用它，沒給照舊讀 Legacy 的 loadPercent。
STUCK_CASES.share = Object.assign([['set', { share: 37 }], ['run', 60000], ['expect', 0, '頁面份額 37%（Legacy 仍 0%）：讀條用份額，不算卡在 0%']], { share: true });
void test('r9 讀條：頁面給了份額（scenePercent）就用份額', { timeout: 120000 }, () => stuckCase(STUCK_CASES.share));
STUCK_MUTANTS.shareIgnored = [eyeMutant('(options.scenePercent ? options.scenePercent() : options.legacyScene', '(false ? options.scenePercent() : options.legacyScene'), 'share'];
STUCK_MUTANTS.noFallback = [eyeMutant('(options.scenePercent ? options.scenePercent() : options.legacyScene?.()?.loadPercent?.())', '(options.scenePercent ? options.scenePercent() : 0)'), 'nonZero'];
STUCK_CASES.progressTwice = [['run', 21000], ['expect', 1, '重試一次'], ['set', { pct: 5 }], ['run', 1000], ['set', { pct: 0 }], ['run', 30000], ['expect', 1, '同一次等待有進度又回 0%：不再重試']];
void test('保險 progressTwice：同一次等待有進度又回 0% 不再重試', { timeout: 120000 }, () => stuckCase(STUCK_CASES.progressTwice));
void test('變異（規則 2，眼）必須紅', { timeout: 900000 }, async () => {
  for (const [name, [sources, scenario]] of Object.entries(STUCK_MUTANTS)) await assert.rejects(() => stuckCase(STUCK_CASES[scenario], sources()), red(name));
});

// ── 規則 2：頁面接線（真 index.html＋真 app.js＋真眼＋真舞台模組；視野連線換成只記錄呼叫的替身）──────────
// 沒有狀態推送的頁面上，眼記住開啟→視野開了一個永遠等不到 base 的 session→等待畫面停在 0%。滿 20 秒後頁面要：
//   關掉再重開視野意圖（跟玩家手動關眼再開走同一條路：setWanted(false)→setWanted(true)），並記一筆 ODIN_SIGHT/map_wait_retry。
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
    await until('等待畫面在 0%', () => document.querySelector('#odinEyeToggle').classList.contains('is-waiting'));
    await page.clock.fastForward(19000); await page.clock.runFor(100);
    assert.deepEqual(await page.evaluate(() => globalThis.__lane), [true], '0% 還不到 20 秒：頁面不動視野');
    await page.clock.fastForward(1500); await page.clock.runFor(100);
    assert.deepEqual(await page.evaluate(() => globalThis.__lane), [true, false, true], '0% 滿 20 秒：視野意圖關掉再開一次');
    const rows = (await page.evaluate(() => globalThis.__rum)).filter(row => row.domain === 'ODIN_SIGHT');
    assert.deepEqual(rows.map(row => [row.metric, row.value, row.unit]), [['map_wait_retry', 1, 'count']], '記一筆 ODIN_SIGHT/map_wait_retry');
    return rows[0];
  } finally { await context.close(); }
}
void test('保險接線：真頁面卡在 0% 滿 20 秒，視野意圖關再開一次並記 ODIN_SIGHT/map_wait_retry；伺服器收這個事件', { timeout: 180000 }, async () => {
  await observatoryTakes(await stuckPage(), await import('../ops/ro-stack/web-experience/player-web-observatory.mjs'));
});
async function observatoryTakes(row, { createPlayerWebObservatory }) {
  const result = createPlayerWebObservatory({}).ingest({ ...row, kind: 'WEB_OBSERVABILITY', timestamp: Date.now(), sessionId: 's1', correlationId: 'c1', route: '/', visibility: 'visible' });
  assert.equal(result.ok, true, `觀測站收下頁面送的這一筆：${result.error}`);
}
const STUCK_WIRING = '  sceneStuck: () => { globalThis.playerWebObservability?.record(\'ODIN_SIGHT\', \'map_wait_retry\', 1, \'count\', { link: odinSightLink !== null, loading: odinRblStage?.loading?.() === true }); odinSightIntent(false); odinSightIntent(true); },\n';
void test('變異（規則 2，頁面接線）必須紅', { timeout: 600000 }, async () => {
  const wiring = (from, to) => swap('app.js', STUCK_WIRING, STUCK_WIRING.replace(from, to));
  for (const [name, sources] of Object.entries({
    notWired: swap('app.js', STUCK_WIRING, ''),
    notRecorded: wiring(/globalThis\.playerWebObservability\?\.record\([^;]*; /, ''),
    offOnly: wiring(' odinSightIntent(true);', ''),
    onOnly: wiring(' odinSightIntent(false);', ''), // 視野已存在時 setWanted(true) 不會重建 session
    onThenOff: wiring('odinSightIntent(false); odinSightIntent(true);', 'odinSightIntent(true); odinSightIntent(false);'),
  })) await assert.rejects(() => stuckPage(sources), red(name));
  // 伺服器白名單沒有這個事件名：頁面送了也被丟掉。
  const file = '../ops/ro-stack/web-experience/player-web-observatory.mjs', source = readFileSync(join(import.meta.dirname, file), 'utf8');
  assert.equal(source.split(" 'map_wait_retry',").length, 2, 'mutation anchor (observatory)');
  assert.ok(!/^s*imports/m.test(source), '觀測站沒有 import（data: 載入不必改寫路徑）');
  const dropped = await import(`data:text/javascript;base64,${Buffer.from(source.replace(" 'map_wait_retry',", '')).toString('base64')}`);
  await assert.rejects(async () => observatoryTakes(await stuckPage(), dropped), red('serverDropsMetric'));
});
