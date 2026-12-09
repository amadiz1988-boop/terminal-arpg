// G8L-211 同圖瞬移（蒼蠅翅膀等）的黑畫面過場。原廠 MapRenderer.js:238-252 Background.remove(cb) → UI/Background.js:339-372 transition()：
// 黑幕 0.5 秒淡入、全黑時才回呼（重設位置）、0.5 秒淡出。眼的外殼 odin-rbl-env/Background.js 照做，只蓋眼的畫布區。
// 真 Chromium＋真外殼原始碼＋Playwright 手動時鐘（不 sleep）。每條規則有變異（改壞外殼原文）必須紅。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { RECORD_PATH, sha256 } from './lib/odin-rbl-assets.mjs';

const ENV = join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-rbl-env');
const SHELL = readFileSync(join(ENV, 'Background.js'), 'utf8').replaceAll('\r\n', '\n');
const STUB = readFileSync(join(ENV, '_stub.js'), 'utf8');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const mutate = (from, to) => { assert.equal(SHELL.split(from).length, 2, `mutation anchor: ${from}`); return SHELL.replace(from, to); };
const PAGE = '<!doctype html><body style="margin:0"><div style="position:relative;width:400px;height:300px"><canvas id="c" style="position:absolute;left:10px;top:20px;width:200px;height:100px"></canvas></div>';

async function run(source, script) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 300 } });
  const page = await ctx.newPage();
  await page.route('http://t/**', route => {
    const u = route.request().url();
    if (u.endsWith('/Background.js')) return route.fulfill({ contentType: 'text/javascript', body: source });
    if (u.endsWith('/_stub.js')) return route.fulfill({ contentType: 'text/javascript', body: STUB });
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });
  await page.clock.install({ time: 0 });
  await page.goto('http://t/');
  await page.evaluate(async () => {
    const m = await import('http://t/Background.js');
    window.B = m.default;
    window.B.host = () => document.getElementById('c');
    window.log = [];
    window.veil = () => {
      const v = document.querySelector('.odin-eye-veil');
      return v ? { op: +v.style.opacity, parentIsBody: v.parentNode === document.body, left: v.style.left, w: v.style.width } : null;
    };
  });
  try { return await script(page); } finally { await ctx.close(); }
}
const tick = (page, ms) => page.clock.runFor(ms);
const veil = page => page.evaluate(() => window.veil());
const logOf = page => page.evaluate(() => window.log);
const near = (v, want, why, tol = 0.06) => assert.ok(v && Math.abs(v.op - want) < tol, `${why}: ${JSON.stringify(v)}`);

// 規則 1：約 500ms 淡入，回呼在全黑時才跑，之後約 500ms 淡出並拆掉遮罩；遮罩只在眼的畫布區。
const timeline = async page => {
  await page.evaluate(() => window.B.remove(() => { window.log.push({ at: performance.now(), op: window.veil()?.op }); }));
  await tick(page, 16);
  assert.deepEqual(await logOf(page), [], '淡入一開始還沒回呼');
  await tick(page, 234);
  near(await veil(page), 0.5, '250ms 半黑');
  assert.deepEqual(await logOf(page), [], '半黑時不得回呼');
  await tick(page, 300);
  const log = await logOf(page);
  assert.equal(log.length, 1, '全黑後回呼一次');
  assert.ok(log[0].op >= 0.99 && log[0].at >= 490 && log[0].at <= 620, `回呼時機/不透明度 ${JSON.stringify(log)}`);
  const v = await veil(page);
  assert.equal(v.parentIsBody, false);
  assert.equal(v.left, '10px');
  assert.equal(v.w, '200px');
  const now = await page.evaluate(() => performance.now());
  await tick(page, log[0].at + 250 - now);
  near(await veil(page), 0.5, '回呼後 250ms 淡出到半黑', 0.15);
  await tick(page, 400);
  assert.equal(await veil(page), null, '淡出完成後遮罩拆掉');
};
void test('同圖瞬移：黑幕 500ms 淡入、全黑回呼、500ms 淡出，只蓋眼的畫布', () => run(SHELL, timeline));

