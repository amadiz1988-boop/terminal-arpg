import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

it('an accepted command in its original viewer still recovers after a foreign duplicate delivery lease ends', async () => {
  const owner = {accountId: 3, charId: 7}, id = '623e4567-e89b-42d3-a456-426614174000';
  const shared = browserRecoveryFixture();
  const deferred = () => {let resolve!: () => void; const promise = new Promise<void>(done => {resolve = done;}); return {promise, resolve};};
  const drain = async () => {for (let i = 0; i < 10; i++) await new Promise<void>(resolve => setImmediate(resolve));};
  const held = deferred(), release = deferred();
  const browser = (locks: typeof shared.locks) => {
    const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks}});
    for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
      vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
    c.stateWriter = {token: () => 't', isCurrent: () => true, recoveryScope: () => owner};
    return c;
  };
  const c = browser(shared.locks);
  const foreign = browser({request(...args: Parameters<typeof shared.locks.request>) {
    return shared.locks.request(...args).then(async value => {
      // The duplicate found an existing durable ID, but has not received journal.begin's acknowledgement yet.
      if (args[0].startsWith('g211-command-recovery:') && value === false) {held.resolve(); await release.promise;}
      return value;
    });
  }});
  const terminal = {commandId: id, ...owner, action: 'service_enter', status: 'CONFIRMED'};
  const events: string[] = [], abort = new AbortController();
  const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => 7,
    read: async () => {events.push('GET'); return terminal;}});
  let settled: unknown = 'waiting';
  try {
    replay.opened(); replay.full({epoch: 'native-a'}); await drain();
    void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal}).then((value: unknown) => {settled = value;});
    await c.CommandTracking.post(async () => {events.push('POST'); return {data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}};}, {commandId: id, charId: 7});
    const duplicate = foreign.CommandTracking.post(async () => {throw Error('duplicate must not POST');}, {commandId: id, charId: 7}).catch((error: {code: string}) => error);
    await held.promise;
    replay.opened(); replay.full({epoch: 'native-a'}); await drain();
    release.resolve(); expect((await duplicate).code).toBe('COMMAND_ALREADY_TRACKED'); await drain();
    console.log(`FOREIGN_LEASE events=${JSON.stringify(events)} settled=${JSON.stringify(settled)}`);
    expect(events).toEqual(['POST', 'GET']);
    expect(settled).toEqual(terminal);
  } finally {release.resolve(); replay.closed(); abort.abort(); c.CommandTracking.cancelAll(); foreign.CommandTracking.cancelAll();}
}, 15000);
