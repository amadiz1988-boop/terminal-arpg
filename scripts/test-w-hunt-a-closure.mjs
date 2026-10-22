// G8L-211 W-HUNT-a: a go-farm command answers twice (P-ASYNC-5 §2.3, §13; W-RESULT-a closedThrough).
// Native's CONFIRMED route receipt (START/TRAVEL/SUPPLY, NEXT_DESTINATION_SET) only says "accepted and routed": it is progress.
// Only the PHASE closedThrough watermark (+ exact arv) closes the wait. NEXT_DESTINATION_UNCHANGED never enters the watermark
// (Native keeps the journey's command), so that receipt is the answer. Real browser CommandBus + DeltaClient, no runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const sources = ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'].map(file =>
  readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'));
const CID = 7, EPOCH = 'native-boot-a';
const HUNT = { action: 'hunt', payload: { intentVersion: 2 } };
const FARM = { action: 'world_map_teleport', payload: { intentVersion: 2, kind: 'farm' } };
const V1 = { action: 'world_map_teleport', payload: { kind: 'farm' } };
const TOWN = { action: 'world_map_teleport', payload: { intentVersion: 2, kind: 'town' } };
const id = number => `123e4567-e89b-42d3-a456-${String(number).padStart(12, '0')}`;

function fixture() {
  const context = { setTimeout: () => { throw new Error('timer'); }, setInterval: () => { throw new Error('interval'); }, clearTimeout() {},
    fetch: () => { throw new Error('http'); }, AbortController };
  context.globalThis = context;
  for (const source of sources) vm.runInNewContext(source, context);
  const api = context.StateDelta, bus = api.createCommandBus({ setTimer: context.setTimeout, clearTimer: context.clearTimeout });
  api.commands = bus;
  let state = null, frameSeq = 0;
  const client = api.createDeltaClient({ apply(partial) { state = { ...state, ...partial }; }, fullState() {}, reconnect() {}, getState: () => state });
  const full = (fields = {}) => client.handle('full', { cid: CID, epoch: EPOCH, seq: ++frameSeq, f: { phase: 'IDLE', mode: 'STANDBY', resident: true, ...fields } });
  const delta = fields => client.handle('delta', { cid: CID, epoch: EPOCH, seq: ++frameSeq, f: fields });
  const post = (number, seq, spec) => bus.deliver({ command: { commandId: id(number), charId: CID, ...spec, status: 'QUEUED', reasonCode: null, seq } });
  const push = (number, spec, status, reasonCode = null, extra = {}) =>
    bus.deliver({ command: { commandId: id(number), charId: CID, ...spec, status, reasonCode, ...extra } });
  const latest = number => bus.latest(id(number));
  return { bus, full, delta, post, push, latest, terminal: number => bus.isTerminal(latest(number)) };
}

