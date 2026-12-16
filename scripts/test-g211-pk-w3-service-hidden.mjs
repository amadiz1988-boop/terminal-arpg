// G8L-211 PK-W3 (W-C-04): a service page (service-push.mjs) keeps its state stream while hidden. Hidden / shown is POST
// /api/web-presence with this stream's viewer id and token (the server holds frames for it, see test-g211-pk-w3-hidden-stream.mjs);
// no close, no lock, no full=1 reopen. The silence watchdog does not run while hidden (the server beats a hidden viewer once a
// minute) and starts again when shown. A stream that really dropped while hidden reconnects once, when shown.
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectServicePush } from '../ops/ro-stack/dashboard/service-push.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';

const D = loadDashboardCore({ files: ['state-delta'], autoRequires: false, context: { setTimeout, clearTimeout, AbortController, TextDecoder } }).StateDelta;

function page() {
  let now = 0, serial = 0, seq = 0, locks = 0;
  const timers = new Map(), streams = [], handlers = {}, posts = [];
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => timers.delete(id);
  const run = (ms) => { const until = now + ms; for (;;) { const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); } now = until; };
  const documentImpl = { hidden: false, addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer, clearTimer }) };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl: { addEventListener() {}, removeEventListener() {} }, stateDelta, setTimer, clearTimer,
    now: () => now, newToken: (() => { let n = 0; return () => `service-7-token-${++n}`; })(), onLock: ({ locked }) => { if (locked) locks += 1; }, onTimeout: () => assert.fail('no exit'),
    readCommand: async () => null, fetchImpl: async (url, init) => { posts.push({ url, ...init, body: JSON.parse(init.body) }); return new Response('{}'); },
    EventSourceImpl: class { constructor(url) { this.url = new URL(url, 'http://x'); this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  const frame = (type, extra = {}) => streams.at(-1).handlers[type]({ data: JSON.stringify({ v: 1, cid: 7, epoch: 'e1', seq: type === 'heartbeat' ? seq : ++seq, timestamp: now, ...extra }) });
  const visibility = (hidden) => { documentImpl.hidden = hidden; handlers.visibilitychange(); };
  return { streams, posts, run, frame, visibility, control, locks: () => locks };
}

test('hidden and shown 3 times: one stream, never closed, no lock; each change is one presence POST with this stream\'s viewer and token', () => {
  const p = page();
  try {
    p.frame('full', { f: { hp: [10, 10] } });
    const locked = p.locks(); // the admission lock before the first full
    for (let i = 0; i < 3; i += 1) {
      p.visibility(true);
      p.run(60_000); p.frame('heartbeat'); p.run(60_000); p.frame('heartbeat'); p.run(60_000); // 3 hidden minutes, a beat a minute
      p.visibility(false);
      p.frame('heartbeat'); p.run(5_000);
    }
    assert.equal(p.streams.length, 1, 'never reopened');
    assert.equal(p.streams[0].closed, undefined, 'never closed');
    assert.equal(p.locks(), locked, 'never locked again');
    assert.equal(p.streams[0].url.searchParams.get('full'), '1', 'the one connect asked for its full');
    const viewer = p.streams[0].url.searchParams.get('viewer'), token = p.streams[0].url.searchParams.get('token');
    assert.deepEqual(p.posts.map((x) => [x.url, x.method, x.body.interest]), Array.from({ length: 3 }, () => [['/api/web-presence', 'POST', 'HIDDEN'], ['/api/web-presence', 'POST', 'IDLE_PAGE']]).flat());
    assert.ok(p.posts.every((x) => x.body.viewerId === viewer && x.headers['x-state-token'] === token && x.keepalive === true), 'the server can find this stream');
  } finally { p.control.stop(); }
});

test('the silence watchdog sleeps while hidden and wakes when shown: a stream that answers being shown, then goes silent, is dropped 30 s later, once', () => {
  const p = page();
  try {
    p.frame('full', { f: {} });
    const locked = p.locks();
    p.visibility(true);
    p.frame('heartbeat'); // a frame while hidden must not arm the watchdog either
    p.run(10 * 60_000);
    assert.equal(p.streams.length, 1, '10 silent hidden minutes: kept');
    p.visibility(false);
    p.frame('heartbeat'); // the server's one frame for being shown (R3: without it the shown probe drops at 3 s, see below)
    p.run(29_000);
    assert.equal(p.streams.length, 1, 'shown: the window starts now');
    p.run(2_000);
    assert.equal(p.streams[0].closed, true, 'shown and silent for 30 s: dropped');
    assert.equal(p.locks(), locked + 1);
    p.run(5_000);
    assert.equal(p.streams.length, 2, 'one reconnect');
  } finally { p.control.stop(); }
});

test('a stream that really drops while hidden reconnects once when shown, with its full (the frozen-phone case)', () => {
  const p = page();
  try {
    p.frame('full', { f: {} });
    p.visibility(true);
    p.streams[0].onerror();
    p.run(5 * 60_000);
    assert.equal(p.streams.length, 1, 'no reconnect while hidden');
    p.visibility(false);
    p.run(1_000);
    assert.equal(p.streams.length, 2, 'shown: one reconnect');
    assert.equal(p.streams[1].url.searchParams.get('full'), '1');
    assert.equal(p.streams[1].url.searchParams.get('interest'), 'IDLE_PAGE');
  } finally { p.control.stop(); }
});
