// G8L-211 W3 the Odin eye's full screen (g211-town-explore DESIGN §17 corrections, 12/05, flow odin_eye_fullscreen_flow_v2), in real Chromium on the
// real sources. Expected values come from the design, not the code: the eye's first two presses show no full-screen button; from the fully open eye
// (window) the button goes to portrait full screen; turn button or phone turned -> landscape; back (button or phone) -> portrait, never the window;
// close -> window; a phone turned while in the window -> landscape. Buttons: window [全螢幕]; portrait [隱藏介面, 錄影, 拍照, 轉橫向, 關閉全螢幕] (12/06); landscape [隱藏介面, 錄影, 拍照,
// 轉直向, 關閉全螢幕], close last (the top-right corner). Legacy refits its canvas to the new screen (Renderer/Renderer.js:291-334: canvas = window x dpr,
// perspective from width / height): the eye's canvas must cover the screen at the screen's own aspect (no black edge, no stretch).
// Every rule has a mutant below (the source changed in memory, served instead of the file): each must turn a scenario red.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const FS = 'odin-fullscreen.mjs', CSS = 'odin-eye.css';
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
const SHOTS = process.env.ODIN_FS_SHOTS; // a folder: the scenarios that look at the real page also save their screenshots there
// The real page with only the eye's own scripts (app.js and the rest would ask a server for a login); the scenario mounts the eye itself.
const EYE_SCRIPTS = new Set(['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye-seam.js', 'odin-eye-glow.js', 'odin-eye.js']);
const realPage = () => read('index.html').replace(/<script[\s\S]*?<\/script>/g, tag => EYE_SCRIPTS.has(/src="\/([^"]+)"/.exec(tag)?.[1]) ? tag : '');
const SMALL = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/top-bar.css">
<link rel="stylesheet" href="/${CSS}"></head><body style="margin:0;height:3000px"><main id="game"><section class="window combat-window" id="win" style="height:400px;box-sizing:border-box">
<div class="titlebar log-titlebar">LOG</div><div class="console" id="log" style="height:300px">log</div><canvas id="c" width="40" height="30"></canvas></section></main></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script, { viewport = { width: 390, height: 844 }, touch = true, real = false, init = null } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, deviceScaleFactor: real ? 2 : 1, acceptDownloads: true, timezoneId: 'Asia/Taipei' }); // the players' phones
  const page = await ctx.newPage();
  page.dpr = real ? 2 : 1;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)) || 'index.html';
    if (path === 'index.html' && !real) return route.fulfill({ contentType: 'text/html', body: SMALL });
    if (path === 'index.html') return route.fulfill({ contentType: 'text/html', body: realPage() });
    if (path.startsWith('api/')) return route.fulfill({ status: 404, body: '' });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? readFileSync(join(DASH, path)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  // Spies on the browser calls the design names (screen.orientation.lock / unlock); the real ones still run.
  await page.addInitScript(() => {
    window.locks = []; window.recorded = 0;
    if (window.MediaRecorder) window.MediaRecorder = class extends window.MediaRecorder { // the real recorder; the spy only counts its data
      constructor(...args) { super(...args); window.recorded = 0; window.recordedFrom = args[0].getVideoTracks()[0]?.canvas?.id; this.addEventListener('dataavailable', event => { window.recorded += event.data.size; }); }
    };
    const o = screen.orientation, lock = o.lock.bind(o), unlock = o.unlock.bind(o);
    o.lock = kind => { window.locks.push(kind); return lock(kind).catch(() => {}); };
    o.unlock = () => { window.locks.push('unlock'); try { unlock(); } catch { /* not locked */ } };
  });
  if (init) await page.addInitScript(init);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000); // page time moves only by runFor (the 60 s clip)
  await page.goto('http://localhost/');
  try { const out = await script(page); assert.deepEqual(errors, [], 'no page errors'); return out; } finally { await ctx.close(); }
}
// The small page: the window is marked like odin-eye.js does (class odin-eye-full while fully open, data-odin-eye open / closing).
async function mount(page) {
  await page.evaluate(async () => {
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
    const c = document.getElementById('c'), g = c.getContext('2d'); g.fillRect(0, 0, 40, 30);
    let n = 0; window.draw = () => { g.fillStyle = `hsl(${(n += 40) % 360} 60% 50%)`; g.fillRect(0, 0, 40, 30); };
    window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => c });
    window.eye = (fullOn, phase) => { const w = document.getElementById('win'); w.classList.toggle('odin-eye-full', fullOn); if (phase) w.dataset.odinEye = phase; else delete w.dataset.odinEye; };
  });
}
// One real rendering step (media query changes, then resize observers, are delivered there); no sleep, no page timer.
const settle = page => page.evaluate(() => new Promise(resolve => { const o = new ResizeObserver(() => { o.disconnect(); resolve(); }); o.observe(document.body); }));
// What the player sees: the mode mark, the visible buttons left to right, the browser's full screen and the window's box.
// The browser's full screen changes after its own promise: wait (bounded) for the state the row expects, then compare everything.
const look = async (page, api) => {
  if (api !== undefined) await page.waitForFunction(on => (document.fullscreenElement === document.documentElement) === on, api, { timeout: 5000 }).catch(() => {});
  return page.evaluate(() => {
  const bar = document.querySelector('.odin-fs-bar'), r = document.getElementById('win').getBoundingClientRect();
  return { mode: document.documentElement.dataset.odinFs ?? (bar.hidden ? 'off' : 'window'), buttons: bar.hidden ? [] : [...bar.children].filter(b => !b.hidden).map(b => b.getAttribute('aria-label')),
    api: document.fullscreenElement === document.documentElement, box: [r.left, r.top, r.width, r.height].map(Math.round) };
  });
};
const press = (page, label) => page.click(`.odin-fs-bar button[aria-label="${label}"]`);
// A phone turned: the device metrics change like a rotation (Playwright's setViewportSize resizes the window, which Chromium refuses in full screen).
const turn = async (page, width, height) => {
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => { window.turned = new Promise(resolve => matchMedia('(orientation: landscape)').addEventListener('change', resolve, { once: true })); });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: page.dpr ?? 1, mobile: false,
    screenOrientation: width > height ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } });
  await page.evaluate(() => window.turned);
  page.turned = true;
  await settle(page);
};
const WINDOW = ['全螢幕'], PORTRAIT = ['隱藏介面', '沉浸模式', '錄影', '拍照', '轉橫向', '收起工具列', '關閉全螢幕'], LANDSCAPE = ['隱藏介面', '沉浸模式', '錄影', '拍照', '轉直向', '收起工具列', '關閉全螢幕']; // 12/06 隱藏介面 first
const inWindow = async page => { await mount(page); await page.evaluate(() => window.eye(true, 'open')); await settle(page); };

