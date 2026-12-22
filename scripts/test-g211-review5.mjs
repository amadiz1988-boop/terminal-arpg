// G8L-211: contract regressions for review4 F1-F8 and web-B F1-F8. No runtime/DB.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, mirrorFingerprint } from '../ops/ro-stack/state-sse.mjs';
import { FakeHub, FakeTransport, fakeHubConnector, full, delta } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const context = { setTimeout, clearTimeout };
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: context});
const { createDeltaClient, createStreamSession, project } = context.StateDelta;
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));
const frames = (r, type) => r.writes.filter(x => x.includes('event: ' + type + '\n')).map(x => JSON.parse(x.split('\n').find(l => l.startsWith('data: ')).slice(6)));
function response() { return Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(x) { this.writes.push(x); return !this.blocked; }, end() { this.writableEnded = true; } }); }
function transportFixture() {
  const sockets = [], timers = [];
  const transport = new TcpHubTransport({ port: 1, connect: () => {
    const socket = Object.assign(new EventEmitter(), { writes: [], setEncoding() {}, setNoDelay() {}, write(x) { this.writes.push(x); return !this.blocked; }, destroy() { this.destroyed = true; } });
    sockets.push(socket); return socket;
  }, setTimer: fn => { const t = { fn }; timers.push(t); return t; }, clearTimer: t => { t.cleared = true; } });
  transport.start(); return { transport, sockets, timers };
}
function brokerFixture(options = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: options.clock });
  transport.up();
  let loads = 0;
  const broker = new StateSseBroker({ relay, minimumLoadIntervalMs: 1000, changeCheckMs: 60000, heartbeatMs: 60000,
    loadState: async viewer => { loads++; return { status: 200, body: { character: { charId: viewer.characterId }, cold: 'kept' } }; }, ...options });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const open = (cid = 7, token = 'token.' + cid, extra = {}) => { const r = response(); broker.subscribe({ response: r, accountId: cid, characterId: cid, optIn: true, token, ...extra }); return r; };
  const close = () => { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); };
  return { broker, relay, transport, open, close, loads: () => loads };
}

test('A-F1/F2/B-F4: plain JSON full/delta/gone; fresh and confirmed reconnect both send SUB', () => {
  const { transport, sockets, timers } = transportFixture();
  try {
    const events = []; transport.onEvent(e => events.push(e));
    transport.subscribe(7, 'page.a'); sockets[0].emit('connect');
    assert.equal(sockets[0].writes[0], 'SUB 7 page.a\n');
    sockets[0].emit('data', JSON.stringify(full(10)) + '\n' + JSON.stringify(delta(11)) + '\n');
    sockets[0].emit('data', JSON.stringify({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 12 }) + '\n');
    assert.deepEqual(events.map(e => e.t), ['full', 'delta', 'gone']);
    sockets[0].emit('close'); timers.at(-1).fn(); sockets[1].emit('connect');
    assert.equal(sockets[1].writes[0], 'SUB 7 page.a\n');
    sockets[1].emit('close'); transport.subscribe(7, 'new.page'); timers.at(-1).fn(); sockets[2].emit('connect');
    assert.equal(sockets[2].writes[0], 'SUB 7 new.page\n', 'fresh takeover while disconnected stays SUB');
  } finally { transport.stop(); }
});

test('A-F2: unconfirmed SUB is retried as SUB, including a fresh browser session', () => {
  const { transport, sockets, timers } = transportFixture();
  try {
    transport.subscribe(7, 'page.a'); sockets[0].emit('connect'); sockets[0].emit('close'); timers[0].fn(); sockets[1].emit('connect');
    assert.equal(sockets[1].writes[0], 'SUB 7 page.a\n');
    const session = createStreamSession(() => 'page.a');
    assert.equal(session.connect().resume, false); assert.equal(session.connect().resume, false);
    session.rejected(); assert.equal(session.isRejected(), true); assert.equal(session.connect().resume, false);
    session.accepted(); assert.equal(session.isRejected(), false); assert.equal(session.connect().resume, true);
    session.takeOver(); assert.equal(session.connect().resume, false);
  } finally { transport.stop(); }
});

