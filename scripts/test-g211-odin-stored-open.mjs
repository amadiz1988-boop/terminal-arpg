// G8L-211 map-stuck（使用者 12/06 08:28 實機：殺掉 App 重開、奧丁之眼記得是開的，進掛機分頁停在載入圖＋「地圖準備中 0%」，手動關再開就好）。
// 規則（出處：工作單 g211-map-stuck；原廠對照見 REPORT）：
//   1. 眼記住開啟的頁面一載入就要開始接視野（去要 odin-sight-link.mjs），跟手動按下去走同一條路；記住關著的頁面不要（沒開過眼不多載東西）。
//      原廠是模組全部定義完才開始跑（roBrowserLegacy src/Engine/GameEngine.js:91-145 init 在 require 完成後）；app.js 是一支由上往下執行的腳本，
//      掛載（roOdinEye.mount）在中段，記住開啟時會當場呼叫 odinSightIntent，它碰到的變數都得在那之前就能用。
//   2. 卡住的等待（統推掃尾 V4，中控 12/15 裁定、使用者 R3 改版；原本是 12/06 的「滿 20 秒自動關再開視野意圖」）：頁面**不自己重送任何東西、也沒有任何按鈕**。
//      等待畫面直接寫視野連線的真實狀態（連線中 → 重新連線中（第 N 次））；連線退避重連用盡 → 本次等待結束、眼收起、按鈕「維護中」（按了只跳短提示、不送任何東西）、
//      記一筆 ODIN_SIGHT/map_wait_retry（語意：重試用盡）；全服維護開關（心跳 eyeMaint）開著時所有人的眼都是維護中；連線恢復或開關關掉就自動回正常。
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

