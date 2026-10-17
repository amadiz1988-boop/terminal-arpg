// G8L-211 W6-A: the pushed field -> cell table (state-apply.js), unit layer of DESIGN v2.1 §6.1 (T1-T4, T6-T10,
// T15; T11 is DOM focus and belongs to W6-C) plus the W6-D field gate (§2.3). Inputs go through the real
// StateDelta.project() and the real app.js mergeDashboardState (sliced by anchors), no hand-made merged state.
// FAIL reasons use fixed prefixes: FULL_REPAINT: EXTRA_CELL: MISSING_CELL: SYNC_PAINT: STALE_FLUSH: APPLY_ABORTED:
// UNCOVERED_FIELD: UNREPORTED: REPORTED_TWICE: UNTESTED_ROW:. Any other reason (ANCHOR:, ReferenceError, TypeError) is a fixture bug.
// NATIVE_REPO=<ghost-island-rathena checkout> also compares src/map/persistent_agent_notify_glue.inc.
// G211_STATE_APPLY_FILE=<path> loads another state-apply.js (mutation runs only; the repo file is never touched).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
const applySource = process.env.G211_STATE_APPLY_FILE ? readFileSync(process.env.G211_STATE_APPLY_FILE, 'utf8')
  : read('ops/ro-stack/dashboard/state-apply.js');
const slice = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start + from.length);
  if (start < 0 || end < 0) assert.fail(`ANCHOR:${start < 0 ? from : to}`);
  return app.slice(start, end);
};

