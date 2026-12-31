// G8L-211 W-HUNT-a: the one admission of the three hunt rows (P-ASYNC-5 §3.3, §4.1-4.3, I-75).
// Real admitCommandRow + real session capability cache + the real queueOwnershipCommand (sliced from dashboard.mjs) + the real
// command gate and queue writer. Every payload is checked field by field against the pinned Native contract
// (docs/g211/native-contract/persistent_agent_commands.json, strictUnknownFields), the same rule Native applies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalConfigPath, prepareCanonicalConfig, readPreparedCanonicalConfig } from '../ops/ro-stack/dashboard/config-storage.mjs';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { createSessionCapabilityCache, SERVER_AGENT } from '../ops/ro-stack/session-capability-cache.mjs';
import { createCommandAdmission, allocationPayload, HUNT_FARM_BASE, withoutMap } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { createRolloutGate } from '../ops/ro-stack/persistent-agent/rollout-gate.mjs';
import { defaultCanonicalConfig, defaultConfigRow } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import { WARDROBE_ACTIONS } from '../ops/ro-stack/dashboard/wardrobe-contract.mjs';
import { nativePayloadShape } from './lib/w-hunt-native-validator.mjs';
import { refusedCodes, refusedSites } from './lib/w2-refused-codes.mjs';

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const contract = JSON.parse(readFileSync(new URL('../docs/g211/native-contract/persistent_agent_commands.json', import.meta.url), 'utf8'));
const row = id => COMMAND_TABLE.find(entry => entry.id === id);
const CID = 7, AID = 1, ACCOUNT = { characterId: CID, accountId: AID };
const ID = '123e4567-e89b-42d3-a456-000000000001';
const PROFILE = { lootEnabled: true, skillEnabled: false, skillId: 0, survivalEnabled: true, deathRecoveryEnabled: true,
  supplyPolicy: { hp: 0 }, supplyServiceRoute: [{ map: 'g8l_hub', x: 14, y: 19 }] };

// Native 56a1c3622 persistent_agent.cpp:13961-13970 adds targetMap, then :9110-9124 validates as start_farm.
// persistent_agent_command_contract.hpp:421-484 checks array items and unknown keys (identical to pinned 8f498e9).
test('G8L-295: a hunt accepts a separate Holy Light backup and rejects a forged flag inside a primary', () => {
  const payload = { targetMap:'pay_fild01', skillEnabled:true, skillId:77, backupSkillId:156,
    attackSkillSlots:[{skillId:77, level:1, hpOperator:'', hpPercent:0, spOperator:'>', spPercent:50, timeoutMs:0}] };
  assert.equal(nativePayloadShape('start_farm',payload).ok,true);
  payload.attackSkillSlots[0].backup = true;
  assert.equal(nativePayloadShape('start_farm',payload).ok,false);
});

function nativeAccepts(action, payload) {
  const spec = contract.commands.find(entry => entry.action === action);
  assert.ok(spec?.enqueueAdmitted === true, `${action} is enqueue-admitted in the pinned contract`);
  assert.deepEqual(nativePayloadShape(action, payload), { ok: true, class: 'none', detail: 'detail=unspecified' });
  if (payload.farmProfile) {
    const shape = nativePayloadShape('start_farm', { ...payload.farmProfile, targetMap: payload.targetMap ?? 'pay_fild01' });
    assert.equal(shape.ok, true, `Native start_farm: ${JSON.stringify(shape)}`);
  }
  assert.equal(payload.intentVersion, 2, `${action} must be intentVersion 2`);
  assert.equal(payload.farmRules, undefined, 'v2 never carries farmRules');
}

