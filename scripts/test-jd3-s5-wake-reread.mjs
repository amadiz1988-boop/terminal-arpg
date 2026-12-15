// G8L-211 J-D3 S5 (PLAN §7, F168/F169): wakeReread=false stops the Web live state loader on both entries (wake and
// dirty/drain). Native already pushes the changed fields (rAthena clif_* sends the value itself, roBrowser applies it in
// its packet hook), so a wake is only a hint. SUB / replay / SNAP and the single-viewer stall close stay. Default = today.
// Real StateSseBroker + PaNotifyRelay + command-result-push; fake transport, fake SQL, fake clock. No DB, no Native.
import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker, StateSseRollout} from '../ops/ro-stack/state-sse.mjs';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const parsed = (response, type) => response.writes.filter((b) => b.includes(`event: ${type}\n`))
  .map((b) => JSON.parse(b.split('\n').find((x) => x.startsWith('data: ')).slice(6)));

function rig(t, settings = {}, options = {}) {
  const now = {t: 1_000_000}, loads = [], sql = [];
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now.t});
  transport.up();
  const broker = new StateSseBroker({relay, clock: () => now.t, heartbeatMs: 600_000, changeCheckMs: 600_000,
    minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 0, congestedCloseMs: 30_000, log() {}, ...options,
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
  // dashboard.mjs wiring: admission = register + expectWake (:3481, :3496); a result wake = broker.wake + push.wake (:487, :1320).
  const admit = (n, cid = 7) => { push.register(cid, ID(n), 'item_use'); broker.expectWake(cid, ID(n)); };
  const resultWake = async (cid = 7) => { broker.wake({characterId: cid}); await push.wake({characterId: cid}); await new Promise(setImmediate); };
  t.after(() => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); });
  return {now, loads, sql, transport, relay, broker, push, open, viewer, admit, resultWake};
}

test('rollout: wakeReread is true unless the file says false (default = today)', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'jd3-s5-')), path = join(dir, 'state-sse-rollout.json');
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(path, JSON.stringify({wakeReread: false}));
  assert.equal((await new StateSseRollout({configPath: path, cacheMs: 0}).settings()).wakeReread, false);
  writeFileSync(path, JSON.stringify({wakeReread: 'false'}));
  assert.equal((await new StateSseRollout({configPath: path, cacheMs: 0}).settings()).wakeReread, undefined, 'only a real false turns it off');
  const broker = new StateSseBroker({relay: null, loadState: async () => ({status: 200, body: {}}), log() {}});
  assert.equal(broker.settings.wakeReread, true);
  broker.applySettings({delta: true});
  assert.equal(broker.settings.wakeReread, true);
  broker.applySettings({delta: true, wakeReread: false});
  assert.equal(broker.settings.wakeReread, false);
});

