import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from './browser-recovery-fixture.mjs';

// Shared by the normal Vitest regression and its native-Node mutation runs. Only external browser primitives are fixtures.
export async function pendingRearmScenario() {
  const owner = {accountId: 3, charId: 7}, id = '723e4567-e89b-42d3-a456-426614174000';
  const shared = browserRecoveryFixture(), reads = [], timers = [];
  const drain = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console,
    localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 'owner', isCurrent: () => true, recoveryScope: () => owner};
  const bus = c.StateDelta.commands, journal = c.CommandTracking.captureRecovery(7).journal;
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => 7,
    read: async (_cid, commandId) => {reads.push(commandId); return {commandId, ...owner, action: 'world_map_teleport',
      payload: {kind: 'town'}, status: reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED'};},
    setTimer: (_work, ms) => {timers.push(ms); throw Error('no retry timer for a nonterminal result');}});
  try {
    await journal.begin(owner, id);
    replay.opened(); replay.full({epoch: 'native-a'}); await drain();
    assert.deepEqual(reads, [id]);
    assert.deepEqual(Array.from(await journal.pending(owner), entry => entry.commandId), [id]);
    await drain(); assert.deepEqual(reads, [id]); // finishing the GET is not a new event
    replay.full({epoch: 'native-a', reason: 'teleport'}); await drain();
    assert.deepEqual(reads, [id, id], 'ordinary full must read the re-armed pending ID exactly once');
    assert.equal(bus.latest(id)?.status, 'CONFIRMED');
    assert.equal((await journal.pending(owner)).length, 0);
    replay.full({epoch: 'native-a'}); await drain();
    assert.deepEqual(reads, [id, id]); assert.deepEqual(timers, []);
  } finally {replay.closed(); c.CommandTracking.cancelAll();}
}
