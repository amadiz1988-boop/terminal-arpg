// G8L-211 沉浸模式「狩獵中畫面變暗」（使用者 12/09：保留沉浸按鈕，只修變暗；根因 g211-odin-cinema REPORT R23）。
// 規則：狩獵中開沉浸（漫畫疊層 canvas.odin-film 已掛進 .combat-window），畫面平均亮度 ≥ 同一張圖上帝視角（沒有疊層）的 90%，10 輪每輪都要。
// 根因：game-glass.css:180-183 對 .combat-window 每個直屬子元素上 62% 煙燻玻璃；疊層（odin-film.mjs:59 className、place() 插在 Legacy 畫布後）
//   第一個特效出來才掛上，之後一直在，吃到玻璃就整片壓暗。傷害層、黑幕同法修過（test-g211-odin-damage-glass.mjs）。
// 工具：真 Chromium、index.html 全部樣式、真 odin-film.mjs（createFilm、place、frame）、手動時鐘；Legacy 畫布以同 class 的 2D 畫布代替，
//   每輪畫一張不同的場景圖（同一輪的上帝視角與沉浸用同一張）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const read = file => readFileSync(join(DASH, file), 'utf8');
const ROUNDS = 10;
const MIN_RATIO = 0.9; // 工作單：≥ 同圖上帝視角 90%

function pageHtml(css) {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  assert.ok(combat && sheets.includes('odin-eye.css') && sheets.includes('game-glass.css'), 'index.html anchors moved');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
${sheets.map(file => `<style>${file === 'odin-eye.css' ? css : read(file)}</style>`).join('')}<style>html,body{background:#808080!important}</style>
<style>.combat-window{filter:none!important;transform:none!important}</style></head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
<script type="module">
const out = window.__out = { done: false };
try {
  const { createFilm } = await import('/odin-film.mjs');
  const win = document.querySelector('.combat-window');
  // Legacy 畫布的替身：odin-eye.js:331 的 class、絕對定位（odin-eye.css .odin-eye-layer），蓋滿整個戰鬥視窗。
  const source = document.createElement('canvas');
  source.className = 'odin-eye-layer odin-eye-rbl';
  Object.assign(source.style, { left: '0px', top: '0px', width: '100%', height: '100%' });
  win.style.minHeight = '600px';
  win.append(source);
  let clock = 1000;
  const film = createFilm({ source, now: () => clock, shake: () => true, reduced: () => false });
  // 一輪的場景圖：固定種子的色塊（同一輪的上帝視角與沉浸用同一張）。
  window.paint = seed => {
    const r = source.getBoundingClientRect();
    source.width = Math.round(r.width); source.height = Math.round(r.height);
    const g = source.getContext('2d');
    let s = seed * 7919 + 13;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    g.fillStyle = \`hsl(\${Math.floor(rnd() * 360)} 35% \${40 + Math.floor(rnd() * 30)}%)\`; g.fillRect(0, 0, source.width, source.height);
    for (let i = 0; i < 40; i++) { g.fillStyle = \`hsl(\${Math.floor(rnd() * 360)} 50% \${20 + Math.floor(rnd() * 70)}%)\`; g.fillRect(rnd() * source.width, rnd() * source.height, 20 + rnd() * 120, 20 + rnd() * 120); }
  };
  // 狩獵中：沉浸開著，打出一個特效（odin-cinema-stage.mjs:65-71 的 shot／kill／crit），Legacy 畫完每一幀都 film.frame()，特效播完停下。
  const KINDS = ['kill', 'shot', 'crit', 'big'];
  const GUNS = ['handgun', 'rifle', 'gatling', 'shotgun', 'grenade'];
  window.hunt = round => {
    film.set(true);
    const w = source.width, h = source.height, at = [w * 0.6, h * 0.45], from = [w * 0.4, h * 0.6], kind = KINDS[round % KINDS.length];
    if (kind === 'shot') film.shot(GUNS[round % GUNS.length], from, at, 1, round);
    else film.hit(kind === 'big' ? 'kill' : kind, at, { combo: round, big: kind === 'big', lines: kind !== 'big' });
    for (let t = 0; t < 3000; t += 16) { clock += 16; film.frame(); }
    return { kind, attached: film.canvas.isConnected, bg: getComputedStyle(film.canvas).backgroundColor, busy: film.diagnostics().bursts };
  };
  window.godView = () => { film.set(false); return { attached: film.canvas.isConnected }; };
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script></body></html>`;
}

// 截 Legacy 畫布那一塊，算平均亮度（Rec.709）。
async function luma(page) {
  const clip = await page.locator('canvas.odin-eye-rbl').boundingBox();
  const png = await page.screenshot({ clip });
  return page.evaluate(async data => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    return Number((sum / (px.length / 4)).toFixed(1));
  }, png.toString('base64'));
}

async function run(browser, server, css) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    server.css = css;
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const boot = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(boot.error, undefined, boot.error);
    const rounds = [];
    for (let round = 0; round < ROUNDS; round++) {
      await page.evaluate(seed => window.paint(seed), round + 1);
      const god = await page.evaluate(() => window.godView());
      const godLuma = await luma(page);
      const hunt = await page.evaluate(r => window.hunt(r), round);
      const huntLuma = await luma(page);
      rounds.push({ round, ...hunt, godAttached: god.attached, godLuma, huntLuma, ratio: Number((huntLuma / godLuma).toFixed(3)) });
    }
    return { errors, rounds };
  } finally { await context.close(); }
}

function check(result) {
  assert.deepEqual(result.errors, []);
  assert.equal(result.rounds.length, ROUNDS);
  for (const r of result.rounds) {
    assert.equal(r.godAttached, false, `round ${r.round}: god view has no overlay`);
    assert.equal(r.attached, true, `nonvacuous: round ${r.round}: the overlay is in the window while hunting`);
    assert.equal(r.bg, 'rgba(0, 0, 0, 0)', `round ${r.round}: the overlay has no glass`);
    assert.ok(r.ratio >= MIN_RATIO, `round ${r.round} (${r.kind}): hunting ${r.huntLuma} < ${MIN_RATIO} x god view ${r.godLuma}`);
  }
}

const RULE = '#game .combat-window > .odin-film {\n  background: transparent !important;\n}\n';
const MUTANTS = {
  ruleDeleted: [RULE, ''],
  ruleWrongSelector: [RULE, RULE.replace('.odin-film', '.odin-films')],
  ruleNotImportant: [RULE, RULE.replace(' !important', '')],
};

void test('browser: 沉浸模式狩獵中，畫面亮度 ≥ 同圖上帝視角 90%（10 輪）；規則有變異', { timeout: 300000 }, async () => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pageHtml(server.css)); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true });
  try {
    const css = read('odin-eye.css');
    const result = await run(browser, server, css);
    for (const r of result.rounds) console.log(`round ${r.round} ${r.kind}: god ${r.godLuma} hunt ${r.huntLuma} ratio ${r.ratio}`);
    check(result);
    for (const [mutant, [from, to]] of Object.entries(MUTANTS)) {
      assert.equal(css.split(from).length, 2, `mutation anchor ${mutant}`);
      const bad = await run(browser, server, css.replace(from, to));
      console.log(`mutant ${mutant}: ratios ${bad.rounds.map(r => r.ratio).join(' ')}`);
      assert.throws(() => check(bad), `mutant ${mutant} must fail`);
    }
  } finally {
    await browser.close();
    await new Promise(ok => server.close(ok));
  }
});
