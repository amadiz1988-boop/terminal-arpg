// G8L-211 搖桿帶動鏡頭（docs/cloud/stick-camera-follow.md 的「手感」九條）。上半：純算式，鏡頭照原廠 Camera.js update 的平滑（剩餘距離 × min(毫秒×0.006, 1) × 2）逐格推，
// 指令照 odin-explore.mjs「方向變了才送」。下半：真 Chromium、真的舞台與原廠 Camera（同 test-g211-odin-camera-drag.mjs 的接法）、真的搖桿，和試玩頁。
// 每項都有故意改壞會紅的一條（MUTANTS）：改的是記憶體裡的原始碼，不動檔案。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { stickDir } from '../ops/ro-stack/dashboard/odin-explore.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), SRC = 'odin-stick-follow.mjs';
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const change = (path, from, to) => { const text = read(path); assert.equal(text.split(from).length, 2, `變異的錨點不是剛好一處：${from}`); return text.replace(from, () => to); };
const load = text => import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
const M0 = await load(read(SRC));

// 拇指：deg 從正上方逆時針（左＝90），30 px
const at = deg => [-30 * Math.sin(deg * Math.PI / 180), -30 * Math.cos(deg * Math.PI / 180)];
const LEFT = at(90), UP = at(0), RIGHT = at(-90);
// thumb(t)：秒 → 位移，null＝放開；grab(t)：玩家的手指這一格把鏡頭轉幾度
function play(M, { thumb, secs, fps = 60, yaw = 0, grab = () => 0, tune }) {
  const lock = M.createLock(stickDir), turn = M.createTurn(tune), cam = { yaw, final: yaw }, sends = [], path = []; let want = null, down = false;
  for (let n = 0; n <= Math.round(secs * fps); n++) {
    const t = n / fps, p = thumb(t); let dir = null;
    if (p) { dir = lock.read(p[0], p[1], cam.yaw, down ? want : null, t * 1000); turn.aim(dir, true); down = true; } else if (down) { lock.reset(); turn.aim(null, false); down = false; }
    if (dir !== want) { want = dir; sends.push([+t.toFixed(3), dir]); }
    const pull = grab(t), next = n ? turn.frame(1 / fps, cam.yaw, cam.final, pull !== 0) : null; if (next !== null) cam.final = next;
    cam.final += pull; if (n) cam.yaw += (cam.final - cam.yaw) * Math.min(6 / fps, 1) * 2;
    path.push([t, cam.yaw, cam.final, want]);
  }
  return { sends, path, end: path.at(-1), when: t => path.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a)) };
}
const near = (a, b, by, why) => assert.ok(Math.abs(a - b) <= by, `${why}：${a}，要 ${b}±${by}`);

