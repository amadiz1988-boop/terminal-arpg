// G8L-211 奧丁之眼（使用者 11/30 11:01 iPhone）：Legacy 疊層不得蓋暗場景，關眼後不得留在 LOG 上。
// 規則：Legacy 接管眼睛時，揭露區看到的亮度＝沒有 Legacy 疊層時的亮度（#685 前，正式機 11/29 cast-8.png）；
// 關眼過場播完後 LOG 回到開眼前的樣子，combat-window 內沒有任何看得到的眼睛／Legacy 圖層。
// 根因：game-glass.css 對 .combat-window 每個直屬子元素都上 62% 煙燻玻璃，#685 的 .entity-overlay 是直屬子元素（odin-rbl-stage.mjs placeOverlay），
// 原廠 EntityOverlay（Renderer/Entity/EntityOverlay.js:29-42）沒有底色；它的 hidden 只在 EntityManager.render 內同步，關眼後 Legacy 不再畫就一直留著。
// 真 Chromium、index.html 真樣式與 LOG 框、真 odin-eye*.js、真 Legacy 舞台（素材樹換樣本，地圖不送達，同 test-g211-odin-rbl-overlay）；
// 眼睛用手動時鐘（過場照播，不 sleep），Legacy 每幀手動畫：清成亮灰當作地圖。兩個修正各有一個變異。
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
// 揭露區平均亮度門檻：Legacy 畫布清成 (230,230,230)，上面只該有傷害層 62% 玻璃與眼睛自己的牆面／光束（實測手機 85、桌機 89）；
// 多一層 62% 玻璃（使用者回報的樣子）約 51。門檻取中間。
const MIN_REVEAL_LUMA = 60;

