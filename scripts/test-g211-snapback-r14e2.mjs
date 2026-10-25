import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {findRemovedReads} from './check-no-state-polling.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker, mirrorFingerprint, SAFETY_FIELD_PATHS} from '../ops/ro-stack/state-sse.mjs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {createMailPanel} from '../ops/ro-stack/dashboard/mail-panel.mjs';
import {connectServicePush} from '../ops/ro-stack/dashboard/service-push.mjs';
import {createCombatLog} from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import {base, events, item} from './fixtures/g285-combat-frame.mjs';
const source = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('r14e3: misses only log ISO time, both compared versions and field paths; zero requests, resends or screen writes', async () => {
  const h = rig(), logs = [];
  const fields = {phase: 'AUTO_FARM', mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'field',
    supply: {}, hp: [10, 10], sp: [5, 5], zeny: 100, weight: [7, 10], kills: 3};
  const version = {revision: '42', updatedAt: '2026-10-16 00:00:00.000', farmStartId: '100', farmStopId: '', lastKillEventId: '107'};
  let checks = 0, snapshots = 0;
  h.broker.log = line => logs.push(JSON.parse(line));
  h.broker.checkChanges = async ids => {
    checks++;
    return new Map(ids.map(id => [id, {full: mirrorFingerprint({...fields, hp: [9, 10], kills: 4}), version}]));
  };
  try {
    await settle();
    h.transport.emit(full(2, fields));
    const mark = h.response.writes.length, reads = h.reads(), calls = h.transport.calls.length;
    // Exercise an immediate synchronous full if anything asks for SNAP: it
    // would otherwise hide a miss -> snapshot -> screen path behind a fake.
    h.transport.requestSnapshot = () => {snapshots++; h.transport.emit(full(3, {...fields, kills: 4})); return true;};
    for (let i = 0; i < 3; i++) {await h.advance(); await settle();}
    assert.equal(checks, 3, 'one fixed-budget comparison per cadence, no miss-triggered follow-up DB read');
    assert.equal(h.reads(), reads, 'zero API/body reads');
    assert.equal(snapshots, 0, 'zero SNAP requests, even with a responsive hub');
    assert.equal(h.transport.calls.length, calls, 'zero SUB/RESUME/resend requests');
    assert.equal(h.response.writes.length, mark, 'zero events of any kind to the screen');
    assert.deepEqual(logs.map(row => row.field), ['character.hp', 'state.kills']);
    for (const row of logs) {
      assert.equal(row.code, 'STATE_SSE_SAFETY_MISS');
      assert.equal(new Date(row.detectedAt).toISOString(), row.detectedAt);
      assert.deepEqual(row.serverVersion, version);
      assert.deepEqual(row.nativeVersion, {epoch: 'e1', seq: 2});
    }
    h.close();
    await h.advance();
    h.broker.checkSafetyNet(7, {full: 'different', version});
    assert.equal(checks, 3, 'zero viewers: no comparisons or DB reads');
    assert.equal(logs.length, 2, 'zero viewers: no logging');
    assert.equal(snapshots, 0);
  } finally {h.close();}
});

