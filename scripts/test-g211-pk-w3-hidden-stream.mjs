// G8L-211 PK-W3 (R-1, W-C-03/04/05; F013/F015): a hidden page keeps its state stream. The interest change is POST /api/web-presence
// on that same stream (SseViewerRegistry.update -> StateSseBroker.setHidden): while hidden the Native deltas and the visual-only
// combat / sight frames are held and heartbeats come once a minute; shown again the page gets one catch-up on the same stream (the held
// deltas, or Native's full when they would be bigger), never a second SUB and never full=1. Command results still go out, once.
// The byte test runs the broker behind a real loopback HTTP server: 5 hidden minutes cost less than the old close + reopen.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test, { mock } from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { SseViewerRegistry } from '../ops/ro-stack/web-observation.mjs';
import { FakeTransport, delta } from './g211-notify-fixtures.mjs';
const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');

const TOKEN = '00000000-0000-4000-8000-0000000000aa', VIEWER = 'viewer-0001';
const FRAMES = JSON.parse(readFileSync(new URL('./fixtures/g211-native-full-frames.json', import.meta.url), 'utf8'));
const settle = () => new Promise((resolve) => setImmediate(resolve));
// A Native full the size the hub really sends (the page fixture's farming frame), so "held deltas vs a full" is the real trade.
const full = (seq, f = {}, epoch = 'e1') => ({ ...FRAMES.farming, cid: 7, epoch, seq, f: { ...FRAMES.farming.f, ...f } });
const parse = (writes) => writes.join('').split('\n\n').filter((b) => /^event: /m.test(b)).map((b) => ({
  event: b.match(/^event: (.+)$/m)[1], id: b.match(/^id: (.+)$/m)?.[1] ?? null, data: JSON.parse(b.match(/^data: (.+)$/m)[1]) }));

function rig({ heartbeatMs = 600_000, interest = 'IDLE_PAGE' } = {}) {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
  transport.up();
  const broker = new StateSseBroker({ relay, heartbeatMs, changeCheckMs: 600_000, loadState: async () => assert.fail('no DB read'), log() {} });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const registry = new SseViewerRegistry(() => broker);
  const response = Object.assign(new EventEmitter(), { writes: [], writableLength: 0, writeHead() {}, write(x) { this.writes.push(String(x)); return true; }, end() { this.writableEnded = true; this.emit('close'); } });
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: TOKEN, sessionHash: 's', presenceId: VIEWER, query: `view=lean&interest=${interest}` });
  const show = (to) => registry.update(7, VIEWER, to, TOKEN);
  const frames = () => parse(response.writes);
  return { transport, relay, broker, registry, response, show, frames, subs: () => transport.calls.filter((c) => c[0] === 'SUB').length,
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); } };
}

