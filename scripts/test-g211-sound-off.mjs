// G8L-211 聲音關著時的錄音、主播的臉（使用者 12/30 兩張手機截圖：總靜音卻寫「語音：開」；主播人像那塊是空的）。
// 帶正式機同一份安全標頭（dashboard.mjs）、真的模組、真的樣式檔，Chromium 和 WebKit（iPhone 的引擎）各跑一次；聲音是假的播放器，圖是自己畫的。
// WEATHER_SHOTS=資料夾：另存截圖；WEATHER_FACE=主播圖集.webp：截圖用真的臉。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';
import { openPage } from './lib/top-bar-browser-checks.mjs';

const ROOT = join(import.meta.dirname, '..'), DASH = join(ROOT, 'ops/ro-stack/dashboard'), SHOTS = process.env.WEATHER_SHOTS, FACE = process.env.WEATHER_FACE, OFF = '聲音已關，點這裡打開', CLIP = `/ro/audio/npc-fixed/${'a'.repeat(64)}.ogg`;
const CSP = /"(default-src 'self'; script-src 'self'; style-src 'self'[^"]*)"/.exec(readFileSync(join(ROOT, 'ops/ro-stack/dashboard.mjs'), 'utf8'))?.[1]; assert.ok(CSP && !CSP.includes('unsafe-inline'), '找不到正式機的安全標頭');
const TYPES = { mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json' };
const PAGE = '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,viewport-fit=cover"><link rel="stylesheet" href="/liquid-glass.css"><link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/odin-story.css"></head><body class="nav-float"><div id="game"><div class="panel active"></div></div></body></html>';
let server, origin, faceGate = null; const engines = {};
before(async () => {
  server = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname, send = (type, body) => { res.writeHead(200, { 'content-type': type, 'content-security-policy': CSP }); res.end(body); };
    if (path === '/') return send('text/html', PAGE); if (path === CLIP || path === '/a.ogg') return send('audio/ogg', Buffer.alloc(64, 1));
    if (path.startsWith('/face')) { await faceGate; return FACE ? send('image/webp', readFileSync(FACE)) : send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="348" height="613"><rect width="348" height="392" fill="#fc9"/></svg>'); }
    const file = join(DASH, path); if (existsSync(file)) return send(TYPES[path.split('.').pop()] ?? 'text/plain', readFileSync(file)); res.writeHead(404); res.end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${server.address().port}`; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  engines.chromium = await chromium.launch(); if (existsSync(webkit.executablePath())) engines.webkit = await webkit.launch();
});
after(async () => { for (const b of Object.values(engines)) await b.close(); server?.close(); });

const photo = async (page, o) => { const n = page.blocked.length, png = await page.screenshot(o); page.blocked.length = n; return png; }; // Playwright 在 WebKit 截圖時自己塞一段樣式、被擋一次：不算頁面的
async function each(script) {
  for (const [name, browser] of Object.entries(engines)) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), blocked = page.blocked = [], errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (/Content.Security.Policy/i.test(m.text())) blocked.push(m.text()); });
    try {
      await page.goto(origin); await page.evaluate(() => { // 聲音設定照 app.js 的樣子；假播放器：叫了 play 就開始算時間
        let prefs = { musicEnabled: true, soundEnabled: true, muted: false, musicVolume: 50, soundVolume: 50, masterVolume: 100 }; window.roAudio = { get: () => ({ ...prefs }), set: patch => { prefs = { ...prefs, ...patch }; window.dispatchEvent(new CustomEvent('ro-audio-change')); } };
        globalThis[Symbol.for('odin.hunt.diary')] = { carried: new WeakMap(), current: { note: (kind, extra) => { if (kind === 'voice') window.counts = { ...extra }; } } };
        window.plays = []; window.Audio = class extends EventTarget { paused = true; ended = false; muted = false; volume = 1; error = null; duration = 60; #from = 0; get currentTime() { return this.paused ? 0 : (performance.now() - this.#from) / 1000; } canPlayType() { return 'probably'; } pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } } removeAttribute() { this.src = ''; } async play() { this.paused = false; this.#from = performance.now(); window.plays.push(this.src); this.dispatchEvent(new Event('playing')); } };
      });
      await script(page, name); assert.deepEqual(errors, [], name); assert.deepEqual(blocked, [], `${name}：沒有東西被安全標頭擋掉`);
    } finally { await page.close(); }
  }
}
const say = (page, more = {}) => page.evaluate(async more => {
  const { createWeatherNews } = await import('/odin-weather-news.mjs'); window.news = createWeatherNews({}); const text = '普隆德拉的日蝕正在形成，觀賞請注意安全。氣象局將持續監測，最新消息請鎖定鬼島氣象台。';
  window.said = window.news.say({ text, tag: '天象奇觀', grade: 'wonder', where: '普隆德拉・正在形成', button: { text: '飛到現場看', go() {} }, face: { name: '藍莓仙', color: '#1f4f9c', img: '/face.webp', size: [348, 613], face: [348, 392], patch: {} }, clip: { src: '/a.ogg', starts: [...text].map((_, i) => i * 0.2), quiet: [] }, ...more });
}, more);
const color = async page => { const box = await page.locator('.wn-face').boundingBox(), png = await photo(page, { clip: { x: box.x + box.width / 2 - 4, y: box.y + box.height / 2 - 4, width: 8, height: 8 } }), { channels } = await sharp(png).stats(); return channels.slice(0, 3).map(c => Math.round(c.mean)); };
const skin = ([r, g, b]) => FACE || (Math.abs(r - 255) < 12 && Math.abs(g - 204) < 12 && Math.abs(b - 153) < 12);
const shot = (page, name) => (SHOTS ? photo(page, { path: join(SHOTS, name) }) : null);

void test('主播的臉真的畫得出來：帶正式機安全標頭，一般頁與沉浸、收合與展開', async () => {
  await each(async (page, engine) => {
    await say(page); await page.waitForSelector('.wn-face.anc'); await page.waitForTimeout(500);
    for (const immersive of [false, true]) for (const open of [false, true]) {
      await page.evaluate(([immersive, open]) => { document.documentElement.classList.toggle('odin-explore-lock', immersive); if (document.querySelector('.weather-news').classList.contains('is-open') !== open) document.querySelector('.wn-line').click(); }, [immersive, open]); await page.waitForTimeout(150);
      const c = await color(page); await shot(page, `face-${engine}-${immersive ? '沉浸' : '一般'}-${open ? '展開' : '收合'}.png`); assert.ok(skin(c), `${engine} 沉浸 ${immersive} 展開 ${open}：${c}`);
    }
  });
});
void test('人像還沒到：先放代用頭像，不留白；到了換成會動的', async () => {
  await each(async page => {
    let open; faceGate = new Promise(done => { open = done; });
    try { await say(page); await page.waitForSelector('.wn-mini'); assert.equal(await page.textContent('.wn-mini'), '藍'); const box = await page.locator('.wn-mini').boundingBox(); assert.ok(box.width > 60 && box.height > 60, '有大小'); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.wn-mini')).backgroundColor), 'rgb(31, 79, 156)'); } finally { open(); faceGate = null; }
    await page.waitForSelector('.wn-mini', { state: 'detached' }); await page.waitForTimeout(200); assert.ok(skin(await color(page)));
  });
});
void test('聲音關著：鈕寫「聲音已關，點這裡打開」，按一下就打開並從頭播這一則，展開著的留著', async () => {
  const offs = [{ muted: true }, { soundEnabled: false }, { soundVolume: 0 }, { masterVolume: 0 }];
  await each(async (page, engine) => {
    for (const off of offs) {
      await page.evaluate(p => { window.plays.length = 0; window.roAudio.set({ muted: false, soundEnabled: true, soundVolume: 50, masterVolume: 100, ...p }); }, off); await say(page); await page.waitForSelector('.weather-news:not([hidden])'); await page.click('.wn-line');
      assert.equal(await page.textContent('.wn-voice'), OFF); await page.waitForFunction(() => document.querySelector('.wn-said').textContent.length > 4); assert.deepEqual(await page.evaluate(() => window.plays), [], '關著不播'); assert.equal(await page.evaluate(k => window.counts[k] > 0, off.muted || off.soundEnabled === false ? 'newsMuted' : 'newsZero'), true, '手機紀錄寫得出為什麼沒去要音檔'); if (off.muted) await shot(page, `sound-off-${engine}.png`);
      await page.click('.wn-voice'); await page.waitForFunction(() => window.plays.length === 1 && document.querySelector('.wn-said').textContent.length < 4); assert.equal(await page.evaluate(() => document.querySelector('.weather-news').classList.contains('is-open')), true, '還是展開的'); assert.equal(await page.textContent('.wn-voice'), '語音：開');
      const p = await page.evaluate(() => window.roAudio.get()); assert.ok(!p.muted && p.soundEnabled && p.soundVolume > 0 && p.masterVolume > 0); await page.evaluate(() => { window.news.stop(); window.news = null; });
    }
  });
});
void test('在別的地方把聲音打開、或語音從關改開：正在播的這則也從頭出聲；沒有錄音的那種不重來', async () => {
  await each(async page => {
    await page.evaluate(() => window.roAudio.set({ muted: true })); await say(page); await page.waitForFunction(() => document.querySelector('.wn-said')?.textContent.length > 4); await page.evaluate(() => window.roAudio.set({ muted: false })); await page.waitForFunction(() => window.plays.length === 1 && document.querySelector('.wn-said').textContent.length < 4);
    await page.click('.wn-line'); await page.click('.wn-voice'); assert.equal(await page.textContent('.wn-voice'), '語音：關'); await page.waitForTimeout(300); await page.click('.wn-voice'); await page.waitForFunction(() => window.plays.length === 2);
    await page.evaluate(() => { window.news.stop(); window.roAudio.set({ muted: true }); }); await say(page, { voice: false }); await page.waitForFunction(() => document.querySelector('.wn-said')?.textContent.length > 4); await page.evaluate(() => window.roAudio.set({ muted: false })); await page.waitForTimeout(300); assert.ok(await page.evaluate(() => document.querySelector('.wn-said').textContent.length > 4 && window.plays.length === 2));
  });
});
void test('劇情對話與手札重聽（speak）：同一句、同一個做法；收掉就不會再出聲', async () => {
  await each(async page => {
    const start = () => page.evaluate(async url => { const { speak } = await import('/odin-story-talk.mjs'), box = document.createElement('div'), into = document.createElement('p'); box.className = 'odin-story-say'; box.append(into); document.body.replaceChildren(box); window.plays.length = 0; window.roAudio.set({ muted: true }); window.talk = speak({ line: { text: '海風有點鹹。', audioUrl: url }, into, win: window, step: 10, player: () => new window.Audio() }); }, CLIP);
    await start(); assert.equal(await page.textContent('.odin-story-say p'), '海風有點鹹。', '字照出'); assert.equal(await page.textContent('.sound-off'), OFF); await page.click('.sound-off'); await page.waitForFunction(() => window.plays.length === 1); assert.equal(await page.locator('.sound-off').count(), 0); assert.equal(await page.textContent('.odin-story-say p'), '海風有點鹹。', '不會多一份字');
    await start(); await page.evaluate(() => { window.talk.stop(); window.roAudio.set({ muted: false }); }); await page.waitForTimeout(200); assert.deepEqual(await page.evaluate(() => [window.plays.length, document.querySelectorAll('.sound-off').length]), [0, 0]);
  });
});
void test('登入頁的音樂鈕只關背景音樂，不動全部靜音', async () => {
  const f = await createDashboardFixture(); let page; try {
    page = await openPage(f.browser, f.server, { width: 390, height: 844, mobile: true, insets: { top: 47, bottom: 34, left: 0, right: 0 } }); const press = () => page.evaluate(() => { document.querySelector('#authAudio').onclick(); const p = window.roAudio.get(); return [p.musicEnabled, p.muted, document.querySelector('#authAudio').dataset.audioState]; });
    await page.evaluate(() => window.roAudio.set({ muted: false, musicEnabled: true })); assert.deepEqual(await press(), [false, false, 'muted']); assert.deepEqual(await press(), [true, false, 'on']);
    await page.evaluate(() => window.roAudio.set({ muted: true })); assert.deepEqual(await press(), [true, false, 'on'], '全部靜音著：按一下就有音樂');
  } finally { await page?.close(); await f.close(); }
});
