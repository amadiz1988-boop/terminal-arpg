import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const owner = {accountId: 3, charId: 7};
const id = '10000000-0000-4000-8000-000000000054';
const fastTimers = {setTimer: callback => {queueMicrotask(callback); return 1;}, clearTimer() {}};
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));};
// External browser primitives only. Exclusive callbacks share a queue across independent VM viewers.
function browserStorage() {
  const data = new Map(), queues = new Map(), calls = [];
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
  const locks = {request(key, options, callback) {
    assert.equal(options.mode, 'exclusive'); calls.push(key);
    const result = (queues.get(key) ?? Promise.resolve()).then(() => callback());
    queues.set(key, result.catch(() => {})); return result;
  }};
  return {data, storage, locks, calls};
}
function browser(external = browserStorage(), identity = owner) {
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console,
    localStorage: external.storage, navigator: {locks: external.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 'same-token', isCurrent: () => true, recoveryScope: () => identity};
  return c;
}
function journal(c, external, viewer) {
  assert.equal(typeof c.CommandTracking.createRecoveryJournal, 'function', 'persistent recovery owner must exist');
  return c.CommandTracking.createRecoveryJournal({...external, viewer});
}
const exhausted = c => c.CommandTracking.post(async () => {throw Error('lost acceptance');}, {commandId: id, charId: 7, ...fastTimers});
const terminal = {commandId: id, charId: 7, status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
function replay(c, read, abandon) {
  return c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => 7, read, abandon});
}

test('recovery identities persist across VM reconstruction and cancelAll without observers or a TTL', async () => {
  const external = browserStorage(), c = browser(external), a = journal(c, external, 'old');
  await a.begin(owner, id); await a.exhaust(owner, id); c.CommandTracking.cancelAll();
  const next = browser(external), b = journal(next, external, 'new');
  vm.runInContext(`Date.now = () => ${Date.now() + 86_400_000}`, next);
  const rows = await b.pending(owner);
  assert.equal(next.StateDelta.commands.pending().length, 0);
  assert.equal(rows.length, 1); assert.equal(rows[0].commandId, id); assert.equal(rows[0].restored, true);
  assert.equal(await b.claim(owner, id), true);
  assert.equal(await a.claim(owner, id), false);
  assert.ok(external.calls.length >= 5, 'all read-modify-write operations use Web Locks');
});

test('recovery account and character keys isolate even an identical command ID', async () => {
  const external = browserStorage(), c = browser(external), a = journal(c, external, 'a');
  await a.begin(owner, id); await a.exhaust(owner, id);
  for (const other of [{accountId: 4, charId: 7}, {accountId: 3, charId: 8}]) {
    assert.equal((await a.pending(other)).length, 0);
    assert.equal(await a.claim(other, id), false);
    await a.complete(other, terminal);
  }
  assert.equal((await a.pending(owner)).length, 1);
});

