// G8L-211 W-RESULT-a: real browser CommandBus + DeltaClient, no runtime/DB/HTTP.
// Authority: DECISIONS.md 581-590,605-608; Native 56a1c3622c721e17dde55dfaec54d5d9bd30ee7a:
// persistent_agent_notify_glue.inc:64-71; persistent_agent.cpp:935-938,1022-1026,
// 14153-14181 (world_map_teleport v2 farm),15850-15865 (stop_farm v2 nextFarmMap).
// Native keeps only its last arv; these fixtures never fabricate a result history/queue.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const sources = ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'].map(file =>
  readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'));
const CID = 7, OTHER = 8, EPOCH = 'native-boot-a';
const HUNT = {action: 'hunt', payload: {}};
// The Web exposes only the safe intent subset, NOT the full Native command payload.
const FARM = {action: 'world_map_teleport', payload: {intentVersion: 2, kind: 'farm'}};
const NEXT = {action: 'stop_farm', payload: {intentVersion: 2, nextFarmMap: 'prt_fild08'}};
const id = number => `123e4567-e89b-42d3-a456-${String(number).padStart(12, '0')}`;
const arv = (number, st = 'FARM_STARTED', rc = null, closedThrough = 101, extra = {}) =>
  ({cmd: number === null ? null : id(number), st, rc, closedThrough, ...extra});

function fixture(options = {}) {
  const calls = {http: 0, timer: 0, interval: 0, reconnect: 0};
  const forbidden = kind => () => { calls[kind] += 1; throw new Error(`unexpected ${kind}`); };
  const context = {setTimeout: forbidden('timer'), setInterval: forbidden('interval'), clearTimeout() {},
    fetch: forbidden('http'), XMLHttpRequest: forbidden('http'), EventSource: forbidden('http'), AbortController};
  context.globalThis = context;
  for (const source of sources) vm.runInNewContext(source, context);
  const api = context.StateDelta, bus = api.createCommandBus({setTimer: context.setTimeout, clearTimer: context.clearTimeout, ...options});
  api.commands = bus;
  let state = null;
  const client = api.createDeltaClient({apply(partial) { state = {...state, ...partial}; }, fullState() {},
    reconnect() { calls.reconnect += 1; }, getState: () => state});
  let frameSeq = 0;
  const full = (fields = {}, options = {}) => client.handle('full', {cid: CID, epoch: EPOCH, seq: ++frameSeq,
    f: {phase: 'IDLE', mode: 'STANDBY', resident: true, ...fields}, ...options});
  const delta = (fields, options = {}) => client.handle('delta', {cid: CID, epoch: EPOCH, seq: ++frameSeq, f: fields, ...options});
  // Existing deliver() is also the Web 202 entry, not a new API. seq is command_seq, NOT resultingRevision or SSE seq.
  const post = (number, seq, spec = HUNT, extra = {}) => {
    const command = {commandId: id(number), charId: CID, ...spec, status: 'QUEUED', reasonCode: null, ...extra};
    if (seq !== undefined) command.seq = seq;
    bus.deliver({command});
    return command;
  };
  const latest = number => bus.latest(id(number));
  const terminal = number => bus.isTerminal(latest(number));
  const reloadCommands = () => vm.runInNewContext(sources.at(-1), context);
  return {api, bus, client, calls, full, delta, post, latest, terminal, reloadCommands};
}

function closed(f, number, outcome, reason) {
  assert.equal(f.terminal(number), true, `command ${number} must close from accepted Native PHASE`);
  assert.equal(f.bus.outcome(f.latest(number)), outcome);
  if (reason !== undefined) assert.equal(f.latest(number).reasonCode, reason);
}
function open(f, number) { assert.equal(f.terminal(number), false, `command ${number} must remain pending`); }

for (const [name, spec] of [['hunt', HUNT], ['v2 farm', FARM], ['next destination', NEXT]]) {
  test(`closedThrough: ${name}: <= boundary closes, next seq stays open; exact arv wins over superseded fallback`, () => {
    const f = fixture();
    f.post(1, 100, spec); f.post(2, 101, spec); f.post(3, 102, spec);
    assert.equal(f.full({closedThrough: 101, arv: arv(2)}), 'full');
    closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
    closed(f, 2, 'CONFIRMED'); open(f, 3);
  });
}

