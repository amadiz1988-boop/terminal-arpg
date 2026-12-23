// G8L-211 金色波利接進正式頁面（g211-gold-poring prompt.txt R2～R4）。真 Chromium＋真 index.html＋真 app.js＋真舞台（odin-rbl-stage.mjs 原始碼樹）＋真的五支金色波利模組，手機尺寸；
// 假的只有：Native 的推送與指令受理（scripts/lib/odin-sight-browser.mjs）、地圖資料（LOAD_MAP 由測試回答，同 test-g211-odin-strike-page.mjs）、一隻最小的 poring 圖檔（CI 沒有客戶端素材）。
// 期望的出處＝prompt.txt R2～R4 條文與 docs/g211/notify-wire-protocol.md「金色波利」，寫在每一項。規則本身（幾下、怎麼分）在 test-g211-odin-gold.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { paidAfter } from '../ops/ro-stack/dashboard/odin-gold-play.mjs';
import { GOLD_FILES, GOLD_SOUNDS } from '../ops/ro-stack/dashboard/odin-gold-sound.mjs';
import { rblKey } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { closeSharedBrowser, openSightPage } from './lib/odin-sight-browser.mjs';
import { describeLeaks, leakProbe, leaks } from './lib/leak-probe.mjs';

after(closeSharedBrowser);
const SELF = 3, MAP = 'prt_fild08';
// 舞台載進來之前先換掉要素材的兩處：地圖資料＝400×400 可走平地；場景＝一片底色＋畫實體與特效，順序照原廠（MapRenderer.js:312-427）
const PATCH = `import Thread from '/vendor/rbl/Core/Thread.js'; import MapRenderer from '/vendor/rbl/Renderer/MapRenderer.js'; import Altitude from '/vendor/rbl/Renderer/Map/Altitude.js'; import EntityManager from '/vendor/rbl/Renderer/EntityManager.js'; import Entity from '/vendor/rbl/Renderer/Entity/Entity.js';
import Camera from '/vendor/rbl/Renderer/Camera.js'; import PostProcess from '/vendor/rbl/Renderer/Effects/PostProcess.js'; import Damage from '/vendor/rbl/Renderer/Effects/Damage.js'; import Session from '/vendor/rbl/Engine/SessionStorage.js'; import Renderer from '/vendor/rbl/Renderer/Renderer.js';
const flat = new Float32Array(400 * 400 * 5); for (let i = 4; i < flat.length; i += 5) flat[i] = Altitude.TYPE.WALKABLE;
const send = Thread.send, fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
Thread.send = (type, data, callback) => { if (type !== 'LOAD_MAP') return send(type, data, callback); setTimeout(() => { Altitude.init({ width: 400, height: 400, cells: flat }); callback(true); }, 200); return 0; };
MapRenderer.onRender = (tick, gl) => { window.__frames = (window.__frames ?? 0) + 1; PostProcess.prepare(gl); Camera.update(tick); gl.clearColor(0.3, 0.45, 0.2, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); EntityManager.cull(); EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false); Damage.render(gl, Camera.modelView, Camera.projection, fog, tick); PostProcess.render(gl); };
window.__rbl = { EntityManager, Entity, Session, Renderer, Camera, MapRenderer };`;
// 一隻最小的 poring：八個方向 × 五個動作，每格同一張 40×36 的圖（中間是身體、有兩顆眼睛）
const SPR = (() => { const w = 40, h = 36, px = Buffer.alloc(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const r = Math.hypot((x - 19.5) / 19, (y - 18) / 17); px[y * w + x] = r < 1 ? ((x === 13 || x === 26) && y > 14 && y < 20 ? 1 : 2 + Math.floor(r * 3)) : 0; } const head = Buffer.from([0x53, 0x50, 0, 2, 1, 0, 0, 0, w, 0, h, 0]), pal = Buffer.alloc(1024); [[255, 0, 255], [20, 12, 14], [255, 220, 215], [250, 150, 150], [200, 90, 100]].forEach((c, i) => pal.set(c, i * 4)); return Buffer.concat([head, px, pal]); })();
const ACT = (() => { const motion = Buffer.alloc(32 + 4 + 32 + 4); motion.writeUInt32LE(1, 32); motion.writeInt32LE(0, 36); motion.writeInt32LE(-18, 40); motion.writeInt32LE(0, 44); motion.writeUInt32LE(0xffffffff, 52); motion.writeFloatLE(1, 56); motion.writeInt32LE(-1, 68); const one = Buffer.concat([Buffer.from([1, 0, 0, 0]), motion]), head = Buffer.alloc(16); head.write('AC'); head[3] = 2; head.writeUInt16LE(40, 4); return Buffer.concat([head, ...Array(40).fill(one)]); })();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const wait = ms => new Promise(r => setTimeout(r, ms));
// 演出模組裡看得到的東西另外開一個口（只有測試用）：現在同時有幾枚金幣、代幣、玻璃上的；__words：這一格真的畫出來的「＋n」「×n」
const WORD = 'let X = x - w / 2; g.globalAlpha = alpha;', CLEAR = 'g.clearRect(0, 0, W, H);';
const COUNTS = text => { const from = "    clock, live: () => running, bar: () => bar,\n"; for (const part of [from, WORD, CLEAR]) assert.ok(text.includes(part), part); return text.replace(WORD, `(globalThis.__words ??= []).push({ s, x, y, w, px, alpha }); ${WORD}`).replace(CLEAR, `${CLEAR} globalThis.__words = [];`).replace(from, `${from}    __count: (globalThis.__goldCount = () => ({ coins: coins.filter(q => q.on).length, tokens: tokens.filter(q => q.on).length, panes: panes.filter(q => q.on).length, shards: shards.filter(q => q.on).length, note: note?.lines.join('') ?? null, reel: reel?.n ?? null })),\n`); };

