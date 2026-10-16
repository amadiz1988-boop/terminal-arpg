// G8L-211 round7: real admission/load wiring, fake mysql pool, no sockets or Browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createWebAuthSession} from '../ops/ro-stack/web-auth-session.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createPushReadModel, createConnectionChatCache, createConnectionObservationCache,
  restrictChatCapability} from '../ops/ro-stack/dashboard-push-read-model.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
function slice(start, end) {
  const at = source.indexOf(start), to = source.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return source.slice(at, to);
}

function rig() {
  let listener, now = 1000, revoked = false;
  const calls = [], mirrors = new Map(), sessionCache = new Map();
  const pool = {async query(statement, args = []) {
    calls.push({statement, args});
    if (statement.includes('FROM web_sessions')) {
      if (revoked) return [[]];
      const id = Number(statement.match(/token_hash='(\d+)'/)[1]);
      return [[[id, 'user', 'M', id, `hero${id}`, 0, 0, 0, 1000000,
        'NULL', 0, 1, 1, 'NULL'].join('\t')]];
    }
    return [[{characterId: args[0], revision: 1}]];
  }};
  const sql = async statement => (await pool.query(statement))[0][0] ?? '';
  const read = domain => async id => (await pool.query(`SELECT * FROM ${domain} WHERE char_id=?`, [id]))[0][0];
  const model = createPushReadModel({mirror: id => mirrors.get(id), now: () => now});
  const auth = createWebAuthSession({cookie: request => request.token, tokenHash: token => token,
    sessionCache, sql, clock: () => now, noteWebActivity() {}, closeSession() {}});
  const context = vm.createContext({createConnectionChatCache, createConnectionObservationCache,
    restrictChatCapability, pushReadModel: model, webAuthSession: auth,
    stateSseBroker: {relay: {onEvent(fn) {listener = fn;}}}, combatSseBroker: {publish() {}},
    discordAccountAuth: {requiresAccessCheck: false},
    publicWorldHealth: read('world'), queryOnboardingProgress: read('onboarding'),
    queryEdenProgress: read('eden'), readQuestRuntimeForAccount: a => read('quest')(a.characterId),
    readEdenCourseARollout: (_sql, _account, id) => read('rollout')(id),
    readCharacterResetCooldowns: async id => ({...await read('reset')(id), serverNow: 1, stat: {availableAt: 20}}),
    sql, readAgentStateRow: async id => ({...await read('agent')(id), controlOwner: 'SERVER_AGENT'}),
    readPersistentAgentLiveStatusView: read('live'),
    publicChatCapability: input => ({outbound: input.liveStatus.fresh && input.stateRow?.controlOwner === 'SERVER_AGENT'}),
    partyChatCapability: () => ({}), whisperChatCapability: () => ({}),
    globalChatCapability: () => ({}), guildChatCapability: () => ({}),
  });
  vm.runInContext(slice('const connectionObservationCache =', 'async function readPublicChatCapability('), context);
  vm.runInContext(slice('stateSseBroker.relay?.onEvent((event) => {', '// PA_RESULT_V2'), context);
  const connect = vm.runInContext(slice('async function sessionAccount(request, connect = false)', '// C6:') + '; sessionAccount', context);
  const chat = vm.runInContext('connectionChatCache', context);
  const observation = vm.runInContext('connectionObservationCache', context);
  return {pool, calls, auth, chat, observation, listener: event => listener(event), connect: id => connect({token: String(id)}, true),
    domainCalls: () => calls.filter(c => !c.statement.includes('FROM web_sessions')).length,
    authCalls: () => calls.filter(c => c.statement.includes('FROM web_sessions')).length,
    revoke() {revoked = true;}, expire() {now = 1000001;},
    emit(event) {
      if (event.type === 'full') mirrors.set(event.cid, {epoch: event.epoch, f: event.f ?? {owner: 'SERVER_AGENT', resident: true}});
      if (event.type === 'gone') mirrors.delete(event.cid);
      listener(event);
    }};
}

