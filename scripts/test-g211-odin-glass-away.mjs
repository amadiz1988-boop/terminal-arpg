// G8L-211 鏡頭玻璃「用服務時讓開」（使用者 12/22：「世界樹玩家在使用服務的過程玻璃對他們來說是一個阻礙；用一些功能性的時候玻璃就不是必要的，只有在欣賞畫面的時候才需要」）。
// 規則（期望值出處＝工作單「追加：用服務時玻璃要讓開」）：
// 1 任何服務（精煉、商人、拍賣、卡片合成、倉庫、轉職、世界樹）從按下去到離開都算讓開；轉蛋是另外一整頁，頁面上沒有這塊玻璃。
// 2 會蓋住畫面的大視窗（背包、裝備、角色、世界地圖、設定、信箱）同樣讓開；聊天、小地圖不算；以後新增的服務／視窗自動算，訊號只有 lobby-stage.mjs sceneryCovered 一處。
// 3 讓開 0.4 秒淡出、回到風景 0.8 秒淡入，不硬切；連續快速開關也不跳。
// 4 讓開期間整層不畫、貼圖都還回去、手指不擦玻璃；擦痕不清掉，回來時照經過的時間恢復多少就是多少。
// node：出貨的 odin-glass.mjs 裝在假 GL 上；瀏覽器：真 index.html＋真 app.js 與全部真前端檔（API 一律 404），按真的按鈕。每條規則下面都有變異。
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8');
const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length - 1, 1, `${file}: the text is there once: ${from}`); return s.replace(from, () => to); };
async function load(source = read('odin-glass.mjs')) { // 出貨檔（或把一段原文換掉的變異）：相對 import 換成絕對路徑，放暫存檔載入
  const dir = mkdtempSync(join(tmpdir(), 'glass-away-')), f = join(dir, 'odin-glass.mjs'), root = pathToFileURL(DASH).href;
  try { writeFileSync(f, source.replaceAll("from './", `from '${root}/`)); return await import(pathToFileURL(f).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- node：假 GL ----
function rig(mod) { // 霧天正午（整片有霧＝可以擦）
  const u = { uK: 0 }, tex = new Set(), fb = new Set(), log = { draws: 0, bytes: null }, state = { covered: false }; let t = 1000;
  const gl = new Proxy({ drawingBufferWidth: 393, drawingBufferHeight: 805, canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 393, bottom: 805, width: 393, height: 805 }) } }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'getExtension') return () => null;
      if (typeof key === 'string' && /^[A-Z0-9_]+$/.test(key)) return key;
      if (typeof key === 'string' && key.startsWith('uniform')) return (loc, ...v) => { u[loc] = loc === 'uK' ? Math.max(u.uK, v[0]) : v[0]; }; // uK：整片玻璃與水珠各送一次，取大的（哪一個沒跟著淡都看得到）
      if (key === 'createTexture' || key === 'createFramebuffer') return () => { const x = {}; (key === 'createTexture' ? tex : fb).add(x); return x; };
      if (key === 'deleteTexture') return x => tex.delete(x);
      if (key === 'deleteFramebuffer') return x => fb.delete(x);
      if (key === 'texSubImage2D') return (...a) => { if (a[4] === 96) log.bytes = Uint8Array.from(a.at(-1)); }; // 只看擦痕圖（短邊 96 格）；水滴的資料、滑過的路徑圖也走這裡
      if (key === 'drawArrays') return () => { log.draws++; };
      if (key === 'isEnabled') return () => false;
      if (key === 'getParameter') return () => null;
      return () => ({});
    },
  });
  const PostProcess = { list: [], register(m) { this.list.push(m); }, clean() { for (const m of this.list) m.clean(); this.list = []; }, beforeRenderPass() {}, afterRenderPass() {}, render(g) { for (const m of this.list) if (m.isActive()) m.render(g, 'scene', null); } };
  const ms = Date.parse('2026-12-10T12:00:00+08:00');
  const g = mod.installGlass({ gl, PostProcess, Damage: { render() {} }, createProgram: () => ({ attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => k }) }), map: () => 'prontera', now: () => t, clock: () => ms, covered: () => state.covered });
  g.force({ ms, weather: 'fog', wet: 0 });
  const frame = (dt = 16) => { t += dt; log.draws = 0; u.uK = 0; PostProcess.render(gl); return u.uK; }; // 這一幀玻璃的強度（沒畫＝0）
  const run = ms2 => { const k = []; for (let e = 0; e < ms2; e += 16) k.push(frame()); return k; };
  frame(); run(200);
  return { g, u, tex, fb, log, state, frame, run, wait: d => { t += d; } };
}
const drag = (s, id, y = 300) => { for (let x = 40; x <= 300; x += 20) s.g.rub(id, x, y); s.frame(); s.g.rub(id, null); s.frame(); };
const step = k => Math.max(...k.slice(1).map((v, i) => Math.abs(v - k[i])));
function nodeChecks(mod) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); }, { outMs, inMs } = mod.GLASS.away;
  ok(outMs === 400 && inMs === 800, `away: ${outMs} ms out, ${inMs} ms in`);
  const s = rig(mod); ok(s.u.uK === 1, `scenery: the glass is there (${s.u.uK})`);
  s.state.covered = true; const out = s.run(640), half = out[Math.round(200 / 16) - 1], gone = out.findIndex(v => v === 0) * 16;
  ok(half > 0.42 && half < 0.58 && gone >= 368 && gone <= 416 && step([1, ...out]) < 0.05, `covered: fades in ${gone} ms, half way ${half.toFixed(2)}, largest step ${step([1, ...out]).toFixed(3)}`);
  const still = s.run(800); ok(still.every(v => v === 0) && s.log.draws === 0 && !s.g.diagnostics().active, `covered: still drawing (${s.log.draws})`);
  ok(s.tex.size === 1 && s.fb.size === 1, `covered: keeps ${s.tex.size} textures and ${s.fb.size} framebuffers (1 each: the dirt picture)`);
  s.state.covered = false; const back = s.run(1040), full = back.findIndex(v => v === 1) * 16, mid = back[Math.round(400 / 16) - 1];
  ok(mid > 0.42 && mid < 0.58 && full >= 768 && full <= 816 && step([0, ...back]) < 0.05, `back: fades in ${full} ms, half way ${mid.toFixed(2)}, largest step ${step([0, ...back]).toFixed(3)}`);
  // 連續快速開關：每 48～160 ms 換一次，一幀最多變一格（16／400）
  const q = rig(mod), k = [1], held = [q.tex.size, q.fb.size]; for (let i = 0; i < 40; i++) { q.state.covered = !q.state.covered; k.push(...q.run([48, 160, 96, 64][i % 4])); }
  ok(step(k) <= 16 / 400 + 1e-6, `quick: the glass jumps by ${step(k).toFixed(3)} in a frame`);
  for (let i = 0; i < 20; i++) { q.state.covered = true; q.run(600); q.state.covered = false; q.run(1000); } ok(q.tex.size === held[0] && q.fb.size === held[1], `20 windows opened and closed: ${held} textures／framebuffers became ${[q.tex.size, q.fb.size]}`); // 每開一次窗不能多留東西
  // 沒有畫的那段時間（切走分頁、服務頁上眼睛停了）：回到風景也是從 0 淡入
  const p = rig(mod); p.wait(5000); const first = p.frame(), again = p.run(1000); ok(first < 0.05 && again.at(-1) === 1 && step([first, ...again]) < 0.05, `after a pause: starts at ${first.toFixed(2)}, ends at ${again.at(-1)}`);
  // 擦痕：讓開 4 秒再回來＝和一直看著一樣多；讓開 20 秒＝都長回來了；讓開中不擦、放著沒放開的手指不接著擦
  const seen = rig(mod), away = rig(mod); for (const r of [seen, away]) drag(r, 'a');
  away.state.covered = true; away.run(4000); away.state.covered = false; seen.run(4000); away.log.bytes = null; for (const r of [seen, away]) r.run(1200);
  const top = r => Math.max(0, ...(r.log.bytes ?? [])), size = r => (r.log.bytes ?? []).filter(v => v > 40).length;
  ok(away.g.diagnostics().wipe && top(seen) > 60 && Math.abs(top(away) - top(seen)) <= 3 && Math.abs(size(away) - size(seen)) <= size(seen) * 0.06, `wipe: ${top(away)}／255 on ${size(away)} cells after 4 s away, ${top(seen)} on ${size(seen)} watching`);
  // 剛淡完就回來（只停了一兩幀）：第一幀擦痕就要在
  const blink = rig(mod); drag(blink, 'a'); blink.state.covered = true; while (blink.frame() > 0); blink.state.covered = false; blink.frame(); ok(blink.u.uK > 0 && blink.u.uWipeOn === 1, `wipe: missing on the first frame back (${blink.u.uWipeOn})`);
  away.state.covered = true; away.run(20000); away.state.covered = false; away.run(300); ok(away.g.diagnostics().wipe === null, 'wipe: grown back after 20 s away');
  const h = rig(mod); ok(h.g.claims(20, 300), 'fog: a finger claims the glass'); h.g.rub('h', 40, 300); h.g.rub('h', 80, 300); h.frame(); h.state.covered = true; ok(!h.g.claims(20, 300), 'covered: a finger still claims the glass');
  h.run(200); h.g.rub('n', 40, 500); h.g.rub('n', 200, 500); h.run(600); h.g.rub('m', 40, 620); h.g.rub('m', 200, 620); h.run(100); h.state.covered = false; h.g.rub('h', 200, 300); h.run(1200);
  const rows = h.log.bytes ? [...h.log.bytes].reduce((m, v, i) => (v > 40 ? m.add(Math.floor(i / 96)) : m), new Set()) : new Set(); // 96 格寬；y 300 → 第 123 列附近、y 500 → 第 74 列、y 620 → 第 45 列附近（列從下往上數）
  ok([...rows].every(r => r > 100) && size(h) < 200, `covered: a finger wiped the glass (rows ${[...rows].join(',')}, ${size(h)} cells)`);
  return bad;
}
void test('讓開（node）：0.4 秒淡出、0.8 秒淡入、快速開關不跳；讓開中不畫、貼圖還回去、手指不擦；擦痕照經過的時間恢復', async () => { assert.deepEqual(nodeChecks(await load()), []); });

