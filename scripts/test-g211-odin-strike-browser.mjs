// G8L-211 奧丁之擊：真 Chromium（SwiftShader WebGL2）、真 odin-strike.mjs＋odin-explore.mjs＋odin-glass.mjs＋Legacy PostProcess；場景是假的（一張有圖案的底），時鐘由測試推。
// 期望的出處＝g211-odin-strike prompt.txt：R2-1「8 個方向 × 3 種長度 × 直式／橫式畫面，不破圖、介面完全還原」、原技術要求「快劃＝斬、慢拖＝轉鏡頭、起霧慢擦＝擦玻璃，三者不得互相誤觸」
// 「事後要完全還原，不影響可點擊」「不新增常駐全畫面緩衝」「沒觸發時成本 0」、R11「角色快死、換圖、斷線立刻提早合上」。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import test from 'node:test';

const DASH = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,minimum-scale=1"><style>html,body{margin:0;overflow:hidden;background:#000}.odin-fs-bar{position:absolute;right:4px;top:8px;display:flex;z-index:4}.odin-fs-bar button{width:40px;height:40px;border:0;background:rgb(20 30 50/60%);color:#fff}
#mini{position:absolute;left:6px;top:8px;width:120px;height:120px;z-index:4}#chat{position:absolute;left:10px;bottom:20px;color:#fff;z-index:4}html.odin-fs #log{touch-action:none}</style><html class="odin-fs"><body>
<section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:100vw;height:100vh"><div class="console" id="log" style="position:absolute;inset:0"><canvas id="c" style="position:absolute;inset:0;width:100vw;height:100vh"></canvas></div>
<div class="odin-fs-bar" id="bar"><button id="b1" style="opacity:.9"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"><path d="M4 12h16"/></svg></button><button id="b2">✕</button></div><canvas id="mini" width="64" height="64"></canvas><div id="chat">對話</div></section>
<script type="module">
const out = window.__o = { looks: 0, rubs: 0, starts: 0, ends: [], clicks: 0, hits: [], numbers: [], sounds: [], scene: 0, err: null }; try {
const S = await import('/odin-strike.mjs'), { createOdinExplore } = await import('/odin-explore.mjs'), { installGlass } = await import('/odin-glass.mjs'), { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js'), { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js'), { installLazyPost } = await import('/odin-rbl-post-lazy.mjs');
const canvas = document.getElementById('c'), q = new URLSearchParams(location.search), gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }), fit = () => { canvas.width = Math.round(innerWidth / 2); canvas.height = Math.round(innerHeight / 2); }; fit(); window.fit = fit;
{ const o = gl.getExtension; gl.getExtension = n => (n === 'EXT_disjoint_timer_query_webgl2' ? null : o.call(gl, n)); } // 玻璃量自己顯示卡時間那段每幀都會留一個 INVALID_ENUM（odin-glass.mjs render 的 CURRENT_QUERY_EXT，既有）：關掉它，下面抓到的錯誤才是這裡的
const tex = { live: 0, bytes: 0, n: new Map() }; for (const k of ['texImage2D', 'texStorage2D']) { const o = gl[k]; gl[k] = function (...a) { const r = o.apply(gl, a), t = gl.getParameter(gl.TEXTURE_BINDING_2D); if (t) tex.n.set(t, k === 'texStorage2D' || a.length >= 8 ? [a[3], a[4]] : [a[5]?.width, a[5]?.height]); return r; }; } { const o = gl.deleteTexture; gl.deleteTexture = function (t) { tex.n.delete(t); return o.call(gl, t); }; } window.texBig = () => [...tex.n.values()].filter(([w, h]) => w === canvas.width && h === canvas.height).length; // 全畫面大小的貼圖有幾張
const lazy = installLazyPost({ PostProcess }); let t = 5000, danger = false, fog = q.get('fog') === '1'; window.t = () => t; window.clock = 1000; window.setDanger = v => { danger = v; }; window.lazy = lazy;
const glass = window.glass = installGlass({ gl, PostProcess, Damage: { render() {} }, createProgram: createShaderProgram, enabled: () => q.get('glass') !== '0', map: () => 'prontera', now: () => t, clock: () => Date.parse('2026-12-10T12:00:00+08:00'), hero: () => [0.5, 0.5] }); if (fog) glass.force({ weather: 'fog' }); else glass.force({ weather: 'clear' });
const callbacks = window.callbacks = [scene]; function scene() { out.scene++; PostProcess.prepare(gl); gl.disable(gl.SCISSOR_TEST); for (let i = 0; i < 6; i++) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, Math.floor(canvas.height * i / 6), canvas.width, Math.ceil(canvas.height / 6)); gl.clearColor(0.25 + 0.1 * (i % 3), 0.45, 0.2 + 0.08 * (i % 2), 1); gl.clear(gl.COLOR_BUFFER_BIT); } gl.disable(gl.SCISSOR_TEST); PostProcess.render(gl); }
const strike = window.strike = S.installStrike({ gl, PostProcess, now: () => t, size: () => { const r = canvas.getBoundingClientRect(); return { w: r.width, h: r.height, left: r.left, top: r.top }; }, hero: () => ({ x: innerWidth / 2, y: innerHeight * 0.55, h: 60 }), heroHide: on => { out.hero = !on; }, heroDraw: () => {}, mobs: () => Array.from({ length: 20 }, (_, i) => ({ id: i, x: (i * 97) % innerWidth, y: (i * 61) % innerHeight, tw: i % 2 === 0 })),
  hud: () => [document.getElementById('mini'), document.getElementById('bar'), document.getElementById('chat')], freeze: fn => { if (q.get('nofreeze') === '1') return null; const live = callbacks[0]; callbacks[0] = () => fn(t, gl, live); return () => { callbacks[0] = live; }; }, assets: { nebulae: [], words: q.get('words') ? '/words.bmp' : undefined }, onHit: l => { out.hits.push(l.length); const mobs = l.map(m => ({ id: m.id, dead: true, hits: Array.from({ length: 12 }, (_, i) => ({ dmg: 1000 + i, crit: i % 5 === 1 })) })); return { mobs, total: q.get('wrong') === '1' ? 1 : mobs.length * 12066 }; }, onNumber: (n, k) => { out.numbers.push([n.id, n.dmg, n.crit]); }, sound: (n, ms) => out.sounds.push(n), duck: k => { out.duck = k; }, danger: () => danger, reduced: () => q.get('reduced') === '1', tempo: () => q.get('tempo') ?? 'std', density: () => 'B' });
