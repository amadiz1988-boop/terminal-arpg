// Isolated Web contracts. No Dashboard startup, real DB, Production or bound ports.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createPushReadModel, createConnectionChatCache, restrictChatCapability} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {createQueryCounter, queryCounterResponse, queueFullResponse} from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {publicChatCapability} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';
const baseline = process.env.G211_R14E7_BASELINE === '1';
const read = file => baseline ? execFileSync('git', ['show', `1dbf410d:${file}`], {encoding: 'utf8', windowsHide: true})
  : readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js'), dashboard = read('ops/ro-stack/dashboard.mjs');
const ctx = vm.createContext({setTimeout, clearTimeout, AbortController, TextDecoder, fetch});
vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), ctx);
const D = ctx.StateDelta;
const label = vm.runInNewContext(app.slice(app.indexOf('const afkStatusSupplyPhases'),
  app.indexOf('// G8L-211: the only writer of the title-bar #status')) + '\nafkStatusLabel');
const account = {accountId: 1, characterId: 7, characterName: 'hero'};
const settle = () => new Promise(resolve => setImmediate(resolve));
function clock() {
  let now = 0, serial = 0;
  const pending = new Map();
  const setTimer = (fn, ms) => {const id = ++serial; pending.set(id, {fn, at: now + ms}); return id;};
  const clearTimer = id => pending.delete(id);
  return {now: () => now, setTimer, clearTimer, pending,
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([,t]) => t.at <= end).sort((a,b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn(); await settle();
      }
      now = end; await settle();
    }};
}

test('r14e7 push supply alone renders the real title label; AUTO_FARM/IDLE clear it with the 1.5s hold', async () => {
  for (const phase of ['AUTO_FARM','IDLE']) {
    const time = clock(), labels = [];
    let state = {derived: {}, running: true};
    const hold = D.createLabelHold({...time, write: text => labels.push(text)});
    const client = D.createDeltaClient({getState: () => state, fullState() {}, flashSupply: () => hold.flash(),
      apply(patch) {state = {...state, ...patch, derived: {...state.derived, ...patch.derived}}; hold.show(label(state));}});
    client.handle('full', {cid: 7, epoch: 'e', seq: 1, f: {phase: 'AUTO_FARM', cycles: {supply: 1}}});
    client.handle('delta', {cid: 7, epoch: 'e', seq: 2, f: {supply: {stage: 'buyAuto', item: 501, amount: 10}}});
    assert.equal(state.derived.supplyCycle?.stage, 'buyAuto');
    assert.equal(state.derived.cycles.supply, 1); assert.equal(labels.at(-1), '補給中');
    await time.tick(100);
    client.handle('delta', {cid: 7, epoch: 'e', seq: 3, f: {phase, cycles: {supply: 2}}});
    assert.equal(state.derived.supplyCycle, null); assert.equal(state.derived.supplyPhase, null);
    assert.equal(labels.at(-1), '補給中');
    await time.tick(1499); // a missed cycle flash may extend the hold, never shorten it
    await time.tick(1);
    assert.equal(labels.at(-1), phase === 'IDLE' ? '待機中' : '掛機中');
    hold.cancel();
  }
});

