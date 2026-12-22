// G8L-211 monster groups (prompt 12/22 R3): Native must know that the page watching a character went to the background, from the signal the
// browser already sends (POST /api/web-presence -> SseViewerRegistry.update). Real registry, broker, relay and TCP transport on a fake socket;
// the wire is `VIEW <cid> <token> <0|1>`. Nothing is sent for a page that stays in front.
// Work order 12/23 R20 B: an Odin's eye open by half (the log beside it) is not watching: `EYE <cid> <token> <0|1>` the same way, from the field
// `eye` of the presence (and of the stream's address when the page opens it like that). A page that never says so: no line, all of it open.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { SseViewerRegistry } from '../ops/ro-stack/web-observation.mjs';

const TOKEN = '00000000-0000-4000-8000-0000000000aa', NEXT = '00000000-0000-4000-8000-0000000000bb', VIEWER = 'viewer-0001';

function rig() {
  const sockets = [], timers = [];
  const transport = new TcpHubTransport({ port: 1, random: () => 1, setTimer: (fn) => { timers.push(fn); return fn; }, clearTimer() {}, setTicker: () => 1, clearTicker() {},
    connect() {
      const socket = Object.assign(new EventEmitter(), { lines: [], room: true, setEncoding() {}, setNoDelay() {}, destroy() {}, end() {},
        write(text) { this.lines.push(...String(text).split('\n').filter(Boolean)); return this.room; } });
      sockets.push(socket);
      return socket;
    } });
  const relay = new PaNotifyRelay({ transport });
  transport.start();
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, loadState: async () => assert.fail('no DB read'), log() {} });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const registry = new SseViewerRegistry(() => broker);
  const open = (interest = 'COMBAT_PAGE', token = TOKEN, eye = '') => broker.subscribe({ response: Object.assign(new EventEmitter(), { writableLength: 0, writeHead() {}, write: () => true, end() { this.writableEnded = true; } }),
    accountId: 1, characterId: 7, optIn: true, token, sessionHash: 's', presenceId: VIEWER, query: `view=lean&interest=${interest}${eye}` });
  return { sockets, timers, open, registry, show: (interest, token = TOKEN) => registry.update(7, VIEWER, interest, token),
    eye: (half, token = TOKEN) => registry.eye(7, VIEWER, half, token),
    wire: () => sockets.at(-1).lines.filter(line => /^(SUB|VIEW|EYE) /.test(line)),
    close() { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); } };
}

test('a page in front sends no VIEW; hidden and back send one line each, tab changes none', () => {
  const h = rig();
  try {
    h.open(); h.sockets[0].emit('connect');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`]);
    h.show('INVENTORY_PAGE'); h.show('COMBAT_PAGE');
    assert.equal(h.wire().length, 1);
    h.show('HIDDEN'); h.show('HIDDEN');
    assert.deepEqual(h.wire().slice(1), [`VIEW 7 ${TOKEN} 0`]);
    h.show('COMBAT_PAGE'); h.show('QUEST_PAGE');
    assert.deepEqual(h.wire().slice(2), [`VIEW 7 ${TOKEN} 1`]);
    h.show('HIDDEN', NEXT);
    assert.equal(h.wire().length, 3, 'another page\'s token changes nothing');
  } finally { h.close(); }
});

test('Native starts every owner in front: a hidden page says so again with the SUB of a new hub connection', () => {
  const h = rig();
  try {
    h.open(); h.sockets[0].emit('connect'); h.show('HIDDEN');
    h.sockets[0].emit('close'); h.timers.at(-1)(); h.sockets[1].emit('connect');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`, `VIEW 7 ${TOKEN} 0`]);
    h.show('COMBAT_PAGE');
    h.sockets[1].emit('close'); h.timers.at(-1)(); h.sockets[2].emit('connect');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`], 'back in front before the reconnect: SUB alone');
  } finally { h.close(); }
});

test('opened in the background: hidden from the start; a new page takes over in front', () => {
  const h = rig();
  try {
    h.open('HIDDEN'); h.sockets[0].emit('connect');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`, `VIEW 7 ${TOKEN} 0`]);
    h.open('COMBAT_PAGE', NEXT);
    assert.deepEqual(h.wire().slice(2), [`SUB 7 ${NEXT}`]);
  } finally { h.close(); }
});

test('a hub that is not reading: only the last state is kept, after the SUB', () => {
  const h = rig();
  try {
    h.open(); const [socket] = h.sockets; socket.room = false; socket.emit('connect');
    h.show('HIDDEN'); h.show('COMBAT_PAGE'); h.show('HIDDEN');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`]);
    socket.room = true; socket.emit('drain');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`, `VIEW 7 ${TOKEN} 0`]);
  } finally { h.close(); }
});

