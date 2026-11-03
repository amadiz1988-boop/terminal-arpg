import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {mountEmotePicker} from '../ops/ro-stack/dashboard/chat-emotes.mjs';
import {EMOTION_CATALOG} from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const read = file => readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
function element() {
  const classes = new Set(), node = {dataset: {}, children: [], textContent: '', scrollHeight: 0,
    append(...items) {this.children.push(...items);}, replaceChildren(...items) {this.children = items;},
    setAttribute() {}, remove() {}, querySelector() {return element();}, querySelectorAll() {return [];}, focus() {}};
  node.classList = {contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, on) => on ? classes.add(c) : classes.delete(c)};
  return node;
}
test('emote observes before admission and leaves unknown command pending', async () => {
  const nodes = new Map(), pending = new Map(), order = []; let reject;
  const $ = key => {if (!nodes.has(key)) nodes.set(key, element()); return nodes.get(key);};
  const picker = mountEmotePicker({$, doc: {createElement: element}, show() {}, pendingChatRows: pending,
    randomUUID: () => 'id', socialNode: element, errorText: x => x,
    scope: () => ({isCurrent: () => true}), trackChatCommand: () => {order.push('observe');},
    state: () => ({capabilities: {emotion: {outbound: true, inbound: true}}, transportReady: true, prerequisites: true}),
    api: (_url, options) => {order.push('post'); assert.equal(options.command, true); return new Promise((_r, j) => {reject = j;});}});
  const work = picker.send(EMOTION_CATALOG[0]); await flush();
  assert.deepEqual(order, ['observe', 'post']);
  reject(Object.assign(Error('lost'), {code: 'REQUEST_TIMEOUT', acceptanceUnknown: true})); await work;
  assert.equal(pending.size, 1); assert.match($('#chatStatus').textContent, /確認|未定/);
});

test('observability upload is headers-only and aborts a stalled transport', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const listeners = {}, calls = [];
  const source = read('player-web-observability.js').replace(/import\('[^']*http-read\.mjs[^']*'\)/g, 'Promise.resolve(http)');
  const c = vm.createContext({http, AbortController, setTimeout, clearTimeout, setInterval: () => 0,
    location: {pathname: '/', hash: ''}, document: {visibilityState: 'visible'}, performance: {getEntriesByType: () => []},
    requestAnimationFrame() {}, addEventListener: (name, fn) => {listeners[name] = fn;},
    __webExperienceTelemetryConfig: {enabled: true, eligible: true},
    fetch: (_url, options) => {calls.push(options); return new Promise(() => {});}});
  loadDashboardCore({files: ['command-tracking'], context: c});
  vm.runInContext(source, c); c.playerWebObservability.record('HTTP_API', 'duration', 1); listeners.click(); await flush();
  assert.equal(calls.length, 1); t.mock.timers.tick(12_000); await flush();
  assert.equal(calls[0].signal?.aborted, true);
});
