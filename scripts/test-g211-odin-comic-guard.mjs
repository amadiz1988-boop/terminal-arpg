// G8L-211 immersive-hunt-crash（任務條件 R3；使用者 12/16 核准「手機嚴重卡住時自動收回成一個畫面，平常照樣有分格」，g211-roadmap/DECISIONS.md 末列）。
// 規則：只看分格進行中的幀；單幀 ≥250 ms，或連續 3 幀 ≥100 ms＝嚴重卡住→合回一格（導演既有的 seq.end 收尾）；換圖、切回前景後 1 秒內不算；
// 觸發一次停用分格 5 分鐘再試，第二次停到離開沉浸。30 fps 穩定、偶爾一幀 99 ms 都是正常，不收。門檻出處：R3 原文（odin-hunt-comic.mjs GUARD 一處）。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as mod from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import { createComicGuard, GUARD } from '../ops/ro-stack/dashboard/odin-hunt-comic.mjs';
import { world, hunt } from './lib/odin-hunt-rules.mjs';

void test('guard: the thresholds are R3\'s, in one place', () => {
  assert.deepEqual({ ...GUARD }, { oneMs: 250, runMs: 100, runN: 3, quietMs: 1000, offMs: 300000 });
});

void test('guard: normal speed never folds (60 fps, steady 30 fps, a 99 ms frame now and then, two 100 ms frames then a fast one)', () => {
  const g = createComicGuard(); let t = 0;
  for (const ms of [...Array(600).fill(16.7), ...Array(300).fill(33.3), 99, 16, 99, 99, 99, 100, 100, 16, 100, 100, 50, 249]) assert.equal(g.sample(ms, (t += ms), true), false, `${ms} ms`);
  assert.equal(g.trips(), 0); assert.equal(g.allowed(t), true);
});

void test('guard: one frame of 250 ms folds; three in a row of 100 ms fold', () => {
  const a = createComicGuard();
  assert.equal(a.sample(250, 1000, true), true, 'one 250 ms frame');
  const b = createComicGuard();
  assert.deepEqual([b.sample(100, 1000, true), b.sample(120, 1120, true), b.sample(100, 1220, true)], [false, false, true], 'three 100 ms frames');
});

void test('guard: frames outside a comic do not count and break a run', () => {
  const g = createComicGuard();
  assert.equal(g.sample(900, 1000, false), false, 'no comic: a 900 ms frame is not the comic\'s');
  assert.deepEqual([g.sample(150, 1200, true), g.sample(150, 1350, true), g.sample(150, 1500, false), g.sample(150, 1650, true)], [false, false, false, false], 'the run starts again');
});

void test('guard: a map change or coming back to the foreground: 1 s not counted, then counted again', () => {
  const g = createComicGuard();
  g.quiet(10000);
  assert.equal(g.sample(5000, 10001, true), false, 'the frame after the background pause');
  assert.equal(g.sample(300, 10999, true), false, 'still inside 1 s');
  assert.equal(g.sample(300, 11000, true), true, 'from 1 s on it counts');
  const h = createComicGuard();
  h.sample(120, 1000, true); h.sample(120, 1100, true); h.quiet(1150);
  assert.equal(h.sample(120, 2200, true), false, 'quiet breaks a run too');
});

void test('guard: first fold stops comics for 5 minutes, then they come back; a second fold stops them until immersive is off', () => {
  const g = createComicGuard();
  g.sample(300, 1000, true);
  assert.equal(g.allowed(1000), false); assert.equal(g.allowed(1000 + 299999), false); assert.equal(g.allowed(1000 + 300000), true);
  g.sample(300, 400000, true);
  assert.equal(g.trips(), 2); assert.equal(g.allowed(400000 + 3600000), false, 'second: off for the rest of this immersive');
  g.reset();
  assert.equal(g.allowed(0), true, 'a new immersive starts clean'); assert.equal(g.trips(), 0);
});

// The director's side, through its public API, wired as odin-hunt-stage.mjs wires it (panels() asks the guard; a fold calls director.fold).
function guarded(slow) {
  const w = world(mod), g = createComicGuard(); let id = 900, comicWas = false, folds = 0;
  w.panels = 5; const panels = () => (g.allowed(w.tick) ? 5 : 0);
  Object.defineProperty(w, 'panels', { get: panels });
  w.director.set(true, w.tick);
  const fight = hunt(w, { killMs: 8000 });
  let last = w.tick;
  w.run(240000, tick => {
    fight(tick);
    while ([...w.mobs.keys()].filter(k => k >= 900).length < 2) { const h = w.hero.position, a = id * 1.7; w.mob(++id, h[0] + Math.cos(a) * 7, h[1] + Math.sin(a) * 7); }
    const ms = comicWas && slow(tick) ? 300 : tick - last; last = tick;
    if (g.sample(ms, tick, comicWas)) { w.director.fold(tick); folds++; w.foldAt = (w.foldAt ?? []).concat(tick); }
    comicWas = Boolean(w.frames.at(-1)?.out?.comic);
  });
  return { w, g, folds };
}
const comicFrames = w => w.frames.filter(f => f.out?.comic);

void test('director: never slow, comics come and are not folded (guard stays allowed)', () => {
  const { w, folds } = guarded(() => false);
  assert.ok(comicFrames(w).length > 0, 'comics shown'); assert.equal(folds, 0);
});

void test('director: a stall inside a comic folds it back to one panel in the existing merge, and no comic starts while stopped', () => {
  const { w, folds } = guarded(() => true);
  assert.ok(folds >= 1, 'folded');
  const at = w.foldAt[0], after = w.frames.filter(f => f.at > at);
  const merged = after.find(f => f.out?.comic?.beat === 'merge' || !f.out?.comic);
  assert.ok(merged && merged.at - at <= 200, 'the comic goes into its merge (120 ms) at once');
  const next = after.find(f => f.at > merged.at + 200 && f.out?.comic);
  assert.ok(!next || next.at >= at + 300000, `no comic inside the 5 minutes (next at +${next ? next.at - at : '-'} ms)`);
});
