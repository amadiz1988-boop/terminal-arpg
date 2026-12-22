// G8L-211 奧丁之眼開眼銜接（odin-smooth）。規則（出處：g211-odin-smooth REPORT 原廠對照）：
//   1. 剛進的地圖只從黑淡入、不先淡到黑（原廠前半段是蓋 loading 圖用的：Renderer/MapRenderer.js:630-650、UI/Background.js:339-372）；畫布換上時黑幕已經蓋著。
//   2. base 一到就套用（原廠收到封包就開始載圖：MapRenderer.js:193-220）；其後事件照舊延遲 300 ms。
//   3. 關眼保留這張地圖（原廠同圖不重載：MapRenderer.js:180-181）；再開眼不重載、不露出上一次的畫面；換圖或分頁隱藏滿 5 分鐘才釋放。
//   4. 地圖第一幀沒好之前不裂開（上限 8 秒），眼睛下方有細線讀條；逾時後洞裡是等待畫面＋讀條。洞露出而沒有任何畫面的幀數＝0。
// 真 Chromium＋index.html 真樣式與 LOG 框＋真 odin-eye*.js＋真 odin-rbl-stage.mjs／Legacy vendor，Playwright 手動時鐘（不 sleep）；
// 頁面骨架同 test-g211-odin-teleport-fade.mjs（地圖資料由測試回答 LOAD_MAP）。每條規則的每個判斷各有變異（改壞原始碼一處）必須紅。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { actBytes, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { RECORD_PATH, sha256 } from './lib/odin-rbl-assets.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const SOURCES = { '/odin-rbl-stage.mjs': read('odin-rbl-stage.mjs'), '/odin-eye.js': read('odin-eye.js'), '/vendor/rbl/__stubs__/UI/Background.js': read('vendor/rbl/__stubs__/UI/Background.js'), '/rift-core.js': read('rift-viewer/rift-core.js') };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAYAAACZgbYnAAAAEElEQVR4nGP4z8DwnwGIAQ4EAf8G8WKzAAAAAElFTkSuQmCC', 'base64'); // 1×2
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const mutant = (file, from, to) => { assert.equal(SOURCES[file].split(from).length, 2, `mutation anchor (${file}): ${from}`); return { [file]: SOURCES[file].replace(from, () => to) }; };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 160)}`); return error instanceof assert.AssertionError; };
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// ── 規則 2：時間軸（純函式，不用瀏覽器）──────────────────────────────────────
const SELF = { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, src: 'sight' };
async function baseNow(make) {
  const timeline = make();
  const seen = [];
  timeline.listen((event, frame) => seen.push(event === undefined ? `base:${frame.map}` : `${event.e}:${event.id}`));
  const head = { v: 1, t: 'sight', epoch: 1, cid: 7 };
  assert.equal(timeline.ingest({ ...head, k: 'base', ts: 1000, ss: 0, map: 'prt_fild08', self: SELF }, 5000), true);
  assert.equal(timeline.ingest({ ...head, k: 'ev', ts: 1000, ss: 1, ev: [{ e: 'in', at: 1000, ...SELF, id: 11, kd: 'mob', cls: 1002 }] }, 5000), true, '事件被收下');
  timeline.due(5000);
  assert.deepEqual(seen, ['base:prt_fild08'], '收到的那一幀就套用 base；事件還沒到播放時間');
  timeline.due(5299);
  assert.deepEqual(seen, ['base:prt_fild08'], '事件照舊延遲 300 ms（+299 還沒）');
  timeline.due(5300);
  assert.deepEqual(seen, ['base:prt_fild08', 'in:11'], '+300 ms 才套用事件');
}
void test('base 一到就套用，其後事件照舊延遲 300 ms', () => baseNow(createTimeline));
void test('變異 baseDelayed（base 也等 300 ms）必須紅', async () => {
  // 記憶體內變異：相對 import 改成絕對網址，從 data: 載入（不寫檔進產品目錄）。
  const source = Object.values(mutant('/rift-core.js', 'while (pending.length && (pending[0].frame || pending[0].at <= at)) {', 'while (pending.length && pending[0].at <= at) {'))[0]
    .replaceAll("from '../", `from '${pathToFileURL(DASH).href}/`);
  const bad = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  await assert.rejects(() => baseNow(bad.createTimeline), red('baseDelayed'));
});

