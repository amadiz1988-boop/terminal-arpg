import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {mountLoginRegister} from '../ops/ro-stack/dashboard/login-register.mjs';
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(setImmediate);};
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
function documentFixture() {
  const nodes = new Map(), window = new EventTarget();
  const doc = {defaultView: window, querySelector(selector) {
    if (!nodes.has(selector)) {
      const node = new EventTarget();
      Object.assign(node, {value: '', dataset: {}, required: false, disabled: false, textContent: '', focus() {}, classList: {toggle() {}}});
      nodes.set(selector, node);
    }
    return nodes.get(selector);
  }};
  return {doc, window, nodes};
}
for (const stage of ['headers', 'body']) test(`login options ${stage} deadline aborts transport and cannot adopt a late switch`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const h = documentFixture(), pending = deferred(), calls = [];
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/login-register.mjs', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');
  vm.runInNewContext(source, {...http, document: h.doc, window: h.window, AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {calls.push({url, options}); return stage === 'headers' ? pending.promise : {ok: true, json: () => pending.promise};}});
  await flush(); t.mock.timers.tick(12_000); await flush();
  assert.equal(calls.length, 1); assert.equal(calls[0].options.signal?.aborted, true);
  pending.resolve(stage === 'headers' ? {ok: true, json: async () => ({passwordLoginEnabled: false})} : {passwordLoginEnabled: false});
  await flush(); assert.equal(h.window.GhostIslandLoginRegister.enabled, true);
});
for (const boundary of ['submit', 'pagehide', 'explicit-switch', 'remount']) test(`login options cannot revive after ${boundary}`, async () => {
  const h = documentFixture(), pending = deferred(); let firstOptions;
  const old = mountLoginRegister(h.doc, {adapter: {options: options => {firstOptions = options; return pending.promise;}}});
  if (boundary === 'submit') h.doc.querySelector('#loginForm').dispatchEvent(new Event('submit'));
  if (boundary === 'pagehide') h.window.dispatchEvent(new Event('pagehide'));
  if (boundary === 'explicit-switch') old.applyEnabled(true);
  const current = boundary === 'remount' ? mountLoginRegister(h.doc, {adapter: {options: async () => ({passwordLoginEnabled: true})}}) : old;
  pending.resolve({passwordLoginEnabled: false}); await flush();
  assert.equal(current.enabled, true); assert.equal(h.doc.querySelector('#loginForm').dataset.passwordLogin, 'on');
  assert.equal(firstOptions?.signal?.aborted, true, 'the obsolete options request must be canceled');
});

test('login options unavailability keeps the configured switch without an unhandled rejection', async () => {
  const h = documentFixture();
  const controller = mountLoginRegister(h.doc, {adapter: {options: async () => {throw Error('offline');}}});
  await flush(); assert.equal(controller.enabled, true);
});