test('r14e3: one safety tick compares at most 25 characters and rotates the same budget after misses', async () => {
  let now = 1_000_000, reads = 0;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now}), slices = [];
  transport.up();
  const fields = {phase: 'AUTO_FARM', mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'field',
    supply: {}, hp: [10, 10], sp: [5, 5], zeny: 100, weight: [7, 10], kills: 3};
  const broker = new StateSseBroker({relay, clock: () => now, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 0,
    loadState: async viewer => {reads++; return {status: 200, body: {character: {charId: viewer.characterId}}};},
    checkChanges: async ids => {slices.push([...ids]); return new Map(ids.map(id => [id, mirrorFingerprint({...fields, kills: 4})]));}, log() {}});
  broker.applySettings({enabled: true, delta: true});
  const responses = [];
  try {
    for (let cid = 1; cid <= 31; cid++) {
      const response = Object.assign(new EventEmitter(), {writes: [], writeHead() {}, write(x) {this.writes.push(String(x)); return true;}, end() {}});
      responses.push(response);
      broker.subscribe({response, accountId: cid, characterId: cid, optIn: true, token: `budget-${cid}`});
      transport.emit(full(1, fields, 'e1', cid));
    }
    await settle(); await settle();
    const marks = responses.map(r => r.writes.length), before = reads, snaps = transport.snapshots.length;
    for (let i = 0; i < 2; i++) {now += 5000; await broker.tick();}
    assert.deepEqual(slices.map(ids => ids.length), [25, 25]);
    assert.equal(new Set(slices.flat()).size, 31, 'rotation reaches the remaining characters');
    assert.equal(broker.metrics.safetyMisses, 31);
    assert.equal(reads, before);
    assert.equal(transport.snapshots.length, snaps);
    assert.deepEqual(responses.map(r => r.writes.length), marks);
  } finally {for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop();}
});

test('r14e3: missing Native kills is a logged field gap; no farm-session evidence remains unknown', async () => {
  const h = rig(), logs = [];
  h.broker.checkChanges = null;
  const fields = {phase: 'AUTO_FARM', mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'field',
    supply: {}, hp: [10, 10], sp: [5, 5], zeny: 100, weight: [7, 10]};
  h.broker.log = line => logs.push(JSON.parse(line));
  try {
    await settle(); h.transport.emit(full(2, fields)); await h.advance();
    const mark = h.response.writes.length, reads = h.reads(), snaps = h.transport.snapshots.length;
    h.broker.checkSafetyNet(7, mirrorFingerprint({...fields, kills: 4}));
    assert.deepEqual(logs.map(row => row.field), ['state.kills']);
    assert.equal(logs[0].serverVersion, null, 'a plain fingerprint has no observed server version');
    assert.deepEqual(logs[0].nativeVersion, {epoch: 'e1', seq: 2});
    h.broker.checkSafetyNet(7, mirrorFingerprint(fields) + '|');
    assert.equal(logs.length, 1, 'no session: unknown kills does not become zero or a mismatch');
    assert.equal(h.reads(), reads); assert.equal(h.transport.snapshots.length, snaps);
    assert.equal(h.response.writes.length, mark);
  } finally {h.close();}
});

