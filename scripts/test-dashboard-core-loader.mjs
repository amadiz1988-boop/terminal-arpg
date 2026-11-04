// Unit layer of the dashboard core loader (ops/ro-stack/dashboard-core-loader.mjs): one table decides file names, order and
// dependencies; callers name globals. Rule under test: "adding or reordering a core script is a one-table change".
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CORE_SCRIPTS, loadDashboardCore, resolveOrder} from '../ops/ro-stack/dashboard-core-loader.mjs';
import {loadDashboardCore as viaTestWrapper} from './lib/load-dashboard-core.mjs';

const ctx = () => vm.createContext({console, setTimeout, clearTimeout});

test('order comes from the table, not from the caller; requirements are pulled in; each name once', () => {
  assert.deepEqual(resolveOrder(['state-delta-commands', 'skill-family', 'state-delta-commands']),
    ['skill-family', 'state-delta', 'command-tracking', 'state-delta-commands']);
  assert.deepEqual(resolveOrder(['state-delta-view', 'state-delta'], CORE_SCRIPTS, {autoRequires: false}), ['state-delta', 'state-delta-view']);
  assert.deepEqual(resolveOrder(['state-delta'], CORE_SCRIPTS, {autoRequires: false}), ['state-delta']);
  assert.equal(viaTestWrapper, loadDashboardCore, 'the test-side module re-exports the one loader');
});

test('unknown names and cycles are refused instead of guessed', () => {
  assert.throws(() => loadDashboardCore({files: ['not-a-core']}), /unknown script "not-a-core"/);
  assert.throws(() => resolveOrder(['a'], {a: {file: 'a.js', requires: ['b'], provides: []}, b: {file: 'b.js', requires: ['a'], provides: []}}), /requires cycle a > b > a/);
  assert.throws(() => loadDashboardCore({files: 'state-delta'}), /files must be an array/);
});

test('unknown option keys are refused with the allowed keys before loading anything', () => {
  for (const key of ['mode', 'autoRequire', 'contex', 'typo', Symbol('option')]) {
    const context = {setTimeout, clearTimeout};
    const options = {files: ['state-delta'], context};
    Object.defineProperty(options, key, {value: key === 'mode' ? 'process-global' : undefined});
    assert.throws(() => loadDashboardCore(options), error => {
      assert.ok(error instanceof TypeError);
      assert.ok(error.message.includes(String(key)), 'the unknown key is identified');
      assert.match(error.message, /allowed keys: files, context, overrides, autoRequires, table, root/);
      return true;
    }, `unknown option ${String(key)} must throw`);
    assert.equal(vm.isContext(context), false, 'invalid options have no context side effects');
    assert.equal(context.StateDelta, undefined);
  }
});

test('all known option keys still load the requested script in the caller context', () => {
  const context = ctx();
  const loaded = loadDashboardCore({files: ['state-delta'], context, overrides: {}, autoRequires: false,
    table: CORE_SCRIPTS, root: new URL('../ops/ro-stack/dashboard/', import.meta.url)});
  assert.equal(loaded.context, context);
  assert.deepEqual(loaded.order, ['state-delta']);
  assert.equal(typeof loaded.StateDelta.project, 'function');
  assert.equal(loaded.StateDelta.skillFamily, undefined);
});

test('private context by default: the node process gets no dashboard global', () => {
  const before = Object.keys(globalThis).sort();
  const loaded = loadDashboardCore({files: ['state-delta-commands']});
  assert.deepEqual(Object.keys(globalThis).sort(), before);
  assert.equal(typeof loaded.StateDelta.followResult, 'function');
  assert.equal(typeof loaded.CommandTracking.scope, 'function');
  assert.equal(globalThis.StateDelta, undefined);
});

test('a caller context (vm context or plain object) is used as given, and a name loads once per context', () => {
  const plain = {console, setTimeout, clearTimeout};
  loadDashboardCore({files: ['state-delta', 'state-delta-view'], context: plain, autoRequires: false});
  assert.equal(typeof plain.StateDelta.createLabelHold, 'function', 'a plain object is contextified like vm.runInNewContext does');
  const first = plain.StateDelta;
  loadDashboardCore({files: ['state-delta'], context: plain, autoRequires: false});
  assert.equal(plain.StateDelta, first, 'second request for a loaded name is a no-op');
  const shared = ctx();
  loadDashboardCore({files: ['command-tracking'], context: shared});
  const tracking = shared.CommandTracking;
  loadDashboardCore({files: ['command-tracking'], context: shared});
  assert.equal(shared.CommandTracking, tracking);
});

