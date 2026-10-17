// Actual route/function replay with isolated SQL and clock doubles. No runtime startup.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import {createPushReadModel, createConnectionObservationCache, createConnectionResetCache} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {createOAuthAccountAuth} from '../ops/ro-stack/oauth-account-auth.mjs';
import {playerGameplayLiveStatus} from '../ops/ro-stack/player-gameplay-log.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';
const read = file => process.env.G211_R14E8_BASELINE === '1'
  ? execFileSync('git', ['show', `2c8dbe83:${file}`], {encoding: 'utf8', windowsHide: true})
  : readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const dashboard = read('ops/ro-stack/dashboard.mjs'), app = read('ops/ro-stack/dashboard/app.js');
const D = vm.runInNewContext(read('ops/ro-stack/dashboard/state-delta.js') + '; StateDelta', {setTimeout, clearTimeout, AbortController, TextDecoder});
const slice = (start, end) => {
  const a = dashboard.indexOf(start), b = dashboard.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return dashboard.slice(a, b);
};
const settle = () => new Promise(resolve => setImmediate(resolve));
function clock() {
  let now = 0, serial = 0;
  const pending = new Map(), armed = [];
  return {now: () => now, pending, armed,
    setTimer(fn, ms) {armed.push(ms); pending.set(++serial, {fn, at: now + ms}); return serial;},
    clearTimer(id) {pending.delete(id);},
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= end).sort((a,b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn(); await settle();
      }
      now = end; await settle();
    }};
}
test('A110 actual login/entry 503 starts zero retry timers or resends', async () => {
  for (const [url, method] of [['/api/account','POST'], ['/api/session?view=entry','GET']]) {
    const time = clock(); let calls = 0;
    const context = {inventoryLoading: false, stateStreamSession: null, connectionLock: null,
      performance, Headers, URL, AbortController, location: {href: 'http://fixture/'},
      document: {hidden: false}, StateDelta: D, loginConnectionRetry: null,
      setTimeout: time.setTimer, clearTimeout: time.clearTimer,
      fetch: async () => {calls++; return new Response(JSON.stringify({code: 'DB_QUEUE_FULL'}),
        {status: 503, headers: {'content-type': 'application/json', 'retry-after': '1'}});}};
    context.connectionLock = D.createConnectionLock({...time});
    const api = vm.runInNewContext(app.slice(app.indexOf('const api = async'),
      app.indexOf('const characterBaseStatKeys')) + '; api', context);
    const result = api(url, {method}).catch(e => e.status);
    await settle();
    assert.equal(calls, 1); assert.equal(time.pending.size, 0); assert.equal(time.armed.length, 0);
    assert.equal(await result, 503);
    await time.tick(120000); assert.equal(calls, 1);
  }
  assert.equal(D.createAttemptRetry, undefined);
  assert.doesNotMatch(app, /loginConnectionRetry|createAttemptRetry/);
});
test('A110 reconnect 503 uses only the one doubling/jitter backoff and lock deadline; no requests after 30s', async () => {
  const time = clock(), attempts = [], pages = []; let calls = 0, retry;
  const lock = D.createConnectionLock({...time, onChange: s => attempts.push(s.attempts),
    onTimeout() {retry.reset(); pages.push('login');}});
  const failed = () => {if (!lock.isExpired()) {lock.lost(); retry.start();}};
  retry = D.createResubscriber({...time, random: () => 0.5, isVisible: () => true,
    reopen: async () => {
      const source = new D.StateEventSource('/stream', {fetcher: async () => {
        calls++; return {ok: false, status: 503, headers: new Headers(), body: {cancel: async () => {}}};
      }});
      source.onerror = () => {source.close(); failed();};
    }});
  failed();
  assert.deepEqual(time.armed, [30000, 50]);
  await time.tick(50); assert.equal(calls, 1); assert.deepEqual(time.armed, [30000,50,1250]);
  await time.tick(29950);
  assert.deepEqual(pages, ['login']); assert.equal(lock.isLocked(), true);
  assert.ok(attempts.length > 1); assert.equal(attempts.at(-1), attempts.length);
  assert.ok(time.armed.slice(1).every(ms => ms <= 30000));
  const end = calls; await time.tick(120000); assert.equal(calls, end); assert.equal(time.pending.size, 0);
});