test('r14e3: kills full/delta push travels relay -> SSE -> real projection/merge -> kills DOM without requests', async () => {
  const h = rig(), context = {setTimeout, clearTimeout};
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  // Run the actual merge and the actual kills DOM assignment from app.js.
  const dom = {textContent: ''};
  const render = {state: null, $: selector => (selector === '#kills' ? dom : {textContent: ''}),
    mergeProjectedDerived: (a, b) => ({...a, ...b}), mergePartialCharacter: (a, b) => ({...a, ...b}),
    mergeDomainRevisions: (a, b) => ({...a, ...b}), stateDomainIsFresh: () => true, reportInvalidCharacterStatPayload() {},
    withoutOmittedFields: (previous, incoming) => incoming};
  const start = source.indexOf('function mergeDashboardState('), end = source.indexOf('\nfunction ', start + 1);
  vm.runInNewContext(source.slice(start, end), render);
  const paint = incoming => {
    render.state = render.mergeDashboardState(render.state, incoming, 'push');
    // G8L-211 hotfix: the guarded counter loop (a counter the body does not carry keeps what the screen shows).
    vm.runInNewContext(source.match(/for \(const \[selector, value\] of \[\['#kills'[\s\S]*?'\\u2014';|for \(const \[selector, value\] of \[\['#kills'[\s\S]*?'\u2014';/)[0], render);
  };
  const client = context.StateDelta.createDeltaClient({apply: paint, fullState: paint, getState: () => render.state,
    reconnect() {throw Error('unexpected reconnect');}});
  const drain = mark => {
    for (const chunk of h.response.writes.slice(mark)) {
      const type = /^event: (.*)$/m.exec(chunk)?.[1], data = /^data: (.*)$/m.exec(chunk)?.[1];
      if (['full', 'delta', 'patch'].includes(type)) client.handle(type, JSON.parse(data));
    }
  };
  try {
    await settle(); const reads = h.reads();
    let mark = h.response.writes.length;
    h.transport.emit(full(2, {kills: 7})); drain(mark); assert.equal(dom.textContent, 7);
    mark = h.response.writes.length;
    h.transport.emit(delta(3, {kills: 8})); drain(mark); assert.equal(dom.textContent, 8);
    client.handle('patch', {cid: 7, s: {kills: 1}, del: [['kills']]});
    assert.equal(dom.textContent, 8, 'a stale read cannot replace or delete Native kills');
    mark = h.response.writes.length;
    h.transport.emit(full(4, {kills: 0})); drain(mark); assert.equal(dom.textContent, 0, 'session reset zero is rendered');
    assert.equal(h.reads(), reads);
    assert.ok(SAFETY_FIELD_PATHS.includes('state.kills'));
  } finally {h.close();}
});

test('r14e3: safety query keeps one statement and returns ledger kills plus exact comparison versions', async () => {
  const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const start = dashboard.indexOf('async function readStateSseFingerprints('), end = dashboard.indexOf('\nasync function ', start + 1);
  const queries = [], context = {sql: async query => {queries.push(query); return '7\tphase|mode|owner|own|map|||10|5|100|7|4\t42\t2026-10-16 00:00:00.000\t100\t110\t107';}};
  vm.runInNewContext(dashboard.slice(start, end), context);
  const result = await context.readStateSseFingerprints([7, -1, NaN]);
  assert.equal(queries.length, 1);
  assert.equal(queries[0].split(';').filter(x => x.trim()).length, 1);
  for (const token of ["event_type='FARM_SESSION_STARTED'", "event_type='FARM_SESSION_STOPPED'", "event_type='MONSTER_KILL'", 'e.event_id<=t.event_id', "IF(s.event_id IS NULL,'',COALESCE(k.kills,0))"])
    assert.ok(queries[0].includes(token), token);
  const row = JSON.parse(JSON.stringify(result.get(7)));
  assert.equal(row.full.split('|').at(-1), '4');
  assert.deepEqual(row.version, {revision: '42', updatedAt: '2026-10-16 00:00:00.000', farmStartId: '100', farmStopId: '110', lastKillEventId: '107'});
  await context.readStateSseFingerprints([]); assert.equal(queries.length, 1, 'no characters: no DB read');
});
function rig({mirror = true} = {}) {
  let now = 1_000_000, reads = 0, checks = 0;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now});
  transport.up();
  const broker = new StateSseBroker({relay, clock: () => now, minimumLoadIntervalMs: 0, heartbeatMs: 600_000, changeCheckMs: 600_000,
    loadState: async () => ({status: 200, body: {character: {charId: 7}, cold: ++reads}}),
    checkChanges: async ids => { checks++; return new Map(ids.map(id => [id, 'different'])); }, log() {}});
  broker.applySettings({enabled: true, delta: true});
  const response = Object.assign(new EventEmitter(), {writes: [], writeHead(status) {this.status = status;}, write(x) {this.writes.push(String(x)); return true;}, end() {this.writableEnded = true;}});
  broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token: 'fixture-7'});
  if (mirror) transport.emit(full(1, {map: 'field', x: 1, y: 2}));
  return {broker, relay, transport, response, reads: () => reads, checks: () => checks,
    advance: async () => {now += 5000; await broker.tick();},
    close: () => {for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop();}};
}
for (const off of [{enabled: false, delta: true}, {enabled: true, delta: false}])
  test(`r14e2: ${JSON.stringify(off)} closes existing viewers, rejects new ones, no reads or fallback`, async () => {
    const h = rig();
    try {
      await settle(); const before = h.reads(), frames = h.response.writes.length;
      h.broker.applySettings(off);
      for (let i = 0; i < 120; i++) await h.advance();
      assert.equal(h.broker.viewers.size, 0); assert.equal(h.response.writableEnded, true);
      assert.equal(h.transport.subs.size, 0); assert.equal(h.reads(), before);
      assert.equal(h.response.writes.length, frames); assert.equal(h.checks(), 0);
      const r = {...h.response, writes: [], writableEnded: false};
      assert.equal(h.broker.subscribe({response: r, characterId: 7, accountId: 1}), false);
      assert.equal(r.status, 503); assert.equal(h.reads(), before);
    } finally {h.close();}
  });
test('r14e2: missing full has one timeout, zero initial reads, one snapshot request; no retry loop or fallback', async () => {
  const h = rig({mirror: false});
  try {
    await settle(); const snapshots = h.transport.snapshots.length;
    for (let i = 0; i < 120; i++) await h.advance();
    assert.equal(h.reads(), 0); assert.equal(h.transport.snapshots.length, snapshots);
    assert.equal(h.response.writes.filter(x => x.includes('event: degraded\n')).length, 0);
    assert.equal(h.response.writes.filter(x => x.includes('event: state\n')).length, 0);
    h.transport.emit(full(2, {zeny: 9})); await settle();
    assert.equal(h.reads(), 0);
    assert.equal(h.response.writes.filter(x => x.includes('event: full\n')).length, 1);
  } finally {h.close();}
});
test('r14e2: repeated V1/V2 hints cannot poll an unchanged projection; a new named action gets one read', async () => {
  const h = rig();
  try {
    await settle(); const before = h.reads();
    h.broker.wake({characterId: 7}); await settle(); assert.equal(h.reads(), before, 'unsolicited hint');
    h.broker.expectWake(7, 'one'); h.broker.wake({characterId: 7}); await settle();
    for (let i = 0; i < 100; i++) {h.broker.expectWake(7, 'one'); h.broker.wake(); h.broker.wake({characterId: 7}); await h.advance();}
    assert.equal(h.reads(), before + 1, 'a replay of the same action cannot renew the budget');
    h.broker.expectWake(7, 'two'); h.broker.wake({characterId: 7}); await settle();
    assert.equal(h.reads(), before + 2);
  } finally {h.close();}
});
test('r14e2: Native full after connect never carries the cached API body or rereads it, including drain', async () => {
  const h = rig();
  try {
    await settle(); const before = h.reads();
    h.transport.emit(full(2, {hp: [3, 10]}));
    h.response.emit('drain'); await settle();
    const chunks = h.response.writes.filter(x => x.includes('event: full\n'));
    const latest = JSON.parse(chunks.at(-1).split('\n').find(x => x.startsWith('data: ')).slice(6));
    assert.equal(latest.seq, 2); assert.equal(latest.state, undefined); assert.equal(h.reads(), before);
  } finally {h.close();}
});
test('r14e2: social/whisper/guild, voice, mail and diary reach real app handlers through relay+SSE without GETs', async () => {
  const h = rig(), handlers = {}, applied = [], emitted = [];
  const stream = {addEventListener: (name, fn) => handlers[name] = fn};
  const context = {stream, stateStream: stream, stateStreamSession: {isTaken: () => false},
    lastState: {character: {charId: 7}}, socialCursor: null, chatCapabilities: null, seen() {},
    renderSocialDelta: events => applied.push(...events.map(e => e.channel)), applyChatReadiness() {},
    renderEventDelta: lines => applied.push(...lines), persistentLifeState: {},
    applyPushed: () => applied.push('service-state'), StateDelta: {commands: {deliver: () => applied.push('service-command')}},
    renderPersistentLife() {applied.push('diary');},
    window: {dispatchEvent: event => emitted.push(event)}, CustomEvent: class {constructor(type, options) {this.type = type; this.detail = options.detail;}},
    fetch() {throw Error('push must never read');}, console};
  const begin = source.indexOf("  for (const type of ['social','gameplay','voice','service'");
  const end = source.indexOf('  // Native has not supplied', begin);
  vm.runInNewContext(source.slice(begin, end), context);
  try {
    await settle(); const before = h.reads(), mark = h.response.writes.length;
    const bodies = {social: {events: [{channel: 'whisper'}, {channel: 'guild'}], capabilities: {whisper: true}, cursor: '2'},
      gameplay: {lines: ['combat']}, voice: {events: [{voiceId: 'voice'}]}, service: {state: {partial: true}, command: {commandId: 'service'}},
      mail: {summary: {count: 2, unread: 1}}, diary: {diary: {session: {sessionId: 's'}}}};
    for (const [t, body] of Object.entries(bodies)) {
      h.transport.emit({v: 1, t, cid: 7, epoch: 'e1', ...body});
      h.transport.emit({v: 1, t, cid: 8, epoch: 'e1', ...body});
      h.transport.emit({v: 1, t, cid: 7, epoch: 'old', ...body});
    }
    for (const chunk of h.response.writes.slice(mark)) {
      const type = /^event: (.*)$/m.exec(chunk)?.[1], data = /^data: (.*)$/m.exec(chunk)?.[1];
      handlers[type]?.({data});
    }
    assert.equal(h.reads(), before); assert.equal(emitted.length, 6);
    assert.deepEqual(applied, ['whisper', 'guild', 'combat', 'service-state', 'service-command', 'diary']);
    assert.equal(context.socialCursor, '2');
    assert.equal(context.persistentLifeState.data.session.sessionId, 's');
  } finally {h.close();}
});
test('r14e2: standalone minimap shares Native full/position/combat and never GETs a snapshot or rebuilds combat', async () => {
  const streams = [], requests = [], timers = new Map();
  const ctx = {connectServicePush, createCombatLog};
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''), ctx);
  const adapter = ctx.minimapLiveReadonlyAdapter.createLiveReadOnlyAdapter({
    fetchImpl: async url => {requests.push(url); return {ok: true, json: async () => ({live: {map: 'cold', x: 99, y: 99}})};},
    newToken: () => 'poc-fixture', onTimeout() {},
    documentImpl: {hidden: false, addEventListener() {}, removeEventListener() {}},
    windowImpl: {addEventListener() {}, removeEventListener() {}},
    setTimer(fn, ms) {const id = {}; timers.set(id, {fn, ms}); return id;}, clearTimer: id => timers.delete(id),
    EventSourceImpl: class {constructor(url) {this.url = url; this.handlers = {}; streams.push(this);} addEventListener(k, f) {this.handlers[k] = f;} close() {this.closed = true;}}});
  const fire = (t, data, stream = streams.at(-1)) => stream.handlers[t]?.({data: JSON.stringify(data)});
  try {
    await adapter.start(150001); assert.equal(requests.length, 0, 'Native baseline must use zero snapshot GETs');
    assert.match(streams[0].url, /^\/api\/state-stream\?/);
    assert.equal(adapter.getState().available, false);
    fire('position', {characterId: 150001, map: 'field', x: 99, y: 99, sentAt: 1});
    assert.equal(adapter.getState().available, false, 'Native first full is the baseline');
    fire('full', {cid: 150001, epoch: 'e1', seq: 1, pt: 10, f: {map: 'field', x: 1, y: 2}});
    assert.equal(adapter.getState().player.x, 1);
    fire('position', {characterId: 150001, map: 'field', x: 8, y: 9, sentAt: 20});
    fire('position', {characterId: 150001, map: 'field', x: 3, y: 4, sentAt: 10});
    assert.equal(adapter.getState().player.x, 8);
    fire('combat', events([item(1)]));
    assert.equal(adapter.getState().combatEvents.length, 0, 'missing base does not fake facts');
    fire('combat', base()); fire('combat', events([item(1)]));
    fire('combat', events([item(3)])); fire('combat', events([item(4, {eventId: item(3).eventId})]));
    assert.equal(adapter.getState().combatEvents.filter(e => e.type === 'HIT').length, 2);
    assert.equal(adapter.getState().combatEvents.filter(e => e.type === 'MISSING').length, 1);
    assert.equal(adapter.getState().combatEvents[0].damage, 37);
    assert.equal(streams.length, 1); assert.equal(requests.length, 0);
    fire('full', {cid: 150001, epoch: 'e2', seq: 1, f: {hp: [2, 10]}});
    assert.equal(adapter.getState().available, false, 'new epoch without coordinates cannot claim old position is live');
    const old = streams[0]; await adapter.start(8);
    fire('full', {cid: 150001, epoch: 'e1', seq: 2, f: {map: 'field', x: 99, y: 99}}, old);
    assert.equal(adapter.getState().available, false, 'old character callbacks cannot populate new page');
    assert.equal(streams.length, 2); assert.equal(old.closed, true);
    adapter.stop(); assert.equal(streams[1].closed, true); assert.equal(timers.size, 0);
  } finally {adapter.stop();}
});
test('r14e2: public minimap controls render confirmed combat and unavailable target position without a snapshot', async () => {
  const nodes = new Map(), streams = [], timers = new Map();
  const node = key => {
    if (!nodes.has(key)) nodes.set(key, {value: key === '#sourceSelect' ? 'live' : key === '#soundSelect' ? 'off' : '1', checked: false,
      children: [], listeners: {}, classList: {toggle() {}}, textContent: '',
      addEventListener(type, fn) {this.listeners[type] = fn;}, getContext: () => ({}),
      prepend(child) {this.children.unshift(child);}, replaceChildren() {this.children = [];}});
    return nodes.get(key);
  };
  const context = {connectServicePush, createCombatLog, console, performance: {now: () => 1},
    Image: class {}, location: {protocol: 'https:', port: ''}, requestAnimationFrame() {},
    document: {querySelector: node, querySelectorAll: () => [], createElement: () => node(Symbol())}, window: {}};
  vm.createContext(context);
  const path = '../ops/ro-stack/dashboard/poc/minimap-live-combat/';
  vm.runInContext(readFileSync(new URL(path + 'readonly-live-adapter.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''), context);
  const create = context.minimapLiveReadonlyAdapter.createLiveReadOnlyAdapter;
  let adapter;
  context.minimapLiveReadonlyAdapter.createLiveReadOnlyAdapter = options => adapter = create({...options, newToken: () => 'ui',
    documentImpl: {hidden: false, addEventListener() {}, removeEventListener() {}}, windowImpl: {addEventListener() {}, removeEventListener() {}},
    setTimer(fn, ms) {const id = {}; timers.set(id, {fn, ms}); return id;}, clearTimer: id => timers.delete(id),
    fetchImpl() {assert.fail('POC UI must not fetch a position/snapshot');},
    EventSourceImpl: class {constructor() {this.handlers = {}; streams.push(this);} addEventListener(k, fn) {this.handlers[k] = fn;} close() {this.closed = true;}}});
  vm.runInContext(readFileSync(new URL(path + 'app.js', import.meta.url), 'utf8'), context);
  node('#characterIdInput').value = '150001'; node('#startButton').listeners.click(); await settle();
  const fire = (type, data) => streams[0].handlers[type]({data: JSON.stringify(data)});
  try {
    assert.equal(streams.length, 1); assert.equal(node('#eventLog').children.length, 0);
    fire('full', {cid: 150001, epoch: 'e1', seq: 1, f: {map: 'field', x: 1, y: 2}});
    fire('combat', base()); fire('combat', events([item(1)])); fire('combat', events([item(2, {eventId: item(1).eventId})]));
    assert.equal(node('#eventLog').children.length, 1);
    assert.match(node('#eventLog').children[0].textContent, /HIT.*傷害 37.*目標位置不可用/);
    node('#resetButton').listeners.click(); assert.equal(streams[0].closed, true); assert.equal(timers.size, 0);
  } finally {adapter.stop();}
});
test('r14e2: registered source guard emits bounded JSON and rejects full-retry/retired novice regressions', () => {
  const script = fileURLToPath(new URL('./check-no-state-polling.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--json'], {encoding: 'utf8', timeout: 10_000});
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout); assert.equal(data.result, 'PASS'); assert.equal(data.firstBrokenLayer, null);
  for (const text of ['this.fullRetryMax = 4', 'viewer.fullTries++'])
    assert.equal(findRemovedReads(text, 'ops/ro-stack/state-sse.mjs').length, 1);
  assert.equal(findRemovedReads('async function reconcileNoviceOnboarding() {}', 'ops/ro-stack/dashboard.mjs').length, 1);
});
test('r14e2: combat-only recovery is absent; stat reconciliation consumes pushed identities only', async () => {
  assert.doesNotMatch(source, /requestCombatBase|combat=base|requestBase\s*:/);
  let requested = 0;
  const log = createCombatLog({renderEvent() {}, renderMarker() {}, requestBase: () => requested++});
  for (let i = 0; i < 20; i++) log.handle(events([item(1)]), {characterId: 150001, generation: 1});
  assert.equal(requested, 0);
  assert.equal(log.handle(base(), {characterId: 150001, generation: 1, taken: true}), 'ignored');
  const intent = {commandId: 's', characterId: 7, reflected: true}, outcomes = [];
  const stats = {statCommandQueue: [intent], StateDelta: {...globalThis.StateDelta,
    commands: {...globalThis.StateDelta.commands, latest: () => ({commandId: 's', charId: 8, status: 'CONFIRMED'})}},
    settleStatIntent: (_intent, outcome) => outcomes.push(outcome), rejectStatIntent: () => outcomes.push('rejected'),
    renderStatQueueProjection() {}, $: () => ({}), api() {throw Error('stat must never fetch');}};
  vm.runInNewContext(source.slice(source.indexOf('function reconcilePendingStatCommands('), source.indexOf('function observeStatSnapshot(')), stats);
  stats.reconcilePendingStatCommands(); assert.equal(outcomes.length, 0);
  stats.StateDelta.commands.latest = () => ({commandId: 's', charId: 7, status: 'CONFIRMED'});
  stats.reconcilePendingStatCommands(); assert.equal(outcomes[0].accepted, true);
});
test('r14e2: standalone service pages receive command/mail/service pushes and preserve hidden-tab lock/recovery', async () => {
  const streams = [], timers = [], documentHandlers = {}, windowHandlers = {}, applied = [];
  const setTimer = (fn, ms) => {const t = {fn, ms, live: true}; timers.push(t); return t;};
  const clearTimer = t => {if (t) t.live = false;};
  const documentImpl = {hidden: false, addEventListener: (k, f) => documentHandlers[k] = f, removeEventListener: k => delete documentHandlers[k]};
  const windowImpl = {addEventListener: (k, f) => windowHandlers[k] = f, removeEventListener: k => delete windowHandlers[k]};
  const stateDelta = {...globalThis.StateDelta, commands: globalThis.StateDelta.createCommandBus({setTimer, clearTimer})};
  const control = connectServicePush({characterId: 7, documentImpl, windowImpl, stateDelta, setTimer, clearTimer, newToken: () => 'service-7', onTimeout: () => applied.push('timeout'),
    onMail: data => applied.push(data.summary.unread), onService: () => applied.push('service'),
    EventSourceImpl: class {constructor(url) {this.url = url; this.handlers = {}; streams.push(this);} addEventListener(k, f) {this.handlers[k] = f;} close() {this.closed = true;}}});
  const fire = (t, body) => streams.at(-1).handlers[t]({data: JSON.stringify(body)});
  try {
    assert.equal(control.isLocked(), true);
    fire('full', {v: 1, cid: 7, epoch: 'e1', seq: 1, f: {}}); assert.equal(control.isLocked(), false);
    const waiting = stateDelta.commands.wait('id');
    fire('command', {cid: 7, command: {commandId: 'id', charId: 7, status: 'CONFIRMED'}});
    assert.equal((await waiting).status, 'CONFIRMED');
    fire('mail', {cid: 7, summary: {unread: 2}}); fire('service', {cid: 7}); assert.deepEqual(applied, [2, 'service']);
    documentImpl.hidden = true; documentHandlers.visibilitychange();
    assert.equal(streams[0].closed, true); assert.equal(control.isLocked(), true);
    assert.equal(timers.filter(t => t.live && t.ms === 30_000).length, 0);
    documentImpl.hidden = false; documentHandlers.visibilitychange(); assert.equal(streams.length, 2, 'one immediate foreground connect');
    assert.ok(streams[1].url.includes('resume=1'));
    streams[1].onerror(); assert.equal(control.isLocked(), true);
    const reconnect = timers.findLast(t => t.live && t.ms < 30_000); reconnect.fn();
    fire('full', {v: 1, cid: 7, epoch: 'e1', seq: 2, f: {}}); assert.equal(control.isLocked(), false);
    windowHandlers.pagehide({persisted: true}); windowHandlers.pageshow({persisted: true}); assert.equal(streams.length, 4);
    fire('taken', {cid: 7}); assert.equal(control.isLocked(), true);
    const count = streams.length; documentHandlers.visibilitychange(); assert.equal(streams.length, count, 'taken never auto-reclaims');
  } finally {control.stop();}
});
class Element {
  constructor(tag) {this.tagName = tag; this.children = []; this.dataset = {}; this.classList = {contains: () => false};}
  append(...nodes) {this.children.push(...nodes);}
  replaceChildren() {this.children = [];}
  querySelector() {return null;}
}
const mailbox = () => ({accountId: 1, charId: 7, items: {}, mail: [], attachments: [], market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: []});
test('r14e2: pushed mailbox updates rendered list; unread badge consumes summary directly, zero requests', async () => {
  let requests = 0;
  const client = createAuctionClient({fetcher: async () => {requests++; throw Error('unexpected GET');}, storage: {getItem: () => null}});
  const host = new Element('main');
  globalThis.document = {createElement: tag => new Element(tag)};
  try {
    const panel = createMailPanel({host, client});
    const snapshot = mailbox(); snapshot.mail.push({id: '1', sender_name: 'A', title: 'hello', body: 'body', createdAt: 1});
    assert.equal(panel.push(snapshot), true); assert.equal(panel.model.unread, 1);
    assert.equal(host.children[1].children.length, 1, 'one rendered mail row');
    assert.equal(panel.push({...snapshot, charId: 8}), false);
    const shell = readFileSync(new URL('../ops/ro-stack/dashboard/auction-shell.mjs', import.meta.url), 'utf8');
    const game = new Element('section'), badge = new Element('span'), events = [];
    const ctx = {document: {querySelector: s => s === '#game' ? game : badge},
      window: {dispatchEvent: e => events.push(e)}, CustomEvent: class {constructor(type, options) {this.type = type; this.detail = options.detail;}}};
    vm.runInNewContext(shell.slice(shell.indexOf('function applyMailSummary('), shell.indexOf('// TODO(#55)')), ctx);
    vm.runInNewContext('applyMailSummary({count: 2, unread: 1})', ctx);
    assert.equal(badge.textContent, '●'); assert.equal(game.dataset.auctionMailUnread, '1');
    assert.equal(events[0].detail.unread, 1); assert.equal(requests, 0);
  } finally {delete globalThis.document;}
});
