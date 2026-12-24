// 舞台檔只抓一次（12/23 中控：iPhone 每次改版後，odin-rbl-stage.js 約 6 秒內抓兩次）。opening-preload.mjs 的 stage()、app.js 載入舞台那一行。
// 其他預載規則在 test-g211-opening-preload.mjs（這組原本在那裡，超過單檔行數才搬出來）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const PRELOAD = fs.readFileSync(path.join(DASH, 'opening-preload.mjs'), 'utf8').replaceAll('\r\n', '\n'), APP = playerPageSource().replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const drain = async () => { for (let i = 0; i < 20; i++) await settle(); };
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser?.close());

// 假伺服器：files = { url: 位元組數 | { size, head?, status?, gate? } }；gate（promise）放行前該檔的內容不送。
function fakeNet(files) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', priority: init.priority, cache: init.cache, signal: init.signal });
    const spec = typeof files[url] === 'object' && !(files[url] instanceof Uint8Array) ? files[url] : { size: files[url] };
    if (files[url] === undefined || spec.status) return new Response(null, { status: spec.status ?? 404 });
    if (spec.json) return new Response(JSON.stringify(spec.json), { status: 200 });
    if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(spec.head ?? spec.size) } });
    const body = new ReadableStream({ async start(controller) {
      for (let sent = 0; sent < spec.size; sent += 400) {
        if (spec.gate) await Promise.race([spec.gate, new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))]).catch(error => { controller.error(error); throw error; });
        controller.enqueue(new Uint8Array(Math.min(400, spec.size - sent)));
      }
      controller.close();
    } });
    return new Response(body, { status: 200 });
  };
  return { fetch, calls, gets: () => calls.filter(c => c.method === 'GET').map(c => c.url), heads: () => calls.filter(c => c.method === 'HEAD').map(c => c.url) };
}
// 12/23（中控，東京入口的存取紀錄）：iPhone 每次改版後，舞台檔 6 秒內抓兩次——匯入一次、預載一次。Chrome 會把同時的兩個請求併成一個，WebKit 不會。
// 期望值：Playwright 的 WebKit（2370）開三次頁數伺服器收到幾次：以前 2-0-0，現在 1-0-0；只先抓不記版本是 1-1-1（匯入用過的檔，fetch 拿不到快取）。CI 只有 Chromium，所以這裡驗「只要一次」的規則，WebKit 的數字在 REPORT。
async function stageOnce({ createOpeningPreload }) {
  const S = [{ url: '/s.js?v=1', bytes: 3000 }, { url: '/w.js', bytes: 500 }], listing = files => async () => [...files.map(i => ({ ...i, part: 'stage' })), { url: '/a.rsw', bytes: 1000, part: 'map' }];
  const shelf = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; }, times = (net, url) => net.gets().filter(u => u === url).length;
  const make = (net, disk, files = S, more = {}) => createOpeningPreload({ fetch: net.fetch, list: listing(files), now: () => true, saveData: () => false, store: () => disk, ...more });
  const slow = () => { let open, n = 0; const blocked = new Promise(resolve => { open = resolve; }); return { open: () => open(), spec: { size: 3000, get gate() { return n++ < 4 ? Promise.resolve() : blocked; } } }; }; // 頭兩塊（800）馬上來，其餘等放行（假伺服器每塊看兩次 gate）
  const disk = shelf();
  for (const first of ['匯入先', '預載先']) {
    const s = slow(), net = fakeNet({ '/s.js?v=1': s.spec, '/w.js': 500, '/a.rsw': 1000 }), pre = make(net, first === '匯入先' ? disk : shelf()); let ready = false;
    const load = () => void pre.stage(S).then(() => { ready = true; });
    if (first === '匯入先') { load(); await drain(); pre.map('m'); } else { pre.map('m'); await drain(); load(); }
    await drain(); const at = pre.progress(), owed = first === '匯入先' ? 0 : 500; // 匯入先：小的那個在清單出來之前就到了，不必再列
    assert.deepEqual([ready, { ...at }], [false, { loaded: 1800 + owed, total: 4000 + owed, sized: true, done: false }], first + '：還沒抓完不匯入；進度＝真的收到的，接上之前就到的那 800 也算');
    pre.map('n'); await drain(); assert.equal(pre.progress().done, false, '換一張圖：不中斷舞台');
    s.open(); await drain(); assert.deepEqual([ready, times(net, '/s.js?v=1'), times(net, '/w.js'), pre.progress().done, pre.progress().loaded === pre.progress().total], [true, 1, 1, true, true], first + '：兩個檔各只抓一次，抓完才匯入');
  }
  // 下次開頁、同一版：不再先抓，直接匯入（誰先都一樣）；新的一版照樣先抓
  for (const early of [true, false]) { const net = fakeNet({ '/a.rsw': 1000 }), pre = make(net, disk); if (early) await pre.stage(S); pre.map('m'); await drain(); await pre.stage(S); assert.deepEqual([net.gets(), pre.progress().total], [['/a.rsw'], 1000], '抓過的那一版不再抓、也不算進進度'); }
  const S2 = [{ url: '/s.js?v=2', bytes: 3000 }, { url: '/w.js', bytes: 500 }], fresh = fakeNet({ '/s.js?v=2': 3000, '/w.js': 500, '/a.rsw': 1000 }); await make(fresh, disk, S2).stage(S2); assert.deepEqual(fresh.gets(), ['/s.js?v=2', '/w.js'], '改版');
  // 抓不到：放行（匯入自己再要）、不記；預載照走。存不了（無痕、被擋）：照抓
  const bad = fakeNet({ '/s.js?v=1': { status: 500 }, '/w.js': 500, '/a.rsw': 1000 }), blank = shelf(), broken = make(bad, blank); await assert.doesNotReject(broken.stage(S), '抓不到也放行'); broken.map('m'); await drain(); assert.deepEqual([blank.getItem('ro-stage-held'), broken.progress().done, broken.progress().total], [null, true, 1000]);
  const blockedStore = fakeNet({ '/s.js?v=1': 3000, '/w.js': 500 }); await assert.doesNotReject(createOpeningPreload({ fetch: blockedStore.fetch, list: listing(S), saveData: () => false, store: () => { throw new Error('denied'); } }).stage(S), '存不了也放行'); assert.equal(blockedStore.gets().length, 2);
  const saver = fakeNet({ '/s.js?v=1': 3000, '/w.js': 500 }); await make(saver, shelf(), S, { saveData: () => true }).stage(S); assert.deepEqual(saver.gets(), [], '省流量：不先抓，直接匯入');
}
void test('舞台檔只抓一次：匯入和預載共用一條下載，抓完才匯入；同一版下次不再先抓', () => load(PRELOAD).then(stageOnce));

