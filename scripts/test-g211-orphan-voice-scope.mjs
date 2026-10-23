// Additional orphan-audit regressions exercise the real voice consumer, not a parallel model.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {requestResponseJson} from '../ops/ro-stack/dashboard/http-read.mjs';
const source = readFileSync(new URL('../ops/ro-stack/dashboard/voice-message-ui.mjs', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '');
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
function fixture() {
  const listeners = {}, reads = [], paints = [], classes = new Set();
  const game = {classList: {contains: name => classes.has(name)}};
  const context = vm.createContext({requestResponseJson, AbortController, setTimeout, clearTimeout,
    stateFetch: () => new Promise((resolve, reject) => reads.push({resolve, reject})),
    document: {readyState: 'loading', hidden: false, addEventListener() {}, querySelector: key => key === '#game' ? game : null},
    window: {addEventListener: (type, callback) => {listeners[type] = callback;}},
    MutationObserver: class {observe() {}}, paints});
  vm.runInContext(source + ';render = (events, reset) => paints.push({events, reset});', context);
  return {listeners, reads, paints, classes, run: code => vm.runInContext(code, context)};
}
test('closed capability push invalidates an older opening response', async () => {
  const f = fixture(); f.run('start()'); await flush();
  f.listeners['native:voice']({detail: {capability: {reason: 'VOICE_NATIVE_UNVERIFIED'}}});
  f.reads[0].resolve({ok: true, json: async () => ({cursor: 1, events: [{voiceId: 'old'}]})}); await flush();
  assert.equal(f.run('open'), false);
  assert.equal(f.paints.some(p => p.events.some(e => e.voiceId === 'old')), false);
  assert.equal(f.run('inFlight'), false);
});
test('social write guards are per operation and release only after an explicit refusal', async () => {
  const f = fixture();
  f.run('globalThis.node = {isConnected: true}; globalThis.applied = 0;');
  const send = () => f.run("writeOnce(node, 'block', () => request('/api/social/blocks', {method: 'POST'}), () => applied++)");
  const first = send(), duplicate = send(); await flush();
  assert.equal(f.reads.length, 1);
  f.reads[0].resolve({ok: false, status: 403, json: async () => ({error: 'refused'})});
  await Promise.all([first, duplicate]);
  const retry = send(); await flush();
  assert.equal(f.reads.length, 2);
  f.reads[1].reject(Error('lost reply')); await retry;
  await send(); assert.equal(f.reads.length, 2, 'unknown delivery stays blocked');
  const other = f.run("writeOnce(node, 'report', () => request('/api/social/voice/id/report', {method: 'POST'}), () => applied++)");
  await flush(); assert.equal(f.reads.length, 3, 'another operation is not locked');
  f.reads[2].resolve({ok: true, json: async () => ({ok: true})}); await other;
  assert.equal(f.run('applied'), 1);
});
test('old social write success cannot paint a new authenticated generation', async () => {
  const f = fixture();
  f.run('globalThis.node = {isConnected: true}; globalThis.applied = 0;');
  const first = f.run("writeOnce(node, 'unblock', () => request('/api/social/blocks/remove', {method: 'POST'}), () => applied++)");
  await flush(); f.run('generation++');
  f.reads[0].resolve({ok: true, json: async () => ({blocks: []})}); await first;
  assert.equal(f.run('applied'), 0);
  const next = f.run("writeOnce(node, 'unblock', () => request('/api/social/blocks/remove', {method: 'POST'}), () => applied++)");
  await flush(); assert.equal(f.reads.length, 2);
  f.reads[1].resolve({ok: true, json: async () => ({blocks: []})}); await next;
  assert.equal(f.run('applied'), 1);
});
test('bfcache restore accepts pushes without reviving the old entry read', async () => {
  const f = fixture(); f.run('start()'); await flush();
  f.listeners.pagehide(); f.listeners.pageshow();
  f.listeners['native:voice']({detail: {cursor: 4, events: [{voiceId: 'new'}]}});
  f.reads[0].resolve({ok: true, json: async () => ({cursor: 1, events: [{voiceId: 'old'}]})}); await flush();
  assert.equal(f.run('cursor'), 4);
  assert.equal(f.reads.length, 1);
  assert.equal(f.paints.some(p => p.events.some(e => e.voiceId === 'old')), false);
});
test('logged-out view does not adopt Native voice or malformed events', () => {
  const f = fixture(); f.classes.add('hidden');
  f.run('start()');
  f.listeners['native:voice']({detail: {cursor: 1, events: [{voiceId: 'other'}]}});
  f.listeners['native:voice']({});
  assert.equal(f.run('open'), false);
  assert.equal(f.paints.length, 0);
  assert.equal(f.reads.length, 0);
});
