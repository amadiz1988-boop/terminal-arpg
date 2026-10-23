// G8L-211 W2-B: the browser command bus (dashboard/state-delta.js) per 指令結果推送合約 v0.4 §1.4, §5.4, §9.1, §9.2 C8.
// B6 rank PENDING < UNCERTAIN < terminal, B2 dedupe, B3 pending(), B5 no controller/snapshot merge, waitJoin, C8 replay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as outcome from '../ops/ro-stack/dashboard/command-outcome.mjs';

const context = { setTimeout, clearTimeout, AbortController };
context.globalThis = context;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) // index.html order
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'), context);
const StateDelta = context.StateDelta;
const id = '123e4567-e89b-42d3-a456-426614174000';
const other = '223e4567-e89b-42d3-a456-426614174000';
const row = (status, reasonCode = null, extra = {}) => ({ command: { commandId: id, charId: 7, action: 'service_storage_deposit', status, reasonCode, ...extra } });
const flush = () => new Promise((resolve) => setImmediate(resolve));
const bus = () => StateDelta.createCommandBus();

test('B6: a late PENDING row never replaces UNCERTAIN, and nothing replaces a terminal row', () => {
  const b = bus(), seen = [];
  void b.wait(id, { timeoutMs: null, until: () => false, onUpdate: (c) => seen.push(c.reasonCode ?? c.status) });
  assert.equal(b.deliver(row('ACCEPTED', 'STORAGE_RESULT_UNKNOWN')), true);
  assert.equal(b.deliver(row('ACCEPTED', 'STORAGE_EXECUTING')), false, 'PENDING after UNCERTAIN (rv-242 m1) must be ignored');
  assert.equal(b.latest(id).reasonCode, 'STORAGE_RESULT_UNKNOWN');
  assert.equal(b.deliver(row('CONFIRMED')), true);
  assert.equal(b.deliver(row('ACCEPTED', 'STORAGE_RESULT_UNKNOWN')), false);
  assert.equal(b.deliver(row('ACCEPTED', 'STORAGE_SAVE_PENDING')), false);
  assert.equal(b.latest(id).status, 'CONFIRMED');
  assert.deepEqual(seen, ['STORAGE_RESULT_UNKNOWN', 'CONFIRMED']);
});

test('B6: equal rank, the later row wins (two PENDING reasons)', () => {
  const b = bus();
  b.deliver(row('ACCEPTED', 'STORAGE_SAVE_PENDING'));
  assert.equal(b.deliver(row('ACCEPTED', 'STORAGE_EXECUTING')), true);
  assert.equal(b.latest(id).reasonCode, 'STORAGE_EXECUTING');
});

test('B2: the same (commandId, status, reasonCode) twice notifies listeners once; a receipt from a later copy is kept', () => {
  const b = bus(), seen = [];
  void b.wait(id, { timeoutMs: null, until: () => false, onUpdate: (c) => seen.push(c.status) });
  b.deliver(row('REJECTED', 'STALE_STORAGE_GENERATION', { receipt: null }));
  assert.equal(b.deliver(row('REJECTED', 'STALE_STORAGE_GENERATION', { receipt: { outcome: 'REJECTED' } })), false);
  assert.deepEqual(seen, ['REJECTED']);
  assert.deepEqual({ ...b.latest(id).receipt }, { outcome: 'REJECTED' });
});

test('B5: deliver keeps the pushed row as sent (no controller/snapshot merge)', () => {
  const b = bus();
  b.deliver({ ...row('CONFIRMED'), controller: { agentMode: 'PERSISTENT_IDLE' }, snapshot: { consistent: true } });
  assert.equal(b.latest(id).controller, undefined);
  assert.equal(b.latest(id).snapshot, undefined);
});

test('B3: pending() lists watched, not-terminal ids (UNCERTAIN included), newest first, at most 8', async () => {
  let clock = 0;
  const b = StateDelta.createCommandBus({ now: () => ++clock });
  const ids = Array.from({ length: 10 }, (_, i) => `${i}23e4567-e89b-42d3-a456-426614174000`);
  for (const value of ids) void b.wait(value, { timeoutMs: null, charId: 7 });
  assert.equal(b.pending().length, 8);
  assert.equal(b.pending()[0], ids[9]);
  b.deliver({ command: { commandId: ids[9], charId: 7, status: 'ACCEPTED', reasonCode: 'GACHA_RESULT_UNKNOWN' } });
  assert.ok(b.pending().includes(ids[9]), 'UNCERTAIN stays pending (MINOR-8)');
  b.deliver({ command: { commandId: ids[8], charId: 7, status: 'CONFIRMED', reasonCode: null } });
  await flush();
  assert.ok(!b.pending().includes(ids[8]));
  assert.equal(b.charOf(ids[0]), 7);
});

