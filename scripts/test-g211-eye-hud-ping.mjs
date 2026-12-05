// G8L-211 奧丁之眼全開時的 LOG 頂列（使用者 12/05：「全開之後，上面那個目前所在的地圖座標，還有上次同步的那個時間，可不可以移除？很擋視線。
// 改成跟伺服器的延遲 MS」）。期望值出處：工作單 g211-eye-hud 第 1～3 條（全開才換、半開／關眼不變、單行 NN ms、沒資料 -- ms、
// <100 綠／100～250 黃／>250 紅），週期照 roBrowserLegacy src/Network/NetworkManager.js:644（10 秒）。
// 真 Chromium、真 index.html 的 LOG 標題列標記、真 styles.css＋odin-eye.css、真 log-ping.js；Playwright 手動時鐘（不 sleep）。
// EYE_HUD_SHOTS=<dir> 另存手機 390×844 全開、半開兩張截圖（EYE_HUD_HEAD 標在角落）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const W = 390, H = 844;
const TYPES = { '.js': 'text/javascript', '.css': 'text/css' };
// 標題列照抄 index.html（不手寫），換成使用者截圖上的字。
const titlebar = () => {
  const html = read('index.html');
  const m = html.match(/<div class="titlebar log-titlebar">[\s\S]*?<\/button>\s*<\/div>/);
  assert.ok(m, 'index.html 找不到 LOG 標題列');
  return m[0].replace('>等待角色位置<', '>伊格德拉希爾(世界樹) (31, 210)<').replace('>同步紀錄中<', '>上次同步 75 秒前<');
};
const rows = Array.from({ length: 24 }, (_, i) => `<div class="event">[12:0${i % 10}] 波利 受到 ${120 + i} 傷害</div>`).join('');
const page = () => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/odin-eye.css"></head>
<body style="margin:0;background:#1d2a1a"><div id="game"><section class="window combat-window" style="height:${H}px">${titlebar()}
<div class="console" id="log" style="height:780px">${rows}</div></section></div>
<script src="/log-ping.js"></script></body></html>`;

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(script, { probe = () => ({ status: 200, body: '{"ok":true}' }), init = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  let served = 0;
  // 頁內同步記錄每次送出的方法（照樣走真 fetch 到下面的 route），計時器觸發當下就看得到，不必等網路。
  await p.addInitScript(() => { window.probes = []; window.landed = 0; const f = window.fetch.bind(window); window.fetch = (url, init) => { if (!String(url).includes('/api/probe')) return f(url, init); window.probes.push(init?.method ?? 'GET'); return f(url, init).finally(() => { window.landed++; }); }; });
  if (init) await p.addInitScript(init);
  await p.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: page() });
    if (path === 'api/probe') { const r = probe(++served); return r ? route.fulfill({ contentType: 'application/json', ...r }) : route.abort(); }
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await p.clock.install({ time: 0 });
  await p.clock.pauseAt(1000);
  await p.goto('http://localhost/');
  const probes = { get length() { return p.evaluate(() => window.probes.length); }, list: () => p.evaluate(() => window.probes) };
  try { return await script(p, probes); } finally { await ctx.close(); }
}
const setLevel = (p, level) => p.evaluate(level => {
  const w = document.querySelector('.combat-window');
  w.classList.toggle('odin-eye-open', level !== 'closed');
  w.classList.toggle('odin-eye-full', level === 'full');
}, level);
// 推一點時鐘，再等已送出的 probe 都回來（真網路往返；不 sleep，輪詢頁內計數）。
const settle = async p => { await p.clock.runFor(1); await p.waitForFunction(() => window.landed === window.probes.length, null, { polling: 20, timeout: 15000 }); };
const look = p => p.evaluate(() => {
  const box = id => { const e = document.getElementById(id), s = getComputedStyle(e), r = e.getBoundingClientRect(); return { shown: s.display !== 'none' && r.width > 0, text: e.textContent, h: r.height, color: s.color, bg: s.backgroundColor, weight: s.fontWeight, ws: s.whiteSpace }; };
  const bar = document.querySelector('.log-titlebar').getBoundingClientRect();
  return { map: box('logMapPosition'), sync: box('logLatency'), ping: box('logPing'), barH: bar.height };
});
const waitText = (p, re) => p.waitForFunction(src => new RegExp(src).test(document.getElementById('logPing').textContent), re.source, { polling: 20, timeout: 15000 });
async function shot(p, name) {
  const dir = process.env.EYE_HUD_SHOTS; if (!dir) return;
  await p.evaluate(head => { const t = document.body.appendChild(document.createElement('div')); t.textContent = head; t.style.cssText = 'position:fixed;right:4px;bottom:4px;font:10px monospace;color:#fff;background:#0008;padding:1px 4px;z-index:99'; }, process.env.EYE_HUD_HEAD ?? 'head?');
  await p.screenshot({ path: join(dir, name) });
}

test('全開：地圖名＋座標與同步字樣隱藏，原位置單行顯示 NN ms（細字、半透明底）', { timeout: 60000 }, () => run(async (p, probes) => {
  await setLevel(p, 'full');
  await waitText(p, /^\d+ ms$/);
  const v = await look(p);
  assert.equal(v.map.shown, false); assert.equal(v.sync.shown, false);
  assert.equal(v.ping.shown, true); assert.equal(v.ping.ws, 'nowrap');
  assert.ok(v.ping.h < 20, `單行：高 ${v.ping.h}`); assert.ok(v.barH <= 30, `標題列沒被撐高：${v.barH}`);
  assert.ok(Number(v.ping.weight) < 400, `細字 ${v.ping.weight}`);
  assert.match(v.ping.bg, /^rgba\(0, 0, 0, 0\.\d+\)$/, '半透明底');
  assert.equal(v.ping.color, 'rgb(126, 224, 138)', '手動時鐘下往返 <100 ms＝綠');
  assert.deepEqual(await probes.list(), ['GET']);
  await shot(p, 'eye-full-390x844.png');
}));

test('半開與關眼：地圖名與同步字樣照舊，不顯示 ms、不送請求', { timeout: 60000 }, () => run(async (p, probes) => {
  for (const level of ['half', 'closed']) {
    await setLevel(p, level); await settle(p); await p.clock.runFor(30000);
    const v = await look(p);
    assert.equal(v.map.shown, true, level); assert.equal(v.map.text, '伊格德拉希爾(世界樹) (31, 210)');
    assert.equal(v.sync.shown, true, level); assert.equal(v.sync.text, '上次同步 75 秒前');
    assert.equal(v.ping.shown, false, level);
    if (level === 'half') await shot(p, 'eye-half-390x844.png');
  }
  assert.equal(await probes.length, 0);
}));

test('週期照 Legacy 10 秒、只在全開時跑；離開全開就停、回到 -- ms', { timeout: 60000 }, () => run(async (p, probes) => {
  await setLevel(p, 'full'); await waitText(p, /^\d+ ms$/);
  assert.equal(await probes.length, 1, '一進全開立刻量一次');
  await p.clock.runFor(9000); await settle(p); assert.equal(await probes.length, 1);
  await p.clock.runFor(1000); await settle(p); assert.equal(await probes.length, 2, '第 10 秒第二次');
  for (let i = 0; i < 5; i++) { await p.clock.runFor(10000); await settle(p); }
  assert.equal(await probes.length, 7, '一分鐘 6 次（＋開頭 1 次）');
  await setLevel(p, 'half'); await settle(p);
  await p.clock.runFor(60000); await settle(p);
  assert.equal(await probes.length, 7, '半開不送');
  await setLevel(p, 'full'); await settle(p);
  assert.equal((await look(p)).ping.text.endsWith('ms'), true);
}));

test('沒資料或失敗顯示 -- ms；頁面看不見時不送', { timeout: 60000 }, () => run(async (p, probes) => {
  await setLevel(p, 'full'); await settle(p); await settle(p);
  const v = await look(p);
  assert.equal(v.ping.text, '-- ms'); assert.equal(await probes.length, 1);
  await p.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
  await p.clock.runFor(60000); await settle(p);
  assert.equal(await probes.length, 1, '背景頁不送');
}, { probe: () => ({ status: 503, body: '{}' }) }));

// 12/06 iPhone 實測一直 300～400 ms 紅字（中控本機 /api/probe 只要 12 ms）：顯示改成真正的網路往返（Resource Timing requestStart→responseStart），
// 手機主執行緒忙的時間不算（工作單 g211-fs-ios E）。重現「忙」：回應已到、頁面 400 ms 後才輪到處理（頁面時鐘推 400 ms，不 sleep、不空轉）。
// 舊算法（performance.now 包 fetch）在這裡會顯示 ≥400 ms 紅。
const busy = () => { const f = window.fetch; window.fetch = (url, init) => f(url, init).then(r => String(url).includes('/api/probe') ? new Promise(done => { window.release = () => done(r); }) : r); };
test('手機主執行緒忙：顯示網路往返（綠），含忙碌的總時間只記在 data-wall', { timeout: 60000 }, () => run(async p => {
  await setLevel(p, 'full');
  await p.waitForFunction(() => typeof window.release === 'function', null, { polling: 20, timeout: 15000 });
  await p.clock.runFor(400);
  await p.evaluate(() => window.release());
  await waitText(p, /^\d+ ms$/);
  const v = await look(p), wall = Number(await p.evaluate(() => document.getElementById('logPing').dataset.wall));
  assert.ok(wall >= 400, `總時間含忙碌 ${wall}`);
  assert.ok(Number.parseInt(v.ping.text, 10) < 100, `顯示網路往返 ${v.ping.text}`);
  assert.equal(v.ping.color, 'rgb(126, 224, 138)', '綠');
}, { init: busy }));
