// G8L-211 G6 m-1: a settled manual-travel 409 must not replace, or be offered as, an already pushed
// terminal row of the same command. Iron rule 11: a state that has reached a terminal only moves forward.
// The bus (state-delta.js K1) already keeps the first terminal and counts a later different terminal as a
// conflict; app.js rejectAppCommand refuses to send once isTerminal(latest). This path must do the same
// before deliver, so the settled row is not delivered and the conflict count stays 0.
// Expected rows (independent of the implementation): the pushed row is the one the player already has;
// the 409 body is dashboard.mjs claimManualRefusal settled:'stopped_only'.
// Iron rule 11 order is PENDING < UNCERTAIN < terminal. Only a terminal prior is kept. A QUEUED prior
// and an UNCERTAIN prior (ACCEPTED + an uncertain reason) must still be closed by the settled row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { postServiceCommand } from '../ops/ro-stack/dashboard/service-entry-session.mjs';

const vmContext = { setTimeout, clearTimeout };
vmContext.globalThis = vmContext;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), vmContext);

const ID = '323e4567-e89b-42d3-a456-426614174000';
const CHAR = 7;
const FIRST = 'WORLD_MAP_TELEPORT_COOLDOWN';
const TIMEOUT_MS = 400;

test('G6: a settled stopped_only 409 does not replace or re-notify an already pushed terminal row', async () => {
  const bus = vmContext.StateDelta.createCommandBus();
  globalThis.StateDelta = { commands: bus };
  bus.deliver({ command: { commandId: ID, charId: CHAR, status: 'REJECTED', reasonCode: FIRST } });
  const seen = [];
  const stop = new AbortController();
  const waiting = bus.wait(ID, { charId: CHAR, timeoutMs: 2000, until: () => false, signal: stop.signal, onUpdate: command => seen.push(`${command.status}/${command.reasonCode}`) });
  const error = settledStoppedOnly();
  const result = await postServiceCommand(async () => { throw error; }, '/api/world-map-teleport', { method: 'POST' },
    { charId: CHAR, commandId: ID, results: bus, timeoutMs: TIMEOUT_MS });
  const latest = bus.latest(ID, CHAR);
  assert.equal(latest?.status, 'REJECTED');
  assert.equal(latest?.reasonCode, FIRST, 'the already pushed terminal row stays');
  assert.equal(result?.command?.reasonCode, FIRST, 'the join returns the first terminal, not the settled row');
  assert.deepEqual(seen, [`REJECTED/${FIRST}`], 'the waiter is not told about a second terminal');
  assert.equal(bus.stats().conflicts, 0, 'a settled row is not delivered against an existing terminal');
  stop.abort();
  await waiting;
}, { timeout: 5000 });

test('G6: a settled stopped_only 409 still closes a join whose prior row is not terminal', async () => {
  const priors = [
    { status: 'QUEUED', reasonCode: null, label: 'PENDING' },
    { status: 'ACCEPTED', reasonCode: 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN', label: 'UNCERTAIN' },
  ];
  for (const [index, prior] of priors.entries()) {
    const bus = vmContext.StateDelta.createCommandBus();
    const id = `423e4567-e89b-42d3-a456-42661417400${index}`;
    bus.deliver({ command: { commandId: id, charId: CHAR, status: prior.status, reasonCode: prior.reasonCode } });
    const result = await Promise.race([
      postServiceCommand(async () => { throw settledStoppedOnly(); }, '/api/world-map-teleport', { method: 'POST' },
        { charId: CHAR, commandId: id, results: bus, timeoutMs: TIMEOUT_MS }),
      new Promise(resolve => setTimeout(() => resolve({ hung: true }), 1500)),
    ]);
    assert.notEqual(result?.hung, true, `${prior.label}: the settled row must end the join`);
    const latest = bus.latest(id, CHAR);
    assert.equal(latest?.status, 'REJECTED', prior.label);
    assert.equal(latest?.reasonCode, 'MANUAL_TRAVEL_STOPPED_ONLY', prior.label);
    assert.equal(result?.command?.reasonCode, 'MANUAL_TRAVEL_STOPPED_ONLY', prior.label);
    assert.equal(bus.stats().conflicts, 0, prior.label);
  }
}, { timeout: 5000 });

function settledStoppedOnly() {
  return Object.assign(Error('這次操作沒有完成'), {
    status: 409, acceptanceUnknown: false,
    payload: { error: '這次操作沒有完成', code: 'MANUAL_TRAVEL_STOPPED_ONLY', settled: 'stopped_only' },
  });
}
