// G8L-211 W6-A: the pushed field -> cell table (state-apply.js), unit layer of DESIGN v2.1 §6.1 (T1-T4, T6-T10,
// T15; T11 is DOM focus and belongs to W6-C) plus the W6-D field gate (§2.3). Inputs go through the real
// StateDelta.project() and the real app.js mergeDashboardState (sliced by anchors), no hand-made merged state.
// FAIL reasons use fixed prefixes: FULL_REPAINT: EXTRA_CELL: MISSING_CELL: SYNC_PAINT: STALE_FLUSH: APPLY_ABORTED:
// UNCOVERED_FIELD: UNREPORTED: REPORTED_TWICE:. Any other reason (ANCHOR:, ReferenceError, TypeError) is a fixture bug.
// NATIVE_REPO=<ghost-island-rathena checkout> also compares src/map/persistent_agent_notify_glue.inc.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
const slice = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start + from.length);
  if (start < 0 || end < 0) assert.fail(`ANCHOR:${start < 0 ? from : to}`);
  return app.slice(start, end);
};

function load() {
  const quiet = {log() {}, info() {}, warn() {}, error() {}};
  const ctx = vm.createContext({console: quiet, structuredClone, setTimeout: () => 0, clearTimeout() {}});
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), ctx);
  vm.runInContext(read('ops/ro-stack/dashboard/state-apply.js'), ctx);
  // Real merge: characterBaseStatKeys .. mergeDashboardState (app.js); mapNames is only read by logPositionLabel.
  vm.runInContext(`const mapNames = {};\n${slice('const characterBaseStatKeys', 'function characterCommandMeta(')}\n` +
    'globalThis.mergeDashboardState = mergeDashboardState;', ctx);
  return ctx;
}
const ctx = load();
const {StateApply, StateDelta} = ctx;
const ALL = 'all';

const slot = (i, id, n, extra = {}) => ({i, id, n, eq: 0, ...extra});
// The /api/state body the page holds after entry (world, loot, catalog facts of the bag), then the Native full.
function startState() {
  const body = {
    account: {id: 2000102}, character: {charId: 7, name: 'Tester', classId: 4, baseLevel: 30, jobLevel: 20,
      str: 10, agi: 20, vit: 5, int: 30, dex: 15, luk: 1, statusPoint: 12, skillPoint: 3, zeny: 5000, map: 'prontera', x: 150, y: 180},
    derived: {hp: 400, maxHp: 500, sp: 80, maxSp: 100, weight: 120, maxWeight: 2000, attack: 50, def: 10},
    world: {online: 51}, items: Array.from({length: 5}, (_, k) => ({itemId: 909 + k, amount: k + 1})),
    inventory: [], equipment: [],
  };
  let state = ctx.mergeDashboardState(null, body, 'state');
  const full = {phase: 'IDLE', hp: [400, 500], sp: [80, 100], zeny: 5000, weight: [120, 2000], map: 'prontera', x: 150, y: 180,
    stats: {str: 10, agi: 20, vit: 5, int: 30, dex: 15, luk: 1, points: 12},
    inv: {gen: 1, d: [slot(0, 501, 300), slot(1, 502, 40), slot(2, 1201, 1, {eq: 2}), slot(3, 2301, 1, {eq: 16}), slot(4, 909, 7)]},
    equip: [[2, 1201, 0], [16, 2301, 4], [64, 2401, 0]]};
  state = ctx.mergeDashboardState(state, StateDelta.project(full, 7, state, true, 'e1'), 'delta');
  assert.equal(state.automationNative?.epoch, 'e1', 'ANCHOR:start-state epoch');
  return state;
}
// One Native delta through project() -> mergeDashboardState -> dirtyCells.
function push(state, f, {cid = 7, options = {}} = {}) {
  const incoming = StateDelta.project(f, cid, state, false);
  const next = ctx.mergeDashboardState(state, incoming, 'delta');
  return {incoming, next, dirty: StateApply.dirtyCells(incoming, state, next, options)};
}
function expectCells(dirty, expected, label) {
  if (dirty === ALL) assert.fail(`FULL_REPAINT:dirty=all (${label})`);
  const got = [...dirty].sort(), want = [...expected].sort();
  const extra = got.filter(cell => !want.includes(cell)), missing = want.filter(cell => !got.includes(cell));
  if (extra.length) assert.fail(`EXTRA_CELL:${extra.join(',')} (${label})`);
  if (missing.length) assert.fail(`MISSING_CELL:${missing.join(',')} (${label})`);
}
// Injected frame request: records, runs only on runFrame() (a background tab never runs it).
function frames() {
  const queue = new Map();
  let id = 0, requested = 0, cancelled = 0;
  return {
    requestFrame: fn => { requested += 1; queue.set(++id, fn); return id; },
    cancelFrame: handle => { cancelled += 1; queue.delete(handle); },
    runFrame() { const due = [...queue.values()]; queue.clear(); due.forEach(fn => fn()); return due.length; },
    get requested() { return requested; }, get cancelled() { return cancelled; },
  };
}
function counters() {
  const calls = {};
  const handlers = new Proxy({}, {get: (_, name) => key => { const cell = key === undefined ? name : `${name}:${key}`; calls[cell] = (calls[cell] ?? 0) + 1; }});
  return {calls, handlers};
}
// Anything painted while a push is delivered (before a frame runs) is a synchronous paint.
const syncPaint = calls => { const n = Object.values(calls).reduce((a, b) => a + b, 0); if (n) assert.fail(`SYNC_PAINT:${Object.keys(calls).join(',')} calls=${n}`); };