// 機器忙時（自動檢查同時跑好幾組）12 下可能超過 8 秒才打完：和倒數無關的案例把打鬥時間拉長；8 秒到了自己爆開在「伺服器不給」最後一段與 test-g211-odin-gold.mjs 驗
const UNHURRIED = text => { assert.ok(text.includes('fightMs: 8000')); return text.replace('fightMs: 8000', 'fightMs: 60000'); };

async function open({ gold, strike, wallet = 12, leak = false, width = 390, height = 760, lost = 0, missing = 0, unhurried = false } = {}) {
  const s = await openSightPage({ viewport: { width, height }, transformAsset: (p, text) => (p === '/odin-rbl-bundle/odin-rbl-stage.js' ? "throw new Error('test: 用原始碼樹');" : p === '/odin-rbl-stage.mjs' ? `import '/__patch.mjs';\n${text}` : p === '/odin-gold-show.mjs' ? COUNTS(text) : p === '/odin-gold-play.mjs' && unhurried ? UNHURRIED(text) : text) });
  const { page } = s, asked = [], sent = []; let ss = 0, seq = 0, answer = null, bag = wallet, missed = 0;
  if (leak) await page.addInitScript(leakProbe);
  page.on('request', r => { const p = new URL(r.url()).pathname; if (/odin-gold/.test(p)) asked.push(p); });
  await page.route('**/__patch.mjs', route => route.fulfill({ contentType: 'text/javascript', body: PATCH }));
  await page.route('**/ro/client/**', route => { const p = new URL(route.request().url()).pathname; if (p === '/ro/client/rbl/scope.json') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ scope: { maps: [MAP, 'prt_fild07'] }, tables: {} }) }); if (/poring\.spr$/.test(p) && missed < missing) { missed++; return route.fulfill({ status: 503, body: '' }); } if (/poring\.(spr|act)$/.test(p)) return route.fulfill({ contentType: 'application/octet-stream', body: p.endsWith('spr') ? SPR : ACT }); return route.fulfill({ status: 404, body: '' }); });
  await page.route('**/ro/data/map-info/**', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ monsters: [{ id: 1002, isBoss: false }], bossMonsters: [] }) }));
  await page.route('**/api/gacha/assets/**', route => route.fulfill({ contentType: 'image/png', body: PNG }));
  await page.route('**/ownership/commands', route => {
    const data = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {}; if (data.action !== 'odin_gold') return route.fallback();
    sent.push(data); if (sent.length <= lost) return route.abort(); const no = answer?.(data); return route.fulfill({ status: no?.status ?? 202, contentType: 'application/json', body: JSON.stringify(no?.body ?? { command: { commandId: data.commandId, charId: 9, seq: ++seq, action: 'odin_gold', status: 'QUEUED' } }) });
  });
  const beat = setInterval(() => s.raw('heartbeat', JSON.stringify({ timestamp: Date.now() })), 8000);
  const diag = () => s.evaluate(() => odinGold?.diagnostics() ?? null), poll = s.until; // eslint-disable-line no-undef
  const until = (name, fn, ms = 40000) => poll(name, fn, ms).catch(async error => { throw new Error(`${error.message}：${JSON.stringify(await diag().catch(() => null))}`); });
  const say = (data, status, extra = {}) => s.raw('command', JSON.stringify({ characterId: 9, command: { commandId: data.commandId, charId: 9, seq: ++seq, action: 'odin_gold', status, reasonCode: null, ...extra } }));
  let id = 70;
  const t = Object.assign(s, { asked, sent, diag, until, refuse: fn => { answer = fn; }, bag: () => bag, missed: () => missed, push: f => s.delta({ gold: f }), wallet(n) { bag = n; s.delta({ wallet: n }); },
    base(map = MAP, at = [200, 200]) { ss = 0; s.sight({ k: 'base', ss: 0, why: 'MAP', map, self: { id: SELF, kd: 'pc', cls: 0, x: at[0], y: at[1], dir: 4, st: 0, spd: 150, opt: 0, lv: 50, look: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0], src: 'sight' } }); },
    send: (...ev) => s.ev(++ss, ...ev.map(e => ({ at: Date.now(), ...e }))),
    herd(n) { const ids = Array.from({ length: n }, (_, i) => 5000 + i); t.send(...ids.map((i, k) => ({ e: 'in', id: i, kd: 'mob', cls: 1002, x: 197 + k % 7, y: 196 + Math.floor(k / 7), dir: 0, st: 0, spd: 400, opt: 0, lv: 1, src: 'sight' }))); return ids; },
    mobs: () => s.evaluate(() => { let n = 0; window.__rbl.EntityManager.forEach(q => { if (q.objecttype === window.__rbl.Entity.TYPE_MOB) n++; }); return n; }),
    // Native 付代幣（odin_gold_saved：存好才回）：先推餘額與「沒有了」，再回結果
    pay(data, tokens) { const before = bag; bag += tokens; s.delta({ wallet: bag, gold: {} }); say(data, 'CONFIRMED', { receipt: { gold: { id: data.id, tokens, before, wallet: bag } } }); }, reject: (data, reasonCode) => say(data, 'REJECTED', { reasonCode }), say,
    async full({ screen = true } = {}) { // 眼睛全開 → 全螢幕。鏡頭玻璃關掉：雨天時起點在水上是擦玻璃、不是轉鏡頭，測試不看天氣
      await s.evaluate(() => { audioPrefs.glassStrength = 'off'; }); const n = s.posts.length; // eslint-disable-line no-undef
      await s.click(); await s.waitPosts(n + 1); s.receipt(s.posts.at(-1)); s.eye(true); t.base(); s.delta({ wallet: bag }); if (strike !== undefined) s.delta({ strike }); if (gold !== undefined) t.push(gold); await until('地圖畫出來', () => s.evaluate(() => odinRblStage?.ready?.() === true)); // eslint-disable-line no-undef
      for (let i = 0; i < 20 && (await s.eyeState()).level !== 'full'; i++) { await wait(1200); if ((await s.eyeState()).level === 'half') await s.click(); } assert.equal((await s.eyeState()).level, 'full'); await wait(1200);
      if (screen) { await s.evaluate(() => document.querySelector('.odin-fs-full').click()); await until('全螢幕', () => s.evaluate(() => document.documentElement.classList.contains('odin-fs'))); await wait(300); } },
    async come(over = {}) { const one = { id: ++id, until: Date.now() + 60000, ...over }; t.push(one); await until('牠出現', async () => (await diag())?.phase === 'find'); await until('看得到', async () => (await diag()).body?.alpha === 1); return one; },
    // 手指：在頁面裡同一瞬間讀位置、送事件（牠一直在動）。拳＝點一下；刀＝劃 60 px。dx：離牠多遠落下
    punch: (dx = 0, dy = 0, pid = 11) => s.evaluate(([dx, dy, pid]) => { const b = odinGold.diagnostics().body; if (!b) return false; const x = b.x + dx, y = b.y + dy, el = document.elementFromPoint(x, y); for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(Object.assign(new PointerEvent(type, { pointerId: pid, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 }), { odinTest: true })); return true; }, [dx, dy, pid]), // eslint-disable-line no-undef
    slash: (a = 0.3) => s.evaluate(a => { const b = odinGold.diagnostics().body; if (!b) return false; const c = Math.cos(a), d = Math.sin(a), el = document.elementFromPoint(b.x, b.y), go = (type, k) => el.dispatchEvent(Object.assign(new PointerEvent(type, { pointerId: 12, pointerType: 'touch', clientX: b.x + c * k, clientY: b.y + d * k, bubbles: true, cancelable: true, button: 0 }), { odinTest: true })); go('pointerdown', -20); for (const k of [0, 20, 40]) go('pointermove', k); go('pointerup', 40); return true; }, a), // eslint-disable-line no-undef
    // 這一格的數字變過哪些、最後一次什麼時候變、什麼時候整個拿掉（從外面一直問會漏：代幣列演完 1.5 秒就收）
    watch: css => s.evaluate(css => { const el = document.querySelector(css), all = window.__seen = [el.textContent], when = window.__when = { last: 0, gone: 0 }; new MutationObserver(() => { if (el.textContent !== all.at(-1)) { all.push(el.textContent); when.last = performance.now(); } }).observe(el, { childList: true, characterData: true, subtree: true }); new MutationObserver((_, o) => { if (!el.isConnected) { when.gone = performance.now(); o.disconnect(); } }).observe(el.closest('.combat-window') ?? document.body, { childList: true }); }, css), seen: () => s.evaluate(() => window.__seen), when: () => s.evaluate(() => window.__when),
    // 從現在起每一格數一次同時有幾枚，留最多的
    peak: () => s.evaluate(() => { const most = window.__most = { tokens: 0, coins: 0, panes: 0 }; (function tick() { const c = globalThis.__goldCount(); for (const k in most) most[k] = Math.max(most[k], c[k]); if (window.__most === most) requestAnimationFrame(tick); })(); }), most: () => s.evaluate(() => { const most = window.__most; window.__most = null; return most; }),
    count: () => s.evaluate(() => globalThis.__goldCount?.() ?? null), top: () => s.evaluate(() => document.getElementById('topBarTokenCount').textContent), bar: () => s.evaluate(() => { const el = document.querySelector('.odin-gold-bar'); if (!el) return null; const r = el.getBoundingClientRect(); return { text: el.textContent, moving: el.getAnimations().length > 0, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }; }),
    camera: () => s.evaluate(() => [...window.__rbl.Camera.angleFinal ?? window.__rbl.Camera.angle]),
    async bye() { clearInterval(beat); await s.close(); } });
  for (let i = 0; ; i++) try { await s.enter(); break; } catch (error) { if (i === 3 || !/imeout/.test(error.message)) throw error; } // 機器忙時第一次連線檢查會逾時：重新整理再進
  return t;
}

