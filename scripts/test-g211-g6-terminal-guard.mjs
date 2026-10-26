// G8L-211 G6 m-1: a settled manual-travel 409 must not replace, or be offered as, an already pushed
// terminal row of the same command. Iron rule 11: a state that has reached a terminal only moves forward.
// The bus (state-delta.js K1) already keeps the first terminal and counts a later different terminal as a
// conflict; app.js rejectAppCommand refuses to send once isTerminal(latest). This path must do the same
// before deliver, so the settled row is not delivered and the conflict count stays 0.
// Expected rows (independent of the implementation): the pushed row is the one the player already has;
// the 409 body is dashboard.mjs claimManualRefusal settled:'stopped_only'.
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
  const waiting = bus.wait(ID, { charId: CHAR, timeoutMs: 2000, until: () => false, onUpdate: command => seen.push(`${command.status}/${command.reasonCode}`) });
  const error = Object.assign(Error('這次操作沒有完成'), {
    status: 409, acceptanceUnknown: false,
    payload: { error: '這次操作沒有完成', code: 'MANUAL_TRAVEL_STOPPED_ONLY', settled: 'stopped_only' },
  });
  const result = await postServiceCommand(async () => { throw error; }, '/api/world-map-teleport', { method: 'POST' },
    { charId: CHAR, commandId: ID, results: bus, timeoutMs: TIMEOUT_MS });
  const latest = bus.latest(ID, CHAR);
  assert.equal(latest?.status, 'REJECTED');
  assert.equal(latest?.reasonCode, FIRST, 'the already pushed terminal row stays');
  assert.equal(result?.command?.reasonCode, FIRST, 'the join returns the first terminal, not the settled row');
  assert.deepEqual(seen, [`REJECTED/${FIRST}`], 'the waiter is not told about a second terminal');
  assert.equal(bus.stats().conflicts, 0, 'a settled row is not delivered against an existing terminal');
  waiting.catch(() => {});
}, { timeout: 5000 });
