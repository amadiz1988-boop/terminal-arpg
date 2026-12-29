#!/usr/bin/env node
// G8L-197 teleport intent: request deduplication, charging and Dashboard restart replay.
// Split from test-world-tree-teleport-lock.mjs; contract fixtures only, no DB or Production.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {join} from 'node:path';
import {createFarmOperationLifecycle} from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import {createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId}
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import {worldMapTeleportCost, worldMapTeleportDecision} from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {createLiveStatusView, stoppableAgentModes} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const dash = (file) => read(`../ops/ro-stack/dashboard/${file}`);
const CHAR = 150069;

// Fake command table with the real INSERT IGNORE / command_id primary-key semantics, and a fake
// Native that executes a command_id once (QUEUED->ACCEPTED CAS) and charges only after arrival
// (efd82db persistent_agent.cpp:10889 pc_setpos -> 10907 pc_payzeny). Contract model only; the
// Native tests themselves are merge-after (G8L-197 design 4.9, section 5 items 8-9).
function fakeStack({setposOk = true, zeny = 10000} = {}) {
  const rows = new Map(); let inserts = 0;
  const native = {zeny, charges: 0, executed: new Set(), map: 'g8l_hub'};
  const execute = (row) => {
    if (native.executed.has(row.commandId)) return;
    native.executed.add(row.commandId);
    if (!setposOk) { row.status = 'REJECTED'; return; }
    native.map = row.targetMap;
    if (row.cost > 0) { native.zeny -= row.cost; native.charges++; }
    row.status = 'CONFIRMED';
  };
  const queue = async (requestId, targetMap, cost) => {
    const commandId = requestId ?? crypto.randomUUID();
    if (!rows.has(commandId)) { inserts++; rows.set(commandId, {commandId, targetMap, cost, status: 'QUEUED'}); }
    await Promise.resolve(); // deterministic async boundary where a concurrent duplicate can race
    return {reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap, cost, command: rows.get(commandId)};
  };
  return {rows, native, execute, queue, get inserts() { return inserts; }};
}
const farmCost = (baseLevel) => worldMapTeleportDecision({kind: 'farm', currentMap: 'g8l_hub', targetMap: 'prt_fild08',
  baseLevel, minLevel: 30, zeny: 10000, currentIsTown: true, nowSeconds: 0}).cost;

test('same request id twice -> one command row and the same result, also after a Dashboard restart', async () => {
  const stack = fakeStack(), dedupe = createTeleportRequestDedupe();
  const id = crypto.randomUUID(), key = `1:${CHAR}:${id}`;
  const findDurable = async () => (stack.rows.has(id)
    ? {reason: 'WORLD_MAP_TELEPORT_DUPLICATE', command: stack.rows.get(id)} : null);
  const press = (d = dedupe) => d.run(key, () => stack.queue(id, 'prt_fild08', farmCost(80)), {findDurable});
  const [a, b] = await Promise.all([press(), press()]);
  assert.equal(a, b, 'concurrent duplicate returns the original result object');
  assert.equal(await press(), a, 'later duplicate returns the original result');
  assert.equal(stack.inserts, 1, 'one command row');
  const restarted = await press(createTeleportRequestDedupe());
  assert.equal(restarted.command, a.command, 'after restart the durable row is returned, nothing new queued');
  assert.equal(stack.inserts, 1);
  // A failed press is replayed as the same failure, never re-executed.
  let attempts = 0;
  const failing = () => dedupe.run(`1:${CHAR}:fail`, async () => { attempts++; throw Error('WORLD_MAP_BUSY'); });
  await assert.rejects(failing(), /WORLD_MAP_BUSY/);
  await assert.rejects(failing(), /WORLD_MAP_BUSY/);
  assert.equal(attempts, 1);
  assert.equal(teleportRequestId(undefined), null, 'older callers keep the previous behaviour');
  assert.equal(teleportRequestId(id.toUpperCase()), id);
  assert.throws(() => teleportRequestId('not-a-uuid'), /invalid_request_id/);
});

