// G8L-211 immersive-hunt-crash → crash-report：遊戲頁的真機紀錄（odin-hunt-diary.mjs）。
// 規則：地圖畫面每 10 秒一筆水位；進出沉浸、分格、收回、context lost、未捕捉錯誤、切背景（hide）與回來（show）各一筆；localStorage 只留最近 20 筆；
// pagehide／切背景／連線被接管＝正常（最後一筆 hide）；下次開頁時上一頁最後一筆不是 hide（可見中沒有正常離開）才送一次，送完就沒了。
// 只送白名單欄位（不帶帳號、金鑰、聊天）。伺服器：每個帳號都收（不限 canary），總開關關著不收；寫進既有滾動檔，加角色、是否測試帳號、收到時間。
// 期望值出處：immersive-hunt-crash 任務條件 R2 第 2 點（10 秒、20 筆、送一次清掉、不記帳號金鑰聊天、不加新端點）；
// g211-crash-report prompt.txt a～c（整頁、pagehide／背景＝正常、可見中沒離開＝疑似當機、部署重新整理／接管／登出＝正常、欄位清單、角色與 is_test／G211TEST）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const page = globalThis[Symbol.for('odin.hunt.diary')] ?? {};
import { createHuntDiary, noteDiary, takeHuntDiary, normalizeHuntDiag, pauseDiary, deviceOf, countGl, live, DIARY } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';
import { createProductionTelemetry } from '../ops/ro-stack/web-experience/production-telemetry.mjs';

// 一台手機的 localStorage：page() 是一次開頁看到的 Storage（同一份資料，每次開頁一個新物件）。
const phone = () => { const m = new Map(); return { page: () => ({ getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), size: () => m.size }), map: m }; };
const memory = () => phone().page();
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const window = ({ ua = IPHONE, standalone = false } = {}) => {
  const win = new EventTarget();
  win.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  win.navigator = { userAgent: ua, maxTouchPoints: 5, standalone };
  win.screen = { width: 393, height: 852 }; win.devicePixelRatio = 3; win.performance = { now: () => 120000 }; // G8L-211 iphone-hang：過了開頁前 90 秒（那段每 5 秒一筆，另測），這裡測之後的每 10 秒
  win.hide = () => { win.document.visibilityState = 'hidden'; win.document.dispatchEvent(new Event('visibilitychange')); };
  win.show = () => { win.document.visibilityState = 'visible'; win.document.dispatchEvent(new Event('visibilitychange')); };
  return win;
};
const rows = storage => JSON.parse(storage.getItem(DIARY.key) ?? '[]');
const play = (d, from, to) => { for (let t = from; t <= to; t += 16) d.frame(t, 16, false); };

void test('diary: one water-level row every 10 s of map frames, with fps, the worst frame, the worst frame inside a comic and the page fields', () => {
  const storage = memory(), win = window();
  const d = createHuntDiary({ storage, win, snap: () => ({ lv: 3, pipLevel: 2, canvasM: 2.96, comics: 4, shot: 'N7', map: 'prt_fild08', mode: 'immersive', gfx: 2 }) });
  d.frame(0, 16, false); // the first frame opens the window
  for (let t = 16; t < 10000; t += 16) d.frame(t, t === 4000 ? 400 : t === 6000 ? 300 : 16, t > 5000); // the 400 ms frame is outside a comic
  assert.deepEqual(rows(storage), [], 'nothing before 10 s');
  d.frame(10000, 16, false);
  const tick = rows(storage).at(-1);
  assert.equal(tick.kind, 'tick'); assert.equal(tick.worstMs, 400); assert.equal(tick.comicMaxMs, 300, 'only the frames inside a comic'); assert.equal(tick.lv, 3, 'the quality balancer\'s level'); assert.equal(tick.shot, 'N7');
  assert.ok(tick.fps > 55 && tick.fps < 65, `fps ${tick.fps}`);
  assert.equal(tick.map, 'prt_fild08'); assert.equal(tick.mode, 'immersive'); assert.equal(tick.gfx, 2); assert.equal(tick.up, 120, 'seconds since the page opened');
  assert.equal(tick.heapMB, undefined, 'no JS heap on this browser: not recorded'); assert.equal(typeof tick.tex, 'number'); assert.equal(typeof tick.buf, 'number');
  assert.deepEqual(JSON.parse(storage.getItem(`${DIARY.key}.dev`)), { os: 'ios', browser: 'Safari', screen: '393x852', ver: 18, dpr: 3 });
});

