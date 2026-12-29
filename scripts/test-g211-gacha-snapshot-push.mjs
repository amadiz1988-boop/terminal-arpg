// G8L-211 P-GACHA-PUSH (Web): Native N1 (feat/G8L-211-gacha-service-hint 7e4c221) sends one
//   {"v":1,"t":"service","cid","epoch","serviceKind":"GACHA","rev","gen","ts"[,"lost"]}
// to the owner after a gacha snapshot write that changed. It is a hint only (no snapshot body, no seq). Before this change nothing
// on the Web side listened: the page read /api/gacha once on entry, and after arriving on the World Tree it stayed on
// 「暫時無法使用」 because the snapshot was written after the arrival read (r3~r5).
// Chain under test (all real except the hub and the DB rows): FakeHub (N1 model) → PaNotifyRelay → StateSseBroker → SSE text →
// service-push.mjs → the real gacha-v1/app.js → the real gacha-media readGachaEntry on the page's GET /api/gacha.
import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import {FakeHub, FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {connectServicePush} from '../ops/ro-stack/dashboard/service-push.mjs';
const {StateSseBroker} = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
import {chain, canDraw, nativeModel, flush, fireRetry} from './lib/gacha-page-chain.mjs';
const hint = (extra = {}, cid = 7, epoch = 'e1') => ({v: 1, t: 'service', cid, epoch, serviceKind: 'GACHA', rev: 5, gen: 3, ts: 1_700_000_000_000, ...extra});

// ---------------------------------------------------------------- relay (W1)
function relayRig() {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const live = createLiveProjection({relay});
  transport.up();
  relay.subscribe(7, 'page.7');
  const events = [];
  relay.onEvent((e) => events.push(e));
  return {transport, relay, live, events, services: () => events.filter((e) => e.type === 'service'), stop: () => relay.stop()};
}

test('W1: a valid GACHA hint after the full reaches the listeners with only its own fields, and moves neither seq nor mirror', () => {
  const h = relayRig();
  try {
    h.transport.emit(full(1, {map: 'g8l_hub'}));
    const seq = h.live.mirror(7).seq, mirrored = JSON.stringify(h.live.mirror(7).f);
    h.transport.emit(hint());
    h.transport.emit(hint({rev: 6, lost: 2}));
    const out = h.services();
    assert.equal(out.length, 2);
    assert.deepEqual(out[0], {...hint(), type: 'service', cid: 7});
    assert.equal(out[1].lost, 2);
    assert.equal(h.live.mirror(7).seq, seq, 'a hint does not take a seq');
    assert.equal(JSON.stringify(h.live.mirror(7).f), mirrored, 'a hint does not touch the mirrored fields');
    assert.equal(h.relay.metrics.dropped, 0);
  } finally { h.stop(); }
});

for (const [name, frame] of [
  ['rev is a string', hint({rev: '5'})], ['rev is negative', hint({rev: -1})], ['rev is fractional', hint({rev: 1.5})],
  ['rev is missing', (() => { const f = hint(); delete f.rev; return f; })()], ['gen is not an integer', hint({gen: null})],
  ['ts is not an integer', hint({ts: 'now'})], ['lost is zero', hint({lost: 0})], ['lost is negative', hint({lost: -3})],
  ['lost is fractional', hint({lost: 1.5})],
  ['it carries a snapshot body', hint({snapshot: {charId: 7, available: true}})],
  ['it carries an extra large field', hint({note: 'x'.repeat(4000)})],
  ['it carries a command row', hint({command: {commandId: 'x', charId: 7, status: 'CONFIRMED'}})],
]) test(`W1: a GACHA hint is dropped (and counted) when ${name}`, () => {
  const h = relayRig();
  try {
    h.transport.emit(full(1, {map: 'g8l_hub'}));
    h.transport.emit(frame);
    assert.equal(h.services().length, 0);
    assert.equal(h.relay.metrics.dropped, 1);
  } finally { h.stop(); }
});

test('W1: before the full, after gone and from another epoch the hint is dropped; unknown character is ignored', () => {
  const h = relayRig();
  try {
    h.transport.emit(hint());
    h.transport.emit(full(1, {map: 'g8l_hub'}));
    h.transport.emit(hint({}, 7, 'other-epoch'));
    h.transport.emit(hint({}, 99));
    h.transport.emit({v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT'});
    h.transport.emit(hint());
    assert.equal(h.services().length, 0);
  } finally { h.stop(); }
});

test('W1: a hint without a character id wakes nobody (no scan over channels)', () => {
  const h = relayRig();
  try {
    h.transport.emit(full(1, {map: 'g8l_hub'}));
    const frame = hint(); delete frame.cid;
    h.transport.emit(frame);
    assert.equal(h.services().length, 0);
  } finally { h.stop(); }
});

test('W1: a service frame of another kind keeps its old pass-through (command / state rows)', () => {
  const h = relayRig();
  try {
    h.transport.emit(full(1, {map: 'g8l_hub'}));
    const frame = {v: 1, t: 'service', cid: 7, epoch: 'e1', serviceKind: 'KAFRA', state: {derived: {x: 1}}};
    h.transport.emit(frame);
    assert.equal(h.services().length, 1);
    assert.deepEqual(h.services()[0].state, {derived: {x: 1}});
  } finally { h.stop(); }
});

// ---------------------------------------------------------------- state-sse (W2)
function sseRig() {
  let reads = 0;
  const hub = new FakeHub({f: {map: 'g8l_hub', phase: 'IDLE', rev: 5}});
  const transport = hub.connect(), relay = new PaNotifyRelay({transport});
  transport.up();
  const broker = new StateSseBroker({relay, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => { reads += 1; return {status: 200, body: {character: {charId: 7}}}; }, log() {}});
  broker.applySettings({delta: true, safetyNetMs: 5000});
  const open = (characterId = 7, token = 'page.' + characterId) => {
    const response = Object.assign(new EventEmitter(), {writes: [], ok: true, writeHead() {}, write(x) { this.writes.push(String(x)); return this.ok; }, end() {}});
    broker.subscribe({response, accountId: characterId, characterId, optIn: true, token, sessionHash: 's' + characterId});
    return response;
  };
  const events = (response, name) => response.writes.flatMap((b) => b.split('\n\n')).filter((blk) => blk.split('\n').includes('event: ' + name))
    .map((blk) => JSON.parse(blk.split('\n').find((l) => l.startsWith('data: ')).slice(6)));
  return {hub, transport, relay, broker, open, events, reads: () => reads,
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); }};
}

test('W2: the hint is written to that character\'s viewer as a service event, not to another character, with 0 state reads', () => {
  const h = sseRig();
  try {
    const mine = h.open(7), other = h.open(8);
    h.hub.exportGacha(7, {rev: 5, gen: 3});
    const got = h.events(mine, 'service');
    assert.equal(got.length, 1);
    assert.equal(got[0].serviceKind, 'GACHA'); assert.equal(got[0].rev, 5); assert.equal(got[0].characterId, 7);
    assert.equal(h.events(other, 'service').length, 0);
    assert.equal(h.reads(), 0, 'the broker reads no DB for a hint');
  } finally { h.close(); }
});

// P0 W-P0a: was "a hint dropped while congested ... the drain full carries gl:1" and "no hint was lost → no gl; a dropped service
// frame still marks cr". The broker drops nothing below the per-viewer cap, so there is no gl / cr mark to carry; past the cap the
// viewer is closed and the page re-enters once on its first full after the reconnect (W3a test below: 'reconnect').
test('W2 (P0): a hint that arrives while the viewer waits for drain is written at once; no full carries gl or cr', () => {
  const h = sseRig();
  try {
    const page = h.open(7);
    page.ok = false; h.hub.push(7, {hp: [9, 10]}); page.ok = true;     // the socket asks to wait
    assert.notEqual([...h.broker.viewers][0].stalledAt, null);
    h.hub.exportGacha(7, {rev: 6, gen: 3});
    assert.equal(h.events(page, 'service').length, 1, 'written while waiting, not dropped');
    h.broker.publish({type: 'service', v: 1, t: 'service', cid: 7, command: {commandId: 'c', charId: 7, status: 'CONFIRMED'}});
    assert.equal(h.events(page, 'service').length, 2);
    const fulls = h.events(page, 'full').length;
    page.emit('drain');
    assert.equal(h.events(page, 'full').length, fulls, 'no drain full');
    h.hub.teleport(7, {map: 'g8l_hub'});
    assert.ok(h.events(page, 'full').every((f) => !('gl' in f) && !('cr' in f)));
  } finally { h.close(); }
});

test('W2 (P0): past the cap the viewer is closed without the hint; the reconnect gets one full and no gl', () => {
  const h = sseRig();
  try {
    const page = h.open(7);
    page.writableLength = 512 * 1024; // the reader is stuck a whole cap behind
    h.hub.exportGacha(7, {rev: 6, gen: 3});
    assert.equal(h.broker.metrics.overLimitClosed, 1);
    assert.equal(h.events(page, 'service').length, 0, 'the frame that would pass the cap is not written');
    assert.equal(h.broker.viewers.size, 0);
    const again = h.open(7);
    const fulls = h.events(again, 'full');
    assert.equal(fulls.length, 1, 'the re-SUB answer');
    assert.equal('gl' in fulls[0], false, 'the page re-enters on its first full after the reconnect instead');
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});

// ---------------------------------------------------------------- service-push (W3a)
function pushRig(options = {}) {
  const streams = [], timers = new Set(), reenter = [], services = [];
  class FakeEventSource {
    constructor(url) { this.url = url; this.listeners = {}; streams.push(this); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    close() { this.closed = true; }
    emit(type, data) { this.listeners[type]?.({data: JSON.stringify(data)}); }
  }
  const events = {addEventListener() {}, removeEventListener() {}};
  let n = 0;
  const push = connectServicePush({characterId: 7, EventSourceImpl: FakeEventSource, documentImpl: {hidden: false, ...events}, windowImpl: events,
    newToken: () => 'tok-' + (++n), setTimer: (fn, ms) => { const t = {fn, ms}; timers.add(t); return t; }, clearTimer: (t) => timers.delete(t),
    readCommand: async () => null, onService: (d) => services.push(d), onReenter: (d) => reenter.push(d.reason), ...options});
  return {push, streams, timers, reenter, services, stream: () => streams.at(-1)};
}
const fullEvent = (seq, extra = {}, epoch = 'e1') => ({v: 1, t: 'full', cid: 7, epoch, seq, f: {map: 'g8l_hub'}, ...extra});

test('W3a: service-push tells the page when it re-enters: reconnect, new epoch, or a full marked gl:1 — never on the first full', () => {
  const h = pushRig();
  try {
    h.stream().emit('full', fullEvent(10));
    assert.deepEqual(h.reenter, [], 'the page just read: the first full is not a re-entry');
    h.stream().emit('full', fullEvent(11, {gl: 1}));
    assert.deepEqual(h.reenter, ['hint-lost']);
    h.stream().emit('full', fullEvent(12));
    assert.deepEqual(h.reenter, ['hint-lost'], 'a later plain full in the same connection and epoch is nothing');
    h.stream().emit('full', fullEvent(20, {}, 'e2'));
    assert.deepEqual(h.reenter, ['hint-lost', 'epoch']);
  } finally { h.push.stop(); }
});

test('W3a: a connection lost and reopened → exactly one re-entry on its first accepted full', () => {
  const h = pushRig();
  try {
    h.stream().emit('full', fullEvent(10));
    h.stream().onerror();           // lost() → close, retry.start() (the resubscriber opens again)
    fireRetry(h.timers);
    assert.ok(h.streams.length >= 2, 'the resubscriber reopened the stream');
    assert.deepEqual(h.reenter, []);
    h.stream().emit('full', fullEvent(30));
    assert.deepEqual(h.reenter, ['reconnect']);
    h.stream().emit('full', fullEvent(31));
    assert.deepEqual(h.reenter, ['reconnect']);
  } finally { h.push.stop(); }
});

test('W3a: a hint reaches onService as it is (no snapshot), other characters\' hints do not', () => {
  const h = pushRig();
  try {
    h.stream().emit('full', fullEvent(10));
    h.stream().emit('service', {v: 1, t: 'service', cid: 7, characterId: 7, serviceKind: 'GACHA', rev: 5, gen: 3, ts: 1});
    h.stream().emit('service', {v: 1, t: 'service', cid: 9, characterId: 9, serviceKind: 'GACHA', rev: 5, gen: 3, ts: 1});
    assert.equal(h.services.length, 1);
    assert.equal(h.services[0].snapshot, undefined);
  } finally { h.push.stop(); }
});

// ---------------------------------------------------------------- the page, through the whole chain (W3)
// This hub sends no svcsnap (a Native without the content channel). The content path is in test-g211-gacha-content-push.mjs.

test('GACHA-PUSH core (r3~r5): arrive on the World Tree first, the snapshot is written after → the page goes from 暫時無法使用 to usable on the hint, with one extra read', async () => {
  const h = chain();
  try {
    await flush();
    assert.equal(h.gets.length, 1, 'entry read once on load');
    assert.equal(h.get('gachaHub.onHub()'), false, 'in the field');
    h.hub.push(7, {map: 'g8l_hub', phase: 'IDLE', mode: 'PERSISTENT_IDLE'});          // arrival (pushed position)
    await flush();
    assert.equal(h.gets.length, 2, 'arrival: the existing single re-read');
    assert.equal(h.get('gachaHub.onHub()'), true);
    assert.equal(h.get('liveEntry.available'), false, 'Native has not written the snapshot yet');
    assert.equal(h.get('liveEntry.reason'), 'GACHA_NATIVE_CONTRACT_PENDING');
    assert.equal(canDraw(h), false);
    assert.match(h.get("closedReason('draw', 'multi')"), /暫時無法使用/);
    const timersBefore = h.pushTimers.size + h.timers.size;
    h.db.native = nativeModel(5);                                                       // Native writes the snapshot …
    const frame = h.hub.exportGacha(7, {rev: 5, gen: 3});                               // … and sends the hint
    assert.equal(frame.t, 'service');
    await flush();
    assert.equal(h.gets.length, 3, 'the hint causes exactly one read');
    assert.equal(h.get('liveEntry.available'), true);
    assert.equal(canDraw(h), true, 'the page is usable');
    assert.equal(h.get("closedReason('draw', 'multi')"), '');
    assert.equal(h.pushTimers.size + h.timers.size, timersBefore, 'no timer was added');
    assert.equal(h.broker.live.mirror(7).seq, h.hub.seqs.get(7), 'the hint took no seq');
  } finally { h.stop(); }
});

test('GACHA-PUSH: an identical re-export (keep-alive rewrite) produces no frame and no read; a changed one reads once', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3, key: 'k1'}); await flush();
    const reads = h.gets.length;
    assert.equal(h.hub.exportGacha(7, {rev: 5, gen: 3, key: 'k1'}), null);
    await flush(); assert.equal(h.gets.length, reads);
    h.db.native = nativeModel(6); h.hub.exportGacha(7, {rev: 6, gen: 3, key: 'k2'}); await flush();
    assert.equal(h.gets.length, reads + 1);
    assert.equal(h.get('liveEntry.native.revision'), 6);
  } finally { h.stop(); }
});

