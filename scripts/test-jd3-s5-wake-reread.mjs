// G8L-211 J-D3 S5 (PLAN §7, F168/F169), PK-W4: the wakeReread switch and the wake read are gone (wake/drain 0 reads, the Native
// delta is the update: scripts/test-pk-w4-no-wake-reread.mjs). What stays here: a commandSource switch or re-apply keeps an
// in-flight command once and resends nothing, and SUB / replay / SNAP and the single-viewer stall close stay.
// Real StateSseBroker + PaNotifyRelay + command-result-push; fake transport, fake SQL, fake clock. No DB, no Native.
import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const parsed = (response, type) => response.writes.filter((b) => b.includes(`event: ${type}\n`))
  .map((b) => JSON.parse(b.split('\n').find((x) => x.startsWith('data: ')).slice(6)));

function rig(t, settings = {}) {
  const now = {t: 1_000_000}, loads = [], sql = [];
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now.t});
  transport.up();
  const broker = new StateSseBroker({relay, clock: () => now.t, heartbeatMs: 600_000, changeCheckMs: 600_000,
    minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 0, congestedCloseMs: 30_000, log() {},
    loadState: async (viewer) => { loads.push(viewer.characterId); return {status: 200, body: {character: {charId: viewer.characterId}, hp: [1, 10]}}; }});
  broker.applySettings({delta: true, safetyNetMs: 5000, ...settings});
  const push = createCommandResultPush({sql: async (s) => { sql.push(s); return ''; }, broker, clock: () => now.t, log() {}});
  const page = () => Object.assign(new EventEmitter(), {writes: [], ok: true, writableLength: 0, writeHead() {},
    write(x) { this.writes.push(String(x)); return this.ok; }, end() { this.writableEnded = true; this.emit('close'); }});
  const open = (cid = 7, extra = {}) => {
    const response = page();
    assert.equal(broker.subscribe({response, accountId: cid, characterId: cid, optIn: true, token: `page.${cid}`, sessionHash: 's', ...extra}), true);
    return response;
  };
  const viewer = (cid = 7) => [...(broker.byCharacter.get(cid) ?? [])][0];
  // The old dashboard.mjs wiring (as in test-pk-w4-no-wake-reread.mjs): whatever of the wake still exists is driven, so a
  // reintroduced wake read shows up in loads / sql.
  const admit = (n, cid = 7) => { push.register(cid, ID(n), 'item_use'); broker.expectWake?.(cid, ID(n)); };
  const resultWake = async (cid = 7) => { broker.wake?.({characterId: cid}); await push.wake?.({characterId: cid}); await new Promise(setImmediate); };
  t.after(() => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); });
  return {now, loads, sql, transport, relay, broker, push, open, viewer, admit, resultWake};
}

test('source_switch_keeps_inflight_command_once_across_native_restart', async (t) => {
  const h = rig(t, {commandSource: 'both'});
  const response = h.open(); h.transport.emit(full(1));
  h.admit(1);
  assert.equal(h.push.has(7, ID(1)), true, 'in flight before the switch');
  h.broker.applySettings({delta: true, commandSource: 'native'});
  // Native restart: a new epoch baseline, then the result frame; a duplicate after the restart is the same command.
  h.transport.emit(full(1, {}, 'e2'));
  const frame = {v: 1, t: 'command', cid: 7, epoch: 'e2', command: {commandId: ID(1), charId: 7, action: 'item_use', status: 'CONFIRMED'}};
  h.transport.emit(frame);
  await h.resultWake();
  h.transport.emit(frame);
  // The page's real command bus (state-delta.js, K1 first terminal wins) receives what the stream wrote.
  const ctx = {AbortController, console, setTimeout, clearTimeout}; ctx.globalThis = ctx;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const bus = ctx.StateDelta.createCommandBus(), seen = [];
  bus.subscribe((command) => seen.push(`${command.commandId}:${command.status}`), {charId: 7});
  assert.equal(parsed(response, 'command').length, 2, 'the duplicate also reaches the page');
  for (const event of parsed(response, 'command')) bus.deliver(event);
  assert.deepEqual(seen, [`${ID(1)}:CONFIRMED`], 'the in-flight command settles once on the page');
  assert.equal(h.transport.calls.filter((c) => c[0] === 'SUB').length, 1, 'restart re-entry is the relay, not a new SUB here');
  assert.deepEqual(h.loads, [], 'no live loader across the restart');
  assert.deepEqual(h.sql.filter((s) => /INSERT/i.test(s)), [], 'never resent');
});

test('rollback_to_both_preserves_pending_without_resend', async (t) => {
  const h = rig(t, {commandSource: 'both'});
  h.open(); h.transport.emit(full(1));
  h.admit(1);
  await h.resultWake();
  assert.deepEqual(h.loads, [], 'observation mode: no live loader');
  // Rollback: the settings are applied again. The pending command survives; a wake still reads nothing (PK-W4).
  h.broker.applySettings({delta: true, commandSource: 'both'});
  assert.equal(h.push.has(7, ID(1)), true, 'pending survives the rollback');
  await h.resultWake();
  await h.resultWake();
  assert.deepEqual(h.loads, [], 'repeated wakes do not poll');
  assert.deepEqual(h.sql.filter((s) => /INSERT/i.test(s)), [], 'nothing is resent');
});

test('sub_snap_replay_and_single_viewer_stall_remain', async (t) => {
  const h = rig(t);
  const a = h.open(7); h.transport.emit(full(1));
  const b = h.open(8); h.transport.emit(full(1, {}, 'e1', 8));
  assert.deepEqual(h.transport.calls.filter((c) => c[0] === 'SUB').map((c) => c[1]), [7, 8], 'SUB per viewer');
  assert.equal(parsed(a, 'full').length, 1);
  // Replay: a covered Last-Event-ID resumes from the relay ring without a full.
  h.transport.emit(delta(2, {hp: [4, 10]}));
  const replay = h.open(7, {resume: true, lastEventId: 'e1:1'});
  assert.deepEqual(parsed(replay, 'delta').map((d) => d.seq), [2], 'replayed from the ring');
  assert.equal(parsed(replay, 'full').length, 0);
  // SNAP: a forced full on a held channel asks Native once.
  const snaps = h.transport.snapshots.length;
  h.open(7, {resume: true, forceFull: true});
  assert.equal(h.transport.snapshots.length, snaps + 1, 'one SNAP');
  // Stall: only the viewer still waiting for drain after 30 s is closed.
  const stalled = h.viewer(7).response;
  h.transport.emit(full(3)); // Native's SNAP answer
  stalled.ok = false; h.transport.emit(delta(4, {hp: [3, 10]})); stalled.ok = true;
  assert.notEqual(h.viewer(7).stalledAt, null);
  h.admit(1, 7); await h.resultWake(7);
  h.admit(2, 8); await h.resultWake(8); // the healthy viewer's wake reads nothing either
  h.now.t += 30_000;
  h.broker.sweepStale();
  assert.equal(h.broker.metrics.stalledClosed, 1);
  assert.equal(h.viewer(7), undefined, 'the stalled viewer is closed');
  assert.ok(h.viewer(8) && !b.writableEnded, 'the other viewer stays');
  assert.deepEqual(h.loads, [], 'no live loader anywhere');
});
