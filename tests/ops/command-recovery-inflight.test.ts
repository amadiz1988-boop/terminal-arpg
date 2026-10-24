import {afterEach, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

const owner = {accountId: 3, charId: 7};
const id = '523e4567-e89b-42d3-a456-426614174000';
const deferred = <T = void>() => {let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => {resolve = done; reject = fail;}); return {promise, resolve, reject};};
const drain = async () => {for (let i = 0; i < 10; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => void)[] = [];
afterEach(() => {for (const stop of cleanup.splice(0)) stop();});
const queued = (commandId = id) => ({data: {command: {commandId, charId: 7, status: 'QUEUED'}}});
const terminal = (commandId = id) => ({commandId, ...owner, action: 'service_enter', status: 'CONFIRMED'});

async function browser(read: (cid: number, commandId: string) => Promise<object | null> = async (_cid, commandId) => terminal(commandId)) {
  const shared = browserRecoveryFixture();
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  let token = 't';
  c.stateWriter = {token: () => token, isCurrent: () => true, recoveryScope: () => owner};
  const events: string[] = [], abort = new AbortController();
  const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => owner.charId,
    read: async (cid: number, commandId: string) => {events.push(`GET ${commandId}`); return read(cid, commandId);}});
  cleanup.push(() => {replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
  replay.opened(); replay.full({epoch: 'native-a'}); await drain();
  const submit = (response: ReturnType<typeof deferred<ReturnType<typeof queued>>>, commandId = id) => {
    cleanup.push(() => response.resolve(queued(commandId)));
    const entered = deferred();
    const posted = c.CommandTracking.post(async () => {events.push(`POST ${commandId}`); entered.resolve(); return response.promise;},
      {commandId, charId: 7, signal: abort.signal});
    return {entered: entered.promise, posted};
  };
  return {c, replay, events, abort, submit, changeOwner: () => {token = 'next';}};
}

for (const event of ['reconnect', 'lost', 'epoch']) it(`in-flight POST/${event}: C8 recovers the lost terminal once after the 202`, async () => {
  const h = await browser(), response = deferred<ReturnType<typeof queued>>();
  let settled: unknown = 'waiting';
  void h.c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: h.abort.signal}).then((value: unknown) => {settled = value;});
  const start = performance.now(), post = h.submit(response);
  await post.entered;
  expect(h.events).toEqual([`POST ${id}`]);
  // Native has finished, but its terminal push was lost while this viewer was disconnected.
  if (event === 'reconnect') {h.replay.opened(); h.replay.full({epoch: 'native-a'});}
  else if (event === 'lost') h.replay.lost();
  else h.replay.full({epoch: 'native-b'});
  await drain();
  expect(h.events).toEqual([`POST ${id}`]);
  response.resolve(queued()); await post.posted; await drain();
  console.log(`INFLIGHT ${event} events=${JSON.stringify(h.events)} settled=${JSON.stringify(settled)} elapsedMs=${(performance.now() - start).toFixed(2)}`);
  expect(h.events).toEqual([`POST ${id}`, `GET ${id}`]);
  expect(settled).toEqual(terminal());
});

for (const outcome of ['push', 'http-terminal', 'refused', 'refused-error', 'owner-changed', 'closed', 'overlap']) it(`deferred C8/${outcome}: preserves terminal, admission and generation guards`, async () => {
  const h = await browser(), response = deferred<ReturnType<typeof queued>>(), post = h.submit(response);
  await post.entered;
  const result = post.posted.catch((error: unknown) => error);
  h.replay.lost(); await drain();
  if (outcome === 'push') h.c.StateDelta.commands.deliver({command: terminal()});
  if (outcome === 'owner-changed') h.changeOwner();
  if (outcome === 'closed') h.replay.closed();
  if (outcome === 'overlap') {h.replay.lost(); h.replay.opened(); h.replay.full({epoch: 'native-b'}); h.replay.lost(); await drain();}
  if (outcome === 'refused-error') {
    // A transport refusal has the same durable cleanup as an explicit refusal body.
    response.reject(Object.assign(Error('refused'), {status: 409, data: {admission: 'refused'}}));
  } else response.resolve(outcome === 'http-terminal' ? {data: {command: terminal()}} : outcome === 'refused'
    ? {data: {admission: 'refused'}} as unknown as ReturnType<typeof queued> : queued());
  await result; await drain();
  expect(h.events).toEqual(outcome === 'overlap' ? [`POST ${id}`, `GET ${id}`] : [`POST ${id}`]);
});