test('A-F3: inventory per-slot update/removal, generation and mirror full reconstruction', () => {
  const h = brokerFixture();
  try {
    h.open(); h.transport.emit(full(1, { inv: { gen: 1, d: [{ i: 1, id: 501, n: 2 }, { i: 2, id: 502, n: 4 }] } }));
    h.transport.emit(delta(2, { inv: { gen: 2, d: [{ i: 1, id: 501, n: 9 }] } }));
    let state = { inventory: [{ inventoryIndex: 1, itemId: 501, amount: 2, name: 'Red' }, { inventoryIndex: 2, itemId: 502, amount: 4, name: 'Orange' }] };
    let partial = project({ inv: { gen: 2, d: [{ i: 1, id: 501, n: 9 }] } }, 7, state);
    assert.deepEqual(plain(partial.inventory).map(i => [i.inventoryIndex, i.itemId, i.amount, i.inventoryGeneration, i.name]), [[1, 501, 9, 2, 'Red'], [2, 502, 4, 2, 'Orange']]);
    assert.equal(partial.inventoryGeneration, 2);
    const snapshot = project(h.broker.live.mirror(7).f, 7, state, true);
    assert.equal(snapshot.inventory.length, 2); assert.equal(snapshot.inventory[0].amount, 9);
    h.transport.emit(delta(3, { inv: { gen: 3, d: [{ i: 1, id: 501, n: 0 }] } }));
    partial = project({ inv: { gen: 3, d: [{ i: 1, id: 501, n: 0 }] } }, 7, partial);
    assert.equal(partial.inventory.length, 1); assert.equal(partial.inventory[0].inventoryGeneration, 3);
    assert.equal(project(h.broker.live.mirror(7).f, 7, state, true).inventory.length, 1);
  } finally { h.close(); }
});

test('A-F4: stale gone dedupes; effective gone terminates without SNAP/reconnect until a full', async () => {
  const h = brokerFixture(); let state = null, reconnects = 0;
  const client = createDeltaClient({ getState: () => state, apply: p => { state = p; }, fullState() {}, reconnect() { reconnects++; } });
  try {
    const r = h.open(); h.transport.emit(full(10)); client.handle('full', full(10));
    const gone = seq => ({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq });
    h.transport.emit(gone(9)); assert.equal(h.broker.live.mirror(7).seq, 10); assert.equal(client.handle('gone', gone(9)), 'dup');
    h.transport.emit(gone(11)); client.handle('gone', gone(11));
    const snaps = h.transport.snapshots.length;
    h.transport.emit(delta(12)); client.handle('delta', delta(12)); await settle(); await h.broker.tick();
    assert.equal(h.transport.snapshots.length, snaps); assert.equal(reconnects, 0);
    // 10/23 D31: gone is availability, not behavior; the partial writes no behavior and hot keeps Native's last value.
    assert.equal(Object.hasOwn(state, 'running'), false);
    assert.equal(client.authoritative(state).running, true);
    assert.equal(Object.hasOwn(state.derived, 'runtimePhase'), false);
    assert.equal(client.authoritative(state).derived.runtimePhase, 'AUTO_FARM'); assert.equal(frames(r, 'gone').length, 1); assert.equal(frames(r, 'resync').length, 0);
    h.transport.emit(full(13)); assert.equal(h.broker.live.mirror(7).seq, 13); assert.equal(client.handle('full', full(13)), 'full');
  } finally { h.close(); }
});