// ── 規則 2：等待狀態與維護中（真 odin-eye.js，手動時鐘）──────────────────────────
function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  // 頁面（app.js）的接點由測試扮演：sceneWait＝還在等第一幀、sceneStatus＝視野連線的真實狀態、maintenance＝維護中、onIntent＝眼對頁面說「要開／要關」。
  // fillText 旁聽：等待畫面的字是畫在 canvas 上的，看畫出了什麼字。
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<link rel="stylesheet" href="/${file}">`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script>
window.texts = []; const ft = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...rest) { window.texts.push(String(t)); return ft.call(this, t, ...rest); };
window.wait = true; window.pct = 0; window.linkStatus = null; window.maint = location.hash === '#maint'; window.intents = []; window.writes = [];
window.eye = window.roOdinEye.mount({ storage: location.hash === '#maint' ? { getItem: () => '2', setItem: (k, v) => window.writes.push(v), removeItem() {} } : null, legacyScene: () => ({ active: () => false, loadPercent: () => window.pct }),
  sceneWait: () => window.wait, sceneStatus: () => window.linkStatus, maintenance: () => window.maint, onIntent: on => window.intents.push(on),
  scenePercent: window.SHARE ? () => window.share : undefined }); // web-perf-bisect r9: the page's share (app.js scenePercent) where a case gives one
window.setMaint = on => { window.maint = on; window.eye.maintenanceChanged(); };
</script></body></html>`;
}
// steps：'run' 推時鐘（毫秒）、'set' 改頁面狀態、'status' 把等待狀態設成某句並核對畫出的字、'maint' 開關維護、'press' 玩家按眼鈕、
// 'expect' 核對眼的狀態（open／intents／hint／class）、'shot' 存 390 寬截圖（EYE_STUCK_SHOTS=<dir>）、'pct' 核對讀條畫出的百分比。
async function stuckCase(steps, sources = {}, hash = '') {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await serve(context, { root: eyePage(), sources });
    const page = await context.newPage();
    const sent = []; // 頁面主動發的請求（樣式附屬的圖不算）：這條規則下，等再久也不該有任何一筆
    page.on('request', request => { if (['fetch', 'xhr', 'eventsource'].includes(request.resourceType())) sent.push(new URL(request.url()).pathname); });
    if (steps.share) await page.addInitScript(() => { window.SHARE = true; window.share = 0; });
    await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000); // 暫停：時間只由測試推進
    await page.goto(`http://localhost/${hash}`, { waitUntil: 'load' });
    if (!hash) await page.evaluate(() => window.eye.open(true));
    const frames = () => page.clock.runFor(50);
    await frames();
    const label = () => page.evaluate(() => [...window.texts].reverse().find(t => /連線|地圖準備中/.test(t)) ?? null);
    const info = () => page.evaluate(() => { const b = document.querySelector('#odinEyeToggle'), h = document.querySelector('.odin-eye-hint'); return { open: window.eye.state().open, intents: window.intents.slice(), writes: window.writes.slice(), maint: b.classList.contains('is-maintenance'), hint: h && !h.hidden ? h.textContent : null, retry: document.querySelectorAll('button.odin-eye-retry, .odin-eye-retry').length, waiting: b.classList.contains('is-waiting') }; });
    for (const [action, value, note] of steps) {
      if (action === 'run') { await page.clock.fastForward(value - 100); await page.clock.runFor(100); }
      else if (action === 'set') { await page.evaluate(state => Object.assign(window, state), value); await page.evaluate(() => { window.texts.length = 0; }); await frames(); }
      else if (action === 'status') { await page.evaluate(text => { window.linkStatus = text; window.texts.length = 0; }, value); await page.clock.runFor(400); if (process.env.EYE_DEBUG) console.log(JSON.stringify(await page.evaluate(() => ({ s: window.eye.state(), n: window.texts.length, t: [...new Set(window.texts)].filter(x => x.length > 1) })))); assert.equal(await label(), value ?? '地圖準備中', note); }
      else if (action === 'maint') { await page.evaluate(on => window.setMaint(on), value); await page.clock.runFor(2000); }
      else if (action === 'press') { await page.evaluate(() => document.querySelector('#odinEyeToggle').click()); await page.clock.runFor(600); }
      else if (action === 'open') { await page.evaluate(() => window.eye.open(true)); await frames(); } // 不經按鈕直接要開（進城鎖全開 lockFull 走的就是這條）
      else if (action === 'shot') { if (process.env.EYE_STUCK_SHOTS) await page.screenshot({ path: join(process.env.EYE_STUCK_SHOTS, value) }); }
      else if (action === 'expect') { const got = await info(); for (const [key, want] of Object.entries(value)) assert.deepEqual(got[key], want, `${note}（${key}）`); }
      else if (action === 'pct') { await page.evaluate(() => { window.texts.length = 0; }); await page.clock.runFor(400); assert.equal(await page.evaluate(() => [...window.texts].reverse().find(t => /^\d+%$/.test(t)) ?? null), value, note); }
      else if (action === 'nolabel') { await page.evaluate(() => { window.texts.length = 0; }); await page.clock.runFor(500); assert.ok(!/連線/.test((await label()) ?? ''), note); }
    }
    assert.deepEqual(sent, [], '等待期間頁面自己沒發任何請求');
  } finally { await context.close(); }
}
const STUCK_CASES = {
  // 狀態依序：連線中 → 重新連線中（第 1 次）→（第 2 次）→ 恢復後狀態消失；全程沒有鈕、等再久也不自己重送（intents 只有玩家按的那一次）
  // 等待字要等「按下後 8 秒的先不裂」（HOLD_MAX_MS）過了才露出，所以先推 9 秒
  statuses: [['run', 9000], ['status', '連線中', '連線中'], ['shot', 'eye-connecting-390x844.png'], ['status', '重新連線中（第 1 次）', '第 1 次'], ['status', '重新連線中（第 2 次）', '第 2 次'],
    ['shot', 'eye-retrying-390x844.png'], ['expect', { retry: 0, intents: [true], maint: false }, '沒有重試鈕、只有開眼那一次意圖'],
    ['run', 120000], ['expect', { retry: 0, intents: [true] }, '等再久也沒有鈕、頁面不自己重送'],
    ['status', null, '連線好了、沒有狀態字：回到地圖準備中'], ['set', { wait: false }], ['nolabel', null, '恢復後（不在等了）狀態消失'], ['expect', { waiting: false, retry: 0 }]],
  // 維護中：連線用盡（頁面把 maintenance 設真）→ 眼收起；按下只跳提示，不開、不送意圖；提示自己收；恢復後按了正常開
  maintenance: [['run', 9000], ['status', '重新連線中（第 2 次）', '重新連線中（第 2 次）'], ['maint', true], ['expect', { open: false, maint: true }, '維護中：眼收起、鈕變維護中'],
    ['press', null], ['press', null], ['press', null], ['open'], ['expect', { open: false, hint: '奧丁之眼維護中', intents: [true, false] }, '按幾次、直接要開都沒開、沒有新的開眼意圖'],
    ['shot', 'eye-maintenance-390x844.png'], ['run', 3000], ['expect', { hint: null }, '提示自己收掉'],
    ['maint', false], ['expect', { maint: false }, '恢復：鈕回正常'], ['press', null], ['expect', { open: true, intents: [true, false, true] }, '恢復後玩家按了才開']],
  // 一載入維護就開著（眼記住開啟）：不開、不送意圖
  boot: [['expect', { open: false, intents: [], maint: true }, '維護中載入：記住開啟也不開、不送意圖'], ['press', null], ['expect', { open: false, intents: [], hint: '奧丁之眼維護中' }], ['maint', false], ['expect', { maint: false }], ['press', null], ['expect', { open: true, writes: ['1'] }, '維護結束後玩家按了：開的是半開（記住的全開沒有被維護中偷偷套用）']],
};
for (const [name, steps] of Object.entries(STUCK_CASES)) void test(`等待與維護 ${name}`, { timeout: 120000 }, () => stuckCase(name === 'boot' ? steps : steps, {}, name === 'boot' ? '#maint' : ''));