test('音效都是客戶端原有的、已經在正式素材樹裡（沒有新增素材）；三組每一種聲音都有', () => {
  const have = new Set(JSON.parse(readFileSync(new URL('../docs/project-control/odin-rbl-v1-private-assets.json', import.meta.url), 'utf8')).files.map(row => row.key)); assert.deepEqual(GOLD_FILES.filter(f => !have.has(rblKey(`data/wav/${f}`))), []);
  const kinds = Object.keys(GOLD_SOUNDS.a); assert.deepEqual(kinds, ['show', 'punch', 'slash', 'token', 'glass', 'pop', 'split', 'total', 'jackpot', 'away']); for (const set of Object.values(GOLD_SOUNDS)) { assert.deepEqual(Object.keys(set), kinds); for (const rows of Object.values(set)) for (const [file, from, take, rate, gain] of rows) assert.ok(/^[ -~]+\.wav$/.test(file) && from >= 0 && take > 0 && rate > 0.5 && rate < 2 && gain > 0 && gain <= 1); }
});

test('總開關關著（gold 是 null）：不下載任何檔、不建任何東西；開了才載；再關掉全部拆掉，連監聽器都不留', { timeout: 180000 }, async () => {
  const s = await open({ gold: null, leak: true });
  try {
    await s.full(); s.herd(10); await wait(1500); for (let i = 0; i < 3; i++) { s.push(null); s.delta({ hp: [90 + i, 100] }); await wait(200); }
    assert.deepEqual(s.asked, []); assert.equal(await s.evaluate(() => odinGold === null && odinGoldLoad === null), true); // eslint-disable-line no-undef
    const own = async () => { const { site } = await s.evaluate(() => window.__leak.snapshot()); return Object.entries(site).filter(([k, v]) => v > 0 && k.includes('odin-gold') && /^(listener|observer|interval|timeout|canvas-live) /.test(k)).map(([k, v]) => `${k}×${v}`); };
    s.push({}); await s.until('載好、備好', async () => (await s.diag())?.ready); assert.ok(s.asked.includes('/odin-gold-link.mjs')); assert.deepEqual(await own(), [], '沒有牠的時候不聽手指');
    await s.come(); const heard = await own(); assert.ok(heard.some(k => k.startsWith('listener ') && Number(k.split('×')[1]) >= 5), `出現了才聽手指：${heard}`); s.push(null); await s.until('拆掉', async () => (await s.diag()).phase === null); await wait(300); assert.deepEqual(await own(), []); assert.equal(await s.evaluate(() => document.querySelectorAll('[class*="odin-gold"]').length + (window.__rbl.EntityManager.get('g8l-gold-poring') ? 1 : 0)), 0); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('整隻走一次（全螢幕）：第一下只送「哪一隻」一次；每一下都算、不吃手；代幣一枚不少飛進臨時代幣列，演完等於伺服器的餘額，1.5 秒後收起（R4-1～5、R4-7）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 128, unhurried: true });
  try {
    await s.full(); s.herd(24); await s.until('怪群站好', async () => (await s.mobs()) === 24); await s.until('接好', s.diag); const { id } = await s.come();
    // 牠不是怪：不是 TYPE_MOB（斷界名單、血條、傷害數字、貼玻璃都只看 TYPE_MOB）、滑鼠選不到、伺服器那 24 隻一隻不多
    assert.deepEqual(await s.evaluate(() => { const E = window.__rbl.EntityManager, T = window.__rbl.Entity, e = E.get('g8l-gold-poring'); return [e.objecttype === T.TYPE_PET, Number.isNaN(e.boundingRect.x1), e.life.display]; }), [true, true, false]); assert.equal(await s.mobs(), 24);
    assert.equal(await s.bar(), null, '還沒打：上面沒有多的東西'); assert.deepEqual(s.sent, []);
    // 同一瞬間三下（兩根大拇指加一刀）＝1＋1＋2 下
    const view = await s.camera(); await s.punch(4, 0, 11); await s.punch(-6, 3, 21); await s.slash(); await s.until('送出指令', () => s.sent.length > 0); assert.equal((await s.diag()).count, 4);
    const { commandId, ...rest } = s.sent[0]; assert.match(commandId, /^[0-9a-f-]{36}$/); assert.deepEqual(rest, { action: 'odin_gold', id, expectedRevision: 0 }, '頁面只說哪一隻，幾枚是伺服器的事');
    assert.equal((await s.bar()).text, '128', '先寫打之前的數字'); await s.until('代幣列站定', async () => !(await s.bar()).moving); const bar = await s.bar(); const hud = await s.evaluate(() => ['.odin-minimap', '.odin-fs-bar'].map(q => { const r = document.querySelector(`.combat-window ${q}`).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })); for (const [x0, y0, x1, y1] of hud) assert.ok(bar.x1 <= x0 || bar.x0 >= x1 || bar.y1 <= y0 || bar.y0 >= y1, `代幣列蓋到小地圖或按鈕：${JSON.stringify([bar, hud])}`);
    assert.equal((await s.count()).tokens, 0, '還不知道幾枚：只有火花，沒有像代幣的東西'); assert.equal((await s.count()).coins, 0);
    await s.watch('.odin-gold-bar b'); s.pay(s.sent[0], 100); await wait(150); assert.equal((await s.bar()).text, '128', '伺服器的新餘額到了也不先跳'); await s.peak(); await s.punch(); await s.until('掉了幾枚、飛到上面', async () => (await s.seen()).length > 1); { const few = await s.most(); assert.ok(few.tokens > 0 && few.coins === 0, `散開的金幣只在最後一下 ${JSON.stringify(few)}`); } await s.peak();
    for (let i = 0; i < 7; i++) { await s.punch(i % 2 ? 9 : -9, -4); if (i < 6) assert.equal((await s.diag()).count, 6 + i, '每一下都算'); await wait(110); } await s.until('爆了', async () => (await s.diag()).phase === null); assert.deepEqual(await s.camera(), view, '點牠、劃牠都沒有轉到鏡頭');
    await s.until('全部飛到', async () => (await s.seen()).includes('228')); const seen = (await s.seen()).map(Number); assert.ok(seen.every((n, i) => !i || n > seen[i - 1]) && seen.length > 7 && seen[0] === 128, `一枚一枚往上加：${seen}`);
    await s.until('收起來', async () => !(await s.diag()).show && (await s.bar()) === null); const when = await s.when(), most = await s.most(); assert.ok(when.gone - when.last > 800, `演完停一下才收：${Math.round(when.gone - when.last)} 毫秒`);
    assert.ok(most.tokens > 5 && most.tokens <= 16, `同時在飛 ${most.tokens}`); assert.ok(most.coins > 5 && most.coins <= 24, `同時 ${most.coins} 枚金幣`); assert.ok(most.panes > 0 && most.panes <= 4, `玻璃上 ${most.panes} 枚`);
    assert.equal(await s.top(), '228'); assert.equal(s.sent.length, 1, '整隻只有一次指令'); assert.equal((await s.diag()).counting, false); assert.equal(await s.evaluate(() => document.querySelectorAll('.odin-gold-show, .odin-gold-bar').length), 0); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('點不中：離牠遠的地方照樣轉鏡頭、不送指令；沒人打 12 秒就溜走、沒有代幣，同一隻再推一次也不出來（R3-5、R4-6）；全程看得到、點得到、不擋臉', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 5 });
  try {
    await s.full(); s.herd(20); await s.until('接好', s.diag); const one = await s.come(), t0 = Date.now(), before = await s.camera(), off = [];
    const away = await s.evaluate(() => { const b = odinGold.diagnostics().body, r = document.querySelector('.combat-window #log').getBoundingClientRect(); return b.y > r.top + r.height / 2 ? [r.left + r.width / 2, r.top + r.height * 0.3] : [r.left + r.width / 2, r.top + r.height * 0.78]; }); // eslint-disable-line no-undef
    await s.page.mouse.move(...away); await s.page.mouse.down(); await s.page.mouse.move(away[0] + 60, away[1], { steps: 4 }); await s.page.mouse.up(); assert.notDeepEqual(await s.camera(), before, '別的地方拖＝轉鏡頭'); assert.equal((await s.diag()).count, 0); { let was = null; await s.until('鏡頭轉完', async () => { const now = await s.evaluate(() => [...window.__rbl.Camera.angle].map(v => v.toFixed(1)).join()), same = now === was; was = now; return same; }); await wait(600); } // 玩家自己轉鏡頭的那一下，牠要追上來
    // 溜走之前每一格都記（在頁面裡記：機器卡住時從外面問，同一格會重複算）：在畫面裡、離邊緣有距離、摸得到遊戲畫面（沒有被按鈕蓋住）、不在主角臉上
    const all = await s.evaluate(() => new Promise(done => { const out = [], from = performance.now(), tick = () => { const d = odinGold.diagnostics(), b = d.body; if (d.phase !== 'find' || performance.now() - from > 60000) { done(out); return; } const r = document.querySelector('.combat-window #log').getBoundingClientRect(), el = document.elementFromPoint(b.x, b.y); out.push({ play: d.play, at: [Math.round(b.x), Math.round(b.y), +b.spot[0].toFixed(1), +b.spot[1].toFixed(1), +b.lost.toFixed(2)], a: b.alpha, edge: Math.min(b.x - r.left, r.right - b.x, b.y - r.top, r.bottom - b.y), own: el?.closest('.console')?.parentElement?.classList.contains('combat-window') === true }); requestAnimationFrame(tick); }; tick(); })); // eslint-disable-line no-undef
    const n = all.length, stage = all.at(-1); off.push(...all.filter(v => v.a === 1 && (v.edge < 24 || !v.own))); assert.ok(Date.now() - t0 < 90000, '一直沒走');
    assert.ok(n > 40 && off.length / n < 0.05, `${n} 次取樣有 ${off.length} 次點不到：${JSON.stringify(off.map(v => [v.play, ...v.at, Math.round(v.edge), v.own]))}`); assert.ok(stage.play > 11000, `只待了 ${stage.play} 毫秒`);
    await s.until('走了', async () => (await s.diag()).phase === null); s.push({ ...one }); s.delta({ hp: [80, 100] }); await wait(600); assert.deepEqual([(await s.diag()).phase, s.sent.length, await s.top(), (await s.count()).tokens], [null, 0, '5', 0]); assert.deepEqual(s.errors, []);
    const two = await s.come(); assert.ok(two.id !== one.id, '下一隻照常出來');
  } finally { await s.bye(); }
});

test('伺服器不給：沒有代幣、牠溜走、說一句白話；沒回應也一樣，而且不亂寫數字；回條對不上帳就不演（R4-5）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 40 });
  try {
    await s.full(); await s.until('接好', s.diag); const gone = async text => { await s.until(`說「${text}」`, async () => ((await s.count()).note ?? '').includes(text)); assert.equal((await s.count()).tokens, 0); await s.until('收起來', async () => { const d = await s.diag(); return d.phase === null && !d.show && (await s.bar()) === null; }); assert.equal(await s.top(), '40'); };
    await s.come(); await s.punch(); await s.until('送出', () => s.sent.length === 1); s.reject(s.sent[0], 'ODIN_GOLD_GONE'); await gone('慢了一步，金色波利已經溜走了');
    s.refuse(() => ({ status: 422, body: { error: 'invalid_payload', code: 'ODIN_GOLD_OFF', admission: 'refused' } })); await s.come(); await s.punch(); await gone('金色波利目前沒有開放'); s.refuse(null);
    await s.come(); await s.punch(); await s.until('送出', () => s.sent.length === 3); s.say(s.sent[2], 'CONFIRMED', { receipt: { gold: { id: s.sent[2].id, tokens: 100, before: 40, wallet: 41 } } }); await gone('這次沒有打到');
    await s.come(); for (let i = 0; i < 12; i++) await s.punch(i % 5, 0); assert.equal((await s.diag()).phase, 'wait', '12 下打完、數字還沒到：先撐著'); assert.equal((await s.count()).reel, null); await gone('連線慢了一點'); s.pay(s.sent.at(-1), 9); await s.until('入帳的數字自己更新', async () => (await s.top()) === '49'); assert.equal((await s.diag()).show, false, '晚到的不補演');
    // 打了兩下就不打了：8 秒後牠自己爆開，剩下的一枚不少（R4-5）
    const n = s.sent.length; await s.come(); await s.punch(); await s.until('送出', () => s.sent.length === n + 1); s.pay(s.sent[n], 30); await s.until('知道幾枚', async () => (await s.diag()).cast === null); await s.punch(); await s.until('自己爆開', async () => (await s.count()).reel === 30); assert.equal((await s.diag()).count, 2); await s.until('演完', async () => (await s.diag()).counting === false); assert.equal(await s.top(), '79'); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('斷線重送：第一次沒送到，用同一個編號再送，只演一次；打到一半斷線：代幣已在帳上，重連後數字直接是對的、不補演（R4-5）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 7, lost: 1, unhurried: true });
  try {
    await s.full(); await s.until('接好', s.diag); await s.come(); await s.punch(); await s.until('重送', () => s.sent.length === 2, 30000); assert.deepEqual(s.sent[1], s.sent[0], '同一個編號、同一份內容'); s.pay(s.sent[1], 3); await s.until('知道幾枚', async () => (await s.diag()).cast === null); for (let i = 0; i < 11; i++) await s.punch(i % 4, 2); await s.until('演完', async () => (await s.diag()).counting === false); assert.equal(await s.top(), '10');
    await s.come(); for (let i = 0; i < 5; i++) await s.punch(); await s.until('送出', () => s.sent.length === 3); s.pay(s.sent[2], 50); await wait(100); await s.evaluate(() => globalThis.roOdinSight.streamClosed()); assert.deepEqual([(await s.diag()).phase, (await s.diag()).counting, await s.evaluate(() => [...document.querySelectorAll('.odin-gold-show, .odin-gold-bar')].map(el => `${el.className} ${el.textContent} ${el.getAnimations().map(a => `${a.playState}@${a.currentTime}`)}`))], [null, false, []]); assert.equal(await s.top(), '60'); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('手快連打：每一個「＋n」都跳得出來，疊著也不會看成別的數字（兩個「＋2」不能變成「＋22」；R4-2）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 0, unhurried: true });
  try {
    await s.full(); await s.until('接好', s.diag); await s.come(); await s.punch(); await s.until('送出', () => s.sent.length === 1); s.pay(s.sent[0], 100); await s.until('知道幾枚', async () => (await s.diag()).cast === null);
    // 同一瞬間三下，隔三格再三下，共九下（第 2～10 下）；前後 40 格，每一格畫了哪些「＋n」都記下來
    const film = await s.evaluate(() => new Promise(done => {
      const film = []; let n = 0; const hit = pid => { const b = odinGold.diagnostics().body, el = document.elementFromPoint(b.x, b.y); for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(Object.assign(new PointerEvent(type, { pointerId: pid, pointerType: 'touch', clientX: b.x, clientY: b.y, bubbles: true, cancelable: true, button: 0 }), { odinTest: true })); }; // eslint-disable-line no-undef
      const tick = () => { film.push((globalThis.__words ?? []).filter(w => w.s[0] === '+')); if (n < 9 && n % 3 === 0) for (const pid of [31, 32, 33]) hit(pid); if (n++ < 40) requestAnimationFrame(tick); else done(film); }; tick();
    }));
    assert.equal((await s.diag()).count, 10); const drops = Array.from({ length: 9 }, (_, i) => paidAfter(100, i + 2) - paidAfter(100, i + 1)), shown = new Set(film.flat().map(w => Number(w.s))); assert.deepEqual(drops.filter(n => !shown.has(n)), [], `掉了 ${drops}，跳出來的只有 ${[...shown]}`);
    for (const words of film) for (const [i, a] of words.entries()) for (const b of words.slice(i + 1)) assert.ok(Math.abs(a.y - b.y) >= 0.36 * (a.px + b.px) - 0.5 || Math.abs(a.x - b.x) > (a.w + b.w) / 2, `疊在一起：${a.s} 和 ${b.s} ${JSON.stringify([a, b])}`);
    assert.ok(Math.max(...film.map(words => words.length)) >= 3, '真的有好幾個同時在');
    // 打完、代幣列正在淡出的那 0.2 秒剛好斷線：立刻拿掉，不留在畫面上（12/23 機器卡住時留下一個）
    await s.punch(); await s.punch(); const left = await s.evaluate(() => new Promise(done => { const tick = () => { const d = odinGold.diagnostics(), n = () => document.querySelectorAll('.odin-gold-show, .odin-gold-bar').length; if (!d.bar && !d.show && n() === 1) { globalThis.roOdinSight.streamClosed(); done(n()); } else requestAnimationFrame(tick); }; tick(); })); assert.equal(left, 0); assert.deepEqual(s.errors, []); // eslint-disable-line no-undef
  } finally { await s.bye(); }
});

test('鏡頭推近、拉遠：快出畫面時一路跳回看得見的地方，不會又從原點重跳而卡在外面（12/23 沉浸近拍，直式手機有三分之一的時間看不到牠）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 5 });
  try {
    await s.full(); s.herd(12); await s.until('接好', s.diag); await s.come();
    const r = await s.evaluate(() => new Promise(done => { // 七秒：鏡頭在遠近之間來回推，每一格記牠在地圖上移動多少、在不在畫面裡
      const C = window.__rbl.Camera, E = window.__rbl.EntityManager, box = document.querySelector('.combat-window #log').getBoundingClientRect(), from = performance.now(), snaps = []; let last = null, out = 0, worst = 0, n = 0; // eslint-disable-line no-undef
      const tick = () => {
        const t = performance.now(), d = odinGold.diagnostics(), e = E.get('g8l-gold-poring'); if (t - from > 7000 || d.phase !== 'find' || !e) { done({ snaps, worst: Math.round(worst), n, ms: Math.round(t - from) }); return; } // eslint-disable-line no-undef
        C.zoom = C.zoomFinal = 42 + 26 * Math.cos((t - from) / 1500 * 2 * Math.PI); const now = { t, x: e.position[0], y: e.position[1], a: d.body.alpha }; n++;
        if (last) { const dt = (t - last.t) / 1000, far = Math.hypot(now.x - last.x, now.y - last.y); if (last.a === 1 && now.a === 1 && far > 30 * dt + 0.5) snaps.push([Math.round(t - from), +far.toFixed(1), Math.round(dt * 1000)]); const b = d.body, see = b.x > box.left && b.x < box.right && b.y > box.top && b.y < box.bottom && b.alpha > 0; out = see ? 0 : out + dt * 1000; worst = Math.max(worst, out); }
        last = now; requestAnimationFrame(tick);
      }; tick();
    }));
    assert.deepEqual(r.snaps, [], `在 ${r.n} 格裡瞬間移動 ${r.snaps.length} 次：[第幾毫秒, 幾格遠, 隔多久]`); assert.ok(r.ms > 6000 && r.worst < 1200, `看不到最久 ${r.worst} 毫秒（共 ${r.ms} 毫秒）`); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('網路不穩：精靈檔載不到，牠說來了之後自己再載，載到就出來（鐵律 10：一隻最多三次、中間隔開）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 5, missing: 3 });
  try {
    await s.full(); await wait(1500); assert.equal((await s.diag()).ready, false, '沒載到、還沒有牠：不一直重試'); await s.come(); await s.punch(); await s.until('打得到', () => s.sent.length === 1); assert.equal(s.missed(), 3);
  } finally { await s.bye(); }
});

test('非全螢幕：代幣飛進頁面上方原有的代幣列，不另外滑出一個；餘額上千也看得到一枚一枚加（R4-3）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 1234, unhurried: true });
  try {
    await s.full({ screen: false }); await s.until('接好', s.diag); assert.equal(await s.top(), '1.2K'); await s.come(); await s.punch(); await s.until('送出', () => s.sent.length === 1); await s.until('先停在舊的數字', async () => (await s.top()) === '1,234'); await s.watch('#topBarTokenCount'); s.pay(s.sent[0], 20); await s.until('知道幾枚', async () => (await s.diag()).cast === null); for (let i = 0; i < 6; i++) { await s.slash(i); await wait(150); } assert.equal(await s.bar(), null);
    await s.until('全部飛到', async () => (await s.seen()).includes('1,254')); const seen = (await s.seen()).map(v => Number(v.replace(',', ''))), up = seen.slice(0, seen.indexOf(1254) + 1); assert.ok(up.length > 3 && up.every((n, i) => !i || n > up[i - 1]), String(seen)); await s.until('演完', async () => (await s.diag()).counting === false); await s.until('平常的寫法', async () => (await s.top()) === '1.2K'); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('被視窗蓋住、補給、眼睛半開時：收起來、倒數停住，回來接著算；換了圖就不在了；同一張圖瞬移會跟上來（R3-5、base）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, wallet: 5 });
  try {
    await s.full(); await s.until('接好', s.diag); await s.come(); await s.evaluate(() => { const d = document.createElement('div'); d.id = 'cover'; d.style.cssText = 'position:fixed;inset:0;z-index:99'; document.body.append(d); }); await s.until('收起來', async () => { const d = await s.diag(); return d.stopped && d.body.alpha === 0; }); const { play } = await s.diag(); await wait(900); assert.equal((await s.diag()).play, play, '倒數停住'); await s.evaluate(() => document.getElementById('cover').remove()); await s.until('回來', async () => { const d = await s.diag(); return !d.stopped && d.body.alpha === 1; }); assert.ok((await s.diag()).play < play + 4000, '接著算，不重來');
    s.base(MAP, [230, 180]); await s.until('瞬移後跟上來', async () => { const d = await s.diag(); return d.phase === 'find' && d.body?.alpha === 1 && Boolean(await s.evaluate(() => { const e = window.__rbl.EntityManager.get('g8l-gold-poring'), h = window.__rbl.Session.Entity; return e && Math.hypot(e.position[0] - h.position[0], e.position[1] - h.position[1]) < 20; })); }); assert.equal(await s.punch(), true); await s.until('打得到', () => s.sent.length === 1); s.reject(s.sent[0], 'ODIN_GOLD_GONE'); await s.until('走了', async () => (await s.diag()).phase === null);
    await s.come(); s.base('prt_fild07'); s.push({}); await s.until('換圖就不在了', async () => (await s.diag()).phase === null); assert.equal(s.sent.length, 1); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});

test('斷界可以出招時：從牠身上開始的手指是打牠，別的地方才是斷界（R3-5）', { timeout: 180000 }, async () => {
  const s = await open({ gold: {}, strike: { n: 80, full: 80 }, wallet: 5 });
  try {
    await s.full(); s.herd(24); await s.until('接好', s.diag); await s.until('可以出招', () => s.evaluate(() => odinStrike?.diagnostics()?.armed)); await s.come(); // eslint-disable-line no-undef
    await s.slash(0.4); await s.until('打到牠', () => s.sent.length === 1); assert.deepEqual(await s.evaluate(() => { const d = odinStrike.diagnostics(); return [d.mode, d.cast]; }), ['idle', null]); assert.equal((await s.diag()).count, 2); // eslint-disable-line no-undef
    const far = await s.evaluate(() => { const b = odinGold.diagnostics().body; return b.y > innerHeight / 2 ? [60, innerHeight * 0.22] : [60, innerHeight * 0.8]; }); await s.page.mouse.move(...far); await s.page.mouse.down(); await s.page.mouse.move(far[0] + 200, far[1] - 40, { steps: 10 }); assert.equal(await s.evaluate(() => odinStrike.diagnostics().mode), 'draw', '別的地方＝斷界'); await s.until('斷界一動，牠就先收起來', async () => (await s.diag()).stopped); assert.equal((await s.diag()).count, 2); await s.page.mouse.up(); assert.deepEqual(s.errors, []); // eslint-disable-line no-undef
  } finally { await s.bye(); }
});

export const ROUNDS = 6;
test('連續 6 隻：每一隻演完全部還回去（貼圖、畫布、監聽器、聲音…同 test-g211-leak-guard.mjs 的判定）', { timeout: 300000 }, async () => {
  const s = await open({ gold: {}, wallet: 0, leak: true, unhurried: true });
  try {
    await s.full(); await s.until('接好', s.diag); const rounds = [];
    for (let i = 0; i < ROUNDS; i++) { await s.come(); await s.punch(); await s.until('送出', () => s.sent.length === i + 1); s.pay(s.sent[i], 25); await s.until('知道幾枚', async () => (await s.diag()).cast === null); for (let k = 0; k < 6; k++) await s.slash(k); await s.until('演完', async () => { const d = await s.diag(); return !d.show && !d.counting; }); await wait(300); await s.page.requestGC?.(); rounds.push(await s.evaluate(() => window.__leak.snapshot())); }
    const list = leaks(rounds); assert.deepEqual(list.map(l => l.kind), [], describeLeaks(list)); const made = kind => (rounds.at(-1).made[kind] ?? 0) - (rounds.at(-2).made[kind] ?? 0); assert.ok(made('canvas') <= 12 && made('tex') <= 8, `一隻建 ${made('canvas')} 張畫布、${made('tex')} 張貼圖`); assert.equal(await s.top(), '150'); assert.deepEqual(s.errors, []);
  } finally { await s.bye(); }
});