test('A-F6: HP every 300ms cannot renew grace for a missed phase; signature is cleared on departure (B-F8)', async () => {
  let now = 100000;
  const h = brokerFixture({ clock: () => now, log() {} });
  try {
    h.open(); h.open(8);
    // PK-N5 2a: the safety net compares only at the same revision (DB row and mirror both at rev 3).
    h.transport.emit(full(1, { rev: 3, mode: 'AUTO_FARM', owner: 'PA', own: 'PA', map: 'm', supply: {}, hp: [10, 10], sp: [5, 5], zeny: 1, weight: [1, 10] }));
    for (let seq = 2; seq < 22; seq++) { now += 300; h.transport.emit(delta(seq, { hp: [seq, 100] })); h.broker.checkSafetyNet(7, { full: mirrorFingerprint({ ...h.broker.live.mirror(7).f, phase: 'SUPPLY' }), version: { revision: '3' } }, true); }
    assert.equal(h.broker.metrics.safetyMisses, 1); assert.equal(h.broker.reportedMisses.size, 1);
    h.broker.fingerprints.set(7, 'old'); h.broker.close([...h.broker.viewers].find(v => v.characterId === 7));
    assert.equal(h.broker.reportedMisses.has(7), false); assert.equal(h.broker.fingerprints.has(7), false); assert.equal(h.broker.viewers.size, 1);
  } finally { h.close(); }
});

test('A-F7: IDLE full and stop clear a stale supply overlay; neutral IDLE does not enable farming', () => {
  for (const supplyPhase of ['IDLE', 'SUPPLY', null]) {
    const p = project({ phase: 'IDLE' }, 7, { derived: { supplyPhase } }, true);
    assert.equal(p.running, false); assert.equal(p.derived.supplyPhase, null);
  }
  assert.equal(project({ phase: 'AUTO_FARM' }, 7, null).running, true);
  assert.equal(project({ phase: 'SUPPLY' }, 7, null).running, true);
});

// G8L-211 P0 W-P0b (F167). Was: 'REJECT is surfaced and retried as SUB ... close cancels retry' (timers[0].ms === 5000, timers[0].fn()
// re-sent `SUB 7 page.a`, a second REJECT then a broker close cancelled that retry timer). Now: the relay never retries; the reject
// frame carries retryMs, the broker closes the stream, and nothing is scheduled or re-sent by the relay.
test('A-F8: REJECT is surfaced once with retryMs, never establishes RESUME; the relay schedules no retry and the stream is closed', () => {
  const { transport, sockets } = transportFixture(); const timers = [];
  const relay = new PaNotifyRelay({ transport, random: () => 0, setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: t => { t.cleared = true; } });
  const broker = new StateSseBroker({ relay, loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }) }); broker.applySettings({ delta: true });
  try {
    const r = response(); broker.subscribe({ response: r, accountId: 7, characterId: 7, token: 'page.a', optIn: true }); sockets[0].emit('connect');
    sockets[0].emit('data', 'REJECT 7 page.a\n');
    assert.equal(frames(r, 'reject').length, 1); assert.equal(frames(r, 'full').length, 0); assert.equal(frames(r, 'reject')[0].retryMs, 5000);
    assert.equal(r.writableEnded, true); assert.equal(broker.viewers.size, 0);
    assert.equal(transport.subscriptions.has(7), false); assert.equal(timers.length, 0);
    assert.deepEqual(sockets[0].writes, ['SUB 7 page.a\n', 'CAPS\n'], 'one SUB (and the PK-N5 1b CAPS), no retry and no UNSUB');
  } finally { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); }
});