test('hidden then shown: every change made while hidden lands in one catch-up on the same stream, in order, no second SUB', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1, { hp: [10, 10], exp: [0, 100] }));
    await settle();
    const before = h.response.writes.length;
    h.show('HIDDEN');
    assert.equal(h.response.writes.length, before, 'hiding writes nothing');
    for (let seq = 2; seq <= 6; seq += 1) h.transport.emit(delta(seq, { hp: [10 - seq, 10] }));
    h.transport.emit(delta(7, { exp: [42, 100] }));
    h.broker.publish({ type: 'combat', v: 1, t: 'combat', cid: 7, events: [{ k: 'hit' }] });
    h.broker.publish({ type: 'sight', v: 1, t: 'sight', cid: 7, mobs: [] });
    const whileHidden = h.frames().filter((f) => ['delta', 'combat', 'sight'].includes(f.event));
    assert.equal(whileHidden.length, 0, 'nothing of the hidden minutes (state, combat, sight) is written while hidden');
    h.show('INVENTORY_PAGE');
    const deltas = h.frames().filter((f) => f.event === 'delta');
    assert.deepEqual(deltas.map((f) => f.data.seq), [2, 3, 4, 5, 6, 7], 'the held deltas, contiguous from the page\'s last seq');
    const merged = Object.assign({}, ...deltas.map((f) => f.data.f));
    assert.deepEqual([merged.hp, merged.exp], [[4, 10], [42, 100]], 'the page ends on the newest values, not the ones from before hiding');
    const beat = h.frames().at(-1);
    assert.deepEqual([beat.event, beat.data.epoch, beat.data.seq], ['heartbeat', 'e1', 7], 'shown: a heartbeat at the caught-up position at once');
    assert.equal(h.subs(), 1, 'one SUB: the stream was never reopened');
    assert.equal(h.transport.snapshots.length, 1, 'small catch-up: no full asked for (the one SNAP is the connect)');
    h.transport.emit(delta(8, { hp: [9, 10] }));
    assert.equal(h.frames().at(-1).data.seq, 8, 'shown: deltas flow again');
    const shown = h.response.writes.length;
    for (const to of ['COMBAT_PAGE', 'QUEST_PAGE', 'OTHER_GAME_PAGE', 'INVENTORY_PAGE']) h.show(to);
    assert.equal(h.response.writes.length, shown, 'a tab / sheet / map change between shown interests writes nothing on the stream');
  } finally { h.close(); }
});

test('hidden long: when the held deltas outweigh a full, or the ring no longer has them, one Native full on the same stream', async () => {
  for (const lose of ['bigger', 'overflow', 'ring']) {
    const h = rig();
    try {
      h.transport.emit(full(1));
      await settle();
      h.show('HIDDEN');
      const asked = h.transport.snapshots.length; // the connect SNAP
      // bigger: 20 bag changes, still inside the relay ring (64) but heavier than one full; overflow: past the ring.
      const last = lose === 'bigger' ? 21 : lose === 'overflow' ? 200 : 3;
      const bag = (seq) => Array.from({ length: 12 }, (_, i) => [i, 501 + i, (seq + i) % 30]);
      for (let seq = 2; seq <= last; seq += 1) h.transport.emit(delta(seq, lose === 'bigger' ? { inv: bag(seq) } : { hp: [seq % 10, 10], exp: [seq, 1000] }));
      if (lose === 'ring') h.transport.emit(delta(9, { hp: [1, 10] }, 'e2')); // a new Native epoch: the ring cannot bridge e1
      h.show('COMBAT_PAGE');
      assert.equal(h.transport.snapshots.length - asked, 1, `${lose}: Native asked once for a full`);
      assert.equal(h.frames().filter((f) => f.event === 'delta').length, 0, `${lose}: no partial catch-up`);
      h.transport.emit(full(last + 1, { hp: [3, 10] }, lose === 'ring' ? 'e2' : 'e1'));
      const fulls = h.frames().filter((f) => f.event === 'full');
      assert.equal(fulls.length, 2, `${lose}: the connect full and exactly one catch-up full`);
      assert.deepEqual(fulls[1].data.f.hp, [3, 10], `${lose}: the catch-up is the newest Native state`);
      assert.equal(h.subs(), 1, `${lose}: never a second SUB`);
    } finally { h.close(); }
  }
});

test('a command result that arrives while the interest switches is written exactly once (hidden, shown, catch-up full)', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await settle();
    const command = (id) => ({ type: 'command', v: 1, t: 'command', cid: 7, command: { commandId: id, charId: 7, status: 'CONFIRMED' } });
    h.broker.publish(command('c-before'));
    h.show('HIDDEN');
    h.broker.publish(command('c-hidden'));
    for (let seq = 2; seq <= 200; seq += 1) h.transport.emit(delta(seq, { hp: [seq % 10, 10], exp: [seq, 1000] }));
    h.show('QUEST_PAGE'); // catch-up full requested: the viewer waits for it
    h.broker.publish(command('c-switching'));
    h.transport.emit(full(201));
    h.show('HIDDEN');
    h.show('INVENTORY_PAGE'); // nothing held: no frame but a heartbeat
    const ids = h.frames().filter((f) => f.event === 'command').map((f) => f.data.command.commandId);
    assert.deepEqual(ids, ['c-before', 'c-hidden', 'c-switching'], 'each result once, in order, none held and none repeated');
  } finally { h.close(); }
});