function rig() {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const model = createPushReadModel({mirror: id => relay.mirror(id)}); relay.onEvent(e => model.accept(e));
  const accounts = Array.from({length: 16}, (_, i) => ({accountId: i + 1, characterId: i + 7, characterName: 'hero'}));
  for (const account of accounts) relay.subscribe(account.characterId, 'fixture-' + account.characterId);
  transport.up(true);
  let reads = 0;
  const db = value => async () => {reads++; return value;};
  const context = {...observation, URLSearchParams, Date, response: {}, request: {method: 'GET'},
    observationInterestFromInput: value => value,
    createConnectionObservationCache, createConnectionResetCache, pushReadModel: model, stateSseBroker: {relay, byCharacter: new Map()},
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
    sql: db(''), queryCharacter: db({charId: 7}), queryEquipment: db([]), queryInventory: db([]),
    readPersistentAgentLiveStatusRow: db(null), readPersistentAgentLiveStatusView: db(null),
    // The shared, 1 s cached world probe (E3 reads it per view); not a per-viewer DB read.
    publicWorldHealth: async () => ({online: true, onlinePlayers: 16}), queryOnboardingProgress: db({step: 1}),
    queryEdenProgress: db({milestones: []}), readQuestRuntimeForAccount: db({revision: 1}), advanceQuestPageRuntime: async () => {},
    readEdenCourseARollout: db({allowed: true}), readCharacterResetCooldowns: db({stat: {remainingSeconds: 20}}),
    instanceId: () => 'fixture', validWebViewerId: () => true, updateWebPresence: async () => ({}),
    refreshLogProjection: async () => ({running: false, projection: {lines: [], cursor: 0}}),
    currentCharacterLiveSnapshot: async account => model.snapshot(account),
    readSupplyCycle: async () => ({}), readGrindTarget: async () => ({}),
    withStatDomainSnapshot: (_id, value) => value, tracedCharacterProjection: async (_key, load) => load(),
    logProjectionSummary: () => ({}), mergeLiveInventory: (_db, derived) => derived?.inventory ?? [], liveEquipment: () => [],
    combatStreamState: async () => ({}), combatSseRollout: {state: async () => ({eligible: true})},
    gateCombatSseForServerAgent: (base, controlled) => ({...base, eligible: !controlled}),
    json: (_response, status, body) => ({status, body}),
    domainRevisionTracker: {observe: () => ({})}, statDomainState: () => null,
    applyLiveStatusToCharacter: async (_account, character) => ({character, liveStatus: null}),
    buildEdenCourseAQuestJournal: () => ({}), allowedFirstJobIds: new Set(), localizedItemName: () => '',
    logProjectionMaximumDelta: 100, logProjectionInitialLines: 20, coalesceCombatEvents: () => [],
    coalesceCombatEventLines: () => [], readNativeCombatLog: async () => ({events: [], lines: []}),
    readPlayerGameplayCommands: async () => ({events: []}), playerGameplayLiveStatus};
  vm.createContext(context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', '\n// Native SERVER_AGENT combat terminal source'), context);
  vm.runInContext(slice('function pushedControllerStatus(', 'async function currentCharacterLiveSnapshot('), context);
  const cache = vm.runInContext(slice('const connectionObservationCache =', 'const connectionChatCache =') + '; connectionObservationCache', context);
  const resetCache = vm.runInContext('connectionResetCache', context);
  relay.onEvent(event => {cache.accept(event); resetCache.accept(event);});
  context.connectionObservationCache = cache;
  const run = code => async (account, path) => {
    context.account = account; context.url = new URL(path, 'http://fixture');
    return vm.runInContext(`(async () => {${code}})()`, context);
  };
  return {accounts, transport, relay, model, context, cache, reads: () => reads,
    state: run(slice("    if (url.pathname === '/api/state') {", "    if (url.pathname === '/api/rankings'")),
    position: run(slice("    if (url.pathname === '/api/live-position'", "    if (url.pathname === '/api/events')")),
    reset: run(slice("    if (url.pathname === '/api/status-reset-info'", "    if (url.pathname === '/api/character-reset'")),
    events: run(slice("    if (url.pathname === '/api/events')", "    if (url.pathname === '/api/social'")),
    full(account, fields = {}) {transport.emit(full(1, {hp: [10,20], map: 'field', x: 3, y: 4,
      phase: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', mode: 'AUTO_FARM', resident: true,
      inv: {gen: 1, d: [{i: 2, id: 501, n: 3}]}, ...fields}, 'e1', account.characterId));},
    close() {relay.stop();}};
}
test('B08/B55 E3 16 viewers x 20 lean/full/reset observations: one load per character, then zero DB reads; push replaces cold state', async () => {
  const h = rig();
  try {
    for (const a of h.accounts) h.full(a);
    assert.equal(h.reads(), 0, 'connect and lean views load nothing');
    for (const a of h.accounts) {
      assert.equal((await h.state(a, '/api/state?view=full&interest=QUEST_PAGE')).status, 200);
      assert.equal((await h.reset(a, '/api/status-reset-info')).body.stat.remainingSeconds, 20);
    }
    assert.equal(h.reads(), 16 * 5, 'quest bundle (4) and reset (1), once per character on first use');
    const before = h.reads();
    for (let tick = 0; tick < 20; tick++) for (const a of h.accounts) {
      for (const path of ['/api/state?view=lean&interest=INVENTORY_PAGE', '/api/state?view=full&interest=QUEST_PAGE'])
        assert.equal((await h.state(a, path)).status, 200);
      assert.equal((await h.reset(a, '/api/status-reset-info')).body.stat.remainingSeconds, 20);
    }
    assert.equal(h.reads(), before);
    const a = h.accounts[0];
    h.transport.emit({v: 1, t: 'service', cid: a.characterId, epoch: 'e1',
      state: {onboarding: {step: 2}, eden: {milestones: [], member: true}, questRuntime: {revision: 2}}});
    h.transport.emit({v: 1, t: 'reset', cid: a.characterId, epoch: 'e1', info: {stat: {remainingSeconds: 80}}});
    const pushed = (await h.state(a, '/api/state?view=full&interest=QUEST_PAGE')).body;
    assert.equal(pushed.onboarding.step, 2); assert.equal(pushed.eden.member, true); assert.equal(pushed.questRuntime.revision, 2);
    assert.equal((await h.reset(a, '/api/status-reset-info')).body.stat.remainingSeconds, 80);
    assert.equal((await h.cache.read({...a})).questRuntime.revision, 2, 'another viewer of the same identity shares it');
    assert.equal(h.reads(), before);
  } finally {h.close();}
});
test('E3 actual state route reloads the quest bundle once on a new epoch; the new epoch push overlays it', async () => {
  const h = rig(), a = h.accounts[0];
  try {
    h.full(a);
    await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    const before = h.reads(), fields = h.relay.mirror(a.characterId).f;
    h.transport.emit(full(1, fields, 'e2', a.characterId));
    h.transport.emit({v: 1, t: 'service', cid: a.characterId, epoch: 'e2',
      state: {onboarding: {step: 2}, eden: {milestones: []}, questRuntime: {revision: 2}}});
    const result = await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.status, 200);
    assert.equal(result.body.pushPending, undefined);
    assert.equal(result.body.onboarding.step, 2);
    assert.equal(result.body.questRuntime.revision, 2);
    assert.equal(h.reads(), before + 4, 'the old-epoch bundle is read again once');
    await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(h.reads(), before + 4);
  } finally {h.close();}
});

