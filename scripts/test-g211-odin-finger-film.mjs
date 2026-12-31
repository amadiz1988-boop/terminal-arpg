// G8L-294 大招「神王天威指滅」的影片播放（odin-finger-film.mjs）與手機量測（phone-lab-finger.mjs）。用假的影片元件與假繪圖環境。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLASTS, FPS, OPEN, chase, clipTime, createFilm, cropOf } from '../ops/ro-stack/dashboard/odin-finger-film.mjs';
import { line, runCrack, say, sum } from '../ops/ro-stack/dashboard/phone-lab-finger.mjs';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';

const settle = () => new Promise(r => setTimeout(r, 0));
function rig({ refuse = false, missing = false, interrupt = 0, hidden = false } = {}) {
  const videos = [], fetched = [], signals = [], revoked = [], gl = new Proxy({ uploads: 0, texImage2D() { this.uploads++; }, getProgramParameter: () => true }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? k : () => ({})) });
  const document = { hidden, createElement() { const v = { plays: 0, paused: true, currentTime: 0, playbackRate: 1, seeking: false, style: {}, isConnected: false, on: {}, setAttribute() {}, removeAttribute() {}, load() {}, remove() { v.isConnected = false; }, addEventListener(k, f) { v.on[k] = f; }, requestVideoFrameCallback(f) { v.cb = f; }, frame(t) { const f = v.cb; v.currentTime = t; f(0, { mediaTime: t }); }, play() { v.plays++; if (v.plays <= interrupt) return Promise.reject(new DOMException('interrupted', 'AbortError')); if (refuse) return Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); v.paused = false; return Promise.resolve(); }, pause() { v.paused = true; } }; videos.push(v); return v; } };
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }), after(v) { v.isConnected = true; } };
  const film = createFilm({ gl, canvas, document, fetch: async (url, { signal }) => { fetched.push(url); signals.push(signal); return { ok: !missing, status: 404, arrayBuffer: async () => new ArrayBuffer(8) }; }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: u => revoked.push(u) } });
  return { film, videos, fetched, signals, revoked, gl };
}
async function ready(o) { const r = rig(o); r.film.warm(); r.film.load(); for (let i = 0; i < 5; i++) await settle(); return r; }

test('one shared clip and only tonight\'s nebula are downloaded, together at most 10 MB', async () => {
  const { film, fetched } = await ready(); assert.deepEqual(fetched, [OPEN.url, BLASTS.cathead.url]); assert.equal(film.ready, true);
  for (const b of Object.values(BLASTS)) { assert.ok(OPEN.bytes + b.bytes < 9.5e6); assert.equal(b.to, 643); assert.ok(b.from <= OPEN.to && b.from > OPEN.from, '兩支有重疊，換片時不會空一格'); } assert.match(OPEN.url, /^\/ro\/client\/sky\/finger-open\.mp4\?v=[0-9a-f]{12}$/); assert.match(BLASTS.cathead.url, /^\/ro\/client\/sky\/finger-cathead-([0-9a-f]{12})\.mp4\?v=\1$/, '換過內容的用新檔名');
});
test('a phone that refuses to play, or a missing file: never ready, says why, nothing thrown', async () => {
  const a = await ready({ refuse: true }); assert.equal(a.film.ready, false); assert.equal(a.film.diagnostics().why, 'NotAllowedError'); a.film.sync(3); a.film.draw();
  const b = await ready({ missing: true }); assert.equal(b.film.ready, false); assert.equal(b.film.diagnostics().why, 'http-404');
});
test('interrupted muted warmup reuses each blob for one retry; denial and hidden playback stay blocked', async () => {
  for (const [options, state, plays] of [
    [{ interrupt: 1 }, 'ready', 2], [{ interrupt: 2 }, 'failed', 2],
    [{ interrupt: 1, hidden: true }, 'failed', 1], [{ refuse: true }, 'failed', 1],
  ]) {
    const { film, videos, fetched } = await ready(options);
    assert.equal(film.diagnostics().state, state);
    assert.deepEqual(videos.map(v => v.plays), [plays, plays]);
    assert.deepEqual(fetched, [OPEN.url, BLASTS.cathead.url]);
  }
});
test('stopping a pending prewarm aborts both requests and never attaches video', async () => {
  const { film, videos, signals, revoked } = rig();
  film.load(); film.stop(); await settle();
  assert.equal(film.diagnostics().state, 'stopped');
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true]);
  assert.ok(videos.every(v => !v.isConnected && v.plays === 0));
  assert.deepEqual(revoked, []);
});
test('intentional pause ignores a pending play rejection; an active rejection still fails', async () => {
  const { film, videos: [open] } = await ready();
  let reject;
  open.play = () => new Promise((_, fail) => { reject = fail; });
  film.sync(1); film.rest(); reject(new DOMException('paused', 'AbortError')); await settle();
  assert.equal(film.ready, true);
  film.sync(1); reject(new DOMException('blocked', 'NotAllowedError')); await settle();
  assert.equal(film.diagnostics().why, 'NotAllowedError');
});
test('the clock leads: small drift is caught up by speed, a big one by a jump', () => {
  assert.equal(chase(0.03), 1); assert.equal(chase(0.1), 1.08); assert.equal(chase(-0.1), 0.92); assert.equal(chase(0.3), 'seek');
  assert.equal(clipTime(OPEN, 22 / FPS), 0); assert.ok(Math.abs(clipTime(BLASTS.cathead, 475 / FPS) - 247 / FPS) < 1e-9, '觸地那一格'); assert.equal(clipTime(OPEN, 99), (OPEN.to - OPEN.from + 0.5) / FPS);
});
test('後段開播慢了：停在前段最後一格等它追上，不倒退；下一次大招不會先看到上一次的最後一格', async () => {
  const { film, videos: [open, blast] } = await ready(); film.sync(7.5); open.frame(7.03); film.sync(7.8); await settle(); blast.frame(0.07); film.sync(7.81); assert.equal(film.current, 'open', '7.67 秒的畫面不能接在 7.76 秒後面'); blast.frame(0.2); film.sync(7.82); assert.equal(film.current, 'cathead');
  assert.equal(film.upload(), true); film.rest(); film.sync(1); assert.equal(film.upload(), false); open.frame(0.3); assert.equal(film.upload(), true);
});
test('the second clip takes over only when it really has a picture', async () => {
  const { film, videos: [open, blast] } = await ready(); film.sync(7.5); open.frame(6.77); assert.equal(film.current, 'open'); assert.equal(blast.paused, true);
  film.sync(7.61); await settle(); assert.equal(blast.paused, false); assert.equal(film.current, 'open', '後段還沒有畫面，前段接著播'); blast.frame(0.01); film.sync(7.62); assert.equal(film.current, 'cathead'); assert.ok(Math.abs(film.at - 7.61) < 1e-9); film.sync(7.7); assert.equal(open.paused, true);
});
test('a picture is sent to the graphics chip once, and the film over the canvas hides the other clip', async () => {
  const { film, videos: [open, blast], gl } = await ready(); film.sync(2); await settle(); open.frame(1.2); film.upload(); film.upload(); assert.equal(film.diagnostics().uploads, 1); assert.equal(gl.uploads, 1); film.upload(true); assert.equal(gl.uploads, 2);
  film.over(true); assert.equal(open.style.zIndex, 'auto'); assert.equal(blast.style.zIndex, '-1'); assert.ok(open.isConnected && blast.isConnected, '藏在畫布後面，不是拿掉'); film.over(false); assert.equal(open.style.zIndex, '-1');
  assert.ok(film.texture); film.rest(true); assert.equal(film.texture, null); assert.equal(film.ready, true);
});
test('stop lets everything go', async () => { const { film, videos, revoked } = await ready(); film.over(true); film.stop(); assert.equal(film.ready, false); assert.deepEqual(revoked, ['blob:x', 'blob:x']); assert.ok(videos.every(v => v.paused && !v.isConnected)); });
test('cropping is the same as object-fit: cover', () => { assert.deepEqual(cropOf(720, 1560), [1, 1]); const [x, y] = cropOf(1170, 2097); assert.equal(x, 1); assert.ok(Math.abs(y - 0.8272) < 1e-3); assert.equal(cropOf(700, 1560)[1], 1); });