test('closedThrough: only pending.seq participates, never resultingRevision or SSE seq', () => {
  const f = fixture();
  f.post(1, 100, HUNT, {resultingRevision: 999999});
  f.post(2, 102, HUNT, {resultingRevision: 1});
  f.full({rev: 9999999, closedThrough: 101, arv: null}, {seq: 9000});
  closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED'); open(f, 2);
});

test('closedThrough: missing/zero/null pending seq is unknown, not zero; no revision fallback', () => {
  const f = fixture();
  for (const [number, seq] of [[1, undefined], [2, 0], [3, null]]) f.post(number, seq, HUNT, {resultingRevision: 1});
  f.full({closedThrough: 999999, arv: null, rev: 999999});
  for (const number of [1, 2, 3]) open(f, number);
});

test('closedThrough: null/absent Native watermark never closes pending', () => {
  const f = fixture(); f.post(1, 100);
  f.full({closedThrough: null, arv: null}); open(f, 1);
  f.delta({phase: 'AUTO_FARM', rev: 999999}); open(f, 1);
});

const EXCLUDED = [
  ['item', {action: 'use_item', payload: {}}],
  ['stat', {action: 'allocate_stat_point', payload: {}}],
  ['plain stop', {action: 'stop_farm', payload: {}}],
  ['v1 nextFarmMap', {action: 'stop_farm', payload: {intentVersion: 1, nextFarmMap: 'prt_fild08'}}],
  ['town', {action: 'world_map_teleport', payload: {intentVersion: 2, kind: 'town'}}],
  ['v1 farm', {action: 'world_map_teleport', payload: {intentVersion: 1, kind: 'farm'}}],
  ['no world intent', {action: 'world_map_teleport', payload: {}}],
  ['legacy start_farm', {action: 'start_farm', payload: {}}],
];
for (const [name, spec] of EXCLUDED) {
  test(`closedThrough: ${name} is outside the three Native journey classes, even with matching cmd`, () => {
    const f = fixture(); f.post(1, 100, spec);
    f.full({closedThrough: 101, arv: arv(1)}); open(f, 1);
  });
}

for (const [st, rc, outcome] of [
  ['FARM_STARTED', null, 'CONFIRMED'],
  ['FARM_BLOCKED', 'WORLD_MAP_BUSY', 'REJECTED'],
  ['STANDBY', 'SERVER_RESTARTED', 'REJECTED'],
]) {
  test(`closedThrough: exact cmd receives the last ${st}/${rc}, older cmd receives only superseded`, () => {
    const f = fixture(); f.post(1, 100); f.post(2, 101);
    f.full({closedThrough: 101, arv: arv(2, st, rc)});
    closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
    closed(f, 2, outcome, rc);
  });
}

test('closedThrough: arv cmd:null is a system result, never attached to a player pending', () => {
  const f = fixture(); f.post(1, 100);
  f.full({closedThrough: 101, arv: arv(null, 'STANDBY', 'SERVER_RESTARTED')});
  closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
});

test('closedThrough: nested arv.closedThrough is honored when PHASE watermark is absent', () => {
  const f = fixture(); f.post(1, 100); f.post(2, 101);
  f.full({arv: arv(2, 'FARM_STARTED', null, 101, {stage: 'travel'})});
  closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED'); closed(f, 2, 'CONFIRMED');
});

test('closedThrough: superseded fallback is player prose, not a raw reason code', () => {
  const f = fixture(); f.post(1, 100); f.full({closedThrough: 101, arv: arv(2)});
  closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
  const text = f.api.automationReasonText(f.latest(1).reasonCode);
  assert.match(text, /已被取代/);
  assert.doesNotMatch(text, /FARM_ARRIVAL_SUPERSEDED/);
});

test('closedThrough: watermark and final arv arrive before Web202, then seq arrives and closes without another frame', () => {
  const f = fixture();
  f.full({closedThrough: 101, arv: arv(2, 'FARM_BLOCKED', 'WORLD_MAP_BUSY')});
  f.post(1, 100); f.post(2, 101); f.post(3, 102);
  closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
  closed(f, 2, 'REJECTED', 'WORLD_MAP_BUSY'); open(f, 3);
});

