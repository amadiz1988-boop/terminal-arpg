// G8L-211 round7 → E3: real connect/load wiring, fake mysql pool, no sockets or Browser.
// Connect validates the session only; the quest and chat bundles load once on first use and are
// shared by every viewer of the same account + character.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createWebAuthSession} from '../ops/ro-stack/web-auth-session.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createPushReadModel, createConnectionChatCache, createConnectionObservationCache, createConnectionResetCache,
  restrictChatCapability} from '../ops/ro-stack/dashboard-push-read-model.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
function slice(start, end) {
  const at = source.indexOf(start), to = source.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return source.slice(at, to);
}

function rig() {
  let listener, now = 1000, revoked = false;
  const calls = [], mirrors = new Map(), sessionCache = new Map(), byCharacter = new Map();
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
  const context = vm.createContext({createConnectionChatCache, createConnectionObservationCache, createConnectionResetCache,
    restrictChatCapability, pushReadModel: model, webAuthSession: auth,
    stateSseBroker: {relay: {onEvent(fn) {listener = fn;}, mirror: id => mirrors.get(id) ?? null}, byCharacter},
    combatSseBroker: {publish() {}}, discordAccountAuth: {requiresAccessCheck: false},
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
  return {pool, calls, auth, chat, observation, byCharacter, listener: event => listener(event),
    connect: id => connect({token: String(id)}, true),
    // First use of both bundles, as the quest page and the chat feed do.
    use: account => Promise.all([observation.read(account), chat.read(account)]),
    domainCalls: () => calls.filter(c => !c.statement.includes('FROM web_sessions')).length,
    authCalls: () => calls.filter(c => c.statement.includes('FROM web_sessions')).length,
    revoke() {revoked = true;}, expire() {now = 1000001;},
    emit(event) {
      if (event.type === 'full') mirrors.set(event.cid, {epoch: event.epoch, f: event.f ?? {owner: 'SERVER_AGENT', resident: true}});
      if (event.type === 'gone') mirrors.delete(event.cid);
      listener(event);
    }};
}

for (const concurrent of [false, true]) test(`E3 same character: 1 vs 4 viewers connect with 0 domain SQL and share one load (${concurrent ? 'concurrent' : 'sequential'})`, async t => {
  const counts = [];
  for (const n of [1, 4]) {
    const h = rig(), accounts = [];
    if (concurrent) accounts.push(...await Promise.all(Array.from({length: n}, () => h.connect(7))));
    else for (let i = 0; i < n; i++) accounts.push(await h.connect(7));
    assert.equal(new Set(accounts).size, n, 'distinct DB-validated connection account objects');
    assert.equal(h.domainCalls(), 0, 'connect loads nothing');
    assert.equal(h.authCalls(), n, 'one security validation per viewer is retained');
    h.emit({type: 'full', cid: 7, epoch: 'e1'});
    if (concurrent) await Promise.all(accounts.map(h.use));
    else for (const a of accounts) await h.use(a);
    assert.equal(h.domainCalls(), 6, 'four quest and two chat reads, once per character');
    counts.push(h.domainCalls());
    const before = h.calls.length;
    for (let tick = 0; tick < 20; tick++) for (const a of accounts) {
      assert.equal((await h.chat.read(a)).outbound, true);
      assert.equal((await h.observation.read(a)).onboarding.characterId, 7);
    }
    assert.equal(h.calls.length, before, 'later reads stay at zero SQL');
    t.diagnostic(JSON.stringify({viewers: n, domainMysql: h.domainCalls(), authMysql: h.authCalls(), total: h.calls.length}));
  }
  assert.equal(counts[0], counts[1]);
});

test('E3 different characters: one bundle per identity; another account never reads a cached bundle', async () => {
  const h = rig();
  const accounts = await Promise.all([7, 8, 9, 10].map(id => h.connect(id)));
  for (const a of accounts) h.emit({type: 'full', cid: a.characterId, epoch: 'e1'});
  await Promise.all(accounts.map(h.use));
  assert.equal(h.domainCalls(), 24);
  for (const a of accounts) {
    const view = await h.observation.read(a);
    assert.equal(view.onboarding.characterId, a.characterId);
    assert.equal(view.questRuntime.characterId, a.characterId);
    assert.equal((await h.chat.read(a)).stateRow.characterId, a.characterId);
  }
  const again = await Promise.all([7, 8, 9, 10].flatMap(id => [h.connect(id), h.connect(id)]));
  await Promise.all(again.map(h.use));
  assert.equal(h.domainCalls(), 24);
  assert.equal(h.authCalls(), 12);
  await h.observation.read({accountId: 99, characterId: 7});
  assert.equal(h.domainCalls(), 28, 'another account loads its own bundle instead of inheriting one');
});

test('E3 push replaces the shared bundle; a same-epoch full keeps it; gone drops it without refetching', async () => {
  const h = rig(), a = await h.connect(7);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  await h.use(a);
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 2}, eden: {member: true}, questRuntime: {revision: 2}, derived: {baseLevel: 10}}});
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {derived: {jobLevel: 5}}});
  // A reconnect full of the same epoch keeps the bundle and the pushes it accepted.
  const b = await h.connect(7);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  for (const account of [a, b]) {
    const view = await h.observation.read(account);
    assert.equal(view.onboarding.step, 2);
    assert.equal(view.edenProgress.member, true);
    assert.equal(view.questRuntime.revision, 2);
    assert.equal(view.derived.baseLevel, 10);
    assert.equal(view.derived.jobLevel, 5);
  }
  assert.equal(h.domainCalls(), 6);
  h.emit({type: 'gone', cid: 7, epoch: 'e1'});
  assert.equal(h.domainCalls(), 6, 'invalidation never refetches by itself');
  await Promise.all([h.observation.read(a), h.observation.read(b)]);
  assert.equal(h.domainCalls(), 10, 'the next use after gone loads a single fresh quest bundle');
});

