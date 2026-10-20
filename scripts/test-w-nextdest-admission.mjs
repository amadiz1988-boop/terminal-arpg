// G8L-211 W-NEXTDEST (PLAN g211-supply-next-dest §4.1, §4.4; Native PR #90 N-NEXTDEST + fix1/fix2).
// A rainbow-bridge press whose answer Native owns (a farm map during a supply journey, any town) is ONE accepted command:
// memory check + the command INSERT -> 202, no stop, no reads, no wait for Native, no relocation file. Native decides and its
// terminal comes back as a push. Production source is cut out of dashboard.mjs and run in a vm; the only fake is the Native side,
// and it validates the payload with the real command contract rules (strictUnknownFields) and drops what it does not know.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { createTeleportRequestDedupe, teleportRequestId, teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { readPersistentAgentRollout } from '../ops/ro-stack/persistent-agent/rollout-gate.mjs';
import { createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { isKafraAction } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { isGachaAction, GACHA_ACTIONS } from '../ops/ro-stack/gacha-transaction.mjs';
import { AUCTION_ACTIONS } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { nativeTravelRoute, nativeTravelPayload, NEXT_DEST_INTENT_VERSION, NEXT_DEST_FARM_REASON } from '../ops/ro-stack/dashboard/next-destination.mjs';

const source = readFileSync(process.env.DASH || new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const OWNER = 'SERVER_AGENT';

// ---- the Native side: command contract rules (conf/persistent_agent_commands.json, world_map_teleport) --------------------------
// OLD = Native main before N-NEXTDEST; NEW = N-NEXTDEST (PR #90). strictUnknownFields: an unknown key is rejected before any state check.
const OLD_CONTRACT = { required: { targetMap: 'string', kind: 'string', anchorX: 'integer', anchorY: 'integer' }, optional: { supplyPolicy: 'object', farmRules: 'object' } };
const NEW_CONTRACT = { required: OLD_CONTRACT.required, optional: { ...OLD_CONTRACT.optional, intentVersion: 'integer' } };
const typeOk = (type, v) => type === 'string' ? typeof v === 'string' : type === 'integer' ? Number.isInteger(v) : type === 'object' ? v && typeof v === 'object' && !Array.isArray(v) : false;
function contractVerdict(contract, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'invalid_payload';
  for (const [key, type] of Object.entries(contract.required)) if (!Object.hasOwn(payload, key) || !typeOk(type, payload[key])) return 'invalid_payload';
  for (const [key, value] of Object.entries(payload)) {
    if (Object.hasOwn(contract.required, key)) continue;
    if (!Object.hasOwn(contract.optional, key) || !typeOk(contract.optional[key], value)) return 'invalid_payload'; // unknown_field / wrong type
  }
  if (Object.hasOwn(payload, 'intentVersion') && payload.intentVersion !== 2) return 'invalid_payload';
  return null;
}
const nativeRoot = process.env.GHOST_ISLAND_NATIVE_ROOT || process.env.NATIVE_REPO; // NATIVE_REPO = the P-GUARD / CI name
test('the pinned command contract equals the Native checkout (when GHOST_ISLAND_NATIVE_ROOT or NATIVE_REPO is set)', { skip: !nativeRoot }, () => {
  const conf = JSON.parse(readFileSync(`${nativeRoot}/conf/persistent_agent_commands.json`, 'utf8'));
  const row = conf.commands.find(c => c.action === 'world_map_teleport');
  assert.equal(row.strictUnknownFields, true);
  assert.deepEqual(row.payload, NEW_CONTRACT);
});

// ---- a fake database + Native: INSERT IGNORE, the admission SELECT, statement log ---------------------------------------------------
function fakeNative({ contract = NEW_CONTRACT, accountId = 3 } = {}) {
  const rows = new Map(), statements = [];
  const sql = async (statement) => {
    statements.push(statement);
    if (statement.includes('FROM persistent_agent_rollout_policy')) return '1\t0\t0\t1\t2026-10-20';
    if (statement.includes('FROM persistent_agent_rollout_allowlist')) return '1';
    const insert = statement.match(/^INSERT IGNORE INTO persistent_agent_command .*VALUES \('([^']+)',(\d+),'([^']+)','(.*)','([0-9a-f]{64})',(\d+),'QUEUED'/s);
    if (insert) {
      const [, commandId, charId, action, payload, hash, expectedRevision] = insert;
      if (rows.has(commandId)) return '0';
      rows.set(commandId, { commandId, charId: Number(charId), action, payload: JSON.parse(payload), hash, expectedRevision: Number(expectedRevision), status: 'QUEUED', reason: '' });
      return '1';
    }
    const admission = statement.match(/WHERE c\.command_id IN \('([^']+)'\)/);
    if (admission) {
      const row = rows.get(admission[1]);
      if (!row) return '';
      return [row.commandId, row.charId, row.action, row.expectedRevision, row.status, row.reason, '', '', '', row.hash, accountId].join('\t');
    }
    throw new Error(`unexpected statement: ${statement.slice(0, 120)}`);
  };
  // Native takes the queued row: the contract check comes before any state check (persistent_agent.cpp dispatch_commands).
  const process = (commandId) => {
    const row = rows.get(commandId), verdict = contractVerdict(contract, row.payload);
    if (verdict) { row.status = 'REJECTED'; row.reason = verdict; }
    return row;
  };
  return { rows, statements, sql, process };
}

// ---- production code under test, in a vm with only the collaborators it is allowed to have -----------------------------------------
// Native f.dest while a supply journey is pending (m1_journey_pending: own supply, the player's switch, a death return, a blocked own supply waiting for its retry), else null
const JOURNEY = { map: 'prt_fild08', by: 'auto' };
function harness({ f = { owner: OWNER, own: OWNER, mode: 'PERSISTENT_IDLE', phase: 'SUPPLY', rev: 41, resident: true, dest: JOURNEY }, enabled = true,
  contract = NEW_CONTRACT, projection = null, noMirror = false } = {}) {
  const native = fakeNative({ contract });
  const pendingRelocations = new Map(), deferredFarmResume = new Map();
  const farmOperations = createFarmOperationLifecycle();
  const writes = [], cleared = [];
  const farmRows = new Map([['pay_fild04', { kind: 'farm', farmSelectionAvailable: true, landing: { x: 120, y: 88 }, name: 'x' }],
    ['no_landing', { kind: 'farm', farmSelectionAvailable: true, name: 'y' }], ['closed_map', { kind: 'farm', farmSelectionAvailable: false }]]);
  const townRows = new Map([['prontera', { kind: 'town', townTeleportAvailable: true, landing: { x: 156, y: 191 } }], ['g8l_hub', { kind: 'town', townTeleportAvailable: true }]]);
  const stateSseBroker = { relay: { mirror: (cid) => noMirror ? null : { f, epoch: 'e1', seq: 7, cid } }, expectWake() {}, settings: { commandSource: 'web' }, byCharacter: new Map(), publish() {}, clearWake() {} };
  const commandResultPush = createCommandResultPush({ sql: native.sql, broker: stateSseBroker, log: () => {} });
  const loads = [];
  const context = {
    HttpError, OWNER, nativeNextDestEnabled: enabled, SERVER_AGENT_OWNER: OWNER, stateSseBroker, farmOperations, pendingRelocations, deferredFarmResume,
    playerWorldMapProjection: projection ?? { farmRows, townRows },
    teleportRequests: createTeleportRequestDedupe(), teleportRequestId, teleportStepCommandId, nativeTravelRoute, nativeTravelPayload, NEXT_DEST_INTENT_VERSION, NEXT_DEST_FARM_REASON,
    clearPersistedRelocation: async (account) => { cleared.push(account.accountId); },
    // the real queueOwnershipCommand, cut out below, runs on these
    sql: native.sql, readPersistentAgentRollout, randomUUID, createHash, commandResultPush, activeRequestIntent, isKafraAction, isGachaAction, AUCTION_ACTIONS,
    CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION: 'voice_message', runtimeMode: 'production', nativeSupplyPolicyCommandEnabled: true,
    loadNativeSupplyPolicy: async () => { loads.push(1); return { x: 1 }; }, recordRolloutEvent: async () => {},
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    ownershipActions: new Set(['world_map_teleport', 'stop_farm', 'prepare_farm_switch']), rolloutGatedActions: new Set(['world_map_teleport']),
    notifyPersistentAgentCommand() {}, edenCourseASequence: { sequenceId: 'x' },
    // anything else the admission might reach for must not exist: a ReferenceError fails the test
    Date, Promise, Number, String, Array, Object, Set, Map, Boolean, RegExp, JSON, Error, Math,
  };
  context.escapeSql = runInNewContext(section('function escapeSql(', '\nasync function executeSql(') + '\nescapeSql', { String });
  context.buildAgentCommandInsertSql = runInNewContext(section('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand(') + '\nbuildAgentCommandInsertSql',
    { escapeSql: context.escapeSql, isKafraAction, isGachaAction, CHAT_ACTIONS, EMOTION_ACTIONS, AUCTION_ACTIONS, Object });
  context.ownershipCommandReadback = runInNewContext(section('async function ownershipCommandReadback(', '\nfunction buildAgentCommandInsertSql(') + '\nownershipCommandReadback',
    { AUCTION_ACTIONS, Object, structuredClone });
  context.queueOwnershipCommand = runInNewContext(section('async function queueOwnershipCommand(', '\n// P2I canonical job-commit transport') + '\nqueueOwnershipCommand', context);
  const admit = runInNewContext(section('async function admitNativeDecidedTravel(', '\n}\n') + '\n}\nadmitNativeDecidedTravel', context);
  return { admit, native, pendingRelocations, deferredFarmResume, farmOperations, cleared, writes, loads, context };
}
const account = { accountId: 3, characterId: 7 };
const press = (h, mapId, kind, body = {}) => h.admit(account, mapId, kind, { commandId: randomUUID(), ...body });
const failure = (promise) => promise.then(() => null, (error) => error);

test('route table: a farm press is Native-decided exactly when Native pushes a pending journey (f.dest); a phase name is never guessed (review M2)', () => {
  const f = (mode, phase, extra = {}) => ({ owner: OWNER, own: OWNER, mode, phase, rev: 1, ...extra });
  const farm = (mirror) => nativeTravelRoute({ kind: 'farm', mapId: 'pay_fild04', mirror, owner: OWNER });
  for (const dest of [{ map: 'prt_fild08', by: 'auto' }, { map: 'prt_fild08', by: 'player' }])
    for (const [mode, phase] of [['PERSISTENT_IDLE', 'SUPPLY'], ['AUTO_FARM', 'SUPPLY'], ['AUTO_FARM', 'INVENTORY_MAINTENANCE'], ['PERSISTENT_IDLE', 'RETURN_TO_FARM'],
      ['AUTO_FARM', 'DEATH_RETURN_WAITING_COOLDOWN'], ['AUTO_FARM', 'SUPPLY_HOME_REQUIRED'], ['AUTO_FARM', 'INV_MAINT_BLOCKED'], ['AUTO_FARM', 'RECOVERY_BLOCKED']])
      assert.equal(farm(f(mode, phase, { dest })), 'native', `journey ${mode}/${phase}`);
  // the same phase names WITHOUT a journey (Native live_runtime_phase reports them for a plain AUTO_FARM too, e.g. SC_WEIGHT90; RETURN_TO_FARM is the
  // first target after a supply): Native would take its farm_interrupt branch (R0 SUPPLY_REQUIRED = "press again", or stop + teleport at once, no film)
  // and no Web step follows that answer -> the existing path, which judges the supply itself
  for (const phase of ['SUPPLY_HOME_REQUIRED', 'RECOVERY_BLOCKED', 'INVENTORY_CAPACITY_BLOCKED', 'INV_MAINT_BLOCKED', 'RETURN_TO_FARM', 'SUPPLY', 'INVENTORY_MAINTENANCE', 'AUTO_FARM', 'RECOVERING'])
    for (const dest of [null, undefined]) assert.equal(farm(f('AUTO_FARM', phase, { dest })), 'legacy', `no journey AUTO_FARM/${phase} dest=${dest}`);
  for (const phase of ['IDLE', 'FREQUENT_DEATH_STANDBY', 'RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED', 'SUPPLY_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY', 'SUPPLY'])
    assert.equal(farm(f('PERSISTENT_IDLE', phase, { dest: null })), 'legacy', `standby ${phase} without a journey`);
  for (const bad of ['', 3, {}, { by: 'auto' }, { map: '' }, [], true]) assert.equal(farm(f('AUTO_FARM', 'SUPPLY', { dest: bad })), 'legacy', `malformed dest ${JSON.stringify(bad)}`);
  assert.equal(farm(null), 'unavailable', 'no mirror: the press cannot be judged, never guess (a stop would cancel a supply)');
  assert.equal(farm({ ...f('PERSISTENT_IDLE', 'SUPPLY', { dest: JOURNEY }), owner: 'OPENKORE' }), 'legacy');
  assert.equal(farm({ ...f('PERSISTENT_IDLE', 'SUPPLY', { dest: JOURNEY }), own: 'OPENKORE' }), 'legacy');
  const town = (mirror, mapId = 'prontera') => nativeTravelRoute({ kind: 'town', mapId, mirror, owner: OWNER });
  for (const [mode, phase] of [['AUTO_FARM', 'AUTO_FARM'], ['PERSISTENT_IDLE', 'SUPPLY'], ['PERSISTENT_IDLE', 'IDLE'], ['AUTO_FARM', 'SUPPLY'], ['NAVIGATING', 'NAVIGATING']])
    assert.equal(town(f(mode, phase)), 'native', `town ${mode}/${phase}`);
  assert.equal(town(f('PERSISTENT_IDLE', 'SUPPLY'), 'g8l_hub'), 'legacy', 'the hub is the world-tree path');
  assert.equal(town(null), 'legacy', 'a town press without a mirror takes the existing path (it reads and answers by itself)');
  assert.equal(nativeTravelRoute({ kind: 'dungeon', mapId: 'x', mirror: f('PERSISTENT_IDLE', 'SUPPLY', { dest: JOURNEY }), owner: OWNER }), 'legacy');
});

test('W1: a farm map during a supply journey is ONE world_map_teleport {intentVersion:2} -> 202 shape; no stop, no read, no wait, 4 statements', async () => {
  const h = harness();
  const result = await press(h, 'pay_fild04', 'farm');
  assert.equal(result.reason, 'WORLD_MAP_NEXT_DESTINATION_QUEUED');
  assert.equal(result.targetMap, 'pay_fild04');
  assert.equal(result.command.status, 'QUEUED', 'the answer is the accepted row; the terminal is a push');
  assert.deepEqual([...h.native.rows.values()].map(r => r.action), ['world_map_teleport'], 'exactly one command, never a stop_farm');
  const [row] = [...h.native.rows.values()];
  assert.deepEqual(row.payload, { targetMap: 'pay_fild04', kind: 'farm', anchorX: 120, anchorY: 88, intentVersion: 2 },
    'no supplyPolicy / farmRules: the journey keeps its own (Native fix: farmRules -> FARM_INTENT_INVALID)');
  assert.equal(row.expectedRevision, 41, 'the mirror revision (Native does not compare it for a journey)');
  assert.deepEqual(h.loads, [], 'queueOwnershipCommand did not read the supply policy for a v2 command');
  // statements: rollout policy + allowlist (the existing gate), the INSERT, the admission SELECT; nothing reads the state / live / controller
  assert.deepEqual(h.native.statements.map(s => s.includes('rollout_policy') ? 'gate' : s.includes('rollout_allowlist') ? 'gate' : s.startsWith('INSERT IGNORE') ? 'insert' : 'admission'),
    ['gate', 'gate', 'insert', 'admission']);
  assert.ok(h.native.statements.every(s => !/FROM persistent_agent_(state|live)/.test(s)), 'no state / live read');
  assert.equal(h.native.process(row.commandId).status, 'QUEUED', 'the new Native takes it (no contract refusal)');
});

test('W3: a town press while farming is one command, not a stop and a wait', async () => {
  const h = harness({ f: { owner: OWNER, own: OWNER, mode: 'AUTO_FARM', phase: 'AUTO_FARM', rev: 9 } });
  const result = await press(h, 'prontera', 'town');
  assert.equal(result.reason, 'WORLD_MAP_TELEPORT_QUEUED');
  const [row] = [...h.native.rows.values()];
  assert.deepEqual([...h.native.rows.values()].map(r => r.action), ['world_map_teleport']);
  assert.deepEqual(row.payload, { targetMap: 'prontera', kind: 'town', anchorX: 156, anchorY: 191, intentVersion: 2 });
  assert.equal(row.expectedRevision, 9);
});

test('W8: switch off = the existing path for every press (nothing admitted, nothing written)', async () => {
  const h = harness({ enabled: false });
  for (const [map, kind] of [['pay_fild04', 'farm'], ['prontera', 'town']]) assert.equal(await press(h, map, kind), null);
  assert.equal(h.native.statements.length, 0);
});

test('legacy answers: hub, a standby, farming, a foreign owner and a preserved pending teleport take the existing path', async () => {
  const idle = { owner: OWNER, own: OWNER, mode: 'PERSISTENT_IDLE', phase: 'IDLE', rev: 3 };
  assert.equal(await press(harness({ f: idle }), 'pay_fild04', 'farm'), null);
  assert.equal(await press(harness({ f: { ...idle, mode: 'AUTO_FARM', phase: 'AUTO_FARM' } }), 'pay_fild04', 'farm'), null);
  for (const phase of ['SUPPLY_HOME_REQUIRED', 'INVENTORY_CAPACITY_BLOCKED', 'RETURN_TO_FARM', 'RECOVERY_BLOCKED']) {
    const h = harness({ f: { ...idle, mode: 'AUTO_FARM', phase, dest: null } });
    assert.equal(await press(h, 'pay_fild04', 'farm'), null, `AUTO_FARM/${phase} without a journey is the existing path (review M2)`);
    assert.equal(h.native.statements.length, 0);
  }
  assert.equal(await press(harness(), 'g8l_hub', 'town'), null);
  assert.equal(await press(harness({ f: { ...idle, owner: 'OPENKORE' } }), 'prontera', 'town'), null);
  const h = harness();
  assert.equal(await press(h, 'prontera', 'town', { preservePendingTeleport: true }), null);
  assert.equal(h.native.statements.length, 0);
});

test('mirror missing for a farm press: 503 refused (never a guess that could stop a supply), nothing written', async () => {
  const h = harness({ noMirror: true });
  const error = await failure(press(h, 'pay_fild04', 'farm'));
  assert.equal(error?.statusCode, 503);
  assert.equal(error.message, 'PLAYER_STATE_UNAVAILABLE');
  assert.equal(error.admission, 'refused');
  assert.equal(h.native.statements.length, 0);
  assert.equal(h.pendingRelocations.size, 0);
});

test('a mirror without a numeric revision cannot carry the command: 503 refused, nothing written', async () => {
  const h = harness({ f: { owner: OWNER, own: OWNER, mode: 'PERSISTENT_IDLE', phase: 'SUPPLY', resident: true, dest: JOURNEY } });
  const error = await failure(press(h, 'pay_fild04', 'farm'));
  assert.equal(error?.statusCode, 503);
  assert.equal(error.message, 'PLAYER_STATE_UNAVAILABLE');
  assert.equal(h.native.statements.length, 0);
});

test('destination checks are memory only and refuse before anything is written', async () => {
  const h = harness();
  for (const [map, kind] of [['closed_map', 'farm'], ['nowhere', 'farm'], ['pay_fild04', 'town']]) {
    const error = await failure(press(h, map, kind === 'town' ? 'town' : kind));
    assert.equal(error?.statusCode, 409, map);
    assert.equal(error.message, 'WORLD_MAP_DESTINATION_UNAVAILABLE');
    assert.equal(error.admission, 'refused');
  }
  const bad = await failure(h.admit(account, 'pay_fild04', 'farm', { commandId: 'not-a-uuid' }));
  assert.equal(bad?.statusCode, 422);
  assert.equal(bad.message, 'invalid_request_id');
  assert.equal(h.native.statements.length, 0);
});

test('a map without an authored landing sends 0,0 (Native picks the landing, fix: anchors 0,0 = server landing)', async () => {
  const h = harness();
  await press(h, 'no_landing', 'farm');
  const [row] = [...h.native.rows.values()];
  assert.equal(row.payload.anchorX, 0);
  assert.equal(row.payload.anchorY, 0);
});

test('one request id = one command: a resend or a parallel duplicate returns the stored row (database idempotency, no answer cache); another map under the same id conflicts', async () => {
  const h = harness();
  const commandId = randomUUID();
  const [a, b] = await Promise.all([h.admit(account, 'pay_fild04', 'farm', { commandId }), h.admit(account, 'pay_fild04', 'farm', { commandId })]);
  assert.equal(a.command.commandId, commandId);
  assert.equal(b.command.commandId, commandId);
  const again = await h.admit(account, 'pay_fild04', 'farm', { requestId: commandId });
  assert.equal(again.command.commandId, commandId);
  assert.equal(h.native.rows.size, 1);
  // a durable duplicate (the in-memory entry is gone after a restart): INSERT IGNORE + the hash check answer it
  const restarted = harness();
  restarted.native.rows.set(commandId, { ...[...h.native.rows.values()][0] });
  const replay = await restarted.admit(account, 'pay_fild04', 'farm', { commandId });
  assert.equal(replay.command.commandId, commandId);
  assert.equal(restarted.native.rows.size, 1);
  // the same id for another destination is a conflict the hash check finds (here no in-memory answer exists for it)
  const fresh = harness();
  fresh.native.rows.set(commandId, { ...[...h.native.rows.values()][0] });
  const other = await failure(fresh.admit(account, 'prontera', 'town', { commandId }));
  assert.equal(other?.statusCode, 409);
  assert.equal(other.message, 'idempotency_conflict');
});

test('old Native (strictUnknownFields, no intentVersion): the command is REJECTED at intake, nothing else changed, and the page has a sentence for the code', async () => {
  const h = harness({ contract: OLD_CONTRACT });
  const result = await press(h, 'pay_fild04', 'farm');
  const row = h.native.process(result.command.commandId);
  assert.equal(row.status, 'REJECTED');
  assert.equal(row.reason, 'invalid_payload', 'unknown_field is a payload refusal, decided before any state check: R0, the journey is untouched');
  assert.equal(h.native.rows.size, 1, 'no second command, no retry');
  const context = { setTimeout, clearTimeout }; context.globalThis = context;
  runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  assert.match(context.StateDelta.knownReasonText('invalid_payload'), /[一-鿿]/);
});

test('the press supersedes the Web coordinators of this character in memory only (no await on them, no relocation write)', async () => {
  const h = harness();
  h.pendingRelocations.set(7, { stage: 'WAIT_PREPARED_FARM', targetMap: 'old_map' });
  h.deferredFarmResume.set(7, { x: 1 });
  let stale = null, started;
  const running = new Promise(r => { started = r; });
  const older = h.farmOperations.run(7, async () => { started(); await new Promise(r => setImmediate(r)); try { h.farmOperations.assertCurrent(); } catch (error) { stale = error; } });
  await running;
  const result = await press(h, 'pay_fild04', 'farm');
  assert.ok(result.command, 'the press does not wait for the cancellation work');
  await older.catch(() => {});
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.equal(stale?.message, 'farm_intent_cancelled', 'an older operation of this character is superseded');
  assert.equal(h.pendingRelocations.has(7), false);
  assert.equal(h.deferredFarmResume.has(7), false);
  assert.deepEqual(h.cleared, [3], 'a stale durable relocation record cannot be resumed after a restart');
});

test('it never waits for Native: with Native silent the press still answers with the queued row', async () => {
  const h = harness();
  const answered = await Promise.race([press(h, 'pay_fild04', 'farm'), new Promise(r => setTimeout(() => r('TIMEOUT'), 500))]);
  assert.notEqual(answered, 'TIMEOUT');
  assert.equal(answered.command.status, 'QUEUED');
});

test('source: the press path owns no relocation file, no grind target, no read and no wait', () => {
  const fn = section('async function admitNativeDecidedTravel(', '\n}\n');
  for (const forbidden of ['writePersistedRelocation', 'readPersistedRelocation', 'grind-target', 'pendingRelocations.set', 'readCharacterControllerStatus',
    'readAgentStateRow', 'waitForResetCommand', 'awaitLiveRevision', 'setTimeout', 'setInterval', "action: 'stop_farm'", 'readGrindTarget', 'teleportRequests'])
    assert.ok(!fn.includes(forbidden), `the Native-decided press must not use ${forbidden}`);
  assert.match(fn, /queueOwnershipCommand\(/);
  assert.match(fn, /intentVersion|nativeTravelPayload/);
});

test('wiring: both routes ask before they read anything, and the availability read tells the page the switch', () => {
  for (const [route, kind] of [["url.pathname === '/api/grind-target'", 'farm'], ["url.pathname === '/api/world-map-teleport'", 'town']]) {
    const start = source.indexOf(route);
    assert.ok(start > 0, route);
    const block = source.slice(start, source.indexOf('\n    if (url.pathname ===', start + 10));
    const admitAt = block.indexOf('admitNativeDecidedTravel('), readAt = block.indexOf('readCharacterControllerStatus(');
    assert.ok(admitAt > 0, `${route} must call admitNativeDecidedTravel`);
    assert.ok(admitAt < readAt, `${route}: the Native-decided press is answered before the controller read`);
    assert.ok(block.includes(`'${kind}'`), `${route} passes its kind`);
    assert.match(block.slice(admitAt, admitAt + 220), /json\(\s*response,\s*202/, `${route}: 202 from the admission`);
  }
  const availability = section("if (url.pathname === '/api/farm-map-availability' && request.method === 'GET') {", "if (url.pathname === '/api/auction' && request.method === 'GET')");
  assert.match(availability, /nativeNextDestination: nativeNextDestEnabled/, 'the page learns the switch from the availability read it already makes');
});

// review m4: merging #276 adds refuseWhileSupplying(...) (town 409 during a supply) to the town route. D3-A is the opposite rule (Native accepts the town
// press during a supply), so the guard may only run AFTER the Native-decided admission, which answers 202 whenever the switch is on.
const guardAfterAdmission = (block) => {
  const admitAt = block.indexOf('admitNativeDecidedTravel('), guardAt = block.indexOf('refuseWhileSupplying(');
  return admitAt > 0 && (guardAt < 0 || admitAt < guardAt);
};
test('wiring: a supply guard added to a route (#276 merge) runs only after the Native-decided admission (review m4)', () => {
  assert.equal(guardAfterAdmission('x admitNativeDecidedTravel(a); refuseWhileSupplying(b)'), true);
  assert.equal(guardAfterAdmission('x refuseWhileSupplying(b); admitNativeDecidedTravel(a)'), false, 'the merge result that 409s a D3-A press');
  assert.equal(guardAfterAdmission('x refuseWhileSupplying(b)'), false, 'a route without the admission');
  for (const route of ["url.pathname === '/api/grind-target'", "url.pathname === '/api/world-map-teleport'"]) {
    const start = source.indexOf(route), block = source.slice(start, source.indexOf('\n    if (url.pathname ===', start + 10));
    assert.ok(guardAfterAdmission(block), `${route}: a supply guard must follow the Native-decided admission`);
  }
});

// review m7 / DECISIONS 2026-10-20: the switch and the old path go before 2026-11-15 (with I-59 and the #276 town guard); this turns red afterwards.
const FLAG_DEADLINE = Date.UTC(2026, 10, 15, 16, 0, 0); // 2026-11-16 00:00 Taiwan
const flagOverdue = (now, text) => now >= FLAG_DEADLINE && text.includes('PA_NATIVE_NEXT_DEST_ENABLED');
test('dated: the PA_NATIVE_NEXT_DEST_ENABLED switch and the old path it keeps are removed by 2026-11-15', () => {
  assert.equal(flagOverdue(FLAG_DEADLINE - 1, source), false);
  assert.equal(flagOverdue(FLAG_DEADLINE, source), true, 'after the deadline the switch must be gone');
  assert.equal(flagOverdue(FLAG_DEADLINE, 'no switch here'), false);
  const at = source.indexOf('const nativeNextDestEnabled');
  assert.ok(at > 0 && /removeBy 2026-11-15/.test(source.slice(Math.max(0, at - 700), at)), 'the declaration carries its removal date (connection rule 9)');
  assert.equal(flagOverdue(Date.now(), source), false, 'PA_NATIVE_NEXT_DEST_ENABLED and the legacy rainbow path were due out by 2026-11-15');
});

test('the destination and mirror inputs are the ones the page uses (relay mirror fields mode/phase/owner/own/rev)', () => {
  const fn = section('async function admitNativeDecidedTravel(', '\n}\n');
  assert.match(fn, /stateSseBroker\.relay\?\.mirror\(/);
  assert.match(fn, /farmRows|townRows/);
  assert.ok(existsSync(new URL('../ops/ro-stack/dashboard/next-destination.mjs', import.meta.url)));
  assert.equal(NEXT_DEST_INTENT_VERSION, 2);
});