test('§4.1 snapshot written before arrival: the hint in the field causes no read; arrival\'s own read then finds it usable', async () => {
  const h = chain();
  try {
    await flush();
    h.db.native = nativeModel(5);
    h.hub.exportGacha(7, {rev: 5, gen: 3});                                             // still in the field
    await flush();
    assert.equal(h.gets.length, 1, 'no read for a hint while the page is not on the World Tree');
    h.hub.push(7, {map: 'g8l_hub', phase: 'IDLE'});
    await flush();
    assert.equal(h.gets.length, 2);
    assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});

test('§4.3 the hint arrives before the position: nothing read at the hint; the arrival read then sees the snapshot', async () => {
  const h = chain();
  try {
    await flush();
    h.db.native = nativeModel(5);
    h.hub.exportGacha(7, {rev: 5, gen: 3});
    h.hub.push(7, {map: 'g8l_hub'});
    await flush();
    assert.equal(h.gets.length, 2, 'load + arrival only');
    assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});

test('§4.4 an older snapshot never replaces a newer one (read result with a smaller revision is ignored)', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.db.native = nativeModel(7); h.hub.exportGacha(7, {rev: 7, gen: 3}); await flush();
    assert.equal(h.get('liveEntry.native.revision'), 7);
    h.db.native = nativeModel(6);                                                       // a lagging read
    h.hub.exportGacha(7, {rev: 6, gen: 3}); await flush();
    assert.equal(h.get('liveEntry.native.revision'), 7, 'kept the newer');
    assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});

test('§4.4b an older snapshot pushed in a service frame is not adopted either; a newer one is', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.db.native = nativeModel(7); h.hub.exportGacha(7, {rev: 7, gen: 3}); await flush();
    assert.equal(h.get('liveEntry.native.revision'), 7);
    const entry = JSON.parse(JSON.stringify(h.get('liveEntry')));
    const at = (revision) => ({v: 1, t: 'service', cid: 7, serviceKind: 'GACHA', snapshot: {...entry, native: {...entry.native, revision}}});
    const reads = h.gets.length;
    h.service(at(6));
    assert.equal(h.get('liveEntry.native.revision'), 7, 'a snapshot below the revision in hand is a late answer');
    h.service(at(8));
    assert.equal(h.get('liveEntry.native.revision'), 8, 'a newer one is taken');
    h.service(at(7));
    assert.equal(h.get('liveEntry.native.revision'), 8, 'and the page never goes back');
    assert.equal(h.gets.length, reads, 'pushed snapshots cause no read');
  } finally { h.stop(); }
});

