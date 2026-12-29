// G8L-211 S11-A: every scenario drives the shipped page from its public entries (the toggle button and Native's pushes).
// Shared by the wiring test and its mutants. `deps` names the M58 cell a scenario covers: dependency x arrival.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mob, self} from './odin-sight-browser.mjs';
import {GUARD_SCENARIOS} from './odin-sight-guard-scenarios.mjs';
import {INTENT_SCENARIOS} from './odin-sight-intent-scenarios.mjs';
import {LIFECYCLE_SCENARIOS} from './odin-sight-lifecycle-scenarios.mjs';
import {PERF_SCENARIOS} from './odin-sight-perf-scenarios.mjs';

const contract = JSON.parse(readFileSync(new URL('../../docs/g211/native-contract/persistent_agent_commands.json', import.meta.url), 'utf8'));
const clockAhead = s => s.page.clock.pauseAt(Date.now() + 2000);
const linkDead = async s => { const d = await s.diag(); assert.equal(d.session, false); assert.equal(d.held, 0); assert.equal(d.holding, false); };
const REFUSED = {status: 409, body: {code: 'ownership_conflict', error: 'ownership_conflict', admission: 'refused'}};

// The button goes half -> full -> closed, one step per tap and none during a film (R4b, R5). Where a scenario only needs the wish to turn, on or off,
// after the opening click, it uses the same toggle() the button's last step calls (toggleBehindLock).
export const SCENARIOS = [
  // --- PLAN §5 S11-A test 1: the sender.
  {name: 'plan1 click sends odin_eye with exactly the Native payload and does not open', deps: 'send', async run(s) {
    await s.click();
    await s.waitPosts(1);
    const body = s.posts[0], spec = contract.commands?.find?.(row => row.action === 'odin_eye') ?? contract.actions?.find?.(row => row.action === 'odin_eye');
    assert.ok(spec, 'contract row');
    assert.deepEqual(Object.keys(body).sort(), ['action', 'commandId', 'on', 'viewerToken']);
    assert.equal(body.action, 'odin_eye');
    assert.equal(body.on, true);
    assert.equal(typeof body.viewerToken, 'string');
    assert.equal(body.viewerToken, await s.evaluate(() => globalThis.stateWriter.token()));
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false);
    assert.equal((await s.eyeState()).open, true); // The button reacts at once; the lane does not.
  }},
  {name: 'plan1 rapid clicks send only the debounced result, at most 2 per second', deps: 'send', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    assert.equal(s.posts[0].on, true);
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.settled();
    assert.equal(s.posts.length, 1);
    await s.page.clock.runFor(499);
    await s.settled();
    assert.equal(s.posts.length, 1, 'still inside the 500 ms gap');
    await s.page.clock.runFor(1);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, false, 'only the last intent goes out');
    await s.page.clock.runFor(2000);
    await s.settled();
    assert.equal(s.posts.length, 2);
  }},
  {name: 'plan1 off-on-off inside the gap sends nothing new', deps: 'send', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye(); // Native says on, and its answer to the off below has not arrived yet.
    await s.page.clock.runFor(500);
    await s.toggleBehindLock();
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, false);
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.page.clock.runFor(2000);
    await s.settled();
    assert.equal(s.posts.length, 2, 'Native already has the last intent');
  }},
  {name: 'plan1 on-off-on inside the gap asks again, so the new session gets its own base', deps: 'send', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    assert.notEqual(s.posts[1].commandId, s.posts[0].commandId);
  }},
  // --- PLAN test 2 / M58 sight base, eye:on arrival order.
  {name: 'plan2 eye:on first then base: session opens and the scene is complete', deps: 'eye:first base:later', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    assert.deepEqual((await s.view()).ids, []);
    s.base(0);
    s.ev(1, mob(100));
    await s.settled();
    const view = await s.view();
    assert.equal(view.open, true);
    assert.equal(view.blocked, false);
    assert.equal(view.map, 'prt_fild08');
    assert.ok(view.ids.includes(100));
  }},
  {name: 'plan2 base first then eye:on: the held frames flush in order and the scene is complete', deps: 'base:first eye:later', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    s.ev(1, mob(100));
    s.ev(2, mob(101, 12));
    await s.settled();
    assert.equal(await s.isOpen(), false);
    const d = await s.diag();
    assert.equal(d.held, 3);
    assert.equal(d.holding, true);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    const view = await s.view();
    assert.equal(view.blocked, false, 'flushed in ss order');
    assert.ok(view.ids.includes(100) && view.ids.includes(101));
    assert.equal((await s.diag()).held, 0);
    assert.equal((await s.diag()).holding, false);
  }},
  {name: 'plan2 hold keeps only the latest base and the events after it', deps: 'base:first', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    s.ev(1, mob(100));
    s.base(0);
    s.ev(1, mob(101));
    await s.settled();
    assert.equal((await s.diag()).held, 2, 'the older base and its events are gone already');
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    const view = await s.view();
    assert.ok(view.ids.includes(101));
    assert.ok(!view.ids.includes(100));
  }},
  {name: 'plan2 event without a held base is not kept', deps: 'base:missing', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.ev(1, mob(100));
    await s.settled();
    assert.equal((await s.diag()).held, 0);
    assert.equal((await s.diag()).holding, false);
  }},
  {name: 'plan2 three seconds without eye:on discards the hold, and a later on rebuilds and asks again', deps: 'eye:never', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    s.ev(1, mob(100));
    await s.settled();
    assert.equal((await s.diag()).holding, true);
    await s.page.clock.runFor(2999);
    assert.equal((await s.diag()).held, 2, 'still waiting at 2999 ms');
    await s.page.clock.runFor(1);
    await s.until('hold released', async () => (await s.diag()).hold_expired === 1);
    await linkDead(s);
    assert.equal((await s.probe()).traces.filter(t => t[1] === 'hold_expired').length, 1);
    assert.equal(await s.isOpen(), false);
    s.ev(2, mob(101));
    await s.settled();
    assert.equal((await s.diag()).held, 0, 'frames after the release are dropped');
    s.eye(false);
    await s.settled();
    assert.equal((await s.diag()).session, false, 'an off does not rebuild');
    await s.page.clock.runFor(500);
    await s.settled();
    assert.equal(s.posts.length, 1);
    // Pressure cleared: Native's on arrives late. The page must really get a scene again, not only keep a promise.
    s.eye(true);
    await s.settled();
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    s.base(0);
    s.ev(1, mob(102));
    await s.settled();
    const view = await s.view();
    assert.equal(view.open, true);
    assert.equal(view.blocked, false);
    assert.ok(view.ids.includes(102));
    assert.ok(!view.ids.includes(100));
  }},
  {name: 'hold over 4096 items drops the oldest events, traces once and asks for a new base', deps: 'base:pressure', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    // Short events, so that the item cap is the one reached (2000 full 'in' entries would hit the 512 KiB cap first).
    const crowd = (from, count) => Array.from({length: count}, (_, i) => ({e: 'stop', id: from + i, x: 1, y: 1, at: 1}));
    s.ev(1, ...crowd(1000, 2000));
    s.ev(2, ...crowd(4000, 2000));
    s.ev(3, ...crowd(7000, 2000));
    await s.settled();
    const held = await s.diag();
    assert.ok(held.heldItems <= 4096, `items ${held.heldItems}`);
    assert.equal(held.hold_dropped, 1);
    assert.equal(held.held, 3, 'base and the two newest events');
    assert.equal((await s.probe()).traces.filter(t => t[1] === 'hold_dropped').length, 1);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    assert.equal((await s.view()).blocked, true, 'never a half scene');
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    s.base(0);
    s.ev(1, mob(103));
    await s.settled();
    const view = await s.view();
    assert.equal(view.blocked, false);
    assert.deepEqual(view.ids.filter(id => id >= 1000), []);
    assert.ok(view.ids.includes(103));
  }},
  {name: 'hold pressure traces once per hold however many events drop', mutantKey: 'hold over 4096 many', deps: 'base:pressure', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    const crowd = (from, count) => Array.from({length: count}, (_, i) => ({e: 'stop', id: from + i, x: 1, y: 1, at: 1}));
    for (let ss = 1; ss <= 8; ss += 1) s.ev(ss, ...crowd(1000 * ss, 1000));
    await s.settled();
    const d = await s.diag();
    assert.ok(d.hold_dropped >= 4, `drops ${d.hold_dropped}`);
    assert.equal((await s.probe()).traces.filter(t => t[1] === 'hold_dropped').length, 1);
  }},
  {name: 'hold over 512 KiB drops the oldest events; a base over the cap is not kept at all', deps: 'base:pressure', async run(s) {
    await s.click();
    await s.waitPosts(1);
    const big = id => ({...mob(id), nm: 'x'.repeat(300 * 1024)});
    s.base(0);
    s.ev(1, big(100));
    s.ev(2, big(101));
    await s.settled();
    const d = await s.diag();
    assert.ok(d.heldBytes <= 512 * 1024, `bytes ${d.heldBytes}`);
    assert.equal(d.hold_dropped, 1);
    assert.equal(d.held, 2);
    s.base(0, {self: {...self(), nm: 'x'.repeat(600 * 1024)}});
    await s.settled();
    const after = await s.diag();
    assert.equal(after.held, 0);
    assert.equal(after.holding, false);
    assert.equal(after.hold_oversize, 1);
    assert.equal(after.lossy, true);
  }},
  {name: 'end frame while waiting clears the hold', deps: 'base:first end', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    assert.equal((await s.diag()).held, 1);
    s.end(1);
    await s.settled();
    const d = await s.diag();
    assert.equal(d.held, 0);
    assert.equal(d.holding, false);
    assert.equal(d.session, true, 'still waiting for the answer to the on');
  }},
  // --- PLAN test 3: closing.
  {name: 'plan3 closing is local at once: 0 rAF, closed view, empty hold, no parse, then off is sent', deps: 'close', async run(s) {
    await s.openEye([mob(100)]);
    await s.toggleBehindLock();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false);
    await linkDead(s);
    const parses = (await s.probe()).sightParses;
    s.base(0);
    s.ev(1, mob(101));
    await s.settled();
    assert.equal((await s.probe()).sightParses, parses, 'closed: dropped before JSON.parse');
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, false);
    await s.until('close finished', async () => (await s.eyeState()).phase === 'closed');
    const stopped = await s.probe();
    assert.equal(stopped.eyeLive, 0);
    await s.until('other frames pass', async () => (await s.probe()).otherCalls >= stopped.otherCalls + 20);
    const later = await s.probe();
    assert.equal(later.eyeCalls, stopped.eyeCalls, 'no eye rAF callback after the close');
    assert.equal(later.eyeLive, 0);
    assert.equal(await s.evaluate(() => Object.isFrozen(globalThis.roOdinSight.view(0))), true);
    assert.equal(await s.evaluate(() => localStorage.getItem('ghostIsland.odinEye.open')), '0');
  }},
  {name: 'eye frame advances the timeline every frame, so the queue never fills', deps: 'view', async run(s) {
    await s.openEye();
    s.ev(1, mob(100));
    await s.settled();
    const queued = await s.evaluate(async () => {
      const before = globalThis.__sightProbe.eyeCalls;
      while (globalThis.__sightProbe.eyeCalls < before + 3) await new Promise(resolve => requestAnimationFrame(resolve));
      return globalThis.roOdinSight.diagnostics();
    });
    assert.equal(queued.session, true);
    assert.equal((await s.eyeState()).running, true);
    assert.equal((await s.probe()).frameTicks > 0, true, 'lane ticked from the eye frame');
  }},
  {name: 'the timeline drains on the eye frame without any view call from outside', mutantKey: 'eye frame advances queue', deps: 'view', async run(s) {
    await s.openEye();
    // S11-B's drawing also takes a view each frame: with no scene to draw, the eye's own frame must still do it.
    await s.evaluate(() => { globalThis.__sightProbe.sceneOff = true; });
    // Far above the timeline's 4096 cap in total: only the per-frame advance keeps it from overflowing and blocking.
    const at = Date.now() - 60000;
    for (let round = 0, ss = 1; round < 6; round += 1) {
      const batch = Array.from({length: 1000}, (_, i) => ({e: 'stop', id: 900000 + i, x: 1, y: 1, at}));
      s.ev(ss, ...batch);
      ss += 1;
      await s.settled();
      const start = (await s.probe()).frameTicks;
      await s.until('a frame passes', async () => (await s.probe()).frameTicks > start + 1);
    }
    const blocked = await s.evaluate(() => globalThis.roOdinSight.view(performance.now()).blocked);
    assert.equal(blocked, false);
  }},
  // --- PLAN test 4 / M58 disconnect.
  {name: 'plan4 disconnect destroys the session; a full with eye off rebuilds and asks exactly once; new epoch resets lost', deps: 'disconnect:after-open full:later', async run(s) {
    await s.openEye();
    s.sight({k: 'ev', ss: 1, ev: [], lost: 7});
    await s.settled();
    assert.equal((await s.view()).nativeLost, 7);
    s.setEpoch('sight-e2');
    s.setAutoFull(true, {on: false});
    s.dropStream();
    await s.until('session destroyed', async () => (await s.diag()).session === false || s.streams() >= 2);
    await s.until('reconnected', () => s.streams() >= 2);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    s.full({on: false});
    await s.settled();
    assert.equal(s.posts.length, 2, 'once per stream');
    assert.equal((await s.diag()).session, true);
    s.receipt(s.posts[1]);
    s.eye(true);
    await s.waitOpen();
    s.sight({k: 'base', ss: 0, why: 'OPEN', map: 'prt_fild08', epoch: 's-e2', self: self()});
    await s.settled();
    const view = await s.view();
    assert.equal(view.nativeLost, 0, 'a new epoch does not keep the old count');
    assert.equal(view.blocked, false);
  }},
  {name: 'disconnect while frames are held drops them; only the new stream fills the scene', deps: 'base:disconnect-midway', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    s.ev(1, mob(100));
    await s.settled();
    assert.equal((await s.diag()).held, 2);
    s.setAutoFull(false);
    s.dropStream();
    await s.until('hold cleared', async () => (await s.diag()).held === 0);
    assert.equal((await s.diag()).hold_expired, 0, 'dropped by the disconnect, not by the timer');
    await s.until('reconnected', () => s.streams() >= 2 && s.viewerCount() >= 1);
    s.setEpoch('sight-e2');
    s.full({on: true});
    await s.waitOpen();
    await s.waitPosts(2);
    s.base(0);
    s.ev(1, mob(101));
    await s.settled();
    const view = await s.view();
    assert.ok(view.ids.includes(101));
    assert.ok(!view.ids.includes(100));
  }},
  {name: 'disconnect between the request and eye:on: the new stream asks again', deps: 'eye:disconnect-midway', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.setEpoch('sight-e2');
    s.setAutoFull(true, {on: false});
    s.dropStream();
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    assert.equal(await s.isOpen(), false);
    s.eye(true);
    await s.waitOpen();
  }},
  {name: 'disconnect while a debounced send is waiting cancels it', deps: 'disconnect:midway', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.click(); // Off, waiting for the gap.
    s.setAutoFull(false);
    s.dropStream();
    await s.until('stream gone', () => s.viewerCount() === 0);
    await s.until('reconnected', async () => {
      await s.page.clock.runFor(1000);
      return s.streams() >= 2 && s.viewerCount() >= 1;
    });
    await s.settled();
    assert.equal(s.sentCount(false), 0);
    assert.equal(s.posts.length, 1);
  }},
  {name: 'click while disconnected waits for the next full', deps: 'disconnect:first full:later', async run(s) {
    await s.waitLinkless();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('stream gone', () => s.viewerCount() === 0);
    await s.toggleBehindLock();
    await s.waitLoaded();
    await s.until('reconnected', () => s.streams() >= 2 && s.viewerCount() >= 1);
    await s.settled();
    assert.equal(s.posts.length, 0, 'no full on this stream yet');
    assert.equal((await s.diag()).sentOn, null);
    s.setEpoch('sight-e2');
    s.full({on: false});
    await s.waitPosts(1);
    assert.equal(s.posts[0].on, true);
  }},
  {name: 'closed during the disconnect: the reconnect does not reopen, and tells a Native that is still on once', deps: 'disconnect:then-close', async run(s) {
    await s.openEye();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('session destroyed', async () => (await s.diag()).session === false);
    await s.toggleBehindLock();
    await s.until('reconnected', () => s.streams() >= 2 && s.viewerCount() >= 1);
    s.setEpoch('sight-e2');
    s.full({on: true});
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).session, false);
    assert.equal(s.sentCount(true), 1);
    await s.until('off sent', () => s.sentCount(false) === 1);
    s.full({on: true});
    await s.settled();
    assert.equal(s.sentCount(false), 1, 'once');
  }},
  {name: 'another page taking over the stream ends the session and its hold', deps: 'disconnect:taken', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    assert.equal((await s.diag()).held, 1);
    s.raw('taken', '{}');
    await s.until('hold cleared', async () => (await s.diag()).session === false);
    assert.equal((await s.diag()).hold_expired, 0);
    assert.equal(await s.isOpen(), false);
  }},
  // --- PLAN test 5.
  {name: 'plan5 ss gap blocks and hides the scene until the next base', deps: 'base:failure', async run(s) {
    await s.openEye([mob(100)]);
    assert.ok((await s.view()).ids.includes(100));
    s.ev(5, mob(101));
    await s.settled();
    const blocked = await s.view();
    assert.equal(blocked.blocked, true);
    assert.deepEqual(blocked.ids, [], 'no half scene');
    s.ev(6, mob(102));
    await s.settled();
    assert.deepEqual((await s.view()).ids, []);
    s.base(0);
    s.ev(1, mob(103));
    await s.settled();
    const back = await s.view();
    assert.equal(back.blocked, false);
    assert.ok(back.ids.includes(103));
    assert.ok(!back.ids.includes(100));
  }},
  {name: 'base never arrives: the eye is open, shows nothing, and closes cleanly', deps: 'base:never', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    const view = await s.view();
    assert.equal(view.blocked, true);
    assert.deepEqual(view.ids, []);
    await s.toggleBehindLock();
    assert.equal(await s.isOpen(), false);
    await s.waitPosts(2);
  }},
  {name: 'broken sight frames are dropped without touching the scene', deps: 'base:failure', async run(s) {
    await s.openEye([mob(100)]);
    s.raw('sight', '{not json');
    s.raw('sight', '[1,2]');
    s.sight({k: 'ev', ss: 2, ev: [mob(200)], cid: 10});
    s.sight({k: 'ev', ss: 2, ev: [mob(201)], cid: 'x'});
    s.sight({k: 'base', ss: 0, why: 'OPEN', map: 'other_map', self: self(), cid: 10});
    await s.settled();
    const view = await s.view();
    assert.equal(view.blocked, false);
    assert.equal(view.map, 'prt_fild08', 'a base for another character does not replace the scene');
    assert.ok(!view.ids.includes(200) && !view.ids.includes(201), 'another character or a broken cid');
    assert.deepEqual(s.errors, []);
  }},
  // --- PLAN test 6.
  {name: 'plan6 closed page load allocates nothing for sight', deps: 'load', async run(s) {
    assert.deepEqual(s.requests.filter(r => /odin-sight-link|rift-viewer/.test(r.path)), []);
    assert.equal(await s.diag(), null);
    assert.equal(await s.isOpen(), false);
    const parses = (await s.probe()).sightParses;
    s.base(0);
    s.ev(1, mob(100));
    await s.settled();
    assert.equal((await s.probe()).sightParses, parses);
    assert.deepEqual(s.requests.filter(r => /odin-sight-link|rift-viewer/.test(r.path)), []);
    assert.equal(await s.diag(), null);
    assert.equal(s.posts.length, 0);
    assert.equal(await s.evaluate(() => globalThis.roOdinSight.view(0) === undefined), true, 'no view object either');
    const window = await s.probe();
    assert.equal(window.eyeLive, 0);
    await s.until('other frames pass', async () => (await s.probe()).otherCalls >= window.otherCalls + 20);
    assert.equal((await s.probe()).eyeCalls, window.eyeCalls);
  }},
  {name: 'page loaded with the eye stored open asks Native after the first full', deps: 'load full:first', storedOpen: true, async run(s) {
    await s.waitLoaded();
    await s.waitPosts(1);
    assert.equal(s.posts[0].on, true);
    assert.equal(await s.isOpen(), false);
    await s.grant(s.posts[0], [mob(100)]);
    assert.ok((await s.view()).ids.includes(100));
  }},
  // --- M51: results come only from Native's push.
  {name: 'M51 CONFIRMED receipt alone never opens', deps: 'eye:never', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false);
    assert.deepEqual((await s.view()).ids, []);
  }},
  {name: 'M51 Native REJECTED closes the eye, says why and sends nothing more', deps: 'eye:failure', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0], 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.isOpen(), false);
    await linkDead(s);
    assert.equal(await s.notice(), '角色目前不在地圖上，無法打開奧丁之眼');
    assert.equal(await s.evaluate(() => localStorage.getItem('ghostIsland.odinEye.open')), '1', 'only the player clears the intent');
    s.eye(false);
    await s.settled();
    assert.equal(s.posts.length, 1);
    assert.equal(s.errors.length, 0);
  }},
  {name: 'M51 refused POST closes the eye and a retry works', deps: 'send:failure', refuse: REFUSED, async run(s) {
    await s.click();
    await s.waitPosts(1);
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).wanted, false);
    assert.equal(s.posts.length, 1, 'a refusal is an answer: no retry');
    // R4b（12/05 使用者）：關眼過場跑完前按鈕不收；玩家等過場結束（按鈕解鎖）再按。
    await s.until('close transition done', async () => !(await s.evaluate(() => document.getElementById('odinEyeToggle').disabled)));
    await s.click();
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    await s.grant(s.posts[1], [mob(100)]);
    assert.ok((await s.view()).ids.includes(100));
  }},
  {name: 'M51 unknown POST failure is not a rejection: the page keeps waiting for the push', deps: 'send:failure', refuse: {status: 500, body: {error: 'internal'}}, async run(s) {
    await s.click();
    await s.waitPosts(1);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.eyeState()).open, true);
    s.eye(true);
    await s.waitOpen();
  }},
  {name: 'M51 late result of an old on does not close a newer wait', deps: 'eye:failure', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    const first = s.posts[0];
    await s.toggleBehindLock();
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    await s.toggleBehindLock();
    await s.page.clock.runFor(500);
    await s.waitPosts(3);
    s.receipt(first, 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.settled();
    assert.equal((await s.diag()).wanted, true);
  }},
  {name: 'M51 Native eye off closes the picture and asks Native once, never an off', deps: 'eye:later', async run(s) {
    await s.openEye([mob(100)]);
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    assert.equal((await s.view()).open, false);
    assert.deepEqual((await s.view()).ids, []);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    await s.settled();
    assert.equal(s.posts.length, 2);
  }},
  {name: 'Native end frame closes the picture and asks Native once, never an off', deps: 'base:end', async run(s) {
    await s.openEye();
    s.end(1, 'GONE');
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    assert.equal((await s.view()).open, false);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    s.eye(false);
    await s.settled();
    assert.equal(s.posts.length, 2, 'the eye off behind the end frame asks nothing more');
  }},
  {name: 'an eye off older than the latest on does not close it', deps: 'eye:reordered', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    await s.waitOpen();
    await s.toggleBehindLock();
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    await s.toggleBehindLock();
    await s.settled();
    s.eye(true); // Older than the off still on its way: the eye must wait for the answer to the new on.
    await s.settled();
    assert.equal(await s.isOpen(), false);
    await s.page.clock.runFor(500);
    await s.waitPosts(3);
    s.eye(true); // The first on's value again, now after the new on left.
    await s.waitOpen();
    s.eye(false); // The off, with the new on not answered yet: the picture follows Native, and the player's on stands.
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).wanted, true);
    await s.page.clock.runFor(500);
    await s.settled();
    assert.equal(s.posts.length, 3, 'the on already out answers this off: no new request');
    s.receipt(s.posts[2]);
    s.eye(true);
    s.base(0);
    await s.waitOpen();
    await s.settled();
    s.eye(false); // After the receipt it is real: Native's state, and the intent asks again.
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    await s.page.clock.runFor(500);
    await s.waitPosts(4);
    assert.equal(s.posts[3].on, true);
    assert.equal((await s.diag()).wanted, true);
  }},
  // --- M58 full; §6-1.
  {name: 'section6-1 full without eye changes nothing, open or waiting', deps: 'full:missing-eye', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.full(undefined);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).nativeEye, null);
    assert.equal(s.posts.length, 1);
    s.eye(true);
    await s.waitOpen();
    s.full(undefined);
    await s.settled();
    assert.equal(await s.isOpen(), true);
  }},
  {name: 'section6-1 full with eye:null waits for the delta and changes nothing', deps: 'full:null-eye', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.full(null);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).nativeEye, null);
    s.eye(true);
    await s.waitOpen();
    s.full(null);
    await s.settled();
    assert.equal(await s.isOpen(), true, 'null is not shut');
    s.base(0);
    await s.settled();
    assert.equal((await s.view()).blocked, false);
  }},
  {name: 'click before the first full: nothing is sent until it arrives, then once', deps: 'full:later', sendFull: false, gate: false, async run(s) {
    await s.click();
    await s.waitLoaded();
    await s.settled();
    assert.equal(s.posts.length, 0);
    s.full({on: false});
    await s.waitPosts(1);
    s.full({on: false});
    await s.settled();
    assert.equal(s.posts.length, 1);
  }},
  {name: 'click before the first full that says on: opens and still asks for its base', deps: 'full:later eye:first', sendFull: false, gate: false, async run(s) {
    await s.click();
    await s.waitLoaded();
    s.full({on: true});
    await s.waitOpen();
    await s.waitPosts(1);
    assert.equal(s.posts[0].on, true);
    s.base(0);
    await s.settled();
    assert.equal((await s.view()).blocked, false);
  }},
  {name: 'full never arrives: no send, no open, and closing is clean', deps: 'full:never', sendFull: false, gate: false, async run(s) {
    await s.click();
    await s.waitLoaded();
    await s.settled();
    assert.equal(s.posts.length, 0);
    assert.equal(await s.isOpen(), false);
    await s.toggleBehindLock();
    await s.until('wanted off', async () => (await s.diag()).wanted === false);
    await s.settled();
    assert.equal(s.posts.length, 0);
    await linkDead(s);
  }},
  {name: 'stream cut before the first full: the next stream full decides', deps: 'full:disconnect-midway', sendFull: false, gate: false, async run(s) {
    await s.click();
    await s.waitLoaded();
    s.setAutoFull(true, {on: false});
    s.dropStream();
    await s.waitPosts(1);
    assert.equal(s.posts[0].on, true);
    assert.equal(s.posts.length, 1);
  }},
  {name: 'a duplicate or skipped delta does not move the eye', deps: 'eye:stale', async run(s) {
    await s.openEye();
    s.staleDelta({eye: {on: false}});
    await s.settled();
    assert.equal(await s.isOpen(), true, 'duplicate seq');
    assert.equal((await s.diag()).nativeEye, true);
    // A gap reconnects (state-delta.js:423) and never counts as a value: the eye comes back from the new stream's full.
    s.setAutoFull(true, {on: true});
    const streams = s.streams();
    s.gapDelta({eye: {on: false}});
    await s.until('reconnected', () => s.streams() > streams);
    await s.waitOpen();
    assert.equal((await s.diag()).nativeEye, true);
    assert.equal(s.sentCount(false), 0);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true, 'the old session went with the old stream: the new one asks for its base');
  }},
  // --- The module is an async dependency too.
  {name: 'closed again before the module arrives: nothing is sent', deps: 'module:later', async run(s) {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await s.page.route('**/odin-sight-link.mjs*', async route => { await held; await route.continue(); });
    await s.click();
    await s.toggleBehindLock();
    release();
    await s.waitLoaded();
    assert.equal((await s.diag()).wanted, false);
    await s.settled();
    assert.equal(s.posts.length, 0);
  }},
  {name: 'module load failure: the eye stays usable and the next open loads it', deps: 'module:failure', async run(s) {
    let fail = true;
    await s.page.route('**/odin-sight-link.mjs*', route => fail ? route.abort() : route.continue());
    await s.click();
    await s.until('load refused', () => s.evaluate(() => globalThis.__sightProbe.loadFailures >= 1));
    assert.equal(await s.diag(), null);
    fail = false;
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.waitPosts(1);
    await s.grant(s.posts[0], [mob(100)]);
    assert.ok((await s.view()).ids.includes(100));
  }},
  {name: 'predicates are strict booleans at every stage', deps: 'predicates', async run(s) {
    const kinds = () => s.evaluate(() => typeof globalThis.roOdinSight.isOpen());
    assert.equal(await kinds(), 'boolean');
    await s.openEye();
    assert.equal(await s.isOpen(), true);
    assert.equal(await kinds(), 'boolean');
    await s.toggleBehindLock();
    assert.equal(await s.isOpen(), false);
    assert.equal(await kinds(), 'boolean');
  }},
  // web-perf-bisect r7: a travel's destination is loaded from the send on (odin-rbl-stage prime), so the stage leaves the eye's map; when the cover
  // goes with no travel (refused, timed out: Background uncover -> app.js roTravelCover.lifted) the page asks Native for a new base, once.
  // The stage is stood in for (app.js odinRblStage, a top-level let): active false = it left the eye's map, true = it still shows it.
  {name: 'r7 travel cover lifted with the stage gone from the map asks for a new base', deps: 'base:rebase', async run(s) {
    await s.openEye();
    await s.page.evaluate(() => { odinRblStage = { active: () => true, open: () => null }; globalThis.roTravelCover.lifted(); odinRblStage = null; }); // eslint-disable-line no-undef
    await s.settled();
    assert.equal(s.posts.length, 1, 'the stage still shows the map: nothing asked');
    await s.page.evaluate(() => { odinRblStage = { active: () => false, open: () => null }; globalThis.roTravelCover.lifted(); odinRblStage = null; }); // eslint-disable-line no-undef
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true, 'an on that brings a base');
    assert.notEqual(s.posts[1].commandId, s.posts[0].commandId);
    assert.equal(await s.isOpen(), true, 'Native still has the eye on and pushes it no more (live, 12/26): the new session is open and waits only for its base');
    await s.grant(s.posts[1]);
    assert.equal(await s.isOpen(), true);
    await s.settled();
    assert.equal(s.posts.length, 2, 'asked once');
  }},
  // R3 (G8L-211 A1): 'the scene turns active only on Native push' checked the self-written combat scene (roOdinScene), archived with it.
  ...LIFECYCLE_SCENARIOS,
  ...INTENT_SCENARIOS,
  ...GUARD_SCENARIOS,
  ...PERF_SCENARIOS,
];