// The real queueOwnershipCommand from dashboard.mjs, with its collaborators counted.
function realQueue(rig) {
  const start = dashboard.indexOf('async function queueOwnershipCommand(');
  const end = dashboard.indexOf('\n}\n', start) + 3;
  const gated = dashboard.slice(dashboard.indexOf('const rolloutGatedActions = new Set(['), dashboard.indexOf(']);', dashboard.indexOf('const rolloutGatedActions = new Set([')) + 3);
  assert.ok(start > 0 && end > start);
  class HttpError extends Error { constructor(statusCode, message, _a, _b, mark) { super(message); this.statusCode = statusCode; this.code = message; this.mark = mark; } }
  const context = {
    WARDROBE_ACTIONS, HttpError, JSON, Number, String, Object, Array, Symbol, Error, Set, createHash, randomUUID, allocationPayload, SERVER_AGENT_OWNER,
    STATE_REVISION: Symbol('push-mirror.revision'), serviceEntryAdmission: {}, farmOperations: { assertCurrent() {}, recordActivation() {} },
    ownershipActions: new Set(['world_map_teleport', 'stop_farm']), runtimeMode: 'production',
    // the real shared rollout gate (policy read once, re-read on reload — G8L-211 PK-W5; allowlist kept per character); its SQL lands in the same counter
    rolloutGate: createRolloutGate({ now: () => rig.now, sql: async text => {
      const policy = /rollout_policy/.test(text);
      rig.sql.push(policy ? 'policy' : 'allowlist');
      return policy ? rig.policy : '1';
    } }),
    recordRolloutEvent: async () => {},
    stateSseBroker: { relay: null, expectWake() {} }, notifyPersistentAgentCommand() { rig.wakes += 1; },
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    isKafraAction: () => false, isGachaAction: () => false, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(),
    VOICE_ACTION: 'voice', worldTree: { ownsAction: () => false }, nativeSupplyPolicyCommandEnabled: true,
    loadNativeSupplyPolicy: async () => { rig.reads.push('supplyPolicy'); return {}; },
    buildCanonicalFarmRules: async () => { rig.reads.push('farmRules'); return {}; },
    activeRequestIntent: () => null, escapeSql: String,
    commandResultPush: { has: () => false, register() {}, unregister() {},
      readAdmission: async () => { rig.sql.push('readback'); return rig.stored; } },
    ownershipCommandReadback: (_a, _c, command) => command, buildCommandView,
    buildAgentCommandInsertSql: (commandId, charId, action, payload, payloadHash, expectedRevision) => {
      rig.inserts.push({ commandId, charId, action, payload: JSON.parse(payload), payloadHash, expectedRevision });
      // the production writer and its grant check, inside the request's gate scope
      enqueueCommand(commandWriteGrant(action), { commandId, charId, action, payload, payloadHash, expectedRevision }, { sql: text => text });
      return 'INSERT';
    },
    sql: async text => { rig.sql.push(text); return rig.affected; },
  };
  vm.runInNewContext(`${gated}\n${dashboard.slice(start, end)}\nthis.queueOwnershipCommand = queueOwnershipCommand;`, context);
  return context;
}

// The production wiring of commandAdmission (dashboard.mjs), rebuilt with the real pieces.
async function rig({ capability = { controlOwner: SERVER_AGENT, ownershipState: SERVER_AGENT, resident: true, rolloutAllowed: true }, connect = true } = {}) {
  const state = { sql: [], inserts: [], reads: [], wakes: 0, affected: '1\t41', stored: null, loads: 0, profiles: 0,
    policy: '1\t1\t0\t3\t2026-10-22', now: 1_000_000 };
  const queue = realQueue(state);
  const cache = createSessionCapabilityCache({ load: async () => { state.loads += 1; return capability; } });
  if (connect) await cache.connect(ACCOUNT);
  state.revision = 41;
  state.revisionReads = 0;
  const admission = createCommandAdmission({ capabilities: cache,
    currentRevision: () => { state.revisionReads += 1; return state.revision; },
    mapRow: (kind, mapId) => ({ farm: new Map([['pay_fild01', { kind: 'farm' }]]),
      town: new Map([['prontera', { landing: { x: 156, y: 191 } }], ['g8l_hub', { landing: { x: 19, y: 16 } }], ['closed', { townTeleportAvailable: false }]]) })[kind].get(mapId) ?? null,
    farmProfile: async () => { state.profiles += 1; return withoutMap({ ...PROFILE, targetMap: 'should_go' }); },
    enqueue: (account, charId, body, payload) => queue.queueOwnershipCommand(account, charId, body, payload),
    refuse: (status, code, mark) => Object.assign(new Error(code), { statusCode: status, code, mark }) });
  const gate = createCommandGate({ mode: 'enforce' });
  const press = (id, path, body) => gate.dispatch({ method: 'POST', path, body }, () => admission.admitCommandRow(row(id), ACCOUNT, body));
  return { state, cache, admission, press, reloadRollout: () => queue.rolloutGate.reload() };
}
const refused = async (promise, status, code, mark) => {
  await assert.rejects(promise, error => error.statusCode === status && error.code === code && (mark === undefined || error.mark === mark));
};