window.frame = (dt = 16) => { t += dt; callbacks[0](); const e = gl.getError(); if (e) out.err ??= 'GL ' + e + ' @' + strike.diagnostics().beat; };
createOdinExplore({ win: document.getElementById('win'), charId: () => 0, viewerToken: () => '', look: x => { if (x !== null) out.looks++; }, wipe: (x, y) => glass.claims(x, y), rub: (id, x, y) => { if (typeof x === 'number') out.rubs++; glass.rub(id, x, y); } });
S.bindSlash({ armed: strike.armed, takes: e => e.target === canvas || e.target === document.getElementById('log'), now: () => window.clock, start: p => { out.starts++; strike.begin(p); }, draw: strike.draw, end: (k, p) => { out.ends.push(k); strike.end(k, p); } });
document.getElementById('b1').addEventListener('click', () => { out.clicks++; });
window.hudState = () => ['mini', 'bar', 'chat'].map(id => { const e = document.getElementById(id); return [e.getAttribute('style'), getComputedStyle(e).visibility, e.outerHTML.length]; }).concat([[document.elementFromPoint(document.getElementById('b1').getBoundingClientRect().left + 6, 20)?.id, document.querySelectorAll('body *').length]]);
window.pixels = () => { const p = new Uint8Array(canvas.width * canvas.height * 4); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; }; window.at = (p, x, y) => { const i = (Math.min(canvas.height - 1, Math.max(0, Math.round((innerHeight - y) / 2))) * canvas.width + Math.min(canvas.width - 1, Math.max(0, Math.round(x / 2)))) * 4; return (p[i] + p[i + 1] + p[i + 2]) / 3; }; window.S = S; window.gl = gl;
for (let i = 0; i < 14; i++) window.frame(); while (gl.getError()); out.err = null; for (let i = 0; i < 3; i++) window.frame(); out.ready = true; } catch (e) { out.ready = true; out.err = String(e.stack ?? e); }
</script></body></html>`;

// 數字小圖的替身：一片白的 24 位元 BMP（CI 沒有客戶端素材）
const picture = (w, h, fill = 255) => { const row = Math.ceil(w * 3 / 4) * 4, b = Buffer.alloc(54 + row * h, fill); b.fill(0, 0, 54); b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); return b; };
let server, browser, base;
test.before(async () => {
  const { chromium } = await import('playwright');
  server = createServer((req, res) => { const p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/words.bmp') { res.writeHead(200, { 'content-type': 'image/bmp' }); res.end(picture(1536, 1024, 0)); return; } if (p.startsWith('/ro/client/damage/')) { res.writeHead(200, { 'content-type': 'image/bmp' }); res.end(picture(...(p.includes('tw-damage') ? [339, 81] : p.includes('lens') ? [32, 128] : p.includes('bg') ? [70, 60] : [10, 13]))); return; } if (p === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE); return; } const f = resolve(DASH, `.${p}`); if (!f.startsWith(DASH) || !['.js', '.mjs'].includes(extname(f)) || !existsSync(f)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(readFileSync(f)); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-features=RafAlignedTouchInput'] });
}, { timeout: 60000 });
test.after(async () => { await browser?.close(); server?.close(); });
async function open(query = '', size = { width: 430, height: 932 }) {
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }), page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (/odin-strike/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${base}?${query}`); await page.waitForFunction(() => window.__o?.ready, null, { timeout: 60000 }); assert.equal(await page.evaluate(() => window.__o.err), null);
  const cdp = await context.newCDPSession(page), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }); return { page, touch, errors, close: () => context.close() };
}