test('r14e7 currentCharacterLiveSnapshot reads only the trusted mirror, missing dialog/fields never hit SQL', async () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  relay.subscribe(7, 'fixture'); transport.up(true);
  const model = createPushReadModel({mirror: id => relay.mirror(id)}); relay.onEvent(e => model.accept(e));
  let reads = 0;
  const a = dashboard.indexOf('async function currentCharacterLiveSnapshot('), b = dashboard.indexOf('\n// ---------------------------------------------------------------------------', a);
  const snapshot = vm.runInNewContext(dashboard.slice(a,b) + '\ncurrentCharacterLiveSnapshot', {
    pushReadModel: model, sql: async () => {reads++;}, readCharacterControllerStatus: async () => {reads++; return {};},
    SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production'});
  try {
    assert.equal(await snapshot(account), null);
    transport.emit(full(1, {hp: [10,20], phase: 'AUTO_FARM', inv: {gen: 4, d: [{i: 2, id: 501, n: 3}]}}));
    for (let n = 0; n < 64; n++) {
      const live = await snapshot(account); assert.equal(live.hp, 10);
      assert.equal(live.inventory[0].inventoryGeneration, 4); assert.equal(live.npcDialog, undefined);
    }
    transport.emit({v: 1, t: 'service', cid: 7, epoch: relay.mirror(7).epoch,
      state: {derived: {npcDialog: {active: true, message: 'Native'}}, grindHubTransition: {authoritativeSavePoint: {map: 'g8l_hub', x: 1, y: 2}}}});
    assert.equal((await snapshot(account)).npcDialog.message, 'Native');
    assert.equal(model.savePoint(7).map, 'g8l_hub');
    transport.up(false); assert.equal(await snapshot(account), null); assert.equal(model.savePoint(7), null);
    assert.equal(reads, 0);
  } finally {relay.stop();}
});

test('r14e7 inactive/unknown supply stage preserves the existing title-stage allowlist', () => {
  for (const stage of ['IDLE', 'route', 'unknown', null]) {
    const patch = D.project({supply: {stage}}, 7, {running: false, derived: {runtimePhase: 'IDLE'}});
    assert.equal(patch.derived.supplyPhase, null);
    assert.equal(patch.running, undefined);
    assert.equal(label({running: false, derived: patch.derived}), '待機中');
  }
});

test('r14e7 N viewers x idle ticks produce zero extra DB reads; push/reconnect changes chat without per-request reads', async () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const model = createPushReadModel({mirror: id => relay.mirror(id)}); relay.onEvent(e => model.accept(e));
  let reads = 0, stateReads = 0, idleNow = Date.now();
  const counter = createQueryCounter();
  const cache = createConnectionChatCache({load: async a => {
    reads += 2; counter.count('SELECT * FROM persistent_agent_state WHERE char_id=7');
    counter.count('SELECT * FROM persistent_agent_live_status WHERE char_id=7');
    return {stateRow: {accountId: a.accountId, charId: a.characterId, controlOwner: 'SERVER_AGENT',
      ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 1}, liveStatus: {fresh: true, resident: true}};
  }, input: (a,b) => model.chatInput(a,b), project: (a,input) => ({...publicChatCapability({accountId: a.accountId, charId: a.characterId, ...input}), stateRow: input.stateRow})});
  const broker = new StateSseBroker({relay, maximumViewersPerAccount: 64, clock: () => idleNow,
    loadState: async () => {stateReads++; return {status: 200, body: {}};}});
  broker.applySettings({delta: true});
  const viewers = Array.from({length: 32}, (_, index) => ({...account, characterId: 7 + index}));
  try {
    for (const viewer of viewers) {
      await cache.connect(viewer);
      broker.subscribe({response: {writeHead() {}, write() {return true;}, once() {}, end() {}},
        request: {headers: {}}, characterId: viewer.characterId, accountId: 1, optIn: true, token: `fixture-${viewer.characterId}`});
    }
    transport.up(true);
    for (const viewer of viewers) transport.emit(full(1, {resident: true, rev: 1, hp: [10,20]}, 'e1', viewer.characterId));
    assert.equal(broker.viewers.size, 32);
    const before = reads;
    for (let tick = 0; tick < 120; tick++) {
      idleNow += 1000; await broker.tick();
      for (const viewer of viewers) {
        assert.equal((await cache.read(viewer)).outbound, true); model.snapshot(viewer);
      }
    }
    assert.equal(reads - before, 0); assert.equal(stateReads, 0);
    transport.emit({v: 1, t: 'delta', cid: 7, epoch: relay.mirror(7).epoch, seq: 2, f: {rev: 2, resident: false}});
    assert.equal((await cache.read(viewers[0])).outbound, false);
    assert.equal((await cache.read(viewers[0])).stateRow.revision, 2); assert.equal(reads, before);
    await cache.connect({...account}); assert.equal(reads, before + 2);
    assert.equal(counter.snapshot()['SELECT:persistent_agent_state'], 33);
  } finally {for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop();}
});

test('r14e7 actual Dashboard catch maps queue-full only at login/connect/reconnect to 503 + Retry-After', () => {
  const start = dashboard.lastIndexOf("    const queueFull = queueFullResponse("), end = dashboard.indexOf("    console.error('Dashboard request failed:'", start);
  assert.ok(start > 0, 'queue-full mapping is wired into the real request catch');
  const route = vm.runInNewContext(`(error, requestMetricUrl, request, response) => {${dashboard.slice(start,end)} return 'ordinary';}`, {
    queueFullResponse, json: (_r,status,body,headers) => ({status,body,headers})});
  for (const [path,method] of [['/api/account','POST'], ['/api/session?view=entry','GET'], ['/api/state-stream','GET'], ['/api/combat-stream','GET']]) {
    const result = route(Error('Queue limit reached.'), new URL(path,'http://fixture'), {method}, {});
    assert.equal(result.status, 503); assert.equal(result.headers['retry-after'], '1');
  }
  assert.equal(route(Error('Queue limit reached.'), new URL('/api/automation','http://fixture'), {method: 'POST'}, {}), 'ordinary');
  assert.equal(route(Error('other'), new URL('/api/account','http://fixture'), {method: 'POST'}, {}), 'ordinary');
});