// 規則 2：連續瞬移——第一次的回呼丟掉（原廠 stop），第二次從目前黑度接著走，只回呼一次、遮罩收乾淨。
const twice = async page => {
  await page.evaluate(() => window.B.remove(() => window.log.push('a')));
  await tick(page, 250);
  await page.evaluate(() => window.B.remove(() => window.log.push('b')));
  await tick(page, 600);
  assert.deepEqual(await logOf(page), ['b'], '只有第二次回呼');
  await tick(page, 600);
  assert.equal(await veil(page), null);
};
void test('同圖瞬移：連續兩次只回呼最後一次並收乾淨', () => run(SHELL, twice));

// 規則 3：過場中關眼／換圖（cancel）——不再回呼（否則會重啟畫面迴圈），遮罩拆掉。
const closed = async page => {
  await page.evaluate(() => window.B.remove(() => window.log.push('late')));
  await tick(page, 250);
  await page.evaluate(() => window.B.cancel());
  assert.equal(await veil(page), null, 'cancel 後遮罩拆掉');
  await tick(page, 2000);
  assert.deepEqual(await logOf(page), [], 'cancel 後不得回呼');
  await page.evaluate(() => { window.B.remove(() => window.log.push('x')); window.B.setLoading(() => window.log.push('loading')); });
  await tick(page, 2000);
  assert.deepEqual(await logOf(page), ['loading'], '換圖中斷：只剩換圖回呼');
  assert.equal(await veil(page), null);
};
void test('同圖瞬移：過場中關眼或換圖，不回呼、不留遮罩', () => run(SHELL, closed));

void test('沒有眼的畫布時立刻回呼', () => run(SHELL, async page => {
  const n = await page.evaluate(() => { window.B.host = null; let k = 0; window.B.remove(() => k++); return k; });
  assert.equal(n, 1);
}));

// R20（12/08 中控）：沉浸模式的同圖瞬移改硬切——舞台設 cut，下一次 remove 立刻回呼、不出黑幕；只用一次，下一次照原廠淡黑；
// 過場中來的硬切把淡黑收掉；剛進圖的揭露（reveal）不受 cut 影響。上帝視角（沒設 cut）維持原廠淡黑（上面 timeline）。
const hardCut = async page => {
  const first = await page.evaluate(() => { window.B.cut = true; let k = 0; window.B.remove(() => k++); return { k, v: window.veil() }; });
  assert.deepEqual(first, { k: 1, v: null }, '硬切：當場回呼、沒有黑幕');
  await tick(page, 600);
  assert.equal(await veil(page), null, '硬切之後也沒有黑幕');
  await page.evaluate(() => window.B.remove(() => window.log.push('fade')));
  await tick(page, 250);
  near(await veil(page), 0.5, 'cut 只用一次：下一次照原廠淡黑');
  const mid = await page.evaluate(() => { window.B.cut = true; let k = 0; window.B.remove(() => k++); return { k, v: window.veil() }; });
  assert.deepEqual(mid, { k: 1, v: null }, '淡黑中來的硬切：當場回呼、黑幕收掉');
  assert.equal(await page.evaluate(() => { window.B.sync(); return window.veil(); }), null, '硬切後眼的 sync（Background.sync）不得把半黑的黑幕放回來');
  await tick(page, 1200);
  assert.deepEqual([await logOf(page), await veil(page)], [[], null], '被硬切取代的淡黑不再回呼、不留黑幕');
  const reveal = await page.evaluate(() => { window.B.cut = true; window.B.reveal = true; let k = 0; window.B.remove(() => k++); return k; });
  assert.equal(reveal, 1, '揭露：當場回呼');
  await tick(page, 16);
  near(await veil(page), 0.97, '剛進圖的揭露照舊從全黑淡出');
  await tick(page, 600);
  await page.evaluate(() => window.B.remove(() => window.log.push('after-reveal')));
  await tick(page, 250);
  near(await veil(page), 0.5, '揭露時一起清掉 cut：下一次照原廠淡黑');
};
void test('R20 沉浸模式同圖瞬移：硬切不淡黑、只用一次、蓋掉進行中的淡黑、揭露不受影響', () => run(SHELL, hardCut));