const CASES = {
  '按住左 10 秒走直線，不繞圈，只送一次': M => { const r = play(M, { thumb: () => LEFT, secs: 10 }); assert.deepEqual(r.sends, [[0, 2]]); near(r.end[1], 90, 0.1, '鏡頭面向西'); assert.ok(r.path.every(p => p[1] >= -0.01 && p[1] < 91), '沒有轉過頭'); },
  '左慢慢移到上：方向一格一格換，不跳': M => {
    const r = play(M, { thumb: t => at(90 - Math.min(90, Math.max(0, t - 2) * 30)), secs: 7 }), dirs = r.sends.map(s => s[1]);
    for (let i = 1; i < dirs.length; i++) assert.equal(Math.abs(M0.wrap((dirs[i] - dirs[i - 1]) * 45)), 45, JSON.stringify(r.sends));
    assert.ok(dirs.length <= 3, JSON.stringify(dirs)); near(M0.wrap(r.end[1] - r.end[3] * 45), 0, 0.5, '最後走的就是畫面正前方');
  },
  '拇指抖動（正負 8 度、鏡頭在轉）不亂送指令': M => { for (const base of [90, 45, 0, 27, 180]) { const r = play(M, { thumb: t => at(base + 8 * Math.sin(t * 40)), secs: 6 }); assert.equal(r.sends.length, 1, `${String(base)} 度：${JSON.stringify(r.sends)}`); } },
  '拇指推到正上方：鏡頭斜斜停著也走畫面正前方，不左右跳': M => { const r = play(M, { thumb: t => at(15 * Math.sin(t * 9)), secs: 5, yaw: 67 }); assert.deepEqual(r.sends, [[0, 1]]); const m = play(M, { thumb: () => UP, secs: 3, yaw: 0, grab: t => (t > 1 && t < 2 ? 1.5 : 0) }); near(m.end[3] * 45, m.end[1], 32.5, '手指把鏡頭轉走，人跟著走新的正前方'); },
  '跨 180 度走短邊': M => {
    for (const [yaw, thumb, goal] of [[135, at(90), 225], [170, at(90), 270], [-170, RIGHT, -270], [-45, at(-90), -135]]) {
      const r = play(M, { thumb: () => thumb, secs: 4, yaw }), all = r.path.map(p => p[1]); near(r.end[1], goal, 0.2, `從 ${String(yaw)}`); assert.ok(Math.max(...all) - Math.min(...all) < 102, '沒有繞遠路');
    }
  },
  '玩家用手指轉鏡頭：這次按住不再自動轉，放開再按才恢復；走的方向不變': M => {
    const r = play(M, { thumb: t => (t > 4 && t < 4.2 ? null : LEFT), secs: 7, grab: t => (t > 0.5 && t < 0.8 ? -2 : 0) }), a = r.when(1.3), b = r.when(3.9); near(a[2], b[2], 0.01, '手動之後鏡頭不動');
    assert.deepEqual(r.sends.slice(0, 2).map(s => s[1]), [2, null]); assert.ok(Math.abs(r.end[1] - b[1]) > 40, '再按下恢復');
    const reset = play(M, { thumb: () => LEFT, secs: 3, grab: t => (Math.abs(t - 1) < 0.004 ? -40 : 0) }); near(reset.end[2], reset.when(1.1)[2], 0.01, '一下就好的（連點回正）也算手動');
  },
  '快速左右來回不甩鏡頭': M => { const r = play(M, { thumb: t => (Math.floor(t / 0.18) % 2 ? RIGHT : LEFT), secs: 5 }), all = r.path.map(p => p[1]); assert.ok(Math.max(...all.map(Math.abs)) < 0.5, `最多轉了 ${Math.max(...all.map(Math.abs))}`); const wide = play(M, { thumb: t => (Math.floor(t / 0.6) % 2 ? RIGHT : LEFT), secs: 0.9 }); near(wide.when(0.9)[2], wide.when(0.88)[2], 0.2, '反方向：先慢慢停下來'); assert.ok(wide.path.every((p, i) => !i || p[2] >= wide.path[i - 1][2] - 1e-9) && wide.end[2] < 45, '不甩回去、不繼續衝'); },
  '低幀率和高幀率轉得一樣快': M => { for (const secs of [0.6, 1, 1.4]) { const all = [10, 20, 30, 60, 120].map(fps => play(M, { thumb: () => LEFT, secs, fps }).end[2]); assert.ok(Math.max(...all) - Math.min(...all) < 1.5, `${secs} 秒：${all.join(' ')}`); } },
  '停 0.2 秒才轉、慢進慢出、最快每秒 90 度、轉 90 度約 1.2～1.5 秒；點一下不轉': M => {
    const r = play(M, { thumb: () => LEFT, secs: 3, fps: 120 }), start = r.path.find(p => p[1] > 0.05)[0], end = r.path.find(p => p[1] > 89)[0], v = r.path.slice(1).map((p, i) => (p[1] - r.path[i][1]) * 120);
    assert.ok(start >= 0.2 && start < 0.27, `開始 ${start}`); assert.ok(end - 0.2 >= 1.2 && end - 0.2 <= 1.5, `轉了 ${end - 0.2} 秒`); near(Math.max(...v), 90, 2, '最快'); assert.ok(Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]))) < 4, '沒有突然起步或煞車');
    assert.equal(play(M, { thumb: t => (t < 0.15 ? LEFT : null), secs: 2 }).end[1], 0, '點一下'); const half = play(M, { thumb: t => (t < 0.8 ? LEFT : null), secs: 3 }); assert.ok(half.end[1] > 30 && half.end[1] < 70, `放開慢慢停 ${half.end[1]}`);
  },
  '相差 10 度內不轉；往畫面下方（左右 45 度內）走不轉': M => { near(play(M, { thumb: () => UP, secs: 3, yaw: 9 }).end[1], 9, 1e-6, '9 度'); near(play(M, { thumb: () => UP, secs: 3, yaw: 12 }).end[1], 0, 0.1, '12 度'); for (const d of [180, 135, -135]) assert.equal(play(M, { thumb: () => at(d), secs: 3 }).end[1], 0, `${d}`); },
  '突然大幅改變：照當下鏡頭重算；經過中心也是': M => { const r = play(M, { thumb: t => (t < 3 ? LEFT : RIGHT), secs: 3.1 }); assert.deepEqual(r.sends.map(s => s[1]), [2, 0], '鏡頭面向西時推右＝往北'); const c = play(M, { thumb: t => (t < 3 ? LEFT : t < 3.1 ? [0, 0] : LEFT), secs: 3.2 }); assert.deepEqual(c.sends.map(s => s[1]), [2, null, 4]); },
};
for (const [name, run] of Object.entries(CASES)) void test(name, () => run(M0));
const MUTANTS = [
  ['每次都照現在的鏡頭算（會繞圈）', 'if (cam === null ||', 'if (true ||', '按住左 10 秒走直線，不繞圈，只送一次'],
  ['慢慢移也當成突然', 'flick: 60', 'flick: 1', '左慢慢移到上：方向一格一格換，不跳'],
  ['忘了正在走的方向', 'return pick(dx, dy, cam, held);', 'return pick(dx, dy, cam, null);', '拇指抖動（正負 8 度、鏡頭在轉）不亂送指令'],
  ['正上方不管畫面', 'front: 22.5', 'front: -1', '拇指推到正上方：鏡頭斜斜停著也走畫面正前方，不左右跳'],
  ['不走短邊', 'wrap(to * 45 - x), want', '(to * 45 - x), want', '跨 180 度走短邊'],
  ['手動不優先', 'quiet(); yours = true; }', 'quiet(); wrote = null; }', '玩家用手指轉鏡頭：這次按住不再自動轉，放開再按才恢復；走的方向不變'],
  ['反方向不停下來重新等', 'apart(dir, to) > 1', 'apart(dir, to) > 9', '快速左右來回不甩鏡頭'],
  ['每格轉固定的量', 'let t = Math.min(0.25, Math.max(0, dt));', 'let t = 1 / 60;', '低幀率和高幀率轉得一樣快'],
  ['不等 0.2 秒', 'wait: 0.2', 'wait: 0', '停 0.2 秒才轉、慢進慢出、最快每秒 90 度、轉 90 度約 1.2～1.5 秒；點一下不轉'],
  ['硬起步', 'gain: 300', 'gain: 30000', '停 0.2 秒才轉、慢進慢出、最快每秒 90 度、轉 90 度約 1.2～1.5 秒；點一下不轉'],
  ['往下走也轉', '>= 3 ||', '>= 9 ||', '相差 10 度內不轉；往畫面下方（左右 45 度內）走不轉'],
  ['小角度也轉', 'still: 10', 'still: 0', '相差 10 度內不轉；往畫面下方（左右 45 度內）走不轉'],
  ['突然改變不重算', 'flick: 60', 'flick: 999', '突然大幅改變：照當下鏡頭重算；經過中心也是'],
];
for (const [why, from, to, name] of MUTANTS) void test(`改壞會紅：${why}`, async () => { const M = await load(change(SRC, from, to)); assert.throws(() => CASES[name](M), { code: 'ERR_ASSERTION' }); });

