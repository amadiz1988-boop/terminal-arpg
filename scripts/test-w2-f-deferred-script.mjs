import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const app = playerPageSource();
function fixture() {
  const scripts = [], timers = new Map(); let next = 0;
  const context = vm.createContext({document: {
    createElement: () => ({remove() {this.removed = true;}}), head: {append: script => scripts.push(script)},
  }, setTimeout: (callback, delay) => {timers.set(++next, {callback, delay}); return next;},
  clearTimeout: id => timers.delete(id)});
  loadDashboardCore({files: ['command-tracking'], context: context});
  const start = app.indexOf('const deferredScriptPromises = new Map();') >= 0
    ? app.indexOf('const deferredScriptPromises = new Map();') : app.indexOf('function loadDeferredScript(');
  const end = app.indexOf('\nasync function loadCharacterSelectionAssets', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(app.slice(start, end), context);
  return {scripts, timers, load: () => vm.runInContext("loadDeferredScript('/asset.js?v=1')", context)};
}
test('deferred script deadline settles a silent native load once and releases handlers', async () => {
  const f = fixture(), work = f.load(), rejection = assert.rejects(work, /延後載入/);
  assert.equal(f.timers.size, 1, 'native script loading needs a bounded deadline');
  const [{callback, delay}] = f.timers.values();
  assert.ok(delay > 0 && delay <= 12000);
  const script = f.scripts[0], late = script.onload;
  callback();
  await rejection;
  assert.equal(f.timers.size, 0);
  assert.equal(script.onload, null); assert.equal(script.onerror, null);
  assert.equal(script.removed, true);
  late();
  assert.equal(f.load(), work, 'a failed shared load must not silently retry');
  assert.equal(f.scripts.length, 1);
});
for (const failure of [false, true]) test(`deferred script ${failure ? 'error' : 'success'} releases its deadline and handlers`, async () => {
  const f = fixture(), work = f.load(), result = failure ? assert.rejects(work, /延後載入/) : work;
  assert.equal(f.load(), work, 'concurrent callers share one load');
  const script = f.scripts[0], complete = failure ? script.onerror : script.onload;
  complete(); await result;
  assert.equal(script.onload, null); assert.equal(script.onerror, null);
  assert.equal(f.timers.size, 0);
  complete();
  assert.equal(f.scripts.length, 1);
});