// T0 the eye's first two presses (closed, half) and its closing show no button; only fully open (class full, phase open) shows 全螢幕.
const presses = async page => {
  await mount(page);
  for (const [fullOn, phase, want] of [[false, null, []], [false, 'open', []], [true, 'closing', []], [true, 'open', WINDOW], [false, 'closing', []]]) {
    await page.evaluate(([f, p]) => window.eye(f, p), [fullOn, phase]); await settle(page);
    assert.deepEqual((await look(page)).buttons, want, `full=${String(fullOn)} phase=${String(phase)}`);
  }
};
// T1 window -> 全螢幕 -> portrait: the browser's own full screen, the window is the whole screen, buttons 錄影 拍照 轉橫向 關閉全螢幕 (12/06).
const toPortrait = async page => {
  await inWindow(page);
  assert.deepEqual(await look(page, false), { mode: 'window', buttons: WINDOW, api: false, box: [0, 0, 390, 400] });
  await press(page, '全螢幕'); await settle(page);
  assert.deepEqual(await look(page, true), { mode: 'portrait', buttons: PORTRAIT, api: true, box: [0, 0, 390, 844] });
};
// T2 portrait -> 轉橫向 -> landscape, the screen locked to landscape (Android; iPhone cannot lock).
const toLandscapeByButton = async page => {
  await toPortrait(page);
  await press(page, '轉橫向'); await settle(page);
  assert.deepEqual(await look(page, true), { mode: 'landscape', buttons: LANDSCAPE, api: true, box: [0, 0, 390, 844] });
  assert.deepEqual(await page.evaluate(() => window.locks), ['landscape']);
};
// T3 portrait -> phone turned -> landscape.
const toLandscapeByTurn = async page => {
  await toPortrait(page);
  await turn(page, 844, 390);
  assert.deepEqual(await look(page, true), { mode: 'landscape', buttons: LANDSCAPE, api: true, box: [0, 0, 844, 390] });
};
// T4 landscape -> 轉直向 -> portrait (locked portrait), not the window.
const backByButton = async page => {
  await toLandscapeByButton(page);
  await press(page, '轉直向'); await settle(page);
  assert.deepEqual(await look(page, true), { mode: 'portrait', buttons: PORTRAIT, api: true, box: [0, 0, 390, 844] });
  assert.deepEqual(await page.evaluate(() => window.locks), ['landscape', 'portrait']);
};
// T5 landscape -> phone turned back -> portrait full screen, not the window.
const backByTurn = async page => {
  await toLandscapeByTurn(page);
  await turn(page, 390, 844);
  assert.deepEqual(await look(page, true), { mode: 'portrait', buttons: PORTRAIT, api: true, box: [0, 0, 390, 844] });
};
// T6 關閉全螢幕 (portrait and landscape) -> the window: the browser leaves full screen and the lock is let go; the window box comes back.
const close = async page => {
  await toLandscapeByButton(page);
  await press(page, '關閉全螢幕'); await settle(page);
  assert.deepEqual(await look(page, false), { mode: 'window', buttons: WINDOW, api: false, box: [0, 0, 390, 400] });
  assert.equal((await page.evaluate(() => window.locks)).at(-1), 'unlock');
  await press(page, '全螢幕'); await settle(page);
  await press(page, '關閉全螢幕'); await settle(page);
  assert.deepEqual(await look(page, false), { mode: 'window', buttons: WINDOW, api: false, box: [0, 0, 390, 400] }, 'from portrait too');
};
// T7 window -> phone turned -> landscape at once (the full-screen button is for portrait).
const windowTurned = async page => {
  await inWindow(page);
  await turn(page, 844, 390);
  assert.deepEqual(await look(page, false), { mode: 'landscape', buttons: LANDSCAPE, api: false, box: [0, 0, 844, 390] });
};
// T8 the browser's own way out (Esc, Android back) is the player's close: back to the window.
const browserExit = async page => {
  await toPortrait(page);
  await page.evaluate(() => document.exitFullscreen()); await settle(page);
  assert.deepEqual(await look(page, false), { mode: 'window', buttons: WINDOW, api: false, box: [0, 0, 390, 400] });
};
// T9 the eye leaving full (closing) while in full screen ends it: no button, no full screen.
const eyeLeaves = async page => {
  await toPortrait(page);
  await page.evaluate(() => window.eye(true, 'closing')); await settle(page);
  assert.deepEqual(await look(page, false), { mode: 'off', buttons: [], api: false, box: [0, 0, 390, 400] });
};
// T10 a computer (no touch) is out of scope (DESIGN §17): a wide window does not turn the eye into full screen.
const desktop = async page => {
  await inWindow(page);
  await turn(page, 844, 390);
  assert.equal((await look(page)).mode, 'window');
};
// T11 iPhone Safari (no element full screen): the same layout by CSS alone, no browser full screen, no error.
const noApi = async page => {
  await inWindow(page);
  await press(page, '全螢幕'); await settle(page);
  assert.deepEqual(await look(page, false), { mode: 'portrait', buttons: PORTRAIT, api: false, box: [0, 0, 390, 844] });
  await turn(page, 844, 390);
  assert.deepEqual(await look(page, false), { mode: 'landscape', buttons: LANDSCAPE, api: false, box: [0, 0, 844, 390] });
};
const iphone = () => { Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; };