test('hidden heartbeats: one a minute at the page\'s own position (no tail gap, never position-less); shown: back to every beat', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const h = rig({ heartbeatMs: 10_000 });
  try {
    h.transport.emit(full(1));
    await settle();
    h.show('HIDDEN');
    for (let seq = 2; seq <= 4; seq += 1) h.transport.emit(delta(seq, { hp: [seq, 10] }));
    const before = h.frames().length;
    mock.timers.tick(300_000);
    const beats = h.frames().slice(before);
    assert.equal(beats.length, 5, '30 beats of 10 s in 5 minutes, one in six goes out');
    assert.ok(beats.every((f) => f.event === 'heartbeat' && f.data.epoch === 'e1' && f.data.seq === 1), 'held: the position the page has');
    h.show('IDLE_PAGE');
    const after = h.frames().length;
    mock.timers.tick(30_000);
    assert.equal(h.frames().slice(after).filter((f) => f.event === 'heartbeat').length, 3, 'shown: every 10 s again');
    assert.equal(h.frames().at(-1).data.seq, 4);
  } finally { h.close(); mock.timers.reset(); }
});

test('a Native full that arrives while hidden (a map change) is the new baseline: shown, nothing older than it is replayed', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await settle();
    h.show('HIDDEN');
    h.transport.emit(delta(2, { hp: [2, 10] }));
    h.transport.emit({ ...full(3, { map: 'prt_fild08' }), r: 'MAP' });
    h.transport.emit(delta(4, { hp: [4, 10] }));
    const fulls = h.frames().filter((f) => f.event === 'full');
    assert.equal(fulls.at(-1).data.seq, 3, 'the full goes out while hidden');
    h.show('IDLE_PAGE');
    assert.deepEqual(h.frames().filter((f) => f.event === 'delta').map((f) => f.data.seq), [4], 'only what came after that full');
  } finally { h.close(); }
});

test('a page that connects hidden is hidden from its first frame; no hold before its baseline', async () => {
  const h = rig({ interest: 'HIDDEN' });
  try {
    h.transport.emit(full(1));
    await settle();
    h.transport.emit(delta(2, { hp: [5, 10] }));
    assert.equal(h.frames().filter((f) => f.event === 'delta').length, 0);
    h.show('IDLE_PAGE');
    assert.deepEqual(h.frames().filter((f) => f.event === 'delta').map((f) => f.data.seq), [2]);
  } finally { h.close(); }
});