test('hints during a read in flight are merged: any number of them cause exactly one follow-up read, which sees the newest rows', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    const base = h.gets.length;
    const release = h.hold();
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();     // read #1 starts, answer computed from rev 5
    assert.equal(h.gets.length, base + 1);
    for (const rev of [6, 7, 8]) { h.db.native = nativeModel(rev); h.hub.exportGacha(7, {rev, gen: 3}); }   // three more while it is in flight
    await flush();
    assert.equal(h.gets.length, base + 1, 'no parallel reads');
    release(); await flush();
    assert.equal(h.gets.length, base + 2, '3 hints → one follow-up read, not three');
    assert.equal(h.get('liveEntry.native.revision'), 8, 'the follow-up saw the newest rows');
    await flush(64);
    assert.equal(h.gets.length, base + 2, 'and it stops there');
  } finally { h.stop(); }
});

test('left the World Tree while a hint read was in flight: its follow-up read is not made', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    const base = h.gets.length;
    const release = h.hold();
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();
    h.hub.exportGacha(7, {rev: 6, gen: 3});                          // a second hint while the first read is in flight
    h.hub.push(7, {map: 'pay_dun00', phase: 'AUTO_FARM'}); await flush();    // and the character leaves the World Tree
    assert.equal(h.get('gachaHub.onHub()'), false);
    release(); await flush(64);
    assert.equal(h.gets.length, base + 1, 'no follow-up read for a page that is no longer on the World Tree');
  } finally { h.stop(); }
});