const BAD = {
  stageTwice: [swap(PRELOAD, 'let w = wires.get(url);', 'let w = null;'), stageOnce],
  stageOwnDownload: [swap(PRELOAD, "if (item.part === 'stage') { const w = wire(item.url); count(w.got); w.tell.add(count); await w.end; } else await read(", 'await read('), stageOnce],
  stageEarlyBytesLost: [swap(PRELOAD, 'count(w.got); ', ''), stageOnce],
  stageProgressFrozen: [swap(PRELOAD, 'for (const count of w.tell) count(n); ', ''), stageOnce],
  stageNotAwaited: [swap(PRELOAD, 'await Promise.allSettled(files.filter(', 'void Promise.allSettled(files.filter('), stageOnce],
  stageFailureThrows: [swap(PRELOAD, 'await Promise.allSettled(files', 'await Promise.all(files'), stageOnce],
  stageAskedEveryVisit: [swap(PRELOAD, 'store()?.setItem(HELD, version(files));', 'void 0;'), stageOnce],
  stageRunAsksAgain: [swap(PRELOAD, " recall(listed.filter(item => item.part === 'stage'));", ''), stageOnce],
  stageAnyVersion: [swap(PRELOAD, 'store()?.getItem(HELD) === version(files)', 'store()?.getItem(HELD)'), stageOnce],
  stageFailureKept: [swap(PRELOAD, 'if (files.every(file => fetched.has(file.url))) store()', 'store()'), stageOnce],
  stageUnderSaveData: [swap(PRELOAD, '{ if (saveData()) return; // 省流量', '{ // 省流量'), stageOnce],
  stageStoreThrows: [swap(PRELOAD, 'try { if (files.every(file => fetched.has(file.url))) store()?.setItem(HELD, version(files)); } catch { /* no storage */ }', 'if (files.every(file => fetched.has(file.url))) store()?.setItem(HELD, version(files));'), stageOnce],
};
for (const [name, [source, rule]] of Object.entries(BAD)) void test(`變異 ${name} 必須紅`, () => assert.rejects(async () => rule(await load(source)), red(name)));

