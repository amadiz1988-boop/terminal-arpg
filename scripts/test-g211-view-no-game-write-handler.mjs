// The real /api/state route over the real quest reads and a fake MariaDB.
// Every view, including explicit QUEST_PAGE and stream connects, is read-only.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {playerGameplayLiveStatus} from '../ops/ro-stack/player-gameplay-log.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';
import {rig as questRig, slice, source} from './g211-quest-view-fixtures.mjs';

const stub = value => async () => value;

function rig(options) {
  const h = questRig(options), {context} = h;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport}), live = createLiveProjection({relay});
  const model = createPushReadModel({mirror: id => live.mirror(id)});
  relay.onEvent(event => model.accept(event));
  Object.assign(context, {...observation, URLSearchParams, Date, response: {}, request: {method: 'GET'},
    pushReadModel: model, stateSseBroker: {relay, live},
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
    coalesceCombatEventLines: () => [],
    readPlayerGameplayCommands: async () => ({events: []}), playerGameplayLiveStatus});
  vm.runInContext(slice('function observationInterestFromInput(', 'async function applyWebPresenceUpdate('), context);
  vm.runInContext(slice('function optionalNumber(', '// Counters carried by the Native frame'), context);
  vm.runInContext(slice('function characterIsServerAgentControlled(', 'function persistentLifeEventSchemaUnavailable('), context);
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

test('p2 quest mutations: viewing side effects and projection mutation are killed in memory', {timeout: 120000}, () => {
  const routeAnchor = '      const questRevision = String(';
  const identity = '{charId: Number(account.characterId), accountId: Number(account.accountId)}';
  const savedAnchor = '    const questRuntime = service.publicState({ ...state, authority });';
  const mutants = [
    ['route-reconcile', routeAnchor, `      await registeredJobQuestService('ASSASSIN').reconcile(${identity});\n${routeAnchor}`, 'viewing never saves'],
    ['route-save', routeAnchor, `      await questRuntimeService.loadContext(${identity});\n${routeAnchor}`, 'viewing never saves'],
    ['route-dispatch', routeAnchor, `      await registeredJobQuestService('ASSASSIN').bridge.dispatch({charId: Number(account.characterId)});\n${routeAnchor}`, 'viewing never dispatches'],
    ['route-mutate-projection', routeAnchor, `      observation.questRuntime.revision++;\n${routeAnchor}`, 'response is the read-only projection'],
    ['read-reconcile', savedAnchor,
      '    const questRuntime = await service.reconcile(identity);', 'viewing never saves'],
    ['read-unsaved-next', savedAnchor, '    const { questRuntime } = await service.project(identity);',
      'the response shows the saved revision', 'test-g211-view-no-game-write.mjs', '^r3 quest: Knight'],
  ];
  const childEnv = {...process.env};
  delete childEnv.NODE_TEST_CONTEXT;
  for (const [name, from, to, failure, testFile, pattern, targetFile] of mutants) {
    const target = fileURLToPath(new URL(targetFile ?? '../ops/ro-stack/dashboard.mjs', import.meta.url));
    const original = targetFile ? readFileSync(target, 'utf8') : source;
    ensureFreeMemory(4 * 1024 ** 3);
    assert.equal(original.split(from).length, 2, `${name}: unique mutation anchor`);
    // Dashboard is evaluated as VM slices, so intercept its source read as well as module loads.
    const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports, registerHooks} from 'node:module'; import {fileURLToPath} from 'node:url';
      const target=${JSON.stringify(target.replaceAll('\\', '/').toLowerCase())}, from=${JSON.stringify(from)}, to=${JSON.stringify(to)};
      const matches=p=>String(p instanceof URL?fileURLToPath(p):p).replaceAll('\\\\','/').toLowerCase()===target;
      const change=s=>{if(s.split(from).length!==2)throw Error('mutation anchor drift');return s.replace(from,to);};
      const read=fs.readFileSync;fs.readFileSync=function(p,...args){const s=read.call(this,p,...args);return matches(p)&&typeof s==='string'?change(s):s;};syncBuiltinESMExports();
      registerHooks({load(url,context,next){const r=next(url,context);return url.startsWith('file:')&&matches(new URL(url))?{...r,source:change(typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8'))}:r;}});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024',
      '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', '--test-timeout=15000', '--test-name-pattern=' + (pattern ?? '^p2 quest: authorized QUEST_PAGE'),
      fileURLToPath(testFile ? new URL(testFile, import.meta.url) : import.meta.url)], {encoding: 'utf8', timeout: 25000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env: childEnv});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    if (process.env.G211_P2_QUEST_MUTATION_LOG_DIR)
      writeFileSync(`${process.env.G211_P2_QUEST_MUTATION_LOG_DIR}/p2-quest-mutation-${name}.log`, output);
    assert.equal(child.error, undefined, `${name}: timeout/error is not a kill`);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError:|mutation anchor drift|testTimeoutFailure|cancelledByParent/,
      `${name}: invalid mutant, fixture failure or timeout`);
    assert.equal(child.status, 1, `${name}: mutant survived\n${output}`);
    assert.match(output, /AssertionError/);
    assert.ok(output.includes(failure), `${name}: expected public behavior assertion\n${output}`);
    console.log(`KILLED ${name}: ${failure}`);
  }
  console.log(`quest mutations=${mutants.length} killed=${mutants.length} survived=0`);
});

const account = {accountId: 1, characterId: 11, characterName: 'hero'};

test('p2 quest: authorized QUEST_PAGE is read-only even when reconciliation would save or dispatch', {timeout: 10000}, async () => {
  for (const scenario of ['new route', 'changed route', 'unleased route', 'settled route']) {
    const h = rig({steps: {11: scenario === 'changed route' ? 2 : 1}, testAccounts: [1]});
    try {
      if (scenario === 'changed route') await h.seed(11, 1);
      if (scenario === 'unleased route') await h.seedUnleased(11, 1);
      if (scenario === 'settled route') await h.seed(11, 1, {settled: true});
      const storedBefore = structuredClone([...h.db.rows]);
      const dispatchedBefore = [...h.dispatched];
      let reconciles = 0;
      const reconcile = h.service.reconcile.bind(h.service);
      h.service.reconcile = (...args) => {reconciles++; return reconcile(...args);};
      await h.connect(account);
      const projected = structuredClone((await h.view(account)).questRuntime);
      for (let n = 0; n < 2; n++) {
        const result = await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
        assert.equal(result.status, 200, scenario);
        assert.deepEqual(h.db.writes(), [], `${scenario}: viewing never saves`);
        assert.deepEqual(h.dispatched, dispatchedBefore, `${scenario}: viewing never dispatches`);
        assert.equal(reconciles, 0, `${scenario}: viewing never reconciles`);
        assert.deepEqual([...h.db.rows], storedBefore, `${scenario}: stored state is unchanged`);
        assert.deepEqual(structuredClone(result.body.questRuntime), projected, `${scenario}: response is the read-only projection`);
      }
    } finally {h.close();}
  }
});

test('q1 handler: every way of viewing issues 0 writes and 0 PA commands', {timeout: 10000}, async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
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
    assert.deepEqual(h.dispatched, [], 'no PA command');
  } finally {h.close();}
});

test('q1 handler: repeated QUEST_PAGE reads have no additional side effects', {timeout: 10000}, async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  try {
    await h.connect(account);
    const result = await h.state(account, '/api/state?view=full&interest=QUEST_PAGE');
    assert.equal(result.status, 200);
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