test('table: the three hunt rows name the Native actions W-HUNT-a sends', () => {
  assert.equal(row('farm.start').native, 'hunt');
  assert.equal(row('hunt.target').native, 'world_map_teleport');
  assert.equal(row('travel.town').native, 'world_map_teleport');
  for (const id of ['farm.start', 'hunt.target', 'travel.town']) assert.equal(row(id).stopFarm, false, `${id}: Native stops first, not the Web`);
});

test('hunt key: one `hunt {intentVersion:2, farmProfile}` INSERT, 0 world reads, accepted by the pinned contract', async () => {
  const r = await rig();
  const result = await r.press('farm.start', '/api/automation', { action: 'start', commandId: ID });
  assert.equal(result.executor, SERVER_AGENT);
  assert.equal(result.command.status, 'QUEUED');
  assert.equal(r.state.inserts.length, 1);
  const [insert] = r.state.inserts;
  assert.equal(insert.action, 'hunt');
  assert.equal(insert.expectedRevision, 0);
  assert.deepEqual(insert.payload, { intentVersion: 2, farmProfile: withoutMap(PROFILE) });
  nativeAccepts('hunt', insert.payload);
  assert.equal(insert.payload.farmProfile.targetMap, undefined, 'the profile never carries a map: Native picks it');
  assert.deepEqual(r.state.sql, ['policy', 'allowlist', 'INSERT'], 'a cold rollout gate reads once, then the INSERT');
  assert.deepEqual(r.state.reads, []);
  assert.equal(r.state.loads, 1, 'the cache loaded at connect, not on the press');
  assert.equal(r.state.wakes, 1);
  r.state.sql.length = 0;
  await r.press('farm.start', '/api/automation', { action: 'start', commandId: '123e4567-e89b-42d3-a456-000000000002' });
  assert.deepEqual(r.state.sql, ['INSERT'], 'a warm press: one SQL, the INSERT (rollout from the shared gate memory)');
});

test('an emergency disable reaches a connected player on the explicit config reload although the cache said allowed (G8L-211 PK-W5)', async () => {
  const r = await rig();
  await r.press('farm.start', '/api/automation', { action: 'start', commandId: ID });
  r.state.policy = '1\t1\t1\t4\t2026-10-22';
  await r.reloadRollout();
  for (const [id, path, body] of [['farm.start', '/api/automation', { action: 'start' }], ['hunt.target', '/api/grind-target', { mapId: 'pay_fild01' }]])
    await refused(r.press(id, path, { ...body, commandId: '123e4567-e89b-42d3-a456-000000000005' }), 403, 'emergency_disabled');
  assert.equal(r.state.inserts.length, 1);
});

test('I-75 rainbow bridge farm map: one world_map_teleport v2 kind=farm with farmProfile and no farmRules', async () => {
  const r = await rig();
  await r.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', commandId: ID });
  assert.equal(r.state.inserts.length, 1);
  const [insert] = r.state.inserts;
  assert.equal(insert.action, 'world_map_teleport');
  assert.deepEqual(insert.payload, { targetMap: 'pay_fild01', kind: 'farm', anchorX: 0, anchorY: 0, intentVersion: 2, farmProfile: withoutMap(PROFILE) });
  nativeAccepts('world_map_teleport', insert.payload);
  assert.deepEqual(r.state.sql, ['policy', 'allowlist', 'INSERT'], 'cold gate + the INSERT, no world read');
});

