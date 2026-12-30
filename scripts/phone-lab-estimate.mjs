#!/usr/bin/env node
// G8L-211 本機推估表：不用手機，先估某一版在 iPhone 上每格幾毫秒。場景與擺法就是免登入測試頁（ops/ro-stack/dashboard/phone-lab.mjs）那三個。
//   node scripts/phone-lab-estimate.mjs [版本 …]        版本＝工作樹資料夾，或 git 認得的名字（origin/main、92de5f7b3…）；不寫＝origin/main（線上版就是它）。可寫 名字=版本，例 R105=92de5f7b3
//   node scripts/phone-lab-estimate.mjs --page 2 [--ab 名字] [版本]  電腦上把測試頁從頭到尾跑兩次（驗流程與兩次差幾成），截圖存在結果資料夾；--ab＝跑新舊交替量的那一種（網址的 ?ab=，例 --ab glass）
//   node scripts/phone-lab-estimate.mjs --phone R105 "L2|…"  把手機量到的那一行記下來當校正點
// 其他：--out <資料夾>（預設 PHONE_LAB_OUT 或 E:/codex-task-data/g211-iphone-lab/estimate）、--calib 重量校正點（名字要和校正檔的版本一樣：--calib R99=739ee3b81）。
// 數量（筆數、指令、頂點、三角形、點數、讀圖）在 Chrome 裡數，電腦忙也準；主程式毫秒把繪圖指令換成空的再量，只剩程式自己。
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { freemem } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { LIMIT, SCENES, decode, mid } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';
import { RECORD_PATH, clientFile, payloadOf, readClientManifest } from './lib/odin-rbl-assets.mjs';
import { addKoreanRows } from './lib/odin-rbl-kr.mjs';
import { addTwRows } from './lib/odin-rbl-tw.mjs';

const REPO = resolve(import.meta.dirname, '..'), DASH = 'ops/ro-stack/dashboard', PAGE = ['phone-lab.html', 'phone-lab.css', 'phone-lab.mjs', 'phone-lab-result.mjs'];
const CLIENT = process.env.RO_CLIENT_FULL_ROOT ?? 'E:/codex-task-data/ro-client-full', BAKED = process.env.PHONE_LAB_BAKED ?? 'C:/Users/Administrator/ghost-island-production/ro-stack/public'; // BAKED：不在 git 裡的光影圖，只讀
const POINTS = join(REPO, 'scripts/fixtures/phone-lab-points.json');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json', '.jpg': 'image/jpeg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'"; // 和正式站同一條（dashboard.mjs securityHeaders）
const CALIB = { oldMobs: { map: 'g8l_hub', weather: 'clear', hour: 15, herd: 30 }, oldMobsCalm: { map: 'g8l_hub', weather: 'clear', hour: 15, herd: 30, calm: true }, oldSun: { map: 'g8l_hub', weather: 'clear', hour: 11, look: true } }; // 12/23 手機量過的舊場景（odin-fxprobe.mjs mobs、sun）。Calm：那邊連畫時沒有出手，整格要和沒出手的比；主程式是出手時量的
const FRAMES = 120, ROUNDS = 5; // 數數量看 120 格（運鏡來回一趟）；主程式量五輪取中位