test('M1: a restart while stop_farm is QUEUED replays onto the same rows (cancellations=1, stopRows=1)', async () => {
  // Model of queueManualRainbowIntentOnce up to the first side effects: persisted cancel marker
  // (with request id and stage), then stop_farm through INSERT IGNORE on command_id.
  const rows = new Map(); let marker = null, cancellations = 0;
  const insert = (commandId, action) => {
    if (!rows.has(commandId)) rows.set(commandId, {commandId, action, status: 'QUEUED'});
    return rows.get(commandId);
  };
  const requestId = crypto.randomUUID(), key = `1:${CHAR}:${requestId}`;
  const press = async () => {
    const {intent, replay} = manualTravelIntent(marker, {charId: CHAR, targetMap: 'g8l_hub', kind: 'town', requestId},
      () => crypto.randomUUID());
    if (!replay) { marker = {cancelled: true, characterId: CHAR, manualIntent: intent}; cancellations++; }
    insert(teleportStepCommandId(requestId, 'stop'), 'stop_farm'); // still AUTO_FARM: the stop is (re)issued
    return intent;
  };
  const findDurable = async () => rows.get(teleportStepCommandId(requestId, 'teleport')) ?? null;
  const first = await createTeleportRequestDedupe().run(key, press, {findDurable});
  assert.equal(marker.manualIntent.requestId, requestId);
  assert.equal(marker.manualIntent.stage, 'STOPPING', 'request id and stage persisted before the first side effect');
  // Crash: stop_farm QUEUED, no teleport row. The restarted Dashboard gets the same request id.
  const second = await createTeleportRequestDedupe().run(key, press, {findDurable});
  assert.equal(second.intentId, first.intentId, 'the replay reuses the persisted intent');
  assert.equal(cancellations, 1);
  assert.equal([...rows.values()].filter((row) => row.action === 'stop_farm').length, 1);
  // Stable, valid command ids per step; another press gets a fresh intent.
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.equal(teleportStepCommandId(requestId, 'teleport'), requestId);
  assert.match(teleportStepCommandId(requestId, 'stop'), pattern);
  assert.equal(teleportStepCommandId(requestId, 'stop'), teleportStepCommandId(requestId, 'stop'));
  assert.notEqual(teleportStepCommandId(requestId, 'stop'), teleportStepCommandId(requestId, 'switch-stop'));
  assert.equal(teleportStepCommandId(null, 'stop'), undefined, 'no request id: random id as before');
  assert.equal(manualTravelIntent(marker, {charId: CHAR, targetMap: 'g8l_hub', kind: 'town', requestId: crypto.randomUUID()},
    () => 'new').replay, false);
  assert.equal(manualTravelIntent(marker, {charId: CHAR + 1, targetMap: 'g8l_hub', kind: 'town', requestId},
    () => 'new').replay, false, 'another character never reuses the marker');
});

test('M2 (13:36 / 15:26): only a World Tree departure to a monster map is charged', () => {
  const decide = (currentMap, targetMap, kind, baseLevel = 80, zeny = 10000) => worldMapTeleportDecision({kind,
    currentMap, targetMap, baseLevel, minLevel: kind === 'farm' ? 55 : undefined, zeny,
    currentIsTown: currentMap !== 'prt_fild08', availableAt: 0, nowSeconds: 0});
  assert.equal(decide('g8l_hub', 'mjolnir_07', 'farm').cost, 550, 'hub -> monster map is charged');
  assert.equal(decide('g8l_hub', 'mjolnir_07', 'farm', 66).cost, 0, '<=Lv66 stays free');
  assert.equal(decide('prt_fild08', 'mjolnir_07', 'farm').cost, 0, 'field -> field is free');
  assert.equal(decide('prontera', 'mjolnir_07', 'farm').cost, 0, 'town -> field is free');
  assert.equal(decide('prt_fild08', 'mjolnir_07', 'farm', 80, 0).allowed, true, 'no Zeny needed off the hub');
  assert.equal(decide('g8l_hub', 'mjolnir_07', 'farm', 80, 549).reason, 'INSUFFICIENT_ZENY');
  for (const from of ['prt_fild08', 'mjolnir_07', 'prontera'])
    assert.equal(decide(from, 'g8l_hub', 'town', 99, 0).cost, 0, `${from} -> g8l_hub is free`);
  // Display fallback (no decision cost, e.g. LEVEL_TOO_LOW) follows the same rule.
  assert.equal(worldMapTeleportCost({kind: 'farm', currentMap: 'g8l_hub', baseLevel: 80, minLevel: 90}), 900);
  assert.equal(worldMapTeleportCost({kind: 'farm', currentMap: 'prt_fild08', baseLevel: 80, minLevel: 90}), 0);
  assert.equal(worldMapTeleportCost({kind: 'town', currentMap: 'g8l_hub', baseLevel: 99, minLevel: 90}), 0);
});

