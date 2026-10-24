import {afterEach, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';
import {postServiceCommand} from '../../ops/ro-stack/dashboard/service-entry-session.mjs';
import {requestCommandJson} from '../../ops/ro-stack/dashboard/command-post.mjs';

const owner = {accountId: 3, charId: 7};
const id = '423e4567-e89b-42d3-a456-426614174000';
const deferred = () => {let resolve!: (value?: any) => void; const promise = new Promise<any>(done => {resolve = done;}); return {promise, resolve};};
const drain = async () => {for (let i = 0; i < 6; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => void)[] = [];
afterEach(() => {for (const stop of cleanup.splice(0)) stop(); vi.unstubAllGlobals();});

function browser() {
  const shared = browserRecoveryFixture(), persisted = deferred(), release = deferred();
  let hold = true, wrote = false;
  const storage = {...shared.storage, setItem(key: string, value: string) {shared.storage.setItem(key, value); wrote = true;}};
  // Hold only the first persistence acknowledgement, after the real journal lock has been released.
  const locks = {request(...args: any[]) {return shared.locks.request(...args).then(async (value: any) => {
    if (hold && wrote && args[0].startsWith('g211-command-recovery:')) {hold = false; persisted.resolve(); await release.promise;}
    return value;
  });}};
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: storage, navigator: {locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 'submitting', isCurrent: () => true, recoveryScope: () => owner};
  for (const key of ['CommandTracking', 'StateDelta', 'stateWriter']) vi.stubGlobal(key, c[key]);
  const events: string[] = [], abort = new AbortController();
  const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => owner.charId,
    read: async (_cid: number, commandId: string) => {events.push(`GET ${commandId}`); return null;}});
  cleanup.push(() => {release.resolve(); replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
  return {c, events, replay, persisted, release, abort};
}

for (const event of ['first-full', 'epoch', 'lost', 'reconnect']) it(`${event}: service submission is not a C8 recovery read, even before POST starts`, async () => {
  const h = browser(), response = deferred();
  h.replay.opened();
  if (event !== 'first-full') {h.replay.full({epoch: 'native-a'}); await drain();}
  const started = performance.now();
  const posted = postServiceCommand((_path: string, options: any) => requestCommandJson(async () => {
    h.events.push(`POST ${id}`); return response.promise;
  }, '/api/ro/agents/7/ownership/commands', options), '/api/ro/agents/7/ownership/commands',
  {method: 'POST', body: JSON.stringify({action: 'service_enter', serviceKind: 'KAFRA', commandId: id})},
  {charId: owner.charId, commandId: id, signal: h.abort.signal, results: h.c.StateDelta.commands});
  await h.persisted.promise;
  if (event === 'lost') h.replay.lost();
  else if (event === 'reconnect') {h.replay.opened(); h.replay.full({epoch: 'native-a'});}
  else h.replay.full({epoch: event === 'epoch' ? 'native-b' : 'native-a'});
  await drain();
  const before = [...h.events];
  h.release.resolve(); await drain();
  const during = [...h.events];
  // The observer must still accept push before the held POST response returns.
  h.c.StateDelta.commands.deliver({command: {commandId: id, charId: 7, accountId: 3, action: 'service_enter', status: 'REJECTED', reasonCode: 'SERVICE_ENTRY_ACTIVITY_BUSY'}});
  expect((await posted)?.command.status).toBe('REJECTED');
  response.resolve(new Response(JSON.stringify({command: {commandId: id, charId: 7, status: 'QUEUED'}}), {status: 202}));
  await drain();
  console.log(`MEASURE ${event} beforePOST=${JSON.stringify(before)} duringPOST=${JSON.stringify(during)} elapsedMs=${(performance.now() - started).toFixed(2)}`);
  expect(before).toEqual([]);
  expect(during).toEqual([`POST ${id}`]);
});

it('a durable identity whose original delivery ended still recovers once on true re-entry', async () => {
  const h = browser(), recovery = h.c.CommandTracking.captureRecovery(7);
  const begin = recovery.journal.begin(owner, id);
  await h.persisted.promise; h.release.resolve(); await begin;
  h.replay.opened(); h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.events).toEqual([`GET ${id}`]);
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.events).toEqual([`GET ${id}`]);
});
