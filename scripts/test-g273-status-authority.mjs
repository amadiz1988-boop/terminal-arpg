// Offline /api/state route replay. SQL, world and session transports are doubles;
// the route, projections and player's AFK label are the production source.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import { createLiveStatusView } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

// Registry diagnostic mode: bounded, offline and hidden on Windows.
if (process.argv.includes('--json')) {
  const run = spawnSync(process.execPath,
    ['--test', '--test-timeout=120000', '--test-reporter=tap', fileURLToPath(import.meta.url)],
    { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 128 * 1024 });
  const passed = run.status === 0;
  const count = (name) => Number(new RegExp(`# ${name} (\\d+)`).exec(run.stdout ?? '')?.[1] ?? 0);
  console.log(JSON.stringify({ result: passed ? 'PASS' : 'FAIL',
    firstBrokenLayer: passed ? null : 'RECONCILE',
    tests: count('tests'), passed: count('pass'), failed: count('fail'),
    scope: 'OFFLINE_ROUTE_REPLAY', realTimingMeasured: false }));
  process.exit(passed ? 0 : 1);
}

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dashboard = read('ops/ro-stack/dashboard.mjs');
const stateRouteSource = read('ops/ro-stack/state-route.mjs');
const route = stateRouteSource.slice(stateRouteSource.indexOf("      const observation = await connectionObservationCache.read(account);"),
  stateRouteSource.indexOf("\n  }\n\n  async function serveEvents("));
assert.ok(route.length > 1000 && route.length < 30000);
// Production helper copied from source (not re-implemented): counters carried by the Native frame.
const frameStart = dashboard.indexOf('function liveFrameCounters(');
assert.ok(frameStart > 0, 'liveFrameCounters moved: update this replay');
const liveFrameCounters = vm.runInNewContext(`(${dashboard.slice(frameStart,
  dashboard.indexOf('\n}', frameStart) + 2)})`);
// #698 (a7d64b00d): the route reads baseLevel/jobLevel/hp through this production helper.
const optionalStart = dashboard.indexOf('\nfunction optionalNumber(') + 1;
assert.ok(optionalStart > 0, 'optionalNumber moved: update this replay');
const optionalNumber = vm.runInNewContext(`(${dashboard.slice(optionalStart,
  dashboard.indexOf('\n}', optionalStart) + 2)})`);
const app = playerPageSource();
// G8L-211: the Start/Stop enable predicate moved from app.js into StateDelta.syncAutomationControls.
const stateDelta = read('ops/ro-stack/dashboard/state-delta.js');
// Stop at the next declaration: compatible with the SSE branch's extra writer.
const labelCode = app.slice(app.indexOf('const afkStatusSupplyPhases'),
  app.indexOf('\n}', app.indexOf('function afkStatusLabel')) + 2);
const label = vm.runInNewContext(`${labelCode}; afkStatusLabel`);
const base = { updatedAt: 100000, serverAgentReadModel: true,
  source: 'rathena.persistent_agent.live_status', runtimePhase: 'AUTO_FARM',
  supplyPhase: null, map: 'prt_fild08', inventory: [],
  domainRevisions: { live: 1 }, baseExp: 120, jobExp: 60 };

