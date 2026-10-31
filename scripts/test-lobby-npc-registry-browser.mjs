// Lobby NPC registry in a real browser (Chromium): weekday rotation, manifest-driven playback, character
// centring by object-position, click shock, music off, fail-closed. The private sin films are not in Git,
// so a synthetic 8 s film stands in: a magenta "character" drawn at the manifest idleFocus (0 to 5.0 s and
// after 7.35 s) and at shockFocus (5.0 to 7.35 s). Where it lands on the screen is read back from screenshot
// pixels (sharp), not from the implementation. Needs: playwright (PLAYWRIGHT_MODULE or the repo's), sharp, and
// the ffmpeg that ships with Playwright. Output (screenshots with the focus marked): LOBBY_OUT or .local/lobby-npc-registry.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {auctionAssetHtml} from '../ops/ro-stack/auction-media.mjs';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const sharp = require('sharp');
const root = path.resolve(import.meta.dirname, '..'), dash = path.join(root, 'ops/ro-stack/dashboard');
const out = process.env.LOBBY_OUT || path.join(root, '.local/lobby-npc-registry');
await fs.mkdir(out, {recursive: true});

// ---- synthetic film ---------------------------------------------------------------------------
const IDLE = [0.3, 0.55], SHOCK = [0.7, 0.45], W = 640, H = 360, FPS = 30;
const frameSvg = t => {
  const shock = t >= 5.0 && t < 7.35, [fx, fy] = shock ? SHOCK : IDLE, cx = fx * W, cy = fy * H;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${shock ? '#1d3b2a' : '#1c2433'}"/>` +
    Array.from({length: 15}, (_, i) => `<line x1="${i * 46}" y1="0" x2="${i * 46}" y2="${H}" stroke="#ffffff22"/>`).join('') +
    `<circle cx="${cx}" cy="${cy - 45}" r="22" fill="#ff00ff"/><rect x="${cx - 24}" y="${cy - 20}" width="48" height="90" rx="8" fill="#ff00ff"/>` +
    `<text x="10" y="24" font-size="20" fill="#fff" font-family="Arial">t=${t.toFixed(2)}</text></svg>`;
};
async function makeFilm(file) {
  const ffmpeg = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe');
  const proc = spawn(process.env.FFMPEG || ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-g', '15', '-b:v', '600k', '-pix_fmt', 'yuv420p', file], {stdio: ['pipe', 'inherit', 'inherit']});
  const closed = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg ' + code))));
  for (let i = 0; i < 8 * FPS; i++) {
    const jpeg = await sharp(Buffer.from(frameSvg(i / FPS))).jpeg({quality: 92}).toBuffer();
    if (!proc.stdin.write(jpeg)) await new Promise(r => proc.stdin.once('drain', r));
  }
  proc.stdin.end(); await closed;
}
const filmFile = path.join(out, 'film.webm');
await makeFilm(filmFile);
const film = await fs.readFile(filmFile), poster = await sharp(Buffer.from(frameSvg(0))).jpeg().toBuffer();

// ---- manifests ----------------------------------------------------------------------------------
const NAMES = ['傲慢', '憤怒', '嫉妒', '貪婪', '色慾', '暴食', '怠惰'], IDS = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
const sinEntry = i => ({weekday: i + 1, id: IDS[i], name: NAMES[i], video: `films/sin-${i + 1}-${IDS[i]}.mp4`, poster: `films/sin-${i + 1}-${IDS[i]}-poster.jpg`, idleFocus: IDLE, shockFocus: SHOCK});
const manifest = (patch = {}) => ({weekdayTimezone: 'Asia/Taipei', timeline: {greetFrom: 1.6, greetTo: 4.1, shockAt: 5, shockHit: 5.18, returnAt: 7.35}, sins: [0, 1, 2, 3, 4, 5, 6].map(sinEntry), ...patch});
const WEDNESDAY = '2026-10-28T15:59:59Z', SUNDAY = '2026-11-01T15:59:59Z', MONDAY = '2026-11-01T16:00:00Z';

// ---- server -----------------------------------------------------------------------------------
const harness = `<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>html,body{margin:0;height:100%;background:#000}#scene{position:fixed;inset:0;overflow:hidden}
.lobby-film{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#mark{position:fixed;inset:0;pointer-events:none;display:none;font:14px/1.2 Arial;color:#0ff}
#mark i{position:absolute;background:#0ff}#mark .v{left:50%;top:0;bottom:0;width:2px}#mark .h{top:50%;left:0;right:0;height:2px}
#mark .top{position:absolute;left:0;right:0;top:0;height:env(safe-area-inset-top,0px);background:#f008}#mark .bottom{position:absolute;left:0;right:0;bottom:0;height:env(safe-area-inset-bottom,0px);background:#f008}
#mark b{position:absolute;left:8px;bottom:calc(env(safe-area-inset-bottom,0px) + 8px);background:#000a;padding:2px 6px}</style>
</head><body><div id=scene></div><div id=mark><i class=v></i><i class=h></i><div class=top></div><div class=bottom></div><b></b></div>
<script type=module>
import {pick, listGroups} from '/d/lobby-npc-registry.mjs';
window.api = {pick, listGroups}; window.ready = true;
</script></body></html>`;
const types = {'.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.html': 'text/html; charset=utf-8'};
function sendRanged(req, res, body, type) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (!range) { res.writeHead(200, {'content-type': type, 'accept-ranges': 'bytes', 'content-length': body.length}); res.end(body); return; }
  const start = +range[1], end = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
  res.writeHead(206, {'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1});
  res.end(body.subarray(start, end + 1));
}
const server = createServer(async (req, res) => {
  try {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/') { res.writeHead(200, {'content-type': types['.html']}); res.end(auctionAssetHtml(harness)); return; }
    if (p === '/api/auction/assets/manifest.json') { res.writeHead(200, {'content-type': types['.json']}); res.end(JSON.stringify(manifest())); return; }
    if (p.startsWith('/api/auction/assets/films/')) { if (p.endsWith('.mp4')) sendRanged(req, res, film, 'video/webm'); else { res.writeHead(200, {'content-type': 'image/jpeg'}); res.end(poster); } return; }
    if (!p.startsWith('/d/')) throw new Error('not found');
    const file = path.join(dash, p.slice(3));
    if (!file.startsWith(dash + path.sep)) throw new Error('escape');
    const body = await fs.readFile(file);
    res.writeHead(200, {'content-type': types[path.extname(file)] || 'application/octet-stream'}); res.end(body);
  } catch (error) { res.writeHead(404); res.end(String(error.message)); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;

// ---- helpers ------------------------------------------------------------------------------------
// Centre of the magenta pixels in a PNG screenshot, or null when there are none.
async function character(png) {
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] > 200 && data[i + 1] < 90 && data[i + 2] > 200) { const px = i / info.channels; n++; sx += px % info.width; sy += Math.floor(px / info.width); }
  }
  return n > 200 ? {x: sx / n, y: sy / n, n} : null;
}
const inPage = {
  mount: ([id, now]) => (async () => {
    const scene = document.getElementById('scene'), show = await api.pick(id, now ? {now: new Date(now)} : {});
    if (!show) return null;
    window.handle = await show.mount(scene);
    return {id: show.id, src: window.handle.video.getAttribute('src'), film: window.handle.video.dataset.film};
  })(),
  // Park the video at time t on a presented frame. Every wait is bounded so a stuck player fails loudly.
  park: t => (async () => {
    const v = window.handle.video, within = (what, wait) => Promise.race([wait, new Promise((_r, rej) => setTimeout(() => rej(new Error('stuck waiting for ' + what + ' at t=' + t)), 15000))]);
    v.pause();
    // Both listeners go up before the seek, so neither the seeked event nor the frame callback can be missed.
    const seeked = new Promise(r => v.addEventListener('seeked', r, {once: true})), frame = new Promise(r => v.requestVideoFrameCallback(r));
    v.currentTime = t;
    await within('seeked', seeked); await within('a presented frame', frame);
    return v.currentTime;
  })(),
};
const errors = [];
setTimeout(() => { console.error('test-lobby-npc-registry-browser: watchdog 240 s'); process.exit(2); }, 240000).unref();
const browser = await chromium.launch({headless: true, args: ['--autoplay-policy=no-user-gesture-required']});
async function open(viewport, {insets, routes} = {}) {
  const phone = viewport.width < 600;
  const context = await browser.newContext({viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1});
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  for (const [url, body] of Object.entries(routes || {})) await page.route('**' + url, route => body === null ? route.fulfill({status: 404, body: ''}) : route.fulfill({contentType: 'application/json', body: JSON.stringify(body)}));
  if (insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets});
  await page.goto(origin + '/'); await page.waitForFunction(() => window.ready);
  return {page, context};
}
const MANIFEST_URL = '/api/auction/assets/manifest.json';
const evidence = [];

try {
  // ---- phones and desktop: rotation picks the film, the character lands where the manifest says -----
  const views = [
    {name: 'iphone-393x852', viewport: {width: 393, height: 852}, insets: {top: 59, bottom: 34, left: 0, right: 0}},
    {name: 'android-412x915', viewport: {width: 412, height: 915}, insets: {top: 0, bottom: 0, left: 0, right: 0}},
    {name: 'desktop-1440x900', viewport: {width: 1440, height: 900}},
  ];
  for (const view of views) {
    const {page, context} = await open(view.viewport, view);
    const mounted = await page.evaluate(inPage.mount, ['rotate', WEDNESDAY]);
    assert.equal(mounted.film, 'envy', view.name + ': Wednesday in Taipei plays envy');
    assert.equal(mounted.src, '/api/auction/assets/films/sin-3-envy.mp4');
    await page.waitForFunction(() => window.handle.video.readyState >= 2);
    const shotAt = async (t, label) => {
      await page.evaluate(inPage.park, t);
      const found = await character(await page.screenshot());
      assert.ok(found, view.name + ' ' + label + ': character visible');
      await page.evaluate(([name, text]) => { const m = document.getElementById('mark'); m.style.display = 'block'; m.querySelector('b').textContent = name + ' ' + text; }, [view.name, label + ' (青線=視窗中心)']);
      await page.screenshot({path: path.join(out, `${view.name}-${label.split(' ')[0]}.png`)});
      await page.evaluate(() => { document.getElementById('mark').style.display = 'none'; });
      return found;
    };
    const idle = await shotAt(2.0, 'idle t=2.0'), idleEdge = await shotAt(4.95, 'idle t=4.95'), shock = await shotAt(6.0, 'shock t=6.0'), back = await shotAt(7.5, 'return t=7.5');
    const phone = view.viewport.width < 600;
    if (phone) {
      // Portrait phone: the focus is held in the middle of the screen, in the idle and in the shock phase.
      for (const [label, found] of [['idle', idle], ['idleEdge', idleEdge], ['shock', shock], ['return', back]])
        assert.ok(Math.abs(found.x - view.viewport.width / 2) <= 10, `${view.name} ${label}: character x ${found.x.toFixed(1)} vs centre ${view.viewport.width / 2}`);
    } else {
      // Landscape desktop: the frame is cropped top and bottom only here (x overflow 160 px), idle focus 0.3 hits the left clamp,
      // shock focus 0.7 sits right of it; the character must be inside the screen and move right with the shock focus.
      assert.ok(shock.x > idle.x + 100, `${view.name}: shock character right of idle (${idle.x.toFixed(0)} -> ${shock.x.toFixed(0)})`);
      assert.ok(Math.abs(back.x - idle.x) < 6, view.name + ': returns to the idle place after returnAt');
    }
    evidence.push({view: view.name, idle: idle.x.toFixed(1), idleEdge: idleEdge.x.toFixed(1), shock: shock.x.toFixed(1), back: back.x.toFixed(1)});

    if (view.name === 'iphone-393x852') {
      // Free run: objectPosition follows the video clock, passes the shock segment each lap, wraps back to 0.
      await page.evaluate(() => { const v = window.handle.video; window.samples = []; const f = (_n, meta) => { samples.push([meta.mediaTime, v.style.objectPosition]); v.requestVideoFrameCallback(f); }; v.requestVideoFrameCallback(f); v.currentTime = 0; v.play(); });
      await page.waitForFunction(() => { const s = window.samples; let top = 0; for (const [t] of s) { if (t > 7.3) top = 1; else if (top && t < 1) return true; } return false; }, null, {timeout: 30000});
      const samples = await page.evaluate(() => window.samples);
      const idleSet = new Set(samples.filter(([t]) => t < 4.95 || t >= 7.4).map(s => s[1])), shockSet = new Set(samples.filter(([t]) => t >= 5.05 && t < 7.3).map(s => s[1]));
      assert.equal(idleSet.size, 1, 'idle samples share one object-position: ' + [...idleSet]);
      assert.equal(shockSet.size, 1, 'shock samples share one object-position: ' + [...shockSet]);
      assert.notEqual([...idleSet][0], [...shockSet][0]);
      evidence.push({freeRun: {samples: samples.length, idle: [...idleSet][0], shock: [...shockSet][0]}});

      // Click: the next seeked lands on shockAt at once.
      await page.evaluate(() => { const v = window.handle.video; v.pause(); v.currentTime = 1.0; });
      await page.waitForFunction(() => Math.abs(window.handle.video.currentTime - 1.0) < 0.2);
      await page.evaluate(() => { const v = window.handle.video; window.seekedAt = new Promise(r => { v.addEventListener('seeked', () => r(v.currentTime), {once: true}); setTimeout(() => r(null), 8000); }); });
      await page.mouse.click(view.viewport.width / 2, view.viewport.height / 2);
      const landed = await page.evaluate(() => window.seekedAt);
      assert.ok(landed !== null && Math.abs(landed - 5.0) < 0.35, 'click seeks to shockAt: ' + landed);
      evidence.push({clickSeekedTo: landed});

      // Music off: nothing but the lobby video was ever played, no audio element, no Web Audio.
      const media = await page.evaluate(() => ({audios: document.querySelectorAll('audio').length, bgm: document.querySelectorAll('[class*=bgm]').length}));
      assert.deepEqual(media, {audios: 0, bgm: 0});

      // Dispose releases the video.
      await page.evaluate(() => window.handle.dispose());
      assert.deepEqual(await page.evaluate(() => [window.handle.video.getAttribute('src'), window.handle.video.paused]), [null, true]);
    }
    await context.close();
  }

  // ---- rotation by Taipei date, including the midnight edge --------------------------------------------
  {
    const {page, context} = await open({width: 393, height: 852});
    const day = async now => (await page.evaluate(([id, at]) => api.pick(id, {now: new Date(at)}).then(s => s && s.id), ['rotate', now]));
    assert.equal(await day(SUNDAY), 'sloth', 'Sunday 23:59:59 Taipei');
    assert.equal(await day(MONDAY), 'pride', 'Monday 00:00:00 Taipei');
    assert.equal(await page.evaluate(() => api.pick('greed', {now: new Date('2026-11-01T16:00:00Z')}).then(s => s.id)), 'greed', 'pinned id ignores the day');
    await context.close();
  }

  // ---- manifest is read at run time: another timeline moves the focus switch with it ---------------------
  {
    const swapped = manifest({timeline: {shockAt: 3, shockHit: 3.2, returnAt: 4.5}});
    const {page, context} = await open({width: 393, height: 852}, {routes: {[MANIFEST_URL]: swapped}});
    await page.evaluate(inPage.mount, ['rotate', WEDNESDAY]);
    await page.evaluate(() => { const v = window.handle.video; window.samples = []; const f = (_n, meta) => { samples.push([meta.mediaTime, v.style.objectPosition]); v.requestVideoFrameCallback(f); }; v.requestVideoFrameCallback(f); });
    await page.waitForFunction(() => window.samples.some(([t]) => t > 4.7), null, {timeout: 30000});
    const samples = await page.evaluate(() => window.samples);
    const before = new Set(samples.filter(([t]) => t < 2.9).map(s => s[1])), during = new Set(samples.filter(([t]) => t >= 3.05 && t < 4.45).map(s => s[1])), after = new Set(samples.filter(([t]) => t >= 4.55).map(s => s[1]));
    assert.equal(before.size, 1); assert.equal(during.size, 1); assert.equal(after.size, 1);
    assert.notEqual([...before][0], [...during][0], 'focus moves at the manifest shockAt 3.0, not at 5.0');
    assert.equal([...before][0], [...after][0], 'focus returns after the manifest returnAt 4.5');
    await context.close();
  }

  // ---- fail closed: nothing is drawn when the manifest is damaged ---------------------------------------
  for (const [label, body, otherSinsStay] of [
    ['poster missing for the day', manifest({sins: manifest().sins.map(s => s.weekday === 3 ? {...s, poster: undefined} : s)}), true],
    ['focus missing for the day', manifest({sins: manifest().sins.map(s => s.weekday === 3 ? {...s, shockFocus: undefined} : s)}), true],
    ['no timeline', manifest({timeline: undefined}), false],
    ['manifest not found', null, false],
  ]) {
    const {page, context} = await open({width: 393, height: 852}, {routes: {[MANIFEST_URL]: body}});
    assert.equal(await page.evaluate(inPage.mount, ['rotate', WEDNESDAY]), null, label + ': no film');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('scene').children.length, document.querySelectorAll('video,img,canvas').length]), [0, 0], label + ': empty stage, no poster, no stand-in');
    const ids = await page.evaluate(() => api.listGroups().then(groups => groups.flatMap(g => g.versions.map(v => v.id))));
    assert.equal(ids.includes('pride'), otherSinsStay, label + ': the 七大罪 group is offered only while some sin is usable: ' + ids);
    assert.equal(ids.includes('pride'), otherSinsStay, label + ': other sins stay only when only one is damaged');
    assert.ok(!ids.includes('envy'), label + ': the damaged day is not offered');
    await context.close();
  }
  console.log(JSON.stringify({pageErrors: errors, evidence}, null, 1));
  assert.deepEqual(errors, []);
  console.log('lobby npc registry browser: PASS');
} finally {
  await browser.close(); server.close();
}
