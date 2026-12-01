// G8L-211 W-HUNT-a: the M5 session capability cache (P-ASYNC-5 §3.3, control ruling 5, MASTER-PLAN :305).
// Three cells (controller, resident, rollout) read once at connect, then changed only by Native pushes; bounded; a missing
// character is unknown (null), never guessed and never read on the command path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionCapabilityCache, SERVER_AGENT, SESSION_CAPABILITY_MAX } from '../ops/ro-stack/session-capability-cache.mjs';

const account = (characterId = 7, accountId = 1) => ({ characterId, accountId });
const agent = (extra = {}) => ({ controlOwner: SERVER_AGENT, ownershipState: SERVER_AGENT, resident: true,
  rolloutAllowed: true, rolloutReason: null, ...extra });
const counted = (value = agent()) => { const calls = []; return { calls, load: async a => { calls.push(a.characterId); return typeof value === 'function' ? value(a) : value; } }; };

test('connect reads once; read is memory only and returns exactly the three cells', async () => {
  const db = counted();
  const cache = createSessionCapabilityCache({ load: db.load });
  assert.equal(cache.read(account()), null, 'unknown before connect');
  await cache.connect(account());
  await cache.connect(account());
  assert.deepEqual(db.calls, [7], 'one load per character, a second connect reuses it');
  for (let i = 0; i < 100; i += 1) cache.read(account());
  assert.equal(db.calls.length, 1, 'reads never load');
  assert.deepEqual({ ...cache.read(account()) }, { controller: SERVER_AGENT, resident: true, rolloutAllowed: true, rolloutReason: null });
  assert.ok(Object.isFrozen(cache.read(account())));
});

test('controller is SERVER_AGENT only when owner AND ownership are both SERVER_AGENT', async () => {
  const cache = createSessionCapabilityCache({ load: async a => agent(a.characterId === 8 ? { ownershipState: 'RELEASING' } : {}) });
  await cache.connect(account(7)); await cache.connect(account(8, 2));
  assert.equal(cache.read(account(7)).controller, SERVER_AGENT);
  assert.notEqual(cache.read(account(8, 2)).controller, SERVER_AGENT);
});

test('concurrent connects share one load; a push that arrives during the load wins over the loaded row', async () => {
  let release;
  const calls = [];
  const cache = createSessionCapabilityCache({ load: a => { calls.push(a.characterId); return new Promise(done => { release = () => done(agent()); }); } });
  const first = cache.connect(account()), second = cache.connect(account());
  await Promise.resolve(); await Promise.resolve();
  cache.accept({ type: 'delta', cid: 7, f: { own: 'RELEASING' } });
  release();
  await Promise.all([first, second]);
  assert.deepEqual(calls, [7]);
  assert.notEqual(cache.read(account()).controller, SERVER_AGENT, 'the newer pushed ownership is kept');
});

test('only Native pushes change it: full/delta owner/own/resident, released, gone; other fields are ignored', async () => {
  const cache = createSessionCapabilityCache({ load: counted().load });
  await cache.connect(account());
  cache.accept({ type: 'delta', cid: 7, f: { hp: 1, rev: 99, map: 'prontera' } });
  assert.deepEqual({ ...cache.read(account()) }, { controller: SERVER_AGENT, resident: true, rolloutAllowed: true, rolloutReason: null });
  cache.accept({ type: 'gone', cid: 7 });
  assert.equal(cache.read(account()).resident, false);
  cache.accept({ type: 'full', cid: 7, f: { owner: SERVER_AGENT, own: SERVER_AGENT, resident: 1 } });
  assert.equal(cache.read(account()).resident, true);
  cache.accept({ type: 'released', cid: 7 });
  assert.equal(cache.read(account()).controller, null);
  assert.equal(cache.read(account()).resident, false);
  cache.accept({ type: 'delta', cid: 7, f: { owner: SERVER_AGENT, own: SERVER_AGENT } });
  assert.equal(cache.read(account()).controller, SERVER_AGENT, 'a later claim push makes it commandable again');
  cache.accept({ type: 'delta', cid: 9, f: { owner: SERVER_AGENT, own: SERVER_AGENT } });
  assert.equal(cache.read(account(9)), null, 'a push never creates an entry nobody connected');
});

test('rollout comes from the connect read; a refused rollout keeps its reason', async () => {
  const cache = createSessionCapabilityCache({ load: async () => agent({ rolloutAllowed: false, rolloutReason: 'ROLLOUT_NOT_ENROLLED' }) });
  await cache.connect(account());
  assert.equal(cache.read(account()).rolloutAllowed, false);
  assert.equal(cache.read(account()).rolloutReason, 'ROLLOUT_NOT_ENROLLED');
  const unnamed = createSessionCapabilityCache({ load: async () => agent({ rolloutAllowed: false, rolloutReason: null }) });
  await unnamed.connect(account());
  assert.equal(unnamed.read(account()).rolloutReason, 'rollout_disabled');
});

test('another account never reads the entry; a failed load leaves no entry and is counted', async () => {
  const cache = createSessionCapabilityCache({ load: counted().load });
  await cache.connect(account(7, 1));
  assert.equal(cache.read(account(7, 2)), null);
  const failing = createSessionCapabilityCache({ load: async () => { throw new Error('db down'); } });
  await failing.connect(account());
  assert.equal(failing.read(account()), null);
  assert.equal(failing.stats().loadFailed, 1);
  assert.equal(failing.stats().loading, 0);
});

test('bounded: above max the oldest is dropped and counted', async () => {
  assert.equal(SESSION_CAPABILITY_MAX, 4096);
  const cache = createSessionCapabilityCache({ load: counted().load, max: 3 });
  for (const cid of [1, 2, 3, 4]) await cache.connect(account(cid, cid));
  assert.equal(cache.stats().size, 3);
  assert.equal(cache.stats().dropped, 1);
  assert.equal(cache.read(account(1, 1)), null, 'the oldest went');
  assert.ok(cache.read(account(4, 4)));
});

// 12/01 char 150040: `released` only means this dashboard stopped receiving pushes (last viewer left / SUB taken or refused), so the
// entry is no longer maintained. The next session connect must read the row again (like pc_authok after map_quit), not reuse the
// emptied entry: before this, a session that connected without a state stream answered 409 SERVER_AGENT_REQUIRED forever.
test('after released, the next connect reads the row again; without a release a connect still reuses the entry', async () => {
  const db = counted();
  const cache = createSessionCapabilityCache({ load: db.load });
  await cache.connect(account());
  cache.accept({ type: 'released', cid: 7 });
  assert.equal(cache.read(account()).controller, null, 'unknown until reconnect');
  await cache.connect(account());
  assert.deepEqual(db.calls, [7, 7], 'the connect after released loads again');
  assert.equal(cache.read(account()).controller, SERVER_AGENT, 'commandable again from the fresh row');
  await cache.connect(account());
  assert.deepEqual(db.calls, [7, 7], 'a maintained entry is reused');
  cache.accept({ type: 'gone', cid: 7 });
  await cache.connect(account());
  assert.deepEqual(db.calls, [7, 7], 'gone keeps the channel (pushes still arrive), no reload');
});