test('E3 rejected session cannot reach a bundle; expiry and explicit logout still deny', async () => {
  const h = rig();
  await h.connect(7);
  h.revoke();
  assert.equal(await h.connect(7), null, 'cached session must not hide DB-side revocation');
  assert.equal(h.domainCalls(), 0);
  assert.equal(await h.auth.sessionAccount({token: '7'}), null);
  const h2 = rig();
  await h2.connect(7);
  h2.auth.invalidate('7');
  assert.equal(await h2.auth.sessionAccount({token: '7'}), null);
  await h2.connect(7); h2.expire();
  assert.equal(await h2.auth.sessionAccount({token: '7'}), null);
});

test('E3 failed load is shared and retried only by a later read', async () => {
  let calls = 0, fail = true;
  const cache = createConnectionObservationCache({load: async () => {calls++; if (fail) throw Error('query failed'); return {};},
    state: () => null, mirror: () => null, held: () => false});
  const a = {accountId: 1, characterId: 7};
  const result = await Promise.allSettled([cache.read(a), cache.read({...a})]);
  assert.deepEqual(result.map(r => r.status), ['rejected', 'rejected']);
  assert.equal(calls, 1);
  fail = false;
  assert.deepEqual(await cache.read({...a}), {edenProgress: undefined});
  assert.equal(calls, 2);
});

test('E3 new epoch drops the bundle; the next use reloads once', async () => {
  const h = rig(), a = await h.connect(7);
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  await h.use(a);
  h.emit({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 99}}});
  h.emit({type: 'full', cid: 7, epoch: 'e2'});
  h.emit({type: 'service', cid: 7, epoch: 'e2', state: {questRuntime: {revision: 2}}});
  const view = await h.observation.read(a);
  assert.equal(view.onboarding.step, undefined, 'the old epoch push is gone with its bundle');
  assert.equal(view.onboarding.characterId, 7);
  assert.equal(view.questRuntime.revision, 2, 'the new epoch push still overlays the reloaded bundle');
  assert.equal(h.domainCalls(), 10);
  await h.observation.read(await h.connect(7));
  assert.equal(h.domainCalls(), 10, 'another viewer shares the reloaded bundle');
});