test('free return: any World Tree return to g8l_hub costs 0 and the Web shows no fee', () => {
  for (const baseLevel of [1, 66, 67, 99]) {
    for (const currentIsTown of [false, true]) {
      const decision = worldMapTeleportDecision({kind: 'town', currentMap: 'prt_fild08', targetMap: 'g8l_hub',
        baseLevel, minLevel: undefined, zeny: 0, currentIsTown, availableAt: 0, nowSeconds: 0});
      assert.equal(decision.cost, 0, `Lv${baseLevel} return is free`);
      assert.equal(decision.allowed, true, `Lv${baseLevel} with 0 zeny can still return`);
    }
  }
  assert.doesNotMatch(dash('world-tree-return.mjs'), /費用|Zeny|cost/i, '「回世界樹」 shows no fee');
  assert.match(playerPageSource().replace(/\r\n/g, '\n'), /\$\('#worldMapConfirmCost'\)\.textContent = '傳送費用：免費';/, 'town confirm says free');
  assert.match(read('../ops/ro-stack/persistent-agent/player-world-map-projection.mjs'),
    /cost: decision\.cost \?\? worldMapTeleportCost\(\{ kind: row\.kind, currentMap, baseLevel, minLevel: row\.minLevel \}\)/);
});

test('paid departure: hub -> monster map charges exactly once on success, 0 on failure, 0 for a duplicate id', async () => {
  assert.equal(farmCost(66), 0, '<=Lv66 free');
  assert.equal(farmCost(67), 300, '>=Lv67 lowest mob level x10');
  for (const setposOk of [true, false]) {
    const stack = fakeStack({setposOk}), dedupe = createTeleportRequestDedupe(), id = crypto.randomUUID();
    const press = () => dedupe.run(`1:${CHAR}:${id}`, () => stack.queue(id, 'prt_fild08', farmCost(80)));
    const results = await Promise.all([press(), press(), press()]);
    for (const result of results) stack.execute(result.command);
    stack.execute(stack.rows.get(id)); // a redelivered command_id is a no-op as well
    assert.equal(stack.inserts, 1);
    assert.equal(stack.native.charges, setposOk ? 1 : 0);
    assert.equal(stack.native.zeny, setposOk ? 10000 - 300 : 10000);
    assert.equal(stack.native.map, setposOk ? 'prt_fild08' : 'g8l_hub');
  }
});