test('T1 hp-only delta dirties only vitals; loot/services/stats/bag stay clean; an equal value dirties nothing', () => {
  const state = startState();
  assert.equal(state.items.length, 5, 'ANCHOR:start-state items');
  assert.ok(state.world, 'ANCHOR:start-state world');
  expectCells(push(state, {hp: [399, 500]}).dirty, ['vitals'], 'hp');
  expectCells(push(state, {hp: [400, 500]}).dirty, [], 'hp unchanged');
});

test('T2 one bag slot 300 -> 299 dirties only that row (the gen restamp of other rows is not a change)', () => {
  const state = startState();
  expectCells(push(state, {inv: {gen: 2, d: [slot(0, 501, 299)]}}).dirty, ['inv:0'], 'inv amount');
});

test('T3 three marks in one frame: nothing painted on delivery, one frame, one flush; a full cancels the frame', () => {
  const frame = frames(), {calls, handlers} = counters();
  let wholePage = 0;
  const scheduler = StateApply.createApplyScheduler({...frame, handlers, paintAll: () => { wholePage += 1; }, generation: () => 7});
  const state = startState();
  for (const hp of [399, 398, 397]) scheduler.mark(push(state, {hp: [hp, 500]}).dirty);
  syncPaint({...calls, ...(wholePage ? {all: wholePage} : {})});
  assert.equal(frame.requested, 1, `SYNC_PAINT:frames requested=${frame.requested}`);
  frame.runFrame();
  assert.deepEqual({...calls}, {vitals: 1}, `MISSING_CELL:vitals flushes=${calls.vitals ?? 0}`);
  // Two more marks, then the full: painted synchronously, the pending frame cancelled, nothing left to flush.
  scheduler.mark(['vitals']); scheduler.mark(['zeny']);
  scheduler.flushAll();
  assert.equal(wholePage, 1, 'MISSING_CELL:all (full must paint synchronously)');
  assert.equal(frame.cancelled, 1, `STALE_FLUSH:cancelFrame=${frame.cancelled}`);
  frame.runFrame();
  assert.deepEqual({...calls}, {vitals: 1}, `STALE_FLUSH:after full ${JSON.stringify(calls)}`);
});

