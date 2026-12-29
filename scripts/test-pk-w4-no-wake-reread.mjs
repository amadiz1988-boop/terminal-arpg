// G8L-211 PK-W4 (W-S-08/09/10/12): Native's push is the answer. A result wake or a backpressure drain reads nothing (no /api/state
// load, no command SELECT); the result reaches the page only as Native's command frame, under every commandSource; a reconnect gets one
// Native full; after a push wait the handlers read the relay mirror (mirrorLiveRow), never a stale or another character's one.
// rAthena be09a2bb: clif_parse_StatusUp (clif.cpp:12723) answers with clif_statusupack (:4291) carrying the value; the client never re-reads.
// Real StateSseBroker + PaNotifyRelay + command-result-push; fake transport, fake SQL, fake clock. No DB, no Native.
import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';
import {mirrorLiveRow} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {findRemovedReads} from './check-no-state-polling.mjs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const parsed = (response, type) => response.writes.filter((b) => b.includes(`event: ${type}\n`))
  .map((b) => JSON.parse(b.split('\n').find((x) => x.startsWith('data: ')).slice(6)));
const frame = (n, cid = 7, epoch = 'e1', status = 'CONFIRMED') =>
  ({v: 1, t: 'command', cid, epoch, command: {commandId: ID(n), charId: cid, action: 'item_use', status}});

function rig(t, settings = {}) {
  const now = {t: 1_000_000}, loads = [], sql = [], settled = [];
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now.t});
  transport.up();
  // loadState is offered as the old wiring did: a broker that still reads on a wake or a drain shows up in `loads`.
  const broker = new StateSseBroker({relay, clock: () => now.t, heartbeatMs: 600_000, changeCheckMs: 600_000,
    minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 0, congestedCloseMs: 30_000, log() {},
    loadState: async (viewer) => { loads.push(viewer.characterId); return {status: 200, body: {character: {charId: viewer.characterId}, hp: [1, 10]}}; }});
  broker.applySettings({delta: true, safetyNetMs: 5000, ...settings});
  const push = createCommandResultPush({sql: async (s) => { sql.push(s); return ''; }, broker, clock: () => now.t, log() {},
    onSettled: (row) => settled.push(`${row.charId}:${row.commandId}:${row.status}`)});
  const page = () => Object.assign(new EventEmitter(), {writes: [], ok: true, writableLength: 0, writeHead() {},
    write(x) { this.writes.push(String(x)); return this.ok; }, end() { this.writableEnded = true; this.emit('close'); }});
  const open = (cid = 7, extra = {}) => {
    const response = page();
    assert.equal(broker.subscribe({response, accountId: cid, characterId: cid, optIn: true, token: `page.${cid}`, sessionHash: 's', ...extra}), true);
    return response;
  };
  const viewer = (cid = 7) => [...(broker.byCharacter.get(cid) ?? [])][0];
  // The old dashboard.mjs wiring: admission = register + expectWake; a PA_RESULT wake = broker.wake + push.wake. Whatever of it
  // still exists is driven here, so a reintroduced wake read is caught by its effect (loads / sql), not by its name.
  const admit = (n, cid = 7) => { push.register(cid, ID(n), 'item_use'); broker.expectWake?.(cid, ID(n)); };
  const resultWake = async (cid = 7) => { broker.wake?.({characterId: cid}); await push.wake?.({characterId: cid}); await new Promise(setImmediate); };
  t.after(() => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); });
  return {now, loads, sql, settled, transport, relay, broker, push, open, viewer, admit, resultWake};
}

test('result_wake_and_drain_read_nothing_with_default_settings', async (t) => {
  const h = rig(t);
  const response = h.open(); h.transport.emit(full(1));
  h.admit(1); await h.resultWake();
  await h.resultWake(); // a repeated hint
  assert.deepEqual(h.loads, [], 'wake: no /api/state load');
  assert.deepEqual(h.sql, [], 'wake: no command SELECT');
  // A wake while the viewer waits for drain, then the drain: nothing is owed or read.
  response.ok = false; h.transport.emit(delta(2, {hp: [2, 10]})); response.ok = true;
  assert.notEqual(h.viewer().stalledAt, null);
  h.admit(2); await h.resultWake();
  response.emit('drain'); await new Promise(setImmediate);
  assert.equal(h.viewer().stalledAt, null, 'the drain clears the stall');
  assert.deepEqual(h.loads, [], 'drain: no /api/state load');
  assert.deepEqual(h.sql, [], 'drain: no command SELECT');
  assert.equal(parsed(response, 'patch').length, 0, 'no Web-built patch');
  assert.deepEqual(parsed(response, 'delta').map((d) => d.f), [{hp: [2, 10]}], 'the Native delta is the update');
});