function load() {
  const quiet = {log() {}, info() {}, warn() {}, error() {}};
  const ctx = vm.createContext({console: quiet, structuredClone, setTimeout: () => 0, clearTimeout() {}});
  // index.html order: near-state.js (W-NEAR reducer) before state-delta.js.
  if (existsSync(new URL('ops/ro-stack/dashboard/near-state.js', root))) vm.runInContext(read('ops/ro-stack/dashboard/near-state.js'), ctx);
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), ctx);
  vm.runInContext(applySource, ctx);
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
    // Worn arrows (IT_AMMO): the GET row lends itemType to the Native slot of the same itemId (project()).
    inventory: [{inventoryIndex: 5, itemId: 1750, amount: 200, itemType: 10, equipped: true}], equipment: [],
  };
  let state = ctx.mergeDashboardState(null, body, 'state');
  const full = {phase: 'IDLE', hp: [400, 500], sp: [80, 100], zeny: 5000, weight: [120, 2000], map: 'prontera', x: 150, y: 180,
    stats: {str: 10, agi: 20, vit: 5, int: 30, dex: 15, luk: 1, points: 12},
    inv: {gen: 1, d: [slot(0, 501, 300), slot(1, 502, 40), slot(2, 1201, 1, {eq: 2}), slot(3, 2301, 1, {eq: 16}), slot(4, 909, 7),
      slot(5, 1750, 200, {eq: 32768})]},
    equip: [[2, 1201, 0], [16, 2301, 4], [64, 2401, 0]]};
  state = ctx.mergeDashboardState(state, StateDelta.project(full, 7, state, true, 'e1'), 'delta');
  assert.equal(state.automationNative?.epoch, 'e1', 'ANCHOR:start-state epoch');
  assert.equal(state.inventory.find(item => item.inventoryIndex === 5)?.itemType, 10, 'ANCHOR:start-state ammo');
  return state;
}
// The model step of applyStateBody (app.js): merge, then delete the `removed` paths.
function model(state, incoming) {
  const next = ctx.mergeDashboardState(state, incoming, 'delta');
  if (Array.isArray(incoming.removed)) StateDelta.removePaths(next, incoming.removed);
  return next;
}
// One Native delta through project() -> mergeDashboardState -> dirtyCells.
function push(state, f, {cid = 7, options = {}} = {}) {
  const incoming = StateDelta.project(f, cid, state, false);
  const next = model(state, incoming);
  return {incoming, next, dirty: StateApply.dirtyCells(incoming, state, next, options)};
}
// A body (a service state, a patch, a projection W6-B/F119/W-A adds) through the same model step.
function body(state, incoming, options = {}) {
  const next = model(state, incoming);
  return {incoming, next, dirty: StateApply.dirtyCells(incoming, state, next, options)};
}
function expectCells(dirty, expected, label) {
  if (expected === ALL) { if (dirty !== ALL) assert.fail(`MISSING_CELL:all got ${[...dirty].join(',')} (${label})`); return; }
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
  // project() drops these keys itself, so this part guards project(), not the table (rv-270 MINOR-1).
  const known = push(state, {buffs: [[12, 3000]], slots: [5, 100], cstream: {on: 1}, dead: false, arv: null}, {options: {onUnknown: paths => unknown.push(...paths)}});
  expectCells(known.dirty, [], 'buffs/slots/cstream/dead/arv');
  // The table part: each known-not-drawn field is classified as known (not painted, not unknown).
  for (const name of ['buffs', 'cstream', 'dead', 'arv', 'respawning', 'grind', 'owner', 'own', 'rstate', 'resident'])
    if (StateApply.classifyNativeField(name) !== 'known') assert.fail(`UNCOVERED_FIELD:${name} is ${StateApply.classifyNativeField(name)}, not known`);
  for (const name of Object.keys(StateApply.NATIVE_FIELDS))
    if (StateApply.classifyNativeField(name) !== 'cells') assert.fail(`UNCOVERED_FIELD:${name} is not painted`);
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
  expectCells(push(state, {inv: {gen: 2, d: [slot(6, 501, 3)]}}).dirty, ['inv:6', 'invTotal'], 'new slot of a known item');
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

// rv-270 MINOR-1: one hand-written behaviour case per table row. Expectations are written out here, never read back
// from the table, so a wrong row fails its case. The coverage test below fails when a row or cell has no case.
const STAT_ALL = ['stat:str', 'stat:agi', 'stat:vit', 'stat:int', 'stat:dex', 'stat:luk', 'statusPoint'];
// [label, Native f delta through project(), exact cells]
const NATIVE_CASES = [
  ['hp', {hp: [399, 500]}, ['vitals']],
  ['hp max', {hp: [400, 520]}, ['vitals']],
  ['sp', {sp: [79, 100]}, ['vitals']],
  ['weight', {weight: [121, 2000]}, ['weight']],
  ['weight max', {weight: [120, 2400]}, ['weight']],
  ['zeny (skill tree checks zeny)', {zeny: 4999}, ['zeny', 'skills']],
  ['map', {map: 'geffen'}, ['location', 'minimap', 'music', 'jobRoute']],
  ['x', {x: 151}, ['location', 'minimap']],
  ['y', {y: 181}, ['location', 'minimap']],
  ['exp', {exp: [100, 50]}, ['level']],
  ['lv', {lv: [31, 20]}, ['level', 'jobChange']],
  ['nxt', {nxt: [1000, 500]}, ['level']],
  ['name', {name: 'Other'}, ['identity']],
  ['job', {job: 5}, ['identity', 'skills', 'jobChange', 'paperdoll']],
  ['skp', {skp: 4}, ['skillPoints', 'skills']],
  ['stats one key', {stats: {dex: 16}}, ['stat:dex']],
  ['stats every key, same points', {stats: {str: 11, agi: 21, vit: 6, int: 31, dex: 16, luk: 2, points: 12}}, STAT_ALL.slice(0, 6)],
  ['stats points', {stats: {points: 11}}, STAT_ALL],
  ['farm', {farm: {kills: 3, gainB: 10, gainJ: 5}}, ['counters']],
  ['farm base exp gain only', {farm: {gainB: 10}}, ['counters']],
  ['farm job exp gain only', {farm: {gainJ: 5}}, ['counters']],
  ['kills', {kills: 9}, ['counters']],
  ['phase', {phase: 'AUTO_FARM'}, ['afk', 'automation', 'supplyStage']],
  ['rev', {rev: 5}, ['automation']],
  ['supply', {supply: {stage: 'storageAuto', item: 501, amount: 10}}, ['afk', 'supplyStage', 'automation']],
  ['cycles', {cycles: {supply: 1}}, ['afk']],
  ['inv amount', {inv: {gen: 2, d: [slot(0, 501, 299)]}}, ['inv:0']],
  ['inv worn ammo amount (skill tree reads it)', {inv: {gen: 2, d: [slot(5, 1750, 199, {eq: 32768})]}}, ['inv:5', 'skills']],
  ['inv unequip weapon (skill tree reads worn weapons)', {inv: {gen: 2, d: [slot(2, 1201, 1)]}}, ['inv:2', 'skills']],
  ['inv new item id', {inv: {gen: 2, d: [slot(7, 607, 1)]}}, ['inv:7', 'invTotal', 'supplyRules']],
  ['equip refine', {equip: [[2, 1201, 0], [16, 2301, 5], [64, 2401, 0]]}, ['equip:armor']],
  ['equip swap', {equip: [[2, 1201, 0], [16, 2301, 4], [64, 2402, 0]]}, ['equip:shoes', 'paperdoll']],
];
const stamp = derived => ({character: {charId: 7}, derived, partial: true});
// [label, Native f key it stands for (or null), body, exact cells, options]. Bodies are the shapes W6-B (mode, slots),
// F119 (near), N-SKILL (sk), N-STATS2 (stats.d), W-A (notice), #262 (*Maxed), patch and service frames write.
const BODY_CASES = [
  ['mode (W6-B projection)', 'mode', stamp({agentMode: 'MANUAL'}), ['afk', 'automation']],
  ['slots (W6-B projection, F038)', 'slots', stamp({inventorySlots: [5, 100]}), []],
  ['near monsters (F119)', 'near', stamp({monsters: [{id: 1, x: 2, y: 3}]}), ['minimap']],
  ['near players (F119)', 'near', stamp({players: [{id: 9, x: 2, y: 3}]}), ['minimap']],
  ['near count (F119)', 'near', stamp({mapPlayerCount: 3}), ['minimap']],
  // W-NEAR: derived.near is the reducer state (meta, no cell); the three fields computed from it paint the minimap.
  ['near state alone (W-NEAR, meta)', 'near', stamp({near: {u: 3, lost: 0, m: [], p: []}}), []],
  ['near state + monsters (W-NEAR)', 'near', stamp({near: {u: 3, lost: 0, m: [[1, 1002, 2, 3, 0]], p: []},
    monsters: [{id: 1, mobId: 1002, x: 2, y: 3, engaged: false}]}), ['minimap']],
  ['sk (N-SKILL)', 'sk', stamp({skills: [{id: 1, level: 9}]}), ['skills']],
  ['stats.d (N-STATS2)', 'stats', stamp({attack: 60, attackBonus: 1, def: 11, defBonus: 1, matkMin: 1, matkMax: 2, mdef: 1, mdefBonus: 1,
    hit: 1, flee: 1, fleeBonus: 1, critical: 1, aspd: 150}), ['derivedStats']],
  ['stat bonus', null, stamp({strBonus: 1, agiBonus: 1, vitBonus: 1, intBonus: 1, dexBonus: 1, lukBonus: 1}), STAT_ALL.slice(0, 6)],
  ['level maxed (#262)', 'nxt', stamp({baseLevelMaxed: true, jobLevelMaxed: true}), ['level']],
  ['base exp only (derived)', 'exp', stamp({baseExp: 100}), ['level']],
  ['base exp only (character)', 'exp', {character: {charId: 7, baseExp: 100}, partial: true}, ['level']],
  ['job exp only (derived)', 'exp', stamp({jobExp: 50}), ['level']],
  ['job exp only (character)', 'exp', {character: {charId: 7, jobExp: 50}, partial: true}, ['level']],
  ['notice (W-A)', 'notice', {character: {charId: 7}, notice: {id: 1, kind: 'server', at: 1, text: 'restart'}, partial: true}, ['notice']],
  ['world (body carries it)', null, {world: {online: 52}, partial: true}, ['services']],
  ['world same value (body carries it: setServices)', null, {world: {online: 51}, partial: true}, ['services']],
  ['items (body carries it)', null, {items: [{itemId: 909, amount: 1}], partial: true}, ['loot']],
  ['supplyCycle setting', null, {supplyCycle: {rules: [{itemId: 501}]}, partial: true}, ['supplyForm']],
  ['grindTarget', null, {grindTarget: {mapId: 'prt_fild08'}, partial: true}, ['grind']],
  ['ownership', null, {ownership: {owner: 'WEB'}, partial: true}, ['automation']],
  ['automationControllerEpoch', null, {automationControllerEpoch: 'e2', partial: true}, ['automation']],
  ['running', null, {running: true, partial: true}, ['afk', 'automation']],
  ['onboarding/questRuntime/eden in a partial: model only (painted on a full / service state)', null,
    {onboarding: {step: 3}, questRuntime: {revision: 4}, eden: {member: true}, partial: true}, []],
  ['inventoryGeneration alone', null, {inventoryGeneration: 9, partial: true}, []],
  ['account switch, same character', null, {account: {id: 2000999}, character: {charId: 7}, partial: true}, ALL],
  ['character switch', null, {character: {charId: 8}, partial: true}, ALL],
  // rv-270 MINOR-3: rows a service frame state carries (r14e7:80, r14e8:148). Also valid in a patch.
  ['npcDialog (job change NPC)', null, stamp({npcDialog: {active: true, message: 'Native'}}), ['jobChange']],
  ['jobRoute', null, stamp({jobRoute: {job: 'swordman', map: 'izlude', arrived: false}}), ['jobChange', 'jobRoute']],
  ['grindHubTransition', null, {grindHubTransition: {active: true, hubId: 'g8l_hub'}, partial: true}, ['grind']],
  ['domain revisions (merge guard input, no cell)', null, {domainRevisions: {quest: 3}, derived: {domainRevisions: {quest: 3}}, partial: true}, []],
];
// rv-270 MINOR-3: service frame state (app.js service listener -> applyPushed(data.state); no partial flag).
// [label, body or state => body, exact cells]
const SERVICE_CASES = [
  ['quest snapshot (r14e8)', {onboarding: {step: 2}, eden: {milestones: [], member: true}, questRuntime: {revision: 2}}, ['onboarding', 'eden', 'jobQuest']],
  ['npc dialog + hub transition (r14e7)', {derived: {npcDialog: {active: true, message: 'Native'}}, grindHubTransition: {authoritativeSavePoint: {map: 'g8l_hub', x: 1, y: 2}}},
    ['jobChange', 'grind']],
  ['another character', {character: {charId: 8}, onboarding: {step: 1}}, ALL],
  // A service result carrying the exact bag in another order moves rows only.
  ['bag reorder', state => ({inventory: [...state.inventory].reverse()}), ['invOrder']],
];
// [label, command, page target, exact cells]
const COMMAND_CASES = [
  ['allocate_stat_point', {action: 'allocate_stat_point'}, {stat: 'luk'}, ['stat:luk', 'statusPoint']],
  ['allocate_stat_point without a known stat', {action: 'allocate_stat_point'}, {stat: 'cha'}, []],
  ['reset_character_stat', {action: 'reset_character_stat'}, {}, STAT_ALL],
  ['allocate_skill_point', {action: 'allocate_skill_point'}, {skillId: 1}, ['skills']],
  ['reset_character_skill', {action: 'reset_character_skill'}, {}, ['skills']],
  ['use_item', {action: 'use_item'}, {inventoryIndex: 0}, ['inv:0']],
  ['equip_item (bag row + worn slot)', {action: 'equip_item'}, {inventoryIndex: 2, slot: 'rightHand'}, ['inv:2', 'equip:rightHand']],
  ['unequip_item', {action: 'unequip_item'}, {inventoryIndex: 3, slot: 'armor'}, ['inv:3', 'equip:armor']],
  ['card_insert (card + target rows)', {action: 'card_insert'}, {cardInventoryIndex: 4, targetInventoryIndex: 2}, ['inv:4', 'inv:2']],
  ['service command (its own window)', {action: 'service_kafra_storage'}, {inventoryIndex: 1}, []],
];

for (const [label, f, expected] of NATIVE_CASES)
  test(`row: Native ${label} -> ${expected.join(',') || 'no cell'}; the same push again dirties nothing`, () => {
    const state = startState(), first = push(state, f);
    expectCells(first.dirty, expected, label);
    expectCells(push(first.next, f).dirty, [], `${label} repeated`);
  });

// project() writes most fields to both character.* and derived.*; a patch or service state can carry either half alone
// (patchPartial drops only the keys Native already pushed), so each half must reach the same cells on its own.
// Not stats: mergePartialCharacter copies derived.<stat> over character.<stat>, so a character-only stat is no change.
const SPLIT_FIELDS = ['hp', 'sp', 'zeny', 'map', 'x', 'y', 'exp', 'lv', 'job', 'skp'];
for (const [label, f, expected] of NATIVE_CASES.filter(([, f]) => SPLIT_FIELDS.includes(Object.keys(f)[0])))
  test(`row: ${label} carried by character.* alone and by derived.* alone -> ${expected.join(',')}`, () => {
    const state = startState(), projected = StateDelta.project(f, 7, state, false);
    const halves = [['character.*', {character: projected.character, partial: true}],
      ['derived.*', {character: {charId: 7}, derived: projected.derived, partial: true}]];
    for (const [half, incoming] of halves) {
      const keys = Object.keys(half === 'derived.*' ? incoming.derived : incoming.character).filter(key => key !== 'charId');
      if (!keys.length) assert.fail(`ANCHOR:${label} has no ${half} path`);
      expectCells(body(state, incoming).dirty, expected, `${label} via ${half} ${keys.join(',')}`);
    }
  });

for (const [label, , incoming, expected] of BODY_CASES)
  test(`row: body ${label} -> ${expected === ALL ? ALL : expected.join(',') || 'no cell'}`, () => {
    const unknown = [];
    expectCells(body(startState(), incoming, {onUnknown: paths => unknown.push(...paths)}).dirty, expected, label);
    assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')} (${label})`);
  });

test('row: service frame state is painted cell by cell (not the whole page); an unchanged snapshot dirties nothing', () => {
  for (const [label, shape, expected] of SERVICE_CASES) {
    const unknown = [], state = startState(), incoming = typeof shape === 'function' ? shape(state) : shape;
    const first = body(state, incoming, {service: true, onUnknown: paths => unknown.push(...paths)});
    expectCells(first.dirty, expected, `service ${label}`);
    assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')} (service ${label})`);
    if (expected !== ALL) expectCells(body(first.next, incoming, {service: true}).dirty, [], `service ${label} repeated`);
  }
  // Without the service option the same body is a GET-like body: the whole page (the current main behaviour).
  expectCells(body(startState(), SERVICE_CASES[0][1]).dirty, ALL, 'service state without {service:true}');
  // A key outside the table still falls back to the whole page and is logged (same safety net as a partial).
  const unknown = [];
  expectCells(body(startState(), {derived: {fooBar: 1}}, {service: true, onUnknown: paths => unknown.push(...paths)}).dirty, ALL, 'service unknown');
  assert.deepEqual(unknown, ['derived.fooBar'], `UNREPORTED:derived.fooBar ${unknown.join(',')}`);
});

test('row: removed paths (gone frame, patch del) dirty the cells of the deleted paths, never an unknown field', () => {
  const state = startState();
  // The real gone frame through the delta client: removed [['ownership'], ['automationControllerEpoch']].
  let gone = null;
  const client = StateDelta.createDeltaClient({apply: partial => { gone = partial; }, fullState() {}, reconnect() {}, getState: () => state});
  client.handle('full', {seq: 1, epoch: 'e1', cid: 7, f: {phase: 'IDLE'}});
  client.handle('gone', {seq: 2, epoch: 'e1', cid: 7, r: 'NOT_RESIDENT'});
  assert.ok(Array.isArray(gone?.removed), 'ANCHOR:gone removed');
  const unknown = [], onUnknown = paths => unknown.push(...paths);
  // W-NEAR: gone also writes the empty near; the start state's full already holds it empty, so no minimap here (WN-7 has points).
  expectCells(body(state, gone, {onUnknown}).dirty, ['afk', 'automation', 'supplyStage'], 'gone');
  assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')} (gone)`);
  // Patch del through the real patchPartial: only the deleted path's cells.
  const del = paths => StateDelta.patchPartial({}, null, paths);
  expectCells(body(state, del([['automationControllerEpoch']]), {onUnknown}).dirty, ['automation'], 'del controller epoch');
  expectCells(body(state, del([['character', 'name']]), {onUnknown}).dirty, ['identity'], 'del character.name');
  expectCells(body(state, del([['grindTarget']]), {onUnknown}).dirty, [], 'del of a path the model does not hold');
  expectCells(body(state, del([['removed']]), {onUnknown}).dirty, [], 'del of the removed key itself');
  assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')} (del)`);
  // A malformed removed list cannot be mapped to cells: whole page, logged as "removed".
  expectCells(body(state, {partial: true, removed: [['derived', 'hp', 'deep']]}, {onUnknown}).dirty, ALL, 'removed path of 3 parts');
  expectCells(body(state, {partial: true, removed: 'ownership'}, {onUnknown}).dirty, ALL, 'removed not a list');
  assert.deepEqual(unknown, ['removed', 'removed'], `UNREPORTED:removed ${unknown.join(',')}`);
  unknown.length = 0;
  // A deleted path outside the table: whole page, logged by its path (not as "removed").
  expectCells(body(state, del([['derived', 'fooBar']]), {onUnknown}).dirty, ALL, 'del unknown path');
  assert.deepEqual(unknown, ['derived.fooBar'], `UNREPORTED:derived.fooBar ${unknown.join(',')}`);
});

test('row: commandCells marks only what the command changed', () => {
  for (const [label, command, target, expected] of COMMAND_CASES)
    expectCells(new Set(StateApply.commandCells({commandId: 'c', charId: 7, status: 'CONFIRMED', ...command}, target)), expected, label);
});

test('row: more cells than CELL_LIMIT in one body repaint the whole page (rule 7)', () => {
  const state = startState();
  const rows = Array.from({length: StateApply.CELL_LIMIT + 1}, (_, k) => ({inventoryIndex: 200 + k, itemId: 501, amount: 1}));
  expectCells(body(state, {inventory: rows, partial: true}).dirty, ALL, 'over the limit');
});

test('row coverage: every cell, Native field and model path has a hand-written case above', () => {
  const named = new Set();
  const addCells = cells => { if (cells !== ALL && cells) for (const cell of cells) named.add(cell.split(':')[0]); };
  NATIVE_CASES.forEach(([, , cells]) => addCells(cells));
  BODY_CASES.forEach(([, , , cells]) => addCells(cells));
  SERVICE_CASES.forEach(([, , cells]) => addCells(cells));
  COMMAND_CASES.forEach(([, , , cells]) => addCells(cells));
  for (const cell of Object.keys(StateApply.CELLS)) if (!named.has(cell)) assert.fail(`UNTESTED_ROW:cell ${cell}`);
  const fields = new Set([...NATIVE_CASES.map(([, f]) => Object.keys(f)).flat(), ...BODY_CASES.map(([, field]) => field).filter(Boolean)]);
  for (const field of Object.keys(StateApply.NATIVE_FIELDS)) if (!fields.has(field)) assert.fail(`UNTESTED_ROW:Native ${field}`);
  const paths = new Set(['removed', 'partial']);
  const visit = incoming => {
    for (const [key, value] of Object.entries(incoming ?? {}))
      if ((key === 'character' || key === 'derived') && value && typeof value === 'object') Object.keys(value).forEach(sub => paths.add(`${key}.${sub}`));
      else paths.add(key);
  };
  const state = startState();
  NATIVE_CASES.forEach(([, f]) => visit(StateDelta.project(f, 7, state, false)));
  BODY_CASES.forEach(([, , incoming]) => visit(incoming));
  SERVICE_CASES.forEach(([, shape]) => visit(typeof shape === 'function' ? shape(state) : shape));
  for (const path of Object.keys(StateApply.MODEL_CELLS)) if (!paths.has(path)) assert.fail(`UNTESTED_ROW:path ${path}`);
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
  const source = applySource.replace(/\/\/.*$/gm, '');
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

// W-NEAR WN-7 (nearby DESIGN v4 §4.2, the W-NEAR merge gate): near pushes through the real project() and the real merge
// dirty exactly the minimap; derived.near itself is meta. Without the derived.near row every near delta is ALL + onUnknown.
const nearMob = (id, x, y, eng = 0) => [id, 1002, x, y, eng];
function nearStart() {
  let state = startState();
  state = model(state, StateDelta.project({near: {k: 2, m: [nearMob(5, 10, 10), nearMob(6, 11, 11, 1)], p: [[150070, 12, 12, '旅人', 0]], u: 3}}, 7, state, false));
  if (!Array.isArray(state.derived.monsters) || state.derived.monsters.length !== 2) assert.fail(`ANCHOR:near start state ${JSON.stringify(state.derived.monsters)}`);
  return state;
}
const WN7_CASES = [
  ['near p only (a player moved)', {near: {k: 3, p: [[150070, 13, 13]]}}, ['minimap']],
  ['near m only (a monster moved)', {near: {k: 3, m: [nearMob(5, 20, 20)]}}, ['minimap']],
  ['near u only (map count)', {near: {k: 3, u: 4}}, ['minimap']],
  ['near dm (a monster left)', {near: {k: 3, dm: [5]}}, ['minimap']],
  ['near k only (three fields unchanged)', {near: {k: 3}}, []],
  ['near lost only (three fields unchanged)', {near: {k: 3, lost: 2}}, []],
  ['near + POSITION in one frame', {x: 151, near: {k: 3, p: [[150070, 13, 13]]}}, ['location', 'minimap']],
];
for (const [label, f, expected] of WN7_CASES)
  test(`WN-7 ${label} -> ${expected.join(',') || 'no cell'}, onUnknown never called`, () => {
    const unknown = [];
    expectCells(push(nearStart(), f, {options: {onUnknown: paths => unknown.push(...paths)}}).dirty, expected, label);
    assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')} (${label})`);
  });

test('WN-7 NATIVE_FIELDS.near carries derived.near next to the three fields computed from it (W6-D field gate and the model table stay in step)', () => {
  const row = StateApply.NATIVE_FIELDS.near;
  for (const path of ['derived.near', 'derived.monsters', 'derived.players', 'derived.mapPlayerCount'])
    assert.ok(row.includes(path), `MISSING_FIELD:near lacks ${path} (got ${row.join(',')})`);
});

test('WN-7 gone empties near cell by cell (minimap, not ALL); a full is ALL (W6 allows it)', () => {
  const state = nearStart();
  let gone = null;
  const client = StateDelta.createDeltaClient({apply: partial => { gone = partial; }, fullState() {}, reconnect() {}, getState: () => state});
  client.handle('full', {seq: 1, epoch: 'e1', cid: 7, f: {phase: 'IDLE'}});
  client.handle('gone', {seq: 2, epoch: 'e1', cid: 7, r: 'NOT_RESIDENT'});
  const unknown = [];
  const dirty = body(state, gone, {onUnknown: paths => unknown.push(...paths)}).dirty;
  if (dirty === ALL) assert.fail('FULL_REPAINT:gone with near is ALL');
  if (!dirty.has('minimap')) assert.fail(`MISSING_CELL:minimap (gone) got ${[...dirty].join(',')}`);
  assert.deepEqual(unknown, [], `EXTRA_CELL:unknown ${unknown.join(',')} (gone)`);
  const fullBody = StateDelta.project({near: {k: 9, r: 1, u: 1}}, 7, state, true);
  assert.equal(StateApply.dirtyCells(fullBody, state, model(state, fullBody), {full: true}), ALL);
});
