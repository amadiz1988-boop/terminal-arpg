// G8L-211 W-COMBAT-0DB WC-1: combat rows are push-only (Native ring -> relay -> /api/state-stream).
// The actual /api/events route over a recording SQL double: the legacy COMBAT_PAGE branch must not
// read persistent_agent_combat_event, and the read path is gone from dashboard.mjs and
// player-gameplay-log.mjs. No runtime, sockets or DB.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import * as gameplay from '../ops/ro-stack/player-gameplay-log.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const dashboard = read('ops/ro-stack/dashboard.mjs');
const slice = (start, end) => {
  const a = dashboard.indexOf(start), b = dashboard.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return dashboard.slice(a, b);
};

function rig(viewers) {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const model = createPushReadModel({mirror: id => relay.mirror(id)}); relay.onEvent(e => model.accept(e));
  const accounts = Array.from({length: viewers}, (_, i) => ({accountId: i + 1, characterId: i + 7, characterName: 'hero'}));
  for (const account of accounts) relay.subscribe(account.characterId, 'fixture-' + account.characterId);
  transport.up(true);
  const statements = [];
  const context = {...observation, ...gameplay, URLSearchParams, Date, response: {}, request: {method: 'GET'},
    observationInterestFromInput: value => value, pushReadModel: model, stateSseBroker: {relay},
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000,
    // Owner checks echo the character id, so a combat table read (if any) would really be issued.
    sql: async statement => {statements.push(statement); return statement.match(/char_id=(\d+)/)?.[1] ?? '';},
    instanceId: () => 'fixture', validWebViewerId: () => true, updateWebPresence: async () => ({}),
    refreshLogProjection: async () => ({running: false, projection: {lines: [], cursor: 0}}),
    currentCharacterLiveSnapshot: async account => model.snapshot(account),
    withStatDomainSnapshot: (_id, value) => value, tracedCharacterProjection: async (_key, load) => load(),
    json: (_response, status, body) => ({status, body}),
    resolveMonsterDisplayName: () => '波利', localizedItemName: () => '道具',
    logProjectionMaximumDelta: 100, logProjectionInitialLines: 20,
    coalesceCombatEvents: () => [], coalesceCombatEventLines: () => []};
  vm.createContext(context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', '// Farm Statistics PA projection source'), context);
  vm.runInContext(slice('function pushedControllerStatus(', 'async function currentCharacterLiveSnapshot('), context);
  const route = slice("    if (url.pathname === '/api/events')", "    if (url.pathname === '/api/social'");
  return {accounts, transport, relay, statements,
    async events(account, path) {
      context.account = account; context.url = new URL(path, 'http://fixture');
      return vm.runInContext(`(async () => {${route}})()`, context);
    },
    full(account) {transport.emit(full(1, {hp: [10, 20], map: 'field', x: 3, y: 4, phase: 'AUTO_FARM',
      owner: 'SERVER_AGENT', own: 'SERVER_AGENT', mode: 'AUTO_FARM', resident: true}, 'e1', account.characterId));},
    close() {relay.stop();}};
}

test('WC-1 SERVER_AGENT COMBAT_PAGE reads 0 combat-table SQL and answers COMBAT_PUSH_ONLY', async () => {
  const h = rig(50);
  try {
    for (const a of h.accounts) h.full(a);
    const results = [];
    for (const a of h.accounts) for (const path of ['/api/events?interest=COMBAT_PAGE&viewer=fixture',
      '/api/events?interest=COMBAT_PAGE&viewer=fixture&cursor=combat:v1:42']) results.push(await h.events(a, path));
    const combat = h.statements.filter(q => /persistent_agent_combat_event/.test(q));
    assert.equal(combat.length, 0, `${combat.length} combat-table statements for ${results.length} requests: ${combat[0]}`);
    for (const result of results) {
      assert.equal(result.status, 200);
      assert.deepEqual({...result.body.combatOutlet}, {available: false, reason: 'COMBAT_PUSH_ONLY'});
      assert.deepEqual([...result.body.combatEvents], []);
      assert.deepEqual([...result.body.lines], []);
      assert.ok(result.body.gameplayLog, 'confirmed command receipts are unchanged');
    }
    // Only the user-opened legacy page's command receipt read remains: 1 statement per request.
    assert.equal(h.statements.length, h.accounts.length * 2);
    assert.ok(h.statements.every(q => /FROM persistent_agent_command c/.test(q)));
  } finally {h.close();}
});

test('WC-1 the combat-table read path is deleted, not just bypassed', () => {
  assert.doesNotMatch(dashboard, /readNativeCombatLog|nativeCombatEventLineForRow|readPlayerCombatEvents|persistent_agent_combat_event/);
  assert.doesNotMatch(read('ops/ro-stack/player-gameplay-log.mjs'), /persistent_agent_combat_event/);
  assert.equal('readPlayerCombatEvents' in gameplay, false);
  // The combat:v1: HTTP cursor only served the table read.
  assert.equal('decodePlayerCombatCursor' in gameplay || 'encodePlayerCombatCursor' in gameplay, false);
  // The push path still projects through the shared re-export.
  assert.equal(typeof gameplay.projectPlayerCombatEvent, 'function');
});
