import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
const source = readFileSync(new URL('../ops/ro-stack/dashboard/player-web-observability.js', import.meta.url), 'utf8');
const tracking = readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};
function fixture() {
  let resolveModule, imports = 0, requests = 0;
  const module = new Promise(resolve => {resolveModule = resolve;});
  const listeners = new Map(), timers = new Map(); let n = 0;
  const c = vm.createContext({AbortController, console,
    setTimeout: (callback, ms) => {timers.set(++n, {callback, ms}); return n;}, clearTimeout: id => timers.delete(id),
    setInterval() {}, requestAnimationFrame() {}, performance: {getEntriesByType: () => []},
    sessionStorage: {getItem: () => 's'}, location: {pathname: '/', hash: ''}, document: {visibilityState: 'visible'},
    addEventListener: (event, callback) => {const rows = listeners.get(event) ?? []; rows.push(callback); listeners.set(event, rows);},
    loadModule: () => {imports++; return module;},
    fetch: async () => {requests++; return {ok: true, status: 202};},
    __webExperienceTelemetryConfig: {enabled: true, eligible: true},
    stateWriter: {token: () => 'a', isCurrent: () => true}});
  vm.runInContext(tracking, c);
  vm.runInContext(source.replace(/import\('\/http-read\.mjs[^']*'\)/g, 'loadModule()'), c);
  return {c, timers, requests: () => requests, imports: () => imports,
    fire() {c.playerWebObservability.record('SSE', 'received', 1); for (const listener of listeners.get('click') ?? []) listener();},
    resolveModule() {resolveModule(http);}};
}

test('telemetry deadline begins before module import; a late import cannot start headers transport', async () => {
  const f = fixture(); f.fire(); await flush();
  assert.equal(f.imports(), 1); assert.equal(f.requests(), 0);
  assert.equal(f.timers.size, 1, 'one finite outer deadline must already be active while import is pending');
  for (const timer of [...f.timers.values()]) {assert.ok(timer.ms > 0 && timer.ms <= 12000); timer.callback();}
  await flush(); f.resolveModule(); await flush();
  assert.equal(f.requests(), 0, 'late import must not send old telemetry after its deadline');
  assert.equal(f.timers.size, 0);
});

for (const invalidate of ['writer', 'token']) test(`telemetry pending module cannot start transport after ${invalidate} changes`, async () => {
  const f = fixture(); f.fire(); await flush(); assert.equal(f.imports(), 1);
  if (invalidate === 'writer') f.c.stateWriter = {...f.c.stateWriter};
  else f.c.stateWriter.token = () => 'b';
  f.resolveModule(); await flush();
  assert.equal(f.requests(), 0, 'deferred telemetry still belongs to its original writer identity/token');
});
