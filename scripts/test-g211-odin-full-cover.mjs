// G8L-211 奧丁之眼全開（使用者 12/01 17:30 iPhone，gef_dun01／pay_dun04）：全開時遊戲畫面要蓋滿整個 LOG 窗，不能有一條露底色的帶子。
// 根因：使用者那時是眼睛自用畫面（主角外觀不在原始素材範圍，Legacy 不接管），自用地面（odin-ground.js）只畫主角周圍 ±7 格的 GND 視窗；
// 手機全開 LOG 高 422px、主角腳下格在中心下 36px，往上要約 9.2 格（每格縱 26.8px），視窗不夠，頂端露出 battleView 的底色 #1d2a1e。
// 原廠 Legacy 每幀畫整張 GND（Renderer/Map/Ground.js render 沒有裁切），所以不會有這條帶子；修法：全開時視窗至少蓋到 LOG 邊。
// 一併：Legacy 接管時畫布 rect ⊇ LOG（R1 已驗證正確，留作回歸）；手機捲到底時掛機統計窗在浮動導覽列上方。
// 真 Chromium、index.html 真樣式與 LOG 框、真 mobile-nav.js、真 odin-eye*.js／odin-ground.js（地面素材換成一張亮灰貼圖）、真 Legacy 舞台（地圖不送達）；
// 眼睛用手動時鐘（過場照播，不 sleep）。變異：ODIN_COVER_MUTANT=名稱。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { RECORD_PATH, sha256 } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const record = JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'));
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const read = file => readFileSync(join(DASH, file), 'utf8');
const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };
const VIEWPORTS = [
  { name: 'iphone-390', width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  { name: 'desktop-1280', width: 1280, height: 800, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
];

function pageHtml(css) {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const nav = /<nav class="tabs">[\s\S]*?<\/nav>/.exec(index)?.[0];
  const hunt = /<section id="hunt" class="panel"[\s\S]*?(?=<div class="window map-window")/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-(?:eye|ground)[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== "odin-eye.js");
  assert.ok(nav && hunt && sheets.includes("odin-eye.css") && scripts.length, "index.html anchors moved");
  const rows = Array.from({ length: 28 }, (_, i) => `<div class="event ${["hurt", "system", "route"][i % 3]}"><small>11:01:${String(i).padStart(2, "0")}</small><span>[攻擊] 攻擊 小波利 造成 265 傷害</span></div>`).join("");
  const huntHtml = hunt.replace('<section id="hunt" class="panel"', '<section id="hunt" class="panel active"').replace("正在連接真實戰鬥紀錄...", rows);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
${sheets.map(file => `<style>${file === "odin-eye.css" ? css : read(file)}</style>`).join("")}<style>html,body{background:#808080!important}</style>
<style>.combat-window{filter:none!important;transform:none!important}.odin-eye-post{display:none!important}</style></head><body class="nav-float nav-sheet-mode">
<main id="game" class="desktop">${nav}${huntHtml}</section></main>
<script>
let clock = 1000, id = 0;
const queue = new Map();
window.eyeClock = { now: () => clock, raf: fn => { queue.set(++id, fn); return id; }, cancel: key => queue.delete(key),
  step(ms) { clock += ms; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); } };
</script>
<script src="/mobile-nav.js"></script>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }) });
  let feed = null;
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  // One frame of MapRenderer.onRender (MapRenderer.js:380-406) with a light grey clear standing in for the map that never arrives.
  window.legacyFrame = () => {
    if (window.OWN_GROUND) return;
    const gl = Renderer.getContext();
    Renderer.tick = Date.now();
    Camera.update(Renderer.tick);
    gl.clearColor(0.9, 0.9, 0.9, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, true);
  };
  // 眼睛自用地面（Legacy 沒接管：主角外觀不在原始素材範圍時，正式機 12/01 截圖就是這條路）：地面素材換成一張亮灰貼圖的合成 GND。
  let own = {};
  if (window.OWN_GROUND) {
    const tex = document.createElement('canvas'); tex.width = tex.height = 32;
    const tg = tex.getContext('2d'); tg.fillStyle = 'rgb(230,230,230)'; tg.fillRect(0, 0, 32, 32);
    const blob = await new Promise(ok => tex.toBlob(ok, 'image/png'));
    const layout = { version: 1, width: 200, height: 200, gatRatio: 2, textures: [{ path: '/ro/client/ground/textures/grey.png', width: 32, height: 32 }],
      tiles: [[0, 0, 1, 0, 1, 0, 0, 1, 1]], surfaces: Array(200 * 200).fill(0) };
    const fetcher = async url => /\.png$/.test(url) ? new Response(blob)
      : new Response(JSON.stringify(url.endsWith('index.json') ? { version: 1, maps: { gef_dun01: '/ro/client/ground/layouts/gef.json' } } : layout));
    const ground = window.roOdinGround.create({ fetch: fetcher });
    const live = { map: 'gef_dun01', playerX: 179, playerY: 63, players: [], monsters: [] }; // y+半徑為奇數：GND 對齊不多送一格（最吃緊）
    window.ownGround = ground;
    own = { ground, live: () => live, map: () => ({ width: 400, height: 400, background: null }) };
  }
  window.eye = window.roOdinEye.mount({
    now: window.eyeClock.now, requestAnimationFrame: window.eyeClock.raf, cancelAnimationFrame: window.eyeClock.cancel, storage: null, ...own,
    legacyScene: () => (window.OWN_GROUND ? null : stage),
    onIntent: on => {
      if (on && !window.OWN_GROUND) {
        feed = stage.open();
        feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
        MapRenderer.onLoad(); // the map is held back by the route: its arrival is Legacy's onLoad
        SpriteRenderer.init(Renderer.getContext()); // MapRenderer.js load step the held-back map would have run
      } else { feed?.close(); feed = null; } // the session closes with the eye: Renderer.stop, no Legacy frame after this
    },
  });
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script></body></html>`;
}

// 量全開穩態：LOG 窗內容 rect、Legacy 畫布 rect／裁切／Renderer 尺寸；LOG 框截圖中「不是亮灰地圖」的像素（畫布沒蓋到的地方會露出 LOG 底色）。
async function look(page, label, shots) {
  const clip = await page.locator('#log').boundingBox();
  const png = await page.screenshot({ clip });
  if (shots) writeFileSync(join(shots, `${label}.png`), png);
  return page.evaluate(async ([data, label]) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let bare = 0, firstRow = -1;
    for (let y = 0; y < c.height; y++) {
      let rowBare = 0;
      for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2] < 100) rowBare++; }
      bare += rowBare; if (firstRow < 0 && rowBare < c.width * 0.5) firstRow = y;
    }
    const r = el => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
    const log = document.getElementById('log'), win = document.querySelector('.combat-window'), cv = win.querySelector('canvas.odin-eye-rbl');
    const stats = document.querySelector('.hunt-stats-window'), nav = document.querySelector('nav.tabs');
    return { label, level: window.eye.state().level, log: r(log), canvas: cv && { ...r(cv), clipPath: cv.style.clipPath, hidden: cv.hidden, buf: [cv.width, cv.height] },
      bareRatio: Number((bare / (c.width * c.height)).toFixed(4)), firstCoveredRow: firstRow, scale: c.height / log.getBoundingClientRect().height,
      stats: stats && r(stats), nav: nav && r(nav), groundCache: window.ownGround?.state().cacheBytes ?? null, scrollY: window.scrollY, doc: document.documentElement.scrollHeight, inner: [innerWidth, innerHeight] };
  }, [png.toString('base64'), label]);
}

async function scenario(browser, server, viewport, css, shots, ownGround = false) {
  const { name, ...view } = viewport;
  const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, ...view });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    server.css = css;
    if (ownGround) await page.addInitScript(() => { window.OWN_GROUND = true; });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const boot = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    assert.equal(boot.error, undefined, boot.error);
    const step = ms => page.evaluate(value => window.eyeClock.step(value), ms);
    const legacy = () => page.evaluate(() => window.legacyFrame());
    await page.click('#odinEyeToggle'); // 半開
    for (let t = 0; t < 5000; t += 250) { await step(250); await legacy(); }
    if (ownGround) await page.waitForFunction(() => window.ownGround.state().status === 'ready', null, { timeout: 30000 });
    for (let t = 0; t < 1000; t += 250) { await step(250); await legacy(); }
    const half = await look(page, `${name}-half`, shots);
    await page.click('#odinEyeToggle'); // 全開
    for (let t = 0; t < 8000; t += 250) { await step(250); await legacy(); }
    const full = await look(page, `${name}-full`, shots);
    let again = null, halfAgain = null;
    if (ownGround) { // 反向收回：關眼過場中再按＝回到全開；整個關掉再開＝半開照舊
      await page.click('#odinEyeToggle');
      for (let t = 0; t < 300; t += 100) await step(100);
      await page.click('#odinEyeToggle');
      for (let t = 0; t < 8000; t += 250) await step(250);
      again = await look(page, `${name}-full-again`, shots);
      await page.click('#odinEyeToggle');
      for (let t = 0; t < 3000; t += 250) await step(250);
      await page.click('#odinEyeToggle');
      for (let t = 0; t < 5000; t += 250) await step(250);
      await page.waitForFunction(() => window.ownGround.state().status === 'ready', null, { timeout: 30000 });
      for (let t = 0; t < 1000; t += 250) await step(250);
      halfAgain = await look(page, `${name}-half-again`, shots);
      await page.click('#odinEyeToggle');
      for (let t = 0; t < 8000; t += 250) await step(250);
    }
    if (shots) await page.screenshot({ path: join(shots, `${name}-full-page.png`) });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); // 使用者捲到底
    const statsScrolled = await look(page, `${name}-full-stats`, shots);
    if (shots) await page.screenshot({ path: join(shots, `${name}-full-stats-page.png`) });
    return { name, errors, half, full, again, halfAgain, statsScrolled };
  } finally { await context.close(); }
}

// 規則：全開穩態，Legacy 畫布 rect ⊇ LOG 窗內容 rect（容差 1px），且不裁切；Renderer／畫布像素尺寸＝LOG 尺寸×dpr。
function checkFull(run) {
  assert.deepEqual(run.errors, []);
  const { full, half } = run;
  assert.equal(full.level, 'full');
  assert.ok(full.canvas && !full.canvas.hidden, `nonvacuous: Legacy canvas is shown (${JSON.stringify(full.canvas)})`);
  const L = full.log, C = full.canvas;
  assert.ok(C.x <= L.x + 1 && C.y <= L.y + 1 && C.x + C.w >= L.x + L.w - 1 && C.y + C.h >= L.y + L.h - 1, `${run.name}: canvas must cover the LOG box: log ${JSON.stringify(L)} canvas ${JSON.stringify(C)}`);
  assert.ok(full.bareRatio < 0.01, `${run.name}: no uncovered strip in the LOG box (bare ${full.bareRatio}, first covered row ${full.firstCoveredRow})`);
  assert.ok(half.canvas && half.level === 'half', 'half stays working');
}
// 規則：眼睛自用地面全開穩態，LOG 窗內沒有露出底色的像素（地面＝亮灰貼圖；露底＝battleView 的 #1d2a1e，亮度遠低於門檻）。
function checkOwnGround(run) {
  assert.deepEqual(run.errors, []);
  assert.equal(run.full.level, 'full');
  assert.equal(run.half.level, 'half');
  for (const [what, look] of [['fully open', run.full], ['reopened from closing', run.again]]) {
    assert.equal(look.level, 'full');
    assert.ok(look.bareRatio < 0.001, `${run.name}: own ground covers the LOG box when ${what} (bare ${look.bareRatio}, first covered row ${look.firstCoveredRow})`);
  }
  // 半開不受影響：地面仍是預設視窗（±7 格＝10×10 GND 光柵，每 GND 35px），一輪全開後重開半開也一樣；全開才放大。
  const DEFAULT_RASTER = (10 * 35) ** 2 * 4;
  assert.equal(run.half.groundCache, DEFAULT_RASTER, `${run.name}: half-open keeps the default ground window`);
  assert.equal(run.halfAgain.level, 'half');
  assert.equal(run.halfAgain.groundCache, DEFAULT_RASTER, `${run.name}: half-open after a full round keeps the default ground window`);
  assert.ok(run.full.groundCache > DEFAULT_RASTER, `nonvacuous: fully open widens the window (${run.full.groundCache})`);
}
function checkStats(run) {
  const s = run.statsScrolled;
  assert.ok(s.stats && s.nav, 'nonvacuous: stats window and nav are there');
  // 手機導覽列浮在畫面底（mobile-nav.js nav-float）：捲到底後統計窗底緣在導覽列上緣之上；桌機導覽列在上方，統計窗底緣在畫面內。
  const bottom = s.nav.y > s.inner[1] / 2 ? s.nav.y : s.inner[1];
  if (run.name.startsWith('iphone')) assert.ok(s.nav.y > s.inner[1] / 2 && s.nav.h > 30, `nonvacuous: phone nav floats at the bottom ${JSON.stringify(s.nav)}`);
  assert.ok(s.stats.y + s.stats.h <= bottom + 1, `${run.name}: stats window can be scrolled clear of the bottom nav: ${JSON.stringify({ stats: s.stats, nav: s.nav })}`);
}

// 變異（ODIN_COVER_MUTANT=名稱）：改送出的檔案內容；錨點必須剛好命中一次。
const MUTANTS = {
  'reach-no-feet': { file: 'odin-eye.js', from: '(f.H / 2 + FEET * ZM) / (35 * y)) + 2', to: '(f.H / 2) / (35 * y))' },
};
const mutant = process.env.ODIN_COVER_MUTANT ? MUTANTS[process.env.ODIN_COVER_MUTANT] : null;
if (process.env.ODIN_COVER_MUTANT && !mutant) throw Error('unknown mutant ' + process.env.ODIN_COVER_MUTANT);
let mutantHits = 0;
function mutate(file, text) {
  if (!mutant || !file.endsWith(mutant.file)) return text;
  if (text.split(mutant.from).length !== 2) throw Error('MUTANT_ANCHOR ' + process.env.ODIN_COVER_MUTANT);
  mutantHits++;
  return text.replace(mutant.from, mutant.to);
}

void test('browser: fully open, the scene covers the whole LOG box (Legacy canvas and the eye own ground), half and reverse unchanged, stats clear of the phone nav', { timeout: 600000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-glass-'));
  const hung = [];
  try {
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    const solid = ([width, height]) => ({ width, height, pixels: Array(width * height).fill(1) });
    const tone = rgb => Array.from({ length: 256 }, (_, i) => (i === 1 ? [...rgb, 0] : [0, 0, 0, 0]));
    const bytes = { '.spr': sprBytes({ indexed: [solid([20, 40])], palette: tone([128, 128, 128]) }), '.act': act, '.pal': Buffer.alloc(1024, 128) };
    const files = {};
    const add = (key, content) => { put(root, `ro/client/rbl/obj/${sha256(content)}.bin`, content); files[rblKey(key)] = sha256(content); };
    for (const { key } of record.files) if (/^data\/(sprite|palette)\//.test(key) && bytes[extname(key)]) add(key, bytes[extname(key)]);
    put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, files }));
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pageHtml(server.css)); return; }
      if (url.pathname === '/ro/client/rbl/index.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(readFileSync(join(root, 'ro/client/rbl/index.json'))); return; }
      if (rblKeyOfPath(url.pathname) === 'data/prt_fild08.rsw') { hung.push(res); return; }
      const ours = await serveRbl(url.pathname, res, req, {});
      if (ours === false) { res.writeHead(404); res.end(); return; }
      if (ours) return;
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
      try { res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(mutate(file, readFileSync(file, 'utf8'))); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true });
    try {
      const css = read('odin-eye.css'), shots = process.env.ODIN_GLASS_SHOTS;
      if (shots) mkdirSync(shots, { recursive: true });
      for (const viewport of VIEWPORTS) {
        const run = await scenario(browser, server, viewport, css, shots);
        if (shots) writeFileSync(join(shots, viewport.name + ".json"), JSON.stringify(run, null, 1));
        checkFull(run);
        checkStats(run);
        const own = await scenario(browser, server, { ...viewport, name: `${viewport.name}-own-ground` }, css, shots, true);
        if (shots) writeFileSync(join(shots, `${viewport.name}-own-ground.json`), JSON.stringify(own, null, 1));
        checkOwnGround(own);
      }
      if (mutant) assert.ok(mutantHits > 0, 'mutant applied');
    } finally {
      await browser.close();
      for (const res of hung) res.destroy();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