test('rainbow bridge town and the page-open World Tree return: v2 kind=town, landing anchor, preserveTrip only for the hub', async () => {
  const r = await rig();
  await r.press('travel.town', '/api/world-map-teleport', { mapId: 'prontera', commandId: ID });
  await r.press('travel.town', '/api/world-map-teleport', { mapId: 'g8l_hub', commandId: '123e4567-e89b-42d3-a456-000000000002', preservePendingTeleport: true });
  assert.deepEqual(r.state.inserts.map(entry => entry.payload), [
    { targetMap: 'prontera', kind: 'town', anchorX: 156, anchorY: 191, intentVersion: 2 },
    { targetMap: 'g8l_hub', kind: 'town', anchorX: 19, anchorY: 16, intentVersion: 2, preserveTrip: true }]);
  for (const entry of r.state.inserts) nativeAccepts('world_map_teleport', entry.payload);
  assert.equal(r.state.profiles, 0, 'a town trip carries no farm profile');
  await refused(r.press('travel.town', '/api/world-map-teleport', { mapId: 'prontera', commandId: '123e4567-e89b-42d3-a456-000000000003', preservePendingTeleport: true }), 409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'invalid');
  await refused(r.press('travel.town', '/api/world-map-teleport', { mapId: 'closed', commandId: '123e4567-e89b-42d3-a456-000000000004' }), 409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'refused');
  assert.equal(r.state.inserts.length, 2);
});

