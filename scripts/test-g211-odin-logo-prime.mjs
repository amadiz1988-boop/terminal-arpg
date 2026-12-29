// G8L-211 R1c-2（使用者 12/06）：記住開眼的人，角色地圖一知道就讓 Legacy 先建（舞台 prime，與彩虹橋過場同一條路），
// logo 撐到地圖建好。web-perf-bisect r2（使用者 12/09）：logo 沒有時間上限，等預載與建圖完成；整體 20 秒沒進度才放行。
// 1. opening-preload.mjs hold：建圖中 progress().done＝false；沒在建圖時回原本的 state（同一個物件）。
// 2. idle-splash.js（真 Chromium、Playwright 手動時鐘）：等到完成；預載位元組、頁面資源載完、文件還在讀都算進度，20 秒都沒有才收。
// 3. app.js primeOdinMapEarly（真函式片段在 vm）：叫舞台 prime；舞台還在載或地圖還在建＝撐；建好、舞台失敗、地圖不在樹裡＝不撐。
// 變異在記憶體內改原始碼，不寫檔進產品目錄。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import vm from 'node:vm';
import { chromium } from 'playwright';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const swapText = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 160)}`); return error instanceof assert.AssertionError; };

// ── 1. opening-preload hold ────────────────────────────────────────────────
const preloadModule = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
async function preloadHold(source = read('opening-preload.mjs')) {
  const { createOpeningPreload } = await preloadModule(source);
  const preload = createOpeningPreload({ saveData: () => false, list: async () => [], loaded: () => Promise.resolve(), idle: fn => fn() });
  preload.map('prontera', true); // 下載先跑完（清單空）：只剩建圖
  for (let i = 0; i < 50 && !preload.progress().done; i++) await new Promise(resolve => setImmediate(resolve));
  const plain = preload.progress();
  assert.equal(plain.done, true, '下載跑完'); assert.equal(plain.cap, undefined, '沒有時間上限欄位');
  let building = true;
  preload.hold(() => building);
  assert.equal(preload.progress().done, false, '建圖中：不算完成');
  assert.equal(preload.progress().cap, undefined, '建圖中：也沒有時間上限');
  building = false;
  assert.equal(preload.progress(), plain, '建好了：回原本的 state（下載進度照舊）');
  // web-perf-bisect r4（使用者 12/09：logo 期間做的準備也算進度條）：舞台回報背後工作的位元組（NPC 外觀），加進總量與已完成
  let work = { loaded: 3, total: 10 };
  preload.hold(() => work);
  assert.deepEqual(preload.progress(), { ...plain, loaded: plain.loaded + 3, total: plain.total + 10, done: false }, '背後工作：位元組加進進度、不算完成');
  work = null; assert.equal(preload.progress(), plain, '做完了：回原本的 state');
  const saving = createOpeningPreload({ saveData: () => true });
  saving.hold(() => true);
  assert.equal(saving.progress(), null, '省流量模式：沒有預載、也不撐');
}
void test('opening-preload：建圖中 logo 不算完成、沒有時間上限；建好回原狀', () => preloadHold());

// ── 2. idle-splash 等完成、停滯才收 ────────────────────────────────────────────────
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });
// script：每一步 [毫秒, 這時 progress() 回什麼, 這時在頁面上求值的運算式（第一步是開頁時的 script，可省）]；回傳 logo 開始淡出（sp-out）的時間。
async function splashOut(steps, splashSource = read('idle-splash.js')) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await context.route('http://localhost/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/idle-splash.js') return route.fulfill({ contentType: 'text/javascript', body: splashSource });
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script>window.pv = ${JSON.stringify(steps[0][1])}; window.roOpeningPreload = { progress: () => window.pv }; ${steps[0][2] ?? ''}</script>
<script src="/idle-splash.js"></script></body></html>` });
      return route.fulfill({ status: 404, body: '' });
    });
    await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000);
    await page.goto('http://localhost/?splash=1', { waitUntil: 'load' });
    assert.equal(await page.evaluate(() => document.getElementById('splash') !== null), true, 'logo 出現');
    const out = () => page.evaluate(() => document.getElementById('splash')?.classList.contains('sp-out') === true);
    let at = 0;
    for (const [ms, pv, act] of steps.slice(1)) {
      while (at < ms) { await page.clock.runFor(100); at += 100; if (await out()) return at; }
      await page.evaluate(value => { window.pv = value; }, pv);
      if (act) await page.evaluate(act);
    }
    while (at < 60000) { await page.clock.runFor(100); at += 100; if (await out()) return at; }
    return Infinity;
  } finally { await context.close(); }
}
const near = (actual, expected, note) => assert.ok(Math.abs(actual - expected) <= 300, `${note}: ${actual} ms（應約 ${expected} ms）`);
const WAIT = { loaded: 1, total: 9, sized: true, done: false }, MOVED = { ...WAIT, loaded: 2 };
const SPLASH = {
  // 一直沒進度（斷線、建圖卡住）→ 20 秒淡出（不卡死）
  stalled: async source => near(await splashOut([[0, WAIT]], source), 20000, '20 秒沒進度：收'),
  // 8 秒建好 → 那時就收
  heldBuilt: async source => near(await splashOut([[0, WAIT], [8000, { ...WAIT, done: true }]], source), 8750, '8 秒建好：0.45 秒走完、100% 停 0.3 秒就收'),
  // 慢但在動：15 秒時位元組又動 → 從那裡再算 20 秒（不是舊的 6／15 秒上限）
  bytesMove: async source => near(await splashOut([[0, WAIT], [15000, MOVED]], source), 35000, '15 秒動過：35 秒才收'),
  // 位元組沒動、但頁面有資源載完（Legacy 自己的檔）→ 也算進度
  resourceMoves: async source => near(await splashOut([[0, WAIT], [15000, WAIT, "fetch('/legacy-file').then(() => 0)"]], source), 35000, '15 秒有資源載完：35 秒才收'),
  // 文件還在讀（window load 之前）→ 也算進度
  docLoading: async source => near(await splashOut([[0, WAIT, "window.docState = 'loading'; Object.defineProperty(document, 'readyState', { configurable: true, get: () => window.docState });"],
    [15000, WAIT, "window.docState = 'complete'"]], source), 35000, '文件讀到 15 秒：35 秒才收'),
};
for (const [name, run] of Object.entries(SPLASH)) void test(`idle-splash ${name}`, { timeout: 120000 }, () => run());

