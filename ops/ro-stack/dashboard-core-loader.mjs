// G8L-211: the one place that knows which dashboard core classic scripts exist, what each needs first, and what each leaves behind.
// Node-side consumers (tests, fixtures) name the globals they want; file names and load order live only in CORE_SCRIPTS.
// The browser keeps its own <script> order in index.html / service-push.mjs; test-dashboard-core-manifest.mjs pins that order to this table.
// Default is a private vm context: nothing is written to this node process's globalThis (11/03 #529 hang: a server-side import of
// state-delta.js leaked globalThis.StateDelta.commands into another test). mode 'process-global' is the only exception.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';

// name -> file, scripts that must run first, and what must exist afterwards ('Global' or 'Global.key').
// Key order is the browser order (index.html); resolveOrder keeps it, so it is the tie-break for independent scripts.
export const CORE_SCRIPTS = Object.freeze({
  'skill-family': {file: 'skill-family.js', requires: [], provides: ['StateDelta', 'StateDelta.createSkillReducer', 'StateDelta.skillModel', 'StateDelta.skillFamily']},
  'state-delta': {file: 'state-delta.js', requires: ['skill-family'], provides: ['ReasonText', 'StateDelta.connectionHealth', 'StateDelta.project', 'StateDelta.createDeltaClient',
    'StateDelta.createStreamSession', 'StateDelta.createResubscriber', 'StateDelta.createCommandBus', 'StateDelta.commandOutcome', 'StateDelta.commands', 'StateDelta.SUPPLY_LABEL',
    'StateDelta.COMMAND_OUTCOME_TEXT', 'StateDelta.automationReasonText']},
  'supply-travel-guard': {file: 'supply-travel-guard.js', requires: [], provides: ['SupplyTravelGuard']},
  'state-delta-view': {file: 'state-delta-view.js', requires: ['state-delta'], provides: ['StateDelta.createLabelHold', 'StateDelta.traceStatePush', 'StateDelta.createFullWait',
    'StateDelta.logPositionLabel', 'StateDelta.pushedValueOmitted', 'StateDelta.withoutOmittedFields']},
  'command-tracking': {file: 'command-tracking.js', requires: [], provides: ['CommandTracking']},
  'state-delta-commands': {file: 'state-delta-commands.js', requires: ['state-delta', 'command-tracking'], provides: ['StateDelta.pressLocked', 'StateDelta.heldPressNotice',
    'StateDelta.createCommandReplay', 'StateDelta.followResult', 'StateDelta.settleAutomationCommand', 'StateDelta.raceItemCommand', 'StateDelta.itemRefusalText',
    'StateDelta.serverReasonText']},
  // Not a <script> in index.html yet (W6-B); still a classic script that tests run in a vm.
  'state-apply': {file: 'state-apply.js', requires: [], provides: ['StateApply']},
});

const DASHBOARD_DIR = new URL('./dashboard/', import.meta.url);
// What the pages give a core script that the vm does not: enough for the pure parts, nothing that touches a screen.
const privateContext = () => vm.createContext({console, setTimeout, clearTimeout});
const loadedByContext = new WeakMap();

// rAthena npc_addsrcfile: a name appears once; the table, not the caller, decides the order. Requirements are pulled in first.
export function resolveOrder(names, table = CORE_SCRIPTS, {autoRequires = true} = {}) {
  const wanted = new Set();
  const want = (name, trail = []) => {
    if (!Object.hasOwn(table, name)) throw new Error(`dashboard core: unknown script "${name}" (known: ${Object.keys(table).join(', ')})`);
    if (trail.includes(name)) throw new Error(`dashboard core: requires cycle ${[...trail, name].join(' > ')}`);
    if (wanted.has(name)) return;
    if (autoRequires) for (const need of table[name].requires) want(need, [...trail, name]);
    wanted.add(name);
  };
  for (const name of names) want(name);
  return Object.keys(table).filter(name => wanted.has(name));
}

