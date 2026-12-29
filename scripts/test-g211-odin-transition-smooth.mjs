// G8L-211 奧丁之眼開／關眼過場順暢度（使用者 12/01 iPhone：「開關會卡頓、沒有很絲滑」）。過場不跳過、不改樣子，只拿掉不必要的主執行緒工作。
// 規則：過場與穩態的每一幀只做「這一幀畫面需要」的事；能在按下前做的重活在按下前做完。四條（量測歸因見任務 REPORT.md）：
//  1. 按下開眼那一下不同步建碎片網格／貼圖（buildField＋buildTextures＋遮罩 PNG，量測 4×降速 327 ms 的點擊長任務）：mount 後閒置時先算。
//  2. 每幀呼吸主題的 CSS 變數只寫在用到它的按鈕上（odin-eye.css:34-44），不寫在 .combat-window（會讓 LOG 每列每幀重算樣式）。
//  3. Legacy 是場景、揭露前沿已走完時，下層畫布內容不變：不清不畫（原本每幀整張 DPR2 畫布重點陣化）；畫面像素與每幀重畫相同。
//  4. Legacy 每幀畫實體時，疊層定位讀畫布的 style 盒（眼睛給的 px），不讀 offset*（眼睛剛寫完遮罩，讀 offset* 會強制同步樣式＋排版）。
//  5. （12/02 B）呼吸主題色分 32 階；盧恩的發光畫成小圖快取，上層畫布每幀不再為盧恩設 shadowBlur（碎片亮邊量測後維持原畫法）。
//  6. （12/02 C）Legacy 舞台打成單一 bundle（--check 逐位元組一致），app.js 先載 bundle（散檔為備援），進遊戲畫面後閒置預熱。
//  7. （12/02 D）Legacy 地圖載好並畫過一幀前（stage.ready）沿用眼睛自己的畫面，不露黑畫布。
// 1～3：真 Chromium、真 index.html 樣式、真 odin-eye*.js、手動時鐘（不 sleep）。4：真 odin-rbl-stage.mjs＋真 Legacy vendor（地圖不送達，同 test-g211-odin-rbl-glass）。
// 每條規則各一個變異（還原成修前寫法），判定必須紅。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { VIEWPORTS, eyeScripts, launch, productSource, seamPage } from './lib/odin-seam-gap-browser.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const STAGE_FILE = 'odin-rbl-stage.mjs';
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const mutate = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from.slice(0, 60)}`); return source.replace(from, to); };
const PRODUCT = productSource();
const EYE_MUTANTS = {
  syncBuild: ["    else (options.idle ?? root.requestIdleCallback?.bind(root) ?? ((fn) => root.setTimeout?.(fn, 1500)))?.(", '    else (() => {})?.('],
  varsOnWindow: ['      if (th && th !== st.buttonTheme && button.style?.setProperty) {', '      if (th && th !== st.buttonTheme && win.style?.setProperty) { const button = win;'],
  underEveryFrame: ['if (!ctx || edge === st.underKey) return;', 'if (!ctx) return;'],
  freeTheme: ['function themeStep(t) { return STEPS[((Math.floor(t / STEP_MS) % 96) + 96) % 96]; }', 'function themeStep(t) { return Object.assign(theme(t), { step: ((Math.floor(t / STEP_MS) % 96) + 96) % 96 }); }'],
  noReady: ['stage.ready?.() !== false ? stage : null', 'true ? stage : null'],
};

// 掛載前：閒置回呼交給測試手動觸發；buildField 計數；Legacy 舞台替身（active＝是場景）；下層畫布 clearRect 計數。
const init = legacy => {
  const counts = window.smooth = { builds: 0, underClears: 0, idle: null, glowSets: 0, ready: true };
  const blur = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'shadowBlur'); // 上層畫布每幀為盧恩設 shadowBlur 10 的次數（小圖在離屏畫布上畫，不算）
  Object.defineProperty(CanvasRenderingContext2D.prototype, 'shadowBlur', { ...blur, set(v) { if (v === 10 && this.canvas.classList.contains('odin-eye-over')) counts.glowSets++; blur.set.call(this, v); } });
  const post = window.roOdinEyePost, build = post.buildField;
  window.roOdinEyePost = { ...post, buildField: (...args) => { counts.builds++; return build(...args); } };
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...args) { if (this.canvas.classList.contains('odin-eye-under')) counts.underClears++; return clear.apply(this, args); };
  const options = window.fixture.options;
  options.idle = fn => { counts.idle = fn; };
  delete options.legacyScene; // 接縫測試的替身是洋紅畫布，這裡自己給
  if (legacy) {
    const canvas = document.createElement('canvas');
    options.legacyScene = () => ({ canvas, active: () => true, ready: () => counts.ready, size() {}, syncVolume() {}, music() {} });
  }
};

async function page(code, legacy, scripts) {
  return seamPage(browser, VIEWPORTS[0], { code, scripts, init: `(${init})(${legacy})` }); // page.evaluate gets one self-contained expression
}
const counts = p => p.evaluate(() => ({ builds: window.smooth.builds, underClears: window.smooth.underClears }));
const underHash = p => p.evaluate(() => {
  const c = document.querySelector('canvas.odin-eye-under'), d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let h = 2166136261, ink = 0;
  for (let i = 0; i < d.length; i++) { h = Math.imul(h ^ d[i], 16777619) >>> 0; if ((i & 3) === 3 && d[i]) ink++; }
  return { hash: h, ink };
});

// 規則 1：閒置時已算好的網格，按下時直接用；按下那一下 buildField 0 次，畫面與同步建的一樣（同一份確定性網格）。
async function checkPrewarm(code) {
  const p = await page(code, false);
  try {
    assert.equal(await p.evaluate(() => typeof window.smooth.idle), 'function', 'the eye asks for an idle slot at mount');
    await p.evaluate(() => window.smooth.idle());
    const warmed = await counts(p);
    assert.equal(warmed.builds, 1, 'the idle slot builds the shatter field once');
    await p.toggle();
    assert.equal((await counts(p)).builds, 1, 'pressing the eye builds nothing more: the field was ready');
    for (const ms of [240, 240, 480]) await p.step(ms);
    const state = await p.evaluate(() => window.eye.state());
    assert.equal(state.phase, 'open'); assert.ok(state.revealRatio > 0.3, 'nonvacuous: the opening still plays on the warmed field');
  } finally { await p.context().close(); }
}

// 規則 2：開眼中每幀呼吸主題的變數在按鈕上、不在戰鬥窗上；按鈕算出的樣子仍是呼吸色；關眼後清掉。
async function checkVars(code) {
  const p = await page(code, false);
  try {
    await p.toggle();
    for (const ms of [240, 240]) await p.step(ms);
    const open = await p.evaluate(() => {
      const b = document.getElementById('odinEyeToggle'), w = b.closest('.combat-window');
      return { win: w.style.getPropertyValue('--odin-eye-halo'), button: b.style.getPropertyValue('--odin-eye-halo'), rune: b.style.getPropertyValue('--odin-eye-rune'), dotColor: getComputedStyle(b.querySelector('.odin-eye-dot')).backgroundColor };
    });
    assert.equal(open.win, '', 'the combat window carries no per-frame theme variable');
    assert.match(open.button, /^rgb\(/, 'the button carries the breathing halo');
    assert.match(open.rune, /^rgb\(/); // 盧恩字現在是玻璃旋鈕、固定的字色（glass-motion.css .is-on .odin-eye-rune）；跟著呼吸換色的是旁邊的燈點
    assert.equal(open.dotColor.replace(/\s/g, ''), open.rune.replace(/\s/g, ''), 'the light on the button still takes the breathing colour (odin-eye.css .is-on .odin-eye-dot)');
    await p.toggle();
    for (const ms of [500, 500]) await p.step(ms);
    assert.equal(await p.evaluate(() => document.getElementById('odinEyeToggle').style.getPropertyValue('--odin-eye-halo')), '', 'closing removes it');
  } finally { await p.context().close(); }
}

// 規則 3：Legacy 為場景、揭露走完 → 下層 0 次清除；畫面像素與每幀重畫（變異）完全相同；眼睛自己畫世界時仍每幀重畫。
async function underRun(code, legacy) {
  const p = await page(code, legacy);
  try {
    await p.toggle();
    for (const ms of [240, 240, 480, 440, 600, 600]) await p.step(ms); // 崩解（≈1.4 s）＋前沿走完
    const opening = await counts(p);
    assert.ok(opening.underClears > 0, 'nonvacuous: the opening draws the under layer');
    const from = opening.underClears;
    for (let i = 0; i < 5; i++) await p.step(16);
    return { clears: (await counts(p)).underClears - from, pixels: await underHash(p), phase: (await p.evaluate(() => window.eye.state())).phase };
  } finally { await p.context().close(); }
}
async function checkUnder(code) {
  const settled = await underRun(code, true);
  assert.equal(settled.phase, 'open');
  assert.equal(settled.clears, 0, `Legacy is the scene and the reveal has finished: the under layer is not redrawn (${settled.clears} clears in 5 frames)`);
  assert.ok(settled.pixels.ink > 1000, 'nonvacuous: the under layer holds the seam backing');
  const everyFrame = await underRun(mutate(PRODUCT, ...EYE_MUTANTS.underEveryFrame), true);
  assert.deepEqual(settled.pixels, everyFrame.pixels, 'skipping changes no pixel: same picture as redrawing every frame');
  const own = await underRun(code, false);
  assert.equal(own.clears, 5, 'the eye\'s own world picture still redraws every frame');
}

test('rule 1: the shatter field is built at idle, not in the open press', { timeout: 120000 }, () => checkPrewarm(PRODUCT));
test('rule 2: the breathing theme variables live on the button, not the combat window', { timeout: 120000 }, () => checkVars(PRODUCT));
test('rule 3: a still under layer is not redrawn, pixel-identical', { timeout: 180000 }, () => checkUnder(PRODUCT));
test('mutants of rules 1-3 fail', { timeout: 300000 }, async () => {
  await assert.rejects(checkPrewarm(mutate(PRODUCT, ...EYE_MUTANTS.syncBuild)), 'syncBuild survives');
  await assert.rejects(checkVars(mutate(PRODUCT, ...EYE_MUTANTS.varsOnWindow)), 'varsOnWindow survives');
  await assert.rejects(checkUnder(mutate(PRODUCT, ...EYE_MUTANTS.underEveryFrame)), 'underEveryFrame survives');
});

// 規則 5（B）：開眼 5 s 內上層畫布 0 次為盧恩設 shadowBlur；按鈕上的呼吸色在 5 s 內最多 33 種（32 階＋邊界）；沒有發光小圖檔（變異）則照舊每幀設陰影。
async function glowRun(code, scripts) {
  const p = await page(code, false, scripts);
  try {
    await p.toggle();
    const halos = new Set();
    for (let i = 0; i < 313; i++) { await p.step(16); halos.add(await p.evaluate(() => document.getElementById('odinEyeToggle').style.getPropertyValue('--odin-eye-halo'))); }
    return { sets: await p.evaluate(() => window.smooth.glowSets), halos: halos.size, runes: await p.evaluate(() => window.eye.state().runes ?? null) };
  } finally { await p.context().close(); }
}
const GLOW_OFF = eyeScripts().filter(file => file !== 'odin-eye-glow.js');
async function checkGlow(code) {
  const out = await glowRun(code), plain = await glowRun(code, GLOW_OFF);
  assert.ok(plain.sets > 100, `nonvacuous: without the sprite file the same 5 s sets the rune shadowBlur on the over layer (${plain.sets})`);
  assert.ok(out.sets * 10 < plain.sets, `the over layer almost never sets a rune shadowBlur itself (${out.sets} vs ${plain.sets}; only a step-change frame past the sprite budget falls back)`);
  assert.ok(out.halos > 8 && out.halos <= 33, `the breathing colour moves in at most 32 steps (${out.halos} distinct in 5 s)`);
}
test('rule 5: glow comes from cached sprites, theme in 32 steps', { timeout: 240000 }, () => checkGlow(PRODUCT));
test('mutant of rule 5 fails', { timeout: 240000 }, async () => {
  await assert.rejects(checkGlow(mutate(PRODUCT, ...EYE_MUTANTS.freeTheme)), 'freeTheme survives');
});

// 規則 7（D）：Legacy 還沒 ready，眼睛自己的畫面在、Legacy 畫布不顯示；ready 後換成 Legacy。
async function checkReady(code) {
  const p = await page(code, true);
  try {
    await p.evaluate(() => { window.smooth.ready = false; });
    await p.toggle();
    for (const ms of [240, 240, 480, 440]) await p.step(ms);
    const loading = await p.evaluate(() => ({ shown: window.eye.state().rblShown ?? [...document.querySelectorAll('canvas.odin-eye-rbl')].some(c => !c.hidden), fx: document.querySelectorAll('canvas.odin-eye-under').length }));
    assert.equal(loading.shown, false, 'Legacy canvas stays hidden while its map is loading');
    assert.equal(loading.fx, 1, "nonvacuous: the eye's own layers are there");
    await p.evaluate(() => { window.smooth.ready = true; });
    await p.step(16);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll('canvas.odin-eye-rbl')].some(c => !c.hidden)), true, "ready: Legacy's canvas takes over");
  } finally { await p.context().close(); }
}
test('rule 7: Legacy canvas waits for stage.ready', { timeout: 180000 }, () => checkReady(PRODUCT));
test('mutant of rule 7 fails', { timeout: 180000 }, async () => {
  await assert.rejects(checkReady(mutate(PRODUCT, ...EYE_MUTANTS.noReady)), 'noReady survives');
});

// 規則 6（C）：bundle 與原始碼一致（產生器 --check，逐位元組）；app.js 先載 bundle、散檔備援；進遊戲畫面後排閒置預熱；舞台提供 warm。
const APP = playerPageSource();
test('rule 6: the Legacy stage bundle is current, loaded first, warmed at idle', { timeout: 300000 }, () => {
  const run = spawnSync(process.execPath, [join(DASH, '../../../scripts/gen-odin-rbl-bundle.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(APP, /import\('\.\/odin-rbl-bundle\/odin-rbl-stage\.js'\)\)?\.catch\(\(\) => import\('\.\/odin-rbl-stage\.mjs'\)\)/, 'bundle first, loose modules as fallback');
  assert.match(APP, /scheduleOdinRblWarmup\(\); \/\/ G8L-211 12\/02 C/, 'warm-up is scheduled once the game screen is up');
  assert.match(APP, /requestIdleCallback\(warm[^;]*;\s*else setTimeout\(warm, 1500\)/, 'idle callback, setTimeout on iOS');
  assert.match(readFileSync(join(DASH, STAGE_FILE), 'utf8'), /warm\(\) \{\s*boot\(mapAlias\);\s*if \(map === null\) Renderer\.stop\(\);/, 'the stage warms the worker and GL context, then stops its empty frame loop');
});

// 規則 4：真 Legacy 舞台。畫布照眼睛的寫法擺好（style 盒 px），Legacy 每幀畫實體 → 畫布 offset* 讀取 0 次；疊層盒＝畫布實際盒。
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
function stagePage() {
  return `<!doctype html><html><body><div id="box" style="position:relative;width:390px;height:600px"></div>