test('the_patch_event_has_no_sender_and_no_listener', async (t) => {
  const h = rig(t), response = h.open(); h.transport.emit(full(1));
  // Even a frame that calls itself `patch` is not forwarded: it is on no list of the relay.
  h.transport.emit({v: 1, t: 'patch', cid: 7, epoch: 'e1', seq: 2, s: {kills: 1}, f: {kills: 1}});
  assert.equal(parsed(response, 'patch').length, 0);
  h.transport.emit(delta(2, {hp: [3, 10]}));
  assert.deepEqual(parsed(response, 'delta').map((d) => d.f), [{hp: [3, 10]}], 'the stream goes on, with no sequence gap');
  for (const file of ['app.js', 'state-delta.js'])
    assert.doesNotMatch(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), /addEventListener\('patch'|type === 'patch'|patchPartial/, file);
});

for (const source of [undefined, 'web', 'both', 'native', 'bogus']) {
  test(`native_command_frame_reaches_the_page_once_source_${source}`, async (t) => {
    const h = rig(t, source === undefined ? {} : {commandSource: source});
    const response = h.open(); h.transport.emit(full(1));
    h.admit(1);
    h.transport.emit(frame(1));
    await h.resultWake();
    assert.deepEqual(parsed(response, 'command').map((c) => `${c.command.commandId}:${c.command.status}`), [`${ID(1)}:CONFIRMED`],
      'exactly one command frame, Native\'s');
    assert.deepEqual(h.sql, [], 'no Web read of the command table on the wake');
    // The server's own bookkeeping (start_farm activation, in-flight list) ends on that frame too, once, in every mode.
    h.transport.emit(frame(1));
    assert.deepEqual(h.settled, [`7:${ID(1)}:CONFIRMED`], 'the Native terminal settles the caller exactly once');
  });
}

test('duplicate_command_frame_settles_once_and_order_holds', async (t) => {
  const h = rig(t, {commandSource: 'both'});
  const response = h.open(); h.transport.emit(full(1));
  h.admit(1); h.admit(2);
  h.transport.emit(frame(1, 7, 'e1', 'ACCEPTED'));
  h.transport.emit(frame(1));
  h.transport.emit(frame(1)); // the same terminal again (relay replay / Native resend)
  h.transport.emit(frame(2, 7, 'e1', 'REJECTED'));
  const ctx = {AbortController, console, setTimeout, clearTimeout}; ctx.globalThis = ctx;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const bus = ctx.StateDelta.createCommandBus(), seen = [];
  bus.subscribe((command) => seen.push(`${command.commandId}:${command.status}`), {charId: 7});
  for (const event of parsed(response, 'command')) bus.deliver(event);
  assert.deepEqual(seen.filter((s) => !s.endsWith(':ACCEPTED')), [`${ID(1)}:CONFIRMED`, `${ID(2)}:REJECTED`], 'each command settles once, in push order');
  assert.deepEqual(h.loads, []);
});

test('a_frame_for_character_b_never_reaches_character_a', async (t) => {
  const h = rig(t);
  const a = h.open(7); h.transport.emit(full(1));
  const b = h.open(8); h.transport.emit(full(1, {}, 'e1', 8));
  h.transport.emit(frame(1, 8));
  h.transport.emit(delta(2, {hp: [3, 10]}, 'e1', 8));
  assert.equal(parsed(a, 'command').length, 0, 'A gets no command of B');
  assert.equal(parsed(a, 'delta').length, 0, 'A gets no value of B');
  assert.equal(parsed(b, 'command').length, 1);
  assert.deepEqual(parsed(b, 'delta').map((d) => d.f), [{hp: [3, 10]}]);
});