for (const count of [512, 1000]) test('B-F1/F2: ' + count + ' connect/resync fulls bypass 1s throttle and avoid all-viewer recompute', async () => {
  const h = brokerFixture({ maximumViewers: count, loadState: async v => { await new Promise(resolve => setTimeout(resolve, 20)); return { status: 200, body: { character: { charId: v.characterId } } }; } });
  try {
    const responses = Array.from({ length: count }, (_, i) => h.open(i + 1));
    const parser = new TcpHubTransport({ port: 1 });
    parser.onEvent(event => h.transport.emit(event));
    for (const phase of ['connect', 'resync']) {
      const started = performance.now(), times = [];
      for (let i = 1; i <= count; i++) {
        if (phase === 'resync') h.transport.emit(delta(9, {}, 'e1', i));
        parser.feed(JSON.stringify(full(phase === 'connect' ? 1 : 10, { zeny: i }, 'e1', i)) + '\n');
        const latest = frames(responses[i - 1], 'full').at(-1); assert.equal(latest.seq, phase === 'connect' ? 1 : 10);
        times.push(performance.now() - started);
      }
      const p95 = times[Math.ceil(count * .95) - 1]; console.log(JSON.stringify({ phase, count, p95Ms: p95, maxMs: times.at(-1), loads: h.loads() }));
      // PK-W4: the broker has no recompute/API read any more; a full is forwarded as it is (0 loads, stricter than <= 2 per viewer).
      assert.ok(p95 < 1000); assert.ok(times.at(-1) < 1000); assert.equal(h.loads(), 0);
    }
  } finally { h.close(); }
  await settle();
});

test('B-F5: 1000 online characters, zero subscribers has zero upstream events/API loads/timers; detach and flag-off unsubscribe immediately', async () => {
  const h = brokerFixture({ maximumViewers: 1000 });
  try {
    for (let cid = 1; cid <= 1000; cid++) h.open(cid);
    h.broker.applySettings({ delta: false }); assert.equal(h.transport.subs.size, 0); assert.equal(h.relay.channels.size, 0);
    h.close(); await settle();
    const loads = h.loads(), events = h.relay.metrics.events;
    for (let tick = 0; tick < 10; tick++) for (let cid = 1; cid <= 1000; cid++) if (h.transport.subs.has(cid)) h.transport.emit(delta(tick + 1, {}, 'e1', cid));
    await h.broker.tick(); assert.equal(h.loads(), loads); assert.equal(h.relay.metrics.events, events); assert.equal(h.broker.timer, null); assert.equal(h.broker.heartbeatTimer, null);
  } finally { h.close(); }
  const { transport, sockets, timers } = transportFixture(); transport.subscribe(7, 'page.a'); sockets[0].emit('connect'); transport.unsubscribe(7);
  assert.equal(transport.subscriptions.size, 0); assert.equal(transport.ticker, null); assert.equal(transport.timer, null); assert.equal(sockets[0].destroyed, true); assert.equal(timers.length, 0); transport.stop();
});

// P0 W-P0a: `v.congested` is now `v.stalledAt` (the time the socket asked to wait; null after drain), and a frame that arrives
// while waiting is written instead of dropped. Reads and heartbeats still wait for drain; the 30 s rule still closes.
test('B-F6: Native full and heartbeat honour false/drain and 30s timeout', async () => {
  let now = 100000;
  const h = brokerFixture({ clock: () => now, fullWaitMs: 0, minimumLoadIntervalMs: 0, heartbeatMs: 5 });
  try {
    const r = h.open(); await settle(); const v = [...h.broker.viewers][0]; r.blocked = true; h.transport.emit(full(1));
    // PK-W4: flush/dirty are gone; the broker's only periodic entry (tick) and the drain must still write and read nothing.
    const size = r.writes.length; for (let i = 0; i < 100; i++) await h.broker.tick();
    assert.equal(r.writes.length, size, 'no read / patch while waiting for drain'); assert.notEqual(v.stalledAt, null);
    r.blocked = false; r.emit('drain'); await settle(); assert.equal(v.stalledAt, null);
    // Heartbeats (heartbeatMs 5) may land during settle(); the drain itself must write no event.
    assert.equal(r.writes.slice(size).filter(w => String(w).includes('event:') && !String(w).includes('event: heartbeat')).length, 0, 'the drain writes nothing'); assert.equal(h.loads(), 0, 'no API read on drain');
    r.blocked = true; await new Promise(resolve => setTimeout(resolve, 15)); assert.notEqual(v.stalledAt, null, 'heartbeat also tracks false');
    now += 30001; h.broker.sweepStale(); assert.equal(h.broker.viewers.size, 0); assert.equal(h.transport.subs.size, 0);
  } finally { h.close(); }
});