<script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/${STAGE_FILE}');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const stage = createRblStage({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  const feed = stage.open();
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  MapRenderer.onLoad(); // 地圖由路由扣住：它的到達＝Legacy onLoad
  SpriteRenderer.init(Renderer.getContext());
  const c = stage.canvas;
  document.getElementById('box').append(c);
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  let reads = 0;
  for (const name of ['offsetLeft', 'offsetTop', 'offsetWidth', 'offsetHeight']) {
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get() { if (this === c) reads++; return own.get.call(this); } });
  }
  const frame = () => { const gl = Renderer.getContext(); Renderer.tick = Date.now(); Camera.update(Renderer.tick); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false); };
  const box = () => { const o = c.nextSibling; return { overlay: [o.style.left, o.style.top, o.style.width, o.style.height], canvas: [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight].map(v => v + 'px') }; };
  frame(); // 眼睛還沒擺：量一次（fallback）
  out.unplaced = { reads, ...box() };
  Object.assign(c.style, { position: 'absolute', left: '12px', top: '34px', width: '300px', height: '200px', clipPath: 'inset(1px)' }); // odin-eye.js showLegacy
  reads = 0;
  for (let i = 0; i < 5; i++) { c.closest('#box').style.paddingTop = (i % 2) + 'px'; frame(); } // 每幀先有樣式寫入（眼睛的遮罩）
  out.placed = { reads, ...box(), clip: c.nextSibling.style.clipPath };
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script></body></html>`;
}
async function stageRun(stageSource) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(stagePage()); return; }
    if (url.pathname.startsWith('/ro/')) { if (url.pathname.endsWith('.rsw')) return; res.writeHead(404); res.end(); return; } // 地圖扣住、其他素材缺
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = file === join(DASH, STAGE_FILE) ? stageSource : readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const p = await context.newPage();
    await p.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await p.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    return out;
  } finally { await context.close(); server.closeAllConnections?.(); server.close(); }
}
function checkStage(out) {
  assert.deepEqual(out.unplaced.overlay, out.unplaced.canvas, 'a canvas the eye has not placed yet: the overlay still takes its measured box');
  assert.deepEqual(out.placed.overlay, out.placed.canvas, 'the overlay sits exactly on the canvas');
  assert.equal(out.placed.clip, 'inset(1px)', 'and takes its reveal clip');
  assert.equal(out.placed.reads, 0, `Legacy frames read no layout from the placed canvas (${out.placed.reads} offset reads in 5 frames)`);
}
const STAGE = readFileSync(join(DASH, STAGE_FILE), 'utf8');
test('rule 4: Legacy\'s overlay is placed from the canvas style box, no layout read per frame', { timeout: 180000 }, async () => checkStage(await stageRun(STAGE)));
test('mutant of rule 4 fails', { timeout: 180000 }, async () => {
  const mutant = mutate(STAGE, 'box = s.left && s.top && s.width && s.height ? {', 'box = false ? {');
  const out = await stageRun(mutant);
  assert.throws(() => checkStage(out), /offset reads/, 'offsetReads survives');
});