// 舞台檔只抓一次（上面 stageOnce）的接線：app.js 的 loadOdinRblStage 原樣拿來跑，真的 opening-preload.mjs。瀏覽器看到的順序：預載那條先整個抓完，才輪到匯入
async function stageOrder(app) {
  const from = app.indexOf('let odinRblLoad = null;'), fn = app.slice(from, app.indexOf('\n}\n', from) + 3); assert.ok(from > 0 && fn.includes('function loadOdinRblStage()'), '拿得到載入函式');
  const context = await browser.newContext(), log = [];
  try {
    await context.route('**/*', async route => {
      const request = route.request(), file = new URL(request.url()).pathname, js = body => route.fulfill({ contentType: 'text/javascript', body });
      if (file === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><script type="module">import '/opening-preload.mjs'; window.warned = []; console.warn = (...a) => window.warned.push(a.map(String).join(' ')); let odinRblStage = null, hallSeen = null; const pageAudioContext = () => null; ${fn} window.done = loadOdinRblStage().then(stage => Boolean(stage));</script>` });
      if (file.startsWith('/odin-rbl-bundle/')) { const row = { file: file.split('/').at(-1), type: request.resourceType(), from: performance.now(), to: Infinity }; log.push(row); await new Promise(resolve => setTimeout(resolve, 300)); await js(file.endsWith('odin-rbl-stage.js') ? 'export const createRblStage = () => ({});' : ''); row.to = performance.now(); return undefined; }
      if (file === '/lobby-stage.mjs') return js('export const currentGuardian = () => null, sceneryCovered = () => false;');
      if (file.endsWith('scope.json')) return route.fulfill({ contentType: 'application/json', body: '{"scope":{}}' });
      const source = path.join(DASH, file.slice(1)); return file.endsWith('js') && fs.existsSync(source) ? js(fs.readFileSync(source, 'utf8')) : route.fulfill({ status: 404, body: '' });
    });
    const page = await context.newPage(); await page.goto('http://stage.test/'); assert.deepEqual(await page.evaluate(async () => [await window.done, window.warned]), [true, []], '舞台載得起來');
    const mine = log.filter(row => row.file === 'odin-rbl-stage.js'), pre = mine.find(row => row.type === 'fetch'), own = mine.find(row => row.type === 'script'); // 攔截請求時瀏覽器不用快取，所以匯入那次也看得到
    assert.ok(pre && own && own.from >= pre.to, `先抓完才匯入：${JSON.stringify(mine)}`);
  } finally { await context.close(); }
}
void test('真頁面：app.js 載舞台先等預載那一條抓完才匯入', { timeout: 120000 }, () => stageOrder(APP));
void test('變異 importDoesNotWait（不等就匯入：iPhone 又抓兩次）必須紅', { timeout: 120000 }, () =>
  assert.rejects(() => stageOrder(swap(APP, "Promise.resolve(globalThis.roOpeningPreload?.stage()).then(() => import('./odin-rbl-bundle/odin-rbl-stage.js'))", "import('./odin-rbl-bundle/odin-rbl-stage.js')")), red('importDoesNotWait')));