// ---- bytes: 5 background minutes of a hunting character, old (close on hide, reopen + full=1 when shown) vs new (kept) ----
const SECURITY = Function(`return (${readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').match(/const securityHeaders = Object\.freeze\((\{[\s\S]*?\})\);/)[1]})`)();
async function measure(mode, { deltasPerSecond }) {
  mock.timers.enable({ apis: ['setInterval'] });
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
  transport.up();
  const broker = new StateSseBroker({ relay, heartbeatMs: 10_000, changeCheckMs: 600_000, loadState: async () => assert.fail('no DB read'), log() {} });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const registry = new SseViewerRegistry(() => broker);
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    broker.subscribe({ request, response, accountId: 1, characterId: 7, optIn: true, token: url.searchParams.get('token'), sessionHash: 's',
      presenceId: url.searchParams.get('viewer'), query: `view=lean&interest=${url.searchParams.get('interest')}`, resume: url.searchParams.get('resume') === '1',
      lastEventId: url.searchParams.get('lastEventId'), forceFull: url.searchParams.get('full') === '1', headers: SECURITY });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const sockets = [], received = [];
  const open = (query) => new Promise((resolve) => {
    const request = http.get({ host: '127.0.0.1', port: server.address().port, agent: false,
      path: `/api/state-stream?view=lean&interest=${query.interest}&delta=1&token=${TOKEN}&viewer=${VIEWER}${query.tail ?? ''}`,
      headers: { accept: 'text/event-stream', cookie: `ro_session=${'ab'.repeat(32)}` } }, (response) => { response.setEncoding('utf8'); response.on('data', (x) => received.push(x)); resolve(request); });
    request.on('socket', (socket) => sockets.push(socket));
  });
  const until = async (done) => { for (let i = 0; i < 200 && !done(); i += 1) await settle(); };
  const viewerCount = () => broker.viewers.size;
  const native = {}; // what Native holds: the full it answers a SNAP with carries every change so far
  const change = (seq, f) => { Object.assign(native, f); transport.emit(delta(seq, f, FRAMES.farming.epoch)); };
  const frame = (seq) => full(seq, native, FRAMES.farming.epoch);
  try {
    let seq = 1;
    const first = await open({ interest: 'COMBAT_PAGE' });
    transport.emit(frame(seq));
    await until(() => broker.metrics.fulls >= 1);
    await until(() => received.join('').includes('event: full')); // the first full has reached the page: it belongs to neither way
    const start = sockets.reduce((n, s) => n + s.bytesRead + s.bytesWritten, 0);
    if (mode === 'old') { first.destroy(); await until(() => viewerCount() === 0); } else registry.update(7, VIEWER, 'HIDDEN', TOKEN);
    for (let second = 1; second <= 300; second += 1) {
      for (let k = 0; k < deltasPerSecond; k += 1) { seq += 1; change(seq, { hp: [100 - (seq % 7), 120], exp: [seq * 13, 90_000] }); }
      if (deltasPerSecond === 0 && second === 150) { seq += 1; change(seq, { exp: [4242, 90_000] }); } // idle: one change
      mock.timers.tick(1000);
    }
    if (mode === 'old') {
      await open({ interest: 'COMBAT_PAGE', tail: `&resume=1&lastEventId=${encodeURIComponent(`${FRAMES.farming.epoch}:1`)}&lastCid=7&full=1` });
      await until(() => viewerCount() === 1 && broker.viewers.values().next().value.wantFull);
    } else registry.update(7, VIEWER, 'COMBAT_PAGE', TOKEN);
    if ([...broker.viewers][0]?.wantFull) { seq += 1; transport.emit(frame(seq)); }
    for (let i = 0; i < 20; i += 1) await settle();
    const last = Object.assign({}, ...parse(received).map((f) => f.data.f ?? {}));
    return { last, bytes: sockets.reduce((n, s) => n + s.bytesRead + s.bytesWritten, 0) - start, subs: transport.calls.filter((c) => c[0] === 'SUB').length, connections: sockets.length };
  } finally {
    for (const s of sockets) s.destroy();
    for (const v of [...broker.viewers]) broker.close(v);
    relay.stop(); await new Promise((resolve) => server.close(resolve)); mock.timers.reset();
  }
}

test('bytes: 5 hidden minutes cost no more than the old close + reopen (hunting: a delta a second; idle: none)', { timeout: 60_000 }, async () => {
  const rows = [];
  for (const [name, deltasPerSecond] of [['hunting', 1], ['idle', 0]]) {
    const before = await measure('old', { deltasPerSecond }), after = await measure('new', { deltasPerSecond });
    rows.push({ scenario: name, oldBytes: before.bytes, newBytes: after.bytes, oldConnections: before.connections, newConnections: after.connections, oldSubs: before.subs, newSubs: after.subs });
    assert.deepEqual(after.last.exp, before.last.exp, `${name}: shown again, the page holds the same newest values either way`);
    assert.ok(after.bytes <= before.bytes, `${name}: new ${after.bytes} B <= old ${before.bytes} B`);
    assert.deepEqual([after.connections, after.subs], [1, 1], `${name}: one connection, one SUB`);
  }
  console.log(`PK-W3 BYTES ${JSON.stringify(rows)}`);
});