// ---- 真頁面：訊號只有一處 ----
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const SERVICES = ['merchant', 'kafra', 'refine', 'card_synthesis', 'job_change', 'auction', 'quests']; // 世界樹頁上的六個服務入口（轉蛋是另外一頁）＋世界樹頁自己
async function pageRun(served = {}) {
  const { chromium } = await import('playwright'), browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await context.route('http://localhost/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname), file = join(DASH, path === '/' ? 'index.html' : path);
      if (path === '/ro/client/rbl/scope.json') return route.fulfill({ contentType: 'application/json', body: '{"scope":{}}' });
      if (path === '/odin-rbl-bundle/odin-rbl-stage.js') return route.fulfill({ contentType: 'text/javascript', body: 'export const createRblStage = options => { globalThis.__stage = options; return null; };' }); // 舞台要素材：只看頁面交給它什麼
      if (served[path]) return route.fulfill({ contentType: TYPES[extname(path)], body: served[path] });
      if (path.includes('farm-map')) return; // 世界地圖等這份資料時就已經開著：不回，才不會因為讀不到又自己關掉
      if (path.startsWith('/api/') || !existsSync(file) || statSync(file).isDirectory()) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    });
    const page = await context.newPage(), out = { errors: [] }; page.on('pageerror', e => out.errors.push(String(e)));
    await page.goto('http://localhost/', { waitUntil: 'load' }); await page.waitForLoadState('networkidle', { timeout: 60000 });
    await page.evaluate(async () => {
      document.querySelector('#auth').classList.add('hidden'); document.querySelector('#game').classList.remove('hidden'); globalThis.getServiceEntryIdentity = () => 7;
      lastState = { character: { charId: 7 } }; // eslint-disable-line no-undef -- app.js 的角色（世界地圖要有角色才開得起來）
      window.__away = (await import('/lobby-stage.mjs')).sceneryCovered; // 頁面自己的那一份（同一個網址＝同一個模組）
      window.__tab = async name => { for (let i = 0; i < 200; i++) { document.querySelector(`[data-tab="${name}"]`).click(); await new Promise(r => setTimeout(r, 25)); if (document.getElementById(name)?.classList.contains('active')) return; } throw new Error(`the page did not open ${name}`); }; // 服務還在處理上一個時點了沒反應：再點
      window.__see = async () => { await new Promise(r => setTimeout(r, 30)); return window.__away(); };
    });
    const see = fn => page.evaluate(async src => { await (0, eval)(`(${src})`)(); return window.__see(); }, String(fn));
    const tab = name => page.evaluate(async n => { await window.__tab(n); return window.__see(); }, name);
    out.start = await tab('hunt'); out.services = {};
    for (const name of [...SERVICES, 'inventory', 'equipment', 'mail']) out.services[name] = [await tab(name), await tab('hunt')];
    out.windows = {
      character: [await see(() => document.querySelector('#topBarAvatar').click()), await see(() => document.querySelector('#topBarAvatar').click())],
      settings: [await see(() => document.querySelector('#topBarMore').click()), await see(() => document.querySelector('#topBarMore').click())],
      worldMap: [await see(async () => { document.querySelector('#openWorldMap').click(); for (let i = 0; i < 200 && document.querySelector('#worldMapOverlay').classList.contains('hidden'); i++) await new Promise(r => setTimeout(r, 25)); }), await see(() => document.querySelector('#closeWorldMap').click())],
      autoHunt: [await see(() => document.body.insertAdjacentHTML('beforeend', '<div class="hunt-settings hs-sheet-host"><div class="hs-sheet">選擇技能</div></div>')), await see(() => document.querySelector('.hs-sheet-host .hs-sheet').parentElement.remove())], // 掛機設定選技能那張（要角色資料才會自己出現，照 hunt-settings.js 的標記放）
      newWindow: [await see(() => document.body.insertAdjacentHTML('beforeend', '<div id="future" role="dialog" style="position:fixed;inset:20px">明年的新視窗</div>')), await see(() => document.querySelector('#future').remove())],
    };
    out.newService = [await see(() => { document.querySelector('#auction').insertAdjacentHTML('afterend', '<section id="bank" class="panel">明年的新服務</section>'); document.querySelectorAll('.panel').forEach(p => p.classList.remove('active')); document.querySelector('#bank').classList.add('active'); }), await tab('hunt')];
    out.small = { // 不算的：聊天列打開、聊天的顯示設定、小地圖、眼睛打開
      chat: await see(() => { for (const id of ['chatDockToggle', 'chatMenuToggle', 'chatFilterToggle']) document.getElementById(id).click(); }),
      chatShown: await page.evaluate(() => document.querySelector('#chatChannelSettings').getClientRects().length > 0),
      minimap: await see(() => document.querySelector('#minimap').closest('.minimap-wrap').classList.add('active')), eye: await see(() => document.querySelector('#log').closest('.combat-window').classList.add('odin-eye-open')) };
    out.wired = await page.evaluate(async () => { await loadOdinRblStage(); return typeof globalThis.__stage?.glassCovered === 'function' && globalThis.__stage.glassCovered === window.__away; }); // eslint-disable-line no-undef
    out.gacha = /"\/app\.js|odin-(rbl|glass|eye)/.test(read('poc/gacha-v1/live.html')); // 轉蛋入口（gacha-shell.mjs）整頁換到這裡
    return out;
  } finally { await browser.close(); }
}
function pageChecks(r) {
  const bad = r.errors.map(e => `page error: ${e}`), ok = (v, m) => { if (!v) bad.push(m); };
  ok(r.start === false, 'the hunt page with nothing open is scenery');
  for (const [k, [open, shut]] of Object.entries({ ...r.services, ...r.windows, newService: r.newService })) { ok(open === true, `${k}: open, the glass does not stand down`); ok(shut === false, `${k}: closed, the glass does not come back`); }
  ok(r.small.chatShown && r.small.chat === false, 'the chat and its own settings do not count'); ok(r.small.minimap === false && r.small.eye === false, `the minimap and the open eye do not count (${JSON.stringify(r.small)})`);
  ok(r.wired, 'the stage is given the one signal (app.js glassCovered)'); ok(!r.gacha, 'the gacha page has no lens glass of its own');
  return bad;
}
void test('讓開（真頁面）：每個服務、背包／裝備／信箱／角色／設定／世界地圖／掛機設定都讓開，關掉就回來；新的服務與視窗自動算；聊天、小地圖、眼睛本身不算；舞台拿的就是這一個訊號', { timeout: 180000 }, async t => {
  const r = await pageRun(); t.diagnostic(JSON.stringify(r)); assert.deepEqual(pageChecks(r), []);
});