test('T4 background tab: five marks paint nothing until a frame runs; a flush scheduled for another character is dropped', () => {
  const frame = frames(), {calls, handlers} = counters();
  let cid = 7, wholePage = 0;
  const scheduler = StateApply.createApplyScheduler({...frame, handlers, paintAll: () => { wholePage += 1; }, generation: () => cid});
  let state = startState();
  for (const hp of [399, 398, 397, 396, 395]) scheduler.mark(push(state, {hp: [hp, 500]}).dirty);
  syncPaint({...calls, ...(wholePage ? {all: wholePage} : {})});
  frame.runFrame();
  assert.deepEqual({...calls}, {vitals: 1}, `MISSING_CELL:vitals flushes=${calls.vitals ?? 0}`);
  // A flush is scheduled, then the page switches to character 8 before the frame runs.
  scheduler.mark(['vitals']);
  const other = push(state, {hp: [10, 20]}, {cid: 8});
  if (other.dirty !== ALL) assert.fail(`EXTRA_CELL:${[...other.dirty].join(',')} (character switch must repaint the whole page)`);
  // Same account, another character (a service state body carries account): still the whole page.
  const sameAccount = {partial: true, account: {id: 2000102}, character: {charId: 8, hp: 10, maxHp: 20}};
  const switched = StateApply.dirtyCells(sameAccount, state, ctx.mergeDashboardState(state, sameAccount, 'delta'));
  if (switched !== ALL) assert.fail(`EXTRA_CELL:${[...switched].join(',')} (same account, character 7 -> 8)`);
  cid = 8;
  frame.runFrame();
  assert.deepEqual({...calls}, {vitals: 1}, `STALE_FLUSH:old character ${JSON.stringify(calls)}`);
});

test('T5 a full or the first state repaints the whole page synchronously (regression)', () => {
  const state = startState();
  assert.equal(StateApply.dirtyCells(StateDelta.project({hp: [1, 2]}, 7, state, true), state, state, {full: true}), ALL);
  assert.equal(StateApply.dirtyCells({character: {charId: 7}}, state, state), ALL, 'a GET body (not partial) is the whole page');
  const frame = frames();
  let wholePage = 0;
  const scheduler = StateApply.createApplyScheduler({...frame, paintAll: () => { wholePage += 1; }});
  scheduler.mark(ALL);
  assert.equal(wholePage, 1);
  assert.equal(frame.requested, 0);
});

test('T6 hp delta leaves the held stat row alone; a stat command frame dirties only that stat and the points', () => {
  const state = startState();
  expectCells(push(state, {hp: [399, 500]}).dirty, ['vitals'], 'hp while holding str');
  const cells = StateApply.commandCells({commandId: 'c1', charId: 7, action: 'allocate_stat_point', status: 'ACCEPTED'}, {stat: 'str'});
  expectCells(cells === ALL ? ALL : new Set(cells), ['stat:str', 'statusPoint'], 'stat command');
  expectCells(push(state, {stats: {str: 11, points: 10}}).dirty,
    ['stat:str', 'stat:agi', 'stat:vit', 'stat:int', 'stat:dex', 'stat:luk', 'statusPoint'], 'stat delta (points gate every button)');
});

test('T7 one worn position changes: only that equip slot; the worn list is unchanged so no paperdoll', () => {
  const state = startState();
  expectCells(push(state, {equip: [[2, 1201, 0], [16, 2301, 5], [64, 2401, 0]]}).dirty, ['equip:armor'], 'armor refine');
  expectCells(push(state, {equip: [[2, 1201, 0], [16, 2301, 4], [64, 2402, 0]]}).dirty, ['equip:shoes', 'paperdoll'], 'shoes swapped');
});

test('T8 a throwing handler does not stop the other cells; the same error is reported once', () => {
  const frame = frames(), reports = [];
  let zeny = 0;
  const handlers = {vitals() { throw new Error('hpText write failed'); }, zeny() { zeny += 1; }, skills() {}};
  const scheduler = StateApply.createApplyScheduler({...frame, handlers, generation: () => 7,
    paintAll: () => { handlers.vitals(); handlers.zeny(); }, report: (code, cell) => reports.push(`${code}:${cell}`)});
  const state = startState();
  const {dirty} = push(state, {hp: [399, 500], zeny: 4999});
  try { scheduler.mark(dirty); frame.runFrame(); } catch { /* the whole page aborted on the first throw */ }
  assert.equal(zeny, 1, `APPLY_ABORTED:zeny calls=${zeny}`);
  if (!reports.length) assert.fail('UNREPORTED:vitals');
  scheduler.mark(['vitals', 'zeny']);
  frame.runFrame();
  assert.equal(zeny, 2, `APPLY_ABORTED:zeny calls=${zeny}`);
  assert.deepEqual(reports, ['PUSH_RENDER_FAILED:vitals'], `REPORTED_TWICE:${reports.join(',')}`);
});

