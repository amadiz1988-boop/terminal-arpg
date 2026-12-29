// G8L-211 搖桿帶動鏡頭（docs/g211/stick-follow.md：按住就持續轉）。上半：純算式，鏡頭照原廠 Camera.js update 的平滑（剩餘距離 × min(毫秒×0.006, 1) × 2）逐格推，
// 指令照 odin-explore.mjs「方向變了才送」。下半：真 Chromium、真的舞台與原廠 Camera（同 test-g211-odin-camera-drag.mjs 的接法）、真的搖桿，和試玩頁。
// 每項都有故意改壞會紅的一條（MUTANTS）：改的是記憶體裡的原始碼，不動檔案。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { stickDir } from '../ops/ro-stack/dashboard/odin-explore.mjs';
import { indoorMap } from '../ops/ro-stack/dashboard/odin-look.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), SRC = 'odin-stick-follow.mjs';
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const change = (path, from, to) => { const text = read(path); assert.equal(text.split(from).length, 2, `變異的錨點不是剛好一處：${from}`); return text.replace(from, () => to); };
const load = text => import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
const M0 = await load(read(SRC));

// 拇指：deg 從正上方逆時針（左＝90），30 px
const at = deg => [-30 * Math.sin(deg * Math.PI / 180), -30 * Math.cos(deg * Math.PI / 180)];
const LEFT = at(90), UP = at(0), RIGHT = at(-90);
// thumb(t)：秒 → 位移，null＝放開；grab(t)：玩家的手指這一格把鏡頭轉幾度。人物每 150 毫秒走一格（x 東、y 北）。path：[秒, 鏡頭, 目標, 走的方向, x, y]
function play(M, { thumb, secs, fps = 60, yaw = 0, grab = () => 0 }) {
  const grip = M.createGrip(stickDir), turn = M.createTurn(), cam = { yaw, final: yaw }, sends = [], path = []; let want = null, down = false, x = 0, y = 0;
  for (let n = 0; n <= Math.round(secs * fps); n++) {
    const t = n / fps, p = thumb(t), pull = grab(t), next = n ? turn.frame(1 / fps, cam.final, pull !== 0) : null; let dir = null; // 先畫過去這一格，再讀現在的拇指
    if (next !== null) cam.final = next; cam.final += pull; if (n) cam.yaw += (cam.final - cam.yaw) * Math.min(6 / fps, 1) * 2;
    if (p) { dir = grip.read(p[0], p[1], turn.rest(cam.final)); turn.aim(dir === null ? null : M.thumbDeg(...p), true); down = true; } else if (down) { grip.reset(); turn.aim(null, false); down = false; }
    if (dir !== want) { want = dir; sends.push([+t.toFixed(3), dir]); }
    if (want !== null && n) { x -= Math.sin(want * Math.PI / 4) / 0.15 / fps; y += Math.cos(want * Math.PI / 4) / 0.15 / fps; }
    path.push([t, cam.yaw, cam.final, want, x, y]);
  }
  return { sends, path, end: path.at(-1), when: t => path.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a)) };
}
const near = (a, b, by, why) => assert.ok(Math.abs(a - b) <= by, `${why}：${a}，要 ${b}±${by}`);
const rate = (M, deg) => { const r = play(M, { thumb: () => at(deg), secs: 2 }); return (r.end[2] - r.when(1)[2]) / (r.end[0] - r.when(1)[0]); }; // 轉穩之後每秒幾度
const steps = r => r.sends.map((s, i) => (i ? M0.wrap((s[1] - r.sends[i - 1][1]) * 45) : 0)).slice(1);