// ── 規則 1、3、4：眼＋舞台 ─────────────────────────────────────────────────
function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<style>${read(file)}</style>`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const [{ createRblStage }, { default: Thread }, { default: Renderer }, { default: Session }, { default: MapRenderer }, { default: EntityManager }, { default: Camera }, { default: Background }] = await Promise.all([
    '/odin-rbl-stage.mjs', V + 'Core/Thread.js', V + 'Renderer/Renderer.js', V + 'Engine/SessionStorage.js', V + 'Renderer/MapRenderer.js', V + 'Renderer/EntityManager.js', V + 'Renderer/Camera.js', V + '__stubs__/UI/Background.js',
  ].map(url => import(url)));
  // 沒有地圖資料可畫：Legacy 的畫面迴圈每幀改畫亮灰底＋實體，並數畫了幾幀。
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  window.renders = 0;
  MapRenderer.onRender = (tick, gl) => {
    window.renders++;
    Camera.update(tick);
    gl.clearColor(0.9, 0.9, 0.9, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
  };
  // 眼自己的等待畫面（odin-eye.js preparing）：數「地圖準備中」與百分比各畫了幾次。
  window.preparing = 0; window.percentDrawn = 0;
  const fillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { if (text === '地圖準備中') window.preparing++; if (/^\\d+%$/.test(text)) window.percentDrawn++; return fillText.call(this, text, ...rest); };
  window.artDrawn = 0; // 等待畫面畫了幾次 loading 圖
  const drawImage = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...rest) { if (image instanceof HTMLImageElement && image.src.includes('/loading/')) window.artDrawn++; return drawImage.call(this, image, ...rest); };
  await Background.ready; // loading 圖清單（#748 的 loading-manifest.json）
  // 地圖資料不在 CI：worker 的 LOAD_MAP 由測試回答；loads 是要求載圖的次數。
  let held = null; window.loads = 0;
  const send = Thread.send;
  Thread.send = (type, data, callback) => { if (type === 'LOAD_MAP') { window.loads++; held = { map: data, callback }; return 0; } return send(type, data, callback); };
  window.loadMap = () => { const load = held; held = null; load.callback(true); return load.map; };
  window.percent = value => Background.setPercent(value);
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const stage = window.stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }) });
  let feed = null;
  window.feedEvent = () => feed.feed({ e: 'in', kd: 'mob', id: 9001, cls: 1002, x: 170, y: 372, dir: 0, st: 0, spd: 200, opt: 0, lv: 1, hp: 50, mhp: 50, src: 'spawn', at: 0 });
  window.base = (map, x, y) => { window.rendersAtBase = window.renders; return feed.feed(undefined, { k: 'base', map, self: { id: 10, kd: 'pc', cls: 0, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } }); };
  // 眼把畫布換上（hidden 拿掉）的當下，進行中的黑幕必須已經蓋著：數「畫布露出而黑幕還藏著」的次數。
  window.unveiled = 0;
  new MutationObserver(records => { for (const { target } of records) { const veil = document.querySelector('.odin-eye-veil'); if (target.classList.contains('odin-eye-rbl') && !target.hidden && veil?.hidden) window.unveiled++; } })
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  window.autoBase = true; // 開眼意圖一到就送 base（false：測試自己決定何時送）
  window.wait = true; // false：頁面沒有接 sceneWait（樹不在、舞台沒載）
  window.look = () => {
    const veil = document.querySelector('.odin-eye-veil'), rbl = document.querySelector('canvas.odin-eye-rbl'), button = document.getElementById('odinEyeToggle'), state = window.eye.state();
    return { veil: veil ? +veil.style.opacity : null, veilShown: Boolean(veil && !veil.hidden && veil.parentNode === rbl?.parentNode), rblShown: Boolean(rbl && !rbl.hidden),
      hole: state.shown, holding: state.holding, bar: button.classList.contains('is-waiting') ? +button.style.getPropertyValue('--odin-eye-load') : null, busy: button.getAttribute('aria-busy'),
      unveiled: window.unveiled, artDrawn: window.artDrawn, loadingScreen: Boolean(document.querySelector('.odin-eye-loading')), preparing: window.preparing, percentDrawn: window.percentDrawn, loads: window.loads, drawnSinceBase: window.renders - (window.rendersAtBase ?? 0),
      active: stage.active(), ready: stage.ready(), hero: (hero => hero && [...hero.position].slice(0, 2).map(Math.round))(EntityManager.get(Session.AID)), rendering: Renderer.rendering, ...stage.diagnostics() };
  };
  window.eye = window.roOdinEye.mount({ storage: null, legacyScene: () => stage, sceneWait: () => window.wait && feed !== null && stage.waiting(),
    onIntent: on => { if (on) { feed = stage.open(); if (window.autoBase) window.base('prt_fild08', 170, 370); } else { feed?.close(); feed = null; } } });
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script></body></html>`;
}