const eyeMutant = (from, to) => () => swap('odin-eye.js', from, to); // 跑到才取錨點
// 被改的每個判斷各一個；每個變異指定會紅的情境。
const STUCK_MUTANTS = {
  statusIgnored: [eyeMutant("safe(options.sceneStatus) || '地圖準備中'", "'地圖準備中'"), 'statuses'],
  openIgnoresMaint: [eyeMutant('if (st.destroyed || st.opened || maintenance()) return;', 'if (st.destroyed || st.opened) return;'), 'maintenance'],
  pressNoHint: [eyeMutant('if (maintenance()) { showHint(MAINT_TEXT); return; }', 'if (maintenance()) return;'), 'maintenance'],
  hintNeverHides: [eyeMutant('if (st.hint) st.hint.hidden = true; }, HINT_MS)', 'void 0; }, HINT_MS)'), 'maintenance'],
  changedKeepsOpen: [eyeMutant('if (maintenance() && (st.opened || st.wanted))', 'if (false)'), 'maintenance'],
  buttonNotMarked: [eyeMutant("button.classList.toggle('is-maintenance', maint);", ''), 'maintenance'],
  restoreIgnoresMaint: [eyeMutant('if (st.destroyed || level === 0 || maintenance()) return;', 'if (st.destroyed || level === 0) return;'), 'boot'],
  maintNeverClears: [eyeMutant("const maintenance = () => safe(options.maintenance) === true;", "const maintenance = () => safe(options.maintenance) === true || st.hint !== null;"), 'maintenance'],
};
// r9（使用者 12/10）：loading 頁的讀條＝頁面的份額（app.js scenePercent：預載真實位元組＋Legacy 進度，同 paintTravelHold）；頁面給了就用它，沒給照舊讀 Legacy 的 loadPercent。
// 合併註記（G8L-211 r41→main）：來源原本用「卡 0% 重試次數」間接驗份額，main V4 拿掉了那條重試；改成直接核對等待畫面畫出的百分比。
STUCK_CASES.share = Object.assign([['run', 9000], ['set', { share: 37 }], ['pct', '37%', '頁面份額 37%（Legacy 仍 0%）：讀條用份額']], { share: true });
STUCK_CASES.legacyPct = [['run', 9000], ['set', { pct: 37 }], ['pct', '37%', '頁面沒給份額：照舊讀 Legacy 的 37%']];
void test('r9 讀條：頁面給了份額（scenePercent）就用份額', { timeout: 120000 }, () => stuckCase(STUCK_CASES.share));
void test('r9 讀條：頁面沒給份額就讀 Legacy 的 loadPercent', { timeout: 120000 }, () => stuckCase(STUCK_CASES.legacyPct));
STUCK_MUTANTS.shareIgnored = [eyeMutant('(options.scenePercent ? options.scenePercent() : options.legacyScene', '(false ? options.scenePercent() : options.legacyScene'), 'share'];
STUCK_MUTANTS.noFallback = [eyeMutant('(options.scenePercent ? options.scenePercent() : options.legacyScene?.()?.loadPercent?.())', '(options.scenePercent ? options.scenePercent() : 0)'), 'legacyPct'];
void test('變異（規則 2，眼）必須紅', { timeout: 900000 }, async () => {
  for (const [name, [sources, scenario]] of Object.entries(STUCK_MUTANTS)) await assert.rejects(() => stuckCase(STUCK_CASES[scenario], sources(), scenario === 'boot' ? '#maint' : ''), red(name));
});