test('a hint during another read in flight (e.g. the settle read of a draw) waits for it and reads once more: the in-flight answer may predate the snapshot', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    const base = h.gets.length;
    const release = h.hold();
    void h.get('refreshEntry()'); await flush();                       // a read starts and its answer is computed from the old rows
    assert.equal(h.gets.length, base + 1);
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();
    assert.equal(h.gets.length, base + 1, 'not swallowed into the stale read, not started in parallel');
    release(); await flush();
    assert.equal(h.gets.length, base + 2, 'one more read after the in-flight one');
    assert.equal(h.get('liveEntry.available'), true);
  } finally { h.stop(); }
});

test('§4.5 leaving the page: the stream closes, Native has no owner to send to → 0 frames and 0 reads', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    const reads = h.gets.length, nativeReads = h.db.nativeReads;
    h.leave();
    await flush();
    assert.equal(h.broker.viewers.size, 0, 'no viewer');
    h.db.native = nativeModel(5);
    assert.equal(h.hub.exportGacha(7, {rev: 5, gen: 3}), null, 'Native sends nothing without an owner');
    await flush();
    assert.equal(h.gets.length, reads);
    assert.equal(h.db.nativeReads, nativeReads, 'no DB read for a page nobody looks at');
  } finally { h.stop(); }
});