test('B-F7: TCP pauses after accepted false, coalesces bounded pending commands, resumes on drain exactly once', () => {
  const { transport, sockets } = transportFixture();
  try {
    transport.subscribe(7, 'page.a'); sockets[0].blocked = true; sockets[0].emit('connect');
    for (let i = 0; i < 10000; i++) { transport.requestSnapshot(7); transport.send('PING'); }
    assert.equal(sockets[0].writes.length, 1); assert.equal(transport.pending.size, 3); /* PK-N5 1b: CAPS, SNAP, PING */ assert.equal(sockets[0].listenerCount('drain'), 1);
    sockets[0].blocked = false; sockets[0].emit('drain');
    assert.deepEqual(sockets[0].writes, ['SUB 7 page.a\n', 'CAPS\n', 'SNAP 7\n', 'PING\n']); assert.equal(transport.pendingBytes, 0);
    sockets[0].blocked = true; transport.send('PING');
    for (let i = 1; i <= 5000 && !sockets[0].destroyed; i++) transport.send('SNAP ' + i);
    assert.equal(sockets[0].destroyed, true); assert.equal(transport.pending.size, 0);
  } finally { transport.stop(); }
});

// Execute the real app merge and refreshOnce against a deferred API; renderers are inert.
function appFixture() {
  const source = playerPageSource();
  let resolveApi, calls = 0;
  const nodes = new Map();
  const element = selector => { if (!nodes.has(selector)) nodes.set(selector, { classList: { toggle() {} }, textContent: '', disabled: false }); return nodes.get(selector); };
  const c = vm.createContext({ inventoryLoading: false, webViewerId: "fixture-viewer", settlePushedStateWaiters(){}, setTimeout, clearTimeout, console: { error() {}, warn() {} },
    lastState: { character: { charId: 7, hp: 10 }, derived: { hp: 10, domainRevisions: { vitals: 10 } }, baseExpGained: 0, jobExpGained: 0 },
    stateStreamSession: createStreamSession(() => 'page.a'), connectionLock: null,
    api: () => { calls++; return new Promise(resolve => { resolveApi = resolve; }); },
    currentWebInterest: () => 'COMBAT_PAGE', window: { dispatchEvent() {} }, Event: class {},
    $: element, nodes, statCommandQueue: [], optimisticItemActions: new Map(), taskInProgress: () => false, afkStatusLabel: () => '掛機中', document: { activeElement: null }, duration: () => '',
  });
  for (const name of ['resetAppCommandScope', 'applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setAfkStatus', 'setCharacter', 'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary']) c[name] = () => {};
  vm.runInContext(source.slice(source.indexOf('const characterBaseStatKeys'), source.indexOf('function characterCommandMeta')), c);
  vm.runInContext(source.slice(source.indexOf('const afkStatusSupplyPhases'), source.indexOf('// G8L-211: the only writer')), c);
  c.setAfkStatus = label => { c.label = label; };
  c.StateDelta = context.StateDelta;
  c.farmTargetBlockedMessage = reason => reason;
  vm.runInContext(source.slice(source.indexOf('function syncAutomationControls('), source.indexOf('function applyAutomationController(')), c);
  vm.runInContext(source.slice(source.indexOf('async function refreshOnce'), source.indexOf('let stateRefreshInFlight')), c);
  const client = createDeltaClient({ getState: () => c.lastState, apply: p => vm.runInContext('lastState = mergeDashboardState(lastState, next)', Object.assign(c, { next: p })), fullState() {}, reconnect() {} });
  c.stateDeltaClient = client;
  return { c, client, calls: () => calls, resolve: body => resolveApi(body) };
}