async function withEyeServer(fn) {
  const root = mkdtempSync(join(tmpdir(), 'g211-odin-smooth-'));
  const put = (rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };
  try {
    const record = JSON.parse(readFileSync(join(import.meta.dirname, '..', RECORD_PATH), 'utf8'));
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    const tone = Array.from({ length: 256 }, (_, i) => (i === 1 ? [128, 128, 128, 0] : [0, 0, 0, 0]));
    const bytes = { '.spr': sprBytes({ indexed: [{ width: 20, height: 40, pixels: Array(800).fill(1) }], palette: tone }), '.act': act, '.pal': Buffer.alloc(1024, 128) };
    const files = {}, shas = {};
    for (const [ext, content] of Object.entries(bytes)) { shas[ext] = sha256(content); put(`ro/client/rbl/obj/${shas[ext]}.bin`, content); } // 每種內容只寫一次
    for (const { key } of record.files) if (/^data\/(sprite|palette)\//.test(key) && shas[extname(key)]) files[rblKey(key)] = shas[extname(key)];
    const indexJson = JSON.stringify({ scope: { maps: ['prt_fild08', 'pay_fild01'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, files });
    put('ro/client/rbl/index.json', indexJson);
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const page = eyePage();
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page); return; }
      if (url.pathname === '/ro/client/rbl/index.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(indexJson); return; }
      // 原廠 loading 圖清單（私有素材樹 loading/，odin-rbl-env/Background.js load）：一張直圖。
      if (url.pathname === '/api/auction/assets/loading/loading-manifest.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify([{ file: 'a.png', width: 1, height: 2 }])); return; }
      if (url.pathname === '/api/auction/assets/loading/a.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG); return; }
      const swapped = server.sources?.[url.pathname];
      if (swapped) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(swapped); return; }
      const ours = rblKeyOfPath(url.pathname) && await serveRbl(url.pathname, res, req, {});
      if (ours) return;
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    try { return await fn(server); } finally { await new Promise(ok => server.close(ok)); }
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const tick = async (page, ms) => { const t0 = Date.now(); await page.clock.runFor(ms); if (process.env.ODIN_SMOOTH_TIMING && Date.now() - t0 > 2000) console.log(`tick ${ms} ms: ${Date.now() - t0} ms real`); };
const look = page => page.evaluate(() => window.look());
async function eye(server, sources, setup, fn) {
  server.sources = sources;
  const ctx = await browser.newContext({ viewport: { width: 760, height: 560 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.clock.install({ time: 0 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__out?.done, null, { timeout: 120000 });
    const broken = await page.evaluate(() => window.__out.error);
    if (broken) throw new Error(`page did not start: ${broken}`); // 不是 AssertionError：變異若只是讓頁面起不來，不算被殺
    if (setup) await page.evaluate(setup);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 30000)); // 之後只有 runFor 推時間（留 30 秒餘裕：機器忙時 pauseAt 不會落在過去）
    await fn(page);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
}
// 每幀取樣到 ms。
async function frames(page, ms, step = 16) {
  const seen = [];
  const t0 = Date.now();
  for (let t = step; t <= ms; t += step) { await tick(page, step); seen.push({ t, ...(await look(page)) }); }
  if (process.env.ODIN_SMOOTH_TIMING) console.log(`frames ${ms} ms: ${Date.now() - t0} ms real`);
  return seen;
}
const brief = seen => seen.filter((s, i) => i % 4 === 0).map(s => `${s.t}:${s.veil === null ? '-' : s.veil.toFixed(2)}${s.rblShown ? 'S' : ''}${s.holding ? 'H' : ''}h${s.hole.toFixed(2)}`).join(' ');
// 洞露出（碎片已破）而洞裡沒有 Legacy 畫面、也沒有等待畫面的幀。
const blackFrames = (seen, from = 0) => seen.filter((s, i) => s.hole > 0 && !s.rblShown && s.preparing === (seen[i - 1]?.preparing ?? from)).map(s => s.t);
// 黑幕只降不升，從全黑開始、約 500 ms 拆掉。
function fadesInFromBlack(seen, why) {
  const first = seen.findIndex(s => s.rblShown);
  assert.ok(first >= 0, `${why}：Legacy 畫面有換上 ${brief(seen)}`);
  const shown = seen.slice(first);
  assert.ok(shown[0].veil >= 0.85 && shown[0].veilShown, `${why}：畫布換上的那一幀黑幕是黑的 ${brief(seen)}`);
  assert.equal(shown[0].unveiled, 0, `${why}：畫布露出時黑幕已經蓋著（沒有一幀沒遮的畫面）`);
  for (let i = 1; i < shown.length; i++) assert.ok((shown[i].veil ?? 0) <= (shown[i - 1].veil ?? 0) + 1e-6, `${why}：黑幕只降不升（不得亮→黑→亮）@${shown[i].t} ${brief(seen)}`);
  const half = shown.find(s => s.t >= shown[0].t + 250), gone = shown.find(s => s.veil === null);
  assert.ok(half.veil > 0.3 && half.veil < 0.7, `${why}：換上後 250 ms 半黑（線性 500 ms）${brief(seen)}`);
  assert.ok(gone && gone.t - shown[0].t >= 400 && gone.t - shown[0].t <= 650, `${why}：約 500 ms 後黑幕拆掉 ${brief(seen)}`);
  return shown[0];
}

// 規則 1＋4：第一次開眼。地圖 600 ms 後才載好：這段不裂開、有讀條；載好後才裂，從黑淡入，洞裡沒有黑幀。
const firstOpen = async page => {
  await page.click('#odinEyeToggle');
  const waiting = await frames(page, 592);
  assert.ok(waiting.every(s => s.holding && s.hole === 0 && !s.rblShown), `地圖沒好之前不裂開 ${brief(waiting)}`);
  assert.ok(waiting.at(-1).bar > 0 && waiting.at(-1).busy === 'true', `等待時眼睛下方有讀條 ${JSON.stringify(waiting.at(-1))}`);
  await page.evaluate(() => window.percent(40));
  assert.equal((await frames(page, 32)).at(-1).bar, 0.4, '讀條跟著地圖載入進度（40%）');
  assert.equal(await page.evaluate(() => window.loadMap()), 'prt_fild08.rsw');
  const seen = await frames(page, 2496);
  const first = fadesInFromBlack(seen, '第一次進圖');
  assert.ok(first.t <= 64, `載好後幾幀內就換上 ${brief(seen)}`);
  const broke = seen.find(s => s.hole > 0);
  assert.ok(broke && broke.t >= first.t, `畫面就緒後開始裂（不早也不卡住）${brief(seen)}`);
  assert.deepEqual(blackFrames(seen), [], `洞裡黑幀數＝0 ${brief(seen)}`);
  assert.ok(seen.at(-1).hole > 0.2 && !seen.at(-1).holding && seen.at(-1).bar === null && seen.at(-1).busy === null, `裂完、讀條收掉 ${JSON.stringify(seen.at(-1))}`);
};
// 規則 4：等滿 8 秒仍沒好：照常裂開，洞裡是等待畫面＋百分比，讀條還在；之後載好照樣從黑淡入。
const capped = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 7900);
  const before = await look(page);
  assert.ok(before.holding && before.hole === 0, `7.9 秒還在等 ${JSON.stringify(before)}`);
  const seen = await frames(page, 1600);
  assert.ok(!seen.at(-1).holding && seen.at(-1).hole > 0.2, `8 秒到了照常裂開 ${brief(seen)}`);
  assert.deepEqual(blackFrames(seen, before.preparing), [], `逾時後洞裡每幀都有等待畫面 ${brief(seen)}`);
  assert.ok(seen.at(-1).percentDrawn > before.percentDrawn && seen.at(-1).bar > 0, `等待畫面有百分比、眼下讀條還在 ${JSON.stringify(seen.at(-1))}`);
  assert.ok(seen.at(-1).artDrawn > 0, `等待畫面有原廠 loading 圖 ${JSON.stringify(seen.at(-1))}`);
  await page.evaluate(() => window.loadMap());
  fadesInFromBlack(await frames(page, 1200), '逾時後載好');
};
// 規則 4 反向：頁面說不用等（沒有舞台／樹）就照舊立刻裂。
const noWait = async page => {
  await page.click('#odinEyeToggle');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('.odin-eye-post')) && !window.eye.state().holding), true, '按下當下震波就開始（同一個事件裡，不等下一幀）');
  const seen = await frames(page, 400);
  assert.ok(seen.every(s => !s.holding && s.bar === null) && seen.at(-1).hole > 0, `不用等就立刻裂 ${brief(seen)}`);
  assert.ok(seen.at(-1).preparing > 0 && seen.at(-1).artDrawn === 0, `沒在等的「地圖準備中」不放 loading 圖 ${JSON.stringify(seen.at(-1))}`);
};
// 規則 3：關眼保留地圖；再開眼不重載、新的 base 畫過一幀才換上、從黑淡入；另一張地圖才重載；隱藏 5 分鐘釋放。
const reopen = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 2600);
  assert.deepEqual((({ rblShown, loads, parked }) => [rblShown, loads, parked])(await look(page)), [true, 1, false], 'nonvacuous: 開著、載過一次');
  await page.evaluate(() => { window.eye.close(); window.autoBase = false; });
  await tick(page, 1500);
  const kept = await look(page);
  assert.deepEqual([kept.parked, kept.map, kept.rendering, kept.rblShown], [true, 'prt_fild08', false, false], `關眼：地圖留著、畫面迴圈停、畫布藏起 ${JSON.stringify(kept)}`);
  await page.click('#odinEyeToggle');
  const idle = await frames(page, 304); // base 還沒來
  if (process.env.ODIN_SMOOTH_TIMING) console.log('idle', brief(idle), JSON.stringify(idle.at(-1)));
  assert.ok(idle.every(s => !s.rblShown && s.holding), `新的 base 來之前不露出上一次的畫面、也不裂 ${brief(idle)}`);
  await page.evaluate(() => window.base('prt_fild08', 180, 360));
  const seen = await frames(page, 1296);
  const first = fadesInFromBlack(seen, '再次開眼');
  assert.ok(first.t <= 96, `再次開眼 base→換上 ≤ 6 幀（96 ms，不重載）：${first.t} ${brief(seen)}`);
  assert.ok(first.drawnSinceBase >= 1, `換上時 Legacy 已經畫過這次的畫面 ${JSON.stringify(first)}`);
  assert.deepEqual([first.loads, first.hero], [1, [180, 360]], '沒有再要求載圖，主角在新位置');
  assert.deepEqual(blackFrames(seen), [], `洞裡黑幀數＝0 ${brief(seen)}`);
  // 分頁隱藏：開著眼時不算；關眼後隱藏不到 5 分鐘不放、看得見不放、滿 5 分鐘才放。
  await page.evaluate(() => window.eye.close());
  await tick(page, 1500);
  const hide = hidden => page.evaluate(value => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => value }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await hide(false);
  await tick(page, 59 * 60000); // D31（R3 授權此條；R4c 使用者定 M15＝60 分鐘）：看得見的分頁關眼未滿 60 分鐘不釋放；滿 60 分鐘見 closeWhileVisible
  assert.equal((await look(page)).parked, true, '看得見的分頁關眼 59 分鐘不釋放');
  await hide(true);
  await tick(page, 4 * 60000);
  assert.equal((await look(page)).parked, true, '關眼中轉隱藏：從隱藏起算 5 分鐘，4 分鐘還留著（不是接著 60 分鐘那個計時）');
  await hide(false);
  await hide(true);
  await tick(page, 4.9 * 60000);
  assert.equal((await look(page)).parked, true, '回來過就重新計時');
  await tick(page, 0.2 * 60000);
  const freed = await look(page);
  assert.deepEqual([freed.parked, freed.map], [false, null], `隱藏滿 5 分鐘釋放 ${JSON.stringify(freed)}`);
};
// R3 審查 2(d)：分頁已經隱藏時才關眼（不會再有 visibilitychange）——一樣滿 5 分鐘釋放。
const closeWhileHidden = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 2600);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.evaluate(() => window.eye.close());
  await tick(page, 1500);
  assert.equal((await look(page)).parked, true, 'nonvacuous: 隱藏中關眼一樣先留著');
  await tick(page, 4.9 * 60000);
  assert.equal((await look(page)).parked, true, '隱藏中關眼 4.9 分鐘還留著');
  await tick(page, 0.2 * 60000);
  const freed = await look(page);
  assert.deepEqual([freed.parked, freed.map], [false, null], `隱藏中關眼滿 5 分鐘也釋放 ${JSON.stringify(freed)}`);
};
// G8L-211 M15（R4c 使用者 12/18「不要太快，至少一小時」）：看得見的分頁關眼（玩過的圖）滿 60 分鐘走同一條釋放路徑；59 分鐘不放。
const closeWhileVisible = async page => {
  await openOnA(page);
  await page.evaluate(() => window.eye.close());
  await tick(page, 1500);
  assert.equal((await look(page)).parked, true, 'nonvacuous: 看得見的分頁關眼先留著');
  await tick(page, 59 * 60000);
  assert.equal((await look(page)).parked, true, '看得見的分頁關眼 59 分鐘還留著');
  await tick(page, 1.1 * 60000);
  const freed = await look(page);
  assert.deepEqual([freed.parked, freed.map], [false, null], `看得見的分頁關眼滿 60 分鐘釋放 ${JSON.stringify(freed)}`);
};
// mem-idle 4：預載（prime，還沒有 base 進來）不碰——玩過再關後改預載另一張，看得見的分頁各 61 分鐘都留著（載入中與載好都一樣）。
const primeVisibleKept = async page => {
  await openOnA(page);
  await page.evaluate(() => { window.eye.close(); window.autoBase = false; });
  await tick(page, 1500);
  await page.evaluate(() => window.stage.prime('pay_fild01'));
  await tick(page, 61 * 60000);
  const loading = await look(page);
  assert.deepEqual([loading.parked, loading.map], [true, 'pay_fild01'], `預載載入中不釋放 ${JSON.stringify(loading)}`);
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  await tick(page, 61 * 60000);
  const kept = await look(page);
  assert.deepEqual([kept.parked, kept.map, kept.loads], [true, 'pay_fild01', 2], `預載載好也不釋放 ${JSON.stringify(kept)}`);
};
// R3 審查 2(a)：等第一幀（蓄力中）按鈕不鎖、不變淡；再按一下是關眼（不是全開）。
const closeWhileHolding = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 600);
  const held = await page.evaluate(() => ({ holding: window.eye.state().holding, disabled: document.getElementById('odinEyeToggle').disabled, title: document.getElementById('odinEyeToggle').title }));
  assert.deepEqual(held, { holding: true, disabled: false, title: '關閉奧丁之眼' }, `蓄力中按鈕可按、提示是關眼 ${JSON.stringify(held)}`);
  await page.click('#odinEyeToggle', { force: true });
  const after = await page.evaluate(() => window.eye.state());
  assert.deepEqual([after.open, after.phase, after.holding], [false, 'closing', false], `蓄力中按下就關眼 ${JSON.stringify(after)}`);
  await tick(page, 1500);
  assert.equal((await page.evaluate(() => window.eye.state())).phase, 'closed', '關眼收完');
};
// 規則 3：留著的地圖遇到另一張地圖的 base 才換（原廠 setMap 會釋放舊圖）。
const otherMap = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 2600);
  await page.evaluate(() => { window.eye.close(); window.autoBase = false; });
  await tick(page, 1500);
  await page.click('#odinEyeToggle');
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  const seen = await frames(page, 304);
  assert.ok(seen.every(s => !s.rblShown) && seen.at(-1).loads === 2 && seen.at(-1).parked === false, `另一張地圖要重載、舊畫面不露出 ${JSON.stringify(seen.at(-1))}`);
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  fadesInFromBlack(await frames(page, 1296), '換圖後');
};

