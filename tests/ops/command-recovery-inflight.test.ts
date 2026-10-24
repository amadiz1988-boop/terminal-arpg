import {afterEach, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

const owner = {accountId: 3, charId: 7};
const id = '523e4567-e89b-42d3-a456-426614174000';
const deferred = <T = void>() => {let resolve!: (value: T) => void; const promise = new Promise<T>(done => {resolve = done;}); return {promise, resolve};};
const drain = async () => {for (let i = 0; i < 10; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => void)[] = [];
afterEach(() => {for (const stop of cleanup.splice(0)) stop();});

for (const event of ['reconnect', 'lost', 'epoch']) it(`in-flight POST/${event}: C8 recovers the lost terminal once after the 202`, async () => {
  const shared = browserRecoveryFixture();
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 't', isCurrent: () => true, recoveryScope: () => owner};
  const events: string[] = [], abort = new AbortController(), entered = deferred();
  const response = deferred<{data: {command: object}}>();
  const terminal = {commandId: id, ...owner, action: 'service_enter', status: 'CONFIRMED'};
  const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => owner.charId,
    read: async () => {events.push('GET'); return terminal;}});
  cleanup.push(() => {response.resolve({data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}}); replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
  replay.opened(); replay.full({epoch: 'native-a'}); await drain();
  let settled: unknown = 'waiting';
  void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal}).then((value: unknown) => {settled = value;});
  const start = performance.now();
  const posted = c.CommandTracking.post(async () => {events.push('POST'); entered.resolve(); return response.promise;},
    {commandId: id, charId: 7, signal: abort.signal});
  await entered.promise;
  expect(events).toEqual(['POST']);
  // Native has finished, but its terminal push was lost while this viewer was disconnected.
  if (event === 'reconnect') {replay.opened(); replay.full({epoch: 'native-a'});}
  else if (event === 'lost') replay.lost();
  else replay.full({epoch: 'native-b'});
  await drain();
  expect(events).toEqual(['POST']);
  response.resolve({data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}});
  await posted; await drain();
  console.log(`INFLIGHT ${event} events=${JSON.stringify(events)} settled=${JSON.stringify(settled)} elapsedMs=${(performance.now() - start).toFixed(2)}`);
  expect(events).toEqual(['POST', 'GET']);
  expect(settled).toEqual(terminal);
});
