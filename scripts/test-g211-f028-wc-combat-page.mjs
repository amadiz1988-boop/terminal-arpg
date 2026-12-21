// COMBAT_PAGE must not read persistent_agent_combat_event.
// Combat facts arrive only on the Native push. This route stays for the live view.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {playerGameplayLiveStatus, readPlayerGameplayCommands} from '../ops/ro-stack/player-gameplay-log.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const stateRouteSource = readFileSync(new URL('../ops/ro-stack/state-route.mjs', import.meta.url), 'utf8');
const slice = (start, end, from = dashboard) => {
  const a = from.indexOf(start), b = from.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return from.slice(a, b);
};

function rig() {
  const statements = [];
  const sql = async query => {
    statements.push(String(query));
    // Ownership matches. A combat-table read is then visible in the statement log.
    return /FROM `char`/.test(query) && !/persistent_agent_combat_event/i.test(query)
      ? '150105' : '';
  };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({transport}), live = createLiveProjection({relay});
  const model = createPushReadModel({mirror: id => live.mirror(id)});
  relay.onEvent(event => model.accept(event));
  const account = {accountId: 2000163, characterId: 150105, username: 'hero', characterName: 'hero'};
  const context = {
    ...observation,
    URLSearchParams, Date, response: {}, request: {method: 'GET'},
    sql, account,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
    pushReadModel: model, stateSseBroker: {relay, live},
    instanceId: () => 'fixture', validWebViewerId: () => true, updateWebPresence: async () => ({}),
    refreshLogProjection: async () => ({running: false, projection: {lines: ['old combat line'], cursor: 4}}),
    currentCharacterLiveSnapshot: async subject => model.snapshot(subject),
    withStatDomainSnapshot: (_id, value) => value,
    tracedCharacterProjection: async (_key, load) => load(),
    logProjectionMaximumDelta: 100, logProjectionInitialLines: 20,
    json: (_response, status, body) => ({status, body}),
    readPlayerGameplayCommands, playerGameplayLiveStatus,
  };
  vm.createContext(context);
  vm.runInContext(slice('function observationInterestFromInput(', 'async function applyWebPresenceUpdate('), context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', 'function persistentLifeEventSchemaUnavailable('), context);
  vm.runInContext(slice('function pushedControllerStatus(', 'async function currentCharacterLiveSnapshot('), context);
  const events = slice("      const id = instanceId(account.accountId),\n        viewerId", "\n  }\n\n  return { serveState, serveEvents };", stateRouteSource);
  relay.subscribe(account.characterId, 'fixture');
  transport.up(true);
  return {
    statements, account, relay, transport,
    async events(path) {
      context.url = new URL(path, 'http://fixture');
      return vm.runInContext(`(async () => {${events}})()`, context);
    },
    close() {relay.stop();},
  };
}

test('COMBAT_PAGE returns an empty combat log and never reads the combat table', {timeout: 20000}, async () => {
  const h = rig();
  try {
    h.transport.emit(full(1, {
      hp: [10, 20], map: 'prt_fild05', x: 3, y: 4, phase: 'AUTO_FARM',
      owner: 'SERVER_AGENT', own: 'SERVER_AGENT', mode: 'AUTO_FARM', resident: true,
    }, 'e1', h.account.characterId));
    for (const path of [
      '/api/events?interest=COMBAT_PAGE&viewer=fixture01',
      '/api/events?interest=COMBAT_PAGE&viewer=fixture01&cursor=combat:v1:9',
    ]) {
      const before = h.statements.length;
      const result = await h.events(path);
      const combatSql = h.statements.slice(before).filter(query => /persistent_agent_combat_event/i.test(query));
      assert.deepEqual(combatSql, []);
      assert.equal(result.status, 200);
      assert.equal(JSON.stringify(result.body.lines), '[]');
      assert.equal(result.body.combatEvents, undefined);
      assert.equal(JSON.stringify(result.body.combatOutlet), '{"available":false,"reason":"COMBAT_PUSH_ONLY"}');
      assert.equal(result.body.interest, 'COMBAT_PAGE');
      assert.equal(result.body.cursor, undefined);
      assert.equal(result.body.reset, undefined);
      assert.ok(result.body.gameplayLog?.status, 'SERVER_AGENT branch did not run');
    }
  } finally {
    h.close();
  }
});

test('a non-combat interest still returns the live projection and does not read the combat table', {timeout: 20000}, async () => {
  const h = rig();
  try {
    h.transport.emit(full(1, {
      hp: [11, 20], map: 'g8l_hub', x: 19, y: 16, phase: 'IDLE',
      owner: 'SERVER_AGENT', own: 'SERVER_AGENT', mode: 'PERSISTENT_IDLE', resident: true,
    }, 'e1', h.account.characterId));
    const result = await h.events('/api/events?interest=IDLE_PAGE&viewer=fixture01');
    assert.equal(result.status, 200);
    assert.equal(result.body.interest, 'IDLE_PAGE');
    assert.equal(result.body.combatOutlet, undefined);
    assert.equal(result.body.live.map, 'g8l_hub');
    assert.equal(h.statements.some(query => /persistent_agent_combat_event/i.test(query)), false);
  } finally {
    h.close();
  }
});