test('§4.6 reconnect: re-entry reads once; the first Native write after the re-SUB (extra hint) costs one more, bounded', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();
    const reads = h.gets.length;
    h.sse.at(-1).onerror();                                      // connection lost
    await flush();
    fireRetry(h.pushTimers);                                                            // the resubscriber's backoff timer
    await flush();
    assert.deepEqual(h.reentered, ['reconnect']);
    assert.equal(h.gets.length, reads + 1, 'one read at re-entry');
    h.hub.exportGacha(7, {rev: 5, gen: 3});                                             // first write after the new SUB: Native sends it once
    await flush();
    assert.ok(h.gets.length <= reads + 2, 'at most one more');
    assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});

test('GACHA_DISABLED: the page shows the white-language reason that came with the read, not the generic sentence', async () => {
  const h = chain({enabled: false});
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();
    assert.equal(h.get('liveEntry.reason'), 'GACHA_DISABLED');
    assert.match(h.get("closedReason('draw', 'multi')"), /原因:GACHA_DISABLED/);
  } finally { h.stop(); }
});

test('a failed hint read is not retried by the page: manual button, no timer', async () => {
  const h = chain({failRead: (n) => n === 3});
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    const timers = h.pushTimers.size + h.timers.size;
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();
    assert.equal(h.gets.length, 3);
    assert.equal(h.get('gachaHub.recovery()'), 'error');
    assert.ok(h.button('重新讀取轉蛋狀態'));
    await flush(64);
    assert.equal(h.gets.length, 3, 'no automatic retry');
    assert.equal(h.pushTimers.size + h.timers.size, timers);
    await h.button('重新讀取轉蛋狀態').onclick(); await flush();
    assert.equal(h.gets.length, 4); assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});