test('wake_and_backpressure_drain_never_call_live_state_loader_when_native_values_enabled', async (t) => {
  // Control: the transition mode (default) still reads on wake, so the spy is real.
  const control = rig(t);
  control.open(); control.transport.emit(full(1));
  control.admit(1); await control.resultWake();
  assert.equal(control.loads.length, 1, 'transition mode: one wake read');

  const h = rig(t, {wakeReread: false});
  const response = h.open(); h.transport.emit(full(1));
  // Entry 1: wake on a readable viewer.
  h.admit(1); await h.resultWake();
  assert.deepEqual(h.loads, [], 'wake: no live loader');
  assert.equal(h.broker.wakeReads.size, 0, 'wake: no read scheduled');
  assert.equal(h.viewer().dirty, false);
  // Entry 2: a wake while the viewer waits for drain, then the drain.
  response.ok = false; h.transport.emit(delta(2, {hp: [2, 10]})); response.ok = true;
  assert.notEqual(h.viewer().stalledAt, null);
  h.admit(2); await h.resultWake();
  assert.equal(h.viewer().dirty, false, 'stalled: no read owed for the drain');
  response.emit('drain'); await new Promise(setImmediate);
  assert.deepEqual(h.loads, [], 'drain: no live loader');

  // A read owed before the switch (dirty viewer, queued and timed wake reads) is dropped, not run, after it.
  const late = rig(t, {}, {maximumConcurrentWakeLoads: 0});
  const lateResponse = late.open(); late.transport.emit(full(1));
  late.admit(3); late.broker.wake({characterId: 7});
  assert.ok(late.broker.wakeQueue.has(7), 'queued wake read');
  lateResponse.ok = false; late.transport.emit(delta(2, {hp: [3, 10]})); lateResponse.ok = true;
  late.admit(4); late.broker.wake({characterId: 7});
  assert.equal(late.viewer().dirty, true, 'drain read owed');
  late.broker.applySettings({delta: true, wakeReread: false});
  late.broker.maximumConcurrentWakeLoads = 8;
  late.broker.pumpLoads();
  lateResponse.emit('drain'); await new Promise(setImmediate);
  assert.deepEqual(late.loads, [], 'owed reads are dropped after the switch');
  assert.equal(late.broker.wakeQueue.size + late.broker.wakeReads.size, 0);
  assert.equal(late.viewer().dirty, false);

  t.mock.timers.enable({apis: ['setTimeout']});
  const timed = rig(t, {}, {wakeLoadIntervalMs: 1000, minimumLoadIntervalMs: 1000});
  timed.open(); timed.transport.emit(full(1));
  timed.broker.wakeReads.set(7, {lastAt: timed.now.t});
  timed.admit(5); timed.broker.wake({characterId: 7});
  assert.ok(timed.broker.wakeReads.get(7)?.timer, 'timed wake read armed');
  timed.broker.applySettings({delta: true, wakeReread: false});
  t.mock.timers.tick(1000); await new Promise(setImmediate);
  assert.deepEqual(timed.loads, [], 'a timer armed before the switch reads nothing');
});

test('native_delta_updates_view_with_zero_internal_api_state', async (t) => {
  const h = rig(t, {commandSource: 'native', wakeReread: false});
  const response = h.open(); h.transport.emit(full(1));
  h.admit(1); await h.resultWake();
  h.transport.emit(delta(2, {hp: [5, 10], zeny: 900}));
  const deltas = parsed(response, 'delta');
  assert.deepEqual(deltas.map((d) => d.f), [{hp: [5, 10], zeny: 900}], 'the Native delta is the update');
  assert.equal(parsed(response, 'patch').length, 0, 'no Web-built wake patch');
  assert.deepEqual(h.loads, [], 'zero internal /api/state');
  assert.deepEqual(h.sql, [], 'native-only result: zero W2 queries');
});

test('source_switch_keeps_inflight_command_once_across_native_restart', async (t) => {
  const h = rig(t, {commandSource: 'both', wakeReread: false});
  const response = h.open(); h.transport.emit(full(1));
  h.admit(1);
  assert.equal(h.push.has(7, ID(1)), true, 'in flight before the switch');
  h.broker.applySettings({delta: true, commandSource: 'native', wakeReread: false});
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
  const h = rig(t, {commandSource: 'both', wakeReread: false});
  h.open(); h.transport.emit(full(1));
  h.admit(1);
  await h.resultWake();
  assert.deepEqual(h.loads, [], 'observation mode: no live loader');
  // Rollback: the switch is removed (back to the transition mode). The pending command and its one read budget survive.
  h.broker.applySettings({delta: true, commandSource: 'both'});
  assert.equal(h.push.has(7, ID(1)), true, 'pending survives the rollback');
  await h.resultWake();
  assert.deepEqual(h.loads, [7], 'the kept hint owes exactly one read');
  await h.resultWake();
  assert.deepEqual(h.loads, [7], 'repeated wakes do not poll');
  assert.deepEqual(h.sql.filter((s) => /INSERT/i.test(s)), [], 'nothing is resent');
});

test('sub_snap_replay_and_single_viewer_stall_remain', async (t) => {
  const h = rig(t, {wakeReread: false});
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