// web-perf-bisect r5（中控 12/09，原廠 MapRenderer.js:630-650「先畫幾幀再收」）：舞台設了 settled 時，剛進圖的揭露停在全黑，
// 直到 settled() 為真、至少 3 幀、連續 2 幀間隔 <50 ms（第一批畫面的尖峰過了），最多 2.5 秒；held 記這次停了幾毫秒。沒設 settled 照舊當場淡出（上面 hardCut）。
const held = async page => {
  const k = await page.evaluate(() => { window.ok = false; window.B.settled = () => window.ok; window.B.reveal = true; let n = 0; window.B.remove(() => n++); return n; });
  assert.equal(k, 1, '揭露：當場回呼（Legacy 才會開始畫）');
  await tick(page, 800);
  near(await veil(page), 1, '還沒 settled：全黑', 0.02);
  // 一個 200 ms 的長幀：下一幀讀到的 performance.now() 多 200 ms
  await page.evaluate(() => { const real = performance.now.bind(performance); performance.now = () => real() + 200; window.ok = true; });
  await tick(page, 16);
  assert.equal(await page.evaluate(() => window.B.held), 0, '長幀之後還要連續兩幀順才收');
  await tick(page, 300);
  const mid = await veil(page);
  assert.ok(mid && mid.op < 0.9, `順了：開始淡出 ${JSON.stringify(mid)}`);
  const ms = await page.evaluate(() => window.B.held);
  assert.ok(ms >= 1000 && ms < 1100, `held 記停黑的毫秒 ${ms}`);
  await tick(page, 600);
  assert.equal(await veil(page), null, '淡出完拆掉');
  await page.evaluate(() => { window.ok = false; window.B.reveal = true; window.B.remove(() => {}); });
  await tick(page, 2400);
  near(await veil(page), 1, '2.4 秒仍全黑', 0.02);
  await tick(page, 400);
  const capped = await veil(page);
  assert.ok(capped && capped.op < 0.9, `最多 2.5 秒就收 ${JSON.stringify(capped)}`);
  const cap = await page.evaluate(() => window.B.held);
  assert.ok(cap >= 2500 && cap < 2540, `上限 held ${cap}`);
  await page.evaluate(() => { window.ok = true; window.B.held = 0; window.B.reveal = true; window.B.remove(() => {}); });
  await tick(page, 32); // 16 ms 一格：32 ms 內最多 2 幀
  assert.equal(await page.evaluate(() => window.B.held), 0, '一開始就 settled 也至少 3 幀才收');
  await page.evaluate(() => { window.ok = false; window.B.reveal = true; window.B.remove(() => {}); window.B.cancel(); });
  await tick(page, 2000);
  assert.equal(await veil(page), null, '停黑中關眼／換圖：遮罩拆掉、不再回來');
};
void test('r5 抵達遮罩：剛進圖停黑到 settled＋畫順（至少 3 幀、連 2 幀 <50ms），最多 2.5 秒', () => run(SHELL, held));