void test('diary (iphone-hang): the first 90 s of the page one row every 5 s, then every 10 s; texture and canvas MB in the row', () => {
  let now = 30000;
  const storage = memory(), win = Object.assign(window(), { performance: { now: () => now } });
  const d = createHuntDiary({ storage, win, snap: () => ({ canvasM: 3, canvasMB: 11.4 }) });
  d.frame(0, 16, false); play(d, 16, 4992);
  assert.deepEqual(rows(storage), [], 'nothing before 5 s');
  d.frame(5000, 16, false);
  assert.equal(rows(storage).length, 1, 'a row at 5 s while the page is under 90 s old');
  const r = rows(storage)[0];
  assert.equal(r.canvasMB, 11.4); assert.equal(typeof r.texMB, 'number');
  now = 95000; play(d, 5016, 14984);
  assert.equal(rows(storage).length, 1, 'past 90 s: no row 5 s later');
  d.frame(15000, 16, false);
  assert.equal(rows(storage).length, 2, 'the next one 10 s later');
});

void test('live counts (iphone-hang): texture MB from uploads (level 0, mipmaps a third more, storage by layers), taken back on delete', () => {
  const T2 = 0x8069, TA = 0x8c1d, bound = { [T2]: null, [TA]: null };
  const gl = { TEXTURE_2D: 0x0de1, TEXTURE_2D_ARRAY: 0x8c1a, TEXTURE_BINDING_2D: T2, TEXTURE_BINDING_2D_ARRAY: TA, RGBA: 0x1908, LUMINANCE: 0x1909, R8: 0x8229,
    createTexture: () => ({}), deleteTexture() {}, createBuffer: () => ({}), deleteBuffer() {}, getParameter: k => bound[k],
    texImage2D() {}, texStorage3D() {}, generateMipmap() {} };
  const start = live.texBytes;
  countGl(gl);
  const a = gl.createTexture(), b = gl.createTexture();
  bound[T2] = a; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1024, 1024, 0, gl.RGBA, 0x1401, null);
  assert.equal(live.texBytes - start, 4 * 1048576);
  gl.texImage2D(gl.TEXTURE_2D, 1, gl.RGBA, 512, 512, 0, gl.RGBA, 0x1401, null);
  assert.equal(live.texBytes - start, 4 * 1048576, 'a lower level is not counted again');
  gl.generateMipmap(gl.TEXTURE_2D);
  assert.equal(live.texBytes - start, 4 * 1048576 * 4 / 3);
  for (let i = 0; i < 100; i++) gl.generateMipmap(gl.TEXTURE_2D); assert.equal(live.texBytes - start, 4 * 1048576 * 4 / 3, 'the levels made again every frame (the glass: 12/23, the count ran away to 10^22 MB) are the same memory');
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, 0x1401, { width: 0, height: 0 });
  assert.equal(live.texBytes - start, 0, 'given back to 0x0: counted as nothing');
  bound[TA] = b; gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, 2048, 2048, 2);
  assert.equal(live.texBytes - start, 8 * 1048576, 'R8 one byte a texel');
  gl.deleteTexture(b); gl.deleteTexture(b);
  assert.equal(live.texBytes - start, 0, 'deleted: taken back once');
});

void test('diary (iphone-hang 17:15): the press is written at once with the texture and canvas MB, each entry step after it, context restored too; the server keeps them', () => {
  const storage = memory(), d = createHuntDiary({ storage, win: window(), snap: () => ({ canvasMB: 13.7 }) });
  d.mark('enterPress', 'press'); d.mark('step', 'director'); d.mark('step', 'panes'); d.note('restored');
  const got = rows(storage);
  assert.deepEqual(got.map(r => [r.kind, r.step ?? null]), [['enterPress', 'press'], ['step', 'director'], ['step', 'panes'], ['restored', null]]);
  assert.equal(got[0].canvasMB, 13.7); assert.equal(typeof got[0].texMB, 'number'); assert.equal(got[0].up, 120);
  const kept = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [...got, { kind: 'step', step: 'Bad Step!' }] });
  assert.deepEqual(kept.rows.map(r => [r.kind, r.step ?? null]), [['enterPress', 'press'], ['step', 'director'], ['step', 'panes'], ['restored', null], ['step', null]], 'a step word outside [a-z0-9] is dropped, the row kept');
});

void test('report (iphone-hang 18:00): the page that sends it says how it was opened (reload = the system took the page and reloaded it) and how long after the last row; samples kept in a row', () => {
  const p = phone(), d = createHuntDiary({ storage: p.page(), win: window(), snap: () => ({ samples: 4 }) });
  d.frame(0, 16, false); play(d, 16, 10016);
  const last = Date.now(), sent = takeHuntDiary(p.page(), last + 29000, 'reload');
  assert.equal(sent.nav, 'reload'); assert.ok(Math.abs(sent.gapS - 29) < 1, `gapS ${sent.gapS}`);
  assert.equal(sent.rows.at(-1).samples, 4);
  const odd = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'tick' }], nav: 'evil<script>', gapS: 'x' });
  assert.equal(odd.nav, undefined); assert.equal(odd.gapS, undefined);
});