test('cross-viewer claim is atomically durable once, including a lost control response', async () => {
  const external = browserStorage(), a = journal(browser(external), external, 'a');
  const b = journal(browser(external), external, 'b');
  await a.begin(owner, id); await a.exhaust(owner, id);
  const claims = await Promise.all([a.claim(owner, id), b.claim(owner, id), a.claim(owner, id)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const next = journal(browser(external), external, 'c');
  assert.equal(await next.claim(owner, id), false);
  assert.equal((await next.pending(owner)).length, 1, 'unknown abandon is still read on re-entry');
});

test('a non-exhausted original cannot manufacture abandon eligibility', async () => {
  const external = browserStorage(), a = journal(browser(external), external, 'a');
  await a.begin(owner, id);
  assert.equal(await a.claim(owner, id), false);
  await a.exhaust(owner, id);
  await a.begin(owner, id); // Re-registering cannot reset a claimed or exhausted identity.
  assert.equal(await a.claim(owner, id), true);
  await a.begin(owner, id);
  assert.equal(await a.claim(owner, id), false);
});

test('journal capacity refuses a new send without evicting any unknown identity', async () => {
  const external = browserStorage(), a = journal(browser(external), external, 'a');
  const ids = Array.from({length: 256}, (_, i) => `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  for (const key of ids) await a.begin(owner, key);
  await assert.rejects(a.begin(owner, '10000000-0000-4000-8000-000000001000'), error => error.code === 'COMMAND_RECOVERY_FULL' && error.data?.admission === 'refused');
  assert.deepEqual(Array.from(await a.pending(owner), row => row.commandId), ids);
});

test('corrupt or unavailable persistent storage and absent locking fail closed before transport', async () => {
  for (const kind of ['corrupt', 'blocked', 'locks']) {
    const external = browserStorage(), c = browser(external); let sent = 0;
    const a = journal(c, external, kind);
    await a.begin(owner, id);
    if (kind === 'corrupt') for (const key of external.data.keys()) external.data.set(key, '{bad');
    if (kind === 'blocked') external.storage.setItem = () => {throw Error('quota denied');};
    if (kind === 'locks') external.locks.request = undefined;
    await assert.rejects(c.CommandTracking.post(async () => {sent++;}, {commandId: id, charId: 7, ...fastTimers}),
      error => error.data?.admission === 'refused' && !error.acceptanceUnknown);
    assert.equal(sent, 0, kind);
  }
});

test('only an exact authoritative terminal clears a persistent identity; pending/uncertain and foreign rows do not', async () => {
  const external = browserStorage(), a = journal(browser(external), external, 'a');
  await a.begin(owner, id);
  for (const command of [{...terminal, charId: 8}, {...terminal, accountId: 4}, {...terminal, commandId: 'foreign'},
    {...terminal, status: 'QUEUED'}, {...terminal, status: 'UNCERTAIN'}]) {
    await a.complete(owner, command);
    assert.equal((await a.pending(owner)).length, 1);
  }
  await a.complete(owner, terminal);
  assert.equal((await a.pending(owner)).length, 0);
});

test('a lock granted after owner cancellation cannot claim or mutate the retained identity', async () => {
  const external = browserStorage(), a = journal(browser(external), external, 'a');
  await a.begin(owner, id); await a.exhaust(owner, id);
  let grant, current = true;
  external.locks.request = (_key, _options, callback) => new Promise(resolve => {grant = () => resolve(callback());});
  const pending = a.claim(owner, id, {isCurrent: () => current}); current = false; grant();
  assert.equal(await pending, false);
  external.locks = browserStorage().locks;
  const b = journal(browser(external), external, 'b');
  assert.equal(await b.claim(owner, id), true);
});

test('true post persists before transport and fresh-viewer C8 recovers an exhausted ID without any observer', async () => {
  const external = browserStorage(), c = browser(external); let attempts = 0;
  await assert.rejects(c.CommandTracking.post(async () => {
    attempts++; assert.ok(external.data.size, 'journal is persisted before first network attempt'); throw Error('lost');
  }, {commandId: id, charId: 7, ...fastTimers}), {acceptanceExhausted: true});
  assert.equal(attempts, 3); assert.ok(external.data.size, 'unknown command retains its durable ID'); c.CommandTracking.cancelAll();
  const next = browser(external); let reads = 0, controls = 0;
  const r = replay(next, async (cid, key) => {reads++; assert.equal(cid, 7); assert.equal(key, id); throw Object.assign(Error('404'), {status: 404});},
    async () => {controls++; return terminal;});
  r.opened(); r.full({epoch: 'a'}); await flush();
  assert.equal(reads, 1); assert.equal(controls, 1);
  assert.equal(next.StateDelta.commands.latest(id)?.status, 'ABANDONED');
  r.opened(); r.full({epoch: 'a'}); await flush();
  assert.equal(reads, 1, 'terminal removes durable recovery work'); r.closed();
});

test('same-viewer first full/epoch/lost never abandon, but a true reconnect can recover without an observer', async () => {
  const external = browserStorage(), c = browser(external); await assert.rejects(exhausted(c), {acceptanceExhausted: true});
  let controls = 0;
  const r = replay(c, async () => {throw Object.assign(Error('404'), {status: 404});}, async () => {controls++; return terminal;});
  r.opened(); r.full({epoch: 'a'}); await flush();
  r.full({epoch: 'b'}); await flush(); r.lost(); await flush(); assert.equal(controls, 0);
  r.opened(); r.full({epoch: 'b'}); await flush(); assert.equal(controls, 1); r.closed();
});

test('repeated fresh processes read an unknown abandon but never resend the control', async () => {
  const external = browserStorage(); await assert.rejects(exhausted(browser(external)), {acceptanceExhausted: true});
  let controls = 0, reads = 0;
  for (let i = 0; i < 3; i++) {
    const c = browser(external), r = replay(c, async () => {reads++; throw Object.assign(Error('404'), {status: 404});},
      async () => {controls++; throw Error('lost control');});
    r.opened(); r.full({epoch: 'a'}); await flush(); r.closed();
  }
  assert.equal(reads, 3); assert.equal(controls, 1);
});

test('pushed terminal closes journal independently of observer and lower-rank late rows cannot resurrect it', async () => {
  const external = browserStorage(), c = browser(external); await assert.rejects(exhausted(c), {acceptanceExhausted: true});
  const a = journal(c, external, 'inspect');
  assert.equal((await a.pending(owner)).length, 1, 'there is a persisted ID before the terminal arrives');
  c.StateDelta.commands.deliver({command: terminal}); await flush();
  c.StateDelta.commands.deliver({command: {...terminal, status: 'QUEUED'}}); await flush();
  const next = browser(external); let reads = 0;
  const r = replay(next, async () => {reads++;}, async () => {throw Error('must not abandon');});
  r.opened(); r.full({epoch: 'a'}); await flush(); assert.equal(reads, 0); r.closed();
});

test('late C8 404 from a same-token replaced writer cannot claim or send abandon', async () => {
  const external = browserStorage(); await assert.rejects(exhausted(browser(external)), {acceptanceExhausted: true});
  const c = browser(external); let rejectRead, controls = 0;
  const r = replay(c, () => new Promise((_resolve, reject) => {rejectRead = reject;}), async () => {controls++; return terminal;});
  r.opened(); r.full({epoch: 'a'}); await flush();
  assert.equal(typeof rejectRead, 'function', 'fresh viewer starts its original-ID C8');
  c.stateWriter = {...c.stateWriter}; rejectRead(Object.assign(Error('404'), {status: 404})); await flush();
  assert.equal(controls, 0); r.closed();
  const a = journal(browser(external), external, 'check'); assert.equal(await a.claim(owner, id), true);
});

test('classic writer takes recovery identity from the authenticated entry, not remembered username or unrelated state', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('globalThis.stateWriter = '), end = source.indexOf('\nlet connectionLock', start);
  assert.ok(start >= 0 && end > start);
  const c = vm.createContext({gameEntryBootstrap: {character: {accountId: 3, charId: 7}},
    lastState: {character: {accountId: 99, charId: 8}}, stateStreamSession: {connect: () => ({token: 'a'}), isTaken: () => false},
    stateStreamHeld: () => false, stateStreamTakenOver() {}});
  vm.runInContext(source.slice(start, end), c);
  assert.equal(typeof c.stateWriter.recoveryScope, 'function');
  assert.deepEqual({...c.stateWriter.recoveryScope()}, owner);
  c.gameEntryBootstrap = {character: {accountId: 4, charId: 9}};
  assert.deepEqual({...c.stateWriter.recoveryScope()}, {accountId: 4, charId: 9});
});

test('standalone service writer carries the authoritative account and character recovery identity', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/service-push.mjs', import.meta.url), 'utf8');
  const c = browser(); c.URLSearchParams = URLSearchParams;
  vm.runInContext(source.replace(/^import .*;\r?$/gm, '').replace('export function connectServicePush', 'function connectServicePush'), c);
  const events = {hidden: false, addEventListener() {}, removeEventListener() {}};
  class Stream {addEventListener() {} close() {}}
  const connection = c.connectServicePush({accountId: 3, characterId: 7, documentImpl: events, windowImpl: events,
    EventSourceImpl: Stream, newToken: () => 'a', setTimer: () => 1, clearTimer() {}});
  try {
    assert.equal(typeof c.stateWriter.recoveryScope, 'function');
    assert.deepEqual({...c.stateWriter.recoveryScope()}, owner);
  } finally {connection.stop();}
});

test('a fresh viewer cannot recover another account using the same character number', async () => {
  const external = browserStorage(); await assert.rejects(exhausted(browser(external)), {acceptanceExhausted: true});
  const c = browser(external, {accountId: 4, charId: 7}); let reads = 0;
  const r = replay(c, async () => {reads++;}, async () => {throw Error('foreign abandon');});
  r.opened(); r.full({epoch: 'a'}); await flush(); assert.equal(reads, 0); r.closed();
  const a = journal(browser(external), external, 'check'); assert.equal((await a.pending(owner)).length, 1);
});