test('an eye open by half: one line each way, none when nothing changes; another page\'s token changes nothing', () => {
  const h = rig();
  try {
    h.open(); h.sockets[0].emit('connect');
    h.eye(false); assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`], 'all of it from the start: no line');
    h.eye(true); h.eye(true); assert.deepEqual(h.wire().slice(1), [`EYE 7 ${TOKEN} 0`]);
    h.show('HIDDEN'); h.show('COMBAT_PAGE'); assert.deepEqual(h.wire().slice(2), [`VIEW 7 ${TOKEN} 0`, `VIEW 7 ${TOKEN} 1`], 'the page itself is another matter');
    h.eye(false, NEXT); assert.equal(h.wire().length, 4);
    h.eye(false); assert.deepEqual(h.wire().slice(4), [`EYE 7 ${TOKEN} 1`]);
  } finally { h.close(); }
});

test('half goes with the SUB of a new hub connection, and with a stream opened like that; a new page starts with all of it', () => {
  const h = rig();
  try {
    h.open(); h.sockets[0].emit('connect'); h.eye(true); h.show('HIDDEN');
    h.sockets[0].emit('close'); h.timers.at(-1)(); h.sockets[1].emit('connect');
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`, `VIEW 7 ${TOKEN} 0`, `EYE 7 ${TOKEN} 0`]);
    h.open('COMBAT_PAGE', NEXT); assert.deepEqual(h.wire().slice(3), [`SUB 7 ${NEXT}`]);
  } finally { h.close(); }
  const p = rig();
  try {
    p.open('COMBAT_PAGE', TOKEN, '&eye=half'); p.sockets[0].emit('connect');
    assert.deepEqual(p.wire(), [`SUB 7 ${TOKEN}`, `EYE 7 ${TOKEN} 0`]);
  } finally { p.close(); }
});

test('a hub that is not reading: the last of each is kept, after the SUB', () => {
  const h = rig();
  try {
    h.open(); const [socket] = h.sockets; socket.emit('connect'); socket.room = false; h.show('HIDDEN'); // the socket takes this one and is full
    h.eye(true); h.show('COMBAT_PAGE'); h.eye(false); h.eye(true);
    assert.deepEqual(h.wire(), [`SUB 7 ${TOKEN}`, `VIEW 7 ${TOKEN} 0`]);
    socket.room = true; socket.emit('drain');
    assert.deepEqual(h.wire().slice(2).sort(), [`EYE 7 ${TOKEN} 0`, `VIEW 7 ${TOKEN} 1`]);
  } finally { h.close(); }
});

// The route (dashboard.mjs POST /api/web-presence) between them, as it stands.
const SERVER = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
test('the route hands on what the page says about its eye; a page that does not say changes nothing', async () => {
  const from = SERVER.indexOf("    if (\n      url.pathname === '/api/web-presence' &&"), to = SERVER.indexOf("    if (\n      url.pathname === '/api/ro/agents/rollout/telemetry'", from);
  assert.ok(from > 0 && to > from, 'dashboard.mjs anchor');
  const h = rig();
  try {
    h.open(); h.sockets[0].emit('connect');
    const post = vm.runInContext(`async (body, token) => { const url = { pathname: '/api/web-presence' }, request = { method: 'POST', headers: { 'x-state-token': token }, body }, response = {}, account = { characterId: 7 };
      ${SERVER.slice(from, to)} }`, vm.createContext({ String, requestBody: async request => request.body, json: (_response, status, body) => ({ status, body }), HttpError: Error, webViewerRegistry: h.registry,
      observationInterestFromInput: interest => interest, updateWebPresence: async (_account, viewerId, interest, token) => h.registry.update(7, viewerId, interest, token) }));
    const say = async (eye, token = TOKEN) => (await post(Object.assign(Object.create(null), { viewerId: VIEWER, interest: 'COMBAT_PAGE', mode: 'high' }, eye && { eye }), token)).status;
    assert.equal(await say(null), 200); assert.equal(h.wire().length, 1, 'an older page');
    await say('half'); await say('full'); await say('half', NEXT);
    assert.deepEqual(h.wire().slice(1), [`EYE 7 ${TOKEN} 0`, `EYE 7 ${TOKEN} 1`], 'another page\'s token changes nothing');
  } finally { h.close(); }
});

// The page: odin-eye.js calls onLevel with 0 closed, 1 half, 2 all of it (tests/ops/odin-eye-full.test.ts); app.js puts it on the presence it already sends.
const APP = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const cut = (from, to) => { const at = APP.indexOf(from), end = APP.indexOf(to, at); assert.ok(at >= 0 && end > at, `app.js anchor: ${from}`); return APP.slice(at, end); };
test('app.js: the presence says how far the eye is open, once for each change, never for a closed one', async () => {
  const posts = [];
  const context = vm.createContext({ JSON, encodeURIComponent, authenticated: true, webViewerId: VIEWER, currentWebInterest: () => 'COMBAT_PAGE', currentWebViewMode: () => 'high', fetch: null,
    stateStreamSession: { isTaken: () => false, connect: () => ({ token: TOKEN }) },
    CommandTracking: { httpDeadline: () => ({ load: async () => ({ requestResponseJson: async (_fetch, _url, options) => { posts.push(JSON.parse(options.body)); } }), close() {} }) } });
  vm.runInContext(`${cut('function odinEyeLevel(', '\n}\n')}\n}\n${cut('async function reportWebPresence(', '\n}\n').replace("import('/http-read.mjs?v=g211-w2-f-http')", 'null')}\n}\n` +
    `globalThis.level = odinEyeLevel; globalThis.report = reportWebPresence; globalThis.address = () => ${/\(globalThis\.roOdinEyeOpen === 'half' \? '&eye=half' : ''\)/.exec(APP)[0]};`, context);
  await context.report();
  assert.deepEqual(posts, [{ viewerId: VIEWER, interest: 'COMBAT_PAGE', mode: 'high' }], 'an eye never opened: the presence is as before');
  assert.equal(context.address(), '');
  for (const level of [0, 1, 1, 2, 2, 0, 2, 1, 0, 1]) { context.level(level); await new Promise(setImmediate); }
  assert.deepEqual(posts.slice(1).map(p => p.eye), ['half', 'full', 'half']);
  assert.equal(context.address(), '&eye=half');
});