test('T9 known-not-drawn fields: 0 cells, no unknown log; an unknown path falls back to the whole page and is reported', () => {
  const state = startState();
  const unknown = [];
  const known = push(state, {buffs: [[12, 3000]], slots: [5, 100], cstream: {on: 1}, dead: false, arv: null}, {options: {onUnknown: paths => unknown.push(...paths)}});
  expectCells(known.dirty, [], 'buffs/slots/cstream/dead/arv');
  for (const name of ['buffs', 'slots', 'cstream', 'dead', 'arv', 'respawning', 'grind', 'owner', 'own', 'rstate', 'resident'])
    if (StateApply.classifyNativeField(name) === 'unknown') assert.fail(`UNCOVERED_FIELD:${name}`);
  // W6-B projects slots to derived.inventorySlots: still no cell (F038).
  const incoming = {character: {charId: 7}, derived: {inventorySlots: [5, 100]}, partial: true};
  expectCells(StateApply.dirtyCells(incoming, state, ctx.mergeDashboardState(state, incoming, 'delta'), {onUnknown: paths => unknown.push(...paths)}), [], 'slots projected');
  assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')}`);
  const odd = {character: {charId: 7}, derived: {fooBar: 1}, partial: true};
  assert.equal(StateApply.dirtyCells(odd, state, ctx.mergeDashboardState(state, odd, 'delta'), {onUnknown: paths => unknown.push(...paths)}), ALL,
    'MISSING_CELL:all (a path outside the table must repaint the whole page until W6-D)');
  assert.deepEqual(unknown, ['derived.fooBar'], `UNREPORTED:derived.fooBar ${unknown.join(',')}`);
});

test('T10 same index gets another item / n=0: only that row (+ total / supply rules); other rows untouched', () => {
  const state = startState();
  expectCells(push(state, {inv: {gen: 2, d: [slot(1, 503, 40)]}}).dirty, ['inv:1', 'supplyRules'], 'itemId changed');
  expectCells(push(state, {inv: {gen: 2, d: [slot(1, 502, 0)]}}).dirty, ['inv:1', 'invTotal', 'supplyRules'], 'n=0');
  expectCells(push(state, {inv: {gen: 2, d: [slot(5, 501, 3)]}}).dirty, ['inv:5', 'invTotal'], 'new slot of a known item');
});

test('T15 one command frame for one of three queued stat commands: only that stat + points, one flush', () => {
  const frame = frames(), {calls, handlers} = counters();
  let wholePage = 0;
  const scheduler = StateApply.createApplyScheduler({...frame, handlers, paintAll: () => { wholePage += 1; }, generation: () => 7});
  const queued = [{commandId: 'a', stat: 'str'}, {commandId: 'b', stat: 'agi'}, {commandId: 'c', stat: 'dex'}];
  const frameCommand = {commandId: 'b', charId: 7, action: 'allocate_stat_point', status: 'CONFIRMED'};
  scheduler.mark(StateApply.commandCells(frameCommand, queued.find(intent => intent.commandId === frameCommand.commandId)));
  if (wholePage) assert.fail(`FULL_REPAINT:#stats wholePage=${wholePage}`);
  frame.runFrame();
  assert.deepEqual({...calls}, {'stat:agi': 1, statusPoint: 1}, `EXTRA_CELL:${JSON.stringify(calls)}`);
  assert.equal(scheduler.stats.flushes, 1);
  // Services are painted by their own window; their command marks nothing here.
  assert.equal(StateApply.commandCells({action: 'service_refine_item', status: 'CONFIRMED'}).length, 0);
  expectCells(new Set(StateApply.commandCells({action: 'use_item'}, {inventoryIndex: 3})), ['inv:3'], 'use_item');
});

test('dirty set and once-log are bounded (rule 7): overflow repaints the whole page, nothing dropped silently', () => {
  const frame = frames();
  let wholePage = 0;
  const scheduler = StateApply.createApplyScheduler({...frame, paintAll: () => { wholePage += 1; }, limit: 3});
  scheduler.mark(['inv:1', 'inv:2', 'inv:3']);
  assert.equal(wholePage, 0, `SYNC_PAINT:all calls=${wholePage}`);
  scheduler.mark(['inv:4']);
  assert.equal(wholePage, 1, `MISSING_CELL:all (overflow) wholePage=${wholePage}`);
  assert.equal(scheduler.stats.overflow, 1, `UNREPORTED:overflow ${scheduler.stats.overflow}`);
  assert.equal(scheduler.pending().length, 0);
  assert.ok(StateApply.CELL_LIMIT >= 100 + 6 + 15);
  const once = StateApply.createOnceLog(2);
  assert.deepEqual(['a', 'a', 'b', 'c', 'a'].map(once), [true, false, true, true, true]);
});