// 規則 1 的邊界：上一張地圖還在從黑淡入（0.5 秒內）就來了另一張地圖的 base——照常載新圖，舞台不出錯（黑幕就排在畫布旁邊，換圖時會被拿掉）。
const mapChangeDuringReveal = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 96);
  const mid = await page.evaluate(() => window.look());
  assert.ok(mid.veil > 0.3 && mid.veil < 1, `上一張的黑幕還在淡出 ${JSON.stringify(mid)}`);
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  const seen = await page.evaluate(() => window.look());
  assert.deepEqual([seen.failure, seen.feed.failed, seen.map, seen.loads], [null, null, 'pay_fild01', 2], `淡入中換圖：舞台沒出錯、要了新地圖 ${JSON.stringify(seen)}`);
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  fadesInFromBlack(await frames(page, 1296), '淡入中換圖後');
};

// 同一張地圖的瞬移在淡入途中到達：黑幕從目前的深度接著淡到黑（原廠 UI/Background.js:342-358），不先被拿掉重來。
const teleportDuringReveal = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 96);
  const mid = await page.evaluate(() => window.look());
  assert.ok(mid.veil > 0.3 && mid.veil < 1, `上一張的黑幕還在淡出 ${JSON.stringify(mid)}`);
  await page.evaluate(() => window.base('prt_fild08', 180, 380));
  const seen = await frames(page, 96);
  assert.ok(seen.every(s => s.veil >= mid.veil - 0.05), `同圖瞬移：黑幕從目前的深度接著變黑，沒有先亮一下 ${mid.veil} ${brief(seen)}`);
  assert.deepEqual([seen.at(-1).failure, seen.at(-1).loads], [null, 1], '同圖不重載');
};

