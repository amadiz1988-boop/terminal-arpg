// G8L-211 the Odin eye's full screen on an iPhone home-screen app (12/06 user report on a real iPhone, Safari "Add to Home Screen"), in real WebKit with
// Playwright's iPhone 13 device and the home-screen app's marks (navigator.standalone, display-mode: standalone). Expected values come from the work order
// g211-fs-ios A-D and DESIGN §17: a photo shows its preview (12/06), 儲存照片 shares it (the share sheet's 儲存影像 = Photos) inside that tap, never a download or a navigation;
// without share the picture shows in the page (長按圖片可加入照片 + 關閉); a clip is shared from the sheet's own button, and where a home-screen app cannot
// share an mp4 (or the recorder fails) there is no 錄影 button; an iPhone cannot lock the turn: 轉橫向／轉直向 ask the player to turn the phone (the turn
// then changes the mode; a second press or 4 s puts the ask away); 關閉全螢幕 brings the window back from every state, failures included.
// Playwright's WebKit on Windows has no Web Share, MediaRecorder or captureStream: the scenarios add recording stand-ins for exactly those browser calls
// (share checks it runs inside the tap, like iOS); the real recorder is covered in Chromium (test-g211-odin-fullscreen.mjs video).
// ODIN_FS_IOS_SHOTS=<dir> saves iPhone screenshots (portrait, landscape, turn hint, photo preview) with ODIN_FS_IOS_HEAD in the corner.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { devices, webkit } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const FS = 'odin-fullscreen.mjs', CSS = 'odin-eye.css';
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const SHOTS = process.env.ODIN_FS_IOS_SHOTS;
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, viewport-fit=cover">
<link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/top-bar.css"><link rel="stylesheet" href="/${CSS}"></head>
<body style="margin:0;background:#1d2a1a"><main id="game"><section class="window combat-window" id="win" style="height:400px;box-sizing:border-box">
<div class="titlebar log-titlebar">LOG</div><div class="console" id="log" style="height:300px"><canvas id="c" width="320" height="240" style="width:100%;height:100%"></canvas></div></section></main></body></html>`;
let browser;
before(async () => { browser = await webkit.launch(); });
after(async () => { await browser?.close(); });

// The home-screen app, plus the stand-ins a scenario asks for: share (types it accepts; how it ends), the recorder (how it fails).
function homeScreen({ shareTypes = null, shareEnds = 'ok', recorder = null, api = null }) {
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
  const media = window.matchMedia.bind(window);
  window.matchMedia = query => /display-mode:\s*standalone/.test(query) ? { matches: true, media: query, addEventListener() {}, removeEventListener() {} } : media(query);
  window.shares = []; window.nav = 0; window.dataUrls = 0; // M26：拍照不再走 toDataURL（大圖 base64 暫存）
  const toDataURL = HTMLCanvasElement.prototype.toDataURL; HTMLCanvasElement.prototype.toDataURL = function (...a) { window.dataUrls += 1; return toDataURL.apply(this, a); };
  let inTap = false; // true only while the tap's own click is being dispatched (window capture -> ... -> window bubble)
  addEventListener('click', () => { inTap = true; }, true);
  addEventListener('click', () => { inTap = false; });
  addEventListener('beforeunload', () => { window.nav += 1; });
  if (shareTypes) {
    navigator.canShare = ({ files }) => files.every(file => shareTypes.includes(file.type));
    navigator.share = ({ files }) => {
      window.shares.push({ inTap: inTap && navigator.userActivation.isActive, files: files.map(f => [f.name, f.type]) }); window.shared = files[0];
      return shareEnds === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('share', shareEnds));
    };
  }
  if (recorder) {
    HTMLCanvasElement.prototype.captureStream = () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class {
      static isTypeSupported(type) { return type === 'video/mp4'; }
      constructor(stream, options) { if (recorder === 'ctor') throw new DOMException('recorder', 'NotSupportedError'); this.mimeType = options?.mimeType ?? ''; this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() {
        if (recorder === 'stop') throw new DOMException('recorder', 'InvalidStateError');
        this.state = 'inactive';
        queueMicrotask(() => { this.ondataavailable?.({ data: new Blob([new Uint8Array(64)], { type: 'video/mp4' }) }); this.onstop?.(); });
      }
    };
  }
  if (api === 'ipad') Element.prototype.requestFullscreen = function requestFullscreen() { return Promise.resolve(); }; // element full screen, no orientation lock
  if (api === 'refused' || api === 'pending') { // both, but the lock is refused (an iPad, a computer), at once or after a while (window.refuse())
    Element.prototype.requestFullscreen = function requestFullscreen() { return Promise.resolve(); };
    const lock = () => api === 'refused' ? Promise.reject(new DOMException('lock', 'NotSupportedError')) : new Promise((_, reject) => { window.refuse = () => reject(new DOMException('lock', 'NotSupportedError')); });
    Object.defineProperty(screen, 'orientation', { configurable: true, value: { type: 'portrait-primary', lock, unlock() {} } });
  }
}

async function run(overrides, script, stand = {}) {
  const ctx = await browser.newContext(stand.desk ? { viewport: { width: 844, height: 390 }, acceptDownloads: true } // a computer: no touch, a wide window
    : { ...devices['iPhone 13'], viewport: { width: 390, height: stand.tall ? 844 : 664 }, acceptDownloads: true, timezoneId: 'Asia/Taipei' }); // a Taiwan player's phone
  const page = await ctx.newPage();
  const errors = [], downloads = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('download', download => downloads.push(download.suggestedFilename()));
  page.on('popup', () => downloads.push('popup'));
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)) || 'index.html';
    if (path === 'index.html') return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? readFileSync(join(DASH, path)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(homeScreen, stand);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto('http://localhost/');
  await page.evaluate(async () => {
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
    const c = document.getElementById('c'), g = c.getContext('2d'); // a stand-in map: green ground, tiles, the hero
    g.fillStyle = '#5f8a4a'; g.fillRect(0, 0, 320, 240); g.strokeStyle = 'rgb(255 255 255 / 25%)';
    for (let x = 0; x < 320; x += 32) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 240); g.stroke(); }
    for (let y = 0; y < 240; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(320, y); g.stroke(); }
    g.fillStyle = '#ffd682'; g.beginPath(); g.arc(160, 120, 10, 0, Math.PI * 2); g.fill();
    window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => c });
    const w = document.getElementById('win'); w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
  });
  try {
    const out = await script(page);
    assert.deepEqual(errors, [], 'no page errors');
    assert.deepEqual(downloads, [], 'never a download or a new page (a home-screen app would leave the game)');
    assert.equal(await page.evaluate(() => window.nav), 0, 'never a navigation');
    return out;
  } finally { await ctx.close(); }
}

const look = page => page.evaluate(() => {
  const shown = s => { const n = document.querySelector(s); return n && !n.hidden ? n : null; };
  return { mode: window.fs.mode(), screen: document.documentElement.classList.contains('odin-fs'),
    buttons: [...document.querySelectorAll('.odin-fs-bar > button')].filter(b => !b.hidden && !b.closest('[hidden]')).map(b => b.getAttribute('aria-label')),
    hint: shown('.odin-fs-hint')?.textContent ?? null, sheet: shown('.odin-fs-sheet') ? { text: document.querySelector('.odin-fs-sheet p').textContent,
      media: document.querySelector('.odin-fs-sheet :is(img, video)').tagName, src: document.querySelector('.odin-fs-sheet :is(img, video)').src.slice(0, 22),
      buttons: [...document.querySelectorAll('.odin-fs-sheet button')].map(b => b.textContent) } : null,
    recording: window.fs.recording(), shares: window.shares };
});
// A player's tap: the button must be the thing under the finger (no layer over it), then the real click (real mouse/touch events at its centre).
async function tap(page, selector) {
  const top = await page.evaluate(s => { const n = document.querySelector(s), r = n?.getBoundingClientRect(); return !!r?.width && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === n; }, selector);
  assert.ok(top, `${selector} is under the finger`);
  await page.click(selector, { force: true }); // the hit check above is the actionability check: Playwright's own waits on animation frames, paused here
}
const press = (page, label) => tap(page, `.odin-fs-bar button[aria-label="${label}"]`);
// M26：拍照改 toBlob（非同步編碼）——按下後等預覽的圖載入完（頁面計時器是假時鐘，從這邊輪詢）：圖一載入會把下面的鈕往下推約 100 px，太早點會點到圖。
const pressPhoto = async page => { await press(page, '拍照'); for (let i = 0; i < 200 && !(await page.evaluate(() => Boolean(document.querySelector('.odin-fs-sheet img')?.naturalWidth))); i++) await new Promise(r => setTimeout(r, 25)); };
const turnPhone = async (page, wide) => {
  await page.evaluate(() => { window.turned = new Promise(resolve => matchMedia('(orientation: landscape)').addEventListener('change', resolve, { once: true })); });
  await page.setViewportSize(wide ? { width: 844, height: 390 } : { width: 390, height: 664 });
  await page.evaluate(() => window.turned);
};
const WINDOW = ['全螢幕'], PORTRAIT = ['隱藏介面', '沉浸模式', '拍照', '轉橫向', '收起工具列', '關閉全螢幕'], LANDSCAPE = ['隱藏介面', '沉浸模式', '拍照', '轉直向', '收起工具列', '關閉全螢幕']; // 12/06 portrait has 拍照／錄影 too; 12/06 隱藏介面 first
const PORTRAIT_REC = [...PORTRAIT.slice(0, 2), '錄影', ...PORTRAIT.slice(2)], LANDSCAPE_REC = [...LANDSCAPE.slice(0, 2), '錄影', ...LANDSCAPE.slice(2)];
const toLandscape = async page => { await press(page, '全螢幕'); await turnPhone(page, true); };
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.evaluate(head => { const t = document.body.appendChild(document.createElement('div')); t.id = 'headMark'; t.textContent = head;
    t.style.cssText = 'position:fixed;right:4px;bottom:4px;z-index:99;font:10px monospace;color:#fff;background:#0008;padding:1px 4px;pointer-events:none'; }, process.env.ODIN_FS_IOS_HEAD ?? 'head?');
  await page.screenshot({ path: join(SHOTS, name) });
  await page.evaluate(() => document.getElementById('headMark')?.remove());
};

// A1 拍照 with share (12/06: the same preview as a clip): the picture + 儲存照片 + 關閉, nothing shared yet; 儲存照片's own tap shares the PNG of the
// game canvas inside that tap, then the sheet goes; no download, no navigation.
const photoShared = async page => {
  await toLandscape(page);
  await shot(page, 'ios-landscape-844x390.png');
  await pressPhoto(page);
  const u = await look(page);
  assert.deepEqual([u.shares.length, u.sheet], [0, { text: '照片已拍好', media: 'IMG', src: 'blob:http://localhost/', buttons: ['儲存照片', '關閉'] }], 'the photo waits in its preview');
  await shot(page, 'ios-photo-share-preview-844x390.png');
  await tap(page, '.odin-fs-sheet button[data-act="share"]'); await page.clock.runFor(1);
  const v = await look(page);
  assert.equal(v.shares.length, 1, 'one tap, one share');
  assert.equal(await page.evaluate(() => window.dataUrls), 0, 'M26: the photo never goes through toDataURL (base64)');
  assert.deepEqual(v.shares[0].inTap, true, 'shared inside the tap (iOS refuses a share after it)');
  assert.match(v.shares[0].files[0][0], /^ghost-island-\d{4}-\d{2}-\d{2}-\d{6}\.png$/); assert.equal(v.shares[0].files[0][1], 'image/png');
  assert.deepEqual(await page.evaluate(async () => { const b = new DataView(await window.shared.arrayBuffer()); return [b.getUint32(0), b.getUint32(16), b.getUint32(20)]; }), [0x89504e47, 320, 240], 'a PNG, the canvas at its own size');
  assert.equal(v.sheet, null);
  assert.deepEqual(v.buttons, LANDSCAPE);
};
// A2 拍照 without share: the picture in the page with the long-press words and 關閉; 關閉 puts it away.
const photoPreview = async page => {
  await toLandscape(page);
  await pressPhoto(page);
  assert.deepEqual((await look(page)).sheet, { text: '長按圖片可加入照片', media: 'IMG', src: 'blob:http://localhost/', buttons: ['關閉'] });
  await shot(page, 'ios-photo-preview-844x390.png');
  await tap(page, '.odin-fs-sheet button[data-act="close"]');
  assert.equal((await look(page)).sheet, null);
};
// A3 the share refused (not allowed) / A4 the player cancels the share sheet -> the preview stays for another try.
const photoRefused = async page => { await toLandscape(page); await pressPhoto(page); await tap(page, '.odin-fs-sheet button[data-act="share"]'); await page.clock.runFor(1);
  const v = await look(page); assert.equal(v.shares.length, 1); assert.equal(v.sheet?.text, '照片已拍好'); };
const photoCancelled = async page => { await toLandscape(page); await pressPhoto(page); await tap(page, '.odin-fs-sheet button[data-act="share"]'); await page.clock.runFor(1);
  const v = await look(page); assert.equal(v.shares.length, 1); assert.equal(v.sheet?.text, '照片已拍好'); };

// B1 a home-screen app that cannot share an mp4: no 錄影 button (it could only download). B2 one that can: record, stop, then 儲存影片 shares the mp4 in
// that tap. B3 a recorder that fails at start: the button goes away instead of doing nothing.
const noVideoShare = async page => { await toLandscape(page); assert.deepEqual((await look(page)).buttons, LANDSCAPE); };
const videoShared = async page => {
  await toLandscape(page);
  assert.deepEqual((await look(page)).buttons, LANDSCAPE_REC);
  await press(page, '錄影');
  assert.equal((await look(page)).recording, true);
  await press(page, '錄影'); await page.clock.runFor(1);
  const v = await look(page);
  assert.deepEqual([v.recording, v.shares.length, v.sheet?.media, v.sheet?.buttons], [false, 0, 'VIDEO', ['儲存影片', '關閉']], 'the clip waits for its own tap');
  await tap(page, '.odin-fs-sheet button[data-act="share"]'); await page.clock.runFor(1);
  const w = await look(page);
  assert.equal(w.shares.length, 1); assert.equal(w.shares[0].inTap, true); assert.match(w.shares[0].files[0][0], /\.mp4$/); assert.equal(w.shares[0].files[0][1], 'video/mp4');
  assert.equal(w.sheet, null, 'saved: the sheet goes');
};
// E1 portrait 拍照 (12/06): the same preview, 儲存照片 shares the PNG (the canvas at its own size, named by the phone's Taiwan time: page clock 1000 ms =
// 1970-01-01 08:00:01 +08) inside its tap, still portrait. E2 portrait 錄影: stop, the clip's sheet, 儲存影片 shares the mp4 inside its tap.
// E3 a turn while recording stops and keeps the clip (its sheet); a preview stays through a turn; 關閉全螢幕 puts it away.
const portraitPhoto = async page => {
  await press(page, '全螢幕');
  assert.deepEqual((await look(page)).buttons, PORTRAIT_REC);
  await pressPhoto(page);
  const u = await look(page);
  assert.deepEqual([u.mode, u.shares.length, u.sheet], ['portrait', 0, { text: '照片已拍好', media: 'IMG', src: 'blob:http://localhost/', buttons: ['儲存照片', '關閉'] }], 'the photo waits in its preview');
  await shot(page, 'ios-portrait-photo-preview-390x844.png');
  await tap(page, '.odin-fs-sheet button[data-act="share"]'); await page.clock.runFor(1);
  const v = await look(page);
  assert.deepEqual([v.mode, v.sheet, v.shares.length, v.shares[0]?.inTap, v.shares[0]?.files[0]], ['portrait', null, 1, true, ['ghost-island-1970-01-01-080001.png', 'image/png']]);
  assert.deepEqual(await page.evaluate(async () => { const b = new DataView(await window.shared.arrayBuffer()); return [b.getUint32(0), b.getUint32(16), b.getUint32(20)]; }), [0x89504e47, 320, 240], 'a PNG, the canvas at its own size');
};
const portraitVideo = async page => {
  await press(page, '全螢幕');
  assert.deepEqual((await look(page)).buttons, PORTRAIT_REC);
  await press(page, '錄影');
  assert.equal((await look(page)).recording, true);
  await press(page, '錄影'); await page.clock.runFor(1);
  const v = await look(page);
  assert.deepEqual([v.mode, v.recording, v.shares.length, v.sheet?.media, v.sheet?.buttons], ['portrait', false, 0, 'VIDEO', ['儲存影片', '關閉']], 'the clip waits for its own tap');
  await tap(page, '.odin-fs-sheet button[data-act="share"]'); await page.clock.runFor(1);
  const w = await look(page);
  assert.deepEqual([w.sheet, w.shares.length, w.shares[0]?.inTap], [null, 1, true]);
  assert.match(w.shares[0].files[0][0], /^ghost-island-\d{4}-\d{2}-\d{2}-\d{6}\.mp4$/); assert.equal(w.shares[0].files[0][1], 'video/mp4');
};
const turnKeeps = async page => {
  await press(page, '全螢幕'); await press(page, '錄影');
  await turnPhone(page, true); await page.clock.runFor(1);
  const v = await look(page);
  assert.deepEqual([v.mode, v.recording, v.sheet?.media, v.sheet?.buttons], ['landscape', false, 'VIDEO', ['儲存影片', '關閉']], 'a turn stops the clip and keeps it');
  await tap(page, '.odin-fs-sheet button[data-act="close"]');
  await pressPhoto(page);
  await turnPhone(page, false);
  const w = await look(page);
  assert.deepEqual([w.mode, w.sheet?.text], ['portrait', '照片已拍好'], 'the preview stays through a turn');
  await press(page, '關閉全螢幕');
  assert.deepEqual(await look(page).then(x => [x.mode, x.sheet]), ['window', null], 'leaving full screen puts it away');
};
const videoBroken = async page => {
  await toLandscape(page);
  await press(page, '錄影');
  const v = await look(page);
  assert.deepEqual([v.recording, v.buttons], [false, LANDSCAPE]);
};

// C1 iPhone (no element full screen, no lock): 轉橫向 keeps portrait and asks to turn; the turn goes landscape and the ask goes. C2 a second press puts the
// ask away; C3 so do 4 s. C4 轉直向 asks the other way. C5 element full screen without a lock (iPad) asks too. C6 a refused lock goes back to portrait and asks.
const askTurn = async page => {
  await press(page, '全螢幕');
  await shot(page, 'ios-portrait-390x664.png');
  await press(page, '轉橫向');
  assert.deepEqual(await look(page).then(v => [v.mode, v.buttons, v.hint]), ['portrait', PORTRAIT, '請把手機轉成橫向']);
  await shot(page, 'ios-turn-hint-390x664.png');
  await turnPhone(page, true);
  assert.deepEqual(await look(page).then(v => [v.mode, v.buttons, v.hint]), ['landscape', LANDSCAPE, null]);
};
const askAgain = async page => { await press(page, '全螢幕'); await press(page, '轉橫向'); await press(page, '轉橫向'); assert.equal((await look(page)).hint, null); };
const askTimes = async page => {
  await press(page, '全螢幕'); await press(page, '轉橫向');
  await page.clock.runFor(3999); assert.equal((await look(page)).hint, '請把手機轉成橫向', 'still asking before 4 s');
  await page.clock.runFor(1); assert.equal((await look(page)).hint, null);
};
const askBack = async page => { await toLandscape(page); await press(page, '轉直向'); assert.deepEqual(await look(page).then(v => [v.mode, v.hint]), ['landscape', '請把手機轉成直向']); };
const askIpad = async page => { await press(page, '全螢幕'); await press(page, '轉橫向'); assert.deepEqual(await look(page).then(v => [v.mode, v.hint]), ['portrait', '請把手機轉成橫向']); };
const askRefused = async page => { await press(page, '全螢幕'); await press(page, '轉橫向'); await page.clock.runFor(1);
  assert.deepEqual(await look(page).then(v => [v.mode, v.buttons, v.hint]), ['portrait', PORTRAIT, '請把手機轉成橫向']); };
// C7 a refused lock on a screen already wide (a computer) keeps landscape, no ask; C8 a lock refused after the player closed full screen changes nothing.
const refusedButWide = async page => { await press(page, '全螢幕'); await press(page, '轉橫向'); await page.clock.runFor(1);
  assert.deepEqual(await look(page).then(v => [v.mode, v.hint]), ['landscape', null]); };
const refusedAfterClose = async page => { await press(page, '全螢幕'); await press(page, '轉橫向'); await press(page, '關閉全螢幕');
  await page.evaluate(() => window.refuse()); await page.clock.runFor(1);
  assert.deepEqual(await look(page).then(v => [v.mode, v.buttons, v.hint]), ['window', WINDOW, null]); };

// D 關閉全螢幕 from every state goes back to the window: buttons [全螢幕], no full-screen layout, no ask, no sheet, not recording. Closing while recording
// stops the clip and keeps it (the sheet offers 儲存影片, like #759's 'leaving landscape stops it' saves it); its 關閉 then leaves the plain window.
const CLOSE_FROM = {
  portrait: async page => { await press(page, '全螢幕'); },
  portraitPhoto: async page => { await press(page, '全螢幕'); await pressPhoto(page); },
  portraitRecording: async page => { await press(page, '全螢幕'); await press(page, '錄影'); },
  portraitAsking: async page => { await press(page, '全螢幕'); await press(page, '轉橫向'); },
  landscape: toLandscape,
  landscapeAsking: async page => { await toLandscape(page); await press(page, '轉直向'); },
  photoPreview: async page => { await toLandscape(page); await pressPhoto(page); },
  photoRefused: async page => { await toLandscape(page); await pressPhoto(page); await page.clock.runFor(1); },
  recording: async page => { await toLandscape(page); await press(page, '錄影'); },
  recordingStopFails: async page => { await toLandscape(page); await press(page, '錄影'); },
  videoSheet: async page => { await toLandscape(page); await press(page, '錄影'); await press(page, '錄影'); await page.clock.runFor(1); },
};
const CLOSE_STAND = { portraitPhoto: { shareTypes: ['image/png'] }, portraitRecording: { shareTypes: ['video/mp4'], recorder: 'ok' }, photoPreview: {}, photoRefused: { shareTypes: ['image/png'], shareEnds: 'NotAllowedError' }, recording: { shareTypes: ['video/mp4'], recorder: 'ok' },
  recordingStopFails: { shareTypes: ['video/mp4'], recorder: 'stop' }, videoSheet: { shareTypes: ['video/mp4'], recorder: 'ok' } };
const closeFrom = state => async page => {
  await CLOSE_FROM[state](page);
  assert.notEqual((await look(page)).mode, 'window', `${state} is a full-screen state`);
  await press(page, '關閉全螢幕'); await page.clock.runFor(1);
  const v = await look(page);
  const kept = state === 'recording' || state === 'portraitRecording' ? { text: '影片已錄好', media: 'VIDEO', src: 'blob:http://localhost/', buttons: ['儲存影片', '關閉'] } : null;
  assert.deepEqual([v.mode, v.screen, v.buttons, v.hint, v.sheet, v.recording], ['window', false, WINDOW, state === 'recordingStopFails' ? '這台裝置不能錄影' : null, kept, false], `closed from ${state}`); // 12/30：停不下來要說，不准安靜
  if (kept) { await tap(page, '.odin-fs-sheet button[data-act="close"]'); assert.equal((await look(page)).sheet, null); }
  await press(page, '全螢幕');
  assert.deepEqual((await look(page)).buttons, ['recording', 'portraitRecording', 'videoSheet'].includes(state) ? PORTRAIT_REC : PORTRAIT, `${state}: full screen again after`);
};

const SCENARIOS = {
  photoShared: [photoShared, { shareTypes: ['image/png'] }], photoPreview: [photoPreview, {}],
  photoRefused: [photoRefused, { shareTypes: ['image/png'], shareEnds: 'NotAllowedError' }], photoCancelled: [photoCancelled, { shareTypes: ['image/png'], shareEnds: 'AbortError' }],
  noVideoShare: [noVideoShare, { shareTypes: ['image/png'], recorder: 'ok' }], videoShared: [videoShared, { shareTypes: ['image/png', 'video/mp4'], recorder: 'ok' }],
  videoBroken: [videoBroken, { shareTypes: ['video/mp4'], recorder: 'ctor' }],
  portraitPhoto: [portraitPhoto, { shareTypes: ['image/png', 'video/mp4'], recorder: 'ok', tall: true }], // tall: 390x844, the screenshot size
  portraitVideo: [portraitVideo, { shareTypes: ['image/png', 'video/mp4'], recorder: 'ok' }],
  turnKeeps: [turnKeeps, { shareTypes: ['image/png', 'video/mp4'], recorder: 'ok' }],
  askTurn: [askTurn, {}], askAgain: [askAgain, {}], askTimes: [askTimes, {}], askBack: [askBack, {}], askIpad: [askIpad, { api: 'ipad' }], askRefused: [askRefused, { api: 'refused' }],
  refusedButWide: [refusedButWide, { api: 'refused', desk: true }], refusedAfterClose: [refusedAfterClose, { api: 'pending' }],
  ...Object.fromEntries(Object.keys(CLOSE_FROM).map(state => [`close_${state}`, [closeFrom(state), CLOSE_STAND[state] ?? {}]])),
};
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
for (const [name, [scenario, stand]] of Object.entries(SCENARIOS)) void test(`iPhone home-screen app: ${name}`, { timeout: 60000 }, () => run({}, scenario, stand));

const mutate = (path, from, to) => {
  const text = read(path);
  assert.ok(text.includes(from), `mutant anchor missing in ${path}: ${from}`);
  return { [path]: text.replace(from, to) };
};
const MUTANTS = {
  saveAfterTap: [mutate(FS, "else if (act === 'share') share(file)", "else if (act === 'share') new Promise(r => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); }).then(() => share(file))"), 'photoShared'], // 儲存照片 shares in a later task (iOS refuses)
  portraitSaveAfterTap: [mutate(FS, "else if (act === 'share') share(file)", "else if (act === 'share') new Promise(r => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); }).then(() => share(file))"), 'portraitPhoto'],
  photoNeverDelivered: [mutate(FS, "deliver(new view.File([blob], fileName('png'), { type: 'image/png' }));", "void blob;"), 'photoShared'], // M26：錨點隨 toBlob 改（原 photoByBlob＝toBlob 不交出照片）
  photoByDataUrl: [mutate(FS, "try { c?.toBlob?.(blob =>", "try { c?.toDataURL?.('image/png'); c?.toBlob?.(blob =>"), 'photoShared'], // M26：又走 base64
  neverShares: [mutate(FS, "typeof nav?.share === 'function' && nav.canShare?.({ files: [file] }) === true", 'false'), 'photoShared'],
  shareWithoutCanShare: [mutate(FS, "typeof nav?.share === 'function' && nav.canShare?.({ files: [file] }) === true", "typeof nav?.share === 'function'"), 'noVideoShare'],
  appDownloads: [mutate(FS, 'if (shareable(file) || standalone()) showSheet(file, url); else save(file, file.name);', 'if (shareable(file)) showSheet(file, url); else save(file, file.name);'), 'photoPreview'],
  photoSharedNoPreview: [mutate(FS, 'if (shareable(file) || standalone()) showSheet(file, url);', 'if (shareable(file)) void share(file); else if (standalone()) showSheet(file, url);'), 'photoShared'], // the old one-tap share
  portraitPhotoSharedNoPreview: [mutate(FS, 'if (shareable(file) || standalone()) showSheet(file, url);', 'if (shareable(file)) void share(file); else if (standalone()) showSheet(file, url);'), 'portraitPhoto'],
  notStandalone: [mutate(FS, "nav?.standalone === true || view.matchMedia('(display-mode: standalone)').matches", 'false'), 'photoPreview'],
  refusedDropsPreview: [mutate(FS, 'share(file).then(() => showSheet(null), () => {})', 'share(file).then(() => showSheet(null), () => showSheet(null))'), 'photoRefused'],
  cancelDropsPreview: [mutate(FS, 'share(file).then(() => showSheet(null), () => {})', 'share(file).then(() => showSheet(null), () => showSheet(null))'), 'photoCancelled'],
  photoReadyNoWords: [mutate(FS, "'照片已拍好'", "''"), 'photoShared'],
  previewNoLongPressWords: [mutate(FS, "'長按圖片可加入照片'", "''"), 'photoPreview'],
  previewNoClose: [mutate(FS, "if (act === 'close') showSheet(null);", "if (false) showSheet(null);"), 'photoPreview'],
  recordWithoutShare: [mutate(FS, "&& (!standalone() || shareable(new view.File([], 'clip.mp4', { type: 'video/mp4' })));", ';'), 'noVideoShare'],
  clipDownloads: [mutate(FS, 'if (shareable(file) || standalone()) showSheet(file); else save(file, file.name);', 'save(file, file.name);'), 'videoShared'],
  clipSharedAfterTap: [mutate(FS, 'if (shareable(file) || standalone()) showSheet(file);', 'if (shareable(file) || standalone()) void share(file);'), 'videoShared'],
  clipNoSaveButton: [mutate(FS, '${shareable(file) ? `<button', '${shareable(file) && !video ? `<button'), 'videoShared'],
  photoNoSaveButton: [mutate(FS, '${shareable(file) ? `<button', '${shareable(file) && video ? `<button'), 'photoShared'],
  portraitPhotoNoSaveButton: [mutate(FS, '${shareable(file) ? `<button', '${shareable(file) && video ? `<button'), 'portraitPhoto'],
  portraitNoPhoto: [mutate(FS, "['photo', 'portrait landscape',", "['photo', 'landscape',"), 'portraitPhoto'],
  portraitNoRecord: [mutate(FS, "['rec', 'portrait landscape',", "['rec', 'landscape',"), 'portraitVideo'],
  portraitOrder: [(() => { const t = read(FS), wide = /^ {2}\['wide'.*\n/m.exec(t)?.[0]; assert.ok(wide, 'mutant anchor missing: wide row');
    return { [FS]: t.replace(wide, '').replace("  ['rec', ", `${wide}  ['rec', `) }; })(), 'portraitVideo'], // 轉橫向 moved before 錄影／拍照
  nameInUtc: [mutate(FS, 't.getTime() - t.getTimezoneOffset() * 60000', 't.getTime()'), 'portraitPhoto'],
  turnKeepsRecording: [mutate(FS, '    stopRecording(); // 12/06', '    if (!screen) stopRecording(); // 12/06'), 'turnKeeps'],
  turnDropsPreview: [mutate(FS, '    if (!screen) showSheet(null);', '    showSheet(null);'), 'turnKeeps'],
  clipSaveDoesNothing: [mutate(FS, "else if (act === 'share') share(file).then(() => showSheet(null), () => {});", ''), 'videoShared'],
  clipSavedSheetStays: [mutate(FS, 'share(file).then(() => showSheet(null), () => {})', 'share(file).then(() => {}, () => {})'), 'videoShared'],
  brokenRecorderStays: [mutate(FS, 'recordBroken = true; paint(); return;', 'return;'), 'videoBroken'],
  iphoneSetsLandscape: [mutate(FS, "if (mode === next && wide.matches !== (next === 'landscape')) { set(before); showHint(next); }", ''), 'askTurn'],
  ipadSetsLandscape: [mutate(FS, "if (mode === next && wide.matches !== (next === 'landscape')) { set(before); showHint(next); }", ''), 'askIpad'],
  refusedStaysLandscape: [mutate(FS, "if (mode === next && wide.matches !== (next === 'landscape')) { set(before); showHint(next); }", 'if (mode === next) set(before);'), 'askRefused'],
  refusedOnWideReverts: [mutate(FS, "if (mode === next && wide.matches !== (next === 'landscape'))", 'if (mode === next)'), 'refusedButWide'],
  refusedAfterCloseReopens: [mutate(FS, "if (mode === next && wide.matches !== (next === 'landscape'))", "if (wide.matches !== (next === 'landscape'))"), 'refusedAfterClose'],
  turnKeepsHint: [mutate(FS, '    showHint(null);\n    stopRecording(); // 12/06', '    stopRecording(); // 12/06'), 'askTurn'],
  secondPressReasks: [mutate(FS, "if (hint?.dataset.turn === next) { showHint(null); return; }", ''), 'askAgain'],
  hintStays: [mutate(FS, 'hint.dataset.timer = String(view.setTimeout(() => showHint(null), HINT_MS));', ''), 'askTimes'],
  hintWrongWay: [mutate(FS, "landscape: '請把手機轉成橫向', portrait: '請把手機轉成直向'", "landscape: '請把手機轉成橫向', portrait: '請把手機轉成橫向'"), 'askBack'],
  stopThrowsThrough: [mutate(FS, "try { if (rec.state !== 'inactive') rec.stop(); } catch { recordBroken = true; }", "if (rec.state !== 'inactive') rec.stop();"), 'close_recordingStopFails'],
  closeKeepsSheet: [mutate(FS, '    if (!screen) showSheet(null);', ''), 'close_photoPreview'],
  closeKeepsPortraitSheet: [mutate(FS, '    if (!screen) showSheet(null);', ''), 'close_portraitPhoto'],
  closeKeepsPortraitRecording: [mutate(FS, '    stopRecording(); // 12/06', '    if (screen) stopRecording(); // 12/06'), 'close_portraitRecording'],
  sheetCoversBar: [mutate(CSS, '.odin-fs-hint, .odin-fs-sheet { position: fixed; inset: 0; z-index: 41; display: grid; place-items: center; pointer-events: none;', '.odin-fs-hint, .odin-fs-sheet { position: fixed; inset: 0; z-index: 41; display: grid; place-items: center;'), 'close_photoPreview'],
  hintCoversBar: [mutate(CSS, '.odin-fs-hint, .odin-fs-sheet { position: fixed; inset: 0; z-index: 41; display: grid; place-items: center; pointer-events: none;', '.odin-fs-hint, .odin-fs-sheet { position: fixed; inset: 0; z-index: 41; display: grid; place-items: center;'), 'askAgain'],
};
for (const [name, [overrides, key]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 120000 }, async () => {
  const [scenario, stand] = SCENARIOS[key];
  await assert.rejects(run(overrides, scenario, stand), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
