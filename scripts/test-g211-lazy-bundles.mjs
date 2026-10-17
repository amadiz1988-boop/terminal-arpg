// G8L-211 E3: connect (session entry, state-stream, combat-stream) never loads character data.
// Quest page, reset info and chat each load their own bundle on first real use. Real Dashboard
// wiring (vm slices), real relay and read model; the database is a counted fake.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import * as readModel from '../ops/ro-stack/dashboard-push-read-model.mjs';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import * as chatContract from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {createWebAuthSession} from '../ops/ro-stack/web-auth-session.mjs';
import {connectionAttemptPath} from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {playerGameplayLiveStatus} from '../ops/ro-stack/player-gameplay-log.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
function slice(start, end) {
  const at = source.indexOf(start), to = source.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return source.slice(at, to);
}
const QUEST = ['onboarding', 'eden', 'quest', 'rollout'], CHAT = ['agent', 'live'];
const frame = {hp: [10, 20], map: 'field', x: 3, y: 4, phase: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT',
  mode: 'AUTO_FARM', resident: true, rev: 4, inv: {gen: 1, d: [{i: 2, id: 501, n: 3}]}};
class HttpError extends Error {constructor(status, message) {super(message); this.status = status;}}

function rig({agentEnabled = true} = {}) {
  const calls = [], holds = new Map(), byCharacter = new Map(), queued = [];
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const model = readModel.createPushReadModel({mirror: id => relay.mirror(id)});
  // Each domain read is one counted SELECT; hold(name) parks it until released.
  const db = (name, value) => async (...args) => {
    calls.push(name);
    await holds.get(name)?.promise;
    return typeof value === 'function' ? value(...args) : structuredClone(value);
  };
  const sql = async statement => {
    calls.push('session');
    const id = Number(statement.match(/token_hash='(\d+)'/)[1]);
    return [id, 'user', 'M', id, `hero${id}`, 0, 0, 0, 1000000, 'NULL', 0, 1, 1, 'NULL'].join('\t');
  };
  const auth = createWebAuthSession({cookie: request => request.token, tokenHash: token => token,
    sessionCache: new Map(), sql, clock: () => 1000, noteWebActivity() {}, closeSession() {}});
  const counted = name => db(name, {});
  const context = vm.createContext({
    ...readModel, ...observation, ...chatContract, URLSearchParams, Date, Buffer, console, structuredClone,
    randomUUID, HttpError, SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
    pushReadModel: model, webAuthSession: auth, stateSseBroker: {relay, byCharacter},
    combatSseBroker: {publish() {}}, discordAccountAuth: {requiresAccessCheck: false, view: counted('discord')},
    googleAccountAuth: {view: counted('google')},
    publicWorldHealth: db('world', {online: true, onlinePlayers: 1}),
    queryOnboardingProgress: db('onboarding', id => ({step: 1, characterId: id})),
    queryEdenProgress: db('eden', {milestones: []}),
    readQuestRuntimeForAccount: db('quest', account => ({revision: 1, characterId: account.characterId})),
    readEdenCourseARollout: db('rollout', {allowed: true}),
    readCharacterResetCooldowns: db('reset', {serverNow: 1, stat: {availableAt: 21, remainingSeconds: 20}}),
    readAgentStateRow: db('agent', id => ({charId: id, accountId: id, controlOwner: 'SERVER_AGENT',
      ownershipState: 'SERVER_AGENT', revision: 3, ...(agentEnabled ? {agentEnabled: true} : {})})),
    readPersistentAgentLiveStatusView: db('live', {fresh: true, resident: true}),
    advanceQuestPageRuntime: async () => {},
    enforceSocialRateLimit() {}, sql: async () => '',
    queueOwnershipCommand: async (_account, charId, command) => {queued.push(charId); return {commandId: command.commandId, status: 'QUEUED'};},
    // /api/state stubs (same set as the Q1 handler test).
    queryCharacter: db('character', {charId: 7}), queryEquipment: db('equipment', []), queryInventory: db('inventory', []),
    readPersistentAgentLiveStatusRow: async () => null,
    instanceId: () => 'fixture', validWebViewerId: () => true, updateWebPresence: async () => ({}),
    refreshLogProjection: async () => ({running: false, projection: {lines: [], cursor: 0}}),
    currentCharacterLiveSnapshot: async account => model.snapshot(account),
    readSupplyCycle: async () => ({}), readGrindTarget: async () => ({}),
    withStatDomainSnapshot: (_id, value) => value, tracedCharacterProjection: async (_key, load) => load(),
    logProjectionSummary: () => ({}), mergeLiveInventory: (_db, derived) => derived?.inventory ?? [], liveEquipment: () => [],
    combatStreamState: async () => ({}), combatSseRollout: {state: async () => ({eligible: true})},
    combatSseStateForAccount: db('combat', {eligible: false}),
    gateCombatSseForServerAgent: (base, controlled) => ({...base, eligible: !controlled}),
    json: (_response, status, body) => ({status, body}),
    domainRevisionTracker: {observe: () => ({})}, statDomainState: () => null,
    applyLiveStatusToCharacter: async (_account, character) => ({character, liveStatus: null}),
    buildEdenCourseAQuestJournal: () => ({}), allowedFirstJobIds: new Set(), localizedItemName: () => '',
    logProjectionMaximumDelta: 100, logProjectionInitialLines: 20, coalesceCombatEvents: () => [],
    coalesceCombatEventLines: () => [], readNativeCombatLog: async () => ({events: [], lines: []}),
    readPlayerGameplayCommands: async () => ({events: []}), playerGameplayLiveStatus,
    // /api/session and /api/social stubs.
    isAdminSurfaceHost: () => false, supportRequestContext: null, supportContextView: () => null,
    accountCharacterReleaseUsed: db('release', false), accountHasPassword: db('password', true),
    characterAutonomyEligibility: () => ({}), publicObservationPolicy: () => ({}),
    webExperienceTelemetry: {publicConfig: () => ({})},
    readSocialFeed: async () => ({cursor: '0', reset: false, events: [], systemText: {}}),
    withEmotionFeed: () => null, readPublicChatFeed: async () => ({}), decodeHexText: () => '',
    emotionCapability: capability => ({outbound: capability.outbound}),
    voiceMessages: {outbound: capability => ({outbound: capability.outbound}), config: {}},
  });
  vm.runInContext(slice('function observationInterestFromInput(', 'async function applyWebPresenceUpdate('), context);
  vm.runInContext(slice('function optionalNumber(', '// Counters carried by the Native frame'), context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', '\n// Native SERVER_AGENT combat terminal source'), context);
  vm.runInContext(slice('function pushedControllerStatus(', 'async function currentCharacterLiveSnapshot('), context);
  vm.runInContext(slice('const connectionObservationCache =', '// Inbound reads Native-confirmed receipts'), context);
  vm.runInContext(slice('stateSseBroker.relay?.onEvent((event) => {', '// PA_RESULT_V2'), context);
  const connect = vm.runInContext(slice('async function sessionAccount(request, connect = false)', '// C6:') + '; sessionAccount', context);
  const route = (start, end) => {
    const body = slice(start, end);
    return async (account, path, method = 'GET') => {
      Object.assign(context, {account, url: new URL(path, 'http://fixture'), request: {method}, response: {}});
      return vm.runInContext(`(async () => {${body}})()`, context);
    };
  };
  transport.up(true);
  return {calls, holds, byCharacter, queued, relay, transport, model, context,
    domain: () => calls.filter(name => name !== 'session'),
    cache: name => vm.runInContext(name, context),
    connect: id => connect({token: String(id)}, true),
    session: route("    if (url.pathname === '/api/session') {", '    if (!account) return json(response, 401'),
    state: route("    if (url.pathname === '/api/state') {", "    if (url.pathname === '/api/rankings'"),
    reset: route("    if (url.pathname === '/api/status-reset-info'", "    if (url.pathname === '/api/character-reset'"),
    social: route("    if (url.pathname === '/api/social' && request.method === 'GET') {", "    if (url.pathname === '/api/social' && request.method === 'POST') {"),
    chat: (account, message = 'hi') => vm.runInContext('submitPublicChat', context)(account, {action: 'chat', message, commandId: randomUUID()}),
    // A viewer attaches the way the broker does: byCharacter first, then the relay channel and its full.
    attach(account, epoch = 'e1', fields = frame) {
      const cid = Number(account.characterId);
      if (!byCharacter.has(cid)) byCharacter.set(cid, new Set());
      byCharacter.get(cid).add(account);
      relay.subscribe(cid, 'fixture-' + cid);
      transport.emit(full(1, fields, epoch, cid));
    },
    // Broker close order: byCharacter first, then the relay ref (which emits released).
    detach(account) {
      const cid = Number(account.characterId), set = byCharacter.get(cid);
      set?.delete(account);
      if (!set?.size) byCharacter.delete(cid);
      relay.unsubscribe(cid);
    },
    hold(name) {
      let release;
      holds.set(name, {promise: new Promise(resolve => {release = resolve;})});
      return () => {holds.delete(name); release();};
    },
    close() {relay.stop();}};
}
const account = id => ({accountId: id, characterId: id, characterName: `hero${id}`, username: 'user'});
const settle = () => new Promise(resolve => setImmediate(resolve));

test('e3: state-stream / combat-stream / session entry run 0 cold-load SQL', async () => {
  const h = rig();
  try {
    // Three connect routes, each twice, for one character and for four characters.
    for (const id of [7, 7, 7, 8, 9, 10]) assert.equal((await h.connect(id)).characterId, id);
    assert.deepEqual(h.domain(), [], 'connect is the session check only: no world, quest, reset or chat SQL');
    assert.equal(h.calls.length, 6, 'one security validation per connect is retained');
  } finally {h.close();}
});

test('e3: session view=equipment is a connection attempt and reads only equipment', async () => {
  assert.equal(connectionAttemptPath(new URL('http://x/api/session?view=equipment'), 'GET'), true,
    'character select (every time) is protected like the login entry under DB_QUEUE_FULL');
  assert.equal(connectionAttemptPath(new URL('http://x/api/session'), 'GET'), false);
  const h = rig();
  try {
    const result = await h.session(account(7), '/api/session?view=equipment');
    assert.equal(result.status, 200);
    assert.equal(result.body.account.characterId, 7);
    assert.deepEqual(result.body.equipment, []);
    assert.deepEqual(h.domain(), ['equipment'], 'no discord, google or combat-stream reads for the paperdoll');
  } finally {h.close();}
});

test('e3: state entry/lean/non-quest full read only publicWorldHealth', async () => {
  const h = rig();
  try {
    const a = account(7);
    await h.connect(7);
    h.attach(a);
    for (const path of ['/api/state?view=entry', '/api/state?view=lean&interest=COMBAT_PAGE',
      '/api/state?view=full&interest=INVENTORY_PAGE', '/api/state?view=full&interest=OTHER_GAME_PAGE']) {
      const result = await h.state(a, path);
      assert.equal(result.status, 200, path);
      assert.equal(result.body.pushPending, undefined, `${path} is answered without any connect load`);
      assert.equal(result.body.world.online, true, path);
    }
    const none = await h.state({accountId: 3, username: 'user'}, '/api/state');
    assert.equal(none.body.needsCharacter, true);
    assert.equal(none.body.world.online, true);
    assert.ok(h.domain().length >= 5 && h.domain().every(name => ['world', 'combat'].includes(name)),
      `only the shared world health (and entry combat gate) is read: ${h.domain()}`);
  } finally {h.close();}
});

test('e3: chat with no connect load: GET /api/social outbound=true, POST chat 202', async () => {
  // No connect load at all; or the page's stream connected, then dropped (released) before the send.
  for (const [agentEnabled, dropped] of [[true, false], [true, true], [false, false]]) {
    const h = rig({agentEnabled});
    try {
      const a = account(7);
      if (dropped) {
        await h.connect(7);
        h.attach(a);
        h.detach(a);
      }
      h.attach(a);
      const social = await h.social(a, '/api/social');
      assert.equal(social.status, 200);
      if (!agentEnabled) {
        assert.equal(social.body.capabilities.publicText.outbound, false);
        await assert.rejects(h.chat(a), error => error.status === 409, 'no agentEnabled in the baseline must be 409');
        assert.deepEqual(h.queued, []);
        continue;
      }
      assert.equal(social.body.capabilities.publicText.outbound, true, 'capability comes from a loaded baseline');
      const firstUse = h.domain().filter(name => CHAT.includes(name)).length;
      assert.deepEqual(h.domain().filter(name => CHAT.includes(name)).slice(-2).sort(), ['agent', 'live'], 'first chat use reads 2');
      const sent = await h.chat(a);
      assert.equal(sent.status, 'QUEUED', 'POST /api/social answers 202 with the queued command');
      assert.deepEqual(h.queued, [7]);
      await Promise.all([h.social(a, '/api/social'), h.chat(a), h.chat(a)]);
      assert.equal(h.domain().filter(name => CHAT.includes(name)).length, firstUse, 'later chat uses read 0');
    } finally {h.close();}
  }
});

test('e3: concurrent quest reads share one load', async () => {
  const h = rig();
  try {
    const a = account(7), b = {...account(7)};
    h.attach(a);
    const release = h.hold('quest');
    const pending = [h.state(a, '/api/state?view=full&interest=QUEST_PAGE'), h.state(b, '/api/state?view=full&interest=QUEST_PAGE')];
    await settle();
    release();
    const results = await Promise.all(pending);
    for (const result of results) {
      assert.equal(result.status, 200);
      assert.equal(result.body.pushPending, undefined);
      assert.equal(result.body.questRuntime.characterId, 7);
    }
    assert.deepEqual(h.domain().filter(name => QUEST.includes(name)).sort(), [...QUEST].sort(), 'one quest bundle load');
    await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(h.domain().filter(name => QUEST.includes(name)).length, 4, 'the next quest page reads 0');
    assert.equal((await h.reset(a, '/api/status-reset-info')).body.stat.remainingSeconds, 20);
    assert.equal((await h.reset(a, '/api/status-reset-info')).body.stat.remainingSeconds, 20);
    assert.equal(h.domain().filter(name => name === 'reset').length, 1, 'reset info reads 1 then 0');
  } finally {h.close();}
});

test('e3: released with another holder keeps entry; without holder deletes', async () => {
  const h = rig();
  try {
    const a = account(7), newer = {...account(7)};
    h.attach(a);
    await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    await h.social(a, '/api/social');
    const loaded = h.domain().length;
    assert.deepEqual(h.domain().filter(name => QUEST.includes(name) || CHAT.includes(name)).sort(), [...QUEST, ...CHAT].sort());
    // A newer viewer is already in the broker when the old relay ref is released.
    h.byCharacter.get(7).add(newer);
    h.relay.unsubscribe(7);
    assert.equal((await h.cache('connectionObservationCache').read(a)).questRuntime.characterId, 7);
    await h.cache('connectionChatCache').read(a);
    assert.equal(h.domain().length, loaded, 'a held character keeps its bundles across the release');
    // The last viewer leaves: nobody holds the character when it is released.
    h.byCharacter.delete(7);
    h.relay.subscribe(7, 'last');
    h.relay.unsubscribe(7);
    assert.equal((await h.cache('connectionObservationCache').read(a)).questRuntime.characterId, 7);
    await h.cache('connectionChatCache').read(a);
    assert.deepEqual(h.domain().slice(loaded).sort(), [...QUEST, ...CHAT].sort(),
      'the unheld release dropped both bundles; the next use reloads once');
  } finally {h.close();}
});

test('e3: entry loaded under undefined epoch is invalidated by any full', async () => {
  const h = rig();
  try {
    const a = account(7);
    // Chat is used before the first Native full: the mirror is null, the epoch unknown.
    assert.equal((await h.social(a, '/api/social')).status, 200);
    assert.equal(h.domain().filter(name => CHAT.includes(name)).length, 2);
    h.attach(a, 'e1');
    await h.social(a, '/api/social');
    assert.equal(h.domain().filter(name => CHAT.includes(name)).length, 4, 'any full voids an undefined-epoch entry');
    h.transport.emit(full(2, frame, 'e1', 7));
    await h.social(a, '/api/social');
    assert.equal(h.domain().filter(name => CHAT.includes(name)).length, 4, 'a same-epoch full keeps a known-epoch entry');
    h.transport.emit(full(1, frame, 'e2', 7));
    await h.social(a, '/api/social');
    assert.equal(h.domain().filter(name => CHAT.includes(name)).length, 6, 'a new epoch voids it');
  } finally {h.close();}
});

test('e3: load spanning an epoch change is discarded and re-read once, then pending shape', async () => {
  const h = rig();
  try {
    const a = account(7), quests = () => h.domain().filter(name => name === 'quest').length;
    h.attach(a, 'e1');
    let release = h.hold('quest');
    const first = h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    await settle();
    h.transport.emit(full(1, frame, 'e2', 7));
    release();
    const result = await first;
    assert.equal(quests(), 2, 'the old-epoch result is discarded and read once more');
    assert.equal(result.body.pushPending, undefined, 'the re-read under one epoch is answered');
    assert.equal(result.body.questRuntime.revision, 1);
    h.transport.emit(full(1, frame, 'e3', 7));
    // Both reads straddle a full: the answer is the loading shape, not an endless loop.
    release = h.hold('quest');
    const second = h.state({...a}, '/api/state?view=full&interest=QUEST_PAGE');
    await settle();
    h.transport.emit(full(1, frame, 'e4', 7));
    release();
    release = h.hold('quest');
    await settle();
    h.transport.emit(full(1, frame, 'e5', 7));
    release();
    const pending = await second;
    assert.equal(quests(), 4);
    assert.equal(pending.body.pushPending, true, 'two inconsistent reads answer the loading shape');
    const fresh = await h.state(a, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(fresh.body.pushPending, undefined, 'a later read starts over');
    assert.equal(quests(), 5);
  } finally {h.close();}
});

test('e3: one waiter disconnect does not fail the shared load', async () => {
  let finish, loads = 0;
  const live = {epoch: 'e1', f: {}};
  const cache = readModel.createConnectionObservationCache({load: () => {
    // Only the first load is parked; a wrongly repeated load answers at once (and is counted).
    if (++loads > 1) return Promise.resolve({questRuntime: {revision: 6}});
    return new Promise(r => {finish = r;});
  },
    state: () => null, mirror: () => live, held: () => true});
  const a = {accountId: 1, characterId: 7}, gone = new AbortController();
  const leaving = cache.read(a, {signal: gone.signal}), staying = cache.read({...a});
  await settle();
  gone.abort();
  await assert.rejects(leaving, error => error.name === 'AbortError');
  finish({questRuntime: {revision: 5}});
  assert.equal((await staying).questRuntime.revision, 5, 'the remaining reader gets the shared result');
  assert.equal((await cache.read({...a})).questRuntime.revision, 5, 'and it is kept for the next read');
  assert.equal(loads, 1);
});

test('e3: idle sweep and 32 MB cap', async () => {
  let at = 0, loads = 0;
  const held = new Set(), live = {epoch: 'e1', f: {}};
  const cache = readModel.createConnectionObservationCache({load: async account => {loads++; return account.big
    ? {questRuntime: {blob: 'x'.repeat(12 * 1024 * 1024)}} : {questRuntime: {revision: account.characterId}};},
    state: () => null, mirror: () => live, held: id => held.has(id), now: () => at});
  const a = id => ({accountId: id, characterId: id});
  held.add(2);
  await cache.read(a(1)); await cache.read(a(2)); await cache.read(a(3));
  at = 60_001;
  await cache.read(a(3));
  await cache.read(a(4));
  assert.equal(loads, 4);
  await cache.read(a(2));
  assert.equal(loads, 4, 'a held entry is never idle-swept');
  await cache.read(a(1));
  assert.equal(loads, 5, 'an unheld entry idle for 60 s was swept when a new entry was added');
  await cache.read(a(3));
  assert.equal(loads, 5, 'recently used entries stay');
  for (const id of [11, 12, 13]) await cache.read({...a(id), big: true});
  assert.equal(loads, 8);
  await cache.read({...a(12), big: true}); await cache.read({...a(13), big: true});
  assert.equal(loads, 8);
  await cache.read({...a(11), big: true});
  assert.equal(loads, 9, 'over 32 MB the oldest entry was dropped');
});

test('e3: null account / no character loads nothing', async () => {
  const h = rig();
  try {
    for (const name of ['connectionObservationCache', 'connectionChatCache']) {
      await h.cache(name).read(null).catch(() => null);
      await h.cache(name).read({accountId: 3}).catch(() => null);
    }
    assert.deepEqual(h.domain(), []);
    const none = await h.state({accountId: 3, username: 'user'}, '/api/state');
    assert.equal(none.body.needsCharacter, true);
    assert.deepEqual(none.body.world, {online: true, onlinePlayers: 1});
    assert.equal((await h.social({accountId: 3}, '/api/social')).status, 409);
    assert.equal((await h.reset({accountId: 3}, '/api/status-reset-info')).status, 409);
    assert.deepEqual(h.domain(), ['world'], 'only the shared world health');
  } finally {h.close();}
});