// 規則 3 反向：還在載入就關眼，不留（照舊取消載入、整張釋放）；再開眼重新載。
const closeWhileLoading = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.eye.close());
  await tick(page, 1500);
  const left = await look(page);
  assert.deepEqual([left.parked, left.map, left.loads], [false, null, 1], `載入中關眼不保留 ${JSON.stringify(left)}`);
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  assert.equal((await look(page)).loads, 2, '再開眼重新要求載圖');
  assert.equal(await page.evaluate(() => window.loadMap()), 'prt_fild08.rsw');
  fadesInFromBlack(await frames(page, 1296), '重新載好');
};

// 規則 1 的例外：城鎮探索換圖（#748：舞台 arm 過）有原廠 loading 圖擋著，照原廠整段——淡到黑、黑的時候拿掉圖、再淡出（UI/Background.js:339-372）。
const exploreChange = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 2600);
  await page.evaluate(() => { window.stage.exploreLoading(5000, '斐揚'); window.base('pay_fild01', 100, 100); });
  const up = await frames(page, 64);
  assert.ok(up.at(-1).loadingScreen, `探索換圖有 loading 圖 ${JSON.stringify(up.at(-1))}`);
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  const seen = await frames(page, 1296), top = seen.reduce((a, b) => ((b.veil ?? 0) > (a.veil ?? 0) ? b : a));
  assert.ok(seen[0].veil < 0.2 && top.veil >= 0.99 && top.t >= 450 && top.t <= 600, `有 loading 圖時照原廠先淡到黑 ${brief(seen)}`);
  assert.ok(seen.find(s => s.t === top.t - 64).loadingScreen && !seen.at(-1).loadingScreen && seen.at(-1).veil === null, `黑的時候才拿掉 loading 圖，之後淡出 ${brief(seen)}`);
};

// R41 整合：上一張的黑幕還在淡出時，探索換圖（已 arm，cover() 不接手黑幕）換到新圖：舞台先拿掉淡出中的黑幕再把畫布移開，
// 否則 setLoading 拿掉的黑幕正是畫布要插回去的位置（insertBefore 失敗）。#836 起一般換圖由 cover() 接手黑幕，只剩這條路徑看得到這行。
const exploreDuringReveal = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 96);
  const mid = await page.evaluate(() => window.look());
  assert.ok(mid.veil > 0.3 && mid.veil < 1, `上一張的黑幕還在淡出 ${JSON.stringify(mid)}`);
  await page.evaluate(() => { window.stage.exploreLoading(5000, '斐揚'); window.base('pay_fild01', 100, 100); });
  const seen = await page.evaluate(() => window.look());
  assert.deepEqual([seen.failure, seen.feed.failed, seen.map, seen.loads], [null, null, 'pay_fild01', 2], `淡入中探索換圖：舞台沒出錯、要了新地圖 ${JSON.stringify(seen)}`);
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
};