// ── 3. app.js primeOdinMapEarly ────────────────────────────────────────────
async function primeWiring(appSource = playerPageSource().replaceAll('\r\n', '\n')) {
  const at = appSource.indexOf('function primeOdinMapEarly('), to = appSource.indexOf('function scheduleOdinRblWarmup(', at);
  assert.ok(at >= 0 && to > at, 'app.js primeOdinMapEarly anchors');
  const primed = [];
  let state = 'loading', resolveStage;
  const stage = { prime: map => primed.push(map), mapState: map => (map === 'prontera' ? state : null) };
  const c = vm.createContext({ odinRblStage: null, odinRblLoad: null, globalThis: { roOpeningPreload: { hold(fn) { c.held = fn; } } } });
  c.loadOdinRblStage = () => (c.odinRblLoad = new Promise(resolve => { resolveStage = resolve; }));
  vm.runInContext(appSource.slice(at, to), c);
  c.primeOdinMapEarly(null);
  assert.equal(c.held, undefined, '沒有地圖：不撐');
  c.primeOdinMapEarly('prontera');
  assert.equal(typeof c.held, 'function', '交出建圖條件給 logo');
  assert.equal(c.held(), true, '舞台還在載：撐');
  c.odinRblStage = stage; resolveStage(stage); await c.odinRblLoad;
  assert.deepEqual(primed, ['prontera'], '舞台好了就 prime 角色的地圖');
  assert.equal(c.held(), true, '地圖還在建：撐');
  state = 'ready'; assert.equal(c.held(), false, '建好了：不撐');
  state = 'loading'; c.primeOdinMapEarly('geffen'); assert.equal(c.held(), false, '地圖不在樹裡（mapState null）：不撐');
  c.primeOdinMapEarly('prontera'); c.odinRblLoad = null; assert.equal(c.held(), false, '舞台載入失敗：不撐');
}
void test('app.js primeOdinMapEarly：prime 角色地圖；載入中／建圖中撐，建好／失敗／不在樹裡不撐', () => primeWiring());
const COND = "session.account && (odinSightWanted || (session.character?.map === 'g8l_hub' && !globalThis.navigator?.connection?.saveData))";
const CALL = `  if (${COND}) primeOdinMapEarly(session.character?.map);\n`;
// R7（使用者 12/08 19:45）：世界樹一律在 logo 期間建圖＋解碼 NPC（省流量除外）；其他地圖照舊只有記住開眼才 prime。
const primes = (cond, map, eye, saveData = false, account = true) => new Function('session', 'odinSightWanted', 'globalThis', `return Boolean(${cond});`)({ account, character: { map } }, eye, { navigator: { connection: { saveData } } });
void test('app.js enter()：記住開眼、或角色在世界樹（非省流量）且已登入才 prime', () => {
  const app = playerPageSource().replaceAll('\r\n', '\n');
  assert.equal(app.split(CALL).length, 2, 'enter() 的呼叫點（只此一處）');
  assert.deepEqual([primes(COND, 'prontera', true), primes(COND, 'prontera', false), primes(COND, 'g8l_hub', false), primes(COND, 'g8l_hub', false, true), primes(COND, 'g8l_hub', true, false, false)],
    [true, false, true, false, false], '記住開眼→prime；眼關著的一般地圖不 prime；世界樹眼關著也 prime；世界樹省流量不 prime；沒登入不 prime');
  for (const [name, to] of [['hubIgnored', 'odinSightWanted'], ['hubIgnoresSaveData', "(odinSightWanted || session.character?.map === 'g8l_hub')"], ['everyMap', '(odinSightWanted || !globalThis.navigator?.connection?.saveData)']])
    assert.throws(() => assert.deepEqual([primes(`session.account && ${to}`, 'prontera', false), primes(`session.account && ${to}`, 'g8l_hub', false), primes(`session.account && ${to}`, 'g8l_hub', false, true)], [false, true, false]), assert.AssertionError, `變異 ${name} 必須紅`);
  assert.equal(app.split('primeOdinMapEarly(').length - 1, 2, '定義一處＋呼叫一處');
  const enter = app.slice(app.indexOf('async function enter('));
  assert.ok(enter.indexOf(CALL) > 0 && enter.indexOf(CALL) < enter.indexOf('applyObservationPolicy('), '在 enter() 拿到 session 之後、同一段');
});