// 變異：每個改壞外殼一處，對應的判定必須紅。
const BAD = {
  holdIgnored: [mutate("if (typeof own.settled === 'function') anim = hold(out); else out();", 'out();'), held],
  holdNoSettled: [mutate('calm >= 2 && own.settled())', 'calm >= 2)'), held],
  holdNoCalm: [mutate('calm >= 2 && own.settled())', 'own.settled())'), held],
  holdCalmNotReset: [mutate('calm = now - last < HOLD.smooth ? calm + 1 : 0;', 'calm++;'), held],
  holdNoFrames: [mutate('(n >= HOLD.frames && calm', '(calm'), held],
  holdNoCap: [mutate('now - t0 >= HOLD.max || ', ''), held],
  holdCap3s: [mutate('max: 2500 }', 'max: 3000 }'), held],
  holdCap2s: [mutate('max: 2500 }', 'max: 2000 }'), held],
  holdNotRecorded: [mutate('own.held = now - t0; done();', 'done();'), held],
  holdCancelIgnored: [mutate('    if (run.cancelled) return;\n    const now = performance.now();', '    const now = performance.now();'), held],
  instant: [mutate("typeof requestAnimationFrame !== 'function' ||", 'true ||'), timeline],
  callbackEarly: [mutate('const mine = anim = fade(1, () => {\n      cb?.();', 'cb?.();\n    const mine = anim = fade(1, () => {'), timeline],
  noFadeOut: [mutate('anim = fade(0.01, () => { anim = null; drop(); });', 'anim = null; drop();'), timeline],
  shortFade: [mutate('const DURATION = 500;', 'const DURATION = 100;'), timeline],
  wholePage: [mutate('canvas.after(veil);', 'document.body.append(veil);'), timeline],
  cancelKeepsCallback: [mutate('cancel() { if (anim) anim.cancelled = true; anim = null; drop();', 'cancel() { anim = null; drop();'), closed],
  keepsFirstCallback: [mutate('    if (anim) anim.cancelled = true;\n', ''), twice],
  cutIgnored: [mutate('    if (cut) { own.cancel(); cb?.(); return; }', '    if (false) { own.cancel(); cb?.(); return; }'), hardCut],
  cutSticks: [mutate('    own.reveal = own.cut = false;', '    own.reveal = false;'), hardCut],
  cutKeepsFade: [mutate('    if (cut) { own.cancel(); cb?.(); return; }', '    if (cut) { drop(); cb?.(); return; }'), hardCut],
  cutOverReveal: [mutate('const cut = own.cut && !screen && !reveal;', 'const cut = own.cut && !screen;'), hardCut],
};
for (const [name, [source, script]] of Object.entries(BAD)) {
  void test(`變異 ${name} 必須紅`, async () => {
    await assert.rejects(() => run(source, script), `${name} survived`);
  });
}

// ── R3（正式機 R66）：眼＋舞台一起跑。同圖瞬移時 MapRenderer.setMap 先 Renderer.stop（MapRenderer.js:172）再走 Background.remove（:243-252），
// 原廠畫面停在最後一格、上面黑幕淡入。舞台若在這段把 ready 設回 false，眼就藏起 Legacy 畫布改畫「地圖準備中」，黑幕跟著畫布被藏（R66 只剩淡出）。
// 規則：同圖瞬移整段 Legacy 畫布一直顯示、不畫「地圖準備中」，黑幕 0→1→0；不同圖換圖照舊顯示「地圖準備中」；過場中關眼不回呼、不留黑幕、不重啟畫面迴圈。
// 真 Chromium、index.html 真樣式與 LOG 框、真 odin-eye*.js、真 odin-rbl-stage.mjs＋Legacy vendor（素材樹換樣本，地圖資料由測試回答：同 test-g211-odin-rbl-music），
// Playwright 手動時鐘驅動眼、Legacy 畫面迴圈與黑幕（不 sleep）。舞台四個判斷各一個變異（改壞原始碼一處）必須紅。
const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const STAGE = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
const EYE_CSS = readFileSync(join(DASH, 'odin-eye.css'), 'utf8');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const dash = file => readFileSync(join(DASH, file), 'utf8');
const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };

