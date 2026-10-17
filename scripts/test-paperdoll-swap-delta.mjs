// G8L-211 W-LOOK W9 (DESIGN g211-costume-paperdoll v5 §3.4, §6.2): lk goes through the W6 field table
// (state-apply.js NATIVE_FIELDS.lk -> character.look -> paperdoll), so one swap delta (two bag slots + equip + lk)
// repaints the doll exactly once. Real state-delta.js project(), real app.js mergeDashboardState, real state-apply.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { appSlice, read } from './lib/look-fixtures.mjs';

function load() {
  const ctx = vm.createContext({ console: { log() {}, warn() {}, error() {} }, structuredClone, setTimeout: () => 0, clearTimeout() {} });
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), ctx);
  vm.runInContext(read('ops/ro-stack/dashboard/state-apply.js'), ctx);
  vm.runInContext(`const mapNames = {};\n${appSlice('const characterBaseStatKeys', 'function characterCommandMeta(')}\n` +
    'globalThis.mergeDashboardState = mergeDashboardState;', ctx);
  return ctx;
}
const ctx = load();
const { StateApply, StateDelta } = ctx;
const slot = (i, id, n, extra = {}) => ({ i, id, n, eq: 0, ...extra });

function start(lk = [2234, 0, 0, 0]) {
  const body = { account: { id: 1 }, character: { charId: 7, name: 'T', classId: 4, sex: 'F', hair: 1, hairColor: 0 }, derived: {},
    inventory: [], equipment: [] };
  let state = ctx.mergeDashboardState(null, body, 'state');
  const full = { phase: 'IDLE', hp: [10, 10], inv: { gen: 1, d: [slot(0, 2234, 1, { eq: 256 }), slot(1, 20516, 1)] },
    equip: [[256, 2234, 0]], ...(lk ? { lk } : {}) };
  state = ctx.mergeDashboardState(state, StateDelta.project(full, 7, state, true, 'e1'), 'delta');
  return state;
}
function push(state, f) {
  const incoming = StateDelta.project(f, 7, state, false);
  const next = ctx.mergeDashboardState(state, incoming, 'delta');
  const unknown = [];
  return { next, dirty: StateApply.dirtyCells(incoming, state, next, { onUnknown: (paths) => unknown.push(...paths) }), unknown };
}
const cells = (dirty) => (dirty === StateApply.ALL ? 'all' : [...dirty].sort().join(','));

test('W9 the table registers lk: NATIVE_FIELDS.lk -> character.look -> paperdoll', () => {
  assert.equal(StateApply.classifyNativeField('lk'), 'cells', 'lk is painted through the table');
  assert.deepEqual([...StateApply.NATIVE_FIELDS.lk ?? []], ['character.look']);
  assert.deepEqual([...StateApply.MODEL_CELLS['character.look']?.cells ?? []], ['paperdoll']);
});

test('W9 lk alone -> paperdoll; the same lk again -> nothing', () => {
  const state = start();
  const first = push(state, { lk: [20516, 0, 0, 0] });
  assert.deepEqual(first.unknown, [], `unknown ${first.unknown}`);
  assert.equal(cells(first.dirty), 'paperdoll');
  assert.equal(cells(push(first.next, { lk: [20516, 0, 0, 0] }).dirty), '');
});

test('W9 lk + a refine change -> equip:<slot> + paperdoll (not the whole page)', () => {
  const state = start();
  const r = push(state, { equip: [[256, 2234, 4]], lk: [20516, 0, 0, 0] });
  assert.equal(cells(r.dirty), 'equip:headTop,paperdoll');
});

test('W9 a full without lk then a delta with lk: the null look -> object is a change -> paperdoll', () => {
  const state = start(null);
  assert.equal(state.character.look, null, 'full without lk -> null');
  assert.equal(cells(push(state, { lk: [0, 0, 0, 0] }).dirty), 'paperdoll');
});

test('W9 one swap delta (two bag slots + equip + lk) marks paperdoll once and the doll handler runs once', () => {
  const state = start();
  const swap = { inv: { gen: 2, d: [slot(0, 2234, 1), slot(1, 20516, 1, { eq: 1024 })] }, equip: [[1024, 20516, 0]], lk: [20516, 0, 0, 0] };
  const r = push(state, swap);
  assert.notEqual(r.dirty, StateApply.ALL, 'not the whole page');
  assert.deepEqual(r.unknown, [], 'every path of the swap is in the table');
  assert.deepEqual(JSON.parse(JSON.stringify(r.next.character.look ?? null)), { top: 20516, mid: 0, low: 0, robe: 0 }, 'the swap carries the look into the model');
  assert.ok(r.dirty.has('paperdoll'), cells(r.dirty));
  const frames = [];
  let doll = 0;
  const handlers = { ...Object.fromEntries(Object.keys(StateApply.CELLS).map((name) => [name, () => {}])), paperdoll: () => { doll += 1; } };
  const scheduler = StateApply.createApplyScheduler({ requestFrame: (fn) => { frames.push(fn); return frames.length; }, cancelFrame() {}, handlers });
  scheduler.mark(r.dirty);
  scheduler.mark(new Set(['paperdoll']));
  frames.splice(0).forEach((fn) => fn());
  assert.equal(doll, 1, 'renderPaperdoll once per frame');
  assert.equal(StateApply.CELLS.paperdoll.handler, 'renderPaperdoll');
});

test('W9 the wire doc f row lists lk (the W6-D gate parses it)', () => {
  const row = read('docs/g211/notify-wire-protocol.md').split('\n').find((line) => line.startsWith('| `f` |'));
  assert.ok(row, 'ANCHOR:f row');
  const list = /Fields per DESIGN §3\.1: `([^`]+)`/.exec(row)?.[1] ?? '';
  assert.ok(list.replace(/\[[^\]]*\]|\{[^}]*\}/g, '').split(/\s+/).includes('lk'), list);
  assert.match(read('scripts/test-g211-w6a-state-apply.mjs'), /const designNativeFields = \[[^\]]*'lk'/);
});