test('E3 a release while the broker holds the character keeps the bundle; the last viewer leaving evicts it', async () => {
  const h = rig(), a = h.accounts[0], broker = h.context.stateSseBroker;
  try {
    h.full(a);
    await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    const before = h.reads();
    // A newer viewer is attached in the broker when the old relay ref is released.
    broker.byCharacter.set(a.characterId, new Set(['newer']));
    h.relay.unsubscribe(a.characterId);
    h.relay.subscribe(a.characterId, 'new-viewer');
    h.transport.emit(full(1, {hp: [11,20], owner: 'SERVER_AGENT', resident: true}, 'e1', a.characterId));
    h.transport.emit({v: 1, t: 'service', cid: a.characterId, epoch: 'e1', state: {questRuntime: {revision: 2}}});
    const result = await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.body.pushPending, undefined);
    assert.equal(result.body.questRuntime.revision, 2);
    assert.equal(h.reads(), before, 'held release and same-epoch full add no SQL');
    broker.byCharacter.delete(a.characterId);
    h.relay.unsubscribe(a.characterId);
    await h.cache.read(a);
    assert.equal(h.reads(), before + 4, 'the unheld release evicted it; the next use reloads');
  } finally {h.close();}
});

test('B30/B32/B33 controller/combat/position/events requests use mirror, with zero live-status DB reads per viewer', async () => {
  const h = rig();
  try {
    const combat = vm.runInContext(slice('async function combatSseStateForAccount(', 'async function combatStreamState(') + '; combatSseStateForAccount', h.context);
    for (const a of h.accounts) h.full(a);
    const before = h.reads();
    for (let tick = 0; tick < 20; tick++) for (const a of h.accounts) {
      assert.equal((await combat(a, null)).eligible, false);
      const p = (await h.position(a, '/api/live-position')).body;
      assert.equal(p.available, true); assert.equal(p.map, 'field'); assert.equal(p.x, 3);
      const e = await h.events(a, '/api/events?interest=COMBAT_PAGE&viewer=fixture');
      assert.equal(e.status, 200); assert.ok(e.body.gameplayLog.status);
    }
    assert.equal(h.reads(), before);
    h.transport.up(false);
    assert.equal((await h.position(h.accounts[0], '/api/live-position')).body.available, false);
    assert.equal(h.reads(), before);
  } finally {h.close();}
});
test('B90 actual gated auth view caches once per connection and explicit changes refresh it; observations read no DB', async () => {
  let reads = 0, linked = true;
  const auth = createOAuthAccountAuth({provider: 'discord', oauth: {configured: true}, requiresAccessCheck: true,
    store: {identity: async () => {reads++; return linked ? {provider_user_id: '7'} : null;}},
    decorateView: async view => ({...view, accessGate: view.linked ? null : 'LINK_REQUIRED'})});
  const accounts = Array.from({length: 32}, (_, i) => ({accountId: i + 1}));
  for (const a of accounts) await auth.view(a);
  for (let n = 0; n < 120; n++) for (const a of accounts) assert.equal(auth.connectionView(a).accessGate, null);
  assert.equal(reads, 32);
  linked = false; await auth.view(accounts[0]); assert.equal(auth.connectionView(accounts[0]).accessGate, 'LINK_REQUIRED');
  assert.equal(reads, 33);
  assert.equal(auth.connectionView({...accounts[0]}).accessGate, 'discord_access_unavailable');
  assert.match(dashboard, /discordAccountAuth\.requiresAccessCheck\s*\? discordAccountAuth\.connectionView\(account\)/);
  assert.match(dashboard, /discordAccountAuth\.requiresAccessCheck \? discordAccountAuth\.view\(account\)/);
});
test('B55 cached cooldown ages locally, and pushed reset replaces the countdown without another DB read', async () => {
  let at = 0, reads = 0;
  const native = {epoch: 'e1', f: {}};
  const model = createPushReadModel({mirror: () => native, now: () => at});
  model.accept({type: 'full', cid: 7, epoch: 'e1'});
  const cache = createConnectionResetCache({load: async () => {
    reads++; return {serverNow: 100, stat: {availableAt: 120}};
  }, reset: id => model.reset(id), mirror: () => native, held: () => true, now: () => at});
  const account = {characterId: 7}; await cache.read(account);
  at = 5000; assert.equal((await cache.read(account)).stat.remainingSeconds, 15);
  model.accept({type: 'reset', cid: 7, epoch: 'e1', info: {serverNow: 105, stat: {availableAt: 185}}});
  at = 10000; assert.equal((await cache.read(account)).stat.remainingSeconds, 75);
  at = 100000; assert.equal((await cache.read(account)).stat.available, true);
  assert.equal(reads, 1);
});
test('B91 missing Native inventory stays loading with no DB backfill; only Native full restores exact slot/generation', async () => {
  const h = rig(), a = h.accounts[0];
  try {
    h.full(a, {inv: undefined});
    await h.cache.read(a); // E3: the quest page's own bundle, read once; not an inventory backfill.
    const before = h.reads();
    for (const path of ['/api/state?view=lean&interest=INVENTORY_PAGE','/api/state?view=full&interest=QUEST_PAGE']) {
      const result = (await h.state(a, path)).body;
      assert.equal(result.inventoryLoading, true); assert.equal(result.inventory, undefined);
    }
    assert.equal(h.reads(), before);
    h.transport.emit(full(2, {inv: {gen: 9, d: [{i: 4, id: 501, n: 3}]}}, 'e1', a.characterId));
    const result = (await h.state(a, '/api/state?view=lean&interest=INVENTORY_PAGE')).body;
    assert.equal(result.inventory[0].inventoryGeneration, 9); assert.equal(result.inventory[0].inventoryIndex, 4);
    assert.equal(h.reads(), before);
    assert.doesNotMatch(slice("    if (url.pathname === '/api/state') {", "    if (url.pathname === '/api/rankings'"),
      /query(?:Character|Equipment|Inventory)\(|inventory-db|needsInventoryFallback/);
    assert.match(app, /if \(inventoryLoading && \(/);
    assert.match(app, /Array\.isArray\(data\.f\?\.inv\?\.d\)\)\s*setInventoryLoading\(false\)/);
  } finally {h.close();}
});
test('B92 actual item action sends one POST on 409, no GET/refresh/resend, then shows failure', async () => {
  const a = app.indexOf('  try {', app.indexOf('optimisticItemActions.set(pendingKey'));
  const b = app.indexOf('    setItemActionNotice(', a), code = app.slice(a, b) + '\n} catch (error) { showResult(error); }';
  const calls = [], shown = [];
  const context = {inventoryLoading: false, action: 'use', trackedIdentity: {binId: 1, itemKey: 'slot', inventoryIndex: 4},
    before: {inventoryGeneration: 9}, experience: null, characterCommandMeta: () => ({}),
    api: async (path, options) => {calls.push([path, options.method]); throw Object.assign(Error('stale'), {status: 409});},
    refresh: async () => calls.push(['refresh','GET']), showResult: error => shown.push(error.status)};
  await vm.runInNewContext(`(async () => {${code}})()`, context);
  assert.deepEqual(calls, [['/api/item-action','POST']]); assert.deepEqual(shown, [409]);
});
test('B93 dead live-dialog SQL function and its unused parser are deleted', () => {
  assert.doesNotMatch(dashboard, /readServerAgentDialog|parseLiveDialogRow|SELECT active,npc_id,HEX/);
});
