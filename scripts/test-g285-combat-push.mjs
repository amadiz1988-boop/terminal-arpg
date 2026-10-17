import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createCombatLog, combatEventLine } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import { base, events, item, gap, epoch } from './fixtures/g285-combat-frame.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function rig() {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
  let reads = 0;
  const broker = new StateSseBroker({ relay, changeCheckMs: 600000, heartbeatMs: 600000,
    loadState: async () => { reads++; throw Error('DB/API forbidden'); } });
  broker.applySettings({ delta: true });
  function open(extra = {}) {
    const response = Object.assign(new EventEmitter(), { frames: [], writeHead() {},
      write(frame) { this.frames.push(frame); return true; }, end() {} });
    broker.subscribe({ response, accountId: 2000001, characterId: 150001,
      optIn: true, token: 'page.a', request: { url: '/api/state-stream?combat=base' }, ...extra });
    return response;
  }
  return { transport, relay, broker, open, reads: () => reads,
    close() { for (const viewer of broker.viewers) broker.close(viewer); relay.stop(); } };
}

test('relay and broker pass combat before full, during resync and after gone without changing state seq', () => {
  const h = rig();
  try {
    const r = h.open(), viewer = [...h.broker.viewers][0];
    assert.ok(viewer.wantFull);
    h.transport.emit(base());
    assert.equal(h.relay.channels.get(150001).seq, 0);
    h.transport.emit(full(10, {}, epoch, 150001));
    h.relay.resync(h.relay.channels.get(150001), 'gap', 11, 12);
    h.transport.emit(events([item(1)]));
    h.transport.emit({ v: 1, t: 'gone', cid: 150001, epoch, seq: 11 });
    h.transport.emit(gap(2, 3));
    const combat = r.frames.filter(f => f.includes('event: combat\n'));
    assert.equal(combat.length, 3);
    assert.ok(combat.every(f => !/^id:/m.test(f)), 'combat never changes state Last-Event-ID');
    assert.equal(h.relay.channels.get(150001).seq, 11);
    assert.equal(h.reads(), 0);
    const before = combat.length;
    h.transport.emit(base({ cid: 999 }));
    assert.equal(r.frames.filter(f => f.includes('event: combat\n')).length, before);
  } finally { h.close(); }
});

test('same-token combat connect sends SUB again, preserves refs, and TAKEN cannot resubscribe', () => {
  const h = rig();
  try {
    h.open();
    const old = [...h.broker.viewers][0];
    h.open({ resume: true });
    assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, 2);
    assert.equal(h.relay.channels.get(150001).refs, 1);
    assert.equal(h.relay.resubscribeCombat(150001, 'wrong'), false);
    h.transport.taken(150001, 'page.a');
    const count = h.transport.calls.length;
    assert.equal(h.relay.resubscribeCombat(150001, 'page.a'), false);
    h.open({ resume: true });
    assert.equal(h.transport.calls.length, count);
    assert.ok(old.closed);
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});

test('combat resubscription writes real SUB on the TCP transport, never SNAP', () => {
  const writes = [], sockets = [];
  const transport = new TcpHubTransport({ port: 39112, connect: () => {
    const socket = Object.assign(new EventEmitter(), { setNoDelay() {}, setEncoding() {},
      write(line) { writes.push(line.trim()); return true; }, destroy() {}, end() {} });
    sockets.push(socket); return socket;
  } });
  const relay = new PaNotifyRelay({ transport });
  try {
    transport.start();
    relay.subscribe(150001, 'page.a');
    sockets[0].emit('connect');
    assert.equal(relay.resubscribeCombat(150001, 'page.a'), true);
    assert.deepEqual(writes.filter(x => x.startsWith('SUB')), ['SUB 150001 page.a', 'SUB 150001 page.a']);
    assert.ok(!writes.some(x => x.startsWith('SNAP')));
  } finally { relay.stop(); }
});