// ── 規則 2：頁面接線（真 index.html＋真 app.js＋真眼＋真舞台模組；視野連線換成只記錄呼叫的替身，由測試決定它的狀態）──────────
// 沒有狀態推送的頁面上，眼記住開啟→視野開了一個永遠等不到 base 的 session→等待畫面。頁面：視野意圖**原封不動**（等再久都不關再開）、沒有任何按鈕、等待字是連線的真實狀態；
// 連線用盡（替身呼叫 gaveUp／brokenChanged）→ 眼收起、鈕維護中、記一筆 ODIN_SIGHT/map_wait_retry（觀測站收得下）；恢復後鈕回正常。
const LANE_DOUBLE = `export function createOdinSightLink({ rbl, gaveUp, brokenChanged }) { let feed = null, broken = false; const calls = globalThis.__lane = [];
  globalThis.__giveUp = () => { broken = true; gaveUp?.(); brokenChanged?.(true); }; globalThis.__recover = () => { broken = false; brokenChanged?.(false); };
  globalThis.__status = '連線中';
  return { setWanted(on) { calls.push(on); feed?.close(); feed = on ? rbl() : null; }, state() {}, frame() { return false; }, streamClosed() {}, tick() {}, view() {}, accepting: () => false, isOpen: () => false, diagnostics: () => null, stateDiagnostics: () => null,
    broken: () => broken, status: () => globalThis.__status }; }`;