function pageHtml(css) {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  const rows = Array.from({ length: 28 }, (_, i) => `<div class="event ${['hurt', 'system', 'route'][i % 3]}"><small>11:01:${String(i).padStart(2, '0')}</small><span>[攻擊] 攻擊 小波利 造成 265 傷害</span></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
${sheets.map(file => `<style>${file === 'odin-eye.css' ? css : read(file)}</style>`).join('')}<style>html,body{background:#808080!important}</style>
<style>.combat-window{filter:none!important;transform:none!important}.odin-eye-post{display:none!important}</style></head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}${rows}</div></section></section></main>
<script>
let clock = 1000, id = 0;
const queue = new Map();
window.eyeClock = { now: () => clock, raf: fn => { queue.set(++id, fn); return id; }, cancel: key => queue.delete(key),
  step(ms) { clock += ms; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); } };
</script>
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
    const gl = Renderer.getContext();
    Renderer.tick = Date.now();
    Camera.update(Renderer.tick);
    gl.clearColor(0.9, 0.9, 0.9, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, true);
  };
  window.eye = window.roOdinEye.mount({
    now: window.eyeClock.now, requestAnimationFrame: window.eyeClock.raf, cancelAnimationFrame: window.eyeClock.cancel, storage: null,
    legacyScene: () => stage,
    onIntent: on => {
      if (on) {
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

// 截 LOG 框：揭露區（崩掉的三角形）平均亮度；combat-window 內看得到的非 LOG 圖層。
async function look(page, label, shots) {
  const clip = await page.locator('#log').boundingBox();
  const png = await page.screenshot({ clip });
  if (shots) writeFileSync(join(shots, `${label}.png`), png);
  return page.evaluate(async ([data, label]) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const f = window.eye.field(), k = img.width / document.getElementById('log').getBoundingClientRect().width;
    const paint = fn => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d', { willReadFrequently: true }); fn(g); return g.getImageData(0, 0, c.width, c.height).data; };
    const px = paint(g => g.drawImage(img, 0, 0));
    const rev = f && paint(g => { g.scale(k, k); g.beginPath(); for (const s of f.revShards) { g.moveTo(...s.p[0]); g.lineTo(...s.p[1]); g.lineTo(...s.p[2]); g.closePath(); } g.fill(); });
    let sum = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) if (!rev || rev[i + 3] === 255) { sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]; n++; }
    const win = document.querySelector('.combat-window');
    const shown = [...win.children].filter(el => !el.matches('.titlebar, #log') && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
      .map(el => ({ tag: el.tagName, cls: String(el.className), bg: getComputedStyle(el).backgroundColor }));
    return { label, phase: win.dataset.odinEye ?? null, luma: Number((sum / n).toFixed(1)), shown };
  }, [png.toString('base64'), label]);
}

async function scenario(browser, server, viewport, css, shots) {
  const { name, ...view } = viewport;
  const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, ...view });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    server.css = css;
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const boot = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    assert.equal(boot.error, undefined, boot.error);
    const step = ms => page.evaluate(value => window.eyeClock.step(value), ms);
    const legacy = () => page.evaluate(() => window.legacyFrame());
    await page.click('#odinEyeToggle');
    for (let t = 0; t < 5000; t += 250) { await step(250); await legacy(); } // 開眼過場照播（崩解＋光束淡入）
    const before = await page.evaluate(() => window.eye.state());
    const open = await look(page, `${name}-open-end`, shots);
    // 44ffeb2a8（#695）按鈕三段：半開 → 全開 → 關；beee85a61（#762）過場中或 0.4 s 內連按不換段。所以先全開、等全開過場走完（同 full-cover 8 s），再按一次才關
    await page.click('#odinEyeToggle');
    for (let t = 0; t < 8000; t += 250) { await step(250); await legacy(); }
    await page.click('#odinEyeToggle');
    const closing = [];
    for (let t = 0; t < 900; t += 300) { await step(300); closing.push((await page.evaluate(() => window.eye.state())).phase); }
    await step(300); // 0.9 秒反向過場播完（odin-eye.js frame：closeAt 後 >900 收尾）
    const closed = await look(page, `${name}-close-end`, shots);
    return { name, errors, before, open, closing, closed };
  } finally { await context.close(); }
}

function checkOpen(run) {
  assert.deepEqual(run.errors, []);
  assert.equal(run.before.phase, 'open', JSON.stringify(run.before));
  assert.ok(run.open.shown.some(el => el.cls.includes('odin-eye-rbl')), `nonvacuous: Legacy is the scene (${JSON.stringify(run.open.shown)})`);
  const overlay = run.open.shown.find(el => el.cls === 'entity-overlay');
  assert.ok(overlay, `nonvacuous: Legacy's overlay layer is in the window (${JSON.stringify(run.open.shown)})`);
  assert.equal(overlay.bg, 'rgba(0, 0, 0, 0)', `${run.name}: Legacy's overlay layer has no glass (EntityOverlay.js:29-42)`);
  assert.ok(run.open.luma >= MIN_REVEAL_LUMA, `${run.name}: revealed scene too dark after the opening transition: ${JSON.stringify(run.open)}`);
}
function checkClosed(run) {
  assert.deepEqual(run.errors, []);
  assert.ok(run.closing.includes('closing'), `the closing transition plays (not skipped): ${JSON.stringify(run.closing)}`);
  assert.equal(run.closed.phase, null, 'the closing transition ends');
  assert.deepEqual(run.closed.shown, [], `${run.name}: nothing of the eye or Legacy is left over the LOG: ${JSON.stringify(run.closed)}`);
}

const MUTANTS = {
  overlayGlass: ['#game .combat-window > .entity-overlay {\n  background: transparent !important;\n}\n', '', checkOpen],
  overlayLeft: ['#game .combat-window > canvas.odin-eye-rbl[hidden] + .entity-overlay {\n  display: none;\n}\n', '', checkClosed],
};

void test('browser: Legacy as the eye scene is not darkened by its overlay layer, and nothing is left over the LOG after the closing transition (phone and desktop); each fix has a mutant', { timeout: 600000 }, async () => {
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
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true });
    try {
      const css = read('odin-eye.css'), shots = process.env.ODIN_GLASS_SHOTS;
      if (shots) mkdirSync(shots, { recursive: true });
      for (const viewport of VIEWPORTS) {
        const run = await scenario(browser, server, viewport, css, shots);
        if (shots) writeFileSync(join(shots, `${viewport.name}.json`), JSON.stringify(run, null, 1));
        checkOpen(run);
        checkClosed(run);
      }
      for (const [mutant, [from, to, check]] of Object.entries(MUTANTS)) {
        assert.equal(css.split(from).length, 2, `mutation anchor ${mutant}`);
        if (shots) mkdirSync(join(shots, mutant), { recursive: true });
        for (const viewport of VIEWPORTS) {
          const run = await scenario(browser, server, viewport, css.replace(from, to), shots && join(shots, mutant));
          if (shots) writeFileSync(join(shots, mutant, `${viewport.name}.json`), JSON.stringify(run, null, 1));
          assert.throws(() => check(run), `mutant ${mutant} must fail on ${viewport.name}`);
        }
      }
    } finally {
      await browser.close();
      for (const res of hung) res.destroy();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