test('8 個方向 × 3 種長度 × 直橫兩種畫面：每一拍都畫得出來、白線貫穿畫面、演完畫面與介面一模一樣', { timeout: 240000 }, async () => {
  for (const size of [{ width: 430, height: 932 }, { width: 932, height: 430 }]) {
    const s = await open('tempo=short', size), bad = await s.page.evaluate(() => {
      const bad = [], W = innerWidth, H = innerHeight, T = S.TEMPO.short, before = pixels(), hud = JSON.stringify(hudState()), big = texBig();
      for (let d = 0; d < 8; d++) for (const len of [80, 180, 0.8 * Math.min(W, H)]) {
        const a = d * Math.PI / 4 + 0.13, c = [W / 2 + 20, H / 2 - 30], tag = `${W}x${H} ${d * 45}° ${Math.round(len)}px`, pts = Array.from({ length: 7 }, (_, i) => ({ x: c[0] + Math.cos(a) * len * (i / 6 - 0.5), y: c[1] + Math.sin(a) * len * (i / 6 - 0.5), t: i * 20 }));
        strike.charge(1); strike.seed(d * 100 + len | 0); strike.begin(pts.slice(0, 3)); frame(); strike.draw(pts); frame(); const info = strike.end('strike', pts), L = info.line; frame(1);
        if (!strike.diagnostics().frozen) bad.push(tag + ' 沒有定格'); if (document.getElementById('bar').style.visibility !== 'hidden') bad.push(tag + ' 介面沒收起'); const n0 = __o.scene;
        frame(T.still - 100); { const p = pixels(); for (const u of [0.06, 0.3, 0.7, 0.94]) { const [x, y] = S.linePoint(L, u); if (x > 3 && y > 3 && x < W - 3 && y < H - 3 && Math.max(at(p, x, y), at(p, x + 2, y), at(p, x, y + 2), at(p, x - 2, y), at(p, x, y - 2)) < 190) bad.push(`${tag} 白線在 u=${u} 斷了 ${at(p, x, y)}`); } }
        const looks = []; for (const step of [100 + T.cut * 0.7, T.cut * 0.3 + T.shatter * 0.35, T.shatter * 0.45, T.shatter * 0.2 + T.join * 0.6]) { frame(step); const p = pixels(); let sum = 0, diff = 0; for (let i = 0; i < p.length; i += 404) { sum += p[i] + p[i + 1] + p[i + 2]; diff += Math.abs(p[i] - before[i]); } looks.push(sum); if (sum === 0) bad.push(`${tag} ${strike.diagnostics().beat} 全黑`); if (diff < 1000) bad.push(`${tag} ${strike.diagnostics().beat} 沒畫出東西`); }
        if (new Set(looks).size < 4) bad.push(tag + ' 各拍畫面一樣'); if (__o.scene !== n0) bad.push(tag + ' 定格時還在畫場景'); if (texBig() > big) bad.push(`${tag} 多了全畫面貼圖 ${big}→${texBig()}`);
        frame(T.join); frame(300); if (strike.diagnostics().frozen) bad.push(tag + ' 合上後沒放開'); if (JSON.stringify(hudState()) !== hud) bad.push(`${tag} 介面沒還原 ${JSON.stringify(hudState())} 原本 ${hud}`); for (let i = 0; i < 6; i++) frame((T.roll + T.heal) / 5); frame();
        if (strike.busy()) bad.push(tag + ' 演完沒收'); const p = pixels(); let off = 0; for (let i = 0; i < p.length; i++) off = Math.max(off, Math.abs(p[i] - before[i])); if (off > 1) bad.push(`${tag} 演完畫面和之前差 ${off}`);
      }
      if (__o.err) bad.push(__o.err); if (__o.hits.length !== 24) bad.push('數字次數 ' + __o.hits.length); return bad; });
    assert.deepEqual(bad.slice(0, 8), []); await s.page.tap('#b1'); assert.equal(await s.page.evaluate(() => __o.clicks), 1, '演完按鈕要按得到'); assert.deepEqual(s.errors, []); await s.close();
  }
});