const CASES = {
  '按住右 10 秒：一直往右轉，每一格都平滑，人物走出大弧線': M => {
    const r = play(M, { thumb: () => RIGHT, secs: 10 }), v = r.path.slice(1).map((p, i) => (r.path[i][1] - p[1]) * 60);
    assert.ok(v.every(x => x >= -1e-9), '不倒轉'); assert.ok(v.slice(30).every(x => x > 40), '半秒後沒有停過'); near(-r.end[2], 55 * (10 - 0.1 - 0.1 - 0.1), 1, '總共轉了');
    assert.ok(Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]))) < 3.5, `沒有突然起步、煞車或抖一下 ${Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i])))}`);
    const seg = r.path.filter(p => p[0] >= 1), xs = seg.map(p => p[4]), ys = seg.map(p => p[5]), cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, far = seg.map(p => Math.hypot(p[4] - cx, p[5] - cy));
    assert.ok(Math.min(...far) > 5.8 && Math.max(...far) < 8, `繞著同一點走，離圓心 ${Math.min(...far).toFixed(2)}～${Math.max(...far).toFixed(2)} 格（算出來是 6.9）`);
  },
  '人物每 45 度換一次方向，一格一格換，換的時候和拇指最多差半格多一點': M => {
    for (const deg of [30, 45, 58, 62, 66, 70, 75, 90, 105, 125, 140, -45, -64, -90, -125]) {
      const r = play(M, { thumb: () => at(deg), secs: 14 }), on = stickDir(...at(deg)) * 45; assert.ok(steps(r).every(d => d === Math.sign(deg) * 45), `${deg} 度：${JSON.stringify(r.sends)}`);
      if (Math.abs(deg) === 90) assert.ok(r.sends.length > 12); assert.ok(r.path.slice(30).every(p => Math.abs(M0.wrap(p[3] * 45 - p[1] - on)) < 22.5 + 9), `${deg} 度：人物在畫面上的方向跟著拇指`);
    }
  },
  '轉速照拇指偏多少：正上方不轉、斜前方慢、正左正右最快、斜後方更慢、正下方不轉': M => {
    for (const deg of [0, 10, -22, 151, 180, -165]) { const r = play(M, { thumb: () => at(deg), secs: 5, yaw: 7 }); assert.equal(r.end[1], 7, `${deg} 度不轉`); assert.equal(r.sends.length, 1); }
    const v = [30, 45, 60, 75, 90].map(d => rate(M, d)); assert.ok(v.every((x, i) => !i || x > v[i - 1]), `越偏越快 ${v.join(' ')}`); near(v[1], 14, 3, '斜前方'); near(v[4], 55, 0.01, '正左'); near(rate(M, -90), -55, 0.01, '正右');
    assert.ok(rate(M, 135) > 2 && rate(M, 135) < v[1], '斜後方轉得慢');
  },
  '停 0.1 秒才轉；點一下不轉；慢慢加快；放開 0.3 秒平順停下': M => {
    const r = play(M, { thumb: t => (t < 3 ? LEFT : null), secs: 5, fps: 120 }), goal = t => r.when(t)[2], start = r.path.find(p => p[2] > 0)[0]; assert.ok(start >= 0.1 && start < 0.12, `開始 ${start}`);
    assert.equal(play(M, { thumb: t => (t < 0.09 ? LEFT : null), secs: 2 }).end[1], 0, '點一下'); assert.ok(play(M, { thumb: t => (t < 0.15 ? LEFT : null), secs: 2 }).end[1] < 1, '按久一點點也看不出來');
    const seen = t => (r.when(t + 0.05)[1] - r.when(t)[1]) / 0.05; assert.ok(seen(0.15) < 5 && seen(0.3) > 10 && seen(0.3) < 45 && seen(0.7) > 50, `畫面起步 ${[0.15, 0.3, 0.7].map(seen)}`); near(goal(5) - goal(3), 5.5, 0.5, '放開後滑一點點'); assert.ok(goal(3.1) - goal(3) > 2.5, '不是一格停住'); assert.ok(goal(5) - goal(3.3) < 0.4, '0.3 秒後停好');
  },
  '放開後不再送方向': M => { for (let end = 1; end < 3; end += 0.07) { const r = play(M, { thumb: t => (t < end ? LEFT : null), secs: 5 }); assert.equal(r.sends.at(-1)[1], null); assert.equal(r.sends.filter(s => s[1] === null).length, 1); } },
  '放開再推正上方：照鏡頭停下來的方向走，不左右換': M => { for (let end = 1; end < 3; end += 0.07) { const r = play(M, { thumb: t => (t < end ? LEFT : UP), secs: 5 }), up = r.sends.filter(s => s[0] >= end); assert.equal(up.length, 1, `${end}：${JSON.stringify(up)}`); assert.ok(Math.abs(M0.wrap(up[0][1] * 45 - r.end[1])) <= 25.5); } },
  '按住不放每秒最多 3 次指令（拇指會抖）': M => { for (const deg of [30, 60, 75, 90, 120]) { const r = play(M, { thumb: t => at(deg + 6 * Math.sin(t * 40)), secs: 20 }), ts = r.sends.map(s => s[0]); assert.ok(ts.every((t, i) => i < 3 || t - ts[i - 3] > 1), `${deg}：${ts}`); } },
  '拇指抖動不亂送指令；鏡頭在中線上晃也不換': M => {
    for (const base of [0, 10, 180, 165]) { const r = play(M, { thumb: t => at(base + 8 * Math.sin(t * 40)), secs: 6 }); assert.equal(r.sends.length, 1, `${base} 度：${JSON.stringify(r.sends)}`); }
    assert.equal(play(M, { thumb: () => UP, secs: 4, yaw: 22.5, grab: t => 2 * Math.cos(t * 60) }).sends.length, 1);
  },
  '快速左右來回不甩鏡頭': M => {
    const swing = every => { const r = play(M, { thumb: t => (Math.floor(t / every) % 2 ? RIGHT : LEFT), secs: 6 }); return { ...r, all: r.path.map(p => p[1]) }; };
    for (const every of [0.1, 0.18, 0.3]) { const { all, path } = swing(every); assert.ok(Math.max(...all) - Math.min(...all) < 10, `每 ${every} 秒換邊：晃了 ${Math.max(...all) - Math.min(...all)} 度`); assert.ok(path.every((p, i) => !i || Math.abs(p[1] - path[i - 1][1]) * 60 <= 55.01)); }
    const v = swing(1).path.map((p, i, a) => (i ? (p[1] - a[i - 1][1]) * 60 : 0)); assert.ok(v.every((x, i) => !i || Math.abs(x - v[i - 1]) < 9), `換邊時先慢下來再往另一邊 ${Math.max(...v.map((x, i) => (i ? Math.abs(x - v[i - 1]) : 0)))}`);
  },
  '每秒 30、60、120 格結果一致': M => {
    for (const deg of [90, -45]) for (const secs of [0.4, 3, 10]) {
      const all = [30, 60, 120].map(fps => play(M, { thumb: t => (t < secs ? at(deg) : null), secs: secs + 0.5, fps })), ends = all.map(r => r.end[2]); assert.ok(Math.max(...ends) - Math.min(...ends) < 1, `${deg} 度 ${secs} 秒：${ends.join(' ')}`);
      for (const r of all) { assert.deepEqual(r.sends.map(s => s[1]), all[0].sends.map(s => s[1])); r.sends.forEach((s, i) => near(s[0], all[0].sends[i][0], 0.06, '換方向的時間')); }
    }
  },
  '點到中心：停，不送方向': M => { const r = play(M, { thumb: t => (t < 1 ? LEFT : [0, 0]), secs: 3 }); assert.equal(r.sends.at(-1)[1], null); near(r.when(1.4)[2], r.end[2], 0.2, '停'); },
  '玩家用手指轉鏡頭：這次按住不再自動轉，走的方向照新的鏡頭；放開再按才恢復': M => {
    const r = play(M, { thumb: t => (t > 4 && t < 4.2 ? null : LEFT), secs: 7, grab: t => (t > 0.5 && t < 0.8 ? -4 : 0) }), a = r.when(1.3), b = r.when(3.9); near(a[2], b[2], 0.01, '手動之後鏡頭不動');
    near(M0.wrap(b[3] * 45 - b[1] - 90), 0, 25.5, '往新畫面的左邊走'); assert.ok(r.end[1] - b[1] > 100, '再按下恢復');
    const reset = play(M, { thumb: () => LEFT, secs: 3, grab: t => (Math.abs(t - 1) < 0.004 ? -40 : 0) }); near(reset.end[2], reset.when(1.1)[2], 0.01, '一下就好的（連點回正）也算手動');
  },
};
for (const [name, run] of Object.entries(CASES)) void test(name, () => run(M0));
const HOLD = '按住右 10 秒：一直往右轉，每一格都平滑，人物走出大弧線', STEP = '人物每 45 度換一次方向，一格一格換，換的時候和拇指最多差半格多一點', RATE = '轉速照拇指偏多少：正上方不轉、斜前方慢、正左正右最快、斜後方更慢、正下方不轉', EASE = '停 0.1 秒才轉；點一下不轉；慢慢加快；放開 0.3 秒平順停下';
const MUTANTS = [
  ['轉滿 90 度就停（使用者回報的那個）', 'const t = Math.min(0.25, Math.max(0, dt)), want = held ?', 'const t = Math.min(0.25, Math.max(0, dt)), want = held && Math.abs(final) < 90 ?', HOLD],
  ['走的方向鎖在按下那一刻', 'if (cam === null || Math.abs(wrap(cam * 45 - yaw)) > 22.5 + FOLLOW.slack)', 'if (cam === null)', HOLD],
  ['每 100 毫秒才轉一次', 'const t = Math.min(0.25, Math.max(0, dt))', 'const t = (this.n = (this.n ?? 0) + 1) % 6 ? 0 : 0.1', HOLD],
  ['拇指的防抖用世界方向', 'thumb = pick(dx, dy, 0, thumb);\n', 'const c0 = ((Math.round(yaw / 45) % 8) + 8) % 8; const w = pick(dx, dy, c0, thumb === null ? null : (thumb + cam) % 8); thumb = w === null ? null : (w - c0 + 8) % 8; if (w !== null) cam = c0;\n', STEP],
  ['等鏡頭轉過去才換方向', 'rest: final => final + v * FOLLOW.ease', 'rest: final => final - v * 0.3', STEP],
  ['正上方也轉', 'front: 22.5', 'front: 0', RATE],
  ['正下方也轉', 'back: 30', 'back: 0', RATE],
  ['拇指偏多少都一樣快', 'Math.sign(deg) * smooth(', 'Math.sign(deg) * Math.ceil(', RATE],
  ['左右相反', 'goal = deg === null ? 0 : FOLLOW.max * share(deg)', 'goal = deg === null ? 0 : -FOLLOW.max * share(deg)', RATE],
  ['速度不是定案的 55', 'max: 55', 'max: 80', RATE],
  ['不等 0.1 秒', 'wait: 0.1', 'wait: 0', EASE],
  ['沒有慢慢加速', 'ramp: 0.2', 'ramp: 0.001', EASE],
  ['硬起步、硬停', 'ease: 0.1', 'ease: 0.001', EASE],
  ['放開還在轉', 'want = held ? goal', 'want = held || v ? goal', EASE],
  ['照現在的角度走，鏡頭滑一下又換一次', 'rest: final => final + v * FOLLOW.ease', 'rest: final => final', '放開再推正上方：照鏡頭停下來的方向走，不左右換'],
  ['中線上來回換', 'slack: 3', 'slack: -3', '拇指抖動不亂送指令；鏡頭在中線上晃也不換'],
  ['拇指不防抖', 'pick(dx, dy, 0, thumb)', 'pick(dx, dy, 0, null)', '按住不放每秒最多 3 次指令（拇指會抖）'],
  ['換邊直接甩過去', '1 - Math.exp(-t / FOLLOW.ease)', '1', '快速左右來回不甩鏡頭'],
  ['每格轉固定的量', 'const t = Math.min(0.25, Math.max(0, dt))', 'const t = 1 / 60', '每秒 30、60、120 格結果一致'],
  ['手動不優先', '> 0.01))) yours = true;', '> 0.01))) wrote = null;', '玩家用手指轉鏡頭：這次按住不再自動轉，走的方向照新的鏡頭；放開再按才恢復'],
  ['放開又送方向', 'if (thumb === null) { cam = null; return null; }', 'if (thumb === null) { cam = null; return 0; }', '點到中心：停，不送方向'],
];
for (const [why, from, to, name] of MUTANTS) void test(`改壞會紅：${why}`, async () => { const M = await load(change(SRC, from, to)); assert.throws(() => CASES[name](M), { code: 'ERR_ASSERTION' }); });