test('A-F5/B-F3: API -> newer delta -> stale API resolve preserves hot fields and cold data', async () => {
  const h = appFixture(); h.client.handle('full', full(1));
  const request = vm.runInContext('refreshOnce(false)', h.c);
  h.client.handle('delta', delta(2, { hp: [20, 100] }));
  h.client.suspend(); // A disconnect after the newer push still cannot let the old in-flight read win.
  h.resolve({ character: { charId: 7, hp: 10 }, derived: { hp: 10, domainRevisions: { vitals: 10 } }, cold: 'new cold body', baseExpGained: 0, jobExpGained: 0 });
  await request;
  assert.equal(h.c.lastState.derived.hp, 20); assert.equal(h.c.lastState.character.hp, 20); assert.equal(h.c.lastState.cold, 'new cold body'); assert.equal(h.client.lastId(), 'e1:2');
});

test('A-F5/B-F3: API -> TAKEN -> resolve and API -> TAKEN -> takeBack -> resolve cannot write state', async () => {
  for (const takeBack of [false, true]) {
    const h = appFixture(); const original = h.c.lastState;
    const request = vm.runInContext('refreshOnce(false)', h.c); h.c.stateStreamSession.markTaken();
    if (takeBack) h.c.stateStreamSession.takeOver();
    h.resolve({ character: { charId: 7, hp: 1 } }); await request; assert.equal(h.c.lastState, original);
  }
});

test('A-F5/B-F3: real app API blocks POST after TAKEN and direct presence/telemetry writers have gates', async () => {
  const source = playerPageSource(); let fetches = 0;
  const c = vm.createContext({ inventoryLoading: false, webViewerId: "fixture-viewer", settlePushedStateWaiters(){}, performance,
    authenticated: true, webExperienceTelemetry: {enabled: true, eligible: true},
    currentWebInterest: () => 'COMBAT_PAGE', currentWebViewMode: () => 'game',
    fetch: async () => { fetches++; return {status: 202, ok: true}; }, Error });
  runClassicAppInContext(source.slice(source.indexOf('let stateStreamSession = null;'), source.indexOf('const characterBaseStatKeys')), c, source);
  c.session = createStreamSession(() => 'page.a'); c.session.markTaken(); vm.runInContext('stateStreamSession = session', c);
  await assert.rejects(vm.runInContext("api('/api/automation', {method:'POST'})", c), /接管/); assert.equal(fetches, 0);
  runClassicAppInContext(source.slice(source.indexOf('const webExperienceTelemetryQueue ='),
    source.indexOf('// G8L-211: a frame that failed to render')), c, source);
  runClassicAppInContext(source.slice(source.indexOf('async function reportWebPresence('),
    source.indexOf('// G8L-211: no web-activity heartbeat')), c, source);
  await vm.runInContext('reportWebPresence()', c);
  vm.runInContext('webExperienceTelemetryQueue.push({actionId:"fixture"}); flushWebExperienceTelemetry()', c);
  await settle(); assert.equal(fetches, 0, 'taken owner sends neither presence nor telemetry');
  c.session.takeOver();
  await vm.runInContext('reportWebPresence()', c);
  vm.runInContext('webExperienceTelemetryQueue.push({actionId:"fixture"}); flushWebExperienceTelemetry()', c);
  await settle(); assert.equal(fetches, 2, 'current owner sends each explicit event once');
});

// In-memory sockets to the shared FakeHub Native model (line parser, owner = connection + token).
// This tests the real TcpHubTransport/relay/broker/client path, not a Native runtime.
function wireHub() {
  const hub = new FakeHub();
  return { connect: fakeHubConnector(hub), commands: hub.received, holders: hub.holders };
}