test('explained replay gaps continue; missing base and unexplained jumps request one event-driven rebuild', () => {
  const rows = [], markers = []; let subs = 0;
  const log = createCombatLog({ renderEvent: (row, replay) => rows.push({ row, replay }),
    renderMarker: (entry, replay) => markers.push({ ...entry, replay }), requestBase: () => subs++ });
  const ctx = { characterId: 150001, generation: 1, taken: false };
  log.handle(events([item(1)]), ctx);
  log.handle(events([item(2)]), ctx);
  assert.equal(subs, 1);
  log.handle(base({ replay: 4 }), ctx);
  log.handle(gap(1, 2), ctx);
  log.handle(events([item(3, { replay: true }), item(4, { replay: true })]), ctx);
  assert.equal(subs, 1, 'explained gap does not restart replay');
  assert.equal(markers[0].count, 2);
  assert.equal(markers[0].replay, true);
  assert.equal(rows.length, 2);
  log.handle(events([item(6)]), ctx);
  assert.equal(subs, 2);
  log.handle(events([item(8)]), ctx);
  assert.equal(subs, 2, 'one request while waiting for new base');
  log.handle(base({ replay: 0 }), ctx);
  log.handle(events([item(9)]), { ...ctx, taken: true });
  assert.equal(subs, 2);
});

