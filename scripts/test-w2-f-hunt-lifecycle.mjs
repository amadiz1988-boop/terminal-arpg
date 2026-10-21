import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as model from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import * as alloc from '../ops/ro-stack/dashboard/supply-weight-alloc.mjs';
import * as ui from '../ops/ro-stack/dashboard/supply-weight-ui.mjs';
import * as api from '../ops/ro-stack/dashboard/supply-weight-api.mjs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {clone, defaultCanonicalConfig} from '../ops/ro-stack/dashboard/config-schema.mjs';
const source = readFileSync(new URL('../ops/ro-stack/dashboard/hunt-settings.js', import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
const deferred = () => {let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {promise, resolve, reject};};
const payload = () => ({config: defaultCanonicalConfig(0), execution: {editable: true,
  capabilities: {'supply.weightTriggerPercent': 'SUPPORTED'}}});
function element() {
  const events = new EventTarget(), listeners = [];
  return {dataset: {}, isConnected: true, innerHTML: '', listeners, removeCalls: 0,
    addEventListener(type, callback, options) {listeners.push({type, callback, options}); events.addEventListener(type, callback, options);},
    removeEventListener(type, callback, options) {events.removeEventListener(type, callback, options);},
    remove() {this.removeCalls++; this.isConnected = false;},
    querySelectorAll: () => [], querySelector: () => null};
}
function fixture(adapter) {
  const root = element(), children = [], controller = new AbortController();
  const c = vm.createContext({...model, ...alloc, ...ui, ...api, ...http, clone, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ok: true, json: async () => ({jobs: {}})}),
    window: {dispatchEvent() {}, addEventListener() {}, removeEventListener() {}}, Event,
    document: {createElement: element, body: {append: node => children.push(node)}}, root, adapter, scope: {
      signal: controller.signal, isCurrent: () => !controller.signal.aborted}, getContext: () => ({characterId: 1})});
  vm.runInContext(source.replace(/^import[\s\S]*?from '[^']+';\r?\n/gm, '')
    .replace('return { load', 'return { save, load'), c);
  const instance = vm.runInContext('create(root, getContext, adapter, scope)', c);
  return {c, root, children, controller, instance};
}
for (const stage of ['headers', 'body']) test(`config ${stage} has one bounded lifecycle despite ignored abort`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const original = globalThis.fetch; let signal, settled = false;
  globalThis.fetch = async (_url, options) => {signal = options.signal; return stage === 'headers' ? new Promise(() => {}) :
    {ok: true, json: () => new Promise(() => {})};};
  try {
    const work = api.createFetchAdapter().getConfig().catch(() => {settled = true;}); await flush();
    t.mock.timers.tick(12_000); await flush();
    assert.equal(settled, true, 'headers and body must share the deadline'); assert.equal(signal.aborted, true); await work;
  } finally {globalThis.fetch = original;}
});
test('hunt load cannot adopt success after its account scope ends', async () => {
  const read = deferred(), f = fixture({getConfig: () => read.promise});
  const work = f.instance.load(); f.controller.abort(); f.root.innerHTML = 'new account';
  read.resolve(payload()); await work; assert.equal(f.root.innerHTML, 'new account');
});
test('hunt load cannot adopt failure after its account scope ends', async () => {
  const read = deferred(), f = fixture({getConfig: () => read.promise});
  const work = f.instance.load(); f.controller.abort(); f.root.innerHTML = 'new account';
  read.reject(Error('old load')); await work; assert.equal(f.root.innerHTML, 'new account');
});
test('hunt older read cannot replace a newer read', async () => {
  const reads = [deferred(), deferred()]; let at = 0;
  const f = fixture({getConfig: () => reads[at++].promise});
  const first = f.instance.load(), second = f.instance.load();
  reads[1].resolve(payload()); await second; const current = f.root.innerHTML;
  reads[0].reject(Error('old load')); await first; assert.equal(f.root.innerHTML, current);
});
test('hunt unknown save is not called unsaved and cannot be repeated', async () => {
  let writes = 0;
  const f = fixture({getConfig: async () => payload(), putConfig: async () => {writes++; throw Object.assign(Error('lost'), {code: 'REQUEST_TIMEOUT'});}});
  await f.instance.load(); await f.instance.save();
  assert.match(f.root.innerHTML, /結果未定|結果確認中/); assert.doesNotMatch(f.root.innerHTML, /設定未儲存/);
  await f.instance.save(); assert.equal(writes, 1, 'unknown mutation must not be repeated');
});
test('hunt dispose releases root and sheet listeners and removes its host exactly once', async () => {
  const f = fixture({getConfig: async () => payload()}); await f.instance.load();
  f.instance.dispose(); f.instance.dispose();
  const active = node => node.listeners.filter(listener => !listener.options?.signal?.aborted);
  assert.equal(active(f.root).length, 0, 'disposed root must not retain interaction handlers');
  assert.equal(active(f.children[0]).length, 0, 'disposed sheet must not retain interaction handlers');
  assert.equal(f.children[0].removeCalls, 1, 'host cleanup must run once');
});
test('hunt conflict read and late save cannot touch another account', async () => {
  const write = deferred(); let reads = 0;
  const f = fixture({getConfig: async () => {reads++; return payload();}, putConfig: () => write.promise});
  await f.instance.load(); const work = f.instance.save(); f.controller.abort(); f.root.innerHTML = 'new account';
  write.reject(new api.ConfigApiError(409, {code: 'CONFIG_REVISION_CONFLICT'})); await work;
  assert.equal(reads, 1, 'stale conflict must not start another account read'); assert.equal(f.root.innerHTML, 'new account');
});
