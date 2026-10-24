import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

for (const event of ['reconnect', 'lost', 'epoch', 'cr', '404']) it(`original viewer/foreign duplicate/${event}: retains its one-shot C8 read without abandon`, async () => {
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
    read: async () => {events.push('GET'); if (event === '404') throw Object.assign(Error('missing'), {status: 404}); return terminal;},
    abandon: async () => {events.push('ABANDON'); return null;}});
  let settled: unknown = 'waiting';
  try {
    replay.opened(); replay.full({epoch: 'native-a'}); await drain();
    void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal}).then((value: unknown) => {settled = value;});
    await c.CommandTracking.post(async () => {events.push('POST'); return {data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}};}, {commandId: id, charId: 7});
    const duplicate = foreign.CommandTracking.post(async () => {throw Error('duplicate must not POST');}, {commandId: id, charId: 7}).catch((error: {code: string}) => error);
    await held.promise;
    const capture = c.CommandTracking.captureRecovery(7);
    if (event === '404') await capture.journal.exhaust(owner, id);
    if (event === 'lost') replay.lost();
    else if (event === 'epoch') replay.full({epoch: 'native-b'});
    else if (event === 'cr') replay.full({epoch: 'native-a', cr: 1});
    else {replay.opened(); replay.full({epoch: 'native-a'});}
    await drain();
    expect(events).toEqual(['POST', 'GET']); // The foreign lease is still live here.
    if (event === '404') expect((await capture.journal.pending(owner))[0].claimed).toBe(false);
    release.resolve(); expect((await duplicate).code).toBe('COMMAND_ALREADY_TRACKED'); await drain();
    console.log(`FOREIGN_LEASE ${event} events=${JSON.stringify(events)} settled=${JSON.stringify(settled)}`);
    expect(events).toEqual(['POST', 'GET']);
    expect(settled).toEqual(event === '404' ? 'waiting' : terminal);
  } finally {release.resolve(); replay.closed(); abort.abort(); c.CommandTracking.cancelAll(); foreign.CommandTracking.cancelAll();}
}, 15000);

for (const phase of ['before-POST', 'started']) it(`a local ${phase} delivery appearing during an asynchronous C8 lease probe is not foreign`, async () => {
  const owner = {accountId: 3, charId: 7}, id = '723e4567-e89b-42d3-a456-426614174000';
  const shared = browserRecoveryFixture();
  const deferred = () => {let resolve!: () => void; const promise = new Promise<void>(done => {resolve = done;}); return {promise, resolve};};
  const probe = deferred(), releaseProbe = deferred(), begun = deferred(), releaseBegin = deferred(), started = deferred(), response = deferred();
  const drain = async () => {for (let i = 0; i < 10; i++) await new Promise<void>(resolve => setImmediate(resolve));};
  let intercepted = false;
  const locks = {async request(...args: Parameters<typeof shared.locks.request>) {
    if (args[0].startsWith('g211-command-delivery:') && args[1].ifAvailable && !intercepted) {
      intercepted = true; probe.resolve(); await releaseProbe.promise;
    }
    const value = await shared.locks.request(...args);
    if (phase === 'before-POST' && args[0].startsWith('g211-command-recovery:') && value === true) {begun.resolve(); await releaseBegin.promise;}
    return value;
  }};
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 't', isCurrent: () => true, recoveryScope: () => owner};
  const events: string[] = [], abort = new AbortController();
  const terminal = {commandId: id, ...owner, action: 'service_enter', status: 'CONFIRMED'};
  const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => 7,
    read: async () => {events.push('GET'); return terminal;}});
  let post: Promise<unknown> | undefined;
  try {
    void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal});
    replay.opened(); replay.full({epoch: 'native-a'}); await probe.promise;
    post = c.CommandTracking.post(async () => {events.push('POST'); started.resolve(); await response.promise; return {data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}};}, {commandId: id, charId: 7});
    if (phase === 'before-POST') await begun.promise; else await started.promise;
    releaseProbe.resolve(); await drain();
    expect(events).toEqual(phase === 'before-POST' ? [] : ['POST']);
    releaseBegin.resolve(); await started.promise; response.resolve(); await post; await drain();
    expect(events).toEqual(phase === 'before-POST' ? ['POST'] : ['POST', 'GET']);
  } finally {releaseProbe.resolve(); releaseBegin.resolve(); response.resolve(); replay.closed(); abort.abort(); c.CommandTracking.cancelAll(); await post?.catch(() => {});}
}, 15000);