test('E3 last relay viewer release evicts the bundle; a release while held keeps it', async () => {
  const h = rig(), a = await h.connect(7);
  const relay = new PaNotifyRelay({transport: {onEvent() {}, onState() {}, subscribe() {}, unsubscribe() {}}});
  relay.onEvent(h.listener);
  relay.subscribe(7, 'same');
  h.emit({type: 'full', cid: 7, epoch: 'e1'});
  await h.use(a);
  h.byCharacter.set(7, new Set(['newer viewer']));
  relay.unsubscribe(7);
  await h.use(a);
  assert.equal(h.domainCalls(), 6, 'the broker still holds the character');
  h.byCharacter.delete(7);
  relay.subscribe(7, 'same');
  relay.unsubscribe(7);
  await h.use(a);
  assert.equal(h.domainCalls(), 12, 'no bundle survives an unobserved interval');
});

test('E3 epoch switch during a pending load discards late old SQL and stale pushes', async () => {
  let finish, calls = 0, live = {epoch: 'e1'};
  const cache = createConnectionObservationCache({load: () => {calls++; return new Promise(r => {finish = r;});},
    state: () => null, mirror: () => live, held: () => true});
  const a = {accountId: 1, characterId: 7}, pending = cache.read(a);
  await Promise.resolve();
  live = {epoch: 'e2'};
  cache.accept({type: 'full', cid: 7, epoch: 'e2'});
  cache.accept({type: 'service', cid: 7, epoch: 'e1', state: {onboarding: {step: 99}}});
  finish({onboarding: {step: 1}, edenProgress: {stale: true}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2, 'the old-epoch result is read once more');
  cache.accept({type: 'service', cid: 7, epoch: 'e2', state: {onboarding: {step: 2}}});
  finish({onboarding: {step: 1}});
  const view = await pending;
  assert.equal(view.onboarding.step, 2, 'a push that arrived during the re-read is kept');
  assert.equal(view.edenProgress, undefined);
});

test('E3 gone during a pending load answers that reader but keeps nothing', async () => {
  let finish, calls = 0;
  const cache = createConnectionObservationCache({load: () => {
    calls++;
    if (calls === 1) return new Promise(resolve => {finish = resolve;});
    return Promise.resolve({questRuntime: {revision: 2}});
  }, state: () => null, mirror: () => ({epoch: 'e1'}), held: () => true});
  const a = {accountId: 1, characterId: 7};
  const old = cache.read(a);
  await Promise.resolve();
  cache.accept({type: 'gone', cid: 7});
  finish({questRuntime: {revision: 1}});
  assert.equal((await old).questRuntime.revision, 1);
  assert.equal((await cache.read({...a})).questRuntime.revision, 2);
  assert.equal(calls, 2);
});

test('round9 startup timing logs four boundaries once and preserves SQL results/errors without logging statements', async () => {
  for (const failFirst of [false, true]) {
    let now = 100, calls = 0;
    const logs = [], failure = Error('private failure');
    const context = vm.createContext({Date, performance: {now: () => ++now},
      console: {info: text => logs.push(JSON.parse(text))},
      withWebLatencyStage: (_stage, run) => run(), recordRate() {},
      databaseMetrics: {total: 0, errors: 0, rates: [], latencies: []}, databaseQueryCounter: {count() {}},
      databasePool: {async queryText() {calls++; if (failFirst && calls === 1) throw failure; return ' value ';}}});
    vm.runInContext(slice('const dashboardStartupTiming =', 'const twroItemNames ='), context);
    vm.runInContext("logDashboardStartupTiming('preload_end')", context);
    const execute = vm.runInContext(slice('async function executeSql(', 'async function sql(') + '; executeSql', context);
    if (failFirst) await assert.rejects(execute('private SQL'), e => e === failure);
    else assert.equal(await execute('private SQL'), 'value');
    assert.equal(await execute('second private SQL'), 'value');
    assert.deepEqual(logs.map(e => e.stage), ['preload_start', 'preload_end', 'first_sql_start', 'first_sql_end']);
    assert.equal(logs[1].since_preload_start_ms, 1);
    assert.ok(logs[2].since_preload_end_ms > 0);
    assert.ok(logs[3].since_first_sql_start_ms > 0);
    assert.ok(logs.every(e => Number.isFinite(Date.parse(e.at))));
    assert.doesNotMatch(JSON.stringify(logs), /private|SELECT|password|token|secret/i);
    assert.equal(calls, 2);
  }
});