// bridge-hold R4：彩虹橋過場一開始就讓引擎先載目的地（stage.prime）。眼開著在 A 圖 → prime(B)：要求載 B、舊圖的事件不再套用；
// Native 的 B base 在載入中到 → 不再要一次，載好主角就在新位置、從黑淡入；base 在載好之後才到 → 同圖路徑、≤6 幀換上、不重載。
const openOnA = async page => {
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  await page.evaluate(() => window.loadMap());
  await tick(page, 2600);
  assert.deepEqual((({ rblShown, loads }) => [rblShown, loads])(await look(page)), [true, 1], 'nonvacuous: 眼開著、A 圖畫好');
};
const primeThenBase = async page => {
  await openOnA(page);
  await page.evaluate(() => window.stage.prime('pay_fild01'));
  const loading = await look(page);
  assert.deepEqual([loading.loads, loading.map, loading.parked, loading.active, await page.evaluate(() => window.stage.mapState('pay_fild01'))], [2, 'pay_fild01', true, false, 'loading'], `過場一開始引擎就載目的地 ${JSON.stringify(loading)}`);
  assert.equal(await page.evaluate(() => window.feedEvent()), false, '先載的期間舊圖的事件不套用');
  assert.equal(await page.evaluate(() => window.stage.loading()), true, 'R5：Legacy 在載地圖（預載讓路）');
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  await tick(page, 64);
  const kept = await look(page);
  assert.equal(await page.evaluate(() => window.stage.loading()), false, 'R5：載完就不算在載');
  assert.deepEqual([kept.rendering, kept.parked, kept.ready, await page.evaluate(() => window.stage.mapState('pay_fild01'))], [false, true, false, 'ready'], `載好：留著、不空轉畫面迴圈、還沒畫過所以不算第一幀 ${JSON.stringify(kept)}`);
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  const seen = await frames(page, 1296);
  const first = fadesInFromBlack(seen, '過場先載後 base 到');
  assert.ok(first.t <= 96, `base→換上 ≤ 6 幀（不重載）：${first.t} ${brief(seen)}`);
  assert.deepEqual([first.loads, first.hero], [2, [100, 100]], '沒有再要求載圖，主角在新位置');
};
const baseWhilePriming = async page => {
  await openOnA(page);
  await page.evaluate(() => window.stage.prime('pay_fild01'));
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  assert.equal((await look(page)).loads, 2, '載入中 base 到：不再要一次');
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  const first = fadesInFromBlack(await frames(page, 1296), '先載途中 base 到');
  assert.deepEqual([first.loads, first.hero, first.parked], [2, [100, 100], false], `載好就是這個 base 的畫面 ${JSON.stringify(first)}`);
};
const otherBaseWhilePriming = async page => {
  await openOnA(page);
  await page.evaluate(() => window.stage.prime('pay_fild01'));
  await page.evaluate(() => window.base('prt_fild08', 120, 120));
  assert.equal((await look(page)).loads, 3, 'base 是另一張圖：放掉先載的、改載這張');
  assert.equal(await page.evaluate(() => window.loadMap()), 'prt_fild08.rsw');
  const first = fadesInFromBlack(await frames(page, 1296), '先載的不是 base 那張');
  assert.deepEqual([first.map, first.hero], ['prt_fild08', [120, 120]], `換成 base 的地圖 ${JSON.stringify(first)}`);
};
const primeClosed = async page => {
  await openOnA(page);
  await page.evaluate(() => { window.eye.close(); window.autoBase = false; });
  await tick(page, 1500);
  await page.evaluate(() => window.stage.prime('pay_fild01'));
  assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
  await tick(page, 64);
  const kept = await look(page);
  assert.deepEqual([kept.parked, kept.map, kept.rendering, kept.loads], [true, 'pay_fild01', false, 2], `關著眼也先載好留著（只留一張）${JSON.stringify(kept)}`);
  await page.click('#odinEyeToggle');
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  const first = fadesInFromBlack(await frames(page, 1296), '關眼先載後開眼');
  assert.deepEqual([first.loads, first.t <= 96], [2, true], `再開眼不重載 ${first.t}`);
};
// 舞台還沒進過任何地圖（只閒置預熱過）就先載：一樣留著、不空轉，之後開眼不重載。
const primeFresh = async page => {
  await page.evaluate(() => { window.autoBase = false; window.stage.prime('pay_fild01'); });
  assert.equal(await page.evaluate(() => { try { return window.loadMap(); } catch (error) { return String(error); } }), 'pay_fild01.rsw', '載完不出錯（還沒有主角也一樣）');
  await tick(page, 64);
  const kept = await look(page);
  assert.deepEqual([kept.parked, kept.map, kept.rendering, kept.active], [true, 'pay_fild01', false, false], `沒進過地圖也先載好留著 ${JSON.stringify(kept)}`);
  await page.click('#odinEyeToggle');
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  const first = fadesInFromBlack(await frames(page, 1296), '先載後第一次開眼');
  assert.deepEqual([first.loads, first.hero], [1, [100, 100]], `第一次開眼不重載 ${JSON.stringify(first)}`);
};
// G8L-211 R2：記住開眼的人重整時舞台先 prime（app.js primeOdinMapEarly），主角要等 base 才建立；這時推來帶外觀的狀態（app.js applyStateBody）
// 不能丟錯（R88：updateSelfLook 讀 null 的 self.cls → TypeError）。外觀不丟：base 建主角時照頁面最新外觀穿（enter: selfLook）。
const primeLookBeforeHero = async page => {
  await page.evaluate(() => { window.autoBase = false; window.stage.prime('pay_fild01'); });
  const thrown = await page.evaluate(() => { try { window.stage.updateSelfLook({ job: 0, sex: 1, hair: 2 }); return null; } catch (error) { return String(error); } });
  assert.equal(thrown, null, `主角還沒建立時更新外觀不丟錯 ${thrown}`);
  await page.evaluate(() => window.loadMap());
  await tick(page, 64);
  await page.click('#odinEyeToggle');
  await page.evaluate(() => window.base('pay_fild01', 100, 100));
  const first = fadesInFromBlack(await frames(page, 1296), 'prime 後先更新外觀再開眼');
  assert.deepEqual([first.loads, first.hero], [1, [100, 100]], `之後 base 照常建主角、不重載 ${JSON.stringify(first)}`);
};
// g211-swarm-ready：關著的那段時間、剛打開的卡頓都不是「慢」：畫面增強（降了不回升）、怪群上限都不降級。這頁的地圖沒有地形，原廠畫地面那一步會丟錯、不管它，要的是它前面的量測。
const reopenNotSlow = async page => {
  await openOnA(page);
  await page.evaluate(async () => {
    const [E, G, D, R] = await Promise.all(['Renderer/EntityManager.js', 'Renderer/Map/Ground.js', 'Renderer/Effects/Damage.js', 'Renderer/Renderer.js'].map(p => import('/vendor/rbl/' + p).then(m => m.default))), render = E.render;
    E.render = function (gl, view, projection, fog, ...rest) { const out = render.call(this, gl, view, projection, fog, ...rest); try { G.render(gl, view, projection, null, { exist: false, near: 1, far: 2, color: [0, 0, 0] }, { direction: [-0.5, -0.7, -0.5] }); } catch { /* 沒有地形 */ } D.render(gl, view, projection, fog, R.tick); return out; };
    window.levels = async () => [window.stage.diagnostics().gfx.level, (await import('/odin-mob-swarm.mjs')).MOB_SWARM.last.state().level, window.stage.diagnostics().gfx.frame];
  });
  await tick(page, 5000);
  const [gfx, mobs, frame] = await page.evaluate(() => window.levels());
  assert.deepEqual([gfx, mobs, frame > 200], [1, 0, true], `nonvacuous: 兩支都在量 ${frame}`);
  await page.evaluate(() => { window.eye.close(); window.autoBase = false; });
  await page.clock.fastForward(8000);
  await page.click('#odinEyeToggle');
  await page.evaluate(() => window.base('prt_fild08', 180, 360));
  for (let i = 0; i < 3; i++) await page.clock.fastForward(900); // 剛打開的卡頓：連續幾格 0.9 秒
  await tick(page, 160);
  const after = await page.evaluate(() => window.levels());
  assert.deepEqual([after[0], after[1], after[2] > frame], [1, 0, true], `關眼再開之後沒有降級 ${JSON.stringify(after)}`);
  await tick(page, 3000); for (let i = 0; i < 6; i++) await page.clock.fastForward(1000); // 真的一直卡（1 fps）：兩支都要降
  const slow = await page.evaluate(() => window.levels());
  assert.ok(slow[0] > 1 && slow[1] > 0, `真的卡就要降 ${JSON.stringify(slow)}`);
};
const primeUnknown = async page => {
  await openOnA(page);
  await page.evaluate(() => window.stage.prime('xmas'));
  const same = await look(page);
  assert.deepEqual([same.loads, same.map, same.rblShown, await page.evaluate(() => window.stage.mapState('xmas'))], [1, 'prt_fild08', true, null], `樹裡沒有的地圖不先載、不動目前畫面 ${JSON.stringify(same)}`);
};