void test('開關：預設開，系統的減少動態效果不影響；?follow=1 打開；按過的記得', async () => {
  const view = (search, kept, calm) => ({ location: { search }, localStorage: { getItem: () => kept, setItem() {} }, matchMedia: () => ({ matches: calm }), CustomEvent: class {}, dispatchEvent() {} }), on = (...a) => M0.followOn(view(...a));
  assert.deepEqual([on('', null, false), on('', null, true), on('?follow=1', null, true), on('?follow=1', 'off', true), on('?nofollow=1', null, true), on('', 'on', true), on('', 'off', false), on('', 'off', true)], [true, true, true, true, true, true, false, false]);
  const M = await load(`${read(SRC)}\n// 另一份`); M.followSet(view('?follow=1'), false); assert.equal(M.followOn(view('?follow=1', 'on', false)), false, '這一頁按過關，網址不再打開');
});

void test('室內圖照客戶端的清單：商店、教堂、城堡是；城、野外、地城、世界樹不是', () => {
  for (const map of ['prt_in', 'prt_church', 'prt_castle', 'geffen_in', 'payon_in01', 'alberta_in', 'airplane']) assert.equal(indoorMap(map), true, map);
  for (const map of ['prontera', 'geffen', 'prt_fild08', 'gef_dun00', 'pay_dun00', 'in_sphinx1', 'g8l_hub', '', null]) assert.equal(indoorMap(map), false, String(map));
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
  const stage = createRblStage({ scope: { maps: ['prontera', 'geffen', 'prt_in'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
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
async function open(run, { query = '', overrides = {}, page: html = null, calm = false, kept = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: calm ? 'reduce' : 'no-preference' }), page = await ctx.newPage(), asked = [], errors = [];
  if (kept) await page.addInitScript(v => localStorage.setItem('ghost-island.stick-follow.v1', v), kept);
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
const lapped = (list, total = 0) => { for (let i = 1; i < list.length; i++) total += M0.wrap(list[i] - list[i - 1]); return total; }; // 一圈內的角度接成總轉角
const STAGE = {
  walk: async page => { // 按左 14 秒：原廠鏡頭一直轉（兩圈多）、不倒轉、角度收在一圈內；人物一格一格換方向；高低遠近不動；按下當下就送
    const was = await cam(page), yaws = [was.yaw]; await push(page, LEFT); assert.equal((await cam(page)).dirs.length, 1, '按下的那一刻就送出，不等鏡頭');
    for (let i = 0; i < 70; i++) { await page.clock.runFor(200); yaws.push((await cam(page)).yaw); }
    const now = await cam(page), turned = lapped(yaws); near(turned, 55 * 13.6, 12, '總共轉了'); assert.ok(yaws.every((y, i) => i < 4 || M0.wrap(y - yaws[i - 1]) > 8), '沒有停過、沒有倒轉'); assert.ok(yaws.every(y => Math.abs(y) < 330));
    near(now.pitch, was.pitch, 1e-3, '高低'); assert.equal(now.zoom, was.zoom); assert.equal(now.dirs[0], 2); assert.ok(now.dirs.length >= 16 && now.dirs.length <= 19, String(now.dirs)); assert.ok(now.dirs.every((d, i) => !i || d === (now.dirs[i - 1] + 1) % 8), String(now.dirs));
    await page.mouse.up(); await page.clock.runFor(700); const a = await cam(page); await page.clock.runFor(6000); const b = await cam(page); near(b.yaw, a.yaw, 0.05, '放開就停'); assert.deepEqual(b.dirs.slice(now.dirs.length), [null], '放開後不送方向');
  },
  finger: async page => { await push(page, LEFT); await page.clock.runFor(500); await page.evaluate(() => { window.stage.cameraLook(300, 300); window.stage.cameraLook(330, 300); }); await page.clock.runFor(32); await page.evaluate(() => window.stage.cameraLook(null)); await page.clock.runFor(1200); const a = (await cam(page)).yaw; await page.clock.runFor(2000); const b = await cam(page); near(b.yaw, a, 0.1, '手動之後不再自動轉'); near(M0.wrap(b.dirs.at(-1) * 45 - b.yaw - 90), 0, 25.6, '往新畫面的左邊走'); await page.mouse.up(); },
  map: async page => { await push(page, LEFT); await page.clock.runFor(800); await page.evaluate(() => window.enterMap('geffen')); await page.clock.runFor(1500); near((await cam(page)).yaw, 0, 0.5, '換地圖歸零，不接著轉'); await page.mouse.up(); await page.clock.runFor(300); await push(page, LEFT); await page.clock.runFor(1500); assert.ok((await cam(page)).yaw > 50, '再按下照常'); await page.mouse.up(); },
  indoor: async page => { await page.evaluate(() => window.enterMap('prt_in')); await page.clock.runFor(500); await STAGE.still(page); await page.evaluate(() => { window.sent.length = 0; window.enterMap('prontera'); }); await page.clock.runFor(500); await push(page, LEFT); await page.clock.runFor(1500); assert.ok((await cam(page)).yaw > 50, '走出來照常'); await page.mouse.up(); },
  keys: async page => {
    await page.keyboard.down('KeyA'); await page.clock.runFor(2500); const n = await cam(page); near(n.yaw, 55 * 2.17, 5, 'A 一直轉'); assert.deepEqual(n.dirs, [2, 3, 4, 5].slice(0, n.dirs.length)); assert.ok(n.dirs.length >= 3); await page.keyboard.up('KeyA'); await page.clock.runFor(700); const a = await cam(page); assert.equal(a.dirs.at(-1), null);
    for (const key of ['KeyS', 'KeyW']) { await page.keyboard.down(key); await page.clock.runFor(1500); near((await cam(page)).yaw, a.yaw, 0.1, `${key} 不轉`); await page.keyboard.up(key); await page.clock.runFor(300); }
  },
  still: async page => { await push(page, LEFT); await page.clock.runFor(3000); const n = await cam(page); near(n.yaw, 0, 1e-6, '鏡頭不動'); assert.deepEqual(n.dirs, [2]); await page.mouse.up(); },
  calm: async page => { await push(page, LEFT); await page.clock.runFor(1500); assert.ok((await cam(page)).yaw > 50, '系統開了減少動態效果，照樣跟轉'); await page.mouse.up(); await page.clock.runFor(700); const a = (await cam(page)).yaw; await page.evaluate(() => import('/odin-stick-follow.mjs').then(m => m.followSet(window, false))); await push(page, LEFT); await page.clock.runFor(3000); near((await cam(page)).yaw, a, 0.1, '遊戲裡關掉就不轉'); await page.mouse.up(); },
  asked: async page => { await push(page, LEFT); await page.clock.runFor(1500); assert.ok((await cam(page)).yaw > 50, '這支裝置記著關，網址打開了'); await page.mouse.up(); },
  off: async page => { await page.evaluate(() => import('/odin-stick-follow.mjs').then(m => m.followSet(window, false))); await STAGE.still(page); },
  windowed: async page => { await page.evaluate(() => document.documentElement.classList.remove('odin-fs')); await STAGE.still(page); },
  afk: async page => { await push(page, LEFT); await page.clock.runFor(600); await page.evaluate(() => window.x.update({ allowed: false, dir: null, near: [] })); await page.clock.runFor(900); const a = (await cam(page)).yaw; await page.clock.runFor(1500); near((await cam(page)).yaw, a, 0.1, '掛機：停下來'); assert.ok(a < 60); await page.mouse.up(); },
  director: async page => { await page.evaluate(() => { window.stage.immersive(true); }); assert.equal(await page.evaluate(() => window.stage.cameraYaw()), null, '沉浸運鏡開著：不是玩家的鏡頭'); },
};
const CALM = { calm: true }, KEPT = { still: 'off', asked: 'off' }, QUERY = { asked: '?follow=1' }; // 系統開了減少動態效果／這支裝置記著的開關
const PAGES = []; // 各開各的頁面，互不相干：四個一起跑
for (const [name, run] of Object.entries(STAGE)) PAGES.push([`真的舞台 ${name}`, () => open(run, { query: QUERY[name], calm: CALM[name], kept: KEPT[name] })]);
const BROKEN = [
  ['舞台不推鏡頭', 'odin-look-stage.mjs', 'if (yaw !== null) {', 'if (false) {', 'walk'],
  ['一圈不退', 'odin-look-stage.mjs', 'yaw > 270 ? -360', 'yaw > 9999 ? -360', 'walk'],
  ['換圖不清', 'odin-look-stage.mjs', 'reset() { turn.cancel(); ', 'reset() { ', 'map', "if (held && (finger || (wrote !== null && Math.abs(wrap(final - wrote)) > 0.01)))", 'if (held && finger)'],
  ['室內也轉（R144 上線後的樣子）', 'odin-rbl-stage.mjs', 'indoorMap(map) ? null', 'DB.isIndoor(Camera.currentMap) ? null', 'indoor'],
  ['預設關', SRC, 'DEFAULT_ON = true', 'DEFAULT_ON = false', 'walk'],
  ['又去讀系統的減少動態效果', SRC, "(kept !== 'off' && base)", "(kept !== 'off' && base && view.matchMedia('(prefers-reduced-motion: reduce)').matches !== true)", 'calm'],
  ['記著關也轉', SRC, "(kept !== 'off' && base)", 'base', 'still'],
  ['設定關了不理', 'odin-explore.mjs', 'view.addEventListener(STICK_FOLLOW, followChanged);', '', 'off'],
  ['視窗裡也轉', 'odin-explore.mjs', '&& screen() ? follow.yaw()', '? follow.yaw()', 'windowed'],
  ['掛機不放手', 'odin-explore.mjs', "    unlead();\n    zone.classList.remove('is-float');", "    zone.classList.remove('is-float');", 'afk'],
  ['鍵盤沒接', 'odin-explore.mjs', 'if (!keys.size) { unlead(); return undefined; }', 'return undefined;', 'keys'],
  ['導演的鏡頭也當成玩家的', 'odin-hunt-stage.mjs', 'heading: () => (wanted || drone.on() ? null : tilt.heading())', 'heading: () => tilt.heading()', 'director'],
];
for (const [why, file, from, to, name, also, alsoTo] of BROKEN) PAGES.push([`改壞會紅：${why}`, async () => {
  const text = change(file, from, to);
  await assert.rejects(open(STAGE[name], { query: QUERY[name], calm: CALM[name], kept: KEPT[name], overrides: { [file]: text, ...(also ? { [SRC]: change(SRC, also, alsoTo) } : {}) } }), { code: 'ERR_ASSERTION' });
}]);

PAGES.push(['試玩頁：免登入、零請求、同一支搖桿', () => open(async (page, { asked, errors }) => {
  const seen = () => page.evaluate(() => ['going', 'facing', 'count'].map(id => document.getElementById(id).textContent)); await page.clock.runFor(100); assert.deepEqual(await seen(), ['停', '北', '0']);
  await push(page, LEFT); await page.clock.runFor(1800); const [going, facing, count] = await seen(); assert.deepEqual([facing, count], ['西', '3']); assert.equal(going, '南'); await page.mouse.up(); await page.clock.runFor(300); assert.equal((await seen())[0], '停');
  assert.deepEqual(errors, []); assert.ok(asked.every(p => /\.(html|mjs|js|css)$/.test(p)), String(asked.filter(p => !/\.(html|mjs|js|css)$/.test(p)))); assert.doesNotMatch(read('stick-follow-lab.html'), /<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)/);
}, { page: 'stick-follow-lab.html', query: '' })]);
void test('瀏覽器', { concurrency: 4, timeout: 300000 }, t => Promise.all(PAGES.map(([name, run]) => t.test(name, { timeout: 90000 }, run))));