test('phone lab: late frames, the switch, and the one line that the inbox accepts', () => {
  const s = sum([{ gap: 16, main: 1 }, { gap: 16, main: 1 }, { gap: 16, main: 1 }, { gap: 34, main: 3 }]); assert.deepEqual(s, { fps: 48.8, late: 25, worst: 34, main: 1.5 });
  const r = { rows: { game: s, tex: s, over: s, after: s }, cut: [{ gap: 17, lag: -1 }, { gap: 40, lag: 2 }], burst: [5.24, 3.1], drop: [0, 1], off: 0.03, load: 900 }; assert.match(say(r), /切換那一下最久 40 毫秒、差 2 格/);
  const text = line(r, 'abcd1234', '1170x2097'); assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx: text }] }).rows[0].fx, text);
});
void test('手機量測頁：玻璃裂痕開／關各四次、順序頭尾對稱、結果帶在同一行；圖沒上架＝說沒量到、別的數字照算', async () => {
  const rig = found => { const seen = []; let set = null, live = false; const crack = { start() { set = 'tall-2'; if (!found) set = null; }, shock() { live = set !== null; }, stop() { set = null; live = false; }, diagnostics: () => ({ set, ready: found && set !== null, live }) };
    return { seen, on: () => live, kit: { glass: { crack, diagnostics: () => ({ plan: live ? null : 'direct' }) }, steps: async () => {}, even: async () => { seen.push(live); }, burst: async () => (live ? [6.4, 6.6, 6.5, 9] : [6, 6.2, 6.1, 9]), tell() {} } }; };
  const A = rig(true), got = await runCrack(A.kit); assert.deepEqual(A.seen, [false, true, true, false, false, true, true, false]); assert.deepEqual(got, { off: 6.15, on: 6.55, plan: 'direct' }); assert.equal(A.on(), false, '量完收掉');
  const s = { fps: 60, late: 0, worst: 17, main: 1 }, r = { rows: { game: s, tex: s, over: s, after: s }, cut: [{ gap: 17, lag: 0 }], burst: [5, 6], drop: [0, 0], off: 0, load: 1, crack: got };
  assert.match(say(r), /玻璃裂痕：一格多 0\.40 毫秒$/); const text = line(r, 'abcd1234', '1170x2097'); assert.match(text, /\|crack:6\.15\/6\.55\/direct$/); assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx: text }] }).rows[0].fx, text);
  assert.match(say({ ...r, crack: await runCrack(rig(false).kit) }), /玻璃裂痕這次沒量到$/);
});