const NO_WAIT = () => { window.wait = false; };
const STAGE = '/odin-rbl-stage.mjs', EYE = '/odin-eye.js', SHELL = '/vendor/rbl/__stubs__/UI/Background.js';
const BAD = {
  // 規則 1
  fadeToBlackFirst: [mutant(SHELL, 'if (reveal) {', 'if (false) {'), null, firstOpen],
  revealNeverAsked: [mutant(STAGE, 'Background.reveal = !teleport || parked;', 'Background.reveal = false;'), null, firstOpen],
  revealOnlyFirstMap: [mutant(STAGE, 'Background.reveal = !teleport || parked;', 'Background.reveal = !teleport;'), null, reopen],
  revealOverLoadingPicture: [mutant(SHELL, 'const reveal = own.reveal && !screen;', 'const reveal = own.reveal;'), null, exploreChange],
  revealNotBlack: [mutant(SHELL, "veil.style.opacity = '1';", ''), null, firstOpen],
  veilHiddenAtSwap: [mutant(SHELL, 'veil.hidden = canvas.hidden && own.shown?.() !== true;', 'veil.hidden = canvas.hidden;'), null, reopen], // 眼藏過的畫布（再次開眼）才看得出來
  noSync: [mutant(STAGE, 'if (want) Background.sync();', ''), null, reopen],
  veilLeftBesideCanvas: [mutant(STAGE, '    if (!teleport) Background.cancel();\n', ''), null, exploreDuringReveal], // R41：#836 cover() 之後只剩探索換圖這條路
  cancelsTeleportFade: [mutant(STAGE, '    if (!teleport) Background.cancel();\n', '    Background.cancel();\n'), null, teleportDuringReveal],
  // 規則 3
  closeFrees: [mutant(STAGE, '          drain = () => {};\n          leave(true);', '          drain = () => {};\n          leave();'), null, reopen],
  keepsUnloaded: [mutant(STAGE, 'parked = keep && !MapRenderer.loading;', 'parked = keep;'), null, closeWhileLoading],
  staleFrameShown: [mutant(STAGE, 'active: () => map !== null && !parked,', 'active: () => map !== null,'), null, reopen],
  // R41 整合：staleFrameAtBase（刪 'if (parked) drawn = 0;'）自 #840 起是等價變異——關眼重開一律走 Background.behind（眼的 loading 頁後面），
  // ready()／waiting() 都先被 behind 擋住，behind 解除時 Legacy 已畫過這次的畫面；travel 黑幕（behind=false 的唯一路）只在眼開著時才有。
  // 探針（logs/smooth-stale-probe.log）：原碼與變異 base 後 ready() 逐幀完全相同。#840 head 1a4ea8637 同樣存活。程式那行保留（behind 之外的保險）。
  // staleFrameAtBase: [mutant(STAGE, 'if (parked) drawn = 0;', ''), null, reopen],
  reopenIsSlowGfx: [mutant(STAGE, 'gfx?.hold(); mobSwarm.rest(); }', 'mobSwarm.rest(); }'), null, reopenNotSlow],
  reopenIsSlowMobs: [mutant(STAGE, 'gfx?.hold(); mobSwarm.rest(); }', 'gfx?.hold(); }'), null, reopenNotSlow],
  parkedForever: [mutant(STAGE, '    parked = false;\n    if (occluderWas === null)', '    if (occluderWas === null)'), null, reopen],
  freesWhenVisible: [mutant(STAGE, 'if (parked && (played || globalThis.document?.hidden)) parkTimer', 'if (parked) parkTimer'), null, primeVisibleKept], // D31 R3：錨點隨程式改，預載看得見不放
  visibleNeverFrees: [mutant(STAGE, '(played || globalThis.document?.hidden)', 'globalThis.document?.hidden'), null, closeWhileVisible],
  playedNeverSet: [mutant(STAGE, 'mobSwarm.rest(); } played = true;', 'mobSwarm.rest(); }'), null, closeWhileVisible],
  primeKeepsPlayed: [mutant(STAGE, 'played = false; armPark(); looks', 'armPark(); looks'), null, primeVisibleKept],
  primeKeepsTimer: [mutant(STAGE, 'played = false; armPark(); looks', 'played = false; looks'), null, primeVisibleKept],
  hiddenCloseNoTimer: [mutant(STAGE, 'BGM.stop(); armPark(); }', 'BGM.stop(); }'), null, closeWhileHidden],
  timerNotReset: [mutant(STAGE, '    clearTimeout(parkTimer);\n', ''), null, reopen],
  freesTooSoon: [mutant(STAGE, 'const PARK_HIDDEN_MS = 5 * 60 * 1000;', 'const PARK_HIDDEN_MS = 60 * 1000;'), null, reopen],
  neverFrees: [mutant(STAGE, 'if (parked) leave(); }, globalThis.document?.hidden', '}, globalThis.document?.hidden'), null, reopen], // 錨點隨 M15 兩個常數改，意圖不變
  closedTooSoon: [mutant(STAGE, 'const PARK_CLOSED_MS = 60 * 60 * 1000;', 'const PARK_CLOSED_MS = 5 * 60 * 1000;'), null, closeWhileVisible],
  visibleUsesHidden: [mutant(STAGE, 'globalThis.document?.hidden ? PARK_HIDDEN_MS : PARK_CLOSED_MS', 'PARK_HIDDEN_MS'), null, closeWhileVisible],
  hiddenUsesClosed: [mutant(STAGE, 'globalThis.document?.hidden ? PARK_HIDDEN_MS : PARK_CLOSED_MS', 'PARK_CLOSED_MS'), null, reopen],
  hiddenNotRearmed: [mutant(STAGE, "globalThis.document?.addEventListener('visibilitychange', armPark);", ''), null, reopen],
  // 規則 4
  neverHolds: [mutant(EYE, "st.hold = animate && safe(options.sceneWait) === true ? now() : null;", 'st.hold = null;'), null, firstOpen],
  holdIgnoresPage: [mutant(EYE, "st.hold = animate && safe(options.sceneWait) === true ? now() : null;", 'st.hold = animate ? now() : null;'), NO_WAIT, noWait],
  holdForever: [mutant(EYE, 'const HOLD_MAX_MS = 8000;', 'const HOLD_MAX_MS = 80000;'), null, capped],
  holdTooShort: [mutant(EYE, 'const HOLD_MAX_MS = 8000;', 'const HOLD_MAX_MS = 800;'), null, capped],
  holdNotReleased: [mutant(EYE, 'if (waiting && t - st.hold < HOLD_MAX_MS) { st.t0 = t; motionAt = t; return; }', 'if (t - st.hold < HOLD_MAX_MS) { st.t0 = t; motionAt = t; return; }'), null, firstOpen],
  holdNotPinned: [mutant(EYE, '{ st.t0 = t; motionAt = t; return; }', '{ return; }'), null, firstOpen],
  noBar: [mutant(EYE, "button.classList.toggle('is-waiting', pct >= 0);", ''), null, firstOpen],
  barStuck: [mutant(EYE, 'waitBar(waiting ? Math.round(', 'waitBar(st.opened ? Math.round('), null, firstOpen],
  barNoProgress: [mutant(EYE, "button.style?.setProperty?.('--odin-eye-load', String(Math.max(4, pct) / 100));", "button.style?.setProperty?.('--odin-eye-load', '0.04');"), null, firstOpen],
  noBusy: [mutant(EYE, "if (pct >= 0) button.setAttribute('aria-busy', 'true'); else button.removeAttribute?.('aria-busy');", ''), null, firstOpen],
  waitsAfterFirstFrame: [mutant(STAGE, 'waiting: () => feed !== null && (awaited || (map !== null && !(ready && drawn > 0 && !Background.behind))),', 'waiting: () => feed !== null,'), null, firstOpen], // D31 r9: anchor text only
  noWaitBeforeBase: [mutant(STAGE, '(awaited || (map !== null && !(ready && drawn > 0 && !Background.behind)))', '(map !== null && !(ready && drawn > 0 && !Background.behind))'), null, reopen], // D31 r9: anchor text only
  noWaitWhileLoading: [mutant(STAGE, '(awaited || (map !== null && !(ready && drawn > 0 && !Background.behind)))', 'awaited'), null, firstOpen], // D31 r9: anchor text only
  awaitedStuck: [mutant(STAGE, 'const opening = awaited; awaited = false;', 'const opening = awaited;'), null, firstOpen], // D31 r9: anchor text only (#836 folded the line into enter's first line; the anchor had been missing since)
  capShowsNoPicture: [mutant(EYE, "const art = st.waitPct >= 0 ? safe(() => options.legacyScene?.()?.loadingImage?.()) : null;", 'const art = null;'), null, capped],
  pictureWithoutWait: [mutant(EYE, "const art = st.waitPct >= 0 ? safe(() => options.legacyScene?.()?.loadingImage?.()) : null;", 'const art = safe(() => options.legacyScene?.()?.loadingImage?.());'), NO_WAIT, noWait],
  holdLocksButton: [mutant(EYE, 'const busy = () => st.hold === null && (', 'const busy = () => (true) && ('), null, closeWhileHolding],
  holdTapGoesFull: [mutant(EYE, 'st.closeAt === null && st.hold === null) full();', 'st.closeAt === null) full();'), null, closeWhileHolding],
  holdTitleFull: [mutant(EYE, 'st.closeAt !== null || st.hold !== null ? ', 'st.closeAt !== null ? '), null, closeWhileHolding],
  // bridge-hold R4
  primeUnscoped: [mutant(STAGE, "if (!scope?.maps?.includes(name) || map === name) return;", 'if (map === name) return;'), null, primeUnknown],
  primeFeedsOld: [mutant(STAGE, 'if (map === null || parked) return false;', 'if (map === null) return false;'), null, primeThenBase],
  primeKeepsRendering: [mutant(STAGE, 'queueMicrotask(() => { Renderer.stop(); BGM.stop(); SoundManager.stop(); armPark(); if (covered) Background.cover(); });', ''), null, primeThenBase], // D31 r9: anchor text only (stale since #838)
  primeNoHero: [mutant(STAGE, '    Session.Entity ??= new Entity();', '    void 0;'), null, primeFresh], // D31 r9: anchor text only (stale since #838)
  primeKeepsDrawn: [mutant(STAGE, 'parked = true; drawn = 0; // ready()', 'parked = true; // ready()'), null, primeThenBase],
  primeNotParked: [mutant(STAGE, 'map = name; ready = false; parked = true;', 'map = name; ready = false; parked = false;'), null, primeFresh],
  primeNeverReady: [mutant(STAGE, '      ready = true; looks = preloadLooks({ rows: name', '      looks = preloadLooks({ rows: name'), null, primeThenBase], // D31 r9: anchor text only (stale since #838)
  primeFadesToBlack: [mutant(STAGE, '    Background.reveal = true; // nothing', '    Background.reveal = false; // nothing'), null, primeThenBase], // D31 r9: anchor text only (stale since #838)
  otherLoadKept: [mutant(STAGE, '    if (MapRenderer.loading && map !== frame.map) MapRenderer.cancelLoad();\n', ''), null, otherBaseWhilePriming],
  stateIgnoresMap: [mutant(STAGE, "mapState: name => (map !== name ? null :", 'mapState: name => (false ? null :'), null, primeUnknown],
  loadingNever: [mutant(STAGE, 'loading: () => MapRenderer.loading === true,', 'loading: () => false,'), null, primeThenBase],
  loadingAlways: [mutant(STAGE, 'loading: () => MapRenderer.loading === true,', 'loading: () => true,'), null, primeThenBase],
  primeLookNoSelf: [mutant(STAGE, 'if (map === null || !self) return;', 'if (map === null) return;'), null, primeLookBeforeHero],
  stateReadyEarly: [mutant(STAGE, "ready && !looks ? 'ready' : 'loading'", "'ready'"), null, primeThenBase], // D31 r9: anchor text only (stale since R7 added !looks)
  capShowsNoPercent: [mutant(EYE, 'if (st.waitPct >= 0) { ctx.fillText(`${p}%`, W - 16, 26);', 'if (false) { ctx.fillText(`${p}%`, W - 16, 26);'), null, capped],
};
void test('眼＋舞台：第一次開眼等第一幀才裂、從黑淡入；逾時有等待畫面；關眼保留地圖、再開不重載；每個判斷的變異必須紅', { timeout: 1800000 }, () => withEyeServer(async server => {
  for (const [setup, check] of [[null, firstOpen], [null, capped], [NO_WAIT, noWait], [null, reopen], [null, reopenNotSlow], [null, otherMap], [null, closeWhileLoading], [null, exploreChange], [null, mapChangeDuringReveal], [null, exploreDuringReveal], [null, teleportDuringReveal], [null, closeWhileHidden], [null, closeWhileVisible], [null, primeVisibleKept], [null, closeWhileHolding], [null, primeThenBase], [null, baseWhilePriming], [null, otherBaseWhilePriming], [null, primeClosed], [null, primeUnknown], [null, primeFresh], [null, primeLookBeforeHero]]) {
    if (process.env.ODIN_SMOOTH_ONLY && process.env.ODIN_SMOOTH_ONLY !== check.name) continue;
    const t0 = Date.now();
    await eye(server, null, setup, check);
    console.log(`${check.name} ok ${Date.now() - t0} ms`);
  }
  const only = process.env.ODIN_SMOOTH_MUTANT;
  for (const [name, [sources, setup, check]] of Object.entries(BAD)) {
    if (only && !new RegExp(only).test(name)) continue;
    const t0 = Date.now();
    await assert.rejects(() => eye(server, sources, setup, check), red(name), `mutant ${name} survived`);
    console.log(`mutant ${name} ${Date.now() - t0} ms`);
  }
}));