test('a hint read answered for another character (logout / character change) is not adopted and stops the push of the page', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.db.native = nativeModel(5); h.hub.exportGacha(7, {rev: 5, gen: 3}); await flush();
    assert.equal(h.get('liveEntry.charId'), 7);
    h.account.characterId = 99;                                                         // the session now belongs to someone else
    h.db.native = nativeModel(6); h.hub.exportGacha(7, {rev: 6, gen: 3}); await flush();
    assert.equal(h.get('liveEntry.charId'), 7, 'entry of the other character was not adopted');
    assert.equal(h.sse.at(-1).closed, true, 'push of the old character is stopped');
  } finally { h.stop(); }
});

test('after the page is left (pagehide) a read that was in flight is not applied', async () => {
  const h = chain();
  try {
    await flush(); h.hub.push(7, {map: 'g8l_hub'}); await flush();
    h.db.native = nativeModel(5);
    h.hub.exportGacha(7, {rev: 5, gen: 3});                                             // read starts …
    h.leave();                                                      // … the page is left before it answers
    await flush();
    assert.equal(h.get('liveEntry.available'), false, 'nothing adopted into a left page');
  } finally { h.stop(); }
});

test('source: no timer, interval, animation-frame or fetch was added for the hint path', () => {
  const hubSource = readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs', import.meta.url), 'utf8').split('export function createGachaHub')[1];
  assert.match(hubSource, /hinted\(/);
  assert.doesNotMatch(hubSource, /setTimeout|setInterval|requestAnimationFrame|fetch\(/);
  const push = readFileSync(new URL('../ops/ro-stack/dashboard/service-push.mjs', import.meta.url), 'utf8');
  assert.equal((push.match(/setTimer\(/g) ?? []).length, 1, 'service-push keeps its single watchdog timer');
});
