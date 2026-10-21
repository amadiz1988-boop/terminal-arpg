// G8L-211 W-RESULT-a K1 (M1 PLAN §1.4): the browser CommandBus (dashboard/state-delta.js) accepts the FIRST terminal row of a command
// and drops a later terminal row that differs (both sources can answer in `both` mode: Native frame + web row). The drop is counted
// (stats().conflicts) and handed to onConflict (the hook W-RESULT-b wires to the server-side mismatch record). The `stage` of an accept
// receipt (ACCEPTED + stage) is part of the dedupe key. Real state-delta.js in a vm; table-driven (cases are plain data for TT).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const context = { setTimeout, clearTimeout, AbortController };
context.globalThis = context;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'])
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'), context);
const { StateDelta } = context;
const id = '123e4567-e89b-42d3-a456-426614174000';
const row = (status, reasonCode = null, extra = {}) => ({ command: { commandId: id, charId: 7, action: 'world_map_teleport', status, reasonCode, ...extra } });
const run = (rows, options = {}) => {
  const conflicts = [], seen = [];
  const bus = StateDelta.createCommandBus(options);
  bus.onConflict((c) => conflicts.push(c));
  void bus.wait(id, { timeoutMs: null, until: () => false, onUpdate: (c) => seen.push(`${c.status}/${c.reasonCode ?? ''}/${c.stage ?? ''}`) });
  const results = rows.map((r) => bus.deliver(r));
  return { bus, conflicts, seen, results };
};

// name, first row, second row, status of the row the bus keeps
export const CONFLICT_CASES = [
  ['CONFIRMED then REJECTED', row('CONFIRMED'), row('REJECTED', 'WORLD_MAP_TELEPORT_REJECTED'), 'CONFIRMED'],
  ['REJECTED then CONFIRMED', row('REJECTED', 'WORLD_MAP_TELEPORT_REJECTED'), row('CONFIRMED'), 'REJECTED'],
  ['REJECTED reason A then reason B', row('REJECTED', 'LEVEL_TOO_LOW'), row('REJECTED', 'INSUFFICIENT_ZENY'), 'REJECTED'],
  ['CONFIRMED then closed-unknown', row('CONFIRMED'), row('CANCELLED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN'), 'CONFIRMED'],
  ['closed-unknown then CONFIRMED', row('CANCELLED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN'), row('CONFIRMED'), 'CANCELLED'],
  ['CONFIRMED then CANCELLED (ordinary)', row('CONFIRMED'), row('CANCELLED', 'quarantine_recovery_cancelled'), 'CONFIRMED'],
];
for (const [name, first, second, keptStatus] of CONFLICT_CASES) {
  test(`K1: ${name}: the first terminal wins, the second is dropped, counted once, never notified`, () => {
    const { bus, conflicts, seen, results } = run([first, second]);
    assert.deepEqual(results, [true, false]);
    assert.equal(seen.length, 1, 'listeners hear one terminal');
    assert.equal(bus.latest(id).status, keptStatus);
    assert.equal(bus.stats().conflicts, 1);
    assert.equal(conflicts.length, 1);
    assert.deepEqual({ ...conflicts[0], first: { ...conflicts[0].first }, second: { ...conflicts[0].second } },
      { commandId: id, charId: 7, action: 'world_map_teleport',
        first: { status: first.command.status, reasonCode: first.command.reasonCode },
        second: { status: second.command.status, reasonCode: second.command.reasonCode } });
  });
}

test('K1: the same terminal twice is a duplicate, not a conflict (B2 unchanged; a later copy with a receipt is kept)', () => {
  const { bus, conflicts, seen, results } = run([row('CONFIRMED'), row('CONFIRMED', null, { receipt: { ok: 1 } })]);
  assert.deepEqual(results, [true, false]);
  assert.equal(bus.stats().conflicts, 0);
  assert.equal(conflicts.length, 0);
  assert.equal(seen.length, 1);
  assert.deepEqual({ ...bus.latest(id).receipt }, { ok: 1 });
});

test('K1: a lower rank after a terminal is still ignored silently (B6), and is not a conflict', () => {
  const { bus, results } = run([row('CONFIRMED'), row('ACCEPTED', 'STORAGE_RESULT_UNKNOWN'), row('ACCEPTED')]);
  assert.deepEqual(results, [true, false, false]);
  assert.equal(bus.stats().conflicts, 0);
});

test('K1: progress and uncertain rows before the terminal still advance; only terminal-vs-terminal conflicts', () => {
  const { bus, seen, results } = run([row('QUEUED'), row('ACCEPTED', 'STORAGE_SAVE_PENDING'), row('ACCEPTED', 'STORAGE_RESULT_UNKNOWN'),
    row('ACCEPTED', 'MERCHANT_RESULT_UNKNOWN'), row('CONFIRMED')]);
  assert.deepEqual(results, [true, true, true, true, true]);
  assert.equal(bus.stats().conflicts, 0);
  assert.equal(seen.at(-1), 'CONFIRMED//');
});

test('K1: a row for another character (not the observed one) is not a conflict with this character\'s terminal', () => {
  const bus = StateDelta.createCommandBus();
  void bus.wait(id, { timeoutMs: null, charId: 7, until: () => false });
  assert.equal(bus.deliver(row('CONFIRMED')), true);
  assert.equal(bus.deliver({ command: { ...row('REJECTED', 'LEVEL_TOO_LOW').command, charId: 8 } }), false);
  assert.equal(bus.stats().conflicts, 0);
  assert.equal(bus.latest(id).status, 'CONFIRMED');
});

test('K1: the conflict log is bounded (newest kept, oldest dropped) and the onConflict listener is optional', () => {
  const bus = StateDelta.createCommandBus();
  for (let i = 0; i < 300; i += 1) {
    const cid = `${String(i).padStart(8, '0')}-e89b-42d3-a456-426614174000`;
    bus.deliver({ command: { commandId: cid, charId: 7, status: 'CONFIRMED' } });
    bus.deliver({ command: { commandId: cid, charId: 7, status: 'REJECTED', reasonCode: 'LEVEL_TOO_LOW' } });
  }
  assert.equal(bus.stats().conflicts, 300);
  assert.ok(bus.stats().recent.length <= 32);
  assert.equal(bus.stats().recent.at(-1).commandId, '00000299-e89b-42d3-a456-426614174000');
});

// stage: the accept receipt (ACCEPTED + stage, reason null) is PENDING, but a different stage is news.
test('stage: ACCEPTED without a stage, then ACCEPTED with stage TRAVEL, is a new row; the same stage twice is a duplicate', () => {
  const { bus, seen, results } = run([row('ACCEPTED'), row('ACCEPTED', null, { stage: 'TRAVEL' }), row('ACCEPTED', null, { stage: 'TRAVEL' })]);
  assert.deepEqual(results, [true, true, false]);
  assert.deepEqual(seen, ['ACCEPTED//', 'ACCEPTED//TRAVEL']);
  assert.equal(bus.latest(id).stage, 'TRAVEL');
});

test('stage: a stage row after the terminal is ignored; the terminal after a stage row still settles', () => {
  const late = run([row('CONFIRMED'), row('ACCEPTED', null, { stage: 'TRAVEL' })]);
  assert.deepEqual(late.results, [true, false]);
  const normal = run([row('ACCEPTED', null, { stage: 'TRAVEL' }), row('REJECTED', 'WORLD_MAP_TELEPORT_REJECTED')]);
  assert.deepEqual(normal.results, [true, true]);
  assert.equal(normal.bus.stats().conflicts, 0);
});
