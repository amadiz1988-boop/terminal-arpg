// G8L-211: decorator edge regressions; real bus, original accepted-row identity stays authoritative.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const sources = ['state-delta.js', 'state-delta-commands.js'].map(file =>
  readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'));
function fixture(singleton = false) {
  const context = {setTimeout() {assert.fail('no timer');}, clearTimeout() {}, AbortController};
  context.globalThis = context;
  for (const source of sources) vm.runInNewContext(source, context);
  const bus = singleton ? context.StateDelta.commands : context.StateDelta.createCommandBus();
  const post = (commandId, seq, action = 'hunt', payload = {}) => bus.deliver({command:
    {commandId, charId: 7, seq, action, payload, status: 'QUEUED'}});
  const observe = (closedThrough, cmd = null, extra = {}) => bus.observe(7, 'full',
    {closedThrough, arv: cmd === null ? null : {cmd, st: 'FARM_STARTED', rc: null}, ...extra});
  return {bus, post, observe, context};
}
test('closedThrough edge: a duplicate cannot change a known durable command sequence', () => {
  const f = fixture(); f.post('newer', 102); f.post('newer', 100);
  f.observe(101); assert.equal(f.bus.isTerminal(f.bus.latest('newer')), false);
});
test('closedThrough edge: a duplicate cannot turn an item command into a journey', () => {
  const f = fixture(); f.post('item', 101, 'use_item'); f.post('item', 101);
  f.observe(101, 'item'); assert.equal(f.bus.isTerminal(f.bus.latest('item')), false);
});
test('closedThrough edge: an accepted progress row lacking identity fields keeps the original journey', () => {
  const f = fixture(); f.post('farm', 101, 'world_map_teleport', {intentVersion: 2, kind: 'farm'});
  f.bus.deliver({command: {commandId: 'farm', charId: 7, status: 'ACCEPTED', reasonCode: 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN'}});
  f.observe(101, 'farm'); assert.equal(f.bus.latest('farm').status, 'CONFIRMED');
});
test('closedThrough edge: unsafe, fractional, string and negative command sequences never close', () => {
  const f = fixture();
  for (const [index, seq] of [Number.MAX_SAFE_INTEGER + 1, 100.5, '100', -1, NaN].entries()) f.post(String(index), seq);
  f.observe(Number.MAX_SAFE_INTEGER);
  for (let index = 0; index < 5; index += 1) assert.equal(f.bus.isTerminal(f.bus.latest(String(index))), false);
});
test('closedThrough edge: unsafe and string watermarks never close', () => {
  const f = fixture(); f.post('farm', 101);
  for (const value of [Number.MAX_SAFE_INTEGER + 1, 101.5, '101', -1, NaN]) {
    f.observe(value, 'farm'); assert.equal(f.bus.isTerminal(f.bus.latest('farm')), false);
  }
});
test('closedThrough edge: whitespace destination and string intent version stay excluded', () => {
  const f = fixture(); f.post('blank', 101, 'stop_farm', {intentVersion: 2, nextFarmMap: '  '});
  f.post('version', 101, 'world_map_teleport', {intentVersion: '2', kind: 'farm'});
  f.observe(101, 'blank'); f.observe(101, 'version');
  assert.equal(f.bus.isTerminal(f.bus.latest('blank')), false);
  assert.equal(f.bus.isTerminal(f.bus.latest('version')), false);
});
test('closedThrough edge: the existing singleton and its conflict listener are decorated once', () => {
  const f = fixture(true), bus = f.bus, methods = {...bus}, factory = f.context.StateDelta.createCommandBus;
  const conflicts = []; bus.onConflict(value => conflicts.push(value));
  vm.runInNewContext(sources[1], f.context);
  assert.equal(f.context.StateDelta.commands, bus); assert.equal(f.context.StateDelta.createCommandBus, factory);
  for (const method of ['deliver', 'observe', 'pending', 'stats']) assert.equal(bus[method], methods[method]);
  f.post('farm', 101); f.observe(101, 'farm');
  assert.equal(bus.latest('farm').status, 'CONFIRMED');
  bus.deliver({command: {commandId: 'farm', charId: 7, status: 'REJECTED', reasonCode: 'WORLD_MAP_BUSY'}});
  assert.equal(bus.latest('farm').status, 'CONFIRMED'); assert.equal(conflicts.length, 1);
  assert.equal(bus.stats().conflicts, 1); assert.equal(bus.stats().recent.length, 1);
});
