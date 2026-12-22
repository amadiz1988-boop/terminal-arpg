// G8L-211 monster groups (prompt 12/22 R3): Native must know that the page watching a character went to the background, from the signal the
// browser already sends (POST /api/web-presence -> SseViewerRegistry.update). Real registry, broker, relay and TCP transport on a fake socket;
// the wire is `VIEW <cid> <token> <0|1>`. Nothing is sent for a page that stays in front.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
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
  const open = (interest = 'COMBAT_PAGE', token = TOKEN) => broker.subscribe({ response: Object.assign(new EventEmitter(), { writableLength: 0, writeHead() {}, write: () => true, end() { this.writableEnded = true; } }),
    accountId: 1, characterId: 7, optIn: true, token, sessionHash: 's', presenceId: VIEWER, query: `view=lean&interest=${interest}` });
  return { sockets, timers, open, show: (interest, token = TOKEN) => registry.update(7, VIEWER, interest, token),
    wire: () => sockets.at(-1).lines.filter(line => /^(SUB|VIEW) /.test(line)),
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