function eyePage(css) {
  const index = dash('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<style>${file === 'odin-eye.css' ? css : dash(file)}</style>`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const [{ createRblStage }, { default: Thread }, { default: Renderer }, { default: Session }, { default: MapRenderer }, { default: EntityManager }, { default: Camera }] = await Promise.all([
    '/odin-rbl-stage.mjs', V + 'Core/Thread.js', V + 'Renderer/Renderer.js', V + 'Engine/SessionStorage.js', V + 'Renderer/MapRenderer.js', V + 'Renderer/EntityManager.js', V + 'Renderer/Camera.js',
  ].map(url => import(url)));
  // 沒有地圖資料可畫：Legacy 的畫面迴圈（Renderer.render(MapRenderer.onRender)，MapRenderer.js:253、:647）每幀改畫亮灰底＋實體（同 test-g211-odin-rbl-glass legacyFrame）。
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  MapRenderer.onRender = (tick, gl) => {
    Camera.update(tick);
    gl.clearColor(0.9, 0.9, 0.9, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, true);
  };
  // 「地圖準備中」只由眼的 preparing() 畫（odin-eye.js:250-257）：數它被畫了幾次。
  window.preparing = 0;
  const fillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { if (text === '地圖準備中') window.preparing++; return fillText.call(this, text, ...rest); };
  // 地圖資料不在 CI：worker 的 LOAD_MAP 由測試回答，之後 onMapComplete、Background.remove、畫面迴圈都是 Legacy 自己的。
  let held = null;
  const send = Thread.send;
  Thread.send = (type, data, callback) => { if (type === 'LOAD_MAP') { held = { map: data, callback }; return 0; } return send(type, data, callback); };
  window.loadMap = () => { const load = held; held = null; load.callback(true); return load.map; };
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const stage = window.stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }) });
  const size = stage.size;
  stage.size = (...args) => { window.view = { cx: args[3], cy: args[4] }; return size(...args); }; // 主角在眼裡的位置（odin-eye showLegacy）
  let feed = null;
  window.base = (map, x, y) => feed.feed(undefined, { k: 'base', map, self: { id: 10, kd: 'pc', cls: 0, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  window.look = () => {
    const veil = document.querySelector('.odin-eye-veil'), rbl = document.querySelector('canvas.odin-eye-rbl');
    return { veil: veil ? +veil.style.opacity : null, veilShown: Boolean(veil && !veil.hidden && veil.parentNode === rbl?.parentNode), rblShown: Boolean(rbl && !rbl.hidden),
      preparing: window.preparing, hero: (hero => hero && [...hero.position].slice(0, 2).map(Math.round))(EntityManager.get(Session.AID)), rendering: Renderer.rendering };
  };
  window.eye = window.roOdinEye.mount({ storage: null, legacyScene: () => stage,
    onIntent: on => { if (on) { feed = stage.open(); window.base('prt_fild08', 170, 370); } else { feed?.close(); feed = null; } } });
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script></body></html>`;
}

async function withEyeServer(fn) {
  const root = mkdtempSync(join(tmpdir(), 'g211-tp-fade-'));
  try {
    const record = JSON.parse(readFileSync(join(import.meta.dirname, '..', RECORD_PATH), 'utf8'));
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    const solid = ([width, height]) => ({ width, height, pixels: Array(width * height).fill(1) });
    const tone = Array.from({ length: 256 }, (_, i) => (i === 1 ? [128, 128, 128, 0] : [0, 0, 0, 0]));
    const bytes = { '.spr': sprBytes({ indexed: [solid([20, 40])], palette: tone }), '.act': act, '.pal': Buffer.alloc(1024, 128) };
    const files = {};
    for (const { key } of record.files) {
      const content = /^data\/(sprite|palette)\//.test(key) && bytes[extname(key)];
      if (content) { put(root, `ro/client/rbl/obj/${sha256(content)}.bin`, content); files[rblKey(key)] = sha256(content); }
    }
    put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope: { maps: ['prt_fild08', 'pay_fild01'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, files }));
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(eyePage(server.css ?? EYE_CSS)); return; }
      if (url.pathname === '/ro/client/rbl/index.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(readFileSync(join(root, 'ro/client/rbl/index.json'))); return; }
      if (url.pathname === '/odin-rbl-stage.mjs' && server.stage) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(server.stage); return; }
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

// 開眼、載好第一張圖並讓 Legacy 畫過；回傳 page（手動時鐘）。
async function openEye(server, stageSource) {
  server.stage = stageSource === STAGE ? null : stageSource;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: 0 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__out.error), undefined);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000)); // 之後只有 runFor 推時間：每次取樣的往返不算進過場
  await page.click('#odinEyeToggle');
  await tick(page, 100);
  assert.equal(await page.evaluate(() => window.loadMap()), 'prt_fild08.rsw');
  await tick(page, 5000); // 開眼過場、第一張圖揭露（onMapComplete 的 Background.remove）都播完
  const shown = await page.evaluate(() => window.look());
  assert.deepEqual([shown.rblShown, shown.veil, shown.rendering], [true, null, true], `nonvacuous: Legacy 是眼的畫面、畫面迴圈在跑 ${JSON.stringify(shown)} ${errors}`);
  await page.evaluate(() => { window.preparing = 0; });
  return { page, ctx, errors };
}
// 主角右邊 40px 的畫面亮度（截圖像素，含眼與黑幕的所有圖層）。
async function luma(page) {
  const at = await page.evaluate(() => { const r = document.querySelector('canvas.odin-eye-rbl').getBoundingClientRect(); return { x: Math.round(r.left + window.view.cx + 40), y: Math.round(r.top + window.view.cy) }; });
  const png = await page.screenshot({ clip: { x: at.x, y: at.y, width: 1, height: 1 } });
  return page.evaluate(async data => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const [r, gr, b] = g.getImageData(0, 0, 1, 1).data; return Math.round(0.2126 * r + 0.7152 * gr + 0.0722 * b);
  }, png.toString('base64'));
}
const sample = async (page, ms, step = 50) => {
  const seen = [];
  for (let t = step; t <= ms; t += step) { await tick(page, step); seen.push({ t, ...(await page.evaluate(() => window.look())) }); }
  return seen;
};

// 同圖瞬移：整段 Legacy 畫布顯示、沒有「地圖準備中」、黑幕 0→1→0、全黑時主角才換位置；接著不同圖換圖照舊「地圖準備中」。
const sameMapTeleport = async server => {
  const { page, ctx, errors } = await openEye(server, server.source);
  try {
    const from = (await page.evaluate(() => window.look())).hero;
    assert.deepEqual(from, [170, 370], 'nonvacuous: 主角在 Legacy 畫面上');
    const lit = await luma(page);
    assert.ok(lit > 150, `nonvacuous: 主角旁的地面是 Legacy 畫的亮灰（${lit}）`);
    await page.evaluate(() => window.base('prt_fild08', 180, 360));
    const seen = [];
    for (let t = 16; t <= 1296; t += 16) { // 每一幀；半黑、全黑兩刻各看一次畫面像素
      await tick(page, 16);
      seen.push({ t, ...(await page.evaluate(() => window.look())), luma: t === 256 || t === 512 ? await luma(page) : undefined });
    }
    const brief = seen.map(s => `${s.t}:${s.veil === null ? '-' : s.veil.toFixed(2)}${s.rblShown ? '' : '!hidden'}${s.preparing ? '!prep' : ''}`).join(' ');
    assert.ok(seen.every(s => s.rblShown), `瞬移整段 Legacy 畫布一直顯示：${brief}`);
    assert.equal(seen.at(-1).preparing, 0, `瞬移期間不得畫「地圖準備中」：${brief}`);
    const during = seen.filter(s => s.veil !== null);
    assert.ok(during.length > 0, `上帝視角同圖瞬移有黑幕（R20：沉浸模式才硬切）：${brief}`);
    assert.ok(during.every(s => s.veilShown), `黑幕跟著畫布顯示：${brief}`);
    assert.ok(during[0].veil < 0.2 && during[0].t <= 100, `一開始幾乎透明：${brief}`);
    const top = during.reduce((a, b) => (b.veil > a.veil ? b : a));
    assert.ok(top.veil >= 0.99 && top.t >= 480 && top.t <= 560, `約 500ms 全黑：${brief}`);
    const half = seen.find(s => s.t >= 250);
    assert.ok(half.veil > 0.35 && half.veil < 0.65, `250ms 半黑（線性淡入）：${brief}`);
    // 原廠：Renderer.stop 後畫面停在最後一格，全黑回呼才 onLoad、重開畫面迴圈（MapRenderer.js:172、:243-252）。
    assert.deepEqual(seen.filter(s => s.t < top.t && s.rendering).map(s => s.t), [], `全黑前畫面停住：${brief}`);
    const mid = seen.find(s => s.t === 256), black = seen.find(s => s.t === 512);
    assert.ok(mid.luma > lit * 0.3 && mid.luma < lit * 0.7, `半黑時底下是最後一格畫面（不是空畫布）：${lit} → ${mid.luma}`);
    assert.ok(black.luma < 20, `全黑（純黑，不是 LOG 煙燻玻璃）：${black.luma}`);
    assert.deepEqual(seen.at(-1).hero, [180, 360], '全黑時回呼：主角到新位置');
    assert.ok(seen.find(s => s.t >= top.t + 250)?.veil < 0.7, `回呼後淡出：${brief}`);
    assert.equal(seen.at(-1).veil, null, `約 1 秒後黑幕拆掉：${brief}`);
    assert.equal(seen.at(-1).rendering, true, '畫面迴圈重新開始');
    // 不同圖換圖（setLoading）維持現行：眼改畫「地圖準備中」、Legacy 畫布藏起。
    await page.evaluate(() => window.base('pay_fild01', 100, 100));
    const other = await sample(page, 200);
    assert.ok(other.at(-1).preparing > 0 && !other.at(-1).rblShown, `不同圖換圖顯示「地圖準備中」：${JSON.stringify(other.at(-1))}`);
    // 新圖還在載入時又來一個它的 base（Legacy setMap 載入中直接返回，MapRenderer.js:150-152）不是瞬移：載好後要等新圖畫過一幀才換給眼（12/02 D）。
    await page.evaluate(() => window.base('pay_fild01', 110, 110));
    assert.deepEqual(await page.evaluate(() => [window.loadMap(), window.stage.ready()]), ['pay_fild01.rsw', false], '新圖載好、還沒畫過：眼不換');
    await tick(page, 100);
    assert.equal((await page.evaluate(() => window.look())).rblShown, true, '新圖畫過一幀後換成 Legacy 畫面');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
};
// 過場中關眼：不回呼（不重啟畫面迴圈）、黑幕拆掉。
const closeMidFade = async server => {
  const { page, ctx, errors } = await openEye(server, server.source);
  try {
    await page.evaluate(() => window.base('prt_fild08', 180, 360));
    const mid = await sample(page, 250);
    assert.ok(mid.at(-1).veil > 0.35 && mid.at(-1).rblShown && mid.at(-1).preparing === 0, `nonvacuous: 關眼前黑幕在淡入 ${JSON.stringify(mid.at(-1))}`);
    await page.evaluate(() => window.eye.close()); // 開眼鈕第二下是全開（odin-eye.js cycle），關眼走 close
    const after = await sample(page, 2000, 250);
    assert.deepEqual(after.map(s => s.veil).filter(v => v !== null), [], '關眼當下黑幕拆掉');
    assert.equal(after.some(s => s.rendering), false, `關眼後不得重啟 Legacy 畫面迴圈：${JSON.stringify(after)}`);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
};

// R20（12/08 中控）：沉浸模式開著時同圖瞬移是硬切——沒有黑幕、Legacy 畫布一直顯示、沒有「地圖準備中」、下一幀主角就在新位置；
// 關掉沉浸模式（上帝視角）再瞬移，照原廠淡黑。
const immersiveTeleport = async server => {
  const { page, ctx, errors } = await openEye(server, server.source);
  try {
    await page.evaluate(() => window.stage.immersive(true));
    await tick(page, 100);
    await page.evaluate(() => window.base('prt_fild08', 180, 360));
    const seen = [];
    for (let t = 16; t <= 400; t += 16) { await tick(page, 16); seen.push({ t, ...(await page.evaluate(() => window.look())) }); }
    const brief = seen.map(s => `${s.t}:${s.veil === null ? '-' : s.veil.toFixed(2)}${s.rblShown ? '' : '!hidden'}${s.preparing ? '!prep' : ''}@${s.hero}`).join(' ');
    assert.deepEqual(seen.filter(s => s.veil !== null).map(s => s.t), [], `沉浸模式瞬移不出黑幕：${brief}`);
    assert.ok(seen.every(s => s.rblShown) && seen.at(-1).preparing === 0, `Legacy 畫布一直顯示、沒有「地圖準備中」：${brief}`);
    assert.deepEqual(seen[1].hero, [180, 360], `硬切：第二幀主角已在新位置：${brief}`);
    assert.equal(seen.at(-1).rendering, true, '畫面迴圈照跑');
    await page.evaluate(() => window.stage.immersive(false));
    await tick(page, 100);
    await page.evaluate(() => window.base('prt_fild08', 170, 370));
    const god = await sample(page, 520, 16);
    assert.ok(god.some(s => s.veil >= 0.9), `關掉沉浸模式：上帝視角照原廠淡黑：${god.map(s => s.veil).join(' ')}`);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
};
// web-perf-bisect r5：舞台把 Background.settled 接到 TW 閘門（沒有已解碼的 TW NPC 待放＝settled）：換圖揭露先停黑至少 3 幀，
// 沒有待放的就不拖到 2.5 秒上限，約 1 秒內黑幕拆掉。
const arrivalVeil = async server => {
  const { page, ctx, errors } = await openEye(server, server.source);
  try {
    await page.evaluate(() => window.base('pay_fild01', 100, 100));
    await tick(page, 100);
    assert.equal(await page.evaluate(() => window.loadMap()), 'pay_fild01.rsw');
    const seen = [];
    for (let t = 16; t <= 1600; t += 16) { await tick(page, 16); seen.push({ t, ...(await page.evaluate(() => window.look())) }); }
    const brief = seen.map(s => `${s.t}:${s.veil === null ? '-' : s.veil.toFixed(2)}${s.rblShown ? '' : '!h'}`).join(' ');
    const from = seen.findIndex(s => s.veil !== null);
    assert.ok(from >= 0 && seen.slice(from, from + 3).every(s => s.veil >= 0.99), `揭露從全黑開始、停黑至少 3 幀（第一批畫面先畫）：${brief}`);
    const gone = seen.slice(from).find(s => s.veil === null);
    assert.ok(gone && gone.rblShown && gone.t <= seen[from].t + 1000, `沒有待放的 TW NPC：不拖到 2.5 秒上限，1 秒內黑幕拆掉、Legacy 畫面在：${brief}`);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
};
const stageMutant = (from, to) => { assert.equal(STAGE.split(from).length, 2, `stage mutation anchor: ${from}`); return STAGE.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 160)}`); return error instanceof assert.AssertionError; };
const STAGE_BAD = {
  readyDropped: [stageMutant('    if (!teleport) ready = false;\n', '    ready = false;\n'), sameMapTeleport], // R66 的樣子：瞬移那段變「地圖準備中」
  drawnReset: [stageMutant('ready = true; if (!teleport) drawn = 0;', 'ready = true; drawn = 0;'), sameMapTeleport],
  otherMapKept: [stageMutant('const teleport = ready && map === frame.map;', 'const teleport = ready;'), sameMapTeleport],
  notReadyKept: [stageMutant('const teleport = ready && map === frame.map;', 'const teleport = map === frame.map;'), sameMapTeleport],
  immersiveFades: [stageMutant('    Background.cut = immersive.on();', '    Background.cut = false;'), immersiveTeleport], // R20
  godViewCuts: [stageMutant('    Background.cut = immersive.on();', '    Background.cut = true;'), sameMapTeleport],
  settledUnset: [stageMutant(' Background.settled = () => !feed?.twWaiting?.();', ''), arrivalVeil], // r5
  alwaysWaiting: [stageMutant('twWaiting: () => gate.waiting(),', 'twWaiting: () => true,'), arrivalVeil],
};
void test('眼＋舞台：同圖瞬移不出現「地圖準備中」、黑幕 0→1→0；不同圖照舊；過場中關眼收乾淨；R20 沉浸模式硬切；舞台變異必須紅', { timeout: 600000 }, () => withEyeServer(async server => {
  server.source = STAGE;
  await sameMapTeleport(server);
  await closeMidFade(server);
  await immersiveTeleport(server);
  await arrivalVeil(server);
  for (const [name, [source, check]] of Object.entries(STAGE_BAD)) {
    server.source = source;
    await assert.rejects(() => check(server), red(name), `stage mutant ${name} survived`);
  }
  server.source = STAGE;
  const glass = '#game .combat-window > .odin-eye-veil {\n  background: #000 !important;\n}\n';
  assert.equal(EYE_CSS.split(glass).length, 2, 'css mutation anchor');
  server.css = EYE_CSS.replace(glass, ''); // 黑幕吃到 LOG 煙燻玻璃（game-glass.css:180-183）
  await assert.rejects(() => sameMapTeleport(server), red('veilGlass'), 'css mutant veilGlass survived');
}));