test('closedThrough: a duplicate QUEUED row gaining Web202 seq is not discarded before reconciliation', () => {
  const f = fixture(); f.post(1, undefined);
  f.full({closedThrough: 101, arv: arv(1)}); open(f, 1);
  f.post(1, 101); closed(f, 1, 'CONFIRMED');
});

test('closedThrough: accepted delta uses the same real client path as full', () => {
  const f = fixture(); f.full({closedThrough: null, arv: null}); f.post(1, 101);
  assert.equal(f.delta({closedThrough: 101, arv: arv(1)}), 'applied'); closed(f, 1, 'CONFIRMED');
});

test('closedThrough: duplicate/stale full and delta cannot supply an unaccepted watermark', () => {
  const f = fixture(); f.full({}, {seq: 10}); f.post(1, 101);
  assert.equal(f.client.handle('delta', {cid: CID, epoch: EPOCH, seq: 10, f: {closedThrough: 101, arv: arv(1)}}), 'dup');
  open(f, 1);
  assert.equal(f.client.handle('full', {cid: CID, epoch: EPOCH, seq: 9, f: {closedThrough: 101, arv: arv(1)}}), 'dup');
  open(f, 1);
  assert.equal(f.client.handle('delta', {cid: CID, epoch: EPOCH, seq: 11, f: {closedThrough: 101, arv: arv(1)}}), 'applied');
  closed(f, 1, 'CONFIRMED');
});

test('closedThrough: a gap delta cannot close; the next authoritative full can', () => {
  const f = fixture(); f.full({}, {seq: 10}); f.post(1, 101);
  assert.equal(f.client.handle('delta', {cid: CID, epoch: EPOCH, seq: 12, f: {closedThrough: 101, arv: arv(1)}}), 'gap');
  open(f, 1); assert.equal(f.calls.reconnect, 1);
  f.full({closedThrough: 101, arv: arv(1)}, {seq: 12}); closed(f, 1, 'CONFIRMED');
});

test('closedThrough: foreign-character delta/full never closes this character; switching back does', () => {
  const f = fixture(); f.full(); f.post(1, 101);
  assert.equal(f.delta({closedThrough: 101, arv: arv(1)}, {cid: OTHER}), 'ignored'); open(f, 1);
  f.full({closedThrough: 101, arv: arv(1)}, {cid: OTHER}); open(f, 1);
  f.full({closedThrough: 101, arv: arv(1)}); closed(f, 1, 'CONFIRMED');
});

test('closedThrough: gone and a non-release delta after gone do not observe arbitrary result fields', () => {
  const f = fixture(); f.full({}, {seq: 10}); f.post(1, 101);
  assert.equal(f.client.handle('gone', {cid: CID, epoch: EPOCH, seq: 11, f: {closedThrough: 101, arv: arv(1)}}), 'gone');
  open(f, 1);
  assert.equal(f.client.handle('delta', {cid: CID, epoch: EPOCH, seq: 12, f: {closedThrough: 101, arv: arv(1)}}), 'wait');
  open(f, 1);
  f.full({closedThrough: 101, arv: arv(1)}, {seq: 13}); closed(f, 1, 'CONFIRMED');
});

test('closedThrough: wrong epoch delta cannot close before a new full establishes the epoch', () => {
  const f = fixture(); f.full({}, {seq: 10}); f.post(1, 101);
  assert.equal(f.client.handle('delta', {cid: CID, epoch: 'native-boot-b', seq: 11, f: {closedThrough: 101, arv: arv(1)}}), 'epoch');
  open(f, 1);
  assert.equal(f.client.handle('delta', {cid: CID, epoch: 'native-boot-b', seq: 12, f: {closedThrough: 101, arv: arv(1)}}), 'wait');
  open(f, 1);
  f.full({closedThrough: 101, arv: arv(1)}, {epoch: 'native-boot-b', seq: 1}); closed(f, 1, 'CONFIRMED');
});