// M1 拍照 (landscape and, 12/06, portrait) saves the game canvas as a PNG download (nothing uploaded), named by the phone's local time (Taiwan, 12/06:
// page clock 1000 ms = 1970-01-01 08:00:01 +08); M2 錄影 records the canvas, shows the red dot, a second press saves the video, a clip stops and saves
// itself at 60 s, a turn either way stops it and keeps it (12/06); M3 no MediaRecorder: no 錄影 button.
const snap = async page => {
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, '拍照')]);
  assert.equal(download.suggestedFilename(), 'ghost-island-1970-01-01-080001.png');
  const bytes = readFileSync(await download.path());
  assert.deepEqual([...bytes.subarray(1, 4)], [0x50, 0x4e, 0x47], 'a PNG');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [40, 30], 'the game canvas, its own size');
};
const photo = async page => { await toLandscapeByButton(page); await snap(page); };
// phone-std 8c: a phone's WebGL canvas keeps nothing once a frame has been shown (odin-rbl-context.mjs), so the photo is the next frame, read as soon as it is drawn
// (drawn()); read in the tap itself it is empty.
const photoNextFrame = async page => {
  await page.evaluate(async () => {
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
    const c = document.getElementById('c').cloneNode(), shots = []; document.getElementById('c').replaceWith(c);
    const gl = c.getContext('webgl2', { alpha: false, depth: false, antialias: false, preserveDrawingBuffer: false });
    window.frame = () => { gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); for (const take of shots.splice(0)) take(); };
    window.blobs = []; const make = URL.createObjectURL; URL.createObjectURL = b => { window.blobs.push(b); return make.call(URL, b); };
    window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => c, drawn: fn => shots.push(fn) });
    const w = document.getElementById('win'); w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
  });
  await settle(page); await press(page, '全螢幕'); await settle(page);
  await page.evaluate(() => window.frame()); await settle(page); await settle(page); // shown: the buffer is given up
  await press(page, '拍照'); await settle(page);
  assert.equal(await page.locator('#win').getAttribute('data-odin-capture'), '');
  await page.evaluate(() => window.frame());
  await page.waitForFunction(() => !document.getElementById('win').hasAttribute('data-odin-capture'));
  await page.waitForFunction(() => window.blobs.length > 0, null, { timeout: 5000 }).catch(() => {});
  const got = await page.evaluate(async () => { const b = await createImageBitmap(window.blobs[0]), o = document.createElement('canvas'), g = o.getContext('2d'); o.width = b.width; o.height = b.height; g.drawImage(b, 0, 0); return [window.blobs.length, b.width, b.height, ...g.getImageData(20, 15, 1, 1).data]; });
  assert.deepEqual(got, [1, 40, 30, 0, 255, 0, 255], 'one photo, the frame just drawn');
};
const photoPortrait = async page => { await toPortrait(page); await snap(page); assert.equal((await look(page)).mode, 'portrait'); };
const video = async page => {
  await toLandscapeByButton(page);
  const recording = () => page.evaluate(() => [window.fs.recording(), document.querySelector('.odin-fs-rec').classList.contains('is-recording')]);
  const filmed = () => page.waitForFunction(() => { window.draw(); return window.recorded > 0; }, null, { polling: 50, timeout: 20000 }); // the canvas changes like a game's
  await press(page, '錄影');
  assert.deepEqual(await recording(), [true, true]);
  assert.equal(await page.locator('#win').getAttribute('data-odin-capture'), '');
  assert.equal(await page.evaluate(() => window.recordedFrom), 'c', 'the game canvas only (no minimap, no buttons)');
  await filmed();
  const [manual] = await Promise.all([page.waitForEvent('download'), press(page, '錄影')]);
  assert.match(manual.suggestedFilename(), /^ghost-island-\d{4}-\d{2}-\d{2}-\d{6}\.(webm|mp4)$/);
  assert.deepEqual(await recording(), [false, false]);
  assert.equal(await page.locator('#win').getAttribute('data-odin-capture'), null);
  await press(page, '錄影'); await filmed();
  await page.clock.runFor(59999);
  assert.deepEqual(await recording(), [true, true], 'still recording before 60 s');
  const auto = page.waitForEvent('download'); auto.catch(() => {});
  await page.clock.runFor(1);
  assert.deepEqual(await recording(), [false, false], '60 s stops it');
  assert.match((await auto).suggestedFilename(), /\.(webm|mp4)$/);
  await press(page, '錄影'); await filmed();
  const turned = page.waitForEvent('download'); turned.catch(() => {});
  await press(page, '轉直向');
  assert.deepEqual(await recording(), [false, false], 'leaving landscape stops it');
  await turned;
  assert.deepEqual((await look(page)).buttons, PORTRAIT);
  await press(page, '錄影'); await filmed(); // 12/06 portrait records too; turning to landscape stops and keeps it
  assert.deepEqual(await recording(), [true, true]);
  const back = page.waitForEvent('download'); back.catch(() => {});
  await press(page, '轉橫向');
  assert.deepEqual(await recording(), [false, false], 'leaving portrait stops it');
  assert.match((await back).suggestedFilename(), /^ghost-island-\d{4}-\d{2}-\d{2}-\d{6}\.(webm|mp4)$/);
};
const noRecorder = async page => {
  await inWindow(page);
  await press(page, '全螢幕'); await settle(page);
  await press(page, '轉橫向'); await settle(page);
  assert.deepEqual((await look(page)).buttons, ['隱藏介面', '沉浸模式', '拍照', '轉直向', '收起工具列', '關閉全螢幕']);
};