it('deferred C8 retains the existing eight-read concurrency cap', async () => {
  let running = 0, peak = 0;
  const releaseRead = deferred();
  const h = await browser(async (_cid, commandId) => {running++; peak = Math.max(peak, running); await releaseRead.promise; running--; return terminal(commandId);});
  cleanup.push(releaseRead.resolve);
  const ids = Array.from({length: 9}, (_, index) => id.slice(0, -1) + index);
  const responses = ids.map(() => deferred<ReturnType<typeof queued>>());
  const posts = ids.map((commandId, index) => h.submit(responses[index], commandId));
  await Promise.all(posts.map(post => post.entered));
  h.replay.lost(); await drain();
  responses.forEach((response, index) => response.resolve(queued(ids[index])));
  await Promise.all(posts.map(post => post.posted)); await drain();
  expect(h.events.filter(event => event.startsWith('GET'))).toHaveLength(8);
  expect(peak).toBe(8);
  releaseRead.resolve(); await drain();
  expect(h.events.filter(event => event.startsWith('GET'))).toHaveLength(9);
  expect(peak).toBe(8);
});

it('eight in-flight POSTs cannot occupy the slots needed by another durable recovery', async () => {
  const h = await browser();
  const responses = Array.from({length: 8}, () => deferred<ReturnType<typeof queued>>());
  const posts = responses.map((response, index) => h.submit(response, id.slice(0, -1) + index));
  await Promise.all(posts.map(post => post.entered));
  const oldId = id.slice(0, -1) + 'f', capture = h.c.CommandTracking.captureRecovery(7);
  await capture.journal.begin(owner, oldId);
  h.replay.lost(); await drain();
  expect(h.events.filter(event => event.startsWith('GET'))).toEqual([`GET ${oldId}`]);
  responses.forEach((response, index) => response.resolve(queued(id.slice(0, -1) + index)));
  await Promise.all(posts.map(post => post.posted)); await drain();
});

it('a terminal arriving after the journal probe but before its acknowledgement prevents an obsolete read', async () => {
  const h = await browser(), capture = h.c.CommandTracking.captureRecovery(7), ready = deferred(), release = deferred();
  cleanup.push(release.resolve);
  await capture.journal.begin(owner, id);
  const recover = capture.journal.recover.bind(capture.journal);
  capture.journal.recover = async (...args: Parameters<typeof recover>) => {const result = await recover(...args); ready.resolve(); await release.promise; return result;};
  h.replay.lost(); await ready.promise;
  h.c.StateDelta.commands.deliver({command: terminal()});
  release.resolve(); await drain();
  expect(h.events).toEqual([]);
});

it('local delivery continuations fail closed at 256 and free capacity when finished', async () => {
  const h = await browser(), capture = h.c.CommandTracking.captureRecovery(7), release = deferred();
  cleanup.push(release.resolve);
  let entered = 0;
  const ids = Array.from({length: 257}, (_, index) => id.slice(0, -4) + index.toString(16).padStart(4, '0'));
  const deliveries = ids.slice(0, 256).map(commandId => capture.journal.delivery(owner, commandId, async () => {entered++; await release.promise;}));
  await drain(); expect(entered).toBe(256);
  await expect(capture.journal.delivery(owner, ids[256], () => {entered++;})).rejects.toMatchObject({code: 'COMMAND_RECOVERY_FULL'});
  expect(entered).toBe(256);
  release.resolve(); await Promise.all(deliveries);
  await capture.journal.delivery(owner, ids[256], () => {entered++;});
  expect(entered).toBe(257);
});

it('a restored viewer reading a 404 under a live foreign lease cannot abandon it', async () => {
  const h = await browser(async () => {throw Object.assign(Error('missing'), {status: 404});});
  const capture = h.c.CommandTracking.captureRecovery(7);
  const sharedStorage = (h.c.localStorage as ReturnType<typeof browserRecoveryFixture>['storage']);
  const sharedLocks = (h.c.navigator as {locks: ReturnType<typeof browserRecoveryFixture>['locks']}).locks;
  const foreign = h.c.CommandTracking.createRecoveryJournal({storage: sharedStorage, locks: sharedLocks, viewer: 'foreign'});
  const entered = deferred(), release = deferred();
  await foreign.begin(owner, id);
  const live = foreign.delivery(owner, id, async () => {entered.resolve(); await release.promise;});
  cleanup.push(release.resolve);
  await entered.promise;
  await foreign.exhaust(owner, id); // Crash recovery may have exhausted this identity before its original lease ended.
  let abandoned = 0;
  const replay = h.c.StateDelta.createCommandReplay({bus: h.c.StateDelta.commands, charId: () => 7,
    read: async () => {throw Object.assign(Error('missing'), {status: 404});}, abandon: async () => {abandoned++; return null;}});
  cleanup.push(replay.closed);
  replay.opened(); replay.opened(); replay.full({epoch: 'native-a'}); await drain();
  expect(abandoned).toBe(0);
  expect((await capture.journal.pending(owner))[0].claimed).toBe(false);
  release.resolve(); await live;
});