// ── 3b. web-perf-bisect r4（使用者 12/09「利用這個畫面去載該載的東西，讓下一頁不用再花力氣」）：角色不在世界樹也在 logo 期間解碼世界樹 NPC 外觀 ─────
async function looksWiring(appSource = playerPageSource().replaceAll('\r\n', '\n')) {
  const at = appSource.indexOf('function primeOdinMapEarly('), to = appSource.indexOf('function scheduleOdinRblWarmup(', at);
  assert.ok(at >= 0 && to > at, 'app.js primeHubLooksEarly anchors');
  const looked = [];
  let ahead = null, state = 'loading', resolveStage;
  const stage = { prime: () => {}, primeLooks: name => looked.push(name), looksAhead: () => ahead, mapState: map => (map === 'prontera' ? state : null) };
  const c = vm.createContext({ odinRblStage: null, odinRblLoad: null, globalThis: { roOpeningPreload: { hold(fn) { c.held = fn; } } } });
  c.loadOdinRblStage = () => (c.odinRblLoad = new Promise(resolve => { resolveStage = resolve; }));
  vm.runInContext(appSource.slice(at, to), c);
  c.primeHubLooksEarly();
  assert.equal(typeof c.held, 'function', '交出條件給 logo');
  assert.equal(c.held(), true, '舞台還在載：撐（還沒有位元組可算）');
  c.odinRblStage = stage; resolveStage(stage); await c.odinRblLoad;
  assert.deepEqual(looked, ['g8l_hub'], '舞台好了就叫它解碼世界樹 NPC 外觀');
  ahead = { loaded: 3, total: 10 };
  assert.deepEqual({ ...c.held() }, { loaded: 3, total: 10 }, '解碼中：交出位元組給進度條');
  ahead = null; assert.equal(c.held(), false, '解碼完、沒有地圖在建：不撐');
  c.primeOdinMapEarly('prontera'); // 記住開眼、角色在普隆德拉：兩件都做
  ahead = { loaded: 1, total: 2 }; assert.deepEqual({ ...c.held() }, { loaded: 1, total: 2 }, '兩件都在做：先算位元組');
  ahead = null; assert.equal(c.held(), true, '外觀好了、地圖還在建：撐');
  state = 'ready'; assert.equal(c.held(), false, '都好了：不撐');
  ahead = { loaded: 1, total: 2 }; c.odinRblLoad = null; assert.equal(c.held(), false, '舞台載入失敗：不撐');
}
void test('app.js primeHubLooksEarly：叫舞台解碼世界樹 NPC 外觀；位元組交給進度條；和建圖一起時兩件都等', () => looksWiring());
const LOOKS_COND = "session.account && session.character?.map && session.character.map !== 'g8l_hub' && !globalThis.navigator?.connection?.saveData";
const LOOKS_CASES = [['prontera', false], ['g8l_hub', false], ['prontera', false, true], ['prontera', false, false, false], [undefined, false]], LOOKS_WANT = [true, false, false, false, false];
void test('app.js enter()：已登入、角色不在世界樹、非省流量 → logo 期間解碼世界樹 NPC 外觀（在世界樹時由 prime 做）', () => {
  const app = playerPageSource().replaceAll('\r\n', '\n');
  assert.equal(app.split(`  if (${LOOKS_COND}) primeHubLooksEarly(); // r4\n`).length, 2, 'enter() 的呼叫點（只此一處）');
  assert.deepEqual(LOOKS_CASES.map(args => primes(LOOKS_COND, ...args)), LOOKS_WANT, '普隆德拉→做；世界樹、省流量、沒登入、還沒有角色地圖→不做');
  assert.equal(app.split('primeHubLooksEarly(').length - 1, 2, '定義一處＋呼叫一處');
  const enter = app.slice(app.indexOf('async function enter('));
  assert.ok(enter.indexOf('primeHubLooksEarly();') > enter.indexOf(CALL) && enter.indexOf('primeHubLooksEarly();') < enter.indexOf('applyObservationPolicy('), '在 prime 之後、同一段');
});