// R1..R3 the real page (its own CSS) with the real eye fully open over a stand-in Legacy canvas (the size call is Legacy's Renderer.resize contract:
// canvas = panel x dpr). town: Native allows the walk (stick + enter card); field: no walk, so no stick and no enter card (DESIGN §17).
async function realEye(page, town) {
  await page.evaluate(async town => {
    document.getElementById('auth').classList.add('hidden'); document.body.classList.add('nav-sheet-mode', 'nav-float'); // as app.js show() and mobile-nav.js leave a phone
    const game = document.getElementById('game'); game.classList.remove('hidden');
    document.getElementById('lobby').classList.remove('active'); document.getElementById('hunt').classList.add('active');
    const log = document.getElementById('log');
    log.innerHTML = Array.from({ length: 30 }, (_, i) => `<div class="event hurt"><span>[攻擊] 波利 受到 ${100 + i} 點傷害</span></div>`).join('');
    const canvas = document.createElement('canvas'), sizes = [];
    const paint = (cx, cy) => { // a stand-in map: square tiles (a stretched canvas shows them as rectangles) and the hero where the eye puts him
      const g = canvas.getContext('2d'), k = canvas.width / parseFloat(canvas.style.width || canvas.width);
      g.fillStyle = '#5f8a4a'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.strokeStyle = 'rgb(255 255 255 / 25%)'; const step = 32 * (Number.isFinite(k) && k > 0 ? k : 1);
      for (let x = 0; x < canvas.width; x += step) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, canvas.height); g.stroke(); }
      for (let y = 0; y < canvas.height; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(canvas.width, y); g.stroke(); }
      g.fillStyle = '#ffd682'; g.beginPath(); g.arc(cx * k, cy * k, 10 * k, 0, Math.PI * 2); g.fill();
    };
    const stage = { canvas, active: () => true, ready: () => true, syncVolume() {}, music() {},
      size(w, h, dpr, cx, cy) { sizes.push([w, h, dpr]); canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); paint(cx, cy); } };
    let clock = 1000, id = 0; const queue = new Map();
    window.step = ms => { clock += ms; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); };
    window.eyeApi = window.roOdinEye.mount({ legacyScene: () => stage, storage: null, now: () => clock, requestAnimationFrame: fn => { queue.set(++id, fn); return id; }, cancelAnimationFrame: key => queue.delete(key) });
    window.stage = { canvas, sizes };
    const [{ createOdinFullscreen }, { createOdinExplore }] = await Promise.all([import('/odin-fullscreen.mjs'), import('/odin-explore.mjs')]);
    const win = log.closest('.combat-window');
    window.fs = createOdinFullscreen({ win, canvas: () => canvas });
    const explore = createOdinExplore({ win, charId: () => 7, viewerToken: () => 'tok', post: () => Promise.resolve({}), mapName: () => '普隆德拉' });
    explore.update(town ? { allowed: true, near: [{ id: 1, dst: 'prt_in', d: 3 }] } : { allowed: false });
    window.eyeApi.open(false); window.step(16);
    window.eyeApi.full(); for (let t = 0; t < 4000; t += 50) window.step(50);
  }, town);
  await settle(page);
}
const frame = page => settle(page).then(() => page.evaluate(() => window.step(16)));
// The game canvas against the screen: its box, its backing store (dpr 2) and Legacy's last size call.
const picture = page => page.evaluate(() => {
  const c = window.stage.canvas, r = c.getBoundingClientRect();
  return { box: [r.left, r.top, r.width, r.height].map(Math.round), store: [c.width, c.height], size: window.stage.sizes.at(-1), shown: !c.hidden };
});
const ui = page => page.evaluate(() => {
  const rect = s => { const n = document.querySelector(s); if (!n || n.hidden || n.closest('[hidden]')) return null; const r = n.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null; };
  const hit = s => { const n = document.querySelector(s), r = n?.getBoundingClientRect(); return r?.width ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(s) === n : false; };
  return { bar: rect('.odin-fs-bar'), close: rect('.odin-fs-close'), stick: rect('.odin-explore-stick'), zone: rect('.odin-explore-zone'), enter: rect('.odin-explore-enter'), titlebar: rect('.log-titlebar'),
    battle: rect('.odin-eye-battle'), log: rect('#log'), win: rect('.combat-window'), barOnTop: hit('.odin-fs-bar button:not([hidden])'), stickOnTop: hit('.odin-explore-zone') };
});
// The screen as the device metrics show it (Playwright's own screenshot would put its viewport back, turning the phone).
const shot = async (page, name) => {
  if (!SHOTS) return;
  if (!page.turned) { await page.screenshot({ path: join(SHOTS, name) }); return; } // Playwright's own while its viewport is the screen
  const { data } = await (await page.context().newCDPSession(page)).send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(SHOTS, name), Buffer.from(data, 'base64'));
};
const frosted = page => page.evaluate(() => getComputedStyle(document.querySelector('.combat-window')).backdropFilter);
const realWindow = async page => {
  await realEye(page, true); await frame(page);
  assert.equal(await frosted(page), 'blur(16px) saturate(1.4)', 'a window in the page keeps the frosted glass of every window');
  const u = await ui(page), p = await picture(page);
  assert.equal(p.shown, true);
  // 12/06 R-版面 2 (user): exploring in a town, the battle log under the window is gone (the eye reaches the screen's bottom instead).
  assert.ok(u.titlebar && !u.battle, 'the window keeps the LOG titlebar; exploring, no battle log under it');
  assert.ok(u.bar && u.bar[1] >= u.titlebar[3] && u.bar[2] <= u.win[2] && u.bar[2] >= u.win[2] - 8, `全螢幕 at the game's top-right, under the titlebar ${JSON.stringify(u)}`);
  await shot(page, 'window-390x844.png');
  assert.ok(u.barOnTop && u.stick && u.enter, `the button is clickable; the stick and enter card show in a town ${JSON.stringify(u)}`);
  return u;
};
const realPortrait = async page => {
  await realWindow(page);
  await press(page, '全螢幕'); await frame(page);
  const u = await ui(page), p = await picture(page);
  assert.deepEqual({ titlebar: u.titlebar, battle: u.battle, log: u.log, win: u.win }, { titlebar: null, battle: null, log: [0, 0, 390, 844], win: [0, 0, 390, 844] }, 'only the game');
  assert.deepEqual(p, { box: [0, 0, 390, 844], store: [780, 1688], size: [390, 844, 2], shown: true }, 'Legacy refit to the screen: no black edge, no stretch');
  assert.equal(await frosted(page), 'none', 'FPS-4 d: the whole screen is the opaque game picture, no full-screen blur behind it (the discs below keep theirs)');
  assert.ok(u.close[2] === u.bar[2] && u.close[1] < 60 && u.barOnTop, `關閉全螢幕 is the top-right corner ${JSON.stringify(u)}`);
  const disc = ['0px', 'rgba(0, 0, 0, 0)', '50%', 'rgba(12, 20, 38, 0.58)', 'blur(12px) saturate(1.6)'];
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.odin-fs-bar button:not([hidden])')].map(b => { const c = getComputedStyle(b), d = getComputedStyle(b.firstElementChild);
    return [b.getAttribute('aria-label'), c.borderTopWidth, c.backgroundColor, d.borderRadius, d.backgroundColor, d.backdropFilter]; })),
  [['隱藏介面', ...disc], ['沉浸模式', ...disc], ['錄影', ...disc], ['拍照', ...disc], ['轉橫向', ...disc], ['收起工具列', ...disc], ['關閉全螢幕', '0px', 'rgba(0, 0, 0, 0)', '50%', 'rgba(96, 30, 38, 0.72)', 'blur(12px) saturate(1.6)']],
  'the top bar glass disc (close: its red glass), no window button skin');
  assert.ok(u.stick && u.stickOnTop && u.zone?.[3] === 844 - 28 && u.zone[0] === 24 && u.enter, `the stick 28 px over the screen's bottom-left (#757; no bottom bar to keep clear) ${JSON.stringify(u)}`);
  await shot(page, 'portrait-390x844.png');
};
const realLandscape = async page => {
  await realWindow(page);
  await press(page, '全螢幕'); await frame(page);
  await turn(page, 844, 390); await frame(page);
  const u = await ui(page), p = await picture(page);
  assert.deepEqual(p, { box: [0, 0, 844, 390], store: [1688, 780], size: [844, 390, 2], shown: true }, 'Legacy refit to the turned screen');
  assert.deepEqual(u.log, [0, 0, 844, 390]);
  assert.ok(u.close[2] === u.bar[2] && u.close[2] > 800 && u.close[1] < 60 && u.barOnTop, `關閉全螢幕 top-right ${JSON.stringify(u)}`);
  assert.ok(u.stick && u.stickOnTop && u.zone?.[3] === 390 - 28 && u.zone[0] === 24 && u.enter && u.enter[3] <= 390, `stick and enter card on screen ${JSON.stringify(u)}`);
  await shot(page, 'landscape-844x390.png');
};
const realField = async page => {
  await realEye(page, false); await frame(page);
  await press(page, '全螢幕'); await frame(page);
  const u = await ui(page);
  assert.equal(u.stick, null, 'a field has no stick'); assert.equal(u.enter, null, 'a field has no enter card');
  assert.deepEqual(u.win, [0, 0, 390, 844]);
};

