// G8L-211 全螢幕也能點居民聊天（使用者 12/29）：真的 Chromium、真的全螢幕（requestFullscreen）、真的走動層、打招呼狀態機、橫幅、聊天小窗；只有舞台和伺服器是假的。
// 期望值來自需求，不是程式：全螢幕點人照樣開橫幅和小窗，看得到、按得到、不壓搖桿也不壓離開鈕（直、橫）；轉鏡頭、擦玻璃、點地板不算點人；掛機、空拍、主角或大招演出時點了沒反應。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import vm from 'node:vm';
import { chromium } from 'playwright';

const ROOT = join(import.meta.dirname, '..'), DASH = join(ROOT, 'ops/ro-stack/dashboard'), read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n'), SHOTS = process.env.NPC_TAP_FS_SHOTS;
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };

// ---- 什麼時候能點：app.js 交給打招呼列的 mayTap／allowed 原文，換上假的頁面狀態
function gates(app = read('app.js')) {
  const part = /mayTap: (\(\) => [^\n]*?),\n\s*allowed: (\(\) => [^\n]*?) \}\); \}\)\.catch/.exec(app); assert.ok(part, 'app.js 的 mayTap／allowed');
  return (over = {}) => {
    const s = { fs: false, tap: true, exploring: true, room: false, loading: false, drone: null, quiet: true, ...over };
    const g = vm.createContext({ chatCapabilities: { npcChat: { tap: s.tap } }, document: { documentElement: { classList: { contains: c => c === 'odin-fs' && s.fs } } }, odinExploreField: { allowed: s.exploring }, odinInRoom: s.room, odinMapLoading: s.loading, odinRblStage: { drone: () => s.drone }, odinHeroField: { quiet: () => s.quiet } });
    return vm.runInContext(`(${part[1]})() && (${part[2]})()`, g);
  };
}
const gateRules = app => { const can = gates(app); for (const fs of [false, true]) {
  assert.equal(can({ fs }), true, `可以探索就能點（全螢幕 ${fs}）`);
  for (const [why, off] of Object.entries({ 伺服器沒開: { tap: false }, '掛機中、狩獵沉浸': { exploring: false }, 聊天室: { room: true }, 換圖: { loading: true }, 空拍: { drone: {} }, 主角或大招演出: { quiet: false } })) assert.equal(can({ fs, ...off }), false, `${why}：不能點（全螢幕 ${fs}）`);
} };
test('全螢幕和小畫面一樣能點；掛機、狩獵沉浸、空拍、主角演出、聊天室、換圖都不能', () => gateRules());
test('故意改壞要紅：全螢幕不能點', () => assert.throws(() => gateRules(read('app.js').replace('chatCapabilities?.npcChat?.tap === true', "chatCapabilities?.npcChat?.tap === true && !document.documentElement.classList.contains('odin-fs')"))));