for (const concurrent of [false, true]) test(`round7 same character: 1 vs 4 viewers share domain SQL (${concurrent ? 'concurrent' : 'sequential'})`, async t => {
  const counts = [];
  for (const n of [1, 4]) {
    const h = rig(), accounts = [];
    if (concurrent) accounts.push(...await Promise.all(Array.from({length: n}, () => h.connect(7))));
    else for (let i = 0; i < n; i++) accounts.push(await h.connect(7));
    assert.equal(new Set(accounts).size, n, 'distinct DB-validated connection account objects');
    assert.equal(h.domainCalls(), 8, 'two chat and six observation loader mysql calls, once per character');
    assert.equal(h.authCalls(), n, 'one security validation per viewer is retained');
    counts.push(h.domainCalls());
    h.emit({type: 'full', cid: 7, epoch: 'e1'});
    const before = h.calls.length;
    for (let tick = 0; tick < 20; tick++) for (const a of accounts) {
      assert.equal((await h.chat.read(a)).outbound, true);
      assert.equal((await h.observation.read(a)).onboarding.characterId, 7);
    }
    assert.equal(h.calls.length, before, 'post-entry SQL stays zero');
    t.diagnostic(JSON.stringify({viewers: n, domainMysql: h.domainCalls(), authMysql: h.authCalls(), total: h.calls.length}));
  }
  assert.equal(counts[0], counts[1]);
});

test('round7 different characters: one baseline per identity, repeated viewers add no domain SQL', async () => {
  const h = rig();
  const accounts = await Promise.all([7, 8, 9, 10].map(id => h.connect(id)));
  assert.equal(h.domainCalls(), 32);
  for (const a of accounts) {
    const view = await h.observation.read(a);
    assert.equal(view.onboarding.characterId, a.characterId);
    assert.equal(view.questRuntime.characterId, a.characterId);
    assert.equal((await h.chat.read(a)).stateRow.characterId, a.characterId);
  }
  await Promise.all([7, 8, 9, 10].flatMap(id => [h.connect(id), h.connect(id), h.connect(id)]));
  assert.equal(h.domainCalls(), 32);
  assert.equal(h.authCalls(), 16);
  const otherOwner = {accountId: 99, characterId: 7};
  assert.equal(await h.observation.read(otherOwner), null, 'another account cannot read a cached baseline');
});

test('round7 push replaces the shared baseline; reconnect full cannot restore stale domain values', async () => {
  const h = rig(), a = await h.connect(7);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 2}, eden: {member: true}, questRuntime: {revision: 2}, derived: {baseLevel: 10}}});
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {derived: {jobLevel: 5}}});
  h.emit({type: 'reset', cid: 7, epoch: 'e1', info: {serverNow: 1, stat: {availableAt: 80}}});
  // No read occurs between push and reconnect. Accepted updates must survive the new full.
  const b = await h.connect(7);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  for (const account of [a, b]) {
    const view = await h.observation.read(account);
    assert.equal(view.onboarding.step, 2);
    assert.equal(view.edenProgress.member, true);
    assert.equal(view.questRuntime.revision, 2);
    assert.equal(view.derived.baseLevel, 10);
    assert.equal(view.derived.jobLevel, 5);
    assert.equal(view.reset.stat.availableAt, 80);
  }
  assert.equal(h.domainCalls(), 8);
  h.emit({type: 'gone', cid: 7, epoch: 'e1'});
  assert.equal(await h.observation.read(a), null);
  assert.equal((await h.chat.read(a)).outbound, false);
  assert.equal(h.domainCalls(), 8, 'invalidation never refetches');
  await Promise.all([h.connect(7), h.connect(7)]);
  assert.equal(h.domainCalls(), 16, 'new admission after gone loads a single fresh baseline');
});

test('round7 rejected session cannot use the domain baseline; expiry and explicit logout still deny', async () => {
  const h = rig();
  await h.connect(7);
  h.revoke();
  assert.equal(await h.connect(7), null, 'cached session must not hide DB-side revocation');
  assert.equal(h.domainCalls(), 8);
  assert.equal(await h.auth.sessionAccount({token: '7'}), null);
  const h2 = rig();
  await h2.connect(7);
  h2.auth.invalidate('7');
  assert.equal(await h2.auth.sessionAccount({token: '7'}), null);
  await h2.connect(7); h2.expire();
  assert.equal(await h2.auth.sessionAccount({token: '7'}), null);
});