async function state(snapshot = base, { active = true, available = true,
  fallback = false, view = 'lean', interest = 'INVENTORY_PAGE',
  controllerMode = 'AUTO_FARM' } = {}) {
  const session = { running: fallback, projection: {} };
  // Keep the separate entry state-row mode independent of the live snapshot.
  const controller = { controller: 'SERVER_AGENT', agentMode: controllerMode,
    liveStatus: { available: true, fresh: true, map: snapshot?.map } };
  const context = {
    ...observation, URLSearchParams,
    url: new URL(`http://fixture/api/state?view=${view}&interest=${interest}`),
    account: { accountId: 1, characterId: 2 }, response: {},
    instanceId: () => 'fixture',
    observationInterestFromInput: (value) => value,
    refreshLogProjection: async () => session,
    currentCharacterLiveSnapshot: async () => snapshot,
    readCharacterControllerStatus: async () => controller,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', combatSseRollout: { state: async () => ({}) },
    publicWorldHealth: async () => ({}), readSupplyCycle: async () => ({}),
    readGrindTarget: async () => ({}),
    withStatDomainSnapshot: (_id, value) => value,
    tracedCharacterProjection: async (_key, load) => load(),
    withMapPlayerCount: async (value) => value,
    logProjectionSummary: () => ({ kills: 999 }),
    mergeLiveInventory: () => [], liveEquipment: () => [],
    // G8L-211: /api/state is push-fed. The cache read and the native farm stats come from the
    // push read model, so the doubles stand in for those instead of the old SQL/native reads.
    connectionObservationCache: { read: async () => ({ world: {} }) },
    pushReadModel: { snapshot: () => ({ nativeFarm: { available, active, kills: 3, baseExp: 100, jobExp: 50 } }),
      savePoint: () => ({}) },
    pushedControllerStatus: () => controller,
    liveFrameCounters, optionalNumber,
    combatStreamState: async () => ({}), json: (_res, code, body) => {
      assert.equal(code, 200); return body;
    },
    readCharacterSavePoint: async () => ({}), getOwnershipStatusOrNull: async () => ({}),
    domainRevisionTracker: { observe: () => ({}) }, statDomainState: () => null,
    queryCharacter: async () => ({}), queryEquipment: async () => [], queryInventory: async () => [],
    applyLiveStatusToCharacter: async (_account, character) => ({ character, liveStatus: null }),
    allowedFirstJobIds: new Set(),
    localizedItemName: () => '', sql: () => {
      throw new Error('No SQL transport is allowed');
    },
  };
  return vm.runInNewContext(`(async () => { ${route} })()`, context, { timeout: 1000 });
}

test('AFK uses 掛機中 across lean and full polls, including unavailable statistics', async () => {
  for (const view of ['lean', 'full']) {
    const result = await state(base, { view, interest: 'QUEST_PAGE', available: false });
    assert.equal(result.running, true, view);
    assert.equal(label(result), '掛機中', view);
  }
});

test('4.8-second AFK poll and its 240ms follow-up cannot emit standby', async () => {
  const frames = [];
  for (const [offset, available, fallback] of [[0, true, false], [4800, false, false],
    [5040, true, true], [9600, false, false], [9840, true, true]]) {
    const result = await state({ ...base, updatedAt: base.updatedAt + offset }, { available, fallback });
    frames.push(label(result));
  }
  assert.deepEqual(frames, Array(5).fill('掛機中'));
});

test('World Tree idle stays 待機中 with hunt enabled across 5-second ledger/fallback changes', async () => {
  for (const [offset, active, available, fallback] of [[0, true, true, true],
    [5000, false, true, false], [10000, true, false, true], [15000, true, true, false]]) {
    const idle = { ...base, map: 'g8l_hub', runtimePhase: 'IDLE', updatedAt: base.updatedAt + offset };
    for (const view of ['lean', 'full']) {
      const result = await state(idle, { active, available, fallback, view, interest: 'QUEST_PAGE' });
      assert.equal(result.running, false, `${view} ${offset}`);
      assert.equal(label(result), '待機中');
      // This is the actual UI predicate, enforced by source rather than a new label implementation.
      assert.match(stateDelta, /query\('#start'\)\.disabled = locked \|\| offline \|\| \(actions \? actions\.startFarm !== true : activeTask \|\| Boolean\(state\?\.running\)\);/);
      assert.equal(Boolean(result.running), false);
    }
  }
});

test('all observation interests preserve the same status facts, including explicit supply end', async () => {
  for (const interest of Object.values(observation.ObservationInterest)) {
    const supply = { ...base, runtimePhase: 'IDLE', supplyPhase: 'INVENTORY_MAINTENANCE' };
    const result = await state(supply, { interest, available: false });
    assert.equal(result.derived.runtimePhase, 'IDLE', interest);
    assert.equal(result.derived.supplyPhase, 'INVENTORY_MAINTENANCE', interest);
    assert.equal(label(result), '補給中', interest);
    const next = await state(base, { interest, available: false });
    assert.equal(next.derived.supplyPhase, null, interest);
    assert.equal(label(next), '掛機中', interest);
  }
});