test('reconnects_get_one_native_full_and_no_state_read', async (t) => {
  const h = rig(t);
  const first = h.open(); h.transport.emit(full(1));
  assert.equal(parsed(first, 'full').length, 1, 'connect: Native full');
  // Relay drop: the next full Native answers the re-SUB with is forwarded as the new baseline.
  h.transport.up(false); h.transport.up(true);
  h.transport.emit(full(1, {hp: [9, 10]}, 'e2'));
  assert.equal(parsed(first, 'full').length, 2, 'relay reconnect: one more Native full');
  // Page reconnect (Web restart / SSE drop) with an id the ring no longer covers: one SNAP, its answer is the full.
  const snaps = h.transport.snapshots.length, subs = h.transport.calls.filter((c) => c[0] === 'SUB').length;
  const again = h.open(7, {resume: true, lastEventId: 'e0:5'});
  assert.equal(h.transport.snapshots.length + h.transport.calls.filter((c) => c[0] === 'SUB').length, snaps + subs + 1, 'one baseline request');
  h.transport.emit(full(2, {hp: [8, 10]}, 'e2'));
  assert.equal(parsed(again, 'full').length, 1, 'page reconnect: one Native full');
  assert.deepEqual(h.loads, [], 'no /api/state read on any reconnect');
});

test('mirrorLiveRow_reads_only_a_current_mirror_of_that_character', () => {
  const mirrors = new Map([[7, {f: {rev: 12, resident: 1, hp: [40, 50], sp: [3, 9], zeny: 100, weight: [10, 900], map: 'prontera', x: 150, y: 170,
    phase: 'IDLE', supply: {item: 501, amount: 3}, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', mode: 'PERSISTENT_IDLE'}}],
  [8, {f: {rev: 99, resident: true, hp: [1, 2], map: 'geffen', owner: 'OPENKORE', own: 'OPENKORE', mode: 'AUTO_FARM'}}]]);
  const broker = (healthy) => ({relay: {healthy}, live: {mirror: (id) => mirrors.get(id) ?? null}});
  const row = mirrorLiveRow(broker(true), 7, 12);
  assert.deepEqual(row, {charId: 7, revision: 12, resident: true, hp: 40, maxHp: 50, sp: 3, maxSp: 9, zeny: 100, weight: 10, maxWeight: 900,
    map: 'prontera', x: 150, y: 170, runtimePhase: 'IDLE', supplyItemId: 501, supplyItemAmount: 3, controlOwner: 'SERVER_AGENT',
    ownershipState: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', ageMs: 0});
  assert.equal(mirrorLiveRow(broker(true), '7', 11)?.revision, 12, 'a newer revision is current');
  assert.equal(mirrorLiveRow(broker(true), 7, 13), null, 'a mirror below the awaited revision is stale, never new');
  for (const healthy of [false, undefined, null, 0, '', 'true']) assert.equal(mirrorLiveRow(broker(healthy), 7, 12), null, `relay healthy=${healthy}`);
  for (const min of [undefined, null, NaN, 'x']) assert.equal(mirrorLiveRow(broker(true), 7, min), null, `minRevision=${min} fails closed`);
  for (const id of [9, 0, null, undefined, '', 'toString', '__proto__', 'constructor']) assert.equal(mirrorLiveRow(broker(true), id, 0), null, `cid ${id}`);
  assert.equal(mirrorLiveRow(broker(true), 7, 0).hp, 40, 'A gets A, not B (B is rev 99)');
  assert.equal(mirrorLiveRow(broker(true), 8, 0).map, 'geffen');
  mirrors.set(7, {f: {rev: '12', hp: [1, 1]}});
  assert.equal(mirrorLiveRow(broker(true), 7, 0), null, 'a non-integer revision is no revision');
  assert.equal(mirrorLiveRow({relay: {healthy: true}, live: null}, 7, 0), null);
});

test('removed_wake_reads_cannot_come_back', () => {
  for (const [file, text] of [['ops/ro-stack/dashboard.mjs', 'persistentAgentResultWake.listen((hint) => void commandResultPush.wake(hint));'],
    ['ops/ro-stack/dashboard.mjs', 'async function loadStateSsePayload(viewer) {}'],
    ['ops/ro-stack/state-sse.mjs', 'async runWakeRead(characterId) {}'], ['ops/ro-stack/state-sse.mjs', 'async recompute(viewer) {}'],
    ['ops/ro-stack/command-result-push.mjs', 'function wakeCharacter(cid) {}']])
    assert.notDeepEqual(findRemovedReads(text, file), [], `${file}: ${text}`);
  for (const file of ['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/state-sse.mjs', 'ops/ro-stack/command-result-push.mjs'])
    assert.deepEqual(findRemovedReads(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file), [], `${file} today`);
});
