// G8L-211 gfx-compare（使用者 12/08「畫質感覺他們好像也有比我們好」）：奧丁之眼的 Legacy 場景用裝置原生 DPR。
// 規則：場景畫布（stage.size 的 dpr）＝裝置 devicePixelRatio（至少 1），同原廠 Renderer.resize（vendor/rbl/Renderer/Renderer.js:298）；
//       眼自己的 2D 疊層（odin-eye-under／over）照舊上限 2。表：DPR 0.5／1／1.5／2／3（iPhone）。
// 兩個進場都測：開眼顯示場景（showLegacy）、地圖載入中場景未顯示時先設投影（syncScene 的 else 分支）。
// 真 Chromium＋真 odin-eye.js（index.html 的戰鬥窗與樣式），時鐘與 rAF 由測試推進；不需要伺服器。變異在記憶體內改送出的原始碼。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  // 頁面（app.js）的接點由測試扮演：替身 Legacy 舞台記下每次 size(w, h, dpr)；ready() 由 window.ready 決定（假＝地圖載入中）。
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<link rel="stylesheet" href="/${file}">`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script>
window.ready = true; window.sizes = [];
const canvas = document.createElement('canvas');
const stage = { canvas, active: () => true, ready: () => window.ready, syncVolume() {}, music() {}, loadPercent: () => 50,
  size(w, h, dpr) { window.sizes.push(dpr); canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); } };
let clock = 1000, id = 0; const queue = new Map();
window.step = ms => { clock += ms; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); };
window.eye = window.roOdinEye.mount({ legacyScene: () => stage, sceneWait: () => false, storage: null, now: () => clock,
  requestAnimationFrame: fn => { queue.set(++id, fn); return id; }, cancelAnimationFrame: key => queue.delete(key) });
</script></body></html>`;
}
// 一個 DPR 一個 context；回傳兩個進場各自最後送給舞台的 dpr，與眼的 2D 疊層的實際倍率。
async function measure(dpr, sources = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  try {
    await context.route('http://localhost/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: eyePage() });
      if (Object.hasOwn(sources, path)) return route.fulfill({ contentType: TYPES[extname(path)], body: sources[path] });
      const file = join(DASH, path);
      if (path.startsWith('/api/') || !existsSync(file) || statSync(file).isDirectory()) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    });
    const page = await context.newPage();
    await page.goto('http://localhost/', { waitUntil: 'load' });
    return await page.evaluate(() => {
      const run = ms => { for (let t = 0; t < ms; t += 50) window.step(50); };
      window.ready = false; window.eye.open(false); run(3000); // 地圖載入中：場景未顯示，只設投影
      const loading = window.sizes.at(-1);
      window.ready = true; run(3000); // 載好：開眼顯示場景
      const shown = window.sizes.at(-1);
      const under = document.querySelector('canvas.odin-eye-under');
      return { device: devicePixelRatio, loading, shown, layer: +(under.width / under.getBoundingClientRect().width).toFixed(2) };
    });
  } finally { await context.close(); }
}
// 期望值出處：原廠 Renderer.resize 用 window.devicePixelRatio || 1（Renderer.js:298）；眼的 2D 疊層 odin-eye.js prepare 的上限 2；DPR<1 兩者同取 1。
const TABLE = [[0.5, 1, 1], [1, 1, 1], [1.5, 1.5, 1.5], [2, 2, 2], [3, 3, 2]];
const check = async sources => {
  for (const [dpr, scene, layer] of TABLE) {
    const got = await measure(dpr, sources);
    assert.equal(got.device, dpr, 'Chromium 的 devicePixelRatio');
    assert.equal(got.loading, scene, `DPR ${dpr}：地圖載入中送給場景的 dpr`);
    assert.equal(got.shown, scene, `DPR ${dpr}：開眼顯示場景的 dpr`);
    assert.equal(got.layer, layer, `DPR ${dpr}：眼的 2D 疊層倍率`);
  }
};
void test('奧丁之眼 Legacy 場景用裝置原生 DPR；2D 疊層上限 2', { timeout: 180000 }, () => check({}));

const swap = (from, to) => { const source = read('odin-eye.js'); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { '/odin-eye.js': source.replace(from, () => to) }; };
const MUTANTS = {
  shownCapped: () => swap('stage.size(m.w, m.h + bleed, st.sceneDpr,', 'stage.size(m.w, m.h + bleed, st.dpr,'),
  loadingCapped: () => swap('stage.size(st.layout.w, st.layout.h, st.sceneDpr,', 'stage.size(st.layout.w, st.layout.h, st.dpr,'),
  noFloor: () => swap('st.sceneDpr = Math.max(1, root.devicePixelRatio || 1);', 'st.sceneDpr = root.devicePixelRatio || 1;'),
  sceneCapped: () => swap('st.sceneDpr = Math.max(1, root.devicePixelRatio || 1);', 'st.sceneDpr = Math.min(2, Math.max(1, root.devicePixelRatio || 1));'),
  layersUncapped: () => swap('st.dpr = Math.min(2, Math.max(1, root.devicePixelRatio || 1));', 'st.dpr = Math.max(1, root.devicePixelRatio || 1);'),
};
void test('變異必須紅', { timeout: 600000 }, async () => {
  for (const [name, sources] of Object.entries(MUTANTS)) {
    await assert.rejects(() => check(sources()), error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; });
  }
});