for (const [name, spec] of [['hunt', HUNT], ['v2 farm', FARM]]) {
  test(`${name}: the CONFIRMED route receipt is progress (routed, receipt and stage kept); closedThrough + arv closes`, () => {
    const f = fixture();
    f.full({ closedThrough: 99 });
    f.post(1, 100, spec);
    f.push(1, spec, 'CONFIRMED', null, { seq: 100, receipt: { route: 'TRAVEL', map: 'pay_fild01' }, stage: 'travel' });
    assert.equal(f.terminal(1), false, 'routed, not finished: farming has not started yet');
    assert.equal(f.latest(1).status, 'ACCEPTED');
    assert.equal(f.latest(1).routed, true);
    assert.equal(f.latest(1).receipt.route, 'TRAVEL');
    assert.equal(f.latest(1).stage, 'travel');
    f.delta({ closedThrough: 100, arv: { cmd: id(1), st: 'FARM_STARTED', rc: null } });
    assert.equal(f.terminal(1), true);
    assert.equal(f.bus.outcome(f.latest(1)), 'CONFIRMED');
    assert.equal(f.latest(1).routed, undefined, 'the final row is the arv answer, not the routed progress');
  });

  test(`${name}: FARM_BLOCKED under closedThrough closes REJECTED with Native's reason (I-75: the wait ends)`, () => {
    const f = fixture();
    f.full({ closedThrough: 99 });
    f.post(1, 100, spec);
    f.push(1, spec, 'CONFIRMED', null, { seq: 100, receipt: { route: 'SUPPLY' } });
    f.delta({ closedThrough: 100, arv: { cmd: id(1), st: 'FARM_BLOCKED', rc: 'INVENTORY_FULL_NO_STORAGE' } });
    assert.equal(f.terminal(1), true);
    assert.equal(f.bus.outcome(f.latest(1)), 'REJECTED');
    assert.equal(f.latest(1).reasonCode, 'INVENTORY_FULL_NO_STORAGE');
  });

  test(`${name}: closedThrough first, receipt later: the closed result is not rewritten`, () => {
    const f = fixture();
    f.full({ closedThrough: 99 });
    f.post(1, 100, spec);
    f.delta({ closedThrough: 100, arv: { cmd: id(1), st: 'FARM_STARTED', rc: null } });
    f.push(1, spec, 'CONFIRMED', null, { seq: 100, receipt: { route: 'START' } });
    assert.equal(f.terminal(1), true);
    assert.equal(f.bus.outcome(f.latest(1)), 'CONFIRMED');
    assert.notEqual(f.latest(1).status, 'ACCEPTED');
  });
}

test('NEXT_DESTINATION_SET is routed progress; NEXT_DESTINATION_UNCHANGED is the final answer (never in the watermark)', () => {
  const f = fixture();
  f.full({ closedThrough: 99 });
  f.post(1, 100, FARM); f.post(2, 101, FARM);
  f.push(1, FARM, 'CONFIRMED', 'NEXT_DESTINATION_SET', { seq: 100, receipt: { nextMap: 'pay_fild01' } });
  assert.equal(f.terminal(1), false);
  assert.equal(f.latest(1).routeReason, 'NEXT_DESTINATION_SET');
  f.push(2, FARM, 'CONFIRMED', 'NEXT_DESTINATION_UNCHANGED', { seq: 101 });
  assert.equal(f.terminal(2), true);
  assert.equal(f.latest(2).reasonCode, 'NEXT_DESTINATION_UNCHANGED');
});

test('REJECTED at admission closes at once; v1 and town keep the plain CONFIRMED close', () => {
  const f = fixture();
  f.full({ closedThrough: 99 });
  f.post(1, 100, HUNT);
  f.push(1, HUNT, 'REJECTED', 'FARM_ALREADY_ACTIVE', { seq: 100 });
  assert.equal(f.terminal(1), true);
  assert.equal(f.latest(1).reasonCode, 'FARM_ALREADY_ACTIVE');
  for (const [number, spec] of [[2, V1], [3, TOWN]]) {
    f.post(number, 100 + number, spec);
    f.push(number, spec, 'CONFIRMED', null, { seq: 100 + number });
    assert.equal(f.terminal(number), true, spec.payload.kind);
    assert.equal(f.latest(number).routed, undefined);
  }
});

test('a newer press supersedes: the routed older one closes FARM_ARRIVAL_SUPERSEDED when the watermark passes it', () => {
  const f = fixture();
  f.full({ closedThrough: 99 });
  f.post(1, 100, HUNT); f.post(2, 101, FARM);
  f.push(1, HUNT, 'CONFIRMED', null, { seq: 100, receipt: { route: 'TRAVEL' } });
  f.push(2, FARM, 'CONFIRMED', null, { seq: 101, receipt: { route: 'TRAVEL' } });
  f.delta({ closedThrough: 101, arv: { cmd: id(2), st: 'FARM_STARTED', rc: null } });
  assert.equal(f.latest(1).reasonCode, 'FARM_ARRIVAL_SUPERSEDED');
  assert.equal(f.bus.outcome(f.latest(2)), 'CONFIRMED');
});
