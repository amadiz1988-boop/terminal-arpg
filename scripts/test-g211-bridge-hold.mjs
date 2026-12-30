// G8L-211 bridge-hold（R4，使用者裁定）：海姆達爾過場播到 3.5 秒時，目的地地圖若引擎還沒載完就停在 3.5 秒、畫真實進度條，載完才續播；
// 3.5 秒前就載完則一路播完、不出現進度條。本檔測 heimdall-media.mjs 的定格規則（假影片、假畫格、假時鐘），每個判斷點一個變異必須紅。
// 規則一句話：hold 給了 → 每畫格看 ready()；沒 ready 且播到 3.5 秒 → 暫停在 3.5、每格 paint(true)、播放逾時不計；ready（或停滿 timing.hold）→ paint(false)、續播。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/heimdall-media.mjs'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'g211-bridge-hold-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
let made = 0;
async function load(from, to) {
  if (from === undefined) return import(pathToFileURL(join(import.meta.dirname, '../ops/ro-stack/dashboard/heimdall-media.mjs')).href);
  assert.equal(SOURCE.split(from).length, 2, `mutation anchor: ${from}`);
  const file = join(dir, `m${made++}.mjs`);
  writeFileSync(join(dirname(file), 'voice-loudness.mjs'), readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/voice-loudness.mjs'), 'utf8')); // 影片的人聲放大
  writeFileSync(file, SOURCE.replace(from, () => to));
  return import(pathToFileURL(file).href);
}

class Element extends EventTarget {
  dataset = {}; attrs = {}; textContent = ''; classes = new Set(); style = { setProperty() {} };
  classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c), toggle: (c, on) => (on ? this.classes.add(c) : this.classes.delete(c)) };
  setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; }
}
// 影片時間由測試推：advance(ms) 只在播放中（沒暫停）往前走；畫格 frame() 排進佇列，step() 跑一格。
async function rig(mod, { hold = true, ready = () => false } = {}) {
  const video = new Element(), overlay = new Element(), status = new Element(), body = new Element();
  const frames = new Map();
  let now = 0, id = 0, plays = 0, pauses = 0;
  const seeks = [];
  let time = 0;
  Object.defineProperty(video, 'currentTime', { get: () => time, set: v => { time = v; seeks.push(v); } });
  Object.assign(video, { readyState: 4, paused: true, duration: 7.34,
    load() {}, pause() { this.paused = true; pauses++; }, play() { plays++; this.paused = false; return Promise.resolve(); } });
  const paints = [];
  const media = mod.createHeimdallMedia({ video, overlay, status, body, createImage: () => ({}), wide: () => false, whole: async url => url,
    timing: { login: 10, readiness: 15, load: 40, playback: 300, hold: 5000 },
    frame: fn => { frames.set(++id, fn); return id; }, cancelFrame: n => { frames.delete(n); }, clock: () => now });
  const gate = { ready, paint: on => paints.push(on) };
  const result = media.play({ mapId: 'geffen', name: '吉芬' }, hold ? gate : null);
  await new Promise(r => setTimeout(r, 1));
  seeks.length = 0; // play() 的 currentTime = 0
  const step = () => { const list = [...frames.values()]; frames.clear(); for (const fn of list) fn(); };
  // 16 ms 一格：時鐘、影片時間一起走。
  const advance = ms => { for (let t = 0; t < ms; t += 16) { now += 16; if (!video.paused) time += 0.016; step(); } };
  let settled = null; result.then(r => { settled = r; });
  return { media, video, overlay, status, paints, gate, advance, step, result, settled: () => settled, plays: () => plays, pauses: () => pauses, seeks, time: () => time };
}
const tick = ms => new Promise(r => setTimeout(r, ms));
const mod = await load();
assert.equal(mod.HEIMDALL_HOLD_AT, 3.5, '定格秒數＝使用者裁定的 3.5 秒');

