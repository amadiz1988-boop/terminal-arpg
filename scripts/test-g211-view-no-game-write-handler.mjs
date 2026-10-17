// G8L-211 Q1: the real /api/state route over the real quest read/advance functions and a fake
// MariaDB. Only an explicit view=full&interest=QUEST_PAGE may advance; every other way of
// viewing (entry, lean, other pages, no interest, stream connects) writes and dispatches nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {playerGameplayLiveStatus} from '../ops/ro-stack/player-gameplay-log.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';
import {rig as questRig, slice} from './g211-quest-view-fixtures.mjs';

const stub = value => async () => value;

function rig(options) {
  const h = questRig(options), {context} = h;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const model = createPushReadModel({mirror: id => relay.mirror(id)});
  relay.onEvent(event => model.accept(event));
  Object.assign(context, {...observation, URLSearchParams, Date, response: {}, request: {method: 'GET'},
    pushReadModel: model, stateSseBroker: {relay},
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
    queryCharacter: stub({charId: 7}), queryEquipment: stub([]), queryInventory: stub([]),
    readPersistentAgentLiveStatusRow: stub(null), readPersistentAgentLiveStatusView: stub(null),
    publicWorldHealth: stub({online: true, onlinePlayers: 1}), queryOnboardingProgress: stub({step: 1}),
    queryEdenProgress: stub({milestones: []}), readEdenCourseARollout: stub({allowed: true}),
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
    buildEdenCourseAQuestJournal: () => ({}), allowedFirstJobIds: new Set(), localizedItemName: () => '',
    logProjectionMaximumDelta: 100, logProjectionInitialLines: 20, coalesceCombatEvents: () => [],
    coalesceCombatEventLines: () => [], readNativeCombatLog: async () => ({events: [], lines: []}),
    readPlayerGameplayCommands: async () => ({events: []}), playerGameplayLiveStatus});
  vm.runInContext(slice('function observationInterestFromInput(', 'async function applyWebPresenceUpdate('), context);
  vm.runInContext(slice('function optionalNumber(', '// Counters carried by the Native frame'), context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', '\n// Native SERVER_AGENT combat terminal source'), context);
  vm.runInContext(slice('function pushedControllerStatus(', 'async function currentCharacterLiveSnapshot('), context);
  relay.onEvent(event => h.cache.accept(event));
  const route = slice("    if (url.pathname === '/api/state') {", "    if (url.pathname === '/api/rankings'");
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

test('q1 handler: no way of viewing but the quest page advances (0 calls, 0 writes, 0 PA commands)', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  try {
    await h.connect(account);
    for (const path of ['/api/state?view=entry', '/api/state?view=lean&interest=COMBAT_PAGE',
      '/api/state?view=lean&interest=QUEST_PAGE', '/api/state?view=full&interest=INVENTORY_PAGE',
      '/api/state?view=full&interest=OTHER_GAME_PAGE', '/api/state?view=full', '/api/state']) {
      const result = await h.state(account, path);
      assert.equal(result.status, 200, path);
    }
    // Three stream connects (state, combat, events) plus the session entry all end in this call.
    for (let n = 0; n < 4; n++) await h.cache.connect({...account});
    assert.deepEqual(h.advanceCalls, [], 'the quest-page step is not called');
    assert.deepEqual(h.db.writes(), [], 'no non-SELECT');
    assert.deepEqual(h.dispatched, [], 'no PA command');
  } finally {h.close();}
});

test('q1 handler: only view=full&interest=QUEST_PAGE advances, once, before the response', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  try {
    await h.connect(account);
    const result = await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.status, 200);
    assert.deepEqual(h.advanceCalls, [11], 'exactly one call');
    assert.deepEqual(h.dispatched, [11]);
    const shown = result.body.questRuntime;
    assert.ok(shown.agentLease, 'the response itself carries the advanced state');
    // The client presses the quest button with the revision of this very response (no extra read).
    const acted = await h.service.act({charId: 11, accountId: 1}, {action: 'NEXT', expectedRevision: shown.revision});
    assert.ok(acted.questRuntime.revision > shown.revision, 'not STALE_REVISION (HTTP 409)');
    // A second quest page has nothing left to advance.
    const writes = h.db.writes().length, dispatches = h.dispatched.length;
    await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(h.db.writes().length, writes);
    assert.equal(h.dispatched.length, dispatches, 'nothing more is dispatched');
  } finally {h.close();}
});

test('q1 handler: an unauthorized account opening the quest page writes nothing', async () => {
  const h = rig({steps: {11: 1}, testAccounts: []});
  try {
    await h.connect(account);
    const result = await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.status, 200);
    assert.deepEqual(h.db.writes(), []);
    assert.deepEqual(h.dispatched, []);
    assert.equal(result.body.questRuntime.revision, 0);
  } finally {h.close();}
});