void test('開關：預設關；?follow=1 打開；減少動態效果時預設關；按過的記得', async () => {
  const view = (search, kept, calm) => ({ location: { search }, localStorage: { getItem: () => kept, setItem() {} }, matchMedia: () => ({ matches: calm }), CustomEvent: class {}, dispatchEvent() {} }), on = (...a) => M0.followOn(view(...a.slice(0, 3)), a[3]);
  assert.deepEqual([on('', null, false), on('?follow=1', null, false), on('?follow=1', 'off', true), on('?nofollow=1', null, false), on('', 'on', true), on('', 'off', false, true), on('', null, false, true), on('', null, true, true)], [false, true, true, false, true, false, true, false]);
  const M = await load(`${read(SRC)}\n// 另一份`); M.followSet(view('?follow=1'), false); assert.equal(M.followOn(view('?follow=1', 'on', false)), false, '這一頁按過關，網址不再打開');
});

// ---- 真的舞台 ----
let browser;
before(async () => { browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}); });
after(async () => { await browser?.close(); });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"><body style="margin:0">
<section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:390px;height:844px;margin:0;padding:0"><div class="console" id="log" style="position:absolute;inset:0"></div></section><script type="module">
try {
  const V = '/vendor/rbl/', load = f => import(V + f).then(m => m.default);
  const { createRblStage } = await import('/odin-rbl-stage.mjs'), { createOdinExplore } = await import('/odin-explore.mjs');
  const [MapRenderer, Camera, PathFinding] = await Promise.all(['Renderer/MapRenderer.js', 'Renderer/Camera.js', 'Utils/PathFinding.js'].map(load));
  const stage = createRblStage({ scope: { maps: ['prontera', 'geffen'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  document.getElementById('win').append(stage.canvas); stage.size(390, 844, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open(), self = { id: 10, kd: 'pc', cls: 0, x: 150, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] };
  window.enterMap = map => { feed.feed(undefined, { k: 'base', map, self }); PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); MapRenderer.onLoad(); };
  enterMap('prontera'); setInterval(() => Camera.update(Date.now()), 16);
  document.documentElement.classList.add('odin-fs'); window.sent = [];
  window.x = createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', camera: () => stage.cameraDirection(), storage: { getItem: () => '1' },
    look: (a, b) => stage.cameraLook(a, b), drone: () => stage.drone(), post: (_c, b) => { sent.push([b.dir ?? null, performance.now()]); return Promise.resolve({}); },
    follow: { yaw: () => stage.cameraYaw(), turn: (d, h) => stage.cameraFollow(d, h) } });
  x.update({ allowed: true, dir: null, near: [] }); Object.assign(window, { Camera, stage, ready: true });
} catch (error) { window.ready = String(error.stack); }
</script>`;
async function open(run, { query = '?follow=1', overrides = {}, page: html = null, calm = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: calm ? 'reduce' : 'no-preference' }), page = await ctx.newPage(), asked = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)); asked.push(path);
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    if (rblKeyOfPath(`/${path}`)) return route.fulfill({ status: 404, body: '' });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: overrides[path] ?? read(path) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.clock.install({ time: 1e12 });
  try {
    await page.goto(`http://localhost/${html ?? ''}${query}`);
    if (!html) { await page.waitForFunction(() => window.ready, null, { timeout: 30000, polling: 100 }); assert.equal(await page.evaluate(() => window.ready), true); }
    await page.clock.pauseAt(1e12 + 60000);
    return await run(page, { asked, errors });
  } finally { await ctx.close(); }
}
const ring = page => page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
const push = async (page, [dx, dy]) => { const c = await ring(page); await page.mouse.move(c.x + dx, c.y + dy); await page.mouse.down(); return c; };
const cam = page => page.evaluate(() => ({ yaw: window.Camera.angle[1], pitch: window.Camera.angle[0], zoom: window.Camera.zoomFinal, dirs: window.sent.map(s => s[0]) }));
const STAGE = {
  walk: async page => { // 按左 10 秒：原廠鏡頭轉到 90、走一個方向；高低遠近不動；按下當下就送
    const was = await cam(page); await push(page, LEFT); assert.equal((await cam(page)).dirs.length, 1, '按下的那一刻就送出，不等鏡頭'); await page.clock.runFor(10100);
    const now = await cam(page); near(now.yaw, 90, 0.5, '原廠鏡頭'); assert.deepEqual([...new Set(now.dirs)], [2], '只有西（每 5 秒一次的保活也是西）'); near(now.pitch, was.pitch, 1e-3, '高低'); assert.equal(now.zoom, was.zoom);
    await page.mouse.up(); await page.clock.runFor(400); assert.equal((await cam(page)).dirs.at(-1), null);
  },
  lap: async page => { // 每次放開再按左：西、南、東、北…繞兩圈，角度收在一圈內、不倒轉
    for (let i = 1; i <= 9; i++) { const a = (await cam(page)).yaw; await push(page, LEFT); let peak = 0; for (let k = 0; k < 9; k++) { await page.clock.runFor(200); peak = Math.max(peak, Math.abs((((await cam(page)).yaw - a) % 360 + 360) % 360)); } await page.mouse.up(); await page.clock.runFor(300); assert.ok(peak < 92, `第 ${i} 次轉到 ${peak}`); const n = await cam(page); near((((n.yaw - 90 * i) % 360) + 540) % 360 - 180, 0, 1, `第 ${i} 次`); assert.ok(Math.abs(n.yaw) < 330); }
  },
  finger: async page => { await push(page, LEFT); await page.clock.runFor(500); await page.evaluate(() => { window.stage.cameraLook(300, 300); window.stage.cameraLook(330, 300); }); await page.clock.runFor(32); await page.evaluate(() => window.stage.cameraLook(null)); await page.clock.runFor(600); const a = (await cam(page)).yaw; await page.clock.runFor(2000); const b = await cam(page); near(b.yaw, a, 0.1, '手動之後不再自動轉'); assert.deepEqual(b.dirs, [2]); await page.mouse.up(); },
  map: async page => { await push(page, LEFT); await page.clock.runFor(800); await page.evaluate(() => window.enterMap('geffen')); await page.clock.runFor(1500); near((await cam(page)).yaw, 0, 0.5, '換地圖歸零，不接著轉'); await page.mouse.up(); await page.clock.runFor(300); await push(page, LEFT); await page.clock.runFor(2500); near((await cam(page)).yaw, 90, 0.5, '再按下照常'); await page.mouse.up(); },
  keys: async page => { await page.keyboard.down('KeyA'); await page.clock.runFor(2500); const n = await cam(page); near(n.yaw, 90, 0.5, 'A'); assert.deepEqual(n.dirs, [2]); await page.keyboard.up('KeyA'); await page.clock.runFor(300); assert.deepEqual((await cam(page)).dirs, [2, null]); await page.keyboard.down('KeyS'); await page.clock.runFor(1500); const s = await cam(page); near(s.yaw, 90, 0.5, 'S 不轉'); assert.equal(s.dirs.at(-1), 6); await page.keyboard.up('KeyS'); },
  still: async page => { await push(page, LEFT); await page.clock.runFor(3000); const n = await cam(page); near(n.yaw, 0, 1e-6, '鏡頭不動'); assert.deepEqual(n.dirs, [2]); await page.mouse.up(); },
  windowed: async page => { await page.evaluate(() => document.documentElement.classList.remove('odin-fs')); await STAGE.still(page); },
  afk: async page => { await push(page, LEFT); await page.clock.runFor(600); await page.evaluate(() => window.x.update({ allowed: false, dir: null, near: [] })); await page.clock.runFor(900); const a = (await cam(page)).yaw; await page.clock.runFor(1500); near((await cam(page)).yaw, a, 0.1, '掛機：停下來'); assert.ok(a < 60); await page.mouse.up(); },
  director: async page => { await page.evaluate(() => { window.stage.immersive(true); }); assert.equal(await page.evaluate(() => window.stage.cameraYaw()), null, '沉浸運鏡開著：不是玩家的鏡頭'); },
};
const QUERY = { still: '' };
const PAGES = []; // 各開各的頁面，互不相干：四個一起跑
for (const [name, run] of Object.entries(STAGE)) PAGES.push([`真的舞台 ${name}`, () => open(run, { query: QUERY[name] ?? '?follow=1' })]);
const BROKEN = [
  ['舞台不推鏡頭', 'odin-look-stage.mjs', 'if (yaw !== null) {', 'if (false) {', 'walk'],
  ['一圈不退', 'odin-look-stage.mjs', 'yaw > 270 ? -360', 'yaw > 9999 ? -360', 'lap'],
  ['換圖不清', 'odin-look-stage.mjs', 'reset() { turn.cancel(); ', 'reset() { ', 'map', "if (held && !yours && (finger || (wrote !== null && Math.abs(wrap(final - wrote)) > 0.01)))", 'if (held && !yours && finger)'],
  ['預設開', SRC, 'DEFAULT_ON = false', 'DEFAULT_ON = true', 'still'],
  ['視窗裡也轉', 'odin-explore.mjs', '&& screen() ? follow.yaw()', '? follow.yaw()', 'windowed'],
  ['掛機不放手', 'odin-explore.mjs', "    unlead();\n    zone.classList.remove('is-float');", "    zone.classList.remove('is-float');", 'afk'],
  ['鍵盤沒接', 'odin-explore.mjs', 'if (led !== undefined) steer(led); else if (pointer === null', 'if (pointer === null', 'keys', null, null, 'pointer !== null ? lead(sx, sy) : leadKeys()', 'pointer !== null ? lead(sx, sy) : undefined'],
  ['導演的鏡頭也當成玩家的', 'odin-hunt-stage.mjs', 'heading: () => (wanted || drone.on() ? null : tilt.heading())', 'heading: () => tilt.heading()', 'director'],
];
for (const [why, file, from, to, name, also, alsoTo, more, moreTo] of BROKEN) PAGES.push([`改壞會紅：${why}`, async () => {
  let text = change(file, from, to); if (more) { assert.equal(text.split(more).length, 2); text = text.replace(more, () => moreTo); }
  await assert.rejects(open(STAGE[name], { query: QUERY[name] ?? '?follow=1', overrides: { [file]: text, ...(also ? { [SRC]: change(SRC, also, alsoTo) } : {}) } }), { code: 'ERR_ASSERTION' });
}]);