// ---- 估算（純計算，scripts/test-g211-phone-lab.mjs 有測）
// 一個係數的直線（過原點）：手機毫秒＝k × 電腦上數到的量。k 取各點比值的中位；誤差＝輪流拿掉一點、用其他點猜它，最離譜差幾成
export function fit(pairs) {
  const ratio = list => mid(list.map(p => p.phone / p.x)); if (pairs.length < 2 || pairs.some(p => !(p.x > 0) || !(p.phone > 0))) return null;
  return { k: ratio(pairs), error: Math.max(...pairs.map((p, i) => Math.abs(ratio(pairs.filter((_, j) => j !== i)) * p.x / p.phone - 1))), n: pairs.length };
}
// 拿哪個量去估是事先定的，不挑誤差最小的那個：校正點只有幾個，挑出來的「準」是假的。整格看著色到幾個點，主程式看 iPhone 那個引擎（WebKit）的程式時間
export const BASIS = { ms: ['shaded', '著色點數'], main: ['webkit', 'WebKit 主程式'] };
export const TOO_WIDE = 0.4, FEW = 0.25; // 誤差超過四成就不給數字；校正點不到 6 個時誤差至少算 25%（同一版重跑，夜雨的著色點數就差過兩成，三個點剛好對得很準只是運氣）
// 每個點自帶那一版在電腦上量到的兩個量（shaded、webkit）。遊戲裡量的主程式含大廳與介面、測試頁沒有，不能混著校正：測試頁的點有三個以上就只用它們
export function calibrate(points) {
  const page = points.filter(p => p.page), use = page.length >= 3 ? page : points.filter(p => !p.page);
  return Object.fromEntries(Object.entries(BASIS).map(([what, [x]]) => { const f = fit(use.filter(p => p[what] > 0 && p[x] > 0).map(p => ({ phone: p[what], x: p[x] }))); return [what, f && { ...f, error: Math.max(f.error, f.n < 6 ? FEW : 0), x }]; }));
}
export const guess = (c, row) => (!c || c.error > TOO_WIDE || !(row[c.x] > 0) ? '估不準' : `${(c.k * row[c.x]).toFixed(1)}（${(c.k * row[c.x] * (1 - c.error)).toFixed(1)}～${(c.k * row[c.x] * (1 + c.error)).toFixed(1)}）`);