test('Web decides nothing else: no cache entry -> 503 PLAYER_STATE_UNAVAILABLE, not SERVER_AGENT -> 409, rollout -> 403; 0 SQL each', async () => {
  const none = await rig({ connect: false });
  await refused(none.press('farm.start', '/api/automation', { action: 'start', commandId: ID }), 503, 'PLAYER_STATE_UNAVAILABLE', 'refused');
  assert.equal(none.state.loads, 0, 'a press never loads the cache');
  const openkore = await rig({ capability: { controlOwner: 'OPENKORE', ownershipState: 'OPENKORE', rolloutAllowed: true } });
  await refused(openkore.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', commandId: ID }), 409, 'SERVER_AGENT_REQUIRED', 'refused');
  const releasing = await rig({ capability: { controlOwner: SERVER_AGENT, ownershipState: 'RELEASING', rolloutAllowed: true } });
  await refused(releasing.press('farm.start', '/api/automation', { action: 'start', commandId: ID }), 409, 'SERVER_AGENT_REQUIRED', 'refused');
  const rollout = await rig({ capability: { controlOwner: SERVER_AGENT, ownershipState: SERVER_AGENT, rolloutAllowed: false, rolloutReason: 'ROLLOUT_NOT_ENROLLED' } });
  await refused(rollout.press('travel.town', '/api/world-map-teleport', { mapId: 'prontera', commandId: ID }), 403, 'ROLLOUT_NOT_ENROLLED', 'refused');
  const released = await rig();
  released.cache.accept({ type: 'released', cid: CID });
  await refused(released.press('farm.start', '/api/automation', { action: 'start', commandId: ID }), 409, 'SERVER_AGENT_REQUIRED', 'refused');
  for (const r of [none, openkore, releasing, rollout, released]) { assert.deepEqual(r.state.sql, []); assert.equal(r.state.inserts.length, 0); }
});

test('body checks come first and cost nothing; an unknown farm map is refused, a known one is never judged by the Web', async () => {
  const r = await rig();
  await refused(r.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', commandId: 'not-a-uuid' }), 422, 'invalid_command_id', 'invalid');
  await refused(r.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', commandId: ID, requestId: '123e4567-e89b-42d3-a456-000000000009' }), 409, 'idempotency_conflict', 'invalid');
  await refused(r.press('hunt.target', '/api/grind-target', { mapId: '../etc', commandId: ID }), 422, 'invalid_destination', 'invalid');
  await refused(r.press('hunt.target', '/api/grind-target', { mapId: 'nowhere', commandId: ID }), 409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'refused');
  assert.equal(r.state.inserts.length, 0);
  assert.equal(r.state.profiles, 0);
});

test('a resend of the same press is the same INSERT (same payload hash); the stored copy answers', async () => {
  const r = await rig();
  await r.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', commandId: ID });
  r.state.affected = '0\t0';
  r.state.stored = { commandId: ID, status: 'ACCEPTED' };
  const again = await r.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', requestId: ID.toUpperCase() });
  assert.equal(r.state.inserts.length, 2);
  assert.equal(r.state.inserts[0].payloadHash, r.state.inserts[1].payloadHash);
  assert.equal(r.state.inserts[1].commandId, ID);
  assert.equal(again.command.status, 'ACCEPTED');
  assert.deepEqual(r.state.sql, ['policy', 'allowlist', 'INSERT', 'INSERT', 'readback'], 'a resend pays one read back, a first press none');
});

test('gate: the three player routes may write only their row action; the old coordinator fan-out is gone', async () => {
  const db = [];
  const write = action => enqueueCommand(commandWriteGrant(action), { commandId: ID, charId: CID, action, payload: '{}', payloadHash: 'a'.repeat(64), expectedRevision: 0 }, { sql: text => { db.push(action); return text; } });
  const gate = createCommandGate({ mode: 'enforce' });
  await gate.dispatch({ method: 'POST', path: '/api/automation', body: { action: 'start' } }, () => write('hunt'));
  await gate.dispatch({ method: 'POST', path: '/api/grind-target', body: {} }, () => write('world_map_teleport'));
  await gate.dispatch({ method: 'POST', path: '/api/world-map-teleport', body: {} }, () => write('world_map_teleport'));
  assert.deepEqual(db, ['hunt', 'world_map_teleport', 'world_map_teleport']);
  for (const [path, body, action] of [['/api/grind-target', {}, 'start_farm'], ['/api/grind-target', {}, 'stop_farm'],
    ['/api/grind-target', {}, 'prepare_farm_switch'], ['/api/world-map-teleport', {}, 'stop_farm'],
    ['/api/automation', { action: 'start' }, 'start_farm'], ['/api/automation', { action: 'start' }, 'world_map_teleport']])
    await assert.rejects(gate.dispatch({ method: 'POST', path, body }, () => write(action)), /COMMAND_WRITE_UNGRANTED/, `${path} ${action}`);
  assert.equal(db.length, 3);
});

// The handlers (MASTER-PLAN :370 order): each SERVER_AGENT branch is the admission call, before any world read or file write.
const routeBlock = path => {
  const start = dashboard.indexOf(`if (url.pathname === '${path}' && request.method === 'POST')`);
  assert.ok(start > 0, path);
  const end = dashboard.indexOf('\n    }', start) + '\n    }'.length;
  assert.ok(end > start, `${path} closes its handler block`);
  return dashboard.slice(start, end);
};
for (const [path, id] of [['/api/grind-target', 'hunt.target'], ['/api/world-map-teleport', 'travel.town'], ['/api/automation', 'farm.start']]) {
  test(`handler ${path}: SERVER_AGENT (or unknown) goes to admitCommandRow('${id}') first; no rainbow coordinator, wait or file write before it`, () => {
    const block = routeBlock(path);
    const call = block.indexOf(`commandAdmission.admitCommandRow(commandRow('${id}'), account, body)`);
    assert.ok(call > 0, `${path} calls the one admission`);
    const before = block.slice(0, call);
    for (const banned of ['readCharacterControllerStatus', 'loadCanonicalConfig', 'readPublicState', 'writeJsonAtomic', 'saveGrindTarget',
      'awaitLiveRevision', 'withLegacyHandlerNativeWaitPermit', 'queueManualRainbowIntent', 'queuePageOpenHubReturn', 'sql('])
      assert.equal(before.includes(banned), false, `${path}: ${banned} before the admission`);
    assert.equal(block.includes('queueManualRainbowIntent'), false, `${path}: the old rainbow coordinator is unreachable`);
    if (path !== '/api/world-map-teleport') assert.match(before, /capability\?\.controller !== OPENKORE_OWNER/, 'only a cached OPENKORE character takes the legacy branch');
  });
}

test('connect loads the cache and the relay pushes update it (dashboard wiring)', async () => {
  assert.match(dashboard, /sessionCapabilities\.connect\(account\)/);
  assert.match(dashboard, /sessionCapabilities\.accept\(event\)/);
  assert.match(dashboard, /enqueue: \(account, charId, body, payload\) => queueOwnershipCommand\(account, charId, body, payload\),/);
  const instancesRoot = mkdtempSync(fileURLToPath(new URL('../../r3-d31-hunt-', import.meta.url)));
  try {
    const options = { instancesRoot, accountId: AID, characterId: CID };
    const config = defaultCanonicalConfig();
    config.combat.attack.distance = 7;
    config.combat.attack.maxDistance = 9;
    const path = canonicalConfigPath(instancesRoot, AID, CID);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(config));
    let deps;
    class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
    const begin = dashboard.indexOf('const commandAdmission = createCommandAdmission(');
    const end = dashboard.indexOf('\nconst commandRow =', begin);
    const builder = dashboard.indexOf('async function buildCanonicalFarmRules(');
    const builderEnd = dashboard.indexOf('\nasync function nativeSupplyServicePlan(', builder);
    assert.ok(begin > 0 && end > begin && builder > 0 && builderEnd > builder);
    vm.runInNewContext(`${dashboard.slice(builder, builderEnd)}\n${dashboard.slice(begin, end)}`, {
      createCommandAdmission: value => { deps = value; return {}; }, sessionCapabilities: {},
      instancesRoot, readPreparedCanonicalConfig, HttpError, withoutMap, HUNT_FARM_BASE, resolveFarmExecutionProfile,
      loadCanonicalConfig: () => assert.fail('admission must consume prepared memory, not load config'),
      nativeSupplyPolicyCommandEnabled: true, nativeSupplyPolicy: () => ({}),
      nativeSupplyServicePlan: async () => ({ shopServiceRoute: [{ map: 'g8l_hub', x: 14, y: 19 }], shopNpcName: 'G8L_HubMerchant' }),
      nativeDeathSupplyServicePlan: async () => ({}),
    });
    await assert.rejects(deps.farmProfile(ACCOUNT), { statusCode: 503, message: 'PLAYER_CONFIG_UNAVAILABLE' });
    await prepareCanonicalConfig(options);
    config.combat.attack.distance = 8;
    writeFileSync(path, JSON.stringify(config)); // The press must use prepared 7, not the now-different disk value.
    const profile = await deps.farmProfile(ACCOUNT);
    assert.deepEqual({ skillEnabled: profile.skillEnabled, skillId: profile.skillId,
      survivalEnabled: profile.survivalEnabled, deathRecoveryEnabled: profile.deathRecoveryEnabled,
      attackDistance: profile.attackDistance, attackMaxDistance: profile.attackMaxDistance },
    { skillEnabled: false, skillId: 0, survivalEnabled: true, deathRecoveryEnabled: true,
      attackDistance: 7, attackMaxDistance: 9 });
    assert.equal(profile.targetMap, undefined, 'the prepared farm profile carries no map');
    nativeAccepts('hunt', { intentVersion: 2, farmProfile: profile });
    await assert.rejects(deps.farmProfile({ ...ACCOUNT, accountId: AID + 1 }),
      { statusCode: 503, message: 'PLAYER_CONFIG_UNAVAILABLE' });
  } finally {
    rmSync(instancesRoot, { recursive: true, force: true });
  }
  assert.deepEqual({ ...HUNT_FARM_BASE }, { skillEnabled: undefined, skillId: 0, survivalEnabled: true, deathRecoveryEnabled: true });
});

test('fix1 town uses the current Native revision; hunt/farm never read it', async () => {
  const r = await rig();
  await r.press('travel.town', '/api/world-map-teleport', { mapId: 'prontera', commandId: ID });
  assert.equal(r.state.inserts[0].expectedRevision, 41, 'Native replace_blocked requires command.expected_revision == record.revision');
  r.state.revision = 42;
  await r.press('travel.town', '/api/world-map-teleport', { mapId: 'g8l_hub', commandId: randomUUID(), preservePendingTeleport: true });
  assert.equal(r.state.inserts[1].expectedRevision, 42, 'no saved or constant revision');
  assert.equal(r.state.revisionReads, 2);
  await r.press('farm.start', '/api/automation', { action: 'start', commandId: randomUUID() });
  await r.press('hunt.target', '/api/grind-target', { mapId: 'pay_fild01', commandId: randomUUID() });
  assert.equal(r.state.revisionReads, 2, 'hunt/farm use M5 only, not the world mirror');
  assert.deepEqual(r.state.sql, ['policy', 'allowlist', 'INSERT', 'INSERT', 'INSERT', 'INSERT']);
});

test('fix1 town cannot silently substitute zero when the current revision is unavailable', async () => {
  for (const revision of [null, undefined, NaN, -1, '41']) {
    const r = await rig();
    r.state.revision = revision;
    await refused(r.press('travel.town', '/api/world-map-teleport', { mapId: 'prontera', commandId: ID }), 503, 'PLAYER_STATE_UNAVAILABLE', 'refused');
    assert.deepEqual(r.state.inserts, []);
  }
});

test('fix1 dashboard town revision wiring copies only a healthy accepted mirror field; missing/gapped/down fails closed', async () => {
  const begin = dashboard.indexOf('const commandAdmission = createCommandAdmission(');
  const end = dashboard.indexOf('\nconst commandRow =', begin);
  let deps, mirrorReads = 0, snapshotReads = 0;
  const read = cid => { assert.equal(cid, CID); mirrorReads += 1; return mirror; };
  const relay = { healthy: true, position: read }, live = { mirror: read };
  let mirror = { f: { rev: 81 } };
  vm.runInNewContext(dashboard.slice(begin, end), {
    createCommandAdmission: value => { deps = value; return {}; }, sessionCapabilities: {},
    stateSseBroker: { relay, live }, Number,
    pushReadModel: { snapshot() { snapshotReads += 1; throw new Error('no world snapshot'); } },
  });
  assert.equal(deps.currentRevision(ACCOUNT), 81);
  mirror.f.rev = 82;
  assert.equal(deps.currentRevision(ACCOUNT), 82);
  for (const unavailable of [null, { f: {} }]) {
    mirror = unavailable; // mirror() returns null while awaiting a full / after a gap.
    const r = await rig();
    const admission = createCommandAdmission({ capabilities: r.cache, currentRevision: deps.currentRevision,
      mapRow: () => ({ landing: { x: 1, y: 2 } }), enqueue: () => assert.fail('must not enqueue'),
      refuse: (statusCode, code, mark) => Object.assign(new Error(code), { statusCode, code, mark }) });
    await refused(admission.admitCommandRow(row('travel.town'), ACCOUNT, { mapId: 'prontera', commandId: ID }),
      503, 'PLAYER_STATE_UNAVAILABLE', 'refused');
  }
  relay.healthy = false;
  mirror = { f: { rev: 83 } };
  const before = mirrorReads;
  assert.equal(deps.currentRevision(ACCOUNT), null);
  assert.equal(mirrorReads, before, 'a disconnected relay cannot donate an old revision');
  assert.equal(snapshotReads, 0);
});

test('fix1 Native start_farm rejects unknown keys, wrong route type and malformed route items', () => {
  const rules = { ...PROFILE, targetMap: 'pay_fild01' };
  assert.equal(nativePayloadShape('start_farm', rules).ok, true);
  for (const [patch, klass] of [
    [{ supplyNpcNameX: 'G8L_HubMerchant' }, 'unknown_field'],
    [{ supplyServiceRoute: 'g8l_hub' }, 'invalid_field_type'],
    [{ supplyServiceRoute: [] }, 'invalid_field_type'],
    [{ supplyServiceRoute: [{ map: 'g8l_hub', x: '14', y: 19 }] }, 'invalid_field_type'],
    [{ supplyServiceRoute: [{ map: 'g8l_hub', x: 14, y: 19, extra: true }] }, 'unknown_field'],
  ]) {
    const result = nativePayloadShape('start_farm', { ...rules, ...patch });
    assert.equal(result.ok, false);
    assert.equal(result.class, klass, JSON.stringify(result));
  }
});

test('fix1 RV1: real buildCanonicalFarmRules and real execution profile pass Native strict shape for every combat profile', async () => {
  const start = dashboard.indexOf('async function buildCanonicalFarmRules(');
  const end = dashboard.indexOf('\nasync function nativeSupplyServicePlan(', start);
  for (const profile of ['MELEE_DAMAGE', 'SKILL_CAST', 'HYBRID_DAMAGE']) {
    const config = defaultCanonicalConfig();
    config.combat.profile = profile;
    if (profile !== 'MELEE_DAMAGE') {
      const skill = defaultConfigRow('attackSkill');
      skill.skill = '5';
      config.combat.skills.attackSlots = [skill];
      config.combat.attack.useWeapon = profile === 'HYBRID_DAMAGE';
    }
    const context = { Number, HttpError: Error, instancesRoot: 'unused',
      loadCanonicalConfig: async () => ({ config }), resolveFarmExecutionProfile,
      nativeSupplyPolicyCommandEnabled: true, nativeSupplyPolicy: () => ({}),
      nativeSupplyServicePlan: async () => ({ shopServiceRoute: [{ map: 'g8l_hub', x: 14, y: 19 }], shopNpcName: 'G8L_HubMerchant' }),
      nativeDeathSupplyServicePlan: async () => ({}) };
    const build = vm.runInNewContext(`(${dashboard.slice(start, end)})`, context);
    const farmProfile = withoutMap(await build(ACCOUNT, HUNT_FARM_BASE));
    for (const [action, payload] of [
      ['hunt', { intentVersion: 2, farmProfile }],
      ['world_map_teleport', { intentVersion: 2, targetMap: 'pay_fild01', kind: 'farm', anchorX: 0, anchorY: 0, farmProfile }],
    ]) nativeAccepts(action, payload);
  }
});

test('fix1 RV3: a stale OPENKORE cache followed by a SERVER_AGENT controller returns 503 without legacy enqueue/wait', async () => {
  let queued = 0, waited = 0, reads = 0;
  class HttpError extends Error { constructor(statusCode, code, _retry, publicCode, admission) { super(code); Object.assign(this, { statusCode, code, publicCode, admission }); } }
  const context = { request: { method: 'POST' }, response: {}, url: { pathname: '/api/automation' }, account: ACCOUNT,
    requestBody: async () => ({ action: 'start', commandId: ID }), sessionCapabilities: { read: () => ({ controller: 'OPENKORE' }) },
    OPENKORE_OWNER: 'OPENKORE', SERVER_AGENT_OWNER: SERVER_AGENT, HttpError, Number,
    readCharacterControllerStatus: async () => { reads += 1; return { available: true, controller: SERVER_AGENT }; },
    withLegacyHandlerNativeWaitPermit: async (_a, _b, fn) => { waited += 1; return fn(); },
    queueCanaryAutomation: async () => { queued += 1; return {}; }, json: (_res, status, body) => ({ status, body }) };
  const handler = vm.runInNewContext(`(async () => { ${routeBlock('/api/automation')} })`, context);
  await assert.rejects(handler(), error => error.statusCode === 503 && error.code === 'PLAYER_STATE_UNAVAILABLE' && error.admission === 'refused');
  assert.equal(reads, 1);
  assert.equal(queued, 0);
  assert.equal(waited, 0);
});

test('fix1 refusal scan and the single reason table cover the new admission module', () => {
  const text = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/reason-text.json', import.meta.url), 'utf8'));
  const codes = refusedCodes().map(entry => entry.code);
  for (const code of ['invalid_destination', 'command_not_registered', 'CHARACTER_REQUIRED']) {
    assert.ok(codes.includes(code), `scanner misses ${code}`);
    assert.ok(text.text[code], `single table misses ${code}`);
  }
  assert.ok(refusedSites().filter(site => site.marker === 'command-admission').length >= 11);
});