const SCENARIOS = { presses, toPortrait, toLandscapeByButton, toLandscapeByTurn, backByButton, backByTurn, close, windowTurned, browserExit, eyeLeaves, photo, photoPortrait, photoNextFrame, video };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`full screen: ${name}`, { timeout: 60000 }, () => run({}, scenario));
void test('full screen: desktop', { timeout: 60000 }, () => run({}, desktop, { touch: false }));
void test('full screen: iPhone (no element full screen, CSS only)', { timeout: 60000 }, () => run({}, noApi, { init: iphone }));
void test('full screen: no MediaRecorder hides 錄影', { timeout: 60000 }, () => run({}, noRecorder, { init: () => { delete window.MediaRecorder; } }));
const REAL = { realPortrait, realLandscape, realField };
void test('real page: window, portrait and landscape screenshots', { timeout: 120000 }, async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  for (const scenario of Object.values(REAL)) await run({}, scenario, { real: true });
});

const mutate = (path, from, to) => {
  const text = read(path);
  assert.ok(text.includes(from), `mutant anchor missing in ${path}: ${from}`);
  return { [path]: text.replace(from, to) };
};
const MUTANTS = {
  halfShowsButton: [mutate(FS, "win.classList.contains('odin-eye-full') && win.dataset.odinEye === 'open'", "win.dataset.odinEye === 'open'"), presses],
  turnBackToWindow: [mutate(FS, "else if (!wide.matches && mode === 'landscape') set('portrait');", "else if (!wide.matches && mode === 'landscape') set('window');"), backByTurn],
  windowIgnoresTurn: [mutate(FS, "if (wide.matches && mode !== 'landscape') set('landscape');", "if (wide.matches && mode === 'portrait') set('landscape');"), windowTurned],
  desktopTurns: [mutate(FS, "if (!touch.matches || mode === 'off') return;", "if (mode === 'off') return;"), desktop],
  closeKeepsScreen: [mutate(FS, 'if (was && !screen) { leaveScreen(); directed = false; }', 'if (was && !screen) { directed = false; }'), close],
  noOrientationLock: [mutate(FS, '.then(() => view.screen.orientation.lock(next))', '.then(() => {})'), toLandscapeByButton],
  noBrowserScreen: [mutate(FS, "full: () => { set('portrait'); void enterScreen(); }", "full: () => { set('portrait'); }"), toPortrait],
  browserExitIgnored: [mutate(FS, "mode !== 'off' && mode !== 'window') set('window');", "false) set('window');"), browserExit],
  eyeLeavingKeepsScreen: [mutate(FS, "if (!full) set('off');", "if (!full) return;"), eyeLeaves],
  noIphoneFallback: [mutate(FS, "try { return Promise.resolve(html.requestFullscreen ? html.requestFullscreen({ navigationUI: 'hide' }) : html.webkitRequestFullscreen()).catch(() => {}); } catch { return Promise.resolve(); }", "return Promise.resolve(html.requestFullscreen ? html.requestFullscreen({ navigationUI: 'hide' }) : html.webkitRequestFullscreen()).catch(() => {});"), noApi],
  closeNotLast: [mutate(FS, "</i></button>`).join('');", "</i></button>`).reverse().join('');"), toPortrait],
  photoNotPng: [mutate(FS, "deliver(new view.File([blob], fileName('png'), { type: 'image/png' }));", "deliver(new view.File([blob], fileName('jpg'), { type: 'image/jpeg' }));"), photo], // M26：錨點隨 toBlob 改
  photoInTap: [mutate(FS, 'drawn(() => {', '(fn => fn())(() => {'), photoNextFrame],
  recordNeverStops: [mutate(FS, 'timer: view.setTimeout(stopRecording, MAX_RECORD_MS)', 'timer: 0'), video],
  recordShownUnsupported: [mutate(FS, " || (node === button('rec') && !recordable())", ''), noRecorder],
  recordSurvivesTurn: [mutate(FS, '    stopRecording(); // 12/06', '    if (next !== \'portrait\') stopRecording(); // 12/06'), video],
  recordSurvivesPortraitTurn: [mutate(FS, '    stopRecording(); // 12/06', '    if (next !== \'landscape\') stopRecording(); // 12/06'), video],
  portraitNoPhoto: [mutate(FS, "['photo', 'portrait landscape',", "['photo', 'landscape',"), photoPortrait],
  portraitNoRecord: [mutate(FS, "['rec', 'portrait landscape',", "['rec', 'landscape',"), toPortrait],
  recordsAComposite: [mutate(FS, 'stream = c.captureStream(30);', "stream = Object.assign(doc.createElement('canvas'), { width: 40, height: 30 }).captureStream(30);"), video], // a canvas with more on it
  nameInUtc: [mutate(FS, 't.getTime() - t.getTimezoneOffset() * 60000', 't.getTime()'), photo],
  nameKeepsColons: [mutate(FS, ".replace('T', '-').replaceAll(':', '')", ".replace('T', '-')"), photoPortrait],
  nameKeepsMillis: [mutate(FS, '.toISOString().slice(0, 19)', '.toISOString()'), photo],
  noRedDot: [mutate(FS, "button('rec').classList.toggle('is-recording', recorder !== null);", ''), video],
  titlebarInScreen: [mutate(CSS, 'html.odin-fs #game .combat-window.odin-eye-full > .titlebar, ', 'html.odin-fs #game .nothing, '), realPortrait],
  logNotScreen: [mutate(CSS, 'html.odin-fs #game .combat-window.odin-eye-full > #log { position: absolute; inset: 0; height: auto !important; }', ''), realPortrait],
  windowNotFixed: [mutate(CSS, 'position: fixed !important; z-index: 39; inset: 0 0 auto;', 'position: relative;'), realLandscape],
  stickAboveNav: [mutate(CSS, 'html.odin-fs .odin-explore { --bottom-reserve: env(safe-area-inset-bottom); }', ''), realPortrait],
  blursWholeScreen: [mutate(CSS, '-webkit-backdrop-filter: none; backdrop-filter: none; position: fixed !important;', 'position: fixed !important;'), realPortrait],
  barUnderTitlebar: [mutate(FS, '`${(log?.offsetTop ?? 0) + 8}px`', "'8px'"), realWindow],
};
for (const [name, [overrides, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 120000 }, async () => {
  const opts = { real: scenario.name.startsWith('real'), touch: scenario !== desktop, init: scenario === noApi ? iphone : scenario === noRecorder ? () => { delete window.MediaRecorder; } : null };
  await assert.rejects(run(overrides, scenario, opts), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