test('r14e7 query counts group values; loopback endpoint requires existing local admin and denies remote/forwarded clients', () => {
  const counter = createQueryCounter();
  counter.count('SELECT hp FROM persistent_agent_live_status WHERE char_id=7');
  counter.count('SELECT hp FROM persistent_agent_live_status WHERE char_id=999');
  counter.count('UPDATE `char` SET hp=3 WHERE char_id=7');
  assert.deepEqual(counter.snapshot(), {'SELECT:persistent_agent_live_status': 2, 'UPDATE:char': 1});
  for (const ip of ['10.0.0.1', '::ffff:10.0.0.1', undefined])
    assert.equal(queryCounterResponse({socket: {remoteAddress: ip}, headers: {}}, counter, () => true).status, 404);
  for (const ip of ['127.0.0.1','::1','::ffff:127.0.0.1']) {
    const request = {socket: {remoteAddress: ip}, headers: {}};
    assert.equal(queryCounterResponse(request, counter, () => false).status, 403);
    assert.equal(queryCounterResponse(request, counter, () => true).status, 200);
    request.headers['cf-ray'] = 'forwarded';
    assert.equal(queryCounterResponse(request, counter, () => true).status, 404);
  }
  assert.match(dashboard, /databaseQueryCounter\.count\(statement\);\s+return \(await databasePool\.queryText/);
});

test('r14e7 one HTTP stream attempt exposes 503 Retry-After, no automatic retry or new interval', async () => {
  let calls = 0, cancelled = 0;
  const source = new D.StateEventSource('/fixture', {fetcher: async () => {
    calls++;
    return {ok: false, status: 503, headers: new Headers({'Retry-After': '7'}), body: {cancel: async () => cancelled++}};
  }});
  const failure = await new Promise(resolve => {source.onerror = resolve;});
  assert.equal(failure.status, 503); assert.equal(failure.retryAfterMs, 7000);
  await settle(); assert.equal(calls, 1); assert.equal(cancelled, 1);
  assert.equal(D.retryAfterMs('Thu, 01 Jan 1970 00:00:09 GMT', 1000), 8000);
  assert.equal(D.retryAfterMs('invalid'), 0);
  assert.equal(read('ops/ro-stack/dashboard/state-delta.js').match(/setInterval\s*\(/g)?.length ?? 0, 0);
});

test('r14e7 fetch stream parses fragmented UTF8/CRLF and multi-line data, closes without retry', async () => {
  const received = [], bytes = new TextEncoder().encode('event: full\r\nid: e:1\r\ndata: 補給\r\ndata: two\r\n\r\n');
  const stream = new D.StateEventSource('/fixture', {fetcher: async () => new Response(new ReadableStream({
    start(controller) {for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close();},
  }), {headers: {'content-type': 'text/event-stream'}})});
  stream.addEventListener('full', e => {received.push(e); stream.close();});
  await settle(); assert.equal(received.length, 1); assert.equal(received[0].data, '補給\ntwo');
  assert.equal(received[0].lastEventId, 'e:1'); assert.equal(stream.readyState, 2);
});

test('r14e7 login Retry-After uses existing backoff, counts attempts, returns to login at 30s, cancels all work', async () => {
  const time = clock(), attempts = [], pages = []; let tries = 1, retry;
  const lock = D.createConnectionLock({...time, isVisible: () => true,
    onChange: state => attempts.push(state.attempts), onTimeout() {retry.cancel(); pages.push('/?disconnected=1');}});
  const error = {status: 503, retryAfterMs: 7000};
  retry = D.createAttemptRetry({...time, random: () => 0, lock, firstError: error, isVisible: () => true,
    attempt: async () => {tries++; throw error;}});
  const result = retry.promise.catch(e => e.message);
  assert.equal(lock.isLocked(), true); assert.deepEqual(attempts, [1]);
  await time.tick(6999); assert.equal(tries, 1);
  await time.tick(1); assert.equal(tries, 2); assert.equal(attempts.at(-1), 2);
  await time.tick(23000); assert.deepEqual(pages, ['/?disconnected=1']);
  assert.equal(await result, 'connection_attempt_expired');
  const gaveUp = tries; await time.tick(120000); assert.equal(tries, gaveUp); assert.equal(time.pending.size, 0);
});

test('r14e7 successful retry cancels deadline; Retry-After above the budget yields zero retries', async () => {
  for (const wait of [2000, 31000]) {
    const time = clock(); let tries = 1, expired = 0, retry;
    const lock = D.createConnectionLock({...time, onTimeout() {expired++; retry.cancel();}});
    retry = D.createAttemptRetry({...time, random: () => 0, lock, firstError: {status: 503, retryAfterMs: wait},
      isVisible: () => true, attempt: async () => {tries++; return 'connected';}});
    const result = retry.promise.catch(e => e.message);
    await time.tick(30000);
    assert.equal(await result, wait < 30000 ? 'connected' : 'connection_attempt_expired');
    assert.equal(tries, wait < 30000 ? 2 : 1); assert.equal(expired, wait < 30000 ? 0 : 1);
    assert.equal(time.pending.size, 0);
  }
});

test('r14e7 actual login API retries only its queue-full attempt, with visible lock and no work after timeout', async () => {
  const time = clock(), calls = [], painted = [], pages = [], c = vm.createContext({
    connectionLock: null, loginConnectionRetry: null, inventoryLoading: false, stateStreamSession: null,
    document: {hidden: false}, performance, Headers, URL, AbortController,
    location: {href: 'http://fixture/'}, LOGIN_DOWN_MESSAGE: 'down',
    setTimeout: time.setTimer, clearTimeout: time.clearTimer,
    StateDelta: {...D, createAttemptRetry: opts => D.createAttemptRetry({...opts, ...time, random: () => 0})},
    fetch: async (url, options) => {
      calls.push([url, options.method]);
      return new Response(JSON.stringify({error: 'DB_QUEUE_FULL', code: 'DB_QUEUE_FULL'}),
        {status: 503, headers: {'content-type': 'application/json', 'retry-after': '5'}});
    },
  });
  c.connectionLock = D.createConnectionLock({...time, onChange: state => painted.push(state), onTimeout() {
    c.loginConnectionRetry?.cancel(); pages.push('/?disconnected=1');
  }});
  vm.runInContext(app.slice(app.indexOf('const api = async'), app.indexOf('const characterBaseStatKeys')) + '\nglobalThis.call = api;', c);
  const result = c.call('/api/account', {method: 'POST', body: '{}'}).catch(error => error.message);
  await settle(); assert.equal(calls.length, 1); assert.equal(painted.at(-1).locked, true);
  await time.tick(4999); assert.equal(calls.length, 1);
  await time.tick(1); assert.equal(calls.length, 2); assert.equal(painted.at(-1).attempts, 2);
  await time.tick(25000); assert.equal(await result, 'connection_attempt_expired');
  assert.deepEqual(pages, ['/?disconnected=1']);
  const ended = calls.length; await time.tick(60000); assert.equal(calls.length, ended);
  assert.ok(calls.every(([url]) => url === '/api/account'));
});

test('r14e7 hidden retry pauses its lock, respects Retry-After on return, and succeeds once', async () => {
  const time = clock(); let visible = true, tries = 0, expired = 0;
  const lock = D.createConnectionLock({...time, isVisible: () => visible, onTimeout: () => expired++});
  const retry = D.createAttemptRetry({...time, random: () => 0, lock, firstError: {status: 503, retryAfterMs: 10000},
    isVisible: () => visible, attempt: async () => {tries++; return 'ok';}});
  await time.tick(1000); visible = false; retry.hidden();
  await time.tick(2000); visible = true; retry.visible();
  await time.tick(6999); assert.equal(tries, 0);
  await time.tick(1); assert.equal(await retry.promise, 'ok'); assert.equal(tries, 1);
  assert.equal(lock.isLocked(), false); assert.equal(expired, 0); assert.equal(time.pending.size, 0);
});

test('r14e7 pushed chat capability revocation applies without DB refresh and preserves existing Native receipt gates', () => {
  const open = {outbound: true, reason: null}, closed = {outbound: false, reason: 'CAPABILITY_NOT_NATIVE'};
  assert.equal(restrictChatCapability(open, {outbound: false, reason: 'REVOKED'}).outbound, false);
  assert.equal(restrictChatCapability(open, {outbound: false, reason: 'REVOKED'}).reason, 'REVOKED');
  assert.equal(restrictChatCapability(closed, {outbound: true}).outbound, false);
  assert.match(dashboard, /restrictChatCapability\(publicChatCapability\(input\), pushed\?\.publicText\)/);
  assert.match(dashboard, /restrictChatCapability\(partyChatCapability\(input\), pushed\?\.partyText\)/);
});
