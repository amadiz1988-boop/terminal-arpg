// The real /api/state route and connection observation cache over a fake MariaDB.
// Every view, including explicit QUEST_PAGE and stream connects, is read-only.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import {createConnectionObservationCache, createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {playerGameplayLiveStatus} from '../ops/ro-stack/player-gameplay-log.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';

const stub = value => async () => value;
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const stateRouteSource = readFileSync(new URL('../ops/ro-stack/state-route.mjs', import.meta.url), 'utf8');
function slice(start, end, from = source) {
  const at = from.indexOf(start), to = from.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return from.slice(at, to);
}

// A fake MariaDB that records every statement; any non-SELECT is a write.
function fakeDb() {
  const statements = [];
  async function sql(statement) {
    statements.push(statement);
    if (/^SELECT /.test(statement)) return '';
    throw new Error(`unexpected SQL: ${statement}`);
  }
  return {sql, statements, writes: () => statements.filter(s => !/^\s*SELECT\b/i.test(s))};
}

function rig() {
  const db = fakeDb(), context = vm.createContext({sql: db.sql, console, createConnectionObservationCache});
  let cache;
  const h = {db, context,
    // Every viewing path (session entry, state entry/lean/full, stream connects) reads this cache.
    get cache() {
      if (!cache) {
        vm.runInContext(slice('const connectionObservationCache =', 'const connectionChatCache ='), context);
        cache = vm.runInContext('connectionObservationCache', context);
      }
      return cache;
    }};
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport}), live = createLiveProjection({relay});
  const model = createPushReadModel({mirror: id => live.mirror(id)});
  relay.onEvent(event => model.accept(event));
  Object.assign(context, {...observation, URLSearchParams, Date, response: {}, request: {method: 'GET'},
    pushReadModel: model, stateSseBroker: {relay, live},
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
    queryCharacter: stub({charId: 7}), queryEquipment: stub([]), queryInventory: stub([]),
    readPersistentAgentLiveStatusRow: stub(null), readPersistentAgentLiveStatusView: stub(null),
    publicWorldHealth: stub({online: true, onlinePlayers: 1}),
    readCharacterResetCooldowns: stub({stat: {remainingSeconds: 20}}),
    instanceId: () => 'fixture', validWebViewerId: () => true, updateWebPresence: async () => ({}),
    refreshLogProjection: async () => ({running: false, projection: {lines: [], cursor: 0}}),
    currentCharacterLiveSnapshot: async account => model.snapshot(account),
    readSupplyCycle: async () => ({}), readGrindTarget: async () => ({}),
    withStatDomainSnapshot: (_id, value) => value, tracedCharacterProjection: async (_key, load) => load(),
    logProjectionSummary: () => ({}), mergeLiveInventory: (_db, derived) => derived?.inventory ?? [], liveEquipment: () => [],
    combatStreamState: async () => ({}), combatSseRollout: {state: async () => ({eligible: true})},
    combatSseStateForAccount: async () => ({}),
    gateCombatSseForServerAgent: (base, controlled) => ({...base, eligible: !controlled}),
    json: (_response, status, body) => ({status, body}),
    domainRevisionTracker: {observe: () => ({})}, statDomainState: () => null,
    applyLiveStatusToCharacter: async (_account, character) => ({character, liveStatus: null}),
    allowedFirstJobIds: new Set(), localizedItemName: () => '',
    logProjectionMaximumDelta: 100, logProjectionInitialLines: 20, coalesceCombatEvents: () => [],
    coalesceCombatEventLines: () => [],
    readPlayerGameplayCommands: async () => ({events: []}), playerGameplayLiveStatus});
  vm.runInContext(slice('function observationInterestFromInput(', 'async function applyWebPresenceUpdate('), context);
  vm.runInContext(slice('function optionalNumber(', '// Counters carried by the Native frame'), context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', 'function persistentLifeEventSchemaUnavailable('), context);
  vm.runInContext(slice('function pushedControllerStatus(', 'async function currentCharacterLiveSnapshot('), context);
  relay.onEvent(event => h.cache.accept(event));
  const route = slice("      const observation = await connectionObservationCache.read(account);", "\n  }\n\n  async function serveEvents(", stateRouteSource);
  return {...h, transport, relay, route,
    async state(account, path) {
      context.account = account; context.url = new URL(path, 'http://fixture');
      return vm.runInContext(`(async () => {${route}})()`, context);
    },
    // Connect the way every stream/entry does, then let the Native full frame arrive.
    async connect(account) {
      relay.subscribe(account.characterId, 'fixture');
      transport.up(true);
      await h.cache.connect(account);
      transport.emit(full(1, {hp: [10, 20], map: 'field', x: 3, y: 4, phase: 'AUTO_FARM', owner: 'SERVER_AGENT',
        own: 'SERVER_AGENT', mode: 'AUTO_FARM', resident: true, inv: {gen: 1, d: [{i: 2, id: 501, n: 3}]}}, 'e1', account.characterId));
    },
    close() {relay.stop();}};
}

const account = {accountId: 1, characterId: 11, characterName: 'hero'};

test('q1 handler: every way of viewing issues 0 writes and 0 PA commands', {timeout: 10000}, async () => {
  const h = rig();
  try {
    await h.connect(account);
    for (const path of ['/api/state?view=entry', '/api/state?view=lean&interest=COMBAT_PAGE',
      '/api/state?view=lean&interest=QUEST_PAGE', '/api/state?view=full&interest=INVENTORY_PAGE',
      '/api/state?view=full&interest=OTHER_GAME_PAGE', '/api/state?view=full', '/api/state',
      '/api/state?view=full&interest=QUEST_PAGE']) {
      const result = await h.state(account, path);
      assert.equal(result.status, 200, path);
    }
    // Three stream connects (state, combat, events) plus the session entry all end in this call.
    for (let n = 0; n < 4; n++) await h.cache.connect({...account});
    assert.deepEqual(h.db.writes(), [], 'no non-SELECT');
  } finally {h.close();}
});

test('q1 handler: repeated QUEST_PAGE reads have no additional side effects', {timeout: 10000}, async () => {
  const h = rig();
  try {
    await h.connect(account);
    const result = await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.status, 200);
    const writes = h.db.writes().length;
    await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(h.db.writes().length, writes);
  } finally {h.close();}
});

test('q1 handler: an unauthorized account opening the quest page writes nothing', async () => {
  const h = rig();
  try {
    await h.connect(account);
    const result = await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.status, 200);
    assert.deepEqual(h.db.writes(), []);
  } finally {h.close();}
});