test('autoRequires false loads exactly the named scripts (the LSC keeps what each test loaded before)', () => {
  const bare = ctx();
  loadDashboardCore({files: ['state-delta'], context: bare, autoRequires: false});
  assert.equal(bare.StateDelta.skillFamily, undefined, 'state-delta alone does not add skill-family');
  const full = ctx();
  loadDashboardCore({files: ['state-delta'], context: full});
  assert.equal(typeof full.StateDelta.skillFamily, 'object', 'by default the requirement comes along');
});

test('a requirement the context already has (hand-loaded, edited copy) is not run over it', () => {
  const page = ctx();
  const dashboard = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
  vm.runInContext(dashboard('skill-family.js'), page);
  vm.runInContext(`${dashboard('state-delta.js')}\n;globalThis.StateDelta.EDITED = true;`, page);
  loadDashboardCore({files: ['state-delta-view'], context: page});
  assert.equal(page.StateDelta.EDITED, true, 'required state-delta was already present, so it was not replaced');
  assert.equal(typeof page.StateDelta.createLabelHold, 'function');
});

test('provides are verified after each script: a script that leaves less than the table promises throws', () => {
  const dir = mkdtempSync(join(tmpdir(), 'core-loader-'));
  try {
    writeFileSync(join(dir, 'half.js'), '(function (root) { root.Half = {a: 1}; })(globalThis);');
    const table = {half: {file: 'half.js', requires: [], provides: ['Half', 'Half.b']}};
    assert.throws(() => loadDashboardCore({files: ['half'], table, root: dir}), /half\.js did not provide Half\.b/);
    // overrides are mutation runs: they may legitimately break a promise, so the check does not mask the mutant
    assert.doesNotThrow(() => loadDashboardCore({files: ['half'], table, root: dir, overrides: {half: {source: 'globalThis.Half = {}'}}}));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('adding a core script is one table row: callers do not change (rAthena npc_addsrcfile: the list orders, callers only name)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'core-loader-'));
  try {
    for (const name of ['skill-family.js', 'state-delta.js']) copyFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), join(dir, name));
    writeFileSync(join(dir, 'fake-core.js'), '(function (root) { root.StateDelta = {...root.StateDelta, fakeCore: () => typeof root.StateDelta.project}; })(globalThis);');
    const table = {...CORE_SCRIPTS, 'fake-core': {file: 'fake-core.js', requires: ['state-delta'], provides: ['StateDelta.fakeCore']}};
    // the call every existing consumer makes is untouched by the longer table
    assert.equal(typeof loadDashboardCore({files: ['state-delta'], table, root: dir}).StateDelta.project, 'function');
    const fake = loadDashboardCore({files: ['fake-core'], table, root: dir});
    assert.equal(fake.StateDelta.fakeCore(), 'function', 'requirements were loaded first, then the new script');
    assert.deepEqual(fake.order, ['skill-family', 'state-delta', 'fake-core']);
    assert.throws(() => loadDashboardCore({files: ['fake-core']}), /unknown script "fake-core"/, 'a script that is not in the table is refused');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('overrides replace one script (mutation runs) by path, URL or source; falsy entries mean "no override"', () => {
  const marked = loadDashboardCore({files: ['supply-travel-guard'], overrides: {'supply-travel-guard': {source: 'globalThis.SupplyTravelGuard = {mutant: true};'}}});
  assert.deepEqual({...marked.SupplyTravelGuard}, {mutant: true});
  const real = loadDashboardCore({files: ['supply-travel-guard'], overrides: {'supply-travel-guard': undefined}});
  assert.equal(real.SupplyTravelGuard.mutant, undefined);
  assert.equal(loadDashboardCore({files: ['supply-travel-guard'], overrides: {'supply-travel-guard': ''}}).SupplyTravelGuard.mutant, undefined);
});