// 規則：地圖沒好 → 停在 3.5 秒、每格畫進度條、播放逾時（300 ms）不計；好了 → 收條、續播、播完。
async function holdsThenPlays(m) {
  let loaded = false;
  const r = await rig(m, { ready: () => loaded });
  r.advance(3440);
  assert.deepEqual([r.video.paused, r.paints.length], [false, 0], `3.44 秒前照常播、沒有進度條 ${r.time()}`);
  r.advance(200);
  assert.equal(r.video.paused, true, `播到 3.5 秒停下 ${r.time()}`);
  assert.ok(r.seeks.includes(3.5) && Math.abs(r.time() - 3.5) < 1e-9, `停在 3.5 秒那一格 ${JSON.stringify(r.seeks)} ${r.time()}`);
  const before = r.paints.length;
  assert.ok(before >= 1 && r.paints.every(on => on), `停著時畫進度條 ${JSON.stringify(r.paints)}`);
  await tick(350); r.advance(1600); await tick(5);
  assert.equal(r.settled(), null, `停著超過播放逾時（300 ms）也不算失敗 ${r.settled()}`);
  assert.ok(r.paints.length > before + 50, `停著的每一格都更新進度條 ${r.paints.length}`);
  const plays = r.plays();
  loaded = true; r.advance(16);
  assert.deepEqual([r.paints.at(-1), r.plays(), r.video.paused], [false, plays + 1, false], `載好：收進度條、從 3.5 秒續播 ${JSON.stringify(r.paints.slice(-3))}`);
  r.advance(160); const n = r.paints.length;
  r.advance(160);
  assert.equal(r.paints.length, n, '續播後不再畫進度條');
  r.video.dispatchEvent(new Event('ended'));
  assert.equal(await r.result, 'ended', '續播完照常結束（再進新圖）');
  r.media.dispose();
}
// 規則：3.5 秒前就好 → 一路播完，不停、不出現進度條。
async function readyEarly(m) {
  let loaded = false;
  const r = await rig(m, { ready: () => loaded });
  r.advance(2000); loaded = true; r.advance(3000);
  assert.deepEqual([r.pauses(), r.paints.length, r.seeks.length], [0, 0, 0], `3.5 秒前已就緒：不停、不畫進度條 ${JSON.stringify(r.paints)}`);
  r.video.dispatchEvent(new Event('ended'));
  assert.equal(await r.result, 'ended');
  r.media.dispose();
}
// 規則：停滿 timing.hold（5000 ms）仍沒好 → 照常續播（不永遠定在那一格）；未滿不續播。
async function capped(m) {
  const r = await rig(m);
  r.advance(3600); await tick(1);
  assert.equal(r.video.paused, true, 'nonvacuous: 停著');
  r.advance(4700);
  assert.equal(r.video.paused, true, `停約 4.8 秒還在等 ${r.paints.at(-1)}`);
  r.advance(400);
  assert.deepEqual([r.video.paused, r.paints.at(-1)], [false, false], `停滿上限照常續播、收進度條 ${JSON.stringify(r.paints.slice(-2))}`);
  r.media.dispose();
}
// 規則：停著時過場被取消（傳送失敗、stop）→ 收進度條、不再排畫格。
async function stoppedWhileHeld(m) {
  const r = await rig(m);
  r.advance(3600);
  assert.equal(r.paints.at(-1), true, 'nonvacuous: 停著有進度條');
  r.media.stop();
  assert.equal(await r.result, 'cancelled');
  assert.equal(r.paints.at(-1), false, '取消時收掉進度條');
  const n = r.paints.length; r.advance(200);
  assert.equal(r.paints.length, n, '取消後不再畫');
}
// 規則：沒給 hold（眼沒開）→ 跟以前一樣一路播完。
async function noHold(m) {
  const r = await rig(m, { hold: false });
  r.advance(5000);
  assert.deepEqual([r.pauses(), r.paints.length], [0, 0], '沒給 hold：不停');
  r.video.dispatchEvent(new Event('ended'));
  assert.equal(await r.result, 'ended');
  r.media.dispose();
}
const CASES = [holdsThenPlays, readyEarly, capped, stoppedWhileHeld, noHold];
for (const check of CASES) void test(`定格規則：${check.name}`, { timeout: 30000 }, () => check(mod));

const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const BAD = {
  neverHolds: ['      if (hold) watching = frame(watch);', '', holdsThenPlays],
  ignoresReady: ['        if (hold.ready() || (heldAt', '        if (false || (heldAt', readyEarly],
  holdsEarly: ['video.currentTime >= HEIMDALL_HOLD_AT - 0.04)', 'video.currentTime >= 3)', holdsThenPlays],
  holdsLate: ['video.currentTime >= HEIMDALL_HOLD_AT - 0.04)', 'video.currentTime >= 4)', holdsThenPlays],
  noPause: ['clearTimeout(timer); video.pause(); video.currentTime', 'clearTimeout(timer); video.currentTime', holdsThenPlays],
  noSeek: ['video.pause(); video.currentTime = HEIMDALL_HOLD_AT; }', 'video.pause(); }', holdsThenPlays],
  timeoutWhileHeld: ['heldAt = clock(); clearTimeout(timer);', 'heldAt = clock();', holdsThenPlays],
  noPaint: ['        if (heldAt !== null) hold.paint(true);\n', '', holdsThenPlays],
  noUnpaint: ['if (heldAt !== null) { heldAt = null; hold.paint(false); run(); }', 'if (heldAt !== null) { heldAt = null; run(); }', holdsThenPlays],
  noResume: ['if (heldAt !== null) { heldAt = null; hold.paint(false); run(); }', 'if (heldAt !== null) { heldAt = null; hold.paint(false); }', holdsThenPlays],
  noCap: ['(heldAt !== null && clock() - heldAt >= timing.hold)', 'false', capped],
  capTooSoon: ['clock() - heldAt >= timing.hold', 'clock() - heldAt >= timing.hold / 2', capped],
  stopKeepsBar: ['        if (heldAt !== null) hold.paint(false);\n', '', stoppedWhileHeld],
  stopKeepsWatching: ['settled = true; clearTimeout(timer); if (watching) cancelFrame(watching);', 'settled = true; clearTimeout(timer);', stoppedWhileHeld],
  holdAtWrongSecond: ['export const HEIMDALL_HOLD_AT = 3.5;', 'export const HEIMDALL_HOLD_AT = 4.0;', holdsThenPlays],
};
for (const [name, [from, to, check]] of Object.entries(BAD))
  void test(`變異 ${name} 必須紅`, { timeout: 30000 }, async () => assert.rejects(async () => check(await load(from, to)), red(name), `mutant ${name} survived`));
