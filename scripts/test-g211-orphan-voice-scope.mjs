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
test('logged-out view does not adopt Native voice or malformed events', () => {
  const f = fixture(); f.classes.add('hidden');
  f.run('start()');
  f.listeners['native:voice']({detail: {cursor: 1, events: [{voiceId: 'other'}]}});
  f.listeners['native:voice']({});
  assert.equal(f.run('open'), false);
  assert.equal(f.paints.length, 0);
  assert.equal(f.reads.length, 0);
});