test('every teleport launcher sends a request id and the server threads it into every step', () => {
  const app = playerPageSource().replace(/\r\n/g, '\n'), dashboard = read('../ops/ro-stack/dashboard.mjs'), back = dash('world-tree-return.mjs');
  // B2: each World Map press mints one command id, sent as both requestId and commandId (app.js 6963/8704: farm via
  // /api/grind-target, town via /api/world-map-teleport).
  assert.equal((app.match(/body: JSON\.stringify\(\{mapId, requestId: commandId, commandId(?:, \.\.\.\(view && \{view: true\}\))?(?:, \.\.\.\(scene && \{weatherEvent: scene\.event\}\))?\}\)/g) ?? []).length, 2,
    'World Map town and farm submits');
  assert.equal((app.match(/const commandId = crypto\.randomUUID\(\), charId = Number\(lastState\?\.character\?\.charId\), scope = appCommandScope\(charId\);/g) ?? []).length, 2,
    'a fresh id per press');
  assert.match(back, /intent = \{charId, requestId:newId\(\)\};\s*(?:if \(preservePendingTeleport\) intent\.preservePendingTeleport = true;\s*)?storage\.setItem\(hubReturnPendingKey\(charId\), JSON\.stringify\(intent\)\);/);
  assert.match(back, /body:JSON\.stringify\(\{mapId:HUB_MAP, requestId, commandId:requestId,/);
  // The player routes are one Native admission each (G8L-211 W-HUNT-a): the body's command id is the row id; Native stops and
  // teleports in one command. The Web stop -> teleport sequence below now serves only the admin rescue path (selectMap).
  assert.match(dashboard, /url\.pathname === '\/api\/grind-target'[^]*?commandAdmission\.admitCommandRow\(commandRow\('hunt\.target'\), account, body\)/);
  assert.match(dashboard, /url\.pathname === '\/api\/world-map-teleport'[^]*?commandAdmission\.admitCommandRow\(commandRow\('travel\.town'\), account, body\)/);
  assert.match(dashboard, /selectMap: queueManualRainbowIntent,/);
  for (const action of ['prepare_farm_switch', 'world_map_teleport'])
    assert.match(dashboard, new RegExp(`\\{ action: '${action}', expectedRevision: Number\\(controller\\.revision\\), commandId \\}`));
  assert.match(dashboard, /const commandId = teleportStepCommandId\(requestId, 'teleport'\);/);
  // M1: every stop before the teleport uses request-derived ids. (The Web arrival coordinator's later teleport and its
  // `recovering` replay are retired: Native starts on arrival, dashboard.mjs:2854.)
  assert.match(dashboard, /\{ action: 'stop_farm', expectedRevision: current\.revision,\s*commandId: teleportStepCommandId\(requestId, 'stop'\) \}/);
  assert.match(dashboard, /\{ action: 'stop_farm', expectedRevision: Number\(controller\.revision\),\s*commandId: teleportStepCommandId\(requestId, 'switch-stop'\) \}/);
  assert.doesNotMatch(dashboard, /teleportStepCommandId\(pending\.requestId, 'teleport'\)/, 'no coordinator teleport');
  assert.match(dashboard, /if \(!replay\) await writeJsonAtomic\(persistedRelocationPath\(account\.accountId\), \{\s*cancelled: true, characterId: charId, createdAt: Date\.now\(\), manualIntent \}\);/);
  assert.match(dashboard, /writePersistedRelocation\(account, mapId, intentKind, \{ activation, requestId \}\)/);
  // A duplicate must be answered before the cancel step that would stop the first press.
  const wrapper = dashboard.slice(dashboard.indexOf('function queueManualRainbowIntent('),
    dashboard.indexOf('async function queueManualRainbowIntentOnce('));
  assert.match(wrapper, /teleportRequests\.run\(/);
  assert.doesNotMatch(wrapper, /farmOperations\.cancel/);
  assert.match(dashboard, /queuePlayerWorldMapTeleport\(account, fresh, mapId, kind, \{ requestId \}\)/);
});

// ---- M1 over the real Dashboard functions: queueManualRainbowIntent / Once and the real
// farm-operation lifecycle run in a vm; only DB rows, controller reads and persistence are replaced.
// A "restart" is a fresh vm (new dedupe map, new lifecycle) over the same command table and marker.
const dashboardSource = read('../ops/ro-stack/dashboard.mjs');
const rainbowSource = dashboardSource.slice(dashboardSource.indexOf('const teleportRequests = createTeleportRequestDedupe();'),
  dashboardSource.indexOf('async function queuePlayerWorldMapTeleport('));
class FakeHttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
function dashboardWorld() {
  const rows = new Map(); // persistent_agent_command: command_id primary key, INSERT IGNORE
  const world = {rows, marker: null, cancelCalls: 0, teleports: 0, mode: 'AUTO_FARM', phase: 'SUPPLY_BUY', revision: 7,
    nativeStop: null}; // nativeStop(row): Native's decision for a stop row
  const ACCOUNT = {accountId: 1, characterId: CHAR};
  world.boot = ({crashInStopWait = false} = {}) => {
    const lifecycle = createFarmOperationLifecycle();
    const farmOperations = {...lifecycle, cancel: (...args) => { world.cancelCalls++; return lifecycle.cancel(...args); }};
    // B2: manualTravelReadRefusal (dashboard.mjs:3245-3257) needs the controller's fresh live map before any stop.
    const status = () => ({available: true, controller: 'SERVER_AGENT', agentMode: world.mode, revision: world.revision,
      liveStatus: {fresh: true, resident: true, map: 'prt_fild08', revision: world.revision}});
    const api = runInNewContext(`${rainbowSource}\n({queueManualRainbowIntent})`, {
      createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId,
      // Real handler-wait guard (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      // B2: module-level inputs of the current admin-rescue chain (dashboard.mjs:2151, 3245-3265); the live view is the real one.
      stoppableAgentModes, join, nativeSupplyPolicyCommandEnabled: false,
      liveStatusViewOf: (_charId, row) => createLiveStatusView(row, {maxAgeMs: 15000}),
      playerWorldMapAvailability: async () => ({towns: [{map: 'g8l_hub', buttonState: 'AVAILABLE'}], maps: []}),
      awaitLiveRevision: async () => {}, // the stop's live push already carries its revision in this world
      HttpError: FakeHttpError, farmOperations, pendingRelocations: new Map(), deferredFarmResume: new Map(), relocationRequests: new Set(),
      randomUUID: () => crypto.randomUUID(), LIVE_STATUS_MAX_AGE_MS: 15000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
      playerWorldMapProjection: {farmRows: new Map(), townRows: new Map([['g8l_hub', {kind: 'town', townTeleportAvailable: true}]])},
      persistedRelocationPath: () => 'relocation.json', writeJsonAtomic: async (_, value) => { world.marker = value; },
      readPersistedRelocation: async () => world.marker,
      clearPersistedRelocation: async () => { world.marker = null; },
      readCharacterControllerStatus: async () => status(),
      pushedLiveStatusRow: async () => ({resident: true, ageMs: 0, revision: world.revision, hp: 100,
        runtimePhase: world.phase}),
      // W-S-12: after the wait the controller is the entry read with the pushed fields laid over it (0 SQL)
      stateSseBroker: {}, mirrorControllerStatus: (base, _charId, min) => (world.revision >= min ? {...base, ...status()} : null),
      mirrorLiveRow: (_broker, _charId, min) => (world.revision >= min ? {resident: true, ageMs: 0, revision: world.revision, hp: 100, runtimePhase: world.phase} : null),
      readAgentStateRow: async () => null, sleep: async () => {},
      getOwnershipCommand: async (_, charId, commandId) => {
        if (!rows.has(commandId)) throw new FakeHttpError(404, 'command_not_found');
        return {...rows.get(commandId)};
      },
      queueOwnershipCommand: async (_, charId, {action, commandId}) => {
        if (!rows.has(commandId)) rows.set(commandId, {commandId, action, status: 'QUEUED', reasonCode: null, resultingRevision: null});
        return {...rows.get(commandId)};
      },
      waitForResetCommand: async (_, charId, commandId) => {
        if (crashInStopWait) throw Error('DASHBOARD_PROCESS_EXIT'); // the process dies while the stop is QUEUED
        const row = rows.get(commandId);
        if (row.status === 'QUEUED') world.nativeStop(row);
        return {...row};
      },
      queuePlayerWorldMapTeleport: async (_, current, mapId, kind, {requestId}) => {
        world.teleports++;
        rows.set(requestId, {commandId: requestId, action: 'world_map_teleport', status: 'QUEUED'});
        return {reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap: mapId, command: {...rows.get(requestId)}};
      },
    });
    return (requestId) => api.queueManualRainbowIntent(ACCOUNT, 'g8l_hub', 'town', requestId);
  };
  world.stopRows = () => [...rows.values()].filter((row) => row.action === 'stop_farm').length;
  return world;
}

test('M1 (real Dashboard functions): a refused first stop is replayed as the same 409 after a restart', async () => {
  const world = dashboardWorld(), requestId = crypto.randomUUID();
  // B2: Native's stop refusal reaches the caller only for a listed code (manualStopRefusalCode, dashboard.mjs:3182-3185).
  world.nativeStop = (row) => Object.assign(row, {status: 'REJECTED', reasonCode: 'invalid_transition'});
  const first = world.boot();
  await assert.rejects(first(requestId), (error) => error.statusCode === 409 && error.message === 'invalid_transition');
  await assert.rejects(first(requestId), /invalid_transition/, 'same process: the original failure');
  assert.equal(world.cancelCalls, 1);
  // Restart; the character has since become idle. The same id must not teleport now.
  Object.assign(world, {mode: 'PERSISTENT_IDLE', phase: 'IDLE'});
  const restarted = world.boot();
  await assert.rejects(restarted(requestId), (error) => error.statusCode === 409 && error.message === 'invalid_transition');
  assert.equal(world.teleports, 0, 'no teleport queued');
  assert.equal(world.cancelCalls, 1, 'no second cancel');
  assert.equal(world.stopRows(), 1);
  // An unlisted Native stop code (here SUPPLY_IN_PROGRESS) becomes the one plain stop-unconfirmed code, never a teleport.
  const other = dashboardWorld(), otherId = crypto.randomUUID();
  other.nativeStop = (row) => Object.assign(row, {status: 'REJECTED', reasonCode: 'SUPPLY_IN_PROGRESS'});
  await assert.rejects(other.boot()(otherId), (error) => error.statusCode === 409 && error.message === 'MANUAL_TRAVEL_STOP_UNCONFIRMED');
  assert.equal(other.teleports, 0);
});

test('M1 (real Dashboard functions): a restart while the first stop is QUEUED settles on it, cancelCalls=1', async () => {
  const world = dashboardWorld(), requestId = crypto.randomUUID();
  await assert.rejects(world.boot({crashInStopWait: true})(requestId), /DASHBOARD_PROCESS_EXIT/);
  assert.equal(world.cancelCalls, 1);
  assert.equal(world.stopRows(), 1);
  assert.equal(world.rows.get(teleportStepCommandId(requestId, 'stop')).status, 'QUEUED');
  assert.equal(world.marker.manualIntent.requestId, requestId);
  // Native confirms the queued stop after the restart; the character becomes idle on revision 8.
  world.nativeStop = (row) => { Object.assign(row, {status: 'CONFIRMED', resultingRevision: 8});
    Object.assign(world, {mode: 'PERSISTENT_IDLE', phase: 'IDLE', revision: 8}); };
  const restarted = world.boot();
  const result = await restarted(requestId);
  assert.equal(result.reason, 'WORLD_MAP_TELEPORT_QUEUED');
  assert.equal(result.command.commandId, requestId);
  assert.equal(world.cancelCalls, 1, 'the restarted replay never cancels again');
  assert.equal(world.stopRows(), 1, 'no second stop row');
  assert.equal(world.teleports, 1);
  // A later duplicate (and another restart) returns the durable teleport row.
  assert.equal((await world.boot()(requestId)).reason, 'WORLD_MAP_TELEPORT_DUPLICATE');
  assert.equal(world.teleports, 1);
  assert.equal(world.cancelCalls, 1);
});