test('closedThrough: per-character greatest watermark survives null/lower full and an epoch change', () => {
  const f = fixture(); f.full({closedThrough: 101, arv: null});
  f.full({closedThrough: null, arv: null}, {epoch: 'native-boot-b', seq: 1});
  f.post(1, 100); closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
  f.full({closedThrough: 90, arv: null}, {epoch: 'native-boot-b', seq: 2});
  f.post(2, 101); closed(f, 2, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED');
  f.post(3, 102); open(f, 3);
});

test('closedThrough: duplicate and late contrary results preserve K1 first-terminal ordering', () => {
  const f = fixture(); f.post(1, 101);
  f.full({closedThrough: 101, arv: arv(1, 'FARM_BLOCKED', 'WORLD_MAP_BUSY')});
  closed(f, 1, 'REJECTED', 'WORLD_MAP_BUSY');
  const first = JSON.stringify(f.latest(1));
  f.delta({closedThrough: 101, arv: arv(1, 'FARM_BLOCKED', 'WORLD_MAP_BUSY')});
  f.delta({closedThrough: 101, arv: arv(1)});
  f.post(1, 101);
  assert.equal(JSON.stringify(f.latest(1)), first);
  // W-HUNT-a: a late hunt CONFIRMED is Native's route receipt (progress, P-ASYNC-5 §2.3), not a contrary terminal: dropped quietly.
  assert.equal(f.bus.deliver({command: {...f.latest(1), status: 'CONFIRMED', reasonCode: null}}), false);
  assert.equal(f.bus.stats().conflicts, 0);
  assert.equal(f.bus.deliver({command: {...f.latest(1), status: 'REJECTED', reasonCode: 'FARM_ALREADY_ACTIVE'}}), false);
  assert.ok(f.bus.stats().conflicts >= 1, 'a conflicting terminal is still reported by K1');
  assert.equal(JSON.stringify(f.latest(1)), first);
});

test('closedThrough: a pre-existing pushed terminal remains first, not replaced by a later PHASE', () => {
  const f = fixture(); f.post(1, 101);
  f.bus.deliver({command: {...f.latest(1), status: 'REJECTED', reasonCode: 'LEVEL_TOO_LOW'}});
  f.full({closedThrough: 101, arv: arv(1)});
  closed(f, 1, 'REJECTED', 'LEVEL_TOO_LOW');
});

test('closedThrough: cancelling a waiter leaves the in-flight identity re-observable until Native closes it', async () => {
  const f = fixture(); f.post(1, 101); const scope = new AbortController();
  const oldWait = f.bus.wait(id(1), {charId: CID, timeoutMs: null, signal: scope.signal});
  scope.abort(); assert.equal(await oldWait, null);
  assert.ok(f.bus.pending().includes(id(1)), 'waiter lifetime must not own the in-flight command');
  f.full({closedThrough: 101, arv: arv(1, 'FARM_BLOCKED', 'WORLD_MAP_BUSY')});
  const nextScope = new AbortController();
  const again = f.bus.wait(id(1), {charId: CID, timeoutMs: null, signal: nextScope.signal});
  nextScope.abort();
  const result = await again;
  assert.equal(result?.reasonCode, 'WORLD_MAP_BUSY');
  assert.equal(result?.status, 'REJECTED');
});

test('closedThrough: processing/late202 requires no HTTP or new timer/interval', () => {
  const f = fixture(); f.full({closedThrough: 101, arv: arv(1)}); f.post(1, 101);
  closed(f, 1, 'CONFIRMED');
  assert.deepEqual(f.calls, {http: 0, timer: 0, interval: 0, reconnect: 0});
});

test('closedThrough: installing commands twice is idempotent for factory, singleton and each bus method', () => {
  const f = fixture(), factory = f.api.createCommandBus;
  const methods = {deliver: f.bus.deliver, observe: f.bus.observe, pending: f.bus.pending};
  f.reloadCommands(); f.reloadCommands();
  assert.equal(f.api.createCommandBus, factory, 'must not stack factory wrappers');
  assert.equal(f.api.commands, f.bus, 'must not replace the singleton or its observers');
  for (const [method, original] of Object.entries(methods)) assert.equal(f.bus[method], original, `${method} must not be wrapped again`);
  f.post(1, 101); f.full({closedThrough: 101, arv: arv(1)}); closed(f, 1, 'CONFIRMED');
  const fresh = f.api.createCommandBus({setTimer() { assert.fail('no timer'); }, clearTimer() {}});
  fresh.deliver({command: {commandId: id(2), charId: CID, ...HUNT, seq: 102, status: 'QUEUED'}});
  fresh.observe(CID, 'full', {closedThrough: 102, arv: arv(2, 'FARM_STARTED', null, 102)});
  assert.equal(fresh.latest(id(2))?.status, 'CONFIRMED', 'new buses also install exactly once');
});

test('closedThrough: observers receive a single terminal through original deliver, never a second side channel', async () => {
  const f = fixture(); f.post(1, 101); const updates = [], scope = new AbortController();
  const watch = f.bus.wait(id(1), {charId: CID, timeoutMs: null, signal: scope.signal,
    until: () => false, onUpdate: row => updates.push({status: row.status, reasonCode: row.reasonCode})});
  f.full({closedThrough: 101, arv: arv(1)});
  f.delta({closedThrough: 101, arv: arv(1)});
  f.post(1, 101);
  scope.abort(); await watch;
  assert.deepEqual(updates.filter(row => row.status === 'CONFIRMED' || row.status === 'REJECTED'),
    [{status: 'CONFIRMED', reasonCode: null}]);
  closed(f, 1, 'CONFIRMED');
});

test('closedThrough: bounded in-flight metadata keeps newest, drops oldest and increments observable lost', () => {
  const f = fixture({keep: 2});
  assert.equal(f.bus.stats().lost, 0, 'loss starts at zero, not absent');
  f.post(1, 100); f.post(2, 101); f.post(3, 102);
  assert.deepEqual(Array.from(f.bus.pending(99)), [id(3), id(2)], 'in-flight capacity uses keep, newest first');
  assert.equal(f.bus.stats().lost, 1, 'eviction must never be silent');
  f.post(4, 103);
  assert.deepEqual(Array.from(f.bus.pending(99)), [id(4), id(3)]);
  assert.equal(f.bus.stats().lost, 2, 'loss is a cumulative observable count');
  f.full({closedThrough: 103, arv: arv(4, 'FARM_STARTED', null, 103)});
  closed(f, 3, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED'); closed(f, 4, 'CONFIRMED');
  assert.equal(f.bus.stats().lost, 2, 'normal terminal cleanup is not an eviction');
  assert.equal(f.bus.pending(99).length, 0);
});

test('closedThrough: per-character watermark/last-arv cache is bounded and its eviction is observable', () => {
  const f = fixture({keep: 2});
  f.full({closedThrough: 101, arv: arv(1)}, {cid: 7});
  f.full({closedThrough: 201, arv: arv(2, 'FARM_STARTED', null, 201)}, {cid: 8});
  f.full({closedThrough: 301, arv: arv(3, 'FARM_STARTED', null, 301)}, {cid: 9});
  assert.equal(f.bus.stats().lost, 1, 'the third character evicts the oldest cached character with loss evidence');
  f.post(1, 101, HUNT, {charId: 7}); open(f, 1);
  f.post(3, 301, HUNT, {charId: 9}); closed(f, 3, 'CONFIRMED');
  assert.equal(f.bus.stats().lost, 1, 'using retained state and an ordinary terminal do not report another loss');
});

test('closedThrough: last arv overwrites the prior one; a delayed202 never replays a cached result history', () => {
  const f = fixture();
  f.full({closedThrough: 101, arv: arv(1, 'FARM_BLOCKED', 'WORLD_MAP_BUSY')});
  f.delta({closedThrough: 102, arv: arv(2, 'FARM_STARTED', null, 102)});
  f.post(1, 101); f.post(2, 102);
  closed(f, 1, 'REJECTED', 'FARM_ARRIVAL_SUPERSEDED'); closed(f, 2, 'CONFIRMED');
  assert.equal(f.bus.stats().lost, 0, 'overwriting a last-value field is not a dropped result queue');
});