const NODE_MUTANTS = {
  neverAway: ['active = on && (seen > 0 || !hide);', 'active = on;'],
  hardCut: ['(hide ? -dt / GLASS.away.outMs : dt / GLASS.away.inMs)', '(hide ? -1 : 1)'],
  backTooFast: ['inMs: 800,', 'inMs: 200,'],
  fadeNotDrawn: ['g.uniform1f(c.uK, p.k * seen);', 'g.uniform1f(c.uK, p.k);'],
  dropsNotFaded: ['k: Math.min(1, seen) * Math.min(1, 3 * p.k),', 'k: 1,'],
  keepsTargets: ['else if (!active) park();', 'else if (on && !active) { /* kept */ }'],
  dropsTheWipe: ['wipeTex = null; mask?.again(); rubs.clear(); };', 'wipeTex = mask = null; rubs.clear(); };'],
  wipeNotUploadedAgain: ['wipeTex = null; mask?.again(); rubs.clear(); };', 'wipeTex = null; rubs.clear(); };'],
  wipeStandsStill: ['mask.fade((t - fadeAt) / 1000 / (water ? GLASS.rub.rainS : GLASS.rub.fogS));', 'mask.fade(GLASS.rub.fadeMs / 1000 / GLASS.rub.fogS);'],
  claimsWhileAway: ['if (covered()) return false;', ''],
  rubsWhileFading: ['else { if (hide) rubs.clear(); stamp(t); }', 'else stamp(t);'],
  rubsWhileAway: ['mask?.again(); rubs.clear(); };', 'mask?.again(); };'],
  popsAfterPause: ['dt > GLASS.away.gapMs ? 0 :', 'false ? 0 :'],
};
const PAGE_MUTANTS = {
  servicesIgnored: ['lobby-stage.mjs', "!doc.getElementById('hunt')?.classList.contains('active') || windowShown", 'windowShown'],
  windowsIgnored: ['lobby-stage.mjs', ' || windowShown(doc, SCENERY_WINDOWS);', ';'],
  chatCounts: ['lobby-stage.mjs', "name !== '#chatChannelSettings' && ", ''],
  eyeCounts: ['lobby-stage.mjs', " && name !== '.odin-eye-open'", ''],
  neverRefreshed: ['lobby-stage.mjs', '    covered = isSceneryCovered(document);\n', ''],
  notWired: ['app.js', ' glassCovered: hallSeen = lobby.sceneryCovered,', ''],
};
const picked = name => !process.env.GLASS_AWAY_MUTANTS || process.env.GLASS_AWAY_MUTANTS.split(',').includes(name); // 分段跑；沒設＝全部
void test('讓開：每個變異都讓某一條變紅', { timeout: 900000 }, async t => {
  const survived = [], red = (name, bad) => { if (bad.length) t.diagnostic(`${name}: red (${bad.length}) ${bad[0].slice(0, 160)}`); else survived.push(name); };
  for (const [name, [from, to]] of Object.entries(NODE_MUTANTS)) if (picked(name)) red(name, nodeChecks(await load(swap('odin-glass.mjs', from, to))));
  for (const [name, [file, from, to]] of Object.entries(PAGE_MUTANTS)) if (picked(name)) red(name, pageChecks(await pageRun({ [`/${file}`]: swap(file, from, to) })));
  assert.deepEqual(survived, [], 'survived');
});