void test('diary: the quality balancer\'s steps (odin-balance.mjs): one row each, with the level and why, steps right after each other too (12/23: 0→2→3→4 used to read as one "0→4"); the server keeps them', () => {
  const storage = memory(), d = createHuntDiary({ storage, win: window() });
  d.note('level', { lv: 1, step: 'crowd' }); d.note('level', { lv: 3, step: 'crowd' }); d.note('comicStart'); d.note('level', { lv: 4, step: 'slow' });
  assert.deepEqual(rows(storage).map(r => [r.kind, r.lv ?? null, r.step ?? null]), [['level', 1, 'crowd'], ['level', 3, 'crowd'], ['comicStart', null, null], ['level', 4, 'slow']]);
  assert.deepEqual(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: rows(storage) }).rows.map(r => r.lv ?? null), [1, 3, null, 4]);
});

// 使用者 12/23：手機在世界樹待機也收到第 4 級，城鎮沒有日記、查不到當時多慢
void test('level rows (the balancer, 12/23): every step in town or field with what was going on; the first 3 and the last 7 outlive the ticks; sent after a normal end too, never as a crash; the whole report stays under 8 KB', () => {
  const p = phone(), storage = p.page(), win = window(), at = { map: 'g8l_hub', mode: 'explore', gfx: 1, bake: 1, astc: 1, load: 1, mobs: 0, full: 1, look: 1, canvasM: 2.96, canvasMB: 11.3, samples: 0, pipLevel: 1, comics: 0 }, d = createHuntDiary({ storage, win, snap: () => at });
  d.frame(0, 16, false); play(d, 16, 60000); for (let i = 1; i <= 14; i++) { d.level({ was: i - 1, lv: i, step: 'slow', avgMs: 40.26 }); play(d, 60000 + i * 20000, 80000 + i * 20000); }
  const kept = rows(storage), steps = kept.filter(r => r.kind === 'level'); assert.deepEqual(steps.map(r => r.lv), [1, 2, 3, 8, 9, 10, 11, 12, 13, 14]); assert.equal(kept.filter(r => r.kind !== 'level' && r.kind !== 'pace').length, DIARY.keep, 'the crash rows keep their own 20');
  const { t, ...first } = steps[0]; assert.ok(t > 0); assert.deepEqual(first, { kind: 'level', up: 120, gfx: 1, lv: 1, was: 0, avgMs: 40.3, load: 1, mobs: 0, full: 1, look: 1, bake: 1, astc: 1, map: 'g8l_hub', mode: 'explore', step: 'slow' }); assert.deepEqual([kept.at(-2).load, kept.at(-2).mobs], [1, 0], 'the ticks say it too');
  assert.ok(JSON.stringify(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, unclean: true, rows: kept })).length < 8192, 'one small report');
  win.dispatchEvent(new Event('pagehide')); const sent = takeHuntDiary(p.page()); assert.equal(sent.unclean, false); assert.equal(sent.rows.filter(r => r.kind === 'level').length, 10); assert.ok(sent.rows.every(r => r.kind === 'level' || r.kind === 'pace'));
});

