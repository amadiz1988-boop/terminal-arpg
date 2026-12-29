// G8L-211 諸神黃昏斷界接進正式頁面（g211-odin-strike prompt.txt R40）。真 Chromium＋真 index.html＋真 app.js＋真舞台（odin-rbl-stage.mjs 原始碼樹）＋真斷界模組；
// 假的只有三樣：Native 的推送與指令受理（scripts/lib/odin-sight-browser.mjs）、地圖資料（LOAD_MAP 由測試回答，同 test-g211-odin-resume-freeze.mjs）、圖檔（CI 沒有客戶端素材）。
// 期望的出處＝R40 條文與 docs/g211/notify-wire-protocol.md「諸神黃昏斷界」，寫在每一項。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { closeSharedBrowser, openSightPage } from './lib/odin-sight-browser.mjs';
import { describeLeaks, leakProbe, leaks } from './lib/leak-probe.mjs';

after(closeSharedBrowser);
const SELF = 3, BOSS = 1096, MAP = 'prt_fild08'; // SELF：測試帳號（world-tree-browser-fixture accountId），視野裡主角的編號就是帳號編號
// 舞台載進來之前先換掉要素材的兩處：地圖資料＝400×400 可走平地；場景＝一片底色＋畫實體，前後照原廠走後製（MapRenderer.js:312、:427）
const PATCH = `import Thread from '/vendor/rbl/Core/Thread.js'; import MapRenderer from '/vendor/rbl/Renderer/MapRenderer.js'; import Altitude from '/vendor/rbl/Renderer/Map/Altitude.js'; import EntityManager from '/vendor/rbl/Renderer/EntityManager.js';
import Camera from '/vendor/rbl/Renderer/Camera.js'; import PostProcess from '/vendor/rbl/Renderer/Effects/PostProcess.js'; import Session from '/vendor/rbl/Engine/SessionStorage.js'; import Renderer from '/vendor/rbl/Renderer/Renderer.js';
const send = Thread.send, fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
Thread.send = (type, data, callback) => { if (type !== 'LOAD_MAP') return send(type, data, callback); setTimeout(() => { const cells = new Float32Array(400 * 400 * 5); for (let i = 4; i < cells.length; i += 5) cells[i] = Altitude.TYPE.WALKABLE | Altitude.TYPE.SNIPABLE; Altitude.init({ width: 400, height: 400, cells }); callback(true); }, 200); return 0; }; // 地面類型在載入時就換成旗標（Loaders/Altitude.js:91）：填 0＝整張圖都不能走，導演每一格都當成看不到主角、一直換鏡
MapRenderer.onRender = (tick, gl) => { window.__frames = (window.__frames ?? 0) + 1; PostProcess.prepare(gl); Camera.update(tick); gl.clearColor(0.3, 0.45, 0.2, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); EntityManager.cull(); EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false); PostProcess.render(gl); if (window.__probe && (window.__calm || !odinStrike.diagnostics().ready.r)) { const { drawingBufferWidth: w, drawingBufferHeight: h } = gl, a = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a); const c = window.__calm ?? a, lum = (p, i) => 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]; let other = 0, was = 0, is = 0; for (let i = 0; i < a.length; i += 4) { if (Math.abs(i / 4 % w / w - 0.5) > 0.3 || Math.abs(Math.floor(i / 4 / w) / h - 0.5) > 0.2 || Math.max(Math.abs(c[i] - c[0]), Math.abs(c[i + 1] - c[1]), Math.abs(c[i + 2] - c[2])) <= 60) continue; other++; was += lum(c, i); is += lum(a, i); } window.__calm = window.__calm ? null : a; window.__probe([other / (w * h), is / was]); window.__probe = null; } }; // __probe：第一次叫＝記下平常的畫面（心跳的負片圓圈正在擴散就等下一格：在同一格裡確認，先問再取的話機器一忙圓圈就插進來），回傳主角周圍和底色（角落那一點）明顯不同的佔幾成——只看這一塊、只算夠亮的：擋風玻璃上有雲的倒影，照真實時刻慢慢飄過整個畫面，它本來就會變負片，算進去的話同一份程式有時 1.0、有時 0.55（12/23 在主幹上量到）；第二次叫（負片裡）＝同樣那些點還剩幾成亮：負片把場景壓到三分之一，星雲是負片之後疊上去的，亮得多（六種星雲量到 0.84～0.98）；跟著變負片只剩 0.50～0.58
window.__rbl = { EntityManager, Session, Renderer, Camera, MapRenderer };`;
const bmp = (w, h, v = 255) => { const row = Math.ceil(w * 3 / 4) * 4, b = Buffer.alloc(54 + row * h, v); b.fill(0, 0, 54); b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); return b; };
const picture = p => (p.includes('strike-name') ? bmp(1536, 1024, 0) : p.includes('strike-digits') ? bmp(1024, 1024, 0) : p.includes('/sky/') ? bmp(64, 64, 120) : p.includes('tw-damage') ? bmp(339, 81) : p.includes('lens') ? bmp(32, 128) : p.includes('bg') ? bmp(70, 60) : bmp(10, 13));
const DASHBOARD = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8'), from = DASHBOARD.indexOf("'content-security-policy':"), CSP = DASHBOARD.slice(from).split('"')[1]; // 正式機的內容安全政策原文
const wait = ms => new Promise(r => setTimeout(r, ms));
// 抽到哪一種玩法由測試決定：平常固定收圈（下面多半在測按下、拖、放手），要別的就換 window.__style；window.__strike、__taps：看得到手勢現在走到哪、每一下判成什麼
const LINK = text => [['const strike = stage.strike(parts => installStageStrike(parts, {', "const strike = window.__strike = stage.strike(parts => installStageStrike(parts, { style: () => window.__style ?? { gesture: 'ring' },"], ['onTap({ grade, dt, gesture, kind, pace, set, look }) {', 'onTap({ grade, dt, gesture, kind, pace, set, look }) { (window.__taps ??= []).push([gesture, grade, look]);']].reduce((out, [a, b]) => { assert.equal(out.split(a).length, 2, `掛點不見了：${a}`); return out.replace(a, () => b); }, text);
// 機器手指（在頁面裡跑）：照玩法的時間軸，把「該按的那一刻」寫在事件上（產品本來就看手指碰到的時刻，不看畫格）。頁面卡住 0.25 秒以上＝這一輪放掉（取消不算 MISS），下一輪再來：測的是接線，不是機器快慢
const HAND = async how => {
  const G = await import('/odin-strike-gesture.mjs'), g = window.__strike.gesture, n = window.__taps?.length ?? 0, begun = performance.now(), got = () => (window.__taps?.length ?? 0) > n; let from = null, down = false, at = null, seen = begun, ghost = false, skip = true, was = Infinity;
  const fire = (type, t) => { const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: how.type ?? 'touch', isPrimary: true, button: 0, buttons: 1, clientX: at.x, clientY: at.y }); Object.defineProperty(e, 'timeStamp', { value: t }); (document.elementFromPoint(at.x, at.y) ?? document.body).dispatchEvent(Object.assign(e, { odinTest: true })); }, capture = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = () => {}; // 假的手指沒有真的觸點，瀏覽器不給抓；全螢幕：畫布的左上角就是 0,0
  try { while (!got()) {
    const now = performance.now(), s = g.scene(now), free = s?.plan?.free, u = s?.u ?? null, stuck = now - seen > 250; if (now - begun > 90000) throw new Error(`等不到結果 ${JSON.stringify([s && [s.kind, s.live, u, s.open, Boolean(s.ghost)], window.__strike.style(), window.__strike.diagnostics().ready])}`); ghost ||= Boolean(s?.ghost);
    if (s?.live && !s.ghost) {
      if (stuck && (down || from !== null || (s.dts.length && !skip))) { if (!down) { at = { x: 300, y: 540 }; fire('pointerdown', now); } fire('pointercancel', now); down = false; from = null; skip = true; } // 卡住：放掉這一輪
      else if (free) { skip = false; if (from === null && s.open) from = now + 60; } else if (u !== null && u < was) skip = u > 250; // 新的一輪從頭跟
      was = u ?? Infinity; if (!skip && (!free || from !== null)) for (let t = Math.max(seen, now - 250); t <= now && !got(); t += 8) { const p = G.bot(s.lay, free ? t - from : u - (now - t), how); if (p.down) at = p; if (p.down && !down) fire('pointerdown', t); else if (p.down) fire('pointermove', t); else if (down) fire('pointerup', t); down = p.down; }
    }
    seen = now; await new Promise(ok => { setTimeout(ok, 4); });
  } if (down) fire('pointerup', performance.now()); return { tap: window.__taps[n], ghost }; } finally { Element.prototype.setPointerCapture = capture; }
};

