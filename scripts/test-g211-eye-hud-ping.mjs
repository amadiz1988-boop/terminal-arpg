// G8L-211 奧丁之眼全開時的 LOG 頂列（使用者 12/05：「全開之後，上面那個目前所在的地圖座標，還有上次同步的那個時間，可不可以移除？很擋視線。
// 改成跟伺服器的延遲 MS」）。期望值出處：工作單 g211-eye-hud 第 1～3 條（全開才換、半開／關眼不變、單行 NN ms、沒資料 -- ms、
// <100 綠／100～250 黃／>250 紅）。12/15 統推掃尾 V5（中控裁定）：延遲改由既有 SSE 心跳的伺服器時間戳算（app.js 收到 heartbeat 呼叫
// roLogPing.heartbeat），頁面不再發任何請求：下面每個情境都攔住所有網路請求，出現 /api/probe 或任何 fetch 就紅。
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

async function run(script) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const requests = [];
  await p.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: page() });
    if (['fetch', 'xhr', 'eventsource', 'ping', 'websocket'].includes(route.request().resourceType())) requests.push(path); // 頁面程式主動發的請求（樣式附屬的圖不算）
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await p.clock.install({ time: 0 });
  await p.clock.pauseAt(1000);
  await p.goto('http://localhost/');
  try { return await script(p, requests); } finally { await ctx.close(); }
}
// 伺服器 ageMs 毫秒前送出的一拍心跳到了（app.js 的 heartbeat 監聽做的事：把伺服器時間戳交給 roLogPing）。
const beat = (p, ageMs) => p.evaluate(age => window.roLogPing.heartbeat(Date.now() - age), ageMs);
const setLevel = (p, level) => p.evaluate(level => {
  const w = document.querySelector('.combat-window');
  w.classList.toggle('odin-eye-open', level !== 'closed');
  w.classList.toggle('odin-eye-full', level === 'full');
}, level);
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

test('全開：地圖名＋座標與同步字樣隱藏，原位置單行顯示 NN ms（細字、半透明底）', { timeout: 60000 }, () => run(async (p, requests) => {
  await setLevel(p, 'full');
  assert.equal((await look(p)).ping.text, '-- ms', '還沒有心跳＝沒資料');
  await beat(p, 42);
  await waitText(p, /^42 ms$/);
  const v = await look(p);
  assert.equal(v.map.shown, false); assert.equal(v.sync.shown, false);
  assert.equal(v.ping.shown, true); assert.equal(v.ping.ws, 'nowrap');
  assert.ok(v.ping.h < 20, `單行：高 ${v.ping.h}`); assert.ok(v.barH <= 30, `標題列沒被撐高：${v.barH}`);
  assert.ok(Number(v.ping.weight) < 400, `細字 ${v.ping.weight}`);
  assert.match(v.ping.bg, /^rgba\(0, 0, 0, 0\.\d+\)$/, '半透明底');
  assert.equal(v.ping.color, 'rgb(126, 224, 138)', '<100 ms＝綠');
  assert.deepEqual(requests, [], '不發任何請求（沒有 /api/probe）');
  await shot(p, 'eye-full-390x844.png');
}));

test('黃、紅分界跟著心跳年齡；舊的一拍不蓋新的一拍', { timeout: 60000 }, () => run(async (p, requests) => {
  await setLevel(p, 'full');
  await beat(p, 180); await waitText(p, /^180 ms$/);

  const warn = (await look(p)).ping.color;
  await beat(p, 400); await waitText(p, /^400 ms$/);
  const bad = (await look(p)).ping.color;
  await shot(p, 'eye-full-slow-390x844.png');
  await beat(p, 30); await waitText(p, /^30 ms$/);
  const good = (await look(p)).ping.color;
  assert.equal(good, 'rgb(126, 224, 138)');
  assert.equal(new Set([good, warn, bad]).size, 3, '綠、黃、紅三色不同');
  assert.deepEqual(requests, []);
}));

test('半開與關眼：地圖名與同步字樣照舊，不顯示 ms（心跳來了也不顯示）、不送請求', { timeout: 60000 }, () => run(async (p, requests) => {
  for (const level of ['half', 'closed']) {
    await setLevel(p, level); await beat(p, 40); await p.clock.runFor(30000);
    const v = await look(p);
    assert.equal(v.map.shown, true, level); assert.equal(v.map.text, '伊格德拉希爾(世界樹) (31, 210)');
    assert.equal(v.sync.shown, true, level); assert.equal(v.sync.text, '上次同步 75 秒前');
    assert.equal(v.ping.shown, false, level);
    if (level === 'half') await shot(p, 'eye-half-390x844.png');
  }
  assert.deepEqual(requests, []);
}));

test('進全開就帶 30 秒內最近一拍；離開全開回 -- ms；一分鐘過去沒有任何請求', { timeout: 60000 }, () => run(async (p, requests) => {
  await beat(p, 55);
  await setLevel(p, 'full'); await waitText(p, /^55 ms$/);
  await setLevel(p, 'half'); await waitText(p, /^-- ms$/);
  await p.clock.runFor(60000);
  assert.deepEqual(requests, [], '計時器跑一分鐘也沒有請求');
  await setLevel(p, 'full');
  assert.equal((await look(p)).ping.text, '-- ms', '一分鐘前的一拍已過期，不顯示舊值');
}));

test('心跳算出負值（頁面時鐘比伺服器慢）：-- ms，不猜', { timeout: 60000 }, () => run(async p => {
  await setLevel(p, 'full'); await beat(p, -500); await p.clock.runFor(10);
  assert.equal((await look(p)).ping.text, '-- ms');
}));