PAGES.push(['試玩頁：免登入、零請求、同一支搖桿、四種速度可切換', () => open(async (page, { asked, errors }) => {
  const seen = () => page.evaluate(() => ['going', 'facing', 'count'].map(id => document.getElementById(id).textContent)); await page.clock.runFor(100); assert.deepEqual(await seen(), ['停', '北', '0']);
  const c = await push(page, LEFT); await page.clock.runFor(1800); assert.deepEqual(await seen(), ['西', '西', '1']); await page.mouse.up(); await page.clock.runFor(300); assert.equal((await seen())[0], '停');
  await page.getByLabel('不跟轉').check(); await page.mouse.move(c.x + LEFT[0], c.y + LEFT[1]); await page.mouse.down(); await page.clock.runFor(1800); assert.deepEqual((await seen()).slice(0, 2), ['南', '西'], '不跟轉：鏡頭留在西'); await page.mouse.up();
  assert.deepEqual(errors, []); assert.ok(asked.every(p => /\.(html|mjs|js|css)$/.test(p)), String(asked.filter(p => !/\.(html|mjs|js|css)$/.test(p)))); assert.doesNotMatch(read('stick-follow-lab.html'), /<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)/);
}, { page: 'stick-follow-lab.html', query: '' })]);
void test('瀏覽器', { concurrency: 4, timeout: 300000 }, t => Promise.all(PAGES.map(([name, run]) => t.test(name, { timeout: 90000 }, run))));