void test('變異必須紅', { timeout: 600000 }, async () => {
  const preload = read('opening-preload.mjs');
  for (const [name, from, to] of [
    ['holdIgnored', "    progress: () => { if (saveData()) return null; const work = held(); return !work ? state : work === true ? { ...state, done: false } : { ...state, loaded: state.loaded + work.loaded, total: state.total + work.total, done: false }; },", '    progress: () => (saveData() ? null : state),'],
    ['holdStillDone', 'work === true ? { ...state, done: false }', 'work === true ? { ...state }'],
    ['holdCapBack', 'work === true ? { ...state, done: false }', 'work === true ? { ...state, done: false, cap: 15000 }'],
    ['workNotAdded', '{ ...state, loaded: state.loaded + work.loaded, total: state.total + work.total, done: false }', '{ ...state, done: false }'],
    ['workLoadedOnly', 'loaded: state.loaded + work.loaded, ', ''],
    ['workStillDone', 'total: state.total + work.total, done: false }', 'total: state.total + work.total }'],
    ['holdNotStored', '    hold(fn) { held = fn; },', '    hold(fn) {},'],
  ]) await assert.rejects(() => preloadHold(swapText(preload, from, to)), red(name));
  const splash = read('idle-splash.js');
  for (const [name, run, from, to] of [
    ['oldCap6s', 'bytesMove', 'if(busy?n-beat>=STALL:', 'if(busy?t>=6000:'], ['oldCap15s', 'bytesMove', 'if(busy?n-beat>=STALL:', 'if(busy?t>=15000:'],
    ['neverLetGo', 'stalled', 'if(busy?n-beat>=STALL:', 'if(busy?false:'], ['stallShort', 'stalled', 'STALL=20000,', 'STALL=10000,'],
    ['bytesNotProgress', 'bytesMove', 'if(s!==sig||d.readyState!=="complete")', 'if(d.readyState!=="complete")'],
    ['resourceNotProgress', 'resourceMoves', 'beat=moved=performance.now();', ''],
    ['loadingNotProgress', 'docLoading', 'if(s!==sig||d.readyState!=="complete")', 'if(s!==sig)'],
    ['doneWaitsStall', 'heldBuilt', 'if(busy?n-beat>=STALL:', 'if(busy||n-beat<STALL?n-beat>=STALL:'],
  ]) await assert.rejects(() => SPLASH[run](swapText(splash, from, to)), red(name));
  const app = playerPageSource().replaceAll('\r\n', '\n');
  for (const [name, to] of Object.entries({
    notPrimed: swapText(app, '  void loadOdinRblStage().then(stage => stage?.prime?.(map));\n', '  void loadOdinRblStage();\n'),
    notHeld: swapText(app, '  holdLogoForOdin();\n}\n// web-perf-bisect r4', '}\n// web-perf-bisect r4'),
    holdsFailedStage: swapText(app, '    if (odinRblLoad === null) return false; // the stage failed: nothing holds\n', ''),
    holdsOutsideTree: swapText(app, "odinRblStage.mapState?.(odinEarlyMap) === 'loading')", "odinRblStage.mapState?.(odinEarlyMap) !== 'ready')"),
    holdsWhileStageLoads: swapText(app, '    if (odinRblStage === null) return true;\n', '    if (odinRblStage === null) return false;\n'),
    noMapGuard: swapText(app, '  if (!map) return;\n  odinEarlyMap', '  odinEarlyMap'),
  })) await assert.rejects(() => primeWiring(to), red(name));
  for (const [name, to] of Object.entries({
    looksNotPrimed: swapText(app, "stage?.primeLooks?.('g8l_hub')", 'stage?.warm?.()'),
    looksNotHeld: swapText(app, '  odinEarlyLooks = true;\n', ''),
    looksNotCounted: swapText(app, '(odinEarlyLooks ? odinRblStage.looksAhead?.() ?? null : null) ?? ', ''),
    looksDoneDropsMap: swapText(app, 'odinRblStage.looksAhead?.() ?? null : null', 'odinRblStage.looksAhead?.() ?? false : null'),
    looksNotHeldWhileStageLoads: swapText(app, '  odinEarlyLooks = true;\n  void loadOdinRblStage().then(stage => stage?.primeLooks?.(\'g8l_hub\'));\n  holdLogoForOdin();\n', "  odinEarlyLooks = true;\n  void loadOdinRblStage().then(stage => stage?.primeLooks?.('g8l_hub'));\n"),
  })) await assert.rejects(() => looksWiring(to), red(name));
  for (const [name, cond] of [['looksOnTree', "session.account && session.character?.map && !globalThis.navigator?.connection?.saveData"],
    ['looksUnderSaveData', "session.account && session.character?.map && session.character.map !== 'g8l_hub'"],
    ['looksNoAccount', "session.character?.map && session.character.map !== 'g8l_hub' && !globalThis.navigator?.connection?.saveData"]])
    assert.throws(() => assert.deepEqual(LOOKS_CASES.map(args => primes(cond, ...args)), LOOKS_WANT), assert.AssertionError, `變異 ${name} 必須紅`);
});