// ---- 真的瀏覽器
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${['liquid-glass', 'game-glass', 'top-bar', 'chat-dock', 'odin-eye', 'hero-card'].map(n => `<link rel="stylesheet" href="/${n}.css">`).join('')}
</head><body style="margin:0;background:#345"><main id="game"><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="box-sizing:border-box"><div class="titlebar log-titlebar">LOG</div><div class="console" id="log" style="height:300px"></div><canvas id="c" width="40" height="30" style="pointer-events:none"></canvas></section></main></body></html>`;
let browser; before(async () => { browser = await chromium.launch(); }); after(async () => { await browser?.close(); });
async function open(overrides, view, script) {
  const ctx = await browser.newContext({ viewport: view, hasTouch: true, deviceScaleFactor: 1 }), page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)); if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: overrides[path] ?? readFileSync(join(path.startsWith('ro/') ? join(ROOT, 'public') : DASH, path)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  try {
    await page.goto('http://localhost/');
    await page.evaluate(async () => {
      const [{ createOdinFullscreen }, { createOdinExplore }, { mountGreetBar }, { mountHeroCard }, { openNpcChat }] = await Promise.all(['/odin-fullscreen.mjs', '/odin-explore.mjs', '/odin-greet-bar.mjs', '/hero-card.mjs', '/odin-npc-chat.mjs'].map(u => import(u)));
      const win = document.getElementById('win'), c = document.getElementById('c'), g = c.getContext('2d'); g.fillRect(0, 0, 40, 30); const w = window.w = { sent: [], looks: [], person: null, asked: 0, fog: false, posts: [] };
      window.fs = createOdinFullscreen({ win, canvas: () => c });
      const id = 19009, q = { p: { c: { id } }, x: 103, y: 100, guest: null }; w.q = q; // 一位居民：站在畫面上 w.person 那一點
      const face = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="200"><rect width="180" height="200" rx="60" fill="#c96"/></svg>');
      const card = mountHeroCard({ faces: { [id]: { name: '小明', color: '#7a5', faces: { calm: face }, big: { calm: face } } }, home: () => document.querySelector('.odin-explore') });
      w.bar = mountGreetBar({ card, polite: { refused() {}, ignored() {}, may: () => true, calm: () => true, cling: () => null, cool() {}, mood: () => 0, thaw() {} }, mayTap: () => true, allowed: () => true, box: () => win.getBoundingClientRect(), send() {}, words: async () => ({ hi: ['你好呀，今天天氣真好。'] }),
        chat: { about: () => '小明', list: () => ['1'], open: async o => (w.chat = openNpcChat({ ...o, voiceMs: 15000, post: async b => { w.posts.push(b.op ?? 'voice'); return {}; } })) },
        attach: make => { const G = w.greeter = make({ ready: () => true, walkable: () => true, people: () => [], busy: () => [], next: (_q, after) => ({ x: 103, y: 100, d: 4, t: after + 9000 }), hero: () => [100, 100], emo() {}, say() {}, show: () => true, pause() {}, foot: () => null, mind: () => ({ why: 'free' }), at: (x, y) => w.person && Math.hypot(x - w.person[0], y - w.person[1]) < 22 ? { q, x: 103, y: 100, d: 0 } : null }); G.enter(); setInterval(() => G.frame(), 16); return G; } });
      w.x = createOdinExplore({ win, charId: () => 7, viewerToken: () => 't', storage: null, camera: () => 0, look: (...a) => w.looks.push(a), wipe: () => w.fog, person: (x, y) => { w.asked++; return w.bar.tap(x, y); }, pick: () => ({ x: 5, y: 6 }), post: (_c, b) => { w.sent.push(b.action); return Promise.resolve({}); } });
      w.x.update({ allowed: true, dir: null, near: [] });
    });
    if (view.width > view.height) await page.evaluate(() => { document.body.addEventListener('click', () => document.documentElement.requestFullscreen(), { once: true }); }).then(() => page.mouse.click(420, 120)); // 手機橫著開：一進來就是橫式，沒有「全螢幕」鈕
    else await page.click('.odin-fs-bar button[aria-label="全螢幕"]'); await page.waitForFunction(() => document.fullscreenElement === document.documentElement && document.documentElement.classList.contains('odin-fs')); await page.evaluate(() => { w.sent = []; });
    await script(page, view); assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
}
const UP = { width: 390, height: 844 }, SIDE = { width: 844, height: 390 }, settled = page => page.waitForTimeout(700); // 橫幅滑入
const at = view => (view === UP ? [230, 330] : [420, 170]);
// 手指：每一步都是真的觸控事件
async function finger(page, x, y, steps = []) { const cdp = await page.context().newCDPSession(page), go = (type, X, Y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: X, y: Y, id: 1 }] }); await go('touchStart', x, y); for (const [a, b] of steps) await go('touchMove', x + a, y + b); await go('touchEnd'); await page.waitForTimeout(60); }
// 每一個都在畫面裡、最上面那層就是它（在全螢幕那一層裡、沒被蓋住），彼此也不重疊
const pressable = (page, list) => page.evaluate(list => list.map(sel => { const e = document.querySelector(sel); if (!e) return `${sel}：沒有`; const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !document.fullscreenElement?.contains(e) ? `${sel}：不在全螢幕層裡` : r.width < 28 || r.x < -1 || r.y < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 ? `${sel}：出界 ${[r.x, r.y, r.right, r.bottom].map(Math.round)}` : hit === e || e.contains(hit) ? null : `${sel}：被 ${hit?.className} 蓋住`; }).filter(Boolean), list);
const CLOSE = '.odin-fs-bar button[aria-label="關閉全螢幕"]', STICK = '.odin-explore-stick';

const talks = view => async page => {
  const [x, y] = at(view); await page.evaluate(p => { w.person = p; }, [x, y]); await finger(page, x, y);
  await page.waitForFunction(() => w.greeter.diagnostics().name === 'wait', null, { timeout: 5000 }).catch(() => assert.fail('點了沒反應')); await settled(page);
  assert.deepEqual(await page.evaluate(() => w.sent), [], '點到人：不走路、不送任何遊戲指令');
  assert.deepEqual(await pressable(page, ['.hc-row .hero-talk', '.hc-row .hero-shut', CLOSE, STICK]), [], '橫幅開著');
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `bar-${view.width}.png`) }); }
  await page.click('.hc-row .hero-talk'); await page.waitForSelector('.odin-chat'); await settled(page);
  const inputs = ['.odin-chat input', '.odin-chat-mic', '.odin-chat form button:last-child', '.odin-chat header button']; assert.deepEqual(await pressable(page, [...inputs, CLOSE]), [], '小窗開著');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `chat-${view.width}.png`) });
  await page.evaluate(v => { const h = document.querySelector('.odin-explore'); h.dataset.kb = '1'; h.style.setProperty('--kb', v ? '330px' : '200px'); }, view === UP); await settled(page); assert.deepEqual(await pressable(page, inputs), [], '鍵盤跳出來：打字列在鍵盤上面');
  const low = await page.evaluate(() => innerHeight - document.querySelector('.odin-chat input').getBoundingClientRect().bottom); assert.ok(low >= (view === UP ? 330 : 200), `打字列離下緣 ${low}`);
  await page.evaluate(() => { const h = document.querySelector('.odin-explore'); delete h.dataset.kb; h.style.removeProperty('--kb'); }); await settled(page);
  await page.click('.odin-chat header button'); await page.waitForFunction(() => !document.querySelector('.odin-chat')); await settled(page); assert.deepEqual(await pressable(page, [STICK, CLOSE]), [], '聊完：搖桿、離開鈕都在');
};
const notTaps = async page => {
  const [x, y] = at(UP), asked = () => page.evaluate(() => w.asked); await page.evaluate(p => { w.person = p; }, [x, y]);
  for (const [why, fog] of [['轉鏡頭', false], ['擦玻璃', true]]) { await page.evaluate(v => { w.fog = v; }, fog); await finger(page, x, y, [[6, 0], [12, 0]]); assert.equal(await asked(), 0, `${why}（滑 12 點）：不算點人`); await finger(page, x, y, [[12, 0], [0, 0]]); assert.equal(await asked(), 0, `${why}（滑出去又回來）：不算點人`); }
  assert.deepEqual(await page.evaluate(() => [w.sent, w.greeter.diagnostics().name]), [[], null], '也不會走過去');
  await page.evaluate(() => { w.fog = false; w.person = null; }); await finger(page, x, y); assert.deepEqual(await page.evaluate(() => w.sent), ['explore_move'], '點地板：照舊走過去');
};
const noReset = async page => { // 連點同一個人兩下，鏡頭不能當成「點兩下轉正」
  const [x, y] = at(UP); await page.evaluate(p => { w.person = p; w.looks = []; }, [x, y]); await finger(page, x, y); await finger(page, x, y); assert.deepEqual(await page.evaluate(() => w.looks.filter(a => a[0] !== null)), [], '點人不交給鏡頭');
  await page.evaluate(() => { w.person = null; w.looks = []; }); await finger(page, 300, 250); assert.equal(await page.evaluate(() => w.looks.filter(a => a[0] !== null).length), 1, '點地板：鏡頭照舊收到');
};
const stickArea = async page => { // 搖桿那一區也一樣。乾淨的頁面：前面點出來的橫幅名牌會蓋住這一點，手指按在名牌上，什麼都沒驗到
  const [x, y] = [120, 520], looks = () => page.evaluate(() => [w.asked, w.looks.filter(a => a[0] !== null).length]);
  assert.equal(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.odin-greet, .hero-card')), [x, y]), false, '這一點沒被橫幅擋住');
  await finger(page, x, y); assert.deepEqual(await looks(), [1, 1], '點地板：問過有沒有人，鏡頭收到'); await page.waitForTimeout(400);
  await page.evaluate(p => { w.person = p; }, [x, y]); await finger(page, x, y); assert.deepEqual(await looks(), [2, 1], '點人：問到了人，不交給鏡頭');
};
const CASES = { 直式: [UP, talks(UP)], 橫式: [SIDE, talks(SIDE)], '轉鏡頭、擦玻璃、點地板不算點人': [UP, notTaps], 連點同一個人不會把鏡頭轉正: [UP, noReset], 搖桿那一區點人也不交給鏡頭: [UP, stickArea] };
for (const [name, [view, script]] of Object.entries(CASES)) test(`全螢幕點居民 ${name}`, { timeout: 60000 }, () => open({}, view, script));

// 故意改回舊寫法：每一種都要紅
const old = (path, from, to) => { const s = read(path); assert.equal(s.split(from).length, 2, `改壞的錨點：${from}`); return { [path]: s.replace(from, () => to) }; }, E = 'odin-explore.mjs';
const MUTANTS = { '滑 12 點還算點人': [old(E, 'if (tapper?.id === looker) tapper = null;', ''), notTaps], 點人也交給鏡頭: [old(E, "lookEnd(type === 'pointerup' && !met)", "lookEnd(type === 'pointerup')"), noReset], 搖桿區點人也交給鏡頭: [old(E, "if (!met && type === 'pointerup' && press", "if (type === 'pointerup' && press"), stickArea],
  橫幅壓住搖桿: [old('hero-card.css', '--bottom-reserve, 0px) + 164px); /* 搖桿正上方', '--bottom-reserve, 0px) + 40px); /* 搖桿正上方'), talks(UP)] };
for (const [name, [served, script]] of Object.entries(MUTANTS)) test(`故意改壞要紅：${name}`, { timeout: 60000 }, () => assert.rejects(open(served, UP, script), e => e?.code === 'ERR_ASSERTION'));