class Node {
  children = []; dataset = {}; textContent = ''; className = ''; scrollTop = 0;
  get scrollHeight() { return this.children.length * 20; }
  replaceChildren() { for (const node of this.children.splice(0)) node.parent = null; }
  classList = { add() {}, contains: () => false, toggle() {} };
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  insertBefore(node, reference) { node.parent = this; this.children.splice(this.children.indexOf(reference), 0, node); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  querySelector(selector) { return selector === 'span' ? this.children[1] : null; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}
function browser() {
  const sources = [], diagnostics = [], nodes = { '#log': new Node(), '#logLatency': new Node(), '#damageFloatLayer': new Node() };
  class Source {
    listeners = new Map(); readyState = 1;
    constructor(url) { this.url = url; sources.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    emit(type, data) { this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
    close() { this.readyState = 2; }
  }
  const c = vm.createContext({ console, createCombatLog, combatEventLine, URLSearchParams, Date,
    playerWebObservability: { record: (...args) => diagnostics.push(args) },
    Promise, EventSource: Source, setTimeout, clearTimeout,
    document: { hidden: false, createElement: () => new Node() },
    performance: { now: () => 1 }, $: key => nodes[key],
  });
  vm.runInContext(read('ops/ro-stack/dashboard/native-log-presentation.js'), c);
  const start = app.indexOf('const nativeLogPresentationState =');
  const sliced = app.slice(start, app.indexOf('function shouldRenderPlayerLog(', start));
  const presentation = sliced.replace(/import\('\/combat-log-push\.mjs\?v=[^']+'\)/, 'Promise.resolve({ createCombatLog, combatEventLine })');
  assert.notEqual(presentation, sliced, 'the versioned combat-log-push import is replaced, never really imported');
  vm.runInContext(`
    const window = globalThis, authenticated = true, nativeCombatEventIds = new Set(), damageAccumulation = new Map();
    let eventLines = [];
    let nativeLogCharacterId = 150001, nativeLogGeneration = 1, nativeLogMap = 'prt_fild08', nativeLogGroup = '';
    let nativeLogSyncedAt = 0, nativeLogOccurredAt = 0, eventCursor = null, gameplayLogCursor = null;
    let gameplayStatusKey = null, nativeCombatEventId = '0', lastEventAt = 0, eventPollFailures = 0;
    const eventClass = () => '', localize = x => x, mapDisplayName = x => x;
    const shouldRenderPlayerLog = () => true;
    ${extract('renderEventDelta')}
    const playInterfaceEventSound = () => {}, requestAnimationFrame = () => {}, presentCombatEvent = () => {};
    const monsterDisplayName = () => '波利', localizedItemDisplayName = () => '道具';
    ${presentation}
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0;
    let inventoryLoading = false, pushApplyFailed = false, taken = false;
    const stateStreamSession = { isTaken: () => taken, connect: () => ({ token: 'page.a', resume: false }) };
    const stateStreamWaiting = { expireIfDue: () => false, waiting: () => true };
    const stateStreamResubscribe = { waiting: () => false };
    const connectionLock = { isLocked: () => false, isExpired: () => false };
    const stateDeltaClient = { lastId: () => null, lastCid: () => null,
      handle() { throw Error('combat must bypass state delta client'); } };
    const currentWebInterest = () => 'combat', webViewerId = 'fixture';
    const ObservationInterest = { NO_WEB: 'none' }, setInventoryLoading = () => {};
    ${extract('closeStateStream')}
    ${extract('requestCombatBase')}
    ${extract('openStateStream')}
    openStateStream();
    this.take = () => { taken = true; };
    this.reopen = requestCombatBase;
    this.damageAccumulation = damageAccumulation;
    this.renderEventDelta = renderEventDelta;
  `, c);
  return { c, sources, nodes, diagnostics, async settle() { await vm.runInContext('combatLogReady', c); await Promise.resolve(); } };
}

test('actual app listener + projection + LOG DOM render combat while state is awaiting full', async () => {
  const b = browser(); await b.settle();
  const source = b.sources[0];
  assert.ok(source.url.includes('combat=base'));
  source.emit('combat', base({ replay: 1 })); await b.settle();
  source.emit('combat', events([item(1, { replay: true })])); await b.settle();
  assert.ok(b.nodes['#log'].children.some(row => row.children[1]?.textContent.includes('造成 37 傷害')));
  source.emit('combat', gap(2, 3)); await b.settle();
  source.emit('combat', gap(4, 5)); await b.settle();
  assert.equal(b.nodes['#log'].lastElementChild.children[1].textContent, '略過 4 筆');
  assert.equal(b.sources.length, 1, 'explained gaps do not reconnect');
  source.emit('combat', events([item(7)])); await b.settle();
  assert.equal(b.sources.length, 2, 'unexplained gap opens an explicit base subscription despite waiting full');
  const count = b.nodes['#log'].children.length;
  source.emit('combat', events([item(8)])); await b.settle();
  assert.equal(b.nodes['#log'].children.length, count, 'stale transport cannot append');
  b.c.take(); b.c.reopen();
  b.sources[1].emit('combat', base()); await b.settle();
  assert.equal(b.sources.length, 2, 'TAKEN never auto-SUBs');
  assert.equal(b.nodes['#log'].children.length, count);
});

test('LOG source has no events API/DB fallback or legacy combat transport', () => {
  assert.doesNotMatch(app, /function loadEventsOnce\(|loadEventsOnce\(\)|function eventApiUrl\(|\/api\/events\?|\/api\/combat-stream/);
  assert.match(read('ops/ro-stack/dashboard/index.html'), /type="module" src="\/combat-frame\.mjs/);
  assert.doesNotMatch(read('ops/ro-stack/dashboard/combat-log-push.mjs'), /setTimeout|setInterval|fetch\(|\/api\//);
});

test('resubscription replay inserts the unseen hole into the real presentation by cursor exactly once', async () => {
  const b = browser(); await b.settle();
  let source = b.sources[0];
  source.emit('combat', base()); await b.settle();
  source.emit('combat', events([item(1)])); await b.settle();
  source.emit('combat', events([item(3)])); await b.settle();
  source = b.sources[1];
  source.emit('combat', base({ replay: 3 })); await b.settle();
  source.emit('combat', events([1, 2, 3].map(cs => item(cs, { replay: true })))); await b.settle();
  const rows = b.nodes['#log'].children.filter(row => row.children[1]?.textContent.includes('造成 37 傷害'));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.dataset.combatCursor), ['1', '2', '3']);
  assert.deepEqual(rows.map(row => row.dataset.combatEventId), [1, 2, 3].map(cs => `${epoch}:${cs}`));
  assert.equal(b.sources.length, 2);
});

test('near-limit Native envelope survives relay and broker metadata through the actual LOG', async () => {
  const b = browser(), h = rig(); await b.settle();
  try {
    const response = h.open(), source = b.sources[0];
    response.write = wire => {
      response.frames.push(wire);
      const data = wire.match(/^data: (.+)$/m)?.[1];
      if (wire.includes('event: combat\n') && data) source.emit('combat', JSON.parse(data));
      return true;
    };
    const frame = events(Array.from({ length: 8 }, (_, i) => item(i + 1, { map: 'a'.repeat(31) })));
    // All added digits are valid uint64 fields, not padding or invented fields.
    for (const event of frame.ev) {
      while (Buffer.byteLength(JSON.stringify(frame)) < 4095 && event.producerSequence.length < 20) {
        event.producerSequence = '1' + event.producerSequence;
        event.eventId = `${epoch}:${event.producerSequence}`;
      }
    }
    for (const event of frame.ev) {
      for (const field of ['cursor', 'executionEpoch'])
        while (Buffer.byteLength(JSON.stringify(frame)) < 4096 && event[field].length < 20) event[field] = '1' + event[field];
    }
    assert.equal(Buffer.byteLength(JSON.stringify(frame)), 4096);
    h.transport.emit(base()); await b.settle();
    h.transport.emit(frame); await b.settle();
    const wire = response.frames.filter(f => f.includes('event: combat\n')).at(-1);
    const payload = JSON.parse(wire.match(/^data: (.+)$/m)[1]);
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) > 4096);
    assert.equal(b.nodes['#log'].children.filter(row => row.dataset.combatEventId).length, 8);
    assert.equal(h.reads(), 0);
    assert.equal(b.sources.length, 1);
    const invalid = structuredClone(payload);
    invalid.ev[0].map += 'a';
    assert.equal((await import('../ops/ro-stack/dashboard/combat-frame.mjs')).parseCombatFrame(invalid).error, 'frame-bytes');
  } finally { h.close(); }
});

test('unknown base aid adopts the known account through projection while conflicts still reject', () => {
  const rows = []; let requested = 0;
  const log = createCombatLog({ renderEvent: row => rows.push(row), renderMarker() {}, requestBase: () => requested++ });
  const ctx = { characterId: 150001, generation: 1 };
  assert.equal(log.handle(base({ aid: 0 }), ctx), 'base');
  assert.equal(log.handle(events([item(1)]), ctx), 'ev');
  assert.equal(rows[0].accountId, 2000001);
  assert.equal(requested, 0);
  assert.equal(log.handle(gap(2, 2, { aid: 2000002 }), ctx), 'awaiting-base');
  assert.equal(log.handle(events([item(2)], { aid: 2000002 }), ctx), 'awaiting-base');
  assert.equal(log.handle(base({ aid: 2000002 }), ctx), 'awaiting-base');
  assert.equal(rows.length, 1);
  assert.equal(requested, 1);
});

test('gap reasons merge only within a segment; base, applied duplicate and unexplained loss split actual LOG rows', async () => {
  const b = browser(); await b.settle();
  const source = b.sources[0];
  const send = async frame => { source.emit('combat', frame); await b.settle(); };
  const markers = () => b.nodes['#log'].children.filter(row => row.dataset.combatGap !== undefined);
  await send(base({ replay: 2 }));
  await send(gap(1, 1, { why: 'OVERSIZE' }));
  await send(gap(2, 2, { why: 'FUTURE_REASON' }));
  assert.equal(markers().length, 1);
  assert.equal(markers()[0].children[1].textContent, '略過 2 筆');
  assert.deepEqual(JSON.parse(markers()[0].dataset.why), ['OVERSIZE', 'FUTURE_REASON']);
  assert.equal(markers()[0].title, '伺服器未送出部分戰鬥紀錄', 'the tooltip explains in Chinese, no internal reason code');
  await send(gap(3, 3, { why: 'SLOW_VIEWER' })); // replay -> live boundary
  assert.equal(markers().length, 2);
  assert.equal(markers()[1].title, '連線忙碌，部分戰鬥紀錄略過');
  assert.ok(markers().every(row => !/[A-Z_]{4,}/.test(row.title)), markers().map(row => row.title).join('|'));
  await send(base());
  await send(gap(1, 1));
  assert.equal(markers().length, 3, 'base ends merging even when no event row is appended');
  await send(events([item(2)]));
  await send(gap(3, 3));
  assert.equal(markers().length, 4);
  await send(base({ replay: 1 }));
  await send(gap(1, 1));
  await send(events([item(2)])); // new cs but already displayed eventId, still applied
  await send(gap(3, 3));
  assert.equal(markers().length, 6);
  await send(gap(3, 3)); // stale duplicate must not break merging
  await send(gap(4, 4, { why: 'FORGOTTEN' }));
  assert.equal(markers().length, 6);
  assert.equal(markers().at(-1).children[1].textContent, '略過 2 筆');
  await send(gap(6, 7)); // unexplained prefix 5, explained 6..7
  assert.equal(markers().length, 8);
  assert.equal(markers().at(-2).children[1].textContent, '漏推 1 筆');
  assert.equal(markers().at(-1).children[1].textContent, '略過 2 筆');
  const diagnostic = b.diagnostics.find(args => args[1] === 'combat_unexplained_gap');
  assert.ok(diagnostic);
  assert.equal(diagnostic[2], 1);
  assert.deepEqual({ ...diagnostic[4] }, { cid: 150001, epoch, from: 5, to: 5 });
  assert.equal(b.sources.length, 2);
});

test('retired combat recovery is removed and game hydration retains the shared push path', async () => {
  assert.doesNotMatch(app, /\b(?:recoverCombatStream|combatStreamAvailable|eventPollActive|combatStreamSnapshotCursor|combatStreamSeenIds|renderGameplayLogDelta)\b/);
  const calls = [], nodes = { '#game': { dataset: {} } };
  const c = vm.createContext({ $: key => nodes[key],
    beginLatencyInteraction: () => ({}), completeLatencyInteraction: async () => {},
    refresh: async () => calls.push('refresh'), restartCombatDelivery: () => calls.push('push') });
  vm.runInContext('async ' + extract('hydrateGameEntryBackground'), c);
  await vm.runInContext('hydrateGameEntryBackground()', c);
  assert.deepEqual(calls, ['refresh', 'push']);
  assert.equal(nodes['#game'].dataset.hydrationState, 'background-ready');
});

test('offline hub -> relay -> broker -> actual app -> LOG has zero missed rows and no reconnects', async t => {
  const b = browser(), h = rig(), latencies = [];
  await b.settle();
  try {
    const response = h.open(), source = b.sources[0];
    response.write = wire => {
      response.frames.push(wire);
      const type = wire.match(/^event: (.+)$/m)?.[1], data = wire.match(/^data: (.+)$/m)?.[1];
      if (type && data) source.emit(type, JSON.parse(data));
      return true;
    };
    h.transport.emit(base()); await b.settle();
    for (let cs = 1; cs <= 64; cs++) {
      const before = performance.now();
      h.transport.emit(events([item(cs)])); await b.settle();
      latencies.push(performance.now() - before);
    }
    const rendered = b.nodes['#log'].children.filter(row => row.children[1]?.textContent.includes('造成 37 傷害'));
    assert.equal(rendered.length, 64);
    assert.equal(b.sources.length, 1);
    assert.equal(h.reads(), 0);
    latencies.sort((a, c) => a - c);
    t.diagnostic(JSON.stringify({ evidence: 'OFFLINE_ONLY', events: 64, missed: 0, reconnects: 0,
      p50Ms: latencies[31], p95Ms: latencies[60], maxMs: latencies.at(-1) }));
  } finally { h.close(); }
});

test('drain writes the combat held while congested, without SUB or a client rebuild (I-21)', () => {
  const h = rig(), rows = [], markers = [];
  let requests = 0;
  const log = createCombatLog({ renderEvent: row => rows.push(row.cursor), renderMarker: entry => markers.push(entry), requestBase() { requests++; } });
  const ctx = { characterId: 150001, generation: 1 };
  try {
    const response = h.open();
    let block = false;
    response.write = wire => {
      response.frames.push(wire);
      if (wire.includes('event: combat\n')) log.handle(JSON.parse(wire.match(/^data: (.+)$/m)[1]), ctx);
      return !block;
    };
    h.transport.emit(full(10, {}, epoch, 150001));
    h.transport.emit(base());
    block = true;
    h.transport.emit(events([item(1)])); // write(false) still accepts this event
    h.transport.emit(events([item(2)])); // the last live event is held, not written
    assert.deepEqual(rows, ['1']);
    assert.equal(h.broker.metrics.droppedWrites, 1);
    block = false;
    response.emit('drain');
    assert.deepEqual(rows, ['1', '2']);
    assert.deepEqual(markers, []);
    h.transport.emit(events([item(3)]));
    assert.deepEqual(rows, ['1', '2', '3'], 'cs continues after the held frame');
    assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, 1);
    assert.equal(h.relay.channels.get(150001).refs, 1);
    assert.equal(h.relay.channels.get(150001).seq, 10);
    assert.equal(requests, 0);
    assert.equal(h.reads(), 0);
    response.emit('drain');
    assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, 1);
  } finally { h.close(); }
});

test('older marker precedes the actual insertion point of a complete replay into newer LOG rows', async () => {
  const b = browser(); await b.settle();
  let source = b.sources[0];
  source.emit('combat', base({ replay: 64 })); await b.settle();
  source.emit('combat', events([item(64, { cursor: '100', producerSequence: '100', eventId: `${epoch}:100`, replay: true })])); await b.settle();
  source = b.sources[1];
  source.emit('combat', base({ replay: 64, older: 36 })); await b.settle();
  for (let cs = 1; cs <= 64; cs += 8) {
    source.emit('combat', events(Array.from({ length: 8 }, (_, i) => {
      const cursor = String(72 + cs + i);
      return item(cs + i, { cursor, producerSequence: cursor, eventId: `${epoch}:${cursor}`, replay: true });
    })));
    await b.settle();
  }
  const nodes = b.nodes['#log'].children;
  const marker = nodes.findIndex(n => n.children[1]?.textContent === '更早紀錄未保留');
  const rows = nodes.filter(n => n.dataset.combatEventId);
  assert.equal(rows.length, 64);
  assert.deepEqual(rows.map(n => n.dataset.combatCursor), Array.from({ length: 64 }, (_, i) => String(73 + i)));
  assert.ok(marker >= 0 && marker < nodes.indexOf(rows[0]), `older=${marker}, firstReplay=${nodes.indexOf(rows[0])}`);
  assert.equal(new Set(rows.map(n => n.dataset.combatEventId)).size, 64);
});

test('combat held behind a recovery full that blocks again is held again and sent on the next drain, never SUB', () => {
  const h = rig();
  try {
    const response = h.open();
    h.transport.emit(full(10, {}, epoch, 150001));
    response.write = () => false;
    h.transport.emit(base()); // accepted, congests
    h.transport.emit(events([item(1)]));
    response.emit('drain'); // recovery full is accepted but blocks again; the held frame is held again
    assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, 1);
    assert.deepEqual([...h.broker.viewers][0].combatHold.frames.map(f => f.ev[0].cs), [1]);
    response.write = function (frame) { this.frames.push(frame); return true; };
    response.emit('drain');
    const combat = response.frames.filter(f => f.includes('event: combat\n')).map(f => JSON.parse(f.match(/^data: (.+)$/m)[1]));
    assert.deepEqual(combat.map(f => [f.k, f.ev?.map(e => e.cs)]), [['ev', [1]]]);
    assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, 1);
    assert.equal([...h.broker.viewers][0].combatHold, null);
    assert.equal(h.relay.channels.get(150001).refs, 1);
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});

for (const boundary of ['accepted-only', 'taken', 'closed']) {
  test(`drain cannot issue a combat SUB after ${boundary}`, () => {
    const h = rig();
    try {
      const response = h.open();
      h.transport.emit(full(10, {}, epoch, 150001));
      response.write = () => false;
      h.transport.emit(base());
      if (boundary !== 'accepted-only') h.transport.emit(events([item(1)]));
      if (boundary === 'taken') h.transport.taken(150001, 'page.a');
      if (boundary === 'closed') h.broker.close([...h.broker.viewers][0]);
      const count = h.transport.calls.filter(c => c[0] === 'SUB').length;
      response.write = () => true;
      response.emit('drain');
      assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, count);
      assert.equal(h.reads(), 0);
    } finally { h.close(); }
  });
}

test('each 8-event frame trims and scrolls once, including a 64-row replay and steady-state LOG', async t => {
  const b = browser(); await b.settle();
  const source = b.sources[0], node = b.nodes['#log'];
  let heights = 0, scrolls = 0;
  Object.defineProperty(node, 'scrollHeight', { get() { heights++; return 100; } });
  Object.defineProperty(node, 'scrollTop', { set() { scrolls++; } });
  source.emit('combat', base({ replay: 64, older: 36 })); await b.settle();
  for (let cs = 1; cs <= 240; cs += 8) {
    const before = [heights, scrolls];
    source.emit('combat', events(Array.from({ length: 8 }, (_, i) => item(cs + i, cs <= 64 ? { replay: true } : {}))));
    await b.settle();
    assert.deepEqual([heights - before[0], scrolls - before[1]], [1, 1]);
    if (cs === 57) assert.equal(node.children.filter(n => n.dataset.combatEventId).length, 64);
  }
  assert.equal(node.children.length, 220);
  assert.equal(new Set(node.children.map(n => n.dataset.combatEventId)).size, 220);
  t.diagnostic(JSON.stringify({ evidence: 'OFFLINE_DOM_COUNTERS', frames: 30, heights, scrolls }));
});

test('a missing marker and event segment retain DOM order within one frame scroll', async () => {
  const b = browser(); await b.settle();
  const source = b.sources[0], node = b.nodes['#log'];
  source.emit('combat', base()); await b.settle();
  source.emit('combat', events([item(1)])); await b.settle();
  let scrolls = 0;
  Object.defineProperty(node, 'scrollTop', { set() { scrolls++; } });
  source.emit('combat', events([item(3), item(4)])); await b.settle();
  const marker = node.children.findIndex(n => n.children[1]?.textContent === '漏推 1 筆');
  const third = node.children.findIndex(n => n.dataset.combatCursor === '3');
  assert.ok(marker >= 0 && marker < third);
  assert.deepEqual(node.children.filter(n => n.dataset.combatCursor).map(n => n.dataset.combatCursor), ['1', '3', '4']);
  assert.equal(scrolls, 1);
});

// W-COMBAT-0DB: Native cursors restart at 1 in each map process (epoch) and are never compared
// across epochs. A new epoch's base starts the LOG over: newest rows at the bottom, oldest trimmed.
const epochB = 'bbbbbbbb-1234-1234-1234-123456789abc';
const itemB = (cs, patch = {}) => item(cs, { eventId: `${epochB}:${cs}`, ...patch });
const eventRows = node => node.children.filter(n => n.dataset.combatEventId);
async function epochA(b, count) {
  const source = b.sources[0];
  source.emit('combat', base()); await b.settle();
  for (let start = 1; start <= count; start += 8) {
    source.emit('combat', events(Array.from({ length: Math.min(8, count + 1 - start) }, (_, i) =>
      item(start + i, { cursor: String(900000 + start + i) }))));
    await b.settle();
  }
  return source;
}

test('WC-4 epoch change clears the actual LOG DOM; new epoch rows follow at the bottom', async () => {
  const b = browser(); await b.settle();
  const log = b.nodes['#log'], floats = b.nodes['#damageFloatLayer'];
  const source = await epochA(b, 220);
  assert.ok(eventRows(log).length >= 200);
  assert.equal(eventRows(log).at(-1).dataset.combatCursor, '900220');
  floats.append(new Node()); b.c.damageAccumulation.set('A', 1);
  source.emit('combat', base({ epoch: epochB })); await b.settle();
  assert.equal(b.nodes['#logLatency'].title, '目前沒有戰鬥紀錄', 'the cleared LOG no longer reports the old epoch time');
  source.emit('combat', events([itemB(1), itemB(2), itemB(3)], { epoch: epochB })); await b.settle();
  assert.equal(eventRows(log).filter(n => n.dataset.combatEventId.startsWith(`${epoch}:`)).length, 0, 'no epoch A row survives');
  assert.deepEqual(log.children.slice(-3).map(n => n.dataset.combatEventId), [1, 2, 3].map(cs => `${epochB}:${cs}`));
  assert.equal(eventRows(log).length, 3);
  assert.deepEqual(eventRows(log).map(n => n.dataset.combatCursor), ['1', '2', '3']);
  assert.equal(log.scrollTop, log.scrollHeight, 'follows the newest row');
  assert.equal(floats.children.length, 0, 'damage floats of the old epoch are cleared');
  assert.equal(b.c.damageAccumulation.size, 0);
  assert.equal(b.sources.length, 1, 'clearing never reconnects');
});

test('WC-5 same-epoch base (resubscribe) keeps the LOG and adds only unseen rows', async () => {
  const b = browser(); await b.settle();
  const log = b.nodes['#log'];
  const source = await epochA(b, 3);
  const kept = eventRows(log);
  assert.equal(kept.length, 3);
  source.emit('combat', base({ replay: 3 })); await b.settle();
  source.emit('combat', events([1, 2, 3].map(cs => item(cs, { cursor: String(900000 + cs), replay: true })))); await b.settle();
  const rows = eventRows(log);
  assert.ok(rows.length === kept.length && rows.every((n, i) => n === kept[i]), 'same nodes, nothing cleared or duplicated');
  source.emit('combat', events([item(4, { cursor: '900004' })])); await b.settle();
  assert.deepEqual(eventRows(log).map(n => n.dataset.combatCursor), ['900001', '900002', '900003', '900004']);
});

test('WC-6 after an epoch change the 220-row trim drops the oldest new-epoch rows, newest stays last', async () => {
  const b = browser(); await b.settle();
  const log = b.nodes['#log'];
  const source = await epochA(b, 5);
  source.emit('combat', base({ epoch: epochB })); await b.settle();
  for (let start = 1; start <= 230; start += 8) {
    source.emit('combat', events(Array.from({ length: Math.min(8, 231 - start) }, (_, i) => itemB(start + i)), { epoch: epochB }));
    await b.settle();
  }
  assert.equal(log.children.length, 220);
  const ids = eventRows(log).map(n => n.dataset.combatEventId).join(',');
  assert.ok(ids === Array.from({ length: 220 }, (_, i) => `${epochB}:${i + 11}`).join(','), `rows: ${ids.slice(0, 120)}...${ids.slice(-120)}`);
  assert.equal(log.lastElementChild.dataset.combatEventId, `${epochB}:230`);
});

test('WC-8 the first base after entry and a rejected new-epoch base never clear the LOG', async () => {
  const b = browser(); await b.settle();
  const log = b.nodes['#log'], source = b.sources[0];
  b.c.renderEventDelta(['位置切換：prt_fild08']);
  source.emit('combat', base()); await b.settle();
  assert.equal(log.children.length, 1, 'entry already cleared the LOG; its first base keeps what is shown');
  source.emit('combat', events([item(1, { cursor: '900001' })])); await b.settle();
  const shown = log.children.length;
  source.emit('combat', base({ epoch: epochB, replay: 65 })); await b.settle();
  assert.equal(log.children.length, shown, 'a base the frame state rejects clears nothing');
  assert.equal(eventRows(log).at(-1).dataset.combatCursor, '900001');
});
