import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {mountEmotePicker} from '../ops/ro-stack/dashboard/chat-emotes.mjs';
import {EMOTION_CATALOG} from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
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

for (const stage of ['headers', 'body']) test(`voice request ${stage} has a finite lifecycle`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const source = read('voice-message-ui.mjs').replace(/^import .*;\r?\n/gm, '');
  let settled = false, signal;
  const c = vm.createContext({requestResponseJson: http.requestResponseJson, setTimeout, clearTimeout, AbortController,
    stateFetch: async (_url, options) => {signal = options.signal; return stage === 'headers' ? new Promise(() => {}) : {ok: true, json: () => new Promise(() => {})};}});
  vm.runInContext(source, c);
  const work = vm.runInContext("request('/api/social/blocks')", c).catch(() => {settled = true;}); await flush();
  t.mock.timers.tick(12_000); await flush();
  assert.equal(settled, true); assert.equal(signal.aborted, true); await work;
});

test('late voice block-list read cannot render after its panel closes', async () => {
  const source = read('voice-message-ui.mjs').replace(/^import .*;\r?\n/gm, '');
  let resolve, renders = 0;
  const panel = {open: true, append() {}, className: ''};
  const feed = {before() {}};
  const c = vm.createContext({requestResponseJson: http.requestResponseJson, AbortController, setTimeout, clearTimeout,
    document: {readyState: 'loading', addEventListener() {}, querySelector: key => key === '#chatFeed' ? feed : null, createElement: () => panel},
    stateFetch: () => new Promise(r => {resolve = r;})});
  vm.runInContext(source + ';renderBlocks = () => {renders++;};globalThis.panel = ensureBlockPanel();', Object.assign(c, {renders: 0}));
  const work = c.panel.ontoggle(); await flush(); c.panel.open = false;
  resolve({ok: true, json: async () => ({blocks: [{name: 'old'}]})}); await work;
  renders = c.renders; assert.equal(renders, 0);
});

function voiceFeedFixture() {
  const listeners = {}, documentListeners = {}, observers = [], reads = [], paints = [];
  const nodes = {'#game': element(), '#chatStatus': element(), '#chatFeed': {...element(), before() {}}, '#voiceRecord': element()};
  const c = vm.createContext({requestResponseJson: http.requestResponseJson, AbortController, setTimeout, clearTimeout,
    encodeURIComponent, queueMicrotask, Option: class {constructor(text, value) {this.textContent = text; this.value = value;}},
    window: {addEventListener: (type, fn) => {listeners[type] = fn;}},
    MutationObserver: class {constructor(callback) {this.callback = callback;} observe(node) {observers.push({node, callback: this.callback});}},
    document: {readyState: 'loading', hidden: false, addEventListener: (type, callback) => {documentListeners[type] = callback;}, querySelector: key => nodes[key] ?? null, createElement: () => {
      const node = element(); node.isConnected = true; node.contains = child => node.children.includes(child); return node;
    }},
    stateFetch: () => new Promise((resolve, reject) => {reads.push({resolve, reject});})});
  vm.runInContext(read('voice-message-ui.mjs').replace(/^import .*;\r?\n/gm, '') +
    ';render = (events, reset) => paints.push({events, reset});', Object.assign(c, {paints}));
  return {c, listeners, documentListeners, observers, reads, paints, nodes, run: text => vm.runInContext(text, c)};
}
test('Native voice push cannot be overwritten by an older feed read', async () => {
  const f = voiceFeedFixture(); f.run('start()'); await flush();
  f.listeners['native:voice']({detail: {cursor: 10, events: [{voiceId: 'new'}], reset: true}});
  f.reads[0].resolve({ok: true, json: async () => ({cursor: 1, events: [{voiceId: 'old'}], reset: true})}); await flush();
  assert.equal(f.run('cursor'), 10); assert.equal(f.paints.some(p => p.events.some(e => e.voiceId === 'old')), false);
});
test('pagehide ends voice feed adoption and rejects later Native events', async () => {
  const f = voiceFeedFixture(); f.run('start()'); await flush();
  assert.equal(typeof f.listeners.pagehide, 'function', 'pagehide must end the voice lifecycle');
  f.listeners.pagehide(); const after = f.paints.length;
  f.listeners['native:voice']({detail: {cursor: 10, events: [{voiceId: 'late'}]}});
  f.reads[0].resolve({ok: true, json: async () => ({cursor: 1, events: [{voiceId: 'old'}]})}); await flush();
  assert.equal(f.paints.length, after); assert.equal(f.run('inFlight'), false);
});
test('voice report is single-flight and unknown delivery cannot be submitted again', async () => {
  const f = voiceFeedFixture(), row = {...element(), isConnected: true, dataset: {voiceId: 'id'}}, actions = {...element()};
  actions.contains = node => actions.children.includes(node); f.c.row = row; f.c.actions = actions;
  f.run('showReport(row, actions)'); const [select, send] = actions.children; select.value = 'spam';
  const first = send.onclick(), second = send.onclick(); await flush();
  assert.equal(f.reads.length, 1, 'double press must not duplicate a report');
  f.reads[0].reject(Error('lost reply')); await Promise.all([first, second]); await send.onclick();
  assert.equal(f.reads.length, 1); assert.match(f.nodes['#chatStatus'].textContent, /結果未定/);
});

test('voice upload notification waits for Native push without reading the feed again', async () => {
  const f = voiceFeedFixture(); f.run('start()'); await flush();
  f.reads[0].resolve({ok: true, json: async () => ({cursor: 1, events: []})}); await flush();
  const record = f.nodes['#voiceRecord']; record.dataset.lastVoiceId = 'new-upload';
  f.observers.find(observer => observer.node === record).callback(); await flush();
  try {assert.equal(f.reads.length, 1, 'upload completion must not trigger a result read');}
  finally {for (const read of f.reads.slice(1)) read.resolve({ok: true, json: async () => ({events: []})}); await flush();}
});
test('visibility resume does not initiate a voice feed read', async () => {
  const f = voiceFeedFixture(); f.c.document.hidden = true; f.run('start()'); await flush();
  f.c.document.hidden = false; f.documentListeners.visibilitychange?.(); await flush();
  try {assert.equal(f.reads.length, 0, 'visibility is not a new authenticated entry');}
  finally {for (const read of f.reads) read.resolve({ok: true, json: async () => ({events: []})}); await flush();}
});
test('observability upload is headers-only and aborts a stalled transport', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const listeners = {}, calls = [];
  const source = read('player-web-observability.js').replace(/import\('[^']*http-read\.mjs[^']*'\)/g, 'Promise.resolve(http)');
  const c = vm.createContext({http, AbortController, setTimeout, clearTimeout, setInterval: () => 0,
    location: {pathname: '/', hash: ''}, document: {visibilityState: 'visible'}, performance: {getEntriesByType: () => []},
    requestAnimationFrame() {}, addEventListener: (name, fn) => {listeners[name] = fn;},
    __webExperienceTelemetryConfig: {enabled: true, eligible: true},
    fetch: (_url, options) => {calls.push(options); return new Promise(() => {});}});
  vm.runInContext(source, c); c.playerWebObservability.record('HTTP_API', 'duration', 1); listeners.click(); await flush();
  assert.equal(calls.length, 1); t.mock.timers.tick(12_000); await flush();
  assert.equal(calls[0].signal?.aborted, true);
});