// ── 4. R7（使用者 12/08 19:35-19:45）：進世界樹的另兩條路（服務入口、回世界樹）也先載；回世界樹的遮罩等它載完 ─────────
async function aheadRules(appSource = playerPageSource().replaceAll('\r\n', '\n'), sources = { entry: read('service-entry.mjs'), back: read('world-tree-return.mjs') }) {
  const at = appSource.indexOf('globalThis.roWorldTreeAhead = '), to = appSource.indexOf('function travelHold(', at);
  assert.ok(at >= 0 && to > at, 'app.js roWorldTreeAhead anchors');
  const run = ({ map, eye = true, saveData = false, state = 'loading' }) => {
    const told = [], primed = [], timers = [];
    let now = 0;
    const c = vm.createContext({ lastState: { character: { map } }, odinSightWanted: eye, setTimeout: (fn, ms) => timers.push([fn, ms]), Date: { now: () => now }, Promise,
      odinRblStage: { prime: name => primed.push(name), mapState: name => (name === 'g8l_hub' ? c.state : null) }, state,
      globalThis: { roOpeningPreload: { map: (name, urgent) => told.push([name, urgent]) }, navigator: { connection: { saveData } } } });
    vm.runInContext(appSource.slice(at, to).replaceAll('globalThis.roWorld', 'this.roWorld'), c);
    c.roWorldTreeAhead();
    const tick = ms => { now += ms; const [fn] = timers.shift() ?? []; fn?.(); };
    return { told, primed, c, timers, tick };
  };
  const off = run({ map: 'prontera' });
  assert.deepEqual([off.told, off.primed], [[['g8l_hub', true]], ['g8l_hub']], '不在世界樹：急件預載＋Legacy 先載世界樹');
  // 12/29：去服務頁的那一趟，服務頁的檔先抓完才開始載 3D 世界樹；這段時間送出傳送也不讓舞台搶先（roTravelCover）。
  const later = run({ map: 'prontera' }); later.told.length = later.primed.length = 0; later.timers.length = 0;
  let filesIn; const wait3D = later.c.roWorldTreeAhead(new Promise(resolve => { filesIn = resolve; }));
  await null; assert.deepEqual([later.told, later.primed, Boolean(later.c.hubAheadWaits)], [[], [], true], '服務頁的檔還沒到：3D 不載');
  filesIn(); await wait3D; assert.deepEqual([later.told, later.primed, Boolean(later.c.hubAheadWaits)], [[['g8l_hub', true]], ['g8l_hub'], false], '到了：3D 在背景開始載');
  assert.ok(appSource.includes('sent: (url, body, commandId) => !hubAheadWaits && odinRblStage?.travelSent?.(url, body, commandId) === true,'), '送出時舞台也等');
  // 檔案一直不回來：最多等 10 秒就放行；前一趟結束不清後一趟的旗子，也不替它開始載；沒有服務頁的那一趟馬上放行。
  const stuck = run({ map: 'prontera' }); stuck.told.length = stuck.primed.length = stuck.timers.length = 0;
  const beats = async () => { for (let i = 0; i < 9; i += 1) await null; };
  void stuck.c.roWorldTreeAhead(new Promise(() => {})); void stuck.c.roWorldTreeAhead(new Promise(() => {}));
  assert.deepEqual(stuck.timers.map(([, ms]) => ms), [10000, 10000]);
  stuck.tick(0); await beats(); assert.deepEqual([stuck.told, stuck.primed, Boolean(stuck.c.hubAheadWaits)], [[], [], true], '前一趟結束：後一趟還在等');
  stuck.tick(0); await beats(); assert.deepEqual([stuck.told, stuck.primed, Boolean(stuck.c.hubAheadWaits)], [[['g8l_hub', true]], ['g8l_hub'], false], '10 秒到：放行');
  void stuck.c.roWorldTreeAhead(new Promise(() => {})); void stuck.c.roWorldTreeAhead(); assert.equal(Boolean(stuck.c.hubAheadWaits), false, '回世界樹：不再等');
  const there = run({ map: 'prontera' }); there.told.length = there.primed.length = 0;
  const late = there.c.roWorldTreeAhead(Promise.resolve()); there.c.lastState.character.map = 'g8l_hub'; await late;
  assert.deepEqual([there.told, there.primed], [[], []], '等檔的時候已經到了：舞台自己會載，不再載一次');
  const on = run({ map: 'g8l_hub' });
  assert.deepEqual([on.told, on.primed], [[], []], '已在世界樹：什麼都不做');
  const saver = run({ map: 'prontera', eye: false, saveData: true });
  assert.deepEqual([saver.told, saver.primed], [[['g8l_hub', true]], []], '省流量、眼關著：不先載（預載自己會看省流量）');
  assert.deepEqual(run({ map: 'prontera', eye: true, saveData: true }).primed, ['g8l_hub'], '省流量、眼開著：照載（抵達也會載）');
  // 遮罩等待：世界樹還在載（含視野內外觀）就每 100 ms 再看，載完放行；最多 15 秒；眼關著、舞台不在載它：不等。
  const wait = run({ map: 'prontera' });
  let done = false; void wait.c.roWorldTreeReady().then(() => { done = true; });
  await null; assert.equal(done, false, '還在載：遮罩不收');
  assert.equal(wait.timers[0]?.[1], 100, '100 ms 後再看');
  wait.tick(100); await null; assert.equal(done, false);
  wait.c.state = 'ready'; wait.tick(100); await null; await null;
  assert.equal(done, true, '載完：放行');
  const cap = run({ map: 'prontera' }); let capped = false; void cap.c.roWorldTreeReady().then(() => { capped = true; });
  for (let i = 0; i < 149; i++) cap.tick(100);
  await null; assert.equal(capped, false, '14.9 秒：還在等');
  cap.tick(200); await null; await null; assert.equal(capped, true, '15 秒上限：放行');
  for (const [name, opts] of [['closed', { map: 'prontera', eye: false }], ['notLoading', { map: 'prontera', state: null }]]) {
    const r = run(opts); let ok = false; void r.c.roWorldTreeReady().then(() => { ok = true; }); await null; await null;
    assert.equal(ok, true, `${name}：不等`);
  }
  // 呼叫點：服務入口在出發（session.enter）之前；回世界樹在送出之前問先載、抵達（ARRIVED）之後等載完才收遮罩。
  const entry = sources.entry, back = sources.back;
  assert.ok(entry.indexOf('globalThis.roWorldTreeAhead?.(view.ahead.files);') > 0 && entry.indexOf('globalThis.roWorldTreeAhead?.(view.ahead.files);') < entry.indexOf('void session.enter(kind,charId,playMedia,'), '服務入口：出發前先載');
  assert.ok(back.indexOf('globalThis.roWorldTreeAhead?.(page);') > 0 && back.indexOf('globalThis.roWorldTreeAhead?.(page);') < back.indexOf("'/api/world-map-teleport'"), '回世界樹：送出前先載');
  assert.ok(back.includes("if (status === 'ARRIVED' && !page) await globalThis.roWorldTreeReady?.();") && back.indexOf("if (status === 'ARRIVED' && !page) await globalThis.roWorldTreeReady?.();") < back.indexOf("storage.removeItem(hubReturnPendingKey(charId));\n      notify(HUB_RETURN_MESSAGES[status]);"), '回世界樹：抵達後等載完才收遮罩');
}
void test('R7：服務入口／回世界樹出發就先載世界樹；回世界樹遮罩等載完（眼開著、最多 15 秒）', () => aheadRules());
void test('R7 變異必須紅', async () => {
  const app = playerPageSource().replaceAll('\r\n', '\n'), entry = read('service-entry.mjs'), back = read('world-tree-return.mjs');
  for (const [name, a, s] of [
    ['aheadAtHub', swapText(app, "  if (lastState?.character?.map === 'g8l_hub') return;\n", ''), null],
    ['aheadNotAfterPage', swapText(app, 'await Promise.race([after,', 'await Promise.race([null,'), null],
    ['aheadNoCap', swapText(app, 'await Promise.race([after, new Promise(done => { setTimeout(done, 10000); })]);', 'setTimeout(() => {}, 10000); await after;'), null],
    ['aheadOldClears', swapText(app, '    if (hubAheadWaits !== mine) return;', '   '), null],
    ['aheadNotUrgent', swapText(app, "globalThis.roOpeningPreload?.map('g8l_hub', true);", "globalThis.roOpeningPreload?.map('g8l_hub');"), null],
    ['aheadNoPrime', swapText(app, "  if (odinSightWanted || !globalThis.navigator?.connection?.saveData) odinRblStage?.prime?.('g8l_hub');\n};", '};'), null],
    ['aheadIgnoresSaveData', swapText(app, "  if (odinSightWanted || !globalThis.navigator?.connection?.saveData) odinRblStage?.prime?.('g8l_hub');\n};", "  odinRblStage?.prime?.('g8l_hub');\n};"), null],
    ['readyNoWait', swapText(app, "=== 'loading' && odinSightWanted && Date.now() < end ?", "=== 'never' && odinSightWanted && Date.now() < end ?"), null],
    ['readyClosedEyeWaits', swapText(app, "=== 'loading' && odinSightWanted && Date.now() < end ?", "=== 'loading' && Date.now() < end ?"), null],
    ['readyNoCap', swapText(app, "=== 'loading' && odinSightWanted && Date.now() < end ?", "=== 'loading' && odinSightWanted ?"), null],
    ['entryNoAhead', app, { entry: swapText(entry, '    globalThis.roWorldTreeAhead?.(view.ahead.files);', '   '), back }],
    ['backNoAhead', app, { entry, back: swapText(back, '    globalThis.roWorldTreeAhead?.(page);', '   ') }],
    ['backNoWait', app, { entry, back: swapText(back, "      if (status === 'ARRIVED' && !page) await globalThis.roWorldTreeReady?.();", '     ') }],
  ]) await assert.rejects(() => aheadRules(a, s ?? { entry, back }), red(name));
});