// 手指：from→to 走 ms 毫秒，每 1/60 秒一點（最小急動曲線）；手勢判定的時鐘由測試推（bindSlash now），機器忙不忙都一樣
const wait = (s, ms) => s.page.evaluate(ms => { window.clock += ms; }, ms);
const swipe = async (s, [x0, y0], [x1, y1], ms, { hold = 0 } = {}) => { await s.touch('touchStart', [[x0, y0]]); if (hold) await wait(s, hold); const n = Math.max(3, Math.round(ms / 16.7)); for (let i = 1; i <= n; i++) { await wait(s, ms / n); const k = i / n, u = 10 * k ** 3 - 15 * k ** 4 + 6 * k ** 5; await s.touch('touchMove', [[x0 + (x1 - x0) * u, y0 + (y1 - y0) * u]]); } await s.touch('touchEnd', []); };
const reset = s => s.page.evaluate(() => { strike.cancel(); strike.charge(1); Object.assign(__o, { looks: 0, rubs: 0, starts: 0, ends: [] }); }), state = s => s.page.evaluate(() => ({ looks: __o.looks, rubs: __o.rubs, starts: __o.starts, ends: __o.ends }));
test('手勢：快劃只有斬；慢拖只轉鏡頭；起霧慢擦只擦玻璃；霧上快劃也是斬；沒蓄滿快劃照舊轉鏡頭；點一下、兩指都不斬', { timeout: 120000 }, async () => {
  const s = await open('');
  await reset(s); await swipe(s, [130, 700], [330, 420], 140); let r = await state(s); assert.deepEqual([r.starts, r.ends, r.looks, r.rubs], [1, ['strike'], 0, 0], '快劃');
  await reset(s); await swipe(s, [130, 700], [330, 420], 900); r = await state(s); assert.deepEqual([r.starts, r.rubs], [0, 0], '慢拖不斬'); assert.ok(r.looks > 5, '慢拖要轉鏡頭');
  await reset(s); await swipe(s, [130, 700], [330, 420], 160, { hold: 260 }); r = await state(s); assert.equal(r.starts, 0, '按住再拖不斬'); assert.ok(r.looks > 1);
  await reset(s); await s.touch('touchStart', [[215, 500]]); await s.touch('touchEnd', []); r = await state(s); assert.equal(r.starts, 0, '點一下');
  await reset(s); await s.touch('touchStart', [[150, 500]]); await s.touch('touchStart', [[150, 500], [280, 600]]); for (let i = 1; i < 9; i++) { await wait(s, 17); await s.touch('touchMove', [[150 - i * 9, 500 - i * 9], [280 + i * 9, 600 + i * 9]]); } await s.touch('touchEnd', []); r = await state(s); assert.equal(r.starts, 0, '兩指縮放不斬');
  await s.page.evaluate(() => { strike.cancel(); strike.charge(0); Object.assign(__o, { looks: 0, starts: 0 }); }); await swipe(s, [130, 700], [330, 420], 140); r = await state(s); assert.equal(r.starts, 0); assert.ok(r.looks > 0, '沒蓄滿：手指照舊歸鏡頭');
  await s.close(); const f = await open('fog=1'); assert.equal(await f.page.evaluate(() => glass.claims(60, 860)), true, '這裡有霧');
  await reset(f); await swipe(f, [60, 860], [330, 800], 1000); r = await state(f); assert.deepEqual([r.starts, r.looks], [0, 0], '霧上慢擦不斬、不轉'); assert.ok(r.rubs > 5, '霧上慢擦要擦到');
  await reset(f); await swipe(f, [60, 860], [380, 700], 150); r = await state(f); assert.deepEqual([r.starts, r.looks], [1, 0], '霧上快劃是斬'); assert.ok(r.rubs <= 1, `霧上快劃不留擦痕（${r.rubs}）`); assert.deepEqual([...s.errors, ...f.errors], []); await f.close();
});
test('滑鼠快劃也能斬；自動一刀（鍵盤）也走同一條', { timeout: 60000 }, async () => {
  const s = await open(''); await reset(s); await s.page.mouse.move(120, 640); await s.page.mouse.down(); for (let i = 1; i <= 8; i++) { await wait(s, 17); await s.page.mouse.move(120 + i * 26, 640 - i * 34); } await s.page.mouse.up(); assert.deepEqual((await state(s)).ends, ['strike']);
  await reset(s); assert.equal(await s.page.evaluate(() => { const r = strike.auto(); frame(1); return Boolean(r) && strike.diagnostics().frozen; }), true); await s.close();
});
test('出事時介面一定還回去：角色有危險提早合上、換圖、畫布改尺寸、換不了定格就走不位移的簡版', { timeout: 90000 }, async () => {
  const go = "strike.charge(1); const p = [0,1,2,3,4].map(i => ({ x: 120 + i * 40, y: 640 - i * 60, t: i * 25 })); strike.begin(p); frame(); strike.end('strike', p); frame(1); frame(200);", s = await open('tempo=std');
  const r = await s.page.evaluate(`(() => { const hud = JSON.stringify(hudState()), out = {}; { ${go} setDanger(true); frame(16); setDanger(false); out.danger = [strike.diagnostics().frozen, JSON.stringify(hudState()) === hud, __o.hits.length]; strike.cancel(); }
    { ${go} } { const was = callbacks[0]; strike.cancel(); out.cancel = [callbacks[0] !== was, JSON.stringify(hudState()) === hud]; } { ${go} document.getElementById('c').width -= 10; frame(16); out.resize = [strike.busy(), JSON.stringify(hudState()) === hud]; fit(); } out.err = __o.err; return out; })()`);
  assert.deepEqual(r, { danger: [false, true, 1], cancel: [true, true], resize: [false, true], err: null }); await s.close();
  for (const q of ['nofreeze=1', 'reduced=1']) { const k = await open(q), v = await k.page.evaluate(`(() => { const hud = JSON.stringify(hudState()), n = __o.scene; ${go} const mid = [strike.diagnostics().frozen, strike.diagnostics().reduced, JSON.stringify(hudState()) === hud, __o.scene > n + 1]; for (let i = 0; i < 20; i++) frame(100); return [mid, strike.busy(), __o.hits.length, __o.err]; })()`); assert.deepEqual(v, [[false, true, true, true], false, 1, null], q); await k.close(); }
});
test('沒觸發＝不多建貼圖、不改畫面；玻璃關著（沒有後製緩衝可借）也能演、定格那張縮小、用完就刪', { timeout: 60000 }, async () => {
  const s = await open('glass=0'), r = await s.page.evaluate(() => { const big = texBig(), made = lazy.made; strike.charge(1); const p = [0, 1, 2, 3, 4].map(i => ({ x: 120 + i * 40, y: 640 - i * 60, t: i * 25 })); strike.begin(p); frame(); strike.end('strike', p); frame(1); frame(900); const mid = strike.diagnostics(); frame(9000); frame(); return { big, made, mid: [mid.frozen, mid.bytes.own > 0, mid.bytes.own <= S.OWN_PX * 4], after: texBig(), lazy: lazy.made, own: strike.diagnostics().bytes.own, err: __o.err }; });
  assert.deepEqual(r, { big: 0, made: 0, mid: [true, true, true], after: 0, lazy: 0, own: 0, err: null }); assert.deepEqual(s.errors, []); await s.close();
});
test('傷害數字：每一段都跳到、一幀只多一次繪製、畫面真的有字、演完一模一樣；資料對不上就不演但斬擊照常收尾（R16）', { timeout: 90000 }, async () => {
  const play = `(async () => { strike.charge(1); for (let i = 0; i < 100 && !strike.diagnostics().numbers.ready; i++) await new Promise(r => setTimeout(r, 50)); const before = pixels(), o = gl.drawArraysInstanced; let calls = 0; const per = []; gl.drawArraysInstanced = (...a) => { calls++; return o.apply(gl, a); };
    const p = [0,1,2,3,4].map(i => ({ x: 120 + i * 40, y: 640 - i * 60, t: i * 25 })), T = S.TEMPO.short; strike.begin(p); frame(); strike.end('strike', p); frame(1); frame(S.sealAt(T)); let lit = 0; for (let ms = 0; ms < T.roll; ms += 50) { calls = 0; frame(50); per.push(calls); const q = pixels(); let n = 0; for (let i = 0; i < q.length; i += 4) if (q[i] > 250 && q[i + 2] > 250) n++; lit = Math.max(lit, n); }
    for (let i = 0; i < 10; i++) frame(300); const p2 = pixels(); let off = 0; for (let i = 0; i < p2.length; i++) off = Math.max(off, Math.abs(p2[i] - before[i])); delete gl.drawArraysInstanced; return { hit: __o.hits[0], numbers: __o.numbers.length, sum: __o.numbers.reduce((s, n) => s + n[1], 0), per: Math.max(...per), lit, off, busy: strike.busy(), bytes: strike.diagnostics().bytes.numbers, err: __o.err }; })()`;
  const s = await open('tempo=short'), r = await s.page.evaluate(play); assert.ok(r.hit > 3); assert.deepEqual({ ...r, lit: r.lit > 2000 }, { hit: r.hit, numbers: r.hit * 12, sum: r.hit * 12066, per: 1, lit: true, off: r.off, busy: false, bytes: 524288, err: null }); assert.ok(r.off <= 1, `演完差 ${r.off}`); assert.deepEqual(s.errors, []); await s.close();
  const w = await open('tempo=short&wrong=1'), v = await w.page.evaluate(play); assert.deepEqual([v.numbers, v.per, v.busy, v.err], [0, 0, false, null]); assert.match(w.errors.join(), /總和/); await w.close();
});
test('招式名稱：砸下時蓋上畫面、停的時候一個像素都不動、反轉那一下變亮、劈開後字還在板子上；字砸到一半有危險照樣還原（R21、R11）', { timeout: 90000 }, async () => {
  const go = "const hud = JSON.stringify(hudState()); strike.charge(1); for (let i = 0; i < 100 && !strike.diagnostics().words; i++) await new Promise(r => setTimeout(r, 50)); const T = S.TEMPO.std, before = pixels(), mean = p => { let s = 0; for (let i = 0; i < p.length; i += 4) s += p[i] + p[i + 1] + p[i + 2]; return s / p.length * 4 / 3; }, p = [0,1,2,3,4].map(i => ({ x: 120 + i * 40, y: 640 - i * 60, t: i * 25 })); strike.begin(p); frame(); strike.end('strike', p); frame(1);";
  const s = await open('tempo=std&words=1&glass=0'), r = await s.page.evaluate(`(async () => { ${go} frame(300); const still = mean(pixels()); frame(100 + T.word); const word = pixels(); frame(250); const hold = pixels(); let moved = 0; for (let i = 0; i < word.length; i++) moved = Math.max(moved, Math.abs(word[i] - hold[i])); frame(370); const flip = mean(pixels()); frame(120); const cut = mean(pixels()); for (let i = 0; i < 50; i++) frame(200); const p2 = pixels(); let off = 0; for (let i = 0; i < p2.length; i++) off = Math.max(off, Math.abs(p2[i] - before[i])); return { still, word: mean(word), moved, flip, cut, drums: __o.sounds.filter(n => n === 'drum').length, off, same: JSON.stringify(hudState()) === hud, err: __o.err }; })()`);
  assert.ok(r.word < r.still * 0.8, `字蓋上去 ${r.word} ${r.still}`); assert.equal(r.moved, 0, '停＝全部凍住'); assert.ok(r.flip > 180, `反轉 ${r.flip}`); assert.ok(r.cut < r.still, `劈開後 ${r.cut}`); assert.deepEqual([r.drums, r.off <= 1, r.same, r.err], [6, true, true, null]);
  const d = await s.page.evaluate(`(async () => { ${go} frame(700); setDanger(true); frame(16); setDanger(false); const o = [strike.diagnostics().frozen, JSON.stringify(hudState()) === hud, __o.err]; strike.cancel(); return o; })()`); assert.deepEqual(d, [false, true, null]); assert.deepEqual(s.errors, []); await s.close();
});