// ---- 版本 → 資料夾（工作樹直接用；git 名字取出需要的檔放暫存，用完刪）
const git = (args, env = {}) => execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64e6 }).trim();
function tree(spec, out) {
  const [, label, ref] = /^(?:([^=|/\\:,]+)=)?(.+)$/.exec(spec); if (existsSync(join(ref, DASH))) return { label: label ?? 'wt', dir: resolve(ref), sha: `${git(['-C', resolve(ref), 'rev-parse', '--short=9', 'HEAD'])}+` };
  let sha; try { sha = git(['rev-parse', '--verify', '--short=9', `${ref}^{commit}`]); } catch { throw Error(`找不到版本「${ref}」：不是工作樹資料夾，git 也不認得`); }
  const dir = join(out, 'ver', sha), index = join(out, 'ver', `${sha}.index`); mkdirSync(dir, { recursive: true });
  try { git(['read-tree', sha], { GIT_INDEX_FILE: index }); const files = git(['ls-files', DASH, RECORD_PATH, 'public/ro/client'], { GIT_INDEX_FILE: index }); execFileSync('git', ['-C', REPO, 'checkout-index', '-f', '-q', '--stdin', `--prefix=${dir.replaceAll('\\', '/')}/`], { input: files, env: { ...process.env, GIT_INDEX_FILE: index } }); } finally { rmSync(index, { force: true }); }
  return { label: label ?? sha, dir, sha, temp: true };
}
let client = null;
export async function serve(dir) { // 正式站的網址，內容來自那一版；測試頁自己用這支腳本旁邊的（舊版沒有這一頁）
  if (!client) { client = readClientManifest(CLIENT); addKoreanRows(client, CLIENT); addTwRows(client, CLIENT); }
  const scope = payloadOf(JSON.parse(readFileSync(join(dir, RECORD_PATH), 'utf8'))).scope, missing = new Set(), dash = resolve(dir, DASH);
  const find = path => {
    if (PAGE.includes(path.slice(1))) return join(REPO, DASH, path.slice(1));
    if (path.startsWith('/ro/client/rbl/')) { const row = client.rows.get(rblKeyOfPath(encodeURI(path))); return row ? clientFile(CLIENT, row) : null; }
    if (path.startsWith('/ro/')) return [join(dir, 'public', path), join(BAKED, path)].find(existsSync) ?? null;
    const file = resolve(dash, `.${path}`); return file.startsWith(dash) && TYPES[extname(file)] && existsSync(file) ? file : null;
  };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname), send = (code, type, body = '') => { res.writeHead(code, { 'content-type': type, 'content-security-policy': CSP, 'cache-control': path.startsWith('/ro/') ? 'max-age=3600' : 'no-store' }); res.end(body); };
    try { if (path === '/api/web-experience/telemetry') return send(401, TYPES['.json'], '{"error":"login_required"}'); if (path === '/ro/client/rbl/scope.json') return send(200, TYPES['.json'], scope); const file = find(path); if (file) return send(200, TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file)); } catch (error) { missing.add(`${path} ${error.message}`); }
    missing.add(path); send(404, 'text/plain');
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}/phone-lab.html`, missing, close: () => new Promise(ok => { server.closeAllConnections(); server.close(ok); }) };
}

// ---- 瀏覽器：一次一個，記下 PID，結束時只收它
export async function browser(name) {
  for (let i = 0; freemem() < 3.5e9; i++) { if (i === 40) throw Error('等了 20 分鐘，可用記憶體仍不到 3.5 GB'); if (!i) console.log('可用記憶體不到 3.5 GB，先等'); await new Promise(r => setTimeout(r, 30000)); }
  const pw = (await import('playwright')).default, server = await pw[name].launchServer({ headless: true, args: name === 'chromium' ? ['--use-gl=angle', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] : [] });
  const pid = server.process().pid, b = await pw[name].connect(server.wsEndpoint()); console.log(`${name === 'chromium' ? 'Chrome' : 'WebKit'} 開啟，PID ${pid}`);
  return { b, pid, close: async () => { await Promise.race([server.close(), new Promise(r => setTimeout(r, 8000))]); try { process.kill(pid, 0); execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* 已經結束 */ } } };
}
export async function page(b, url, inject) {
  const context = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }), pg = await context.newPage(), errors = [];
  pg.on('pageerror', e => errors.push(String(e.message).slice(0, 200))); pg.on('console', m => { if ((m.type() === 'error' && !/404|401/.test(m.text())) || /GL_INVALID|INVALID_|CONTEXT_LOST/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  if (inject) await pg.addInitScript(inject); await pg.goto(url); await pg.waitForFunction(() => globalThis.phoneLab?.ready, null, { timeout: 60000 }); return { pg, errors, close: () => context.close() };
}
// 注入：每個 WebGL2 指令包一層。mute＝不真的送（draw 只有繪圖不送，all 連參數、狀態也不送，只剩程式自己；建貼圖與畫布照送，不然之後換圖會載不起來）；on＝數數量；survey＝同一筆再畫一次到暫存畫布，每畫到一次那一點減半，讀回來數真的畫到幾個點（g211-fps-layers 樣品頁 covered 同一招，多接上原本的深度；深度照原本的寫：R107 起房子樹一筆畫完，同一筆裡被自己人擋住的不算，之後真的那一次深度一樣也畫得過，原廠是 LEQUAL）
export function tap() {
  const G = WebGL2RenderingContext.prototype, real = {}, X = globalThis.__tap = { mute: false, on: false, survey: false, commands: 0, draws: 0, vertices: 0, triangles: 0, shaded: 0, taps: 0 }, taps = new WeakMap(), targets = new Map(); let inside = false;
  for (const k of Object.getOwnPropertyNames(G)) { const f = Object.getOwnPropertyDescriptor(G, k).value; if (typeof f === 'function' && k !== 'constructor') real[k] = f; }
  const draw = /^(draw|clear$|clearBuffer|blitFramebuffer|readPixels)/, all = /^(draw|clear|blit|read|uniform|enable$|disable$|blend|depth|stencil|color|viewport|scissor|cullFace|frontFace|polygonOffset|generateMipmap|copyTex|invalidate|flush)/, quiet = k => X.mute && (X.mute === 'all' ? all : draw).test(k); 
  const tapsOf = (gl, p) => { let n = taps.get(p); if (n === undefined) { const fs = real.getAttachedShaders.call(gl, p)?.find(s => real.getShaderParameter.call(gl, s, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER); n = ((fs && real.getShaderSource.call(gl, fs)) ?? '').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '').match(/\b(texture|texture2D|textureLod|texelFetch|textureGrad|textureProj)\s*\(/g)?.length ?? 0; taps.set(p, n); } return n; };
  function covered(gl, draw) {
    const q = e => real.getParameter.call(gl, e), call = (k, ...a) => real[k].apply(gl, a), fb = q(gl.DRAW_FRAMEBUFFER_BINDING), read = q(gl.READ_FRAMEBUFFER_BINDING), [vx, vy, vw, vh] = q(gl.VIEWPORT), w = vx + vw, h = vy + vh; if (!(w > 0 && h > 0)) return 0;
    const about = e => { const type = call('getFramebufferAttachmentParameter', gl.DRAW_FRAMEBUFFER, e, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE); return type === gl.NONE ? null : { type, name: call('getFramebufferAttachmentParameter', gl.DRAW_FRAMEBUFFER, e, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) }; }, z = fb ? about(gl.DEPTH_ATTACHMENT) : null;
    const keep = { tex: q(gl.TEXTURE_BINDING_2D), blend: call('isEnabled', gl.BLEND), f: [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(q), e: [gl.BLEND_EQUATION_RGB, gl.BLEND_EQUATION_ALPHA].map(q), c: q(gl.BLEND_COLOR), clear: q(gl.COLOR_CLEAR_VALUE), mask: q(gl.COLOR_WRITEMASK), depth: q(gl.DEPTH_WRITEMASK), test: call('isEnabled', gl.DEPTH_TEST), cut: call('isEnabled', gl.SCISSOR_TEST), pack: q(gl.PIXEL_PACK_BUFFER_BINDING) };
    const key = `${w}x${h}`; let t = targets.get(key); if (!t) { t = { fb: call('createFramebuffer'), tex: call('createTexture'), px: new Uint8Array(Math.ceil(w * h / 4) * 4) }; t.four = new Uint32Array(t.px.buffer); call('bindTexture', gl.TEXTURE_2D, t.tex); call('texStorage2D', gl.TEXTURE_2D, 1, gl.R8, w, h); targets.set(key, t); call('bindFramebuffer', gl.FRAMEBUFFER, t.fb); call('framebufferTexture2D', gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0); call('bindTexture', gl.TEXTURE_2D, keep.tex); }
    call('bindFramebuffer', gl.FRAMEBUFFER, t.fb); const attach = (type, name) => (type === gl.RENDERBUFFER ? call('framebufferRenderbuffer', gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, name) : call('framebufferTexture2D', gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, name, 0)); if (z) { attach(z.type, z.name); if (call('checkFramebufferStatus', gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) attach(z.type, null); }
    call('disable', gl.SCISSOR_TEST); call('colorMask', true, true, true, true); call('clearColor', 1, 1, 1, 1); call('clear', gl.COLOR_BUFFER_BIT); if (keep.cut) call('enable', gl.SCISSOR_TEST); if (!z) call('disable', gl.DEPTH_TEST);
    call('depthMask', keep.depth); call('enable', gl.BLEND); call('blendEquation', gl.FUNC_ADD); call('blendFunc', gl.ZERO, gl.CONSTANT_COLOR); call('blendColor', 0.5, 0.5, 0.5, 0.5); draw(); if (keep.pack) call('bindBuffer', gl.PIXEL_PACK_BUFFER, null); const row = q(gl.PACK_ALIGNMENT); call('pixelStorei', gl.PACK_ALIGNMENT, 1); call('readPixels', 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, t.px); call('pixelStorei', gl.PACK_ALIGNMENT, row); if (keep.pack) call('bindBuffer', gl.PIXEL_PACK_BUFFER, keep.pack);
    let n = 0; for (let i = 0; i < t.four.length; i++) if (t.four[i] !== 0xffffffff) for (let j = i * 4; j < i * 4 + 4 && j < w * h; j++) if (t.px[j] < 192) n += t.px[j] > 95 ? 1 : Math.round(Math.log2(255 / Math.max(t.px[j], 1))); if (z) attach(z.type, null);
    call('blendColor', ...keep.c); call('blendEquationSeparate', ...keep.e); call('blendFuncSeparate', ...keep.f); if (!keep.blend) call('disable', gl.BLEND); call('clearColor', ...keep.clear); call('colorMask', ...keep.mask); call('depthMask', keep.depth); if (keep.test) call('enable', gl.DEPTH_TEST); call('bindFramebuffer', gl.DRAW_FRAMEBUFFER, fb); call('bindFramebuffer', gl.READ_FRAMEBUFFER, read); return n;
  }
  const size = { drawArrays: a => [a[2], 1], drawElements: a => [a[1], 1], drawRangeElements: a => [a[3], 1], drawArraysInstanced: a => [a[2], a[3]], drawElementsInstanced: a => [a[1], a[4]] };
  for (const [k, f] of Object.entries(real)) G[k] = function (...a) {
    if (quiet(k)) return undefined; if (X.mute && k === 'getQueryParameter') return a[1] === 0x8867 ? true : 1; // 靜音時沒有真的在問：當作問到了、看得見
    if (X.on && !inside) { X.commands++; const s = size[k]; if (s) { const [n, copies] = s(a), all = n * copies; X.draws++; X.vertices += all; X.triangles += a[0] === 4 ? all / 3 : a[0] === 5 || a[0] === 6 ? Math.max(0, n - 2) * copies : 0; if (X.survey) { inside = true; try { const n2 = covered(this, () => f.apply(this, a)); X.shaded += n2; X.taps += n2 * tapsOf(this, real.getParameter.call(this, 0x8B8D)); } finally { inside = false; } } } }
    return f.apply(this, a);
  };
}
// 在頁面裡數一個場景：每格幾筆、幾個指令、幾個頂點（整段平均）；真的畫到幾個點只挑兩三格數（很慢）
async function count([s, frames]) {
  const L = globalThis.phoneLab, X = globalThis.__tap, names = ['commands', 'draws', 'vertices', 'triangles', 'shaded', 'taps'], row = {}, looks = 3;
  await L.setup(s); for (const n of names) X[n] = 0; X.on = true; for (let i = 0; i < frames; i++) L.step(); X.on = false; for (const n of names) row[n] = X[n] / frames;
  X.shaded = X.taps = 0; for (let i = 0; i < looks; i++) { X.on = X.survey = true; L.step(); X.on = X.survey = false; for (let j = 1; j < frames / looks; j++) L.step(); } row.shaded = X.shaded / looks; row.taps = X.taps / looks;
  L.step(); return { row, url: L.parts().gl.canvas.toDataURL('image/jpeg', 0.8) };
}
// 主程式用掉的處理器時間（毫秒）：別的程式插隊不算。Chrome 問瀏覽器自己；WebKit 沒有，看它的網頁程序（一支 PowerShell 開著一直問）
async function cpuMeter(name, pg, root) {
  if (name === 'chromium') { const cdp = await pg.context().newCDPSession(pg); await cdp.send('Performance.enable', { timeDomain: 'threadTicks' }); return { read: async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value * 1000, close() {} }; }
  const ps = spawn('powershell', ['-NoProfile', '-NoLogo', '-Command', '-'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); let text = '';
  const ask = cmd => new Promise((ok, no) => { const t = setTimeout(() => no(Error('PowerShell 一分鐘沒回答')), 60000), on = d => { text += d; const k = text.indexOf('<<end>>'); if (k < 0) return; ps.stdout.off('data', on); clearTimeout(t); ok(text.slice(0, k).split('\n').map(l => l.trim()).filter(Boolean)); text = text.slice(k + 7); }; ps.stdout.on('data', on); ps.stdin.write(`${cmd}; '<<end>>'\n`); });
  const rows = (await ask("Get-CimInstance Win32_Process | ForEach-Object { '{0},{1},{2}' -f $_.ProcessId,$_.ParentProcessId,$_.Name }")).map(l => l.split(',')), mine = new Set([String(root)]), web = []; for (let more = true; more;) { more = false; for (const [id, up, n] of rows) if (mine.has(up) && !mine.has(id)) { mine.add(id); more = true; if (/WebProcess/i.test(n)) web.push(id); } }
  if (!web.length) { ps.kill(); throw Error('找不到 WebKit 的網頁程序'); }
  return { read: async () => Math.max(...(await ask(`Get-Process -Id ${web.join(',')} | ForEach-Object { $_.TotalProcessorTime.TotalMilliseconds }`)).map(Number)), close() { ps.kill(); } };
}
// 尺：一段固定的運算（物件、陣列、Map、浮點，和舞台程式同一類）。電腦忙的時候它和舞台一起變慢，拿來換算，不同天、不同忙碌程度才能比。n 幾次、ms 換算基準、run 一輪走幾格；WebKit 只問得到程序的處理器時間（一跳 15.6 毫秒），所以要長
const RULER = { chrome: { n: 1.2e6, ms: 95, run: 360 }, webkit: { n: 6e6, ms: 390, run: 900 } }, steps = n => { for (let i = 0; i < n; i++) phoneLab.step(); };
function ruler(n) { const list = Array.from({ length: 512 }, (_, i) => ({ x: i, y: i * 0.5, id: i })), map = new Map(list.map(o => [o.id, o])), out = new Float32Array(16); for (let i = 0; i < n; i++) { const o = map.get((i * 7) & 511), p = list[(i * 13) & 511]; o.x = Math.cos(o.y) * 3 + p.x * 0.5; p.y = Math.hypot(o.x, p.y) % 7; out[i & 15] += o.x * p.y; } return out[3]; }
async function measure(version, calib, out) {
  const srv = await serve(version.dir), rows = {}; let open = null, meter = null;
  try {
    for (const [name, key] of [['chromium', 'chrome'], ['webkit', 'webkit']]) {
      const from = Date.now(), rulers = [], R = RULER[key]; open = await browser(name); const { pg, errors } = await page(open.b, srv.url, tap); await pg.evaluate(mute => { __tap.mute = mute; phoneLab.hurry(6); return phoneLab.open(); }, key === 'webkit' && 'draw'); meter = await cpuMeter(name, pg, open.pid); const scenes = Object.entries({ ...(await pg.evaluate(() => phoneLab.SETUP)), ...(calib ? CALIB : {}) });
      if (key === 'chrome') for (const [id, s] of scenes) { const { row, url } = await pg.evaluate(count, [s, FRAMES]); rows[id] = row; writeFileSync(join(out, `${version.label}-${id}.jpg`), Buffer.from(url.split(',')[1], 'base64')); } // 先全部數完：量時間時有東西不送，之後的畫面就不對了
      for (const [id, s] of scenes) {
        const all = []; for (let k = 0; k < ROUNDS; k++) { await pg.evaluate(async ([s, again]) => { __tap.mute = 'draw'; if (again) await phoneLab.setup(s); __tap.mute = 'all'; }, [s, !k || s.fly]); if (!k) { await pg.evaluate(steps, R.run); await pg.evaluate(ruler, R.n); } const cost = []; for (const [fn, n] of [[ruler, R.n], [steps, R.run], [ruler, R.n]]) { const a = await meter.read(); await pg.evaluate(fn, n); cost.push(await meter.read() - a); } rulers.push(cost[0], cost[2]); all.push(cost[1] / R.run * R.ms / ((cost[0] + cost[2]) / 2)); }
        rows[id][key] = mid(all); rows[id][`${key}All`] = all;
      }
      if (errors.length) console.log(`  ${key} 頁面錯誤：${[...new Set(errors)].slice(0, 4).join('｜')}`); meter.close(); meter = null; await open.close(); open = null; console.log(`  ${Math.round((Date.now() - from) / 1000)} 秒；尺 ${mid(rulers).toFixed(0)} 毫秒（基準 ${R.ms}，越大＝電腦越忙，已換算掉）`);
    }
  } finally { meter?.close(); await open?.close(); await srv.close(); }
  return { rows, missing: [...srv.missing].filter(x => !/favicon|BGM|loading-manifest/.test(x)) }; // 音樂與載入圖和每格無關
}
async function runPage(version, times, out, ab = null) { // 測試頁整個流程，照使用者的走法；ab：網址的 ?ab=
  const srv = await serve(version.dir), open = await browser('chromium');
  const shot = (pg, name) => pg.screenshot({ path: join(out, name) }).catch(error => console.log(`  ${name} 沒拍到（顯示卡太忙時會這樣）：${error.message.split(':')[1]?.trim()}`));
  try {
    for (let i = 1; i <= times; i++) {
      const p = await page(open.b, srv.url + (ab ? `?ab=${encodeURIComponent(ab)}` : '')), t = Date.now(); await shot(p.pg, `page-${i}-開始.png`); await p.pg.click('#go');
      await p.pg.waitForFunction(() => globalThis.phoneLab?.done || globalThis.phoneLab?.error, null, { timeout: 600000 }); const r = await p.pg.evaluate(() => ({ ...phoneLab.done, error: phoneLab.error, say: document.getElementById('say').textContent })); await shot(p.pg, `page-${i}-結果.png`);
      console.log(`第 ${i} 次（${Math.round((Date.now() - t) / 1000)} 秒）：${r.error ?? `${r.line}\n  ${r.say}`}`); if (r.takes) console.log(Object.entries(r.takes).map(([id, l]) => `  ${id} ${l.map(x => `${x.ms.map(v => v.toFixed(1)).join(',')}／${x.main.map(v => v.toFixed(1)).join(',')}`).join('  ')}`).join('\n')); if (p.errors.length) console.log('  頁面錯誤', [...new Set(p.errors)].slice(0, 5)); await p.close(); if (r.error) process.exitCode = 1;
    }
    console.log('缺檔', [...srv.missing].join('、') || '無');
  } finally { await open.close(); await srv.close(); }
}

const COLUMNS = [['draws', '筆數', 0], ['commands', 'GL指令', 0], ['vertices', '頂點', 0], ['triangles', '三角形', 0], ['shaded', '著色點數（估）', 0], ['taps', '讀圖上限（估）', 0], ['webkit', '主程式 WebKit', 2], ['chrome', '主程式 Chrome', 2]];
async function main(argv) {
  const take = name => { const i = argv.indexOf(name); return i < 0 ? null : argv.splice(i, 2)[1]; }, flag = name => { const i = argv.indexOf(name); return i >= 0 && Boolean(argv.splice(i, 1)); };
  const out = resolve(take('--out') ?? process.env.PHONE_LAB_OUT ?? 'E:/codex-task-data/g211-iphone-lab/estimate'), pages = take('--page'), ab = take('--ab'), phone = take('--phone'), calib = flag('--calib'), points = JSON.parse(readFileSync(POINTS, 'utf8')); mkdirSync(out, { recursive: true });
  const store = join(out, 'counts.json'), known = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : {}, basisOf = r => ({ shaded: Math.round(r.shaded), webkit: Math.round(r.webkit * 100) / 100 }), save = () => writeFileSync(POINTS, `${JSON.stringify(points, null, 1)}\n`);
  if (phone) {
    const r = decode(argv[0]); if (!r) throw Error('後面要接測試頁那一行（L2| 開頭）'); if (r.old) throw Error('這一行是舊量法（L| 開頭），整格偏高，請用新的測試頁重量一次'); if (r.heat > LIMIT.hot) throw Error('這一行是手機變熱時量的，不能拿來校正');
    if (r.rows.some(x => !known[`${phone}|${x.id}`])) throw Error(`還沒有 ${phone} 的推估表，先跑：node scripts/phone-lab-estimate.mjs ${phone}=<提交>`);
    points.points.push(...r.rows.map(x => ({ version: phone, scene: x.id, ms: x.ms, main: x.main, ...basisOf(known[`${phone}|${x.id}`]), page: true, from: `測試頁 ${r.version}` }))); save(); console.log(`記下 ${phone} 的 ${r.rows.length} 個校正點`); return;
  }
  const bad = argv.find(a => a.startsWith('--')); if (bad) throw Error(`不認得 ${bad}`); const csv = join(out, 'estimate.csv');
  for (const spec of argv.length ? argv : ['origin/main']) {
    const v = tree(spec, out), from = Date.now(), before = Object.keys(known).filter(k => k.endsWith('|rain') && k !== `${v.label}|rain`).at(-1)?.split('|')[0];
    try {
      if (pages) { await runPage(v, Number(pages), out, ab); continue; }
      const { rows, missing } = await measure(v, calib, out);
      for (const [id, r] of Object.entries(rows)) known[`${v.label}|${id}`] = { ...r, sha: v.sha }; writeFileSync(store, JSON.stringify(known, null, 1));
      if (calib) { for (const p of points.points) if (p.version === v.label && !p.page && rows[p.scene]) Object.assign(p, basisOf(rows[p.scene])); save(); } const c = calibrate(points.points);
      if (!existsSync(csv)) writeFileSync(csv, `\ufeff時間,版本,提交,場景,${COLUMNS.map(x => x[1]).join(',')},推估整格,推估主程式\n`); const table = {}, stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' });
      for (const [id, r] of Object.entries(rows)) {
        const old = known[`${before}|${id}`], cell = Object.fromEntries(COLUMNS.map(([k, name, d]) => [name, `${d ? r[k].toFixed(d) : Math.round(r[k]).toLocaleString('en-US')}${old ? `（${r[k] >= old[k] ? '+' : ''}${Math.round((r[k] / old[k] - 1) * 100)}%）` : ''}`]));
        table[SCENES[id] ?? `校正 ${id}`] = { ...cell, 推估手機整格: guess(c.ms, r), 推估手機主程式: guess(c.main, r) }; appendFileSync(csv, `${[stamp, v.label, v.sha, id, ...COLUMNS.map(([k, , d]) => r[k].toFixed(d)), guess(c.ms, r), guess(c.main, r)].join(',')}\n`);
      }
      console.log(`\n== ${v.label}（${v.sha}）每格${before ? `；括號＝和 ${before} 比` : ''}`); for (const [scene, cells] of Object.entries(table)) console.log(`${scene}\n${Object.entries(cells).map(([k, x]) => `   ${k}：${x}`).join('\n')}`);
      for (const [what, name] of [['ms', '整格'], ['main', '主程式']]) console.log(c[what] ? `${name}用「${BASIS[what][1]}」估：${c[what].n} 個手機實測點，誤差約 ${Math.round(c[what].error * 100)}%${c[what].error > TOO_WIDE ? ' → 估不準，不給數字' : ''}` : `${name}：校正點不夠，估不準`);
      if (missing.length) console.log(`缺檔 ${missing.length} 個：${missing.slice(0, 5).join('、')}`); console.log(`共 ${Math.round((Date.now() - from) / 1000)} 秒｜表 ${csv}`);
    } finally { if (v.temp) rmSync(v.dir, { recursive: true, force: true }); }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then(() => process.exit(), error => { console.error(`沒跑成：${error.message}`); process.exit(1); });