test('outcome copy in state-delta.js matches dashboard/command-outcome.mjs for every reason code and status', () => {
  const reasons = [null, ...outcome.PROGRESS_REASONS, ...outcome.UNCERTAIN_REASONS, 'SOME_UNREGISTERED', 'STALE_STORAGE_GENERATION'];
  for (const status of ['QUEUED', 'ACCEPTED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED'])
    for (const reasonCode of reasons) {
      const command = { status, reasonCode };
      assert.equal(StateDelta.commandOutcome(command), outcome.commandOutcome(command), `${status}/${reasonCode}`);
      assert.equal(StateDelta.outcomeRank(StateDelta.commandOutcome(command)), outcome.outcomeRank(outcome.commandOutcome(command)));
    }
  assert.deepEqual({ ...StateDelta.COMMAND_OUTCOME_TEXT }, { ...outcome.COMMAND_OUTCOME_TEXT });
});

test('waitJoin: resolves from pushed live fields alone, re-evaluated per live update, never reads', async () => {
  const b = bus();
  const joined = b.waitJoin(id, (command, live) => live?.map === 'g8l_hub' && live.mode === 'PERSISTENT_IDLE', { charId: 7, timeoutMs: null });
  b.observe(7, 'full', { map: 'prt_fild08', mode: 'AUTO_FARM', rev: 3 });
  b.observe(8, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 1 });
  b.observe(7, 'delta', { mode: 'PERSISTENT_IDLE' });
  let done = null;
  void joined.then((value) => { done = value; });
  await flush();
  assert.equal(done, null, 'mode alone on the old map is not an arrival');
  b.observe(7, 'full', { map: 'g8l_hub', rev: 4 });
  await flush();
  assert.equal(done, null, 'a full replaces the live fields: mode is unknown again');
  b.observe(7, 'delta', { mode: 'PERSISTENT_IDLE' });
  await flush();
  assert.equal(done.live.map, 'g8l_hub');
  assert.equal(done.command, null);
});

test('waitJoin: the timeout is the flow deadline (one timer) and resolves null', async () => {
  const timers = [];
  const b = StateDelta.createCommandBus({ setTimer: (fn, ms) => { timers.push(ms); return setTimeout(fn, 0); }, clearTimer: clearTimeout });
  assert.equal(await b.waitJoin(id, () => false, { charId: 7, timeoutMs: 75_000 }), null);
  assert.deepEqual(timers, [75_000]);
});

test('C8: first full after open, a new epoch and cr:1 each read every pending command once; plain fulls read nothing', async () => {
  const b = bus(), reads = [];
  void b.wait(id, { timeoutMs: null, charId: 7 });
  const replay = StateDelta.createCommandReplay({ bus: b, charId: () => 7,
    read: async (cid, commandId) => { reads.push([cid, commandId]); return { commandId, charId: cid, status: 'ACCEPTED', reasonCode: null }; } });
  replay.opened();
  assert.equal(replay.full({ epoch: 'e1' }), 1);
  assert.equal(replay.full({ epoch: 'e1' }), 0, 'teleport/map fulls do not trigger');
  await flush();
  assert.deepEqual(reads, [[7, id]]);
  assert.equal(replay.full({ epoch: 'e2' }), 1, 'Native restart (new epoch)');
  await flush();
  assert.deepEqual(reads, [[7, id], [7, id]]);
  assert.equal(replay.full({ epoch: 'e2', cr: 1 }), 1, 'congestion drained with dropped command frames');
  await flush();
  assert.deepEqual(reads, [[7, id], [7, id], [7, id]]);
  assert.equal(replay.full({ epoch: 'e2' }), 0);
  replay.opened();
  assert.equal(replay.full({ epoch: 'e2' }), 1, 'a reconnect reads again');
  await flush();
  assert.deepEqual(reads, [[7, id], [7, id], [7, id], [7, id]]);
  b.deliver(row('CONFIRMED'));
  assert.equal(replay.full({ epoch: 'e3' }), 0, 'nothing pending: 0 reads');
});

test('C8: a 503 waits its Retry-After once, then stops; other errors do not retry', async () => {
  const b = bus(), timers = [];
  void b.wait(id, { timeoutMs: null, charId: 7 });
  let calls = 0;
  const replay = StateDelta.createCommandReplay({ bus: b, charId: () => 7, setTimer: (fn, ms) => { timers.push(ms); fn(); },
    read: async () => { calls += 1; throw Object.assign(new Error('busy'), { status: 503, retryAfterMs: 2000 }); } });
  replay.lost();
  for (let i = 0; i < 5; i += 1) await flush();
  assert.equal(calls, 2);
  assert.deepEqual(timers, [2000]);
});