test('round7 failed load is shared and retried only by a later admission', async () => {
  let calls = 0, fail = true;
  const cache = createConnectionObservationCache({load: async () => {calls++; if (fail) throw Error('query failed'); return {};},
    state: () => null, reset: () => null});
  const a = {accountId: 1, characterId: 7};
  const result = await Promise.allSettled([cache.connect(a), cache.connect({...a})]);
  assert.deepEqual(result.map(r => r.status), ['rejected', 'rejected']);
  assert.equal(calls, 1);
  assert.equal(await cache.read(a), null);
  assert.equal(calls, 1);
  fail = false; await cache.connect({...a});
  assert.equal(calls, 2);
});

test('round8 new epoch rebuilds from service push without another admission or SQL', async () => {
  const h = rig(), a = await h.connect(7);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 99}}});
  h.emit({type: 'full', cid: 7, epoch: 'e2'});
  assert.equal(await h.observation.read(a), null);
  assert.equal(h.domainCalls(), 8);
  h.emit({type: 'service', cid: 7, epoch: 'e2', state: {onboarding: {step: 2}, questRuntime: {revision: 2}}});
  assert.equal((await h.observation.read(a)).onboarding.step, 2);
  assert.equal((await h.observation.read(a)).questRuntime.revision, 2);
  assert.equal((await h.observation.read(a)).edenProgress, undefined, 'old epoch baseline stays discarded');
  assert.equal(h.domainCalls(), 8, 'push rebuild never loads SQL');
  await h.connect(7);
  assert.equal(h.domainCalls(), 8, 'another active viewer shares the rebuilt projection');
});

test('round8 last relay viewer release evicts baseline; same epoch admission reloads once', async () => {
  const h = rig(), a = await h.connect(7);
  const relay = new PaNotifyRelay({transport: {onEvent() {}, onState() {}, subscribe() {}, unsubscribe() {}}});
  relay.onEvent(h.listener);
  relay.subscribe(7, 'same'); relay.subscribe(7, 'same');
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 99}}});
  relay.unsubscribe(7);
  await h.connect(7);
  assert.equal(h.domainCalls(), 8, 'remaining relay ref preserves shared admission');
  relay.unsubscribe(7);
  assert.equal(await h.observation.read(a), null, 'no baseline survives unobserved interval');
  await Promise.all([h.connect(7), h.connect(7)]);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  assert.equal(h.domainCalls(), 16, 'fresh entry loads once even with the same epoch');
  assert.equal((await h.observation.read(a)).onboarding.step, undefined);
});

test('round8 epoch switch during pending admission discards late old SQL and stale pushes', async () => {
  let finish, calls = 0;
  const cache = createConnectionObservationCache({load: () => {calls++; return new Promise(r => {finish = r;});},
    state: () => null, reset: () => null});
  const a = {accountId: 1, characterId: 7}, pending = cache.connect(a);
  await Promise.resolve(); await Promise.resolve();
  cache.accept({type: 'full', cid: 7, epoch: 'e1'});
  cache.accept({type: 'full', cid: 7, epoch: 'e2'});
  cache.accept({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 99}}});
  assert.equal(await cache.read(a), null);
  cache.accept({type: 'service', cid: 7, epoch: 'e2', state: {onboarding: {step: 2}}});
  finish({onboarding: {step: 1}, edenProgress: {stale: true}}); await pending;
  const view = await cache.read(a);
  assert.equal(view.onboarding.step, 2);
  assert.equal(view.edenProgress, undefined);
  assert.equal(calls, 1);
});

test('round7 gone during a pending load cannot restore the old baseline or delete a newer admission', async () => {
  let failOld, calls = 0;
  const cache = createConnectionObservationCache({load: () => {
    calls++;
    if (calls === 1) return new Promise((_resolve, reject) => {failOld = reject;});
    return Promise.resolve({questRuntime: {revision: 2}});
  }, state: () => null, reset: () => null});
  const a = {accountId: 1, characterId: 7};
  const old = cache.connect(a);
  const rejected = assert.rejects(old, /old query failed/);
  await Promise.resolve();
  cache.accept({type: 'gone', cid: 7});
  await cache.connect({...a});
  failOld(Error('old query failed'));
  await rejected;
  assert.equal((await cache.read(a)).questRuntime.revision, 2);
  assert.equal(calls, 2);
});