// 幀數計畫 FPS-0（中控 12/23）：平衡器那幾筆只記「決定升降那一秒」；平常每格隔多久，正常離開也要送
const PACES = {
  'pace: how it ran in one situation (same map, mode, looking up, a crowd or not) is one row: shares of 60 / 30 / 20 fps and slower, the main thread, the slowest frame and what came with it'() {
    const p = phone(), storage = p.page(), win = window(); let at = { map: 'g8l_hub', mode: 'explore', full: 1, look: 0, mobs: 0, lv: 1, bake: 1, astc: 0 }, heavy = false; const d = createHuntDiary({ storage, win, snap: () => at, loading: () => heavy }); let t = 0; const go = (n, ms, busy = 5) => { while (n-- > 0) { t += ms; d.frame(t, ms, false, busy); } }, paces = () => rows(storage).filter(r => r.kind === 'pace');
    d.frame(0, 16, false); go(600, 16); go(200, 33, 11); go(20, 50); live.prog += 2; live.tex += 3; live.texBytes += 1.5 * 1048576; heavy = true; go(1, 420, 40); heavy = false; go(300, 16); assert.equal(paces().length, 0, 'the same situation goes on: nothing yet');
    at = { ...at, look: 1 }; go(700, 16); const [one] = paces(); assert.ok(one, 'looking up now: the part before is written'); const n = one.n; assert.ok(n > 950 && n < 1000, `whole 10 s parts of it: ${n}`);
    assert.deepEqual([one.map, one.mode, one.full, one.look, one.lv, one.bake, one.astc], ['g8l_hub', 'explore', 1, 0, 1, 1, 0]); assert.ok(Math.abs(one.d16 + one.d33 + one.d50 + one.d99 - 100) < 0.3 && Math.abs(one.d33 - 20000 / n) < 0.2 && Math.abs(one.d50 - 2000 / n) < 0.2 && one.d99 > 0, JSON.stringify(one)); assert.deepEqual([one.worstMs, one.wMain, one.why], [420, 40, 'p2t3m1.5L']); assert.ok(one.main > 5.5 && one.main < 6.5, `${one.main}`); assert.ok(one.avgMs > 20 && one.avgMs < 20.6, `a frame counts 100 ms at most: ${one.avgMs}`);
    win.dispatchEvent(new Event('pagehide')); const sent = takeHuntDiary(p.page()); assert.equal(sent.unclean, false); assert.deepEqual(sent.rows.map(r => [r.kind, r.look]), [['pace', 0], ['pace', 1]], 'sent after a normal end');
  },
  'pace: under 300 frames says nothing, a long one is cut every 5 minutes, the last 6 stay; the probe drawing the same frame over and over is not how it runs'() {
    const p = phone(), storage = p.page(), win = window(); let look = 0; const d = createHuntDiary({ storage, win, snap: () => ({ map: 'payon', look }) }), paces = () => rows(storage).filter(r => r.kind === 'pace'); let t = 0; const go = (ms, each = 40) => { for (const end = t + ms; t < end;) { t += each; d.frame(t, each, false); } };
    d.frame(0, 16, false); go(11000); look = 1; go(9000); win.hide(); assert.equal(paces().length, 0, '275 frames, then a part that was not closed'); win.show(); d.frame(t += 16, 16, false); go(20 * 60000); assert.equal(paces().length, 3, 'every 5 minutes');
    for (let k = 0; k < 8; k++) { look = 1 - look; go(20000); } assert.equal(paces().length, 6); d.rest(); d.frame(t += 60000, 60000, false); go(30000); win.dispatchEvent(new Event('pagehide')); assert.ok(paces().every(r => r.worstMs === 40), 'the minute of the probe is not a 60 s frame');
  },
  'pace: a full report never goes over 8 KB; the water levels before a crash stay'() {
    const p = phone(), storage = p.page(), d = createHuntDiary({ storage, win: window(), snap: () => ({ map: 'prt_fild08', mode: 'immersive', gfx: 1, lv: 2, load: 1, mobs: 28, full: 1, look: 1, canvasM: 2.96, canvasMB: 11.3, samples: 0, pipLevel: 1, comics: 0, heapMB: 312.5 }) });
    for (let i = 0; i < 4; i++) { noteDiary('strike', { snd: 'x'.repeat(400) }); noteDiary('fxprobe', { fx: 'x'.repeat(700) }); } for (let i = 0; i < 12; i++) d.level({ was: 1, lv: 2, step: 'slow', avgMs: 28.4, main: 12.2 }); for (let i = 0; i < 8; i++) noteDiary('pace', { map: 'prt_fild08', mode: 'immersive', n: 17600, d16: 92.1, d33: 6.5, d50: 1, d99: 0.4, avgMs: 18.1, main: 7.2, worstMs: 420, why: 'p2t3m1.5L', up: 345.6, full: 1, look: 1, mobs: 28, lv: 2 });
    d.frame(0, 16, false); play(d, 16, 250016); const sent = takeHuntDiary(p.page()); assert.equal(sent.unclean, true); assert.ok(JSON.stringify(sent).length <= 8000, `${JSON.stringify(sent).length}`); assert.ok(sent.rows.filter(r => r.kind === 'tick').length >= 17); assert.ok(rows(storage).length === 0);
  },
  'pace, warm, level: which drawing was really used (12/25 heat: keys, dry, cut); a change starts a new part'() {
    const p = phone(), storage = p.page(), win = window(); let at = { map: 'prt_fild08', mode: 'immersive', full: 1, keys: 1, dry: 1, cut: 3 }; const d = createHuntDiary({ storage, win, snap: () => at }); let t = 0; const go = ms => { for (const end = t + ms; t < end;) { t += 16; win.performance.now = () => t; d.frame(t, 16, false, 5); } }; win.performance = { now: () => t };
    d.frame(0, 16, false); go(60000); d.level({ was: 0, lv: 1 }); at = { ...at, dry: 0 }; go(200000); win.dispatchEvent(new Event('pagehide')); const sent = takeHuntDiary(p.page()).rows, of = kind => sent.filter(r => r.kind === kind).map(r => [r.keys, r.dry, r.cut]);
    assert.deepEqual([of('pace'), of('level'), of('warm')], [[[1, 1, 3], [1, 0, 3]], [[1, 1, 3]], [[1, 0, 3]]], JSON.stringify(sent));
  },
};
for (const [name, rule] of Object.entries(PACES)) void test(name, rule);

void test('diary: only the last 20 rows are kept', () => {
  const storage = memory(), d = createHuntDiary({ storage, win: window() });
  for (let i = 0; i < 50; i++) d.note('comicStart');
  assert.equal(rows(storage).length, 20);
});