test('table is closed: every model path names real cells, every Native field names table paths', () => {
  for (const [path, rule] of Object.entries(StateApply.MODEL_CELLS))
    for (const cell of rule.cells ?? [])
      assert.ok(StateApply.CELLS[cell.split(':')[0]], `MISSING_CELL:${cell} (${path})`);
  for (const [field, paths] of Object.entries(StateApply.NATIVE_FIELDS))
    for (const path of paths) assert.ok(StateApply.MODEL_CELLS[path], `UNCOVERED_FIELD:${field} -> ${path}`);
  for (const field of Object.keys(StateApply.KNOWN_NOT_DRAWN))
    assert.equal(StateApply.NATIVE_FIELDS[field], undefined, `${field} is both painted and known-not-drawn`);
});

test('state-apply.js has no DOM, timer, frame, fetch or stream of its own (rules 1, 9)', () => {
  const source = read('ops/ro-stack/dashboard/state-apply.js').replace(/\/\/.*$/gm, '');
  for (const word of ['document', 'window', 'fetch(', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'EventSource', 'XMLHttpRequest'])
    assert.ok(!source.includes(word), word);
});

// W6-D gate (DESIGN v2.1 §2.3): Native field list \ (table ∪ known-not-drawn) = ∅.
function wireProtocolFields() {
  const doc = read('docs/g211/notify-wire-protocol.md');
  const row = doc.split('\n').find(line => line.startsWith('| `f` |'));
  if (!row) assert.fail('ANCHOR:notify-wire-protocol f row');
  const list = /Fields per DESIGN §3\.1: `([^`]+)`/.exec(row)?.[1];
  if (!list) assert.fail('ANCHOR:notify-wire-protocol f list');
  const names = list.replace(/\[[^\]]*\]|\{[^}]*\}/g, '').split(/\s+/).filter(Boolean);
  for (const extra of row.match(/plus `(\w+)` and `(\w+)`/)?.slice(1) ?? []) names.push(extra);
  return names;
}
// DESIGN v2.1 §1.5: persistent_agent_notify_glue.inc:54-193 (g211-n3aq) plus the designed near/notice/sk.
const designNativeFields = ['phase', 'mode', 'owner', 'own', 'rstate', 'rev', 'arv', 'resident', 'hp', 'sp', 'zeny', 'exp', 'lv',
  'nxt', 'name', 'job', 'skp', 'farm', 'kills', 'grind', 'cstream', 'inv', 'weight', 'slots', 'supply', 'map', 'x', 'y', 'dead',
  'respawning', 'cycles', 'stats', 'equip', 'buffs', 'near', 'notice', 'sk'];

test('W6-D gate: wire protocol and design Native fields are all in the table or known-not-drawn', () => {
  const names = wireProtocolFields();
  assert.ok(names.includes('phase') && names.includes('inv') && names.includes('stats') && names.includes('equip'), `ANCHOR:wire fields ${names}`);
  for (const name of StateApply.uncoveredNativeFields([...names, ...designNativeFields])) assert.fail(`UNCOVERED_FIELD:${name}`);
});

test('W6-D gate: Native glue fields (needs NATIVE_REPO)', {skip: process.env.NATIVE_REPO ? false : 'NATIVE_REPO not set: glue not compared'}, () => {
  const file = `${process.env.NATIVE_REPO}/src/map/persistent_agent_notify_glue.inc`;
  assert.ok(existsSync(file), `ANCHOR:${file}`);
  const names = [...readFileSync(file, 'utf8').matchAll(/\bf\["([a-z]+)"\]/g)].map(match => match[1]);
  assert.ok(names.length >= 20, `ANCHOR:glue fields ${names.length}`);
  for (const name of StateApply.uncoveredNativeFields(names)) assert.fail(`UNCOVERED_FIELD:${name}`);
});