test('A-F2: real transport new tab takes over, old button takes back, disconnect and fresh page send SUB', async () => {
  const hub = wireHub(); const nodes = [];
  function page(name) {
    let serial = 0; const session = createStreamSession(() => name + '.' + ++serial);
    const transport = new TcpHubTransport({ port: 1, connect: hub.connect }); transport.start();
    const relay = new PaNotifyRelay({ transport });
    const broker = new StateSseBroker({ relay, loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }) }); broker.applySettings({ delta: true });
    let lastSeq = null, r;
    const open = () => {
      r = response(); const write = r.write; r.write = function(text) { const result = write.call(this, text); if (text.includes('event: taken')) session.markTaken(); if (text.includes('event: full')) { session.accepted(); lastSeq = frames(this, 'full').at(-1).seq; } return result; };
      const { token, resume } = session.connect(); broker.subscribe({ response: r, accountId: 7, characterId: 7, optIn: true, token, resume, lastEventId: resume ? 'e1:' + lastSeq : null }); return r;
    };
    const p = { session, broker, relay, open, response: () => r, last: () => lastSeq }; nodes.push(p); return p;
  }
  try {
    const a = page('a'), b = page('b'); const old = a.open(); await settle(); b.open(); await settle();
    assert.equal(a.session.isTaken(), true); const oldWrites = old.writes.length;
    a.session.takeOver(); a.open(); await settle(); assert.equal(b.session.isTaken(), true); assert.equal(old.writes.length, oldWrites);
    const before = hub.commands.length; a.broker.close([...a.broker.viewers][0]); a.open(); await settle();
    assert.ok(hub.commands.slice(before).includes('SUB 7 a.2')); assert.equal(a.session.isTaken(), false);
    assert.equal(hub.commands.some(c => c.startsWith('RESUME ')), false);
    const fresh = page('fresh'); fresh.open(); await settle(); assert.ok(hub.commands.includes('SUB 7 fresh.1')); assert.equal(a.session.isTaken(), true);
  } finally { for (const p of nodes) { for (const v of [...p.broker.viewers]) p.broker.close(v); p.relay.stop(); } }
});


test('B-F1: Native connect and resync full bypass the API throttle with zero API loads', async () => {
  const h = brokerFixture();
  try {
    const r = h.open(); await settle(); assert.equal(h.loads(), 0);
    const before = performance.now(); h.transport.emit(full(1));
    assert.equal(frames(r, 'full').at(-1).seq, 1); assert.ok(performance.now() - before < 1000);
    h.transport.emit(delta(5)); const resyncAt = performance.now(); h.transport.emit(full(6));
    assert.equal(frames(r, 'full').at(-1).seq, 6); assert.ok(performance.now() - resyncAt < 1000); assert.equal(h.loads(), 0);
  } finally { h.close(); }
});


test('A-F5: fallback suspends relay authority so ordinary API data can advance while the hub is down', () => {
  const h = appFixture(); h.client.handle('full', full(1, { hp: [20, 100] }));
  const body = { character: { charId: 7, hp: 30 }, derived: { hp: 30 } };
  assert.equal(h.client.authoritative(body).derived.hp, 20);
  h.client.suspend(); assert.equal(h.client.authoritative(body).derived.hp, 30);
  h.client.handle('full', full(2, { hp: [40, 100] })); assert.equal(h.client.authoritative(body).derived.hp, 40);
});


test('A-F7: actual refresh renderer shows standby and enables start for an IDLE full after supply', async () => {
  const h = appFixture(); h.c.lastState.derived.supplyPhase = 'SUPPLY';
  h.client.handle('full', full(1, { phase: 'IDLE' }));
  h.c.partial = h.c.lastState;
  await vm.runInContext('refreshOnce(false, null, partial)', h.c);
  assert.equal(h.c.currentRunning, false); assert.equal(h.c.label, '待機中');
  assert.equal(h.c.nodes.get('#start').disabled, false); assert.equal(h.c.nodes.get('#stop').disabled, true);
});