void test('crash: visible and never left (killed) is sent once at the next page open; a normal end sends no crash, only how it ran (pace)', () => {
  const p = phone();
  const killed = createHuntDiary({ storage: p.page(), win: window() }); killed.frame(0, 16, false); play(killed, 16, 20016); // page 1: visible, then the process dies
  const next = p.page(), sent = takeHuntDiary(next);
  assert.equal(sent.actionId, 'immersive_hunt_diag'); assert.equal(sent.unclean, true); assert.deepEqual(sent.rows.map(r => r.kind), ['tick', 'tick']);
  assert.equal(sent.dev.os, 'ios');
  assert.equal(takeHuntDiary(next), null, 'sent once: nothing the second time on the same page');
  assert.equal(takeHuntDiary(p.page()), null, 'and nothing on the page after');
  for (const [name, end] of [['pagehide (closed, reload after a deploy, logout: all navigations)', win => { win.dispatchEvent(new Event('pagehide')); }], ['to the background', win => { win.hide(); }],
    ['taken over by another window (the page stays and keeps drawing; the director still notes)', () => { pauseDiary(true); page.current.note('comicStart'); return true; }]]) {
    const q = phone(), win = window(), d = createHuntDiary({ storage: q.page(), win });
    d.frame(0, 16, false); play(d, 16, 10016); d.note('enter'); if (end(win)) play(d, 10032, 30000); // no frames after a pagehide or in the background
    const sent = takeHuntDiary(q.page()); assert.ok(sent === null || (sent.unclean === false && sent.rows.every(r => r.kind === 'pace')), name); // the page died while it was taken: a normal end
    pauseDiary(false); // the next case starts unpaused
  }
  assert.equal(takeHuntDiary(memory()), null, 'nothing recorded: nothing sent');
});

void test('strike rows (R42, the user\'s iPhone cast in silence): written through the page\'s own diary, the last 3 outlive the ticks, sent once after a normal end too, never as a crash', () => {
  const p = phone(), storage = p.page(), win = window(), d = createHuntDiary({ storage, win }), snd = 'draw:1/1@12~0.41 drum:6/6~0.38 cut:0/1-gonex1 hit:40/90-fullx50';
  d.frame(0, 16, false); for (let i = 0; i < 4; i++) noteDiary('strike', { snd: `${snd}${i}`, account: 'x' }); play(d, 16, 400016); // 40 ticks after the last one
  const kept = rows(storage).filter(r => r.kind !== 'pace'); assert.equal(kept.length, DIARY.keep, 'the size limit holds'); assert.deepEqual(kept.filter(r => r.kind === 'strike').map(r => r.snd), [1, 2, 3].map(i => `${snd}${i}`)); assert.equal(kept.at(-1).kind, 'tick'); assert.deepEqual(Object.keys(kept[0]).sort(), ['kind', 'snd', 't']);
  win.dispatchEvent(new Event('pagehide')); const next = p.page(), sent = takeHuntDiary(next); assert.equal(sent.unclean, false, 'a normal end is not a crash'); assert.deepEqual(sent.rows.map(r => r.kind).filter(k => k !== 'pace'), ['strike', 'strike', 'strike']); assert.equal(takeHuntDiary(next), null, 'once');
  const bad = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'strike', snd: '<script>' }, { kind: 'strike', snd: 'x'.repeat(401) }] }); assert.deepEqual(bad.rows, [{ kind: 'strike' }, { kind: 'strike' }]);
  // 抓節奏（g211-strike-timing R7「日記記每次早晚毫秒＋樣式＋速度」）：樣式-速度-字:哪一級差幾毫秒；亂寫的不收
  const taps = ['ring-disc-slow-word:miss-640 good212 perfect-12', 'ring-iris-fast-ink:', ':', 'slide:good', `ring-ring-mid-word:${Array(8).fill('perfect-80 miss-1800').join(' ')}`], tapped = list => normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: list.map(tap => ({ kind: 'strike', tap })) }).rows.map(r => r.tap); assert.deepEqual(tapped(taps), taps); assert.deepEqual(tapped(['ring-disc-slow-word:<b>', 'x'.repeat(300), 'ring-disc-slow-word', 12]), [undefined, undefined, undefined, undefined]);
});

void test("crash: the open page's own rows are never taken as the last page's", () => {
  const p = phone(), win = window();
  const before = createHuntDiary({ storage: p.page(), win, snap: () => ({ map: 'payon' }) }); before.frame(0, 16, false); play(before, 16, 10016); win.dispatchEvent(new Event('pagehide')); // last page ended normally
  const open = p.page(), d = createHuntDiary({ storage: open, win: window() }); d.frame(0, 16, false); play(d, 16, 20016); // this page draws first
  assert.deepEqual(takeHuntDiary(open).rows.map(r => [r.kind, r.map]), [['pace', 'payon']], 'the report (after the first full) is about the last page only');
  assert.equal(rows(open).length, 2, 'this page keeps its own rows for the next open');
});