const read = (spec, fallback) => {
  if (spec == null || spec === '') return readFileSync(fallback, 'utf8');
  if (typeof spec === 'object' && !(spec instanceof URL) && 'source' in spec) return String(spec.source);
  return readFileSync(typeof spec === 'object' && !(spec instanceof URL) ? spec.file : spec, 'utf8');
};
const present = (root, path) => path.split('.').reduce((at, key) => (at == null ? undefined : at[key]), root) !== undefined;

// files: core script names. context: a vm context (or a plain object, contextified like vm.runInNewContext does); omitted = a new private one.
// overrides: {name: path | URL | {file} | {source}} run that text instead of the repo file (mutation runs). Falsy entries are ignored.
// autoRequires: false loads exactly the named scripts (the table still orders them). The LSC uses it where a test never loaded a requirement
// (99 contexts load state-delta without skill-family; adding it changes StateDelta.project output), so migration changes no behaviour.
// mode 'process-global': run in this process's globalThis, once per name, for the few tests that must see the real import chain.
// table/root: only the loader's own tests pass them (a fake core script proves "add one row, change no caller").
/**
 * @typedef {{file: string, requires: string[], provides: string[]}} CoreRow
 * @param {{files: string[], context?: object, overrides?: Record<string, unknown>, mode?: 'private' | 'process-global', autoRequires?: boolean,
 *   table?: Record<string, CoreRow>, root?: URL | string}} options
 * @returns {{context: any, order: string[], StateDelta: any, CommandTracking: any, SupplyTravelGuard: any, StateApply: any}}
 */
export function loadDashboardCore({files, context, overrides = {}, mode = 'private', autoRequires = true, table = CORE_SCRIPTS, root = DASHBOARD_DIR} = {}) {
  if (!Array.isArray(files)) throw new TypeError('loadDashboardCore: files must be an array of core script names');
  const order = resolveOrder(files, table, {autoRequires});
  const base = root instanceof URL ? root : new URL(pathToFileURL(root).href.replace(/\/?$/, '/'));
  const processGlobal = mode === 'process-global';
  if (!processGlobal && mode !== 'private') throw new Error(`loadDashboardCore: unknown mode "${String(mode)}"`);
  if (processGlobal && context) throw new Error('loadDashboardCore: process-global mode takes no context');
  const target = processGlobal ? globalThis : context ?? privateContext();
  if (!processGlobal && !vm.isContext(target)) vm.createContext(target);
  const done = processGlobal ? (loadedByContext.get(globalThis) ?? loadedByContext.set(globalThis, new Set()).get(globalThis)) : (loadedByContext.get(target) ?? loadedByContext.set(target, new Set()).get(target));
  for (const name of order) {
    if (done.has(name)) continue;
    // A requirement the caller did not ask for is skipped when the context already has it (a test may have run its own, edited
    // copy of that script by hand). A script the caller named runs unless this loader already ran it in that context.
    if (!files.includes(name) && table[name].provides.every(path => present(processGlobal ? globalThis : target, path))) { done.add(name); continue; }
    const fallback = new URL(table[name].file, base);   // a URL, like the tests' own readFileSync(new URL(...)), so in-memory mutation hooks see the same key
    const source = read(overrides[name], fallback);
    if (processGlobal) vm.runInThisContext(source, {filename: fileURLToPath(fallback)}); else vm.runInContext(source, target, {filename: fileURLToPath(fallback)});
    done.add(name);
    // A script that did not leave what the table promises is a loader/table bug, not something each consumer should guard against.
    const root0 = processGlobal ? globalThis : target;
    const missing = table[name].provides.filter(path => !present(root0, path));
    if (missing.length && !overrides[name]) throw new Error(`dashboard core: ${table[name].file} did not provide ${missing.join(', ')}`);
  }
  const globals = processGlobal ? globalThis : target;
  return {context: processGlobal ? null : target, order, StateDelta: globals.StateDelta, CommandTracking: globals.CommandTracking,
    SupplyTravelGuard: globals.SupplyTravelGuard, StateApply: globals.StateApply};
}