test('real farm transitions win over delayed statistics without changing counters or legacy fallback', async () => {
  for (const phase of ['AUTO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD', 'SUPPLY', 'RETURN_TO_FARM']) {
    const result = await state({ ...base, runtimePhase: phase }, { active: false });
    assert.equal(result.running, true, phase);
    assert.equal(result.kills, 3);
  }
  const stopped = await state({ ...base, runtimePhase: 'IDLE' }, { active: true });
  assert.equal(stopped.running, false);
  assert.equal(stopped.kills, 3);
  const legacy = { ...base, serverAgentReadModel: false };
  assert.equal((await state(legacy, { fallback: true })).running, true);
  assert.equal((await state(legacy, { fallback: false })).running, false);
});


test('non-farm navigation and unknown phases cannot light an AFK status', async () => {
  for (const phase of ['NAVIGATING', 'RELEASING', 'IDLE', 'FUTURE_PHASE']) {
    const result = await state({ ...base, runtimePhase: phase }, { active: true });
    assert.equal(result.running, false, phase);
    assert.equal(label(result), '待機中', phase);
  }
});

test('ordinary NAVIGATING without a supply phase stays 待機中 even with a leftover supply stage', () => {
  for (const supplyPhase of [undefined, null, 'IDLE']) {
    assert.equal(label({ running: true, derived: { runtimePhase: 'NAVIGATING', supplyPhase,
      supplyCycle: { stage: 'buyAuto' } } }), '待機中', String(supplyPhase));
  }
});

test('M1 hub navigation keeps 補給中 across lean/full polls and every interest', async () => {
  const live = createLiveStatusView({ resident: true, ageMs: 0, runtimePhase: 'NAVIGATING',
    agentMode: 'AUTO_FARM', targetRules: { _pendingFarmSwitch: {
      internal: true, kind: 'farm', stage: 'SAVED_TOWN_TRAVEL' } } });
  for (const interest of Object.values(observation.ObservationInterest)) {
    for (const view of ['lean', 'full']) {
      const result = await state({ ...base, runtimePhase: live.phase,
        supplyPhase: live.supplyPhase }, { interest, view, available: false });
      assert.equal(result.running, true);
      assert.equal(label(result), '補給中');
    }
  }
});

test('full M1 supply trip, including Rainbow Bridge idle-parent supply, keeps 補給中 then clears', async () => {
  const trip = [
    ['IDLE', 'ACCEPTED'], ['NAVIGATING', 'HUB_TRAVEL'],
    ['IDLE', 'STORING'], ['IDLE', 'STORED'],
    ['AUTO_FARM', 'SELLING_AND_BUYING'], ['IDLE', 'RETURN_PENDING'],
    ['RETURN_TO_FARM', null],
  ];
  for (const agentMode of ['AUTO_FARM', 'PERSISTENT_IDLE']) {
    for (const interest of Object.values(observation.ObservationInterest)) {
      for (const view of ['lean', 'full']) {
        for (const [runtimePhase, stage] of trip) {
          const live = createLiveStatusView({ resident: true, ageMs: 0, runtimePhase,
            agentMode, targetRules: stage ? { _pendingFarmSwitch: {
              kind: 'farm', stage, targetMap: 'prt_fild08' } } : {} });
          const result = await state({ ...base, runtimePhase: live.phase,
            supplyPhase: live.supplyPhase }, { interest, view, active: false,
            controllerMode: agentMode });
          assert.equal(result.running, true, `${agentMode}/${runtimePhase}/${stage}`);
          assert.equal(label(result), '補給中', `${agentMode}/${runtimePhase}/${stage}`);
        }
        for (const phase of ['AUTO_FARM', 'IDLE']) {
          const done = await state({ ...base, runtimePhase: phase, supplyPhase: null },
            { interest, view, controllerMode: phase === 'IDLE' ? 'PERSISTENT_IDLE' : 'AUTO_FARM' });
          assert.equal(label(done), phase === 'IDLE' ? '待機中' : '掛機中');
        }
      }
    }
  }
});