void test('crash: back from the background and killed while visible is a crash; the paused gap is not the worst frame', () => {
  const p = phone(), win = window(), d = createHuntDiary({ storage: p.page(), win });
  d.frame(0, 16, false); play(d, 16, 10016); win.hide(); win.show();
  d.frame(90000, 80000, false); play(d, 90016, 100016); // the first frame back spans the pause
  const sent = takeHuntDiary(p.page());
  assert.deepEqual(sent.rows.map(r => r.kind), ['tick', 'pace', 'hide', 'show', 'tick']);
  assert.equal(sent.rows.at(-1).worstMs, 16, 'the pause is not a slow frame');
});

void test('crash: continuing here after a takeover records again', () => {
  const p = phone(), win = window(), d = createHuntDiary({ storage: p.page(), win });
  pauseDiary(true); play(d, 0, 20000); pauseDiary(false); d.frame(20016, 16, false); play(d, 20032, 31000);
  assert.deepEqual(takeHuntDiary(p.page()).rows.map(r => r.kind), ['hide', 'show', 'tick']);
});

void test('crash: a context lost and an uncaught error each leave one row (the same error every frame only once; message cut, file name only)', () => {
  const p = phone(), win = window(), d = createHuntDiary({ storage: p.page(), win });
  d.note('lost');
  win.dispatchEvent(Object.assign(new Event('error'), { message: 'ResizeObserver loop completed with undelivered notifications.' })); // 瀏覽器的無害提示：不記
  for (let i = 0; i < 3; i++) win.dispatchEvent(Object.assign(new Event('error'), { message: 'x is <b>undefined</b>\nat', filename: 'https://play.g8land.com/odin-hunt-stage.mjs?v=1#a' }));
  win.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('boom') }));
  const sent = takeHuntDiary(p.page()).rows;
  assert.deepEqual(sent.map(r => r.kind), ['lost', 'error', 'error']);
  assert.deepEqual(sent[1], { kind: 'error', t: sent[1].t, msg: 'x is  b undefined /b  at', file: 'odin-hunt-stage.mjs' });
  assert.equal(sent[2].msg, 'boom');
});

void test('diary: a storage that throws never stops the game', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } };
  const d = createHuntDiary({ storage: bad, win: window() });
  assert.doesNotThrow(() => { d.note('enter'); d.frame(0, 16, true); d.frame(20000, 16, true); d.note('lost'); });
  assert.equal(takeHuntDiary(bad), null);
  assert.doesNotThrow(() => createHuntDiary({ storage: null, win: window() }).note('enter'));
});

void test('diary: only the allowlisted kinds, numbers and words leave the phone (no account, token, chat or text)', () => {
  const out = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, unclean: true, account: 'x', token: 'y',
    rows: [{ kind: 'tick', fps: 30, chat: 'hello', accountId: 2000038, shot: 'N7', map: 'prt_fild08', mode: 'hunt', tex: 120, cpu: 80 }, { kind: 'whatever', fps: 1 },
      { kind: 'lost', shot: '<script>', map: '../x', mode: 'god' }, { kind: 'error', msg: 'a'.repeat(121), file: 'a/b.js' }],
    dev: { os: 'ios', browser: 'Safari', ver: 18, home: true, screen: '393x852', dpr: 3, web: 'web-0123456789abcdef', ua: 'Mozilla', account: 'x', memoryGB: 4 } });
  assert.deepEqual(out, { actionId: 'immersive_hunt_diag', timestamp: 1, unclean: true,
    rows: [{ kind: 'tick', fps: 30, tex: 120, shot: 'N7', map: 'prt_fild08', mode: 'hunt' }, { kind: 'lost' }, { kind: 'error' }],
    dev: { os: 'ios', browser: 'Safari', screen: '393x852', web: 'web-0123456789abcdef', ver: 18, dpr: 3, home: true } });
  assert.equal(normalizeHuntDiag({ actionId: 'other', timestamp: 1, rows: [{ kind: 'tick' }] }), null);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [] }), null);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', rows: [{ kind: 'tick' }] }), null, 'no timestamp');
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: Array.from({ length: 80 }, () => ({ kind: 'tick' })) }).rows.length, 72, '20, 3 strikes, 10 of the balancer, 6 of the pace, 8 of the 3-minute averages, 3 of the probe, 5 skipped events (odin-event-guard.mjs), 1 film, 1 NPC voice, 4 parts of the picture that stopped, 3 recordings, 8 of the hero who stays');
  for (const dev of [undefined, null, 0, '', false, 'ios', { home: 1 }, { home: 'yes' }, { os: 'mac', browser: 'Chrome 1', screen: '1x1', web: '<x>', toString: 'x', constructor: 'x' }])
    assert.equal(JSON.stringify(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'tick' }], dev }).dev ?? {}), '{}', `dev ${typeof dev} ${JSON.stringify(dev)}`);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'toString' }, { kind: '__proto__' }, { kind: 'constructor' }] }), null);
});