async function open({ strike, leak = false, viewport = { width: 320, height: 568 }, motion = 'no-preference' } = {}) {
  // 畫質平衡器固定在玩家選的畫質：這裡用軟體繪圖、一格上百毫秒，不固定就會一路降級，關掉泛光後電腦版沒有後製、負片拿不到深度，測到什麼全看機器快慢
  const s = await openSightPage({ viewport, transformAsset: (p, text) => (p === '/odin-rbl-bundle/odin-rbl-stage.js' ? "throw new Error('test: 用原始碼樹');" : p === '/odin-rbl-stage.mjs' ? `import '/__patch.mjs';\n${text}\nbalance.frame = () => 0; window.__balance = balance;` : p === '/odin-strike-stage.mjs' ? text.replace('const strike = installStrike({', 'const strike = installStrike(window.__env = {') : p === '/odin-strike-link.mjs' ? LINK(text) : text) });
  const { page } = s, asked = [], sent = []; let ss = 0, seq = 0, answer = null;
  await page.emulateMedia({ reducedMotion: motion }); if (leak) await page.addInitScript(leakProbe);
  page.on('request', r => { const p = new URL(r.url()).pathname; if (/strike/.test(p) && p !== '/odin-strike-camera.mjs') asked.push(p); }); // odin-strike-camera.mjs 是舞台打包檔的一部分（鏡頭接法），不是斷界開了才載的那幾支
  await page.route(u => u.pathname === '/', async route => { const r = await route.fetch(); await route.fulfill({ response: r, headers: { ...r.headers(), 'content-security-policy': CSP } }); });
  await page.addInitScript(() => { const P = WebGL2RenderingContext.prototype, ask = P.getFramebufferAttachmentParameter; window.__asked = 0; P.getFramebufferAttachmentParameter = function (...a) { window.__asked++; return ask.apply(this, a); }; window.__csp = []; addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`)); });
  await page.route('**/__patch.mjs', route => route.fulfill({ contentType: 'text/javascript', body: PATCH }));
  await page.route('**/ro/client/**', route => { const p = new URL(route.request().url()).pathname; if (p === '/ro/client/rbl/scope.json') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ scope: { maps: [MAP, 'prt_fild07'] }, tables: {} }) }); if (/\/(sky|damage)\//.test(p)) return route.fulfill({ contentType: 'image/bmp', body: picture(p) }); return route.fulfill({ status: 404, body: '' }); });
  await page.route('**/ro/data/map-info/**', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ monsters: [{ id: 1002, isBoss: false }], bossMonsters: [{ id: BOSS, isBoss: true }] }) }));
  await page.route('**/ownership/commands', route => {
    const data = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {}; if (data.action !== 'odin_strike') return route.fallback();
    sent.push(data); const no = answer?.(data); return route.fulfill({ status: no?.status ?? 202, contentType: 'application/json', body: JSON.stringify(no?.body ?? { command: { commandId: data.commandId, charId: 9, seq: ++seq, action: 'odin_strike', status: 'QUEUED' } }) });
  });
  const beat = setInterval(() => s.raw('heartbeat', JSON.stringify({ timestamp: Date.now() })), 8000);
  const diag = () => s.evaluate(() => odinStrike?.diagnostics() ?? null), poll = s.until; // eslint-disable-line no-undef
  const until = (name, fn, ms = 40000) => poll(name, fn, ms).catch(async error => { throw new Error(`${error.message}：${JSON.stringify(await s.evaluate(() => (window.__taps ?? []).slice(-8)).catch(() => null))} ${JSON.stringify(await diag().catch(() => null))}`); }); // 逾時時附上最後幾下的判定、當下的狀態
  const say = (data, status, extra = {}) => s.raw('command', JSON.stringify({ characterId: 9, command: { commandId: data.commandId, charId: 9, seq: ++seq, action: 'odin_strike', status, reasonCode: null, ...extra } }));
  const t = Object.assign(s, { asked, sent, diag, refuse: fn => { answer = fn; }, power: f => s.delta({ strike: f }), until,
    base(map = MAP, at = [200, 200], why = 'MAP') { ss = 0; s.sight({ k: 'base', ss: 0, why, map, self: { id: SELF, kd: 'pc', cls: 0, x: at[0], y: at[1], dir: 4, st: 0, spd: 150, opt: 0, lv: 50, look: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], src: 'sight' } }); },
    send: (...ev) => s.ev(++ss, ...ev.map(e => ({ at: Date.now(), ...e }))),
    herd(n, from = 5000, { cls = 1002, x = 197, y = 196 } = {}) { const ids = Array.from({ length: n }, (_, i) => from + i); t.send(...ids.map((id, i) => ({ e: 'in', id, kd: 'mob', cls, x: x + i % 7, y: y + Math.floor(i / 7), dir: 0, st: 0, spd: 400, opt: 0, lv: 1, src: 'sight' }))); return ids; },
    dead: ids => t.send(...ids.map(id => ({ e: 'out', id, why: 1 }))),
    // 收據照 docs/g211/notify-wire-protocol.md：每隻十段、每段三個位元組大端、base64；這裡每段都是 7000（同 scripts/g211-tt/command-examples.mjs）
    confirm: (data, ids, miss = []) => say(data, 'CONFIRMED', { receipt: { strike: { ms: 6920, power: 0, total: ids.length * 70000, ids, crit: ids.map(() => 1), hits: 'ABtY'.repeat(10 * ids.length), miss } } }),
    reject: (data, reasonCode) => say(data, 'REJECTED', { reasonCode }),
    // Legacy 自己的實體：alive＝還站著；dying＝正在播死亡動作（或已經移走）
    mobs: ids => s.evaluate(ids => { const E = window.__rbl.EntityManager; return ids.map(id => { const e = E.get(id); return e && e.action !== e.ACTION.DIE && !e.remove_tick ? 'alive' : 'dying'; }); }, ids),
    ui: () => s.evaluate(() => ['.odin-minimap', '.odin-fs-bar', '.entity-overlay'].map(q => { const e = document.querySelector('.combat-window ' + q); return e ? [getComputedStyle(e).visibility, (e.getAttribute('style') ?? '').includes('visibility')] : null; })),
    // 抓節奏：等到離拍點 from～to 毫秒（負＝早）；沒人理休息了就點一下叫醒。turn < 0＝還沒開始數（兩次負片要隔 3 秒，這時只有金環）：按了照規則就是 MISS，不能按
    async beat(from = -480, to = -40) { for (;;) { const r = await s.evaluate(([from, to]) => new Promise(ok => { const tick = () => { const r = odinStrike.diagnostics().ready; if (r.dt > from && r.dt < to && window.__strike.phase(performance.now())?.turn >= 0) ok('now'); else if (r.resting) ok('rest'); else if (!r.open) ok('off'); else requestAnimationFrame(tick); }; tick(); }), [from, to]); if (r !== 'rest') return r; await page.mouse.down(); await page.mouse.up(); } }, // eslint-disable-line no-undef
    async drag([x0, y0] = [70, 420], [x1, y1] = [245, 190], { hold = false, slow = 0 } = {}) { await page.mouse.move(x0, y0); for (let k = 0; k < 12; k++) { const armed = (await diag())?.armed; if (armed) await t.beat(); await page.mouse.down(); if (!armed || (await diag()).ready.beat === 'touch') break; await page.mouse.up(); await wait(200); } /* 機器忙、按下去已經過了拍點＝MISS：和玩家一樣，下一圈再按 */ for (let i = 1; i <= 14; i++) { await page.mouse.move(x0 + (x1 - x0) * i / 14, y0 + (y1 - y0) * i / 14); if (slow) await wait(slow); } if (!hold) await page.mouse.up(); },
    async full() { // 眼睛全開 → 全螢幕
      const n = s.posts.length; await s.click(); await s.waitPosts(n + 1); s.receipt(s.posts.at(-1)); s.eye(true); t.base(); if (strike !== undefined) t.power(strike); await until('地圖畫出來', () => s.evaluate(() => odinRblStage?.ready?.() === true)); // eslint-disable-line no-undef
      for (let i = 0; i < 20 && (await s.eyeState()).level !== 'full'; i++) { await wait(1200); const e = await s.eyeState(); if (e.level === 'half' && !e.holding) await s.click(); } /* holding：還在等地圖第一格，這時再按＝關眼 */ assert.equal((await s.eyeState()).level, 'full'); await wait(1500); await s.evaluate(() => document.querySelector('.odin-fs-full').click()); await until('全螢幕', () => s.evaluate(() => document.documentElement.classList.contains('odin-fs'))); await wait(400); },
    ready: () => until('可以出招', async () => (await diag())?.armed, 90000), // 備料一格一件（四十幾件）：機器滿載時一秒只有一格左右
    arrived: (map = MAP) => until(`${map} 真的畫好了`, () => s.evaluate(m => window.__rbl.MapRenderer.currentMap.startsWith(m) && odinRblStage.ready(), map)), // 推送還沒到頁面時，讀到的「畫好了、可以出招」是上一張圖的 // eslint-disable-line no-undef
    async cast(ids) { await t.ready(); const n = sent.length; await t.drag(); await until('送出指令', () => sent.length > n); t.confirm(sent.at(-1), ids); t.power({ n: 0, full: 80 }); await until('定格', async () => (await diag()).frozen); return sent.at(-1); },
    done: () => until('演完', async () => (await diag()).mode === 'idle'),
    async bye() { clearInterval(beat); await s.close(); } });
  try { await s.enter(); } catch (error) { await t.bye(); throw error; } return t; // 進遊戲就失敗也要收計時器和瀏覽器，不然整支不會結束
}

test('總開關關著（f.strike 是 null）：和沒有這個功能一模一樣——不下載任何檔、不建貼圖／緩衝／程式／監聽器／觀察器／計時器；開了才載，再關掉全部還回去（R40-1）', { timeout: 180000 }, async () => {
  const s = await open({ strike: null, leak: true });
  try {
    await s.full(); s.herd(20); await wait(1500);
    // 沒有新東西：再推幾次 null 與別的欄位，建立數與存活數都不動（計時器與每幀那幾種本來就一直有，不比）
    const KINDS = ['tex', 'buf', 'fb', 'rb', 'prog', 'sh', 'vao', 'listener', 'observer', 'interval', 'audioctx', 'worker', 'bitmap', 'canvas', 'image', 'objurl'], snap = async () => { const { live, made } = await s.evaluate(() => window.__leak.snapshot()); return Object.fromEntries(KINDS.map(k => [k, ['canvas', 'image'].includes(k) ? [0, made[k] ?? 0] : [live[k] ?? 0, made[k] ?? 0]])); }; // 畫布與圖的存活數看瀏覽器何時回收，只比建立數
    const own = async () => { const { site } = await s.evaluate(() => window.__leak.snapshot()); return Object.entries(site).filter(([k, v]) => v > 0 && k.includes('odin-strike') && KINDS.includes(k.split(' ')[0]) && !/^(canvas|image) /.test(k)).map(([k, v]) => `${k}×${v}`); }; // 斷界的檔建的、還沒還的（建立點）
    await wait(3000); for (let last = null, now = await snap(); JSON.stringify(now) !== JSON.stringify(last); now = await snap()) { last = now; await wait(1500); } // 遊戲自己的先建完：全螢幕滿 3 秒會先編沉浸要用的（odin-hunt-stage.mjs warmUp）
    let before, now; for (let k = 0; k < 3; k++) { before = await snap(); for (let i = 0; i < 3; i++) { s.power(null); s.delta({ hp: [90 + i, 100] }); await wait(300); } now = await snap(); if (JSON.stringify(now) === JSON.stringify(before)) break; } // 別的模組偶爾會剛好在這一秒建一個東西：真的是推送造成的，每一輪都會多
    assert.deepEqual(now, before, '關著時每次推送都多建東西'); assert.deepEqual(await own(), []); assert.deepEqual(s.asked, [], '關著時去要了斷界的檔'); assert.equal(await s.evaluate(() => odinStrike === null && odinStrikeLoad === null), true); // eslint-disable-line no-undef
    assert.equal(await s.evaluate(() => document.querySelectorAll('[class*="odin-strike"]').length), 0);
    // 開了：這支測試不是瞎的——檔案、監聽器、貼圖都出現；再關掉：監聽器、觀察器、貼圖回到原本，畫面上沒有留下東西
    s.power({ n: 70, full: 80 }); await s.until('載好、備好', async () => (await s.diag())?.prepared); const on = await snap(); assert.ok(s.asked.includes('/odin-strike-link.mjs') && s.asked.includes('/ro/client/sky/strike-name.webp')); assert.ok(on.listener[0] > before.listener[0] && on.tex[0] > before.tex[0]); assert.ok((await own()).length > 5);
    s.power(null); await s.until('收掉', async () => !(await s.diag()).loaded); await wait(500); assert.deepEqual(await own(), [], '關掉後沒還完'); assert.equal(await s.evaluate(() => document.querySelectorAll('[class*="odin-strike"]').length), 0); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('整條走一次：推神力 → 抓節奏 → 按中 → 拖 → 放手才送指令 → CONFIRMED → 死亡先扣住 → 第 10 段才倒 → 神力歸 0、介面還原（R40 證據一、R40-4）', { timeout: 180000 }, async () => {
  const s = await open({ strike: { n: 30, full: 80 } });
  try {
    await s.full(); const ids = s.herd(21); await s.until('身上的星雲', async () => (await s.diag()).aura.seen); const art = () => s.asked.filter(p => p.endsWith('.webp') && !/strike-(name|digits|grade|notes)|-a\.webp/.test(p)), skins = () => s.asked.filter(p => /strike-notes/.test(p) && p.endsWith('.webp')), grades = () => s.asked.filter(p => /strike-grade-/.test(p)), small = () => s.asked.filter(p => /-a\.webp/.test(p)); assert.deepEqual([(await s.diag()).loaded, art().length, small().length], [false, 0, 1], '沒到七成：只載身上那一張小圖'); assert.equal((await s.diag()).aura.swirl, 0, '25%：只有腳下');
    s.power({ n: 79, full: 80 }); await s.until('備好', async () => (await s.diag()).prepared); assert.equal(art().length, 1, '一次只載一張星雲'); assert.deepEqual(grades(), [], '還沒滿：等級字的圖還不用載'); const look = await s.evaluate(() => { const strike = window.__strike; return strike.diagnostics().bytes.notes; }); assert.ok(look > 0 && skins()[0] === '/ro/client/sky/strike-notes.webp' && skins().length <= 2, `七成就把抽到的那一種外觀備好 ${skins()}`); await s.until('繞身完整', async () => (await s.diag()).aura.swirl > 0.95); { const d = await s.diag(); assert.equal(d.aura.name, d.nebula, '身上的就是要劈開的那一張'); assert.equal(art()[0], `/ro/client/sky/strike-${d.nebula}.webp`); } const seen = () => s.evaluate(() => new Promise(r => { window.__probe = r; })); const [calm] = await seen(); s.power({ n: 80, full: 80 }); await s.ready(); const ui = await s.ui(); await s.drag(undefined, undefined, { hold: true }); await wait(400); assert.equal((await s.diag()).mode, 'draw'); await s.until('停在負片', async () => (await s.diag()).ready.full); const [, inNeg] = await seen(); assert.ok(calm > 0.005 && inNeg > 0.7, `負片裡身上的星雲是疊上去的：佔畫面 ${calm.toFixed(3)}、還剩幾成亮 ${inNeg.toFixed(2)}`); assert.equal(s.sent.length, 0, '手指沒放＝不送');
    { const [asked, rects] = await s.evaluate(() => new Promise(ok => { const E = window.__env, { heroDraw } = E, from = window.__asked, P = Element.prototype, rect = P.getBoundingClientRect; let n = 0, m = 0; P.getBoundingClientRect = function () { if (this === window.__rbl.Renderer.canvas && new Error().stack.includes('odin-strike-stage')) m++; return rect.call(this); }; E.heroDraw = (g, part) => { if (part === 'mask' && ++n === 10) { E.heroDraw = heroDraw; P.getBoundingClientRect = rect; ok([window.__asked - from, m]); } return heroDraw(g, part); }; })); assert.ok(rects <= 4, `每格要的寬高不必每格量版面（一秒保險一次）：十格量了 ${rects} 次`); assert.ok(asked <= 1, `負片每格都要知道場景的深度幾位元：記著的直接答，十格真的去問瀏覽器 ${asked} 次（問一次就要停下來等，odin-gfx.mjs trackGlState）`); }
    { const sets = new Set(grades().map(p => p.match(/strike-grade-(.+)-(perfect|great|good|miss)\.webp$/)[1])), { look } = await s.evaluate(() => window.__strike.style()); assert.deepEqual([grades().length, sets.size, skins().length, [...sets][0].startsWith('ink-')], [4, 1, look === 'ink' ? 2 : 1, look === 'ink'], `等級字、外觀的圖：只載抽到的那一套（${look}：${[...sets]}、${skins()}）`); } await s.page.mouse.up(); await s.until('送出指令', () => s.sent.length === 1);
    const { action, commandId, viewerToken, tempo, ...rest } = s.sent[0]; assert.deepEqual([action, tempo, rest], ['odin_strike', 'std', {}], '指令只有這幾欄（persistent_agent_commands.json 不收多的）'); assert.match(commandId, /^[0-9a-f-]{36}$/); assert.equal(viewerToken, s.posts.at(-1).viewerToken, '和 odin_eye 同一個 token');
    s.confirm(s.sent[0], ids.slice(0, 20), [ids[20]]); s.power({ n: 0, full: 80 }); await s.until('定格', async () => (await s.diag()).frozen); assert.deepEqual((await s.ui()).filter(Boolean).map(v => v[0]), ['hidden', 'hidden', 'hidden'], '介面一起被切：先收起來'); const frames = await s.evaluate(() => window.__frames); await wait(400); assert.equal(await s.evaluate(() => window.__frames), frames, '定格時不畫場景');
    s.dead(ids.slice(0, 20)); await s.until('扣住', async () => (await s.diag()).held === 20); assert.deepEqual([...new Set(await s.mobs(ids))], ['alive'], '死亡先到：一隻都還沒倒'); await s.evaluate(ids => { const E = window.__rbl.EntityManager, log = window.__log = []; let last = performance.now(); const tick = () => { const t = performance.now(); log.push([odinStrike.diagnostics().held, ids.filter(id => { const e = E.get(id); return !e || e.action === e.ACTION.DIE || e.remove_tick; }).length, t - last]); last = t; if (log.length < 4000) requestAnimationFrame(tick); }; tick(); }, ids.slice(0, 20)); // eslint-disable-line no-undef
    await s.until('合上', async () => !(await s.diag()).frozen); assert.deepEqual(await s.ui(), ui, '合上那一刻介面一模一樣');
    await s.until('小數字跳完', async () => (await s.diag()).held === 0); const log = await s.evaluate(() => window.__log), steps = [...new Set(log.map(([h]) => h))]; /* 一格超過 80 毫秒（機器很忙）：最後幾十個數字落在同一格，看不出先後 */ const drop = log.findIndex(([h]) => h < 20), slowest = Math.max(...log.slice(Math.max(0, drop - 1), drop + 6).map(r => r[2])); assert.ok(steps.every((h, i) => !i || h < steps[i - 1]) && (steps.length >= 3 || slowest > 80), `一隻一隻倒，不是一起倒：${steps}（最慢一格 ${Math.round(slowest)} 毫秒）`); assert.ok(log.every(([h, down]) => h + down === 20), '扣著的＋倒下的＝全部，一隻不少');
    assert.deepEqual([...new Set(await s.mobs(ids.slice(0, 20)))], ['dying']); assert.deepEqual(await s.mobs([ids[20]]), ['alive'], '王怪免疫：不倒'); await s.done(); const rows = await s.evaluate(() => JSON.parse(localStorage.getItem('odin.hunt.diary') ?? '[]').filter(r => r.kind === 'strike')), notes = rows.map(r => r.snd); assert.equal(notes.length, 1, '真機日記：一刀一筆'); assert.match(notes[0], /^play:std-word (?:(?:step2?|count|lub|perfect|great|good|miss):\S+ )*draw:0\/1-missx1 .*seal:0\/1-missx1/, '演哪一版、有沒有名稱；每一聲的結果（測試環境沒有音檔＝miss；前面可以有小跳與鼓）'); assert.match(rows[0].tap, /^ring-(disc|iris|ring)-(slow|mid|fast)-(word|ink)-(forge|ink|rift):(miss(-?\d+)? )*(perfect|great|good)-?\d+$/, `抓節奏：玩法、樣式、速度、字、外觀、每一下差幾毫秒 ${rows[0].tap}`); const d = await s.diag(); assert.deepEqual([d.power, d.held, d.cast, d.ready.level], [{ n: 0, full: 80 }, 0, null, 0]); s.power({ n: 20, full: 80 }); await s.until('落下後這招打倒的算進下一次', async () => (await s.diag()).power.n === 20); s.power({ n: 60, full: 80 }); await s.until('下一刀換一張星雲', async () => art().length === 2); assert.notEqual(art()[0], art()[1]); assert.deepEqual(s.errors, []); assert.deepEqual((await s.evaluate(() => window.__csp)).filter(v => v.includes('strike')), [], '正式機的 CSP 底下沒有東西被擋');
    const turned = s.evaluate(() => new Promise(ok => { const R = window.__rbl.Renderer, V = window.__env.view, { width } = R; V(); const tick = () => { if (R.width === width) { requestAnimationFrame(tick); return; } const v = V(), r = R.canvas.getBoundingClientRect(); ok([v.w - r.width, v.h - r.height, r.width > r.height]); }; tick(); })); await s.page.setViewportSize({ width: 568, height: 320 }); assert.deepEqual(await turned, [0, 0, true], '手機轉橫：舞台換大小的那一格，斷界用的寬高就跟上');
  } finally { await s.bye(); }
});

test('同一頁連著試：手勢、收起來、伺服器拒絕、沉浸模式的鏡頭', { timeout: 300000 }, async t => {
  const s = await open({ strike: { n: 80, full: 80 } });
  try {
    await s.full();
    await t.test('打得到幾隻：身邊 14 格內、畫面裡、自己可打的一般怪；太遠的、王、別人先打的不算（R32；伺服器的名單 Native odin_strike.cpp odin_strike_aim）', async () => {
      const prey = async () => (await s.diag()).ready.prey, near = s.herd(11), far = s.herd(3, 5100, { x: 215, y: 200 }), boss = s.herd(4, 5200, { cls: BOSS, y: 199 }), theirs = s.herd(4, 5300, { y: 201 });
      s.send({ e: 'in', id: 700, kd: 'pc', cls: 0, x: 203, y: 203, dir: 0, st: 0, spd: 150, opt: 0, lv: 50, look: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], src: 'sight', nm: 'Other' }, ...theirs.map(id => ({ e: 'act', s: 700, t: id, amo: 400, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty: 0 })));
      await s.until('數到 11 隻', async () => (await prey()) === 11); await wait(1200); const d = await s.diag(); assert.deepEqual([d.ready.prey, d.ready.crowd, d.ready.beat, d.armed, d.ready.r], [11, false, 'off', false, 0], '不夠 12 隻：不跳、不能出招'); assert.equal(await s.evaluate(() => document.querySelectorAll('.combat-window button [class*="strike"]').length), 0, '按鈕上不加東西（R41-A）'); await s.drag(); await wait(200); assert.equal(s.sent.length, 0);
      const one = s.herd(1, 5400, { x: 204, y: 198 }); await s.ready(); assert.equal(await prey(), 12, '第 12 隻：可以斬了'); await s.until('開始數', async () => (await s.diag()).ready.beat === 'beat'); s.send(...[near, far, boss, theirs, one, [700]].flat().map(id => ({ e: 'out', id, why: 0 }))); await s.until('怪走光：不再跳', async () => { const r = (await s.diag()).ready; return r.beat === 'off' && !r.open; });
    });
    await t.test('省的剪影：主角的圖記好、還沒畫的時候就知道外框，剛好包住畫出來的樣子（odin-strike-stage.mjs extent；等出招時每格照這個大小開圖，少一點就會切到人）', async () => {
      const r = await s.evaluate(async () => {
        const { default: SR } = await import('/vendor/rbl/Renderer/SpriteRenderer.js'), { default: SB } = await import('/vendor/rbl/Renderer/SpriteBatch.js'), { record } = SB, E = window.__env, e = window.__rbl.Session.Entity, gl = window.__rbl.Renderer.gl, W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, k = W / E.view().w, own = Object.getOwnPropertyDescriptor(e, 'renderEntity'), texture = () => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); return t; }, white = texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255])); for (const n of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, n, gl.NEAREST); const page = texture(), fb = gl.createFramebuffer(); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H); gl.bindTexture(gl.TEXTURE_2D, null);
        const run = sprites => { e.renderEntity = () => { SR.position.set(e.position); SR.zIndex = 150; for (const [x, y, w, h, angle] of sprites) { SR.offset[0] = x; SR.offset[1] = y; SR.size[0] = w; SR.size[1] = h; SR.angle = angle; SR.color.set([1, 1, 1, 1]); Object.assign(SR.image, { texture: white, palette: null, frame: null, spr: null }); SR.sprite = { type: 1, width: w, height: h }; SR.render(false); } }; let box = null; const was = gl.getParameter(gl.FRAMEBUFFER_BINDING);
          E.heroDraw(gl, 'hero', b => { box = b; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, page, 0); gl.viewport(0, 0, W, H); gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); });
          const px = new Uint8Array(W * H * 4), seen = [Infinity, Infinity, -Infinity, -Infinity]; gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, was); for (let i = 0; i < px.length; i += 4) if (px[i]) { const x = i / 4 % W, y = H - 1 - Math.floor(i / 4 / W); seen[0] = Math.min(seen[0], x); seen[1] = Math.min(seen[1], y); seen[2] = Math.max(seen[2], x + 1); seen[3] = Math.max(seen[3], y + 1); } return { box: box?.map((v, i) => Math.min(i % 2 ? H : W, Math.max(0, v * k))), seen }; };
        try { return { two: run([[12, -60, 50, 90, 0], [-30, -30, -60, 20, 0]]), turned: run([[4, -50, 60, 20, 30]]), back: SB.record === record }; } finally { if (own) Object.defineProperty(e, 'renderEntity', own); else delete e.renderEntity; gl.deleteTexture(white); gl.deleteTexture(page); gl.deleteFramebuffer(fb); }
      });
      const gaps = ({ box, seen }) => [seen[0] - box[0], seen[1] - box[1], box[2] - seen[2], box[3] - seen[3]]; assert.ok(r.two.seen[2] - r.two.seen[0] > 20, JSON.stringify(r)); for (const g of gaps(r.two)) assert.ok(Math.abs(g) <= 1, `沒轉的圖：四邊差不到一點 ${gaps(r.two)}`); const wide = r.turned.box[2] - r.turned.box[0]; for (const g of gaps(r.turned)) assert.ok(g >= -1 && g < 0.3 * wide, `轉過的圖：一定包得住，最多寬鬆三成 ${gaps(r.turned)}／${wide}`); assert.equal(r.back, true, '量完還原原廠的函式'); assert.deepEqual(s.errors, []);
    });
    await t.test('手勢：還不能斬時完全照舊（拖＝轉鏡頭，連拖三次都轉得動）；可以斬了＝抓節奏優先——按偏了那根手指怎麼拖都不出招、不轉鏡頭、不送指令，頭上跳 MISS；兩種之間不互相誤觸（R40-2、沉浸八條之四）', async () => {
      await s.evaluate(() => { odinRblStage.glassClaims = () => false; }); // 天氣剛好讓玻璃有水或霧時，拖曳是擦玻璃 // eslint-disable-line no-undef
      const angle = () => s.evaluate(() => window.__rbl.Camera.angleFinal[1]), picks = () => s.evaluate(() => getComputedStyle(document.querySelector('.combat-window #log')).userSelect); let turned = await angle(); for (let k = 1; k <= 3; k++) { const was = turned; await s.drag([70, 420], [245, 420], { slow: 30 }); await wait(200); turned = await angle(); assert.notEqual(turned, was, `沒有怪＝不能斬：拖曳照舊轉鏡頭（第 ${k} 次；滑鼠拖曳不能選到戰況的字，不然第二次起就轉不動）`); } assert.equal(await s.evaluate(() => String(getSelection())), ''); assert.equal((await s.diag()).mode, 'idle'); assert.equal(await picks(), 'none', '全螢幕：戰況不選字'); assert.equal(await s.evaluate(() => { const c = document.documentElement.classList; c.remove('odin-fs'); const v = getComputedStyle(document.querySelector('.combat-window #log')).userSelect; c.add('odin-fs'); return v; }), 'none', '不是全螢幕：也不選字（使用者 12/26：整個遊戲長按不反白）');
      await s.evaluate(() => { const i = document.createElement('input'); i.id = 'typing'; i.value = '打字中'; i.style.cssText = 'position:fixed;left:0;top:0;width:40px;z-index:99'; document.body.append(i); i.focus(); i.setSelectionRange(1, 2); });
      s.herd(20); await s.ready(); assert.equal(await picks(), 'none', '可以斬了：拖曳不選字（選到字之後，下一刀會被瀏覽器當成拖走那段字而取消）'); await s.page.keyboard.type('X'); assert.equal(await s.evaluate(() => { const i = document.getElementById('typing'), v = i.value; i.remove(); return v; }), '打X中', '正在打字的地方不受影響');
      await s.evaluate(() => { window.__pops = []; new MutationObserver(list => { for (const m of list) for (const e of m.addedNodes) if (e.className === 'odin-strike-pop') window.__pops.push(e.firstElementChild.alt || e.textContent); }).observe(document.body, { childList: true, subtree: true }); });
      await s.page.mouse.move(70, 420); assert.equal(await s.beat(-1500, -800), 'now'); await s.page.mouse.down(); for (let i = 1; i <= 10; i++) await s.page.mouse.move(70 + i * 17, 420 - i * 12); await s.until('跳 MISS', async () => /MISS|再來/.test((await s.evaluate(() => window.__pops)).at(-1))); assert.deepEqual([(await s.diag()).mode, (await s.diag()).armed, await angle()], ['idle', true, turned], '按偏：這根手指不算'); await s.page.mouse.up(); await wait(200); assert.equal(s.sent.length, 0);
      await s.drag([70, 420], [245, 420], { hold: true, slow: 30 }); await wait(200); assert.equal((await s.diag()).mode, 'draw'); assert.equal(await angle(), turned, '可以斬了：鏡頭不動'); await s.page.mouse.move(80, 420); await s.page.mouse.move(88, 420); await s.page.keyboard.press('Escape'); await s.evaluate(() => window.dispatchEvent(new Event('blur'))); await s.page.mouse.up(); await s.until('切走＝收掉', async () => (await s.diag()).mode === 'idle'); await wait(200); assert.equal(s.sent.length, 0, '切走＝取消，不送');
      await s.ready(); await s.page.locator('.odin-fs-fold').click(); assert.equal(await s.evaluate(() => document.querySelector('.odin-fs-bar').classList.contains('is-folded')), true, '圈在縮的時候按鈕照樣按得到'); await s.page.locator('.odin-fs-fold').click(); assert.deepEqual(s.errors, []);
    });
    await t.test('該收起來就收起來：空拍機、城鎮搖桿、補給中、視窗蓋住——不跳、不能出招；好了自己回來（R40-2）', async () => {
      const gone = async name => { await s.until(`${name}：收起來`, async () => { const r = (await s.diag()).ready; return !r.open && r.beat === 'off'; }); await s.drag(); await wait(200); assert.equal(s.sent.length, 0, `${name}：不能出招`); };
      const cases = {
        空拍機: [() => s.evaluate(() => { window.__d = odinRblStage.drone; odinRblStage.drone = () => ({}); }), () => s.evaluate(() => { odinRblStage.drone = window.__d; })], // eslint-disable-line no-undef
        城鎮搖桿: [() => s.delta({ explore: { allowed: true, dir: null, near: [] } }), () => s.delta({ explore: { allowed: false, dir: null, near: [] } })],
        補給中: [() => s.delta({ phase: 'SUPPLY', running: true }), () => s.delta({ phase: 'AUTO_FARM', running: true })],
        視窗蓋住: [() => s.evaluate(() => { const e = document.createElement('div'); e.id = 'over'; e.style.cssText = 'position:fixed;inset:20% 0 0;z-index:60;background:#222'; document.body.append(e); }), () => s.evaluate(() => document.getElementById('over').remove())],
      };
      for (const [name, [on, off]] of Object.entries(cases)) { await s.ready(); await on(); await gone(name); const { aura } = await s.diag(); assert.deepEqual([aura.seen, aura.swirl > 0.9], [true, true], `${name}：身上的星雲照樣在（使用者：在城裡踩著也可以）`); await off(); } await s.ready(); assert.deepEqual(s.errors, []);
    });
    await t.test('伺服器拒絕（怪不到 8 隻、神力不足）與指令沒被受理：畫面收回、不演傷害、介面還原、神力還在，只說白話、沒有英文代碼（R40-5）', async () => {
      const ui = await s.ui(), notice = () => s.evaluate(() => document.querySelector('#automationNotice').textContent), want = { ODIN_STRIKE_NO_TARGET: '附近的怪物不夠多', ODIN_STRIKE_NOT_READY: '神力還沒滿', NOT_A_KNOWN_CODE: null };
      for (const [how, code] of [['push', 'ODIN_STRIKE_NO_TARGET'], ['push', 'ODIN_STRIKE_NOT_READY'], ['post', 'ODIN_STRIKE_NOT_READY'], ['push', 'NOT_A_KNOWN_CODE']]) {
        await s.evaluate(() => { document.querySelector('#automationNotice').textContent = ''; }); if (how === 'post') s.refuse(() => ({ status: 409, body: { error: code, code, admission: 'refused' } })); await s.ready(); const n = s.sent.length; await s.drag(); await s.until('送出', () => s.sent.length > n); if (how === 'push') { await wait(200); s.reject(s.sent.at(-1), code); } s.refuse(null);
        await s.until('收回', async () => { const d = await s.diag(); return d.mode === 'idle' && !d.frozen; }); const text = await notice(); assert.ok(text.length > 3 && !/[A-Za-z]/.test(text), `${code}：「${text}」`); if (want[code]) assert.ok(text.includes(want[code]), text); const d = await s.diag(); assert.deepEqual([d.numbers.most, d.held, d.cast, d.power.n], [0, 0, null, 80]); assert.deepEqual(await s.ui(), ui);
      }
      await s.ready(); assert.deepEqual(s.errors, [], '收回之後可以再出招');
    });
    await t.test('腳下有星雲時不畫主角的圓影（原廠那張小圖面向鏡頭，鏡頭低會被地面切出一條直邊，正式機 12/23）、別人的照畫、畫完還原；負片那一格先留深度才畫人，遮罩裡誰的影子都不畫', async () => {
      await s.ready(); await s.until('星雲在', async () => (await s.diag()).aura.solid > 0.9);
      const watch = own => s.evaluate(own => new Promise(done => { // 記下每一格畫人的順序、當下有沒有影子，直到看過一格有環或負片的、一格都沒有的
        const { EntityManager: M, Session: { Entity: me }, Renderer: { gl } } = window.__rbl, { cull, render } = M, blit = gl.blitFramebuffer, frames = [], spied = []; let log = null; if (own !== null) me.hideShadow = own;
        M.forEach(e => { const draw = e.renderEntity, who = e === me ? '主角' : '別人'; spied.push([e, draw]); e.renderEntity = function () { log?.push(who + (this.hideShadow ? '' : '＋影')); return draw.call(this); }; });
        gl.blitFramebuffer = function (...a) { if (a[8] === gl.DEPTH_BUFFER_BIT) log?.push('深度'); return blit.apply(gl, a); }; M.cull = function () { frames.push(log = []); return cull.call(this); }; M.render = function (...a) { const r = render.apply(this, a); if (!a[4]) log.push('｜'); return r; };
        const tick = () => { const all = frames.slice(0, -1), neg = all.filter(f => f.indexOf('｜') < f.length - 1), calm = all.filter(f => f.at(-1) === '｜'); if ((!neg.length || !calm.length) && frames.length < 3000) { requestAnimationFrame(tick); return; } for (const [e, draw] of spied) e.renderEntity = draw; /* 這個函式是每個角色自己身上的，不能 delete */ delete gl.blitFramebuffer; M.cull = cull; M.render = render; const kept = [Object.hasOwn(me, 'hideShadow'), me.hideShadow]; delete me.hideShadow; done({ neg: neg[0], calm: calm[0], kept }); }; tick();
      }), own), kinds = list => [...new Set(list)].sort();
      const both = async own => { s.power({ n: 64, full: 80 }); await s.until('神力沒滿：沒有環', async () => (await s.diag()).ready.level < 1); const seen = watch(own); await wait(900); s.power({ n: 80, full: 80 }); return seen; };
      const r = await both(null), at = r.neg.indexOf('｜'); assert.deepEqual(kinds(r.calm), ['主角', '別人＋影', '｜'], `平常：只有主角不畫影子，也不留深度 ${r.calm}`); assert.equal(r.neg[0], '深度', `負片：還沒畫任何人就先留深度 ${r.neg}`); assert.deepEqual(kinds(r.neg.slice(0, at)), ['主角', '別人＋影', '深度']); assert.deepEqual(kinds(r.neg.slice(at + 1)), ['主角', '別人'], '遮罩裡誰的影子都不畫'); assert.deepEqual(r.kept, [false, false], '畫完還原：照大家的');
      assert.deepEqual((await both(false)).kept, [true, false], '自己設過「要畫」：還是要畫'); assert.deepEqual((await both(true)).kept, [true, true], '自己設過「不畫」：不動它');
      // 四種手勢沒有負片：等轉盤真的出現才開始看（上一輪的收圈正在收掉的那幾格還有負片），看完先還原再判定
      const level = async n => { s.power({ n, full: 80 }); await s.until(`神力 ${n}`, async () => ((await s.diag()).ready.level < 1) === (n < 80)); }; await s.evaluate(() => { Object.assign(window.__strike.style(), { gesture: 'spin', look: 'forge' }); }); await level(64); await level(80); await s.until('轉盤出現', () => s.evaluate(() => window.__strike.gesture.scene(performance.now())?.live === true)); await s.until('神力跨格的那一下心跳過了', async () => (await s.diag()).ready.beat === 'off'); /* 心跳是負片，本來就要畫前面的怪；電腦快的時候會疊在轉盤剛出現那幾格 */ const seen = watch(null); await wait(600); await level(64); const g = await seen; await s.evaluate(() => { window.__strike.style().gesture = 'ring'; }); await level(80); assert.deepEqual(kinds(g.neg.slice(g.neg.indexOf('｜') + 1)), ['主角'], `轉盤：遮罩只畫主角，不把怪再畫一次 ${g.neg}`);
    });
    await t.test('斷界自己的分級問得到畫質平衡器：第 1 級以內＝不吃力、可以回來；第 2 級以上＝還在吃力（使用者：畫質一定要回到選的等級）', async () => {
      await s.ready();
      const r = await s.evaluate(() => { const own = Object.getOwnPropertyDescriptor(window.__balance, 'level'); try { return [0, 1, 2, 3, 4].map(n => { Object.defineProperty(window.__balance, 'level', { configurable: true, get: () => n }); return window.__env.rested(); }); } finally { Object.defineProperty(window.__balance, 'level', own); } });
      assert.deepEqual(r, [true, true, false, false, false]);
    });
    await t.test('身上的星雲自己出錯：接住、連錯三次就不再畫；畫面照跑、照樣打拍子、照樣可以斬（R48 demo 穩定優先）', async () => {
      await s.ready(); await s.until('星雲在', async () => (await s.diag()).aura.seen); const frames = () => s.evaluate(() => window.__frames), n = await frames(); await s.evaluate(() => { const { gl } = window.__rbl.Renderer; window.__sick = 0; gl.uniform1fv = () => { window.__sick++; throw new Error('壞了'); }; }); // 只有腳下那片的地面高低用到這一支
      await s.until('畫面照跑', async () => (await frames()) > n + 30); const bad = await s.evaluate(() => { delete window.__rbl.Renderer.gl.uniform1fv; return window.__sick; }); assert.equal(bad, 3, '連錯三次就不再畫'); await s.until('照樣打拍子', async () => (await s.diag()).ready.dt !== null, 20000); const k = s.sent.length; await s.ready(); await s.drag(); await s.until('照樣斬得出去', () => s.sent.length > k); s.reject(s.sent.at(-1), 'ODIN_STRIKE_NO_TARGET'); await s.until('收回', async () => { const d = await s.diag(); return d.mode === 'idle' && !d.frozen; }); assert.deepEqual(s.errors, []);
    });
    await t.test('沉浸模式：手指按下鏡頭慢慢停住、整刀不換鏡，演完從同一個地方接著走；可以斬了就不離場、不分格、沒有小視窗（R40-3）', async () => {
      const cam = () => s.evaluate(() => { const C = window.__rbl.Camera; return [C.angle[0], C.angle[1], C.zoom]; }); await s.page.locator('.odin-fs-immersive').click(); await s.until('導演接手', () => s.evaluate(() => odinRblStage.diagnostics().immersive.on)); await s.ready(); // eslint-disable-line no-undef
      await s.evaluate(() => { const C = window.__rbl.Camera, log = window.__cam = [], tick = () => { const d = odinRblStage.diagnostics().immersive, k = odinStrike.diagnostics(); log.push({ t: performance.now(), at: [C.angle[0], C.angle[1], C.zoom], cuts: d.cuts, away: d.departing || d.comic !== null || d.pip || d.pipShown, mode: k.mode, beat: k.beat }); window.__camOn = requestAnimationFrame(tick); }; tick(); }); // eslint-disable-line no-undef
      const n = s.sent.length; await s.drag(undefined, undefined, { hold: true }); await wait(1000); const held = await cam(); await wait(400); assert.deepEqual(await cam(), held, '按著：鏡頭停住'); await s.page.mouse.up(); await s.until('送出', () => s.sent.length > n); const ids = Array.from({ length: 20 }, (_, i) => 5000 + i); s.confirm(s.sent.at(-1), ids); s.power({ n: 0, full: 80 }); await s.until('定格', async () => (await s.diag()).frozen); s.dead(ids);
      await s.until('合上', async () => !(await s.diag()).frozen); assert.deepEqual(await cam(), held, '合上那一刻鏡頭還在原地：活的畫面和定格的那一張對得上'); await s.done(); await s.until('鏡頭又走了', async () => (await cam()).some((v, i) => Math.abs(v - held[i]) > 1e-3)); const log = await s.evaluate(() => { cancelAnimationFrame(window.__camOn); return window.__cam; });
      const from = log.findIndex(r => r.mode === 'draw'), end = log.findIndex((r, i) => i > from && r.mode === 'idle'); assert.ok(from > 0 && end > from); assert.ok(log.slice(from - 1, end).every(r => r.cuts === log[from].cuts), '從按下前一格到總傷害、癒合演完：一鏡都不換'); /* 每一格都比；end 那一格已經演完，按住沒換的鏡頭可以在這時換（機器忙時兩件事落在同一格） */ assert.ok(log.slice(log.findIndex(r => r.beat === 'roll' || r.beat === 'sum'), end).every(r => r.at.every((v, k) => v === held[k])), '數字、總傷害、斷痕都貼在畫面上：鏡頭不動'); assert.ok(log.slice(0, end).every(r => !r.away), '可以斬了到演完：主角一直在主畫面，沒有離場、分格、小視窗');
      for (let i = end; i < log.length && log[i].cuts === log[from].cuts; i++) { const d = log[i].at.map((v, k) => Math.abs(v - log[i - 1].at[k])); assert.ok(d[0] < 3 && Math.min(d[1], 360 - d[1]) < 3 && d[2] < held[2] * 0.05, `接回去沒有跳：${d}`); }
    });
    assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('四種節奏手勢在真的頁面上：第一次先示範、MISS 之後同一個位置再來、命中馬上出招而且伺服器只收到一次指令；第二根手指落下＝取消、轉鏡頭；沉浸裡從按下到收掉導演一鏡都不換', { timeout: 300000 }, async () => {
  const s = await open({ strike: { n: 10, full: 80 } });
  try {
    await s.evaluate(() => localStorage.setItem('roOdinStrikeShown', '["slide","back","spin-hold","hold"]')); await s.full(); let from = 6000; const where = () => s.evaluate(() => { const c = window.__strike.gesture.scene(performance.now()); return c && JSON.stringify(c.lay.ids ?? c.lay.track ?? c.kind); });
    const crowd = () => { from += 100; s.herd(7, from, { y: 204 }); s.herd(7, from + 10, { y: 192 }); s.herd(6, from + 20, { x: 189, y: 198 }); }; // 上、下、左各一群：連點要三隻彼此隔開的怪
    const draw = async (gesture, look) => { await s.evaluate(v => { window.__style = v; }, { gesture, look }); crowd(); s.power({ n: 80, full: 80 }); await s.until(`${gesture} 出現`, () => s.evaluate(g => { const c = window.__strike.gesture.scene(performance.now()); return c?.live === true && window.__strike.style().gesture === g; }, gesture), 90000); };
    const clear = async () => { s.power({ n: 5, full: 80 }); await s.until('歸零', async () => (await s.diag()).ready.level < 1); s.base(); await s.until('收掉', async () => (await s.diag()).mode === 'idle'); }; // 瞬移：這一刀收掉，不用等演完。神力先歸零，不然一收掉就馬上抽下一組
    for (const [gesture, look, miss, hit, grade] of [['tap', 'forge', { dt: -620 }, { dt: -180 }, 'great'], ['slide', 'ink', { cover: 0.3 }, { cover: 0.62 }, 'good'], ['spin', 'forge', { dt: -800 }, { dt: 400 }, 'perfect'], ['hold', 'ink', { dt: -620 }, { dt: -125 }, 'great']]) {
      if (gesture === 'spin') { await s.page.locator('.odin-fs-immersive').click(); await s.until('導演接手', () => s.evaluate(() => odinRblStage.diagnostics().immersive.on)); } // eslint-disable-line no-undef
      await draw(gesture, look); const spot = await where(), n = s.sent.length, first = await s.evaluate(HAND, miss); assert.deepEqual([first.tap, first.ghost], [[gesture, 'miss', look], gesture === 'tap'], `${gesture}：第一次遇到才示範`); await wait(300); assert.equal(s.sent.length, n, 'MISS 不送指令'); assert.equal((await s.diag()).ready.level, 1, '神力還在');
      if (gesture === 'spin') await s.evaluate(() => { window.__cuts = []; const tick = () => { const d = odinRblStage.diagnostics().immersive; window.__cuts.push([window.__strike.steady(), d.cuts]); window.__cutsOn = requestAnimationFrame(tick); }; tick(); }); // eslint-disable-line no-undef
      const second = await s.evaluate(HAND, hit); assert.deepEqual(second, { tap: [gesture, grade, look], ghost: false }); await s.until('送出指令', () => s.sent.length > n); await s.until('定格', async () => (await s.diag()).frozen); if (gesture !== 'spin' && gesture !== 'hold') assert.equal(await where(), spot, '同一個位置再來'); for (const [x, y] of [[90, 300], [160, 380], [230, 300], [160, 250]]) { await wait(300); await s.page.mouse.click(x, y); } /* 伺服器還沒把神力歸零（這裡一直沒歸零），玩家又點又按 */ await wait(300); assert.equal(s.sent.length, n + 1, `${gesture}：只送一次`); assert.equal(s.sent.at(-1).tempo, 'std');
      if (gesture === 'spin') { const cuts = await s.evaluate(() => { cancelAnimationFrame(window.__cutsOn); return window.__cuts; }); const busy = cuts.filter(v => v[0]).length, bad = cuts.filter((v, i) => i && v[0] && cuts[i - 1][0] && v[1] !== cuts[i - 1][1]); assert.ok(busy > 5 && bad.length === 0, `從按下轉盤到收掉，一鏡都不換：${busy} 格裡換了 ${bad.length} 次`); } // 還沒按的時候照常換鏡
      await clear();
    }
    assert.deepEqual(await s.evaluate(() => JSON.parse(localStorage.getItem('roOdinStrikeShown')).sort((a, b) => (a < b ? -1 : 1))), ['back', 'hold', 'slide', 'spin-hold', 'tap'], '示範過的記在手機裡');
    await draw('spin', 'forge'); await s.until('可以按', () => s.evaluate(() => window.__strike.gesture.scene(performance.now())?.open === true)); const taps = await s.evaluate(() => window.__taps.length), n = s.sent.length, turned = await s.evaluate(async () => { // 兩指：第一根按著轉盤，第二根落下
      const el = document.querySelector('.combat-window #log'), C = window.__rbl.Camera, capture = Element.prototype.setPointerCapture, fire = (type, id, x, y) => (document.elementFromPoint(x, y) ?? el).dispatchEvent(Object.assign(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', button: 0, buttons: 1, clientX: x, clientY: y }), { odinTest: true })), rest = () => new Promise(ok => { requestAnimationFrame(() => ok()); }); Element.prototype.setPointerCapture = () => {}; const was = C.angleFinal[1];
      fire('pointerdown', 71, 90, 300); await rest(); const held = window.__strike.steady(); fire('pointerdown', 72, 230, 380); for (let i = 1; i <= 10; i++) { fire('pointermove', 71, 90 + i * 9, 300); fire('pointermove', 72, 230 + i * 9, 380); await rest(); } fire('pointerup', 72, 320, 380); fire('pointerup', 71, 180, 300); Element.prototype.setPointerCapture = capture; return [held, C.angleFinal[1] !== was]; });
    assert.deepEqual(turned, ['held', true], '單指歸轉盤；兩指＝轉鏡頭'); await wait(2600); assert.deepEqual([await s.evaluate(() => window.__taps.length), s.sent.length], [taps, n], '兩指是取消，不是 MISS，也不出招');
    assert.deepEqual(s.errors, []); assert.deepEqual((await s.evaluate(() => window.__csp)).filter(v => v.includes('strike')), [], '正式機的 CSP 底下沒有東西被擋');
  } finally { await s.bye(); }
});

// 使用者 12/25：電腦關了動畫效果，打很久都沒有負片、沒有招式名稱、手勢全變收圈 → 「整套都顯示，無論系統動畫有沒有關」
for (const [name, viewport, type] of [['桌機滑鼠', { width: 960, height: 600 }, 'mouse'], ['手機', { width: 320, height: 568 }, 'touch']]) test(`系統關了動畫（減少動態）照樣整套演，${name}：收圈有負片、定格、中文招式名稱、傷害數字、中文總傷害；連點、滑條、轉盤、蓄力都玩得到`, { timeout: 240000 }, async () => {
  const s = await open({ strike: { n: 10, full: 80 }, viewport, motion: 'reduce' });
  try {
    await s.evaluate(() => localStorage.setItem('roOdinStrikeShown', '["tap","slide","back","spin-hold","hold"]')); await s.full(); assert.equal(await s.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true, '前提'); let from = 6000;
    for (const gesture of ['ring', 'tap', 'slide', 'spin', 'hold']) {
      await s.evaluate(v => { window.__style = v; }, { gesture, look: 'forge', kind: 'disc', pace: 'slow' }); from += 100; s.herd(7, from, { y: 204 }); s.herd(7, from + 10, { y: 192 }); s.herd(6, from + 20, { x: 189, y: 198 }); s.power({ n: 80, full: 80 }); await s.ready(); await s.until(`真的是 ${gesture}`, async () => (await s.diag()).ready.style.startsWith(gesture)); const n = s.sent.length;
      if (gesture === 'ring') { await s.until('圈在縮、負片張開', async () => (await s.diag()).ready.r > 20); await s.evaluate(() => { const seen = window.__seen = { beats: [], live: 0, total: '' }, tick = () => { const d = odinStrike.diagnostics(); if (d.mode === 'run' && seen.beats.at(-1) !== d.beat) seen.beats.push(d.beat); seen.live = Math.max(seen.live, d.numbers.live); seen.total ||= d.total; requestAnimationFrame(tick); }; tick(); }); await s.drag(); } // eslint-disable-line no-undef
      else assert.notEqual((await s.evaluate(HAND, { type })).tap[1], 'miss');
      await s.until('送出指令', () => s.sent.length > n); await s.until('定格', async () => (await s.diag()).frozen); assert.equal(s.sent.at(-1).tempo, 'std', gesture);
      if (gesture === 'ring') { assert.equal((await s.diag()).words, true, '招式名稱的字圖'); s.confirm(s.sent.at(-1), [from, from + 1]); s.power({ n: 5, full: 80 }); await s.done(); const seen = await s.evaluate(() => window.__seen); for (const beat of ['word', 'cut', 'shatter', 'join', 'roll', 'sum', 'heal']) assert.ok(seen.beats.includes(beat), `${beat}：${seen.beats}`); assert.ok(seen.live > 0 && seen.total.length > 0, `數字 ${seen.live}、總傷害 ${seen.total}`); }
      s.power({ n: 5, full: 80 }); await s.until('歸零', async () => (await s.diag()).ready.level < 1); s.base(); await s.until('收掉', async () => (await s.diag()).mode === 'idle');
    }
    assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('中途出事：換圖、斷線、關眼、切背景、主角倒地——扣住的死亡立刻放出、介面還原，之後的死亡不再扣，沒有打不死的怪（R40-4，每種各一條）', { timeout: 300000 }, async t => {
  const s = await open({ strike: { n: 80, full: 80 } });
  try {
    await s.full(); const ui = await s.ui(); let from = 5000;
    const cases = {
      換圖: () => s.base('prt_fild07'), 瞬移: () => s.base(), 主角倒地: () => s.send({ e: 'out', id: SELF, why: 1 }),
      切背景: () => s.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); }),
      關眼: () => s.evaluate(() => odinDamageView.close()), 斷線: () => s.dropStream(), // eslint-disable-line no-undef
    };
    await t.test('劃到一半飛走、換圖、切背景：光縫收掉、負片下一格就沒有、這時放手不送指令，之後照樣可以出招（正式機 12/22：劃到一半飛走，之後 4 分半都不能出招）', async () => {
      for (const name of ['瞬移', '換圖', '切背景']) {
        s.herd(20, from += 100); s.power({ n: 80, full: 80 }); await s.ready(); const n = s.sent.length; await s.drag(undefined, undefined, { hold: true }); assert.equal((await s.diag()).mode, 'draw', name); await cases[name](); await s.until(`${name}：收掉`, async () => (await s.diag()).mode === 'idle'); assert.equal((await s.diag()).ready.r, 0, `${name}：畫面馬上回到彩色`); s.herd(20, from += 100); await wait(400); await s.page.mouse.up(); await wait(300); assert.equal(s.sent.length, n, `${name}：放手不送`);
        if (name === '換圖') { // 載圖途中從頭到尾都不能出招：玩家在載入畫面上劃，不會送出指令、也不會白白用掉神力
          await s.arrived('prt_fild07'); s.herd(20, from += 100); await s.ready(); const n = s.sent.length;
          await s.evaluate(m => { // 玩家換圖後一看到可以斬就劃：在頁面裡，變成可以之後的第一個拍點就按下去（從外面送滑鼠會慢好幾格）；沒按中就下一圈再按、休息了就先點醒（機器忙時一秒只畫一兩格，會整圈錯過）；log 記到按中為止
            const log = window.__load = [], capture = Element.prototype.setPointerCapture; let k = -1, el = null; Element.prototype.setPointerCapture = () => {}; const fire = (type, i) => el.dispatchEvent(Object.assign(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: 70 + i * 22, clientY: 420 - i * 28 }), { odinTest: true }));
            const tick = () => { const { armed, ready: { dt, resting } } = odinStrike.diagnostics(), here = window.__rbl.MapRenderer.currentMap.startsWith(m); if (k < 0) log.push([armed, odinRblStage.ready(), here]); if (k < 0 && armed && here && (resting || (dt !== null && dt > -480 && dt < 400))) { el = document.elementFromPoint(70, 420); fire('pointerdown', 0); if (odinStrike.diagnostics().ready.beat === 'touch') k = 0; else fire('pointerup', 0); } else if (k >= 0 && k < 8) fire('pointermove', ++k); else if (k === 8) { fire('pointerup', k++); Element.prototype.setPointerCapture = capture; } if (k < 9) requestAnimationFrame(tick); }; // 假的手指沒有真的觸點，瀏覽器不給抓：那幾格先不抓
            tick(); // eslint-disable-line no-undef
          }, MAP); s.base(); s.herd(20, from += 100); await s.until('換圖後一能出招就劃：第一刀就送出去', () => s.sent.length === n + 1);
          const log = await s.evaluate(() => window.__load), off = log.filter(([, ready]) => !ready), first = log.findIndex(([, ready, here]) => ready && here), can = log.findIndex(([armed, , here]) => armed && here); assert.ok(log[0][0] && off.length > 0, `前後都看到了：${log.length} 格、載圖 ${off.length} 格`); assert.equal(off.filter(([armed]) => armed).length, 0, '新圖還沒畫好就能出招'); assert.ok(can - first <= 3, `畫好後隔了 ${can - first} 格才能出招`);
          s.reject(s.sent.at(-1), 'ODIN_STRIKE_NO_TARGET'); await s.until('收回', async () => { const d = await s.diag(); return d.mode === 'idle' && !d.frozen; });
        } if (name === '切背景') await s.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); // eslint-disable-line no-undef
        s.herd(20, from += 100); await s.ready(); const k = s.sent.length; await s.drag(); await s.until(`${name}之後照樣出得了招`, () => s.sent.length > k); s.reject(s.sent.at(-1), 'ODIN_STRIKE_NO_TARGET'); await s.until('收回', async () => { const d = await s.diag(); return d.mode === 'idle' && !d.frozen; });
      }
    });
    for (const [name, act] of Object.entries(cases)) await t.test(name, async () => {
      const ids = s.herd(20, from += 100); s.power({ n: 80, full: 80 }); await s.cast(ids); s.dead(ids.slice(0, 15)); await s.until('扣住', async () => (await s.diag()).held === 15); await s.until('打到的都畫出來了，一隻都還沒倒', async () => !(await s.mobs(ids)).includes('dying')); // 前面幾條的怪還留在原地，加起來超過畫面人數天花板：打到的要補畫（odin-crowd-gate.mjs hit）
      const seen = s.evaluate(ids => { const E = window.__rbl.EntityManager, get = E.get, dead = window.__dead = new Set(), was = ids.map(id => [id, get.call(E, id)]); for (const [id, e] of was) { const remove = e.remove; e.remove = function (...a) { if (a[0] === 1) dead.add(id); return remove.apply(this, a); }; } }, ids); await seen; // Legacy 的 onEntityVanish 對每隻叫 entity.remove(死亡)
      await act(); await s.until('放出', async () => (await s.diag())?.held === 0 && !(await s.diag()).frozen); assert.equal(await s.evaluate(() => window.__dead.size), 15, `${name}：扣住的 15 隻要全部交給 Legacy`); assert.deepEqual(await s.ui().then(v => v.map(x => x?.[1] ?? false)), ui.map(x => x?.[1] ?? false), '介面還回去（沒有留下 visibility）');
      if (name === '主角倒地') { s.dead(ids.slice(15)); await s.until('之後的死亡', () => s.evaluate(() => window.__dead.size === 20)); assert.equal((await s.diag()).held, 0, '這一刀不再扣'); await s.done(); s.herd(20, 9000); s.power({ n: 80, full: 80 }); await wait(800); assert.equal((await s.diag()).ready.prey, 0, '倒在地上：身邊有怪也不能出招'); s.base(); await s.until('重新進場', () => s.evaluate(() => odinRblStage.ready())); } // eslint-disable-line no-undef
      if (name === '換圖') { await s.arrived('prt_fild07'); s.base(); s.herd(20, 9000); s.power({ n: 80, full: 80 }); await s.arrived(); await s.ready(); } // 地圖還在載，怪和神力就到了，之後沒有別的事件：畫好就要可以出招 // eslint-disable-line no-undef
      if (name === '切背景') { await s.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); await wait(200); }
      if (name === '關眼') { const { spin } = (await s.diag()).aura; await wait(500); assert.equal((await s.diag()).aura.spin, spin, '眼睛關了：星雲不畫也不算'); s.eye(false); await wait(2500); await s.full(); }
      assert.equal((await s.diag()).mode, 'idle');
    });
    assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('怪太多、演到一半整批重送同一張圖（REBASE）：動畫照樣演完、怪照樣倒，演完才換場景，換完可以再出招（正式機 12/24：神準之後整個動畫不見）', { timeout: 240000 }, async () => {
  const s = await open({ strike: { n: 80, full: 80 } });
  try {
    await s.full(); const ids = s.herd(20, 5000); await s.cast(ids); const n = s.sent.length;
    await s.evaluate(() => { const M = window.__rbl.MapRenderer, set = M.setMap; window.__sets = []; M.setMap = function (...a) { window.__sets.push(odinStrike.diagnostics().mode); return set.apply(this, a); }; }); // eslint-disable-line no-undef
    s.base(MAP, [200, 200], 'REBASE'); const later = s.herd(20, 7000); s.dead(ids); await wait(600);
    assert.deepEqual([(await s.diag()).mode, (await s.diag()).frozen, await s.evaluate(() => window.__sets)], ['run', true, []], '還在演、場景沒有重進');
    await s.until('怪照樣倒', async () => (await s.mobs(ids)).includes('dying')); assert.deepEqual([(await s.diag()).mode, await s.evaluate(() => window.__sets)], ['run', []], '倒的時候還在演');
    await s.done(); await s.until('補上重送的場景', async () => (await s.evaluate(() => window.__sets.length)) === 1); await s.arrived(); await s.until('新的一批怪都在', async () => !(await s.mobs(later)).includes('dying')); assert.deepEqual(await s.evaluate(ids => ids.filter(id => window.__rbl.EntityManager.get(id)), ids), [], '死掉的沒有留下');
    s.power({ n: 80, full: 80 }); await s.ready(); await s.drag(); await s.until('再出一刀', () => s.sent.length > n); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

export const ROUNDS = 6;
test('真頁面上按跳過：死亡先到就扣到淡完才倒；還沒到就等，通知到齊那一刻總傷害和怪同一格；等的時候整批重送場景也一樣；介面、指令、下一刀都照常（使用者 12/29）', { timeout: 180000 }, async () => {
  const s = await open({ strike: { n: 10, full: 80 } });
  try {
    await s.evaluate(() => localStorage.setItem('roUltimateSeen', '["rift"]')); await s.full(); const ui = await s.ui(), tap = async () => { await s.until('跳過鈕', () => s.evaluate(() => Boolean(document.querySelector('.odin-skip')))); const [x, y, hit] = await s.evaluate(() => { const b = document.querySelector('.odin-skip'), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return [x, y, b.contains(document.elementFromPoint(x, y))]; }); assert.equal(hit, true, '真的按得到'); await s.page.mouse.click(x, y); };
    const first = s.herd(20); s.power({ n: 80, full: 80 }); await s.cast(first); s.dead(first); await s.until('扣住', async () => (await s.diag()).held === 20); await tap(); await s.until('淡完就放', async () => (await s.diag()).held === 0); assert.deepEqual([...new Set(await s.mobs(first))], ['dying']); const total = (await s.diag()).total; assert.ok(total.length > 1, total); await s.done(); assert.deepEqual(await s.ui(), ui, '介面還原');
    const next = s.herd(20, 6000); s.power({ n: 80, full: 80 }); await s.cast(next); await tap(); await wait(900); { const d = await s.diag(); assert.deepEqual([d.mode, d.total, [...new Set(await s.mobs(next))]], ['run', '', ['alive']], '伺服器還沒結算：總傷害不先跳、怪不先倒'); }
    const watch = ids => s.evaluate(ids => { const E = window.__rbl.EntityManager, log = window.__fall = []; const tick = () => { log.push([odinStrike.diagnostics().total.length > 1, ids.filter(id => { const e = E.get(id); return !e || e.action === e.ACTION.DIE || e.remove_tick; }).length]); if (log.length < 2000 && !log.at(-1)[1]) requestAnimationFrame(tick); }; tick(); }, ids), same = async what => { await s.until(what, () => s.evaluate(() => window.__fall.at(-1)[1] > 0)); const log = await s.evaluate(() => window.__fall); assert.deepEqual(log.at(-1), [true, 20], `${what}：倒的那一格總傷害已經在跳，而且全部一起倒`); assert.ok(log.filter(([on]) => on).length <= 2, `${what}：總傷害沒有先跳 ${log.filter(([on]) => on).length}`); }; // eslint-disable-line no-undef
    await watch(next); s.dead(next); await same('通知到齊'); await s.done(); assert.equal((await s.diag()).held, 0);
    const last = s.herd(20, 7000); s.power({ n: 80, full: 80 }); await s.cast(last); await tap(); await watch(last); s.base(MAP, [200, 200], 'REBASE'); s.dead(last); await same('整批重送'); await s.done(); await s.arrived();
    assert.equal(s.sent.length, 3, '按跳過不送指令'); assert.equal(await s.evaluate(() => document.querySelector('.odin-skip')), null); assert.deepEqual(s.errors, []); assert.deepEqual((await s.evaluate(() => window.__csp)).filter(v => v.includes('skip')), []);
  } finally { await s.bye(); }
});
test('連續 6 刀：每一刀演完全部還回去（貼圖、緩衝、程式、監聽器、計時器、聲音…同 test-g211-leak-guard.mjs 的判定）', { timeout: 300000 }, async () => {
  const s = await open({ strike: { n: 10, full: 80 }, leak: true });
  try {
    await s.full(); const rounds = [];
    for (let i = 0; i < ROUNDS; i++) { const ids = s.herd(20, 5000 + i * 100); s.power({ n: 80, full: 80 }); await s.cast(ids); s.dead(ids); await s.done(); await s.until('放掉', async () => !(await s.diag()).loaded); await wait(300); await s.page.requestGC?.(); rounds.push(await s.evaluate(() => window.__leak.snapshot())); }
    const list = leaks(rounds); assert.deepEqual(list.map(l => l.kind), [], describeLeaks(list)); const made = rounds.at(-1).made.tex - rounds.at(-2).made.tex; assert.ok(made > 5 && made < 60, `一刀建 ${made} 張貼圖`); assert.deepEqual(s.sent.map(d => d.tempo), Array(ROUNDS).fill('std'), '每一刀都是完整版'); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});