async function stuckPage(sources = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await serve(context, { sources: { '/odin-sight-link.mjs': LANE_DOUBLE, '/ro/client/rbl/scope.json': JSON.stringify({ scope: { maps: [] } }), ...sources } });
    await context.addInitScript(([key, value]) => { try { localStorage.setItem(key, value); } catch { /* about:blank */ } }, [STORED, '1']);
    // 遙測要登入後才上傳（player-web-observability.js eligible）：在頁面的記錄入口旁聽它被叫了什麼，照樣轉給真的。
    await context.addInitScript(() => { globalThis.__rum = []; let real; Object.defineProperty(globalThis, 'playerWebObservability', { configurable: true, get: () => real && Object.freeze({ record(domain, metric, value, unit, context) { globalThis.__rum.push({ domain, metric, value, unit, context }); return real.record(domain, metric, value, unit, context); } }), set(value) { real = value; } }); });
    const page = await context.newPage();
    await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000);
    await page.goto('http://localhost/', { waitUntil: 'load' });
    await page.evaluate(() => { document.querySelector('#game').classList.remove('hidden'); document.querySelector('[data-tab="hunt"]').click(); });
    const until = async (what, done) => { for (let i = 0; i < 300; i++) { await page.clock.runFor(50); if (await page.evaluate(done)) return; } assert.fail(`等不到：${what}`); };
    await until('視野替身收到開啟、眼開著', () => globalThis.__lane?.length === 1 && document.querySelector('#log').closest('.combat-window').dataset.odinEye === 'open');
    await until('等待畫面', () => document.querySelector('#odinEyeToggle').classList.contains('is-waiting'));
    const btn = () => page.evaluate(() => ({ retry: document.querySelectorAll('.odin-eye-retry').length, maint: document.querySelector('#odinEyeToggle').classList.contains('is-maintenance'), open: document.querySelector('#log').closest('.combat-window').dataset.odinEye === 'open', hint: (() => { const h = document.querySelector('.odin-eye-hint'); return h && !h.hidden ? h.textContent : null; })() }));
    await page.clock.fastForward(150000); await page.clock.runFor(100);
    assert.deepEqual(await page.evaluate(() => globalThis.__lane), [true], '等再久頁面都不動視野意圖（V4：不自動重送）');
    assert.deepEqual((await btn()).retry, 0, '沒有任何重試鈕');
    assert.deepEqual((await page.evaluate(() => globalThis.__rum)).filter(row => row.domain === 'ODIN_SIGHT'), [], '連線沒用盡之前不記');
    await page.evaluate(() => globalThis.__giveUp()); await page.clock.runFor(2000);
    assert.deepEqual(await btn(), { retry: 0, maint: true, open: false, hint: null }, '重試用盡：本次等待結束、眼收起、鈕維護中');
    await page.evaluate(() => document.querySelector('#odinEyeToggle').click()); await page.clock.runFor(600);
    assert.equal((await btn()).hint, '奧丁之眼維護中', '按下只跳短提示');
    assert.deepEqual((await page.evaluate(() => globalThis.__lane)).filter(on => on === true), [true], '維護中按了也沒有新的開眼意圖');
    const rows = (await page.evaluate(() => globalThis.__rum)).filter(row => row.domain === 'ODIN_SIGHT');
    assert.deepEqual(rows.map(row => [row.metric, row.value, row.unit, row.context?.exhausted]), [['map_wait_retry', 1, 'count', true]], '用盡記一筆 ODIN_SIGHT/map_wait_retry');
    await page.evaluate(() => globalThis.__recover()); await page.clock.runFor(100);
    assert.equal((await btn()).maint, false, '連線恢復：鈕回正常');
    return rows[0];
  } finally { await context.close(); }
}
void test('接線：真頁面等待不自動重送、沒有鈕；連線用盡眼收起、維護中、按了只跳提示、記 ODIN_SIGHT/map_wait_retry；恢復回正常；伺服器收這個事件', { timeout: 180000 }, async () => {
  await observatoryTakes(await stuckPage(), await import('../ops/ro-stack/web-experience/player-web-observatory.mjs'));
});
async function observatoryTakes(row, { createPlayerWebObservatory }) {
  const result = createPlayerWebObservatory({}).ingest({ ...row, kind: 'WEB_OBSERVABILITY', timestamp: Date.now(), sessionId: 's1', correlationId: 'c1', route: '/', visibility: 'visible' });
  assert.equal(result.ok, true, `觀測站收下頁面送的這一筆：${result.error}`);
}
void test('變異（規則 2，頁面接線）必須紅', { timeout: 600000 }, async () => {
  const GAVE = "      gaveUp: () => globalThis.playerWebObservability?.record('ODIN_SIGHT', 'map_wait_retry', 1, 'count', { exhausted: true, loading: odinRblStage?.loading?.() === true }),\n";
  for (const [name, sources] of Object.entries({
    gaveUpNotWired: swap('app.js', GAVE, ''),
    gaveUpNotRecorded: swap('app.js', GAVE, "      gaveUp: () => {},\n"),
    brokenNotWired: swap('app.js', '      brokenChanged: () => odinDamageView?.maintenanceChanged?.(),\n', ''),
    maintenanceNotWired: swap('app.js', '  maintenance: () => odinEyeMaintFlag || odinSightLink?.broken() === true,\n', ''),
    brokenIgnored: swap('app.js', 'odinEyeMaintFlag || odinSightLink?.broken() === true', 'odinEyeMaintFlag'),
    // 舊行為：眼一等久頁面就自己重送
    autoResend: swap('app.js', "  sceneStatus: () => (odinSightWanted ? (odinSightLink?.status() ?? '連線中') : null),", "  sceneStatus: () => { if (odinSightWanted) { odinSightIntent(false); odinSightIntent(true); } return null; },"),
  })) await assert.rejects(() => stuckPage(sources), red(name));
  // 伺服器白名單沒有這個事件名：頁面送了也被丟掉。
  const file = '../ops/ro-stack/web-experience/player-web-observatory.mjs', source = readFileSync(join(import.meta.dirname, file), 'utf8');
  assert.equal(source.split(" 'map_wait_retry',").length, 2, 'mutation anchor (observatory)');
  assert.ok(!/^s*imports/m.test(source), '觀測站沒有 import（data: 載入不必改寫路徑）');
  const dropped = await import(`data:text/javascript;base64,${Buffer.from(source.replace(" 'map_wait_retry',", '')).toString('base64')}`);
  await assert.rejects(async () => observatoryTakes(await stuckPage(), dropped), red('serverDropsMetric'));
});