void test('device: iOS / Android / desktop, the browser and its major version, the home screen app, screen and DPR', () => {
  const of = (ua, extra = {}) => { const w = window({ ua }); w.navigator = { userAgent: ua, maxTouchPoints: extra.touch ?? 0, standalone: extra.standalone }; w.matchMedia = q => ({ matches: extra.display === true && q === '(display-mode: standalone)' }); return deviceOf(w.navigator, w); };
  assert.deepEqual([of(IPHONE, { standalone: true }).os, of(IPHONE).browser, of(IPHONE).ver, of(IPHONE, { standalone: true }).home], ['ios', 'Safari', 18, true]);
  assert.deepEqual(of('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1'), { os: 'ios', browser: 'CriOS', screen: '393x852', ver: 131, dpr: 3 });
  assert.equal(of('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', { touch: 5 }).os, 'ios', 'an iPad asking for the desktop site');
  assert.equal(of('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15').os, 'desktop');
  const android = of('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', { display: true });
  assert.deepEqual([android.os, android.browser, android.ver, android.home], ['android', 'Chrome', 131, true]);
  const edge = of('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70');
  assert.deepEqual([edge.os, edge.browser, edge.ver, edge.home], ['desktop', 'Edg', 131, undefined]);
  assert.deepEqual([of('curl/8').browser, of('curl/8').ver], ['other', undefined]);
  globalThis.__webExperienceTelemetryConfig = { web: 'web-0123456789abcdef' };
  try { assert.equal(of(IPHONE).web, 'web-0123456789abcdef', 'the page version the server gave'); } finally { delete globalThis.__webExperienceTelemetryConfig; }
});

void test('live counts: textures and buffers made minus deleted, a double delete counted once, wrapped once', () => {
  const made = [], gl = { createTexture: () => ({}), deleteTexture: o => made.push(o), createBuffer: () => ({}), deleteBuffer() {} };
  const start = { ...live };
  countGl(gl); countGl(gl);
  const lost = { createTexture: () => null, deleteTexture() {}, createBuffer: () => null, deleteBuffer() {} }; countGl(lost); lost.createTexture(); lost.createBuffer();
  assert.deepEqual([live.tex - start.tex, live.buf - start.buf], [0, 0], 'a lost context makes nothing');
  const a = gl.createTexture(), b = gl.createTexture(), c = gl.createBuffer();
  assert.deepEqual([live.tex - start.tex, live.buf - start.buf], [2, 1]);
  gl.deleteTexture(a); gl.deleteTexture(a); gl.deleteTexture(null); gl.deleteBuffer(c);
  assert.deepEqual([live.tex - start.tex, live.buf - start.buf], [1, 0]);
  assert.equal(made.length, 3, 'every delete still reaches WebGL'); void b;
  assert.doesNotThrow(() => countGl(null));
});

