// G8L-211 S11-A: performance judged by simulation (DECISIONS 11/06): counters, not clocks, driven from the toggle button and Native's pushes.
// Each window prints its counts, so the log is the evidence. The lane itself draws nothing: S11-B's drawing is the 'scene' scope, outside this one.
import assert from 'node:assert/strict';
import {mob} from './odin-sight-browser.mjs';

const QUIET = {layout: 0, draw: 0, dom: 0, net: 0, timer: 0, raf: 0, parse: 0, encode: 0, image: 0, pixels: 0, measure: 0, sorts: 0};
const work = async s => (await s.probe()).work;
function diff(after, before) {
  return Object.fromEntries(Object.entries(after).map(([key, value]) => [key, typeof value === 'number' ? value - before[key] : diff(value, before[key])]));
}
function report(name, delta) {
  console.log(`SIM-PERF ${name} ${JSON.stringify(delta)}`);
  return delta;
}
async function frames(s, count, name) {
  const before = await work(s);
  await s.until(`${count} eye frames`, async () => (await work(s)).ticks >= before.ticks + count);
  return report(name, diff(await work(s), before));
}
async function packets(s, name, send) {
  const before = await work(s);
  send();
  await s.settled();
  return report(name, diff(await work(s), before));
}
// g211-fps-main (12/23): the frame's view fed the self-written scene, archived since R3 (12/02: Legacy is the only scene, fed event by event through due). It was one per
// frame here; nobody draws from it now, so the rule is one every 30 frames (odin-sight-link SWEEP_TICKS: the pass that drops expired corpses), counted over at least two of them.
const SWEEP = 30, WINDOW = 2 * SWEEP;
function assertOnePass(delta) {
  assert.equal(delta.repeatTicks, 0, 'one tick per eye frame');
  assert.equal(delta.dues, delta.ticks, 'one due per eye frame');
  assert.ok(Math.abs(delta.views - delta.ticks / SWEEP) < 1, `one view every ${SWEEP} eye frames: ${delta.views} in ${delta.ticks}`);
  assert.deepEqual(delta.frame, QUIET, 'the frame touches no DOM, canvas, timer, network or parser');
  assert.deepEqual(delta.packet, QUIET);
  assert.equal(delta.ingests, 0);
}
const stops = (count, base) => Array.from({length: count}, (_, i) => ({e: 'stop', id: base + i, x: 1, y: 1, at: Date.now()}));

export const PERF_SCENARIOS = [
  {name: 'sim perf each eye frame does one timeline pass and nothing else, whatever the scene size', deps: 'perf:frame', countWork: true, async run(s) {
    await s.openEye();
    await s.until('base applied on a frame', async () => (await work(s)).baseApplies === 1);
    assertOnePass(await frames(s, WINDOW, 'frame-empty-scene'));
    const crowd = Array.from({length: 500}, (_, i) => mob(1000 + i, 11 + i % 50));
    s.ev(1, ...crowd);
    await s.settled();
    assertOnePass(await frames(s, WINDOW, 'frame-500-entities'));
    assert.equal((await work(s)).baseApplies, 1, 'one base is applied once');
    assert.equal((await work(s)).ingestsInFrame, 0, 'frames are fed by events, never from the frame');
    assert.equal((await s.view()).ids.length, crowd.length + 1, 'the crowd and the player');
  }},
  {name: 'sim perf an open eye spends one parse and one ingest per packet and no DOM, timer or byte count', deps: 'perf:packet', countWork: true, async run(s) {
    await s.openEye();
    const count = 50;
    const delta = await packets(s, 'packet-open-50', () => { for (let i = 0; i < count; i += 1) s.ev(i + 1, ...stops(4, 900000 + i * 10)); });
    assert.equal(delta.ingests, count);
    assert.deepEqual(delta.packet, {...QUIET, parse: count});
  }},
  {name: 'sim perf a held packet is counted once, frames stay idle, and opening feeds them from the event', deps: 'perf:hold', countWork: true, async run(s) {
    await s.click();
    await s.waitPosts(1);
    await s.until('eye running', async () => (await s.eyeState()).running);
    const held = await packets(s, 'packet-held-3', () => { s.base(0); s.ev(1, mob(100)); s.ev(2, mob(101)); });
    assert.deepEqual(held.packet, {...QUIET, parse: 3, encode: 3, timer: 1}, 'one wait timer per hold, not per packet');
    assert.equal(held.ingests, 0);
    const idle = await frames(s, 10, 'frame-while-held');
    assert.equal(idle.dues, 0);
    assert.equal(idle.views, 0);
    assert.deepEqual(idle.frame, QUIET);
    const before = await work(s);
    s.receipt(s.posts[0]);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    const opened = report('open-flush', diff(await work(s), before));
    assert.equal(opened.ingests, 3, 'the hold flushes once');
    assert.equal(opened.ingestsInFrame, 0, 'and not inside a frame');
    // R3 (no covers gate, Legacy is the only scene): the flushed base enters Legacy's map once, as Legacy enters a map (odin-rbl-stage enter:
    // Entity.js new Entity -> EntityView's canvases (5 createElement), the follower guardian's choice (lobby-stage readChoice, 1 parse) and one
    // timer of that entry (bundle enter -> Legacy); nothing more, and the frames after it are idle again.
    assert.deepEqual(opened.frame, {...QUIET, dom: 5, parse: 1, timer: 1}, 'one Legacy map entry, nothing else');
    assertOnePass(await frames(s, WINDOW, 'frame-after-open'));
  }},
  {name: 'sim perf closing stops the timeline at once and later packets cost nothing', deps: 'perf:close', countWork: true, async run(s) {
    await s.openEye([mob(100)]);
    await s.toggleBehindLock();
    const closing = await work(s);
    await s.until('close finished', async () => (await s.eyeState()).phase === 'closed');
    const shatter = report('closing-frames', diff(await work(s), closing));
    assert.equal(shatter.dues, 0);
    assert.equal(shatter.views, 0);
    assert.deepEqual(shatter.frame, QUIET);
    const dropped = await packets(s, 'packet-closed-2', () => { s.base(0); s.ev(1, mob(101)); });
    assert.deepEqual(dropped.packet, QUIET);
    assert.equal(dropped.ingests, 0);
    const shut = await work(s), other = (await s.probe()).otherCalls;
    await s.until('other frames pass', async () => (await s.probe()).otherCalls >= other + 20);
    const after = report('closed-frames', diff(await work(s), shut));
    assert.equal(after.ticks, 0);
    assert.equal(after.dues, 0);
    assert.equal(after.views, 0);
  }},
  {name: 'sim perf a page never opened does no lane work per frame or per packet', deps: 'perf:closed', countWork: true, async run(s) {
    const other = (await s.probe()).otherCalls;
    s.base(0);
    s.ev(1, mob(100));
    await s.settled();
    await s.until('other frames pass', async () => (await s.probe()).otherCalls >= other + 20);
    const total = report('closed-page', await work(s));
    assert.deepEqual(total.packet, QUIET);
    assert.equal(total.ticks, 0);
    assert.equal(total.dues + total.views + total.ingests + total.baseApplies, 0);
  }},
];
