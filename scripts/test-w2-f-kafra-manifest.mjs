import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const source = name => readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8');
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const flush = async () => {for (let i = 0; i < 30; i++) await Promise.resolve();};
function fixture(fetch) {
  const timers = new Map(), mounts = []; let next = 0, entry;
  const context = vm.createContext({AbortController, fetch,
    document: {querySelector: () => ({})},
    KafraController: class {open() {} detach() {}},
    registerServiceEntry: (name, handlers) => {assert.equal(name, 'KAFRA'); entry = handlers;},
    kafraSurface: (_controller, data) => ({data}), openSurface: (...args) => mounts.push(args), closeSurface() {},
    setTimeout: (callback, delay) => {timers.set(++next, {callback, delay}); return next;},
    clearTimeout: id => timers.delete(id)});
  loadDashboardCore({files: ['command-tracking'], context: context});
  const text = source('kafra-surface.mjs'), start = text.indexOf('export function mountKafra(){');
  assert.ok(start >= 0);
  vm.runInContext(text.slice(start).replace('export function', 'function') + ';mountKafra();', context);
  return {entry, mounts, timers, expire() {
    assert.equal(timers.size, 1, 'manifest headers and body share one complete deadline');
    const {callback, delay} = [...timers.values()][0]; assert.ok(delay > 0 && delay <= 12000); callback();
  }};
}
for (const stage of ['headers', 'body']) test(`Kafra presentation manifest ${stage} settles and cannot mount late`, async () => {
  const late = deferred(); let signal, bodies = 0;
  const response = {ok: true, json: () => {bodies++; return stage === 'body' ? late.promise : Promise.resolve({themes: []});}};
  const f = fixture((_url, options) => {signal = options?.signal; return stage === 'headers' ? late.promise : Promise.resolve(response);});
  const work = f.entry.mount({host: {}, snapshot: {}, isCurrent: () => true, pending: true});
  const result = work.then(value => ({value}), error => ({error}));
  await flush(); f.expire();
  assert.equal((await result).error?.name, 'TimeoutError');
  assert.equal(signal.aborted, true); assert.equal(f.timers.size, 0); assert.equal(f.mounts.length, 0);
  late.resolve(stage === 'headers' ? response : {themes: []}); await flush();
  assert.equal(bodies, stage === 'headers' ? 0 : 1); assert.equal(f.mounts.length, 0); assert.equal(f.timers.size, 0);
});
test('Kafra presentation manifest is shared, cleans on success and rejects stale consumer adoption', async () => {
  const late = deferred(); let calls = 0;
  const f = fixture(async () => {calls++; return {ok: true, json: () => late.promise};});
  const old = f.entry.mount({host: {}, snapshot: {}, isCurrent: () => false, pending: true});
  const current = f.entry.mount({host: {}, snapshot: {}, isCurrent: () => true, pending: true});
  late.resolve({themes: []});
  assert.equal(await old, undefined); assert.equal(typeof await current, 'function');
  assert.equal(calls, 1); assert.equal(f.mounts.length, 1); assert.equal(f.timers.size, 0);
});