void test('server: any account\'s report is written to the existing rolling file (not only canary) with the character, test flags and the time; the off switch still stops it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hunt-diary-'));
  try {
    const registry = JSON.parse(readFileSync(new URL('../ops/ro-stack/web-experience/action-registry.json', import.meta.url), 'utf8'));
    const file = path.join(dir, 'web-experience-telemetry.ndjson');
    const sink = createProductionTelemetry({ registry, enabled: true, canaryAccountIds: [3], rollingFilePath: file, now: () => 777 });
    const diag = { actionId: 'immersive_hunt_diag', timestamp: 5, unclean: true, rows: [{ kind: 'enter' }, { kind: 'tick', fps: 12, worstMs: 900, accountId: 2000038 }] };
    assert.equal(sink.record(diag, { accountId: 2000038 }).accepted, true, 'a player outside the canary list');
    assert.equal(sink.record(diag, { accountId: 2000039, characterId: 150105, isTest: true, testUa: true }).accepted, true);
    assert.equal(sink.record({ ...diag, rows: [{ kind: 'nope' }] }, { accountId: 2000038 }).accepted, false, 'nothing allowlisted: rejected');
    await sink.close?.();
    const written = (await readdir(dir)).filter(n => n.startsWith('web-experience-telemetry-')); // the sink day-stamps the file name
    assert.equal(written.length, 1);
    const lines = (await readFile(path.join(dir, written[0]), 'utf8')).trim().split('\n').map(l => JSON.parse(l)).filter(l => l.actionId === 'immersive_hunt_diag');
    assert.equal(lines.length, 2); assert.equal(lines[0].unclean, true); assert.deepEqual(lines[0].rows, [{ kind: 'enter' }, { kind: 'tick', fps: 12, worstMs: 900 }]);
    assert.ok(!JSON.stringify(lines[0]).includes('2000038'), 'no account in the line');
    assert.deepEqual([lines[0].at, lines[0].charId, lines[0].isTest, lines[0].testUa], [777, null, null, false], 'unknown test flag stays unknown');
    assert.deepEqual([lines[1].charId, lines[1].isTest, lines[1].testUa], [150105, true, true]);
    assert.ok(!JSON.stringify(lines[1]).includes('2000039'), 'no account in the line');
    const off = createProductionTelemetry({ registry, enabled: false, rollingFilePath: path.join(dir, 'off.ndjson') });
    assert.equal(off.record(diag, { accountId: 3 }).accepted, false, 'telemetry off: not written');
    await off.close?.();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// 12/25 手機變熱：自己看得出來的只有「每格隔多久」越來越長。每滿 3 分鐘一筆，不滿的不記，正常離開也送得出去，報表一頁一行
void test('sizeBad / gone (12/29, the guardian that kept changing size): from the page\'s snapshot into the level row, sent after a normal end, and still there in the file the server writes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hunt-diary-')); try {
    const p = phone(), diary = createHuntDiary({ storage: p.page(), win: window(), snap: () => ({ map: 'prt_fild08', mode: 'immersive', sizeBad: 7, gone: 2 }) }); diary.level({ lv: 1, was: 0 }); diary.note('hide'); const sent = takeHuntDiary(p.page());
    const registry = JSON.parse(readFileSync(new URL('../ops/ro-stack/web-experience/action-registry.json', import.meta.url), 'utf8')), sink = createProductionTelemetry({ registry, enabled: true, canaryAccountIds: [], rollingFilePath: path.join(dir, 'web-experience-telemetry.ndjson'), now: () => 777 });
    assert.equal(sink.record(JSON.parse(JSON.stringify(sent)), { accountId: 1 }).accepted, true); await sink.close?.();
    const [line] = (await readFile(path.join(dir, (await readdir(dir))[0]), 'utf8')).trim().split('\n').map(l => JSON.parse(l)), at = line.rows.find(r => r.kind === 'level'); assert.deepEqual([at.sizeBad, at.gone], [7, 2]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

void test('warm: every full 3 minutes after the page opened is one row of averages, cheap per frame, sent after a normal end and read back as one line', async () => {
  const p = phone(), storage = p.page(), win = window(); let up = 0, t = 0; win.performance = { now: () => up * 1000 }; const d = createHuntDiary({ storage, win, snap: () => ({ map: up < 300 ? 'payon' : 'prt_fild08', mode: 'explore' }) });
  const go = (s, ms, busy) => { for (const end = t + s * 1000; t < end;) { t += ms; up = t / 1000; d.frame(t, ms, false, busy); } }, warm = () => rows(storage).filter(r => r.kind === 'warm');
  d.frame(0, 16, false); go(170, 16, 2); assert.equal(warm().length, 0, 'the first 3 minutes are not over'); go(190, 16, 2); go(190, 33, 4); go(60, 33, 4);
  const got = warm(); assert.equal(got.length, 3); assert.deepEqual(got.map(r => r.map), ['payon', 'prt_fild08', 'prt_fild08']); assert.ok(got[0].avgMs === 16 && got[0].d16 === 100 && got[0].main === 2, JSON.stringify(got[0])); assert.ok(got[2].avgMs > 30 && got[2].d16 < 15 && got[2].main > 3.5, `slower at the end: ${JSON.stringify(got[2])}`); assert.ok(got.every((r, i) => Math.abs(r.up - 180 * (i + 1)) <= 11), 'three, six, nine minutes');
  win.dispatchEvent(new Event('pagehide')); const sent = takeHuntDiary(p.page()); assert.equal(sent.unclean, false); assert.equal(sent.rows.filter(r => r.kind === 'warm').length, 3, 'the last part is shorter: no row');
  const { main } = await import('./player-crash-report.mjs'), { mkdtempSync, rmSync, writeFileSync } = await import('node:fs'), dir = mkdtempSync(path.join(tmpdir(), 'hunt-warm-')), out = [], at = sent.rows.at(-1).t;
  try { writeFileSync(path.join(dir, 'web-experience-telemetry-1.ndjson'), `${JSON.stringify({ ...sent, at, charId: 1 })}\n`); main(['--warm', '--days', '1', '--dir', dir], { print: x => out.push(x), now: at + 1000 }); } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(out.length, 1, 'one page, one line'); assert.match(out[0], /第 3 分鐘止 payon：平均 16 毫秒、60 格 100%、主程式 2｜第 6 分鐘止 .*｜第 9 分鐘止 prt_fild08：平均 3\d/);
});
