// G8L-211 review-realign: actual bus/DeltaClient/tracking and extracted app waiter; no DB/runtime.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {readResponseJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = name => readFileSync(new URL(name, dash), 'utf8');
const sources = ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'].map(read);
const app = playerPageSource();
const FARM = {action: 'world_map_teleport', payload: {intentVersion: 2, kind: 'farm'}};
const NEXT = {action: 'stop_farm', payload: {intentVersion: 2, nextFarmMap: 'prt_fild08'}};
const flush = async () => { for (let n = 0; n < 6; n += 1) await new Promise(resolve => setImmediate(resolve)); };
function fixture() {
  const timers = new Map(); let next = 0;
  const c = {AbortController, readResponseJson, setTimeout(fn, ms) {timers.set(++next, {fn, ms}); return next;},
    clearTimeout(id) {timers.delete(id);}};
  c.globalThis = c;
  for (const source of sources) vm.runInNewContext(source, c);
  const bus = c.StateDelta.commands;
  const send = (id, fields = {}) => bus.deliver({command: {commandId: id, charId: 7, status: 'QUEUED', ...fields}});
  const full = (id, closedThrough = 101, cid = 7) => bus.observe(cid, 'full',
    {closedThrough, arv: {cmd: id, st: 'FARM_STARTED', rc: null}});
  return {c, bus, timers, send, full};
}
for (const [name, spec] of [['farm', FARM], ['next', NEXT]]) {
  for (const reasonCode of [null, 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN']) {
    for (const earlyFull of [false, true]) {
      test(`P2-1 ${name}: sparse progress/${reasonCode} -> ${earlyFull ? 'full -> 202' : '202 -> full'}`, () => {
        const f = fixture();
        f.send('journey', {action: spec.action, status: 'ACCEPTED', reasonCode});
        if (earlyFull) f.full('journey');
        f.send('journey', {...spec, seq: 101});
        if (!earlyFull) f.full('journey');
        assert.equal(f.bus.latest('journey').status, 'CONFIRMED', 'late 202 must supply missing safe classification');
        assert.equal(f.bus.latest('journey').action, spec.action);
        assert.equal(f.bus.pending().length, 0);
      });
    }
  }
}
for (const payload of [{intentVersion: 2}, {kind: 'farm'}]) {
  test(`P2-1 partial intent ${JSON.stringify(payload)} fills only its missing fields`, () => {
    const f = fixture(); f.send('partial', {action: FARM.action, payload, status: 'ACCEPTED'});
    f.send('partial', {...FARM, seq: 101}); f.full('partial');
    assert.equal(f.bus.latest('partial').status, 'CONFIRMED');
  });
}
for (const [label, initial, later] of [
  ['known town', {action: FARM.action, payload: {intentVersion: 2, kind: 'town'}}, FARM],
  ['known v1', {action: FARM.action, payload: {intentVersion: 1}}, FARM],
  ['known empty next', {action: NEXT.action, payload: {intentVersion: 2, nextFarmMap: ''}}, NEXT],
  ['different action', {action: 'use_item'}, FARM],
]) {
  test(`P2-1 ${label} cannot be overwritten by a duplicate 202`, () => {
    const f = fixture(); f.send('fixed', {...initial, status: 'ACCEPTED'});
    f.send('fixed', {...later, seq: 101}); f.full('fixed');
    assert.equal(f.bus.isTerminal(f.bus.latest('fixed')), false, 'known classification/action must win');
  });
}
test('P2-1 foreign cid or UUID cannot supply missing intent/sequence', () => {
  for (const later of [{charId: 8}, {commandId: 'different'}]) {
    const f = fixture(); f.send('fixed', {action: FARM.action, status: 'ACCEPTED'});
    f.send('fixed', {...FARM, seq: 101, ...later}); f.full('fixed');
    assert.equal(f.bus.isTerminal(f.bus.latest('fixed')), false);
  }
});
test('P2-1 missing seq cannot be supplied by a duplicate of a different action', () => {
  const f = fixture(); f.send('fixed', {action: 'hunt'});
  f.send('fixed', {action: 'use_item', seq: 101}); f.full('fixed');
  assert.equal(f.bus.isTerminal(f.bus.latest('fixed')), false);
});
function worldFixture() {
  const f = fixture(), {c, bus} = f, requests = [], node = {textContent: ''};
  c.$ = () => node; c.appCommandScope = () => ({isCurrent: () => true});
  c.fetch = async (...args) => {requests.push(args); return {ok: true, status: 200, json: async () => ({player: {}, towns: []})};};
  const start = app.indexOf('const pushedStateWaiters = new Set();');
  const end = app.indexOf('\nfunction showWorldMapArrival(', start);
  assert.ok(start > 0 && end > start);
  const source = app.slice(start, end), transport = "await import('/http-read.mjs?v=g211-w2-fix11')";
  assert.equal(source.split(transport).length, 2, 'only replace the module loader, not waiter logic');
  vm.runInNewContext(`let lastState = {character: {charId: 7}, derived: {map: 'g8l_hub', phase: 'IDLE'}};
    let farmMapAvailabilityData, farmMapAvailabilityLoadedAt;
    ${source.replace(transport, 'await Promise.resolve({readResponseJson: globalThis.readResponseJson})')}
    this.worldWait = waitForWorldMapAuthority;
    this.waiters = pushedStateWaiters;
    this.pushState = fields => {lastState.derived = fields; settlePushedStateWaiters();};`, c);
  const client = c.StateDelta.createDeltaClient({apply(partial) {c.pushState(partial.derived);},
    fullState() {}, reconnect() {assert.fail('no reconnect');}, getState: () => null});
  const frame = (map = 'g8l_hub', phase = 'SUPPLY', id = 'travel') => client.handle('full',
    {cid: 7, epoch: 'reentry', seq: 1, f: {map, phase, closedThrough: 101,
      arv: {cmd: id, st: 'FARM_STARTED', rc: null}}});
  return {...f, requests, node, frame};
}
for (const late of [false, true]) {
  test(`P2-2 ${late ? 'after deadline' : 'before deadline'} historical CONFIRMED ends arrival promise and observers, not current location`, async () => {
    const f = worldFixture(), {c, bus} = f; let outcome = null;
    const stop = new AbortController();
    const promise = c.worldWait(state => state.player.currentMap === 'prt_fild08' && state.player.phase === 'AUTO_FARM',
      30000, {commandId: 'travel', charId: 7}, stop.signal);
    void promise.then(value => {outcome = {value};}, error => {outcome = {error};});
    f.send('travel', {...FARM, seq: 101});
    if (late) {for (const [id, timer] of [...f.timers]) {f.timers.delete(id); timer.fn();} await flush();}
    assert.equal(c.waiters.size, 1);
    f.frame(); await flush();
    assert.equal(bus.latest('travel').status, 'CONFIRMED');
    assert.equal(c.waiters.size, 0, 'historical success must release the outer state observer');
    assert.ok(outcome, 'arrivalPromise must finish, not remain waiting');
    assert.ok(outcome.error, 'historical success is not an arrival');
    assert.match(outcome.error.message, /目前位置/);
    assert.equal(f.timers.size, 0); assert.equal(bus.pending().length, 0);
    assert.equal(f.requests.length, 0, 'no availability read for a historical arrival');
    c.pushState({map: 'prt_fild08', phase: 'AUTO_FARM'}); await flush();
    assert.equal(f.requests.length, 0, 'an unrelated later return cannot revive the old travel');
    stop.abort(); await promise.catch(() => {});
  });
}
test('P2-2 matching current map/phase still arrives once through the normal single availability read', async () => {
  const f = worldFixture();
  const promise = f.c.worldWait(state => state.player.currentMap === 'prt_fild08' && state.player.phase === 'AUTO_FARM',
    30000, {commandId: 'travel', charId: 7});
  f.send('travel', {...FARM, seq: 101}); f.frame('prt_fild08', 'AUTO_FARM');
  const result = await promise;
  assert.equal(result.player.currentMap, 'prt_fild08'); assert.equal(result.player.phase, 'AUTO_FARM');
  assert.equal(f.requests.length, 1); assert.equal(f.c.waiters.size, 0); assert.equal(f.timers.size, 0);
});
test('P2-2 current position arriving before any command result releases the command observer', async () => {
  const f = worldFixture();
  const promise = f.c.worldWait(state => state.player.currentMap === 'prt_fild08',
    30000, {commandId: 'route', charId: 7});
  assert.equal(f.timers.size, 1);
  f.c.pushState({map: 'prt_fild08', phase: 'AUTO_FARM'});
  await promise;
  assert.equal(f.c.waiters.size, 0); assert.equal(f.timers.size, 0);
  assert.equal(f.requests.length, 1);
});
test('P2-2 an already confirmed command with no current arrival cannot leave a new observer', async () => {
  const f = worldFixture(); f.send('travel', {...FARM, seq: 101}); f.frame();
  let outcome = null;
  const stop = new AbortController();
  const promise = f.c.worldWait(() => false, 30000, f.bus.latest('travel'), stop.signal);
  void promise.catch(error => {outcome = error;}); await flush();
  assert.equal(f.c.waiters.size, 0); assert.ok(outcome); assert.equal(f.requests.length, 0);
  stop.abort(); await promise.catch(() => {});
});
test('P2-2 a normal route CONFIRMED without a closure watermark still awaits current arrival', async () => {
  const f = worldFixture(), stop = new AbortController(); let outcome = null;
  const promise = f.c.worldWait(state => state.player.currentMap === 'prt_fild08',
    30000, {commandId: 'route', charId: 7}, stop.signal);
  void promise.then(value => {outcome = value;}, error => {outcome = error;});
  f.send('route', {status: 'CONFIRMED', action: FARM.action, stage: 'travel'}); await flush();
  assert.equal(outcome, null, 'a route receipt is not a final arrival');
  assert.equal(f.c.waiters.size, 1);
  f.c.pushState({map: 'prt_fild08', phase: 'AUTO_FARM'}); await flush();
  assert.equal((await promise).player.currentMap, 'prt_fild08'); assert.equal(f.requests.length, 1);
  stop.abort();
});
for (const boundary of ['character', 'writer']) {
  test(`P2-3 C8 ignores an in-flight response after ${boundary} changes`, async () => {
    const f = fixture(); let cid = 7, token = 1, finish;
    f.c.stateWriter = {token: () => token, isCurrent: () => true};
    f.send('read', {action: 'hunt', seq: 101});
    const replay = f.c.StateDelta.createCommandReplay({bus: f.bus, charId: () => cid,
      read: () => new Promise(resolve => {finish = resolve;})});
    replay.opened(); assert.equal(replay.full({epoch: 'a'}), 1);
    if (boundary === 'character') cid = 8; else token += 1;
    finish({commandId: 'read', charId: 7, status: 'CONFIRMED'}); await flush();
    assert.equal(f.bus.latest('read').status, 'QUEUED', 'stale C8 response must not deliver');
    replay.closed();
  });
  test(`P2-3 C8 cancels Retry-After across ${boundary} changes`, async () => {
    const f = fixture(); let cid = 7, token = 1, calls = 0;
    f.c.stateWriter = {token: () => token, isCurrent: () => true};
    f.send('retry', {action: 'hunt', seq: 101});
    const replay = f.c.StateDelta.createCommandReplay({bus: f.bus, charId: () => cid,
      setTimer: f.c.setTimeout, clearTimer: f.c.clearTimeout,
      read: async () => {calls += 1; throw Object.assign(new Error('busy'), {status: 503, retryAfterMs: 2000});}});
    replay.opened(); replay.full({epoch: 'a'}); await flush();
    assert.equal(f.timers.size, 1);
    if (boundary === 'character') cid = 8; else token += 1;
    for (const [id, timer] of [...f.timers]) {f.timers.delete(id); timer.fn();}
    await flush(); assert.equal(calls, 1); replay.closed(); assert.equal(f.timers.size, 0);
  });
}
test('P2-3 a current-character 503 retry keeps its slot despite eight foreign pending commands', async () => {
  const f = fixture(); let calls = 0;
  await retained(f, 'current-b', 8);
  for (let i = 0; i < 8; i += 1) await retained(f, `old-a-${i}`, 7);
  const replay = f.c.StateDelta.createCommandReplay({bus: f.bus, charId: () => 8,
    setTimer: f.c.setTimeout, clearTimer: f.c.clearTimeout,
    read: async (cid, commandId) => {
      assert.equal(cid, 8); assert.equal(commandId, 'current-b'); calls += 1;
      if (calls === 1) throw Object.assign(new Error('busy'), {status: 503, retryAfterMs: 2000});
      return {commandId, charId: cid, status: 'CONFIRMED'};
    }});
  replay.opened(); replay.full({epoch: 'b'}); await flush();
  assert.equal(f.timers.size, 1);
  for (const [id, timer] of [...f.timers]) {f.timers.delete(id); timer.fn();}
  // W-HUNT-a: a read-back hunt CONFIRMED is the route receipt (progress); the full's closedThrough closes it.
  await flush(); assert.equal(calls, 2); assert.equal(f.bus.latest('current-b').status, 'ACCEPTED');
  assert.equal(f.bus.latest('current-b').routed, true);
  replay.closed();
});
async function retained(f, id, charId) {
  f.send(id, {action: 'hunt', seq: 101, charId});
  const stop = new AbortController(), wait = f.bus.wait(id, {charId, timeoutMs: null, signal: stop.signal});
  stop.abort(); assert.equal(await wait, null);
}
function evictSeen(f) {
  for (let i = 0; i < 70; i += 1) f.send(`item-${i}`, {action: 'use_item', status: 'CONFIRMED', charId: 8});
}
test('P2-3 retained identity supplies charOf after watcher cancellation and seen eviction', async () => {
  const f = fixture(); await retained(f, 'old-a', 7); evictSeen(f);
  assert.equal(f.bus.latest('old-a'), null);
  assert.ok(f.bus.pending().includes('old-a'));
  assert.equal(f.bus.charOf('old-a'), 7, 'retained cid must outlive the seen cache');
});
test('P2-3 other-character UUIDs do not consume any of the eight C8 slots; returning to A reads A only', async () => {
  const f = fixture(), reads = []; let cid = 8;
  await retained(f, 'current-b', 8);
  for (let i = 0; i < 8; i += 1) await retained(f, `old-a-${i}`, 7);
  evictSeen(f);
  const replay = f.c.StateDelta.createCommandReplay({bus: f.bus, charId: () => cid,
    read: async (charId, commandId) => {reads.push([charId, commandId]); return {commandId, charId, status: 'CONFIRMED'};}});
  replay.opened(); assert.equal(replay.full({epoch: 'b'}), 1, 'filter by cid BEFORE the cap'); await flush();
  assert.deepEqual(reads, [[8, 'current-b']]); assert.equal(f.bus.charOf('old-a-0'), 7);
  cid = 7; replay.opened(); assert.equal(replay.full({epoch: 'a'}), 8); await flush();
  assert.equal(reads.length, 9); assert.ok(reads.slice(1).every(([charId, id]) => charId === 7 && id.startsWith('old-a-')));
  assert.equal(f.bus.pending().length, 0); replay.closed();
});
test('P2-3 watched non-journey commands remain eligible after character filtering before cap', async () => {
  const f = fixture(), stop = new AbortController(), reads = [];
  // The bus ranks watched ids by Date.now(), and the vm context has no Date of its own, so it uses this one.
  // Registered before the eight foreign commands and strictly older than all of them: a mutant that caps before
  // filtering keeps only those eight and drops this one, whichever millisecond the loop happens to cross.
  const RealDate = Date;
  let tick = RealDate.now();
  f.c.Date = class extends RealDate { static now() { return tick; } };
  const waits = [];
  waits.push(f.bus.wait('watched-8', {charId: 8, timeoutMs: null, signal: stop.signal}));
  for (let n = 0; n < 8; n += 1) {
    tick += 1;
    waits.push(f.bus.wait(`foreign-${n}`, {charId: 7, timeoutMs: null, signal: stop.signal}));
  }
  const replay = f.c.StateDelta.createCommandReplay({bus: f.bus, charId: () => 8,
    read: async (cid, commandId) => {reads.push([cid, commandId]); return null;}});
  replay.opened(); assert.equal(replay.full({epoch: 'b'}), 1); await flush();
  assert.deepEqual(reads, [[8, 'watched-8']]);
  stop.abort(); replay.closed(); await Promise.all(waits);
});
