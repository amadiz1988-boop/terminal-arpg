// W3 熱修 fix4（review3-sol M1、M2、m1）。跑 dashboard.mjs 的真函式（原始碼切片載入；檔案、SQL 是記憶體替身），驗：
//   M1. ensureDefaultGrindTarget 在 base-level SQL 等待期間，玩家選圖先提交 PLAYER_OVERRIDE B：舊的預設政策不得蓋回。
//   M2. 真 queueOwnershipCommand＋真 commandResultPush.readAdmission：INSERT 已提交後才 throw、重送 INSERT IGNORE=0 後
//       readAdmission 的 SELECT 失敗，都是「可能已寫入」，三個選圖分支都保留玩家選擇；pool 佇列滿／409 他人列才還原。
//   m1. 提交前已開始的舊讀取，較晚完成時不得回填 cache；rollback 同理。
// W3_HF4_STACK 可指向變異副本的 ops/ro-stack。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { commandWriteGrant, enqueueCommand, registeredQueue } from './fixtures/command-gate-runtime.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId }
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { W1_ACTION, buildW1CommandPayload, SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit }
  from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

await import('../ops/ro-stack/dashboard/supply-travel-guard.js');
const { isSupplyTravelBlocked, isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT } = globalThis.SupplyTravelGuard;

const unhandled = [];
process.on('unhandledRejection', (reason) => { unhandled.push(String(reason?.stack ?? reason)); });
after(() => assert.deepEqual(unhandled, []));

const stack = resolve(process.env.W3_HF4_STACK ?? join(import.meta.dirname, '../ops/ro-stack'));
const source = (readFileSync(join(stack, 'dashboard.mjs'), 'utf8') + '\n' + readFileSync(join(stack, 'player-settings.mjs'), 'utf8')).replaceAll('\r\n', '\n');
const { createControllerStatus } = await import(pathToFileURL(join(stack, 'persistent-agent/web-canary.mjs')).href);
const { createCommandResultPush, buildCommandView } = await import(pathToFileURL(join(stack, 'command-result-push.mjs')).href);
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source seam: ${start}`);
  return source.slice(a, b);
}
function topLevel(head) {
  const a = source.indexOf(`\n${head}`);
  assert.ok(a >= 0, `declaration: ${head}`);
  return source.slice(a + 1, source.indexOf('\n}\n', a) + 2);
}
// fix4 seams; absent in the pre-fix source (so the pre-fail run measures behaviour, not a missing seam)
const optional = head => source.includes(`\n${head}`) ? topLevel(head) : '';
const HttpError = runInNewContext(between('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const CHAR = 7, account = { accountId: 3, characterId: CHAR };
const FARM = 'pay_fild04', HUB = 'g8l_hub', OLD = 'prt_fild06', POLICY = 'prt_fild08';
const KEY = `grind:${account.accountId}`;
const farmRow = { kind: 'farm', farmSelectionAvailable: true, name: 'Field', landing: { x: 1, y: 2 } };
const hubRow = { kind: 'town', townTeleportAvailable: true, name: 'World Tree', landing: { x: 19, y: 16 } };
const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const turns = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

function nativeController({ mode = 'PERSISTENT_IDLE', map = HUB, revision = 40 } = {}) {
  return createControllerStatus({ charId: CHAR,
    stateRow: { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      runtimeState: 'ACTIVE', agentMode: mode, agentEnabled: true, revision },
    rollout: { allowed: true }, farmTarget: null, // the manual path reads the controller with includeFarmTarget:false
    liveStatus: { available: true, resident: true, fresh: true, map, phase: 'IDLE', revision },
    farmRunning: false, farmSession: null });
}

// One in-memory world: one grind-target.json (async, gateable reads), the command table behind the real
// queueOwnershipCommand, and the real commandResultPush admission read.
function world({ map = HUB, supply = false, preflight = { allowed: true }, target = { mapId: OLD, source: 'PLAYER_OVERRIDE', updatedAt: 1 } } = {}) {
  let disk = target === null ? null : JSON.stringify(target);
  let marker = null, revision = 40, holdNext = null, failNext = null;
  const db = { rows: new Map(), insert: 'ok', select: 'ok' };
  const fs = {
    path: `${account.accountId}/grind-target.json`,
    // the next readFile of the target captures the file now and finishes only when the returned gate opens
    holdNextRead() { const gate = deferred(); holdNext = gate; return gate; },
    current: () => disk === null ? null : JSON.parse(disk),
    setRaw(raw) { disk = raw; }, // fix5: a damaged file
    failNextRead(error) { failNext = error; }, // fix5: an I/O error that is not ENOENT
  };
  const readFile = async (path) => {
    assert.ok(String(path).endsWith('grind-target.json'), path);
    const content = disk;
    if (failNext) { const error = failNext; failNext = null; throw error; }
    if (holdNext) { const gate = holdNext; holdNext = null; await gate.promise; }
    else await null;
    if (content === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return content;
  };
  const farmOperations = createFarmOperationLifecycle();
  const controller = () => nativeController({ map, revision });
  const context = {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    isSupplyTravelBlocked, isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT,
    pushReadModel: { snapshot: () => ({ runtimePhase: 'IDLE' }) },
    HttpError, W1_ACTION, buildW1CommandPayload, createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId,
    randomUUID, farmOperations, commandIdPattern, Date, Number, String, JSON, Promise, Set, Map, Object, Array,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000, nativeSupplyPolicyCommandEnabled: supply,
    stoppableAgentModes: new Set(['AUTO_FARM']),
    farmMapEligibility: m => ({ map: { map: m, name: m }, farmable: true, farmSelectionAvailable: true }),
    resolveDefaultFarmTarget: () => ({ mapId: POLICY }), firstJobContent: {},
    readCharacterBaseLevel: async () => 10,
    playerWorldMapProjection: { farmRows: new Map([[FARM, farmRow]]), townRows: new Map([[HUB, hubRow]]) },
    playerWorldMapAvailability: async () => ({ maps: [{ map: FARM, buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 0 }],
      towns: [{ map: HUB, buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 0 }] }),
    readFarmMapSupplyPreflight: async () => preflight,
    ensureIdleFarmSupplyPolicy: async (_a, c) => c,
    nativeSupplyServicePlan: async () => ({}), loadNativeSupplyPolicy: async () => ({ enabled: true }),
    buildCanonicalFarmRules: async (_a, rules) => rules,
    mapRoutingIndex: { maps: {} }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE', DEFAULT_POLICY: 'DEFAULT_POLICY' },
    coordinatorDeadlineMsForRouteSteps: () => 1000,
    readFile,
    unlink: async () => {
      if (disk === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      await null; disk = null;
    },
    join: (...parts) => parts.join('/'), instancesRoot: '', instanceId: String,
    observationConfigCache: new Map(),
    persistedRelocationPath: () => 'marker',
    readPersistedRelocation: async () => marker,
    writePersistedRelocation: async (_a, targetMap, kind, extra = {}) => { marker = { characterId: CHAR, targetMap, kind, ...extra }; },
    clearPersistedRelocation: async () => { marker = null; },
    writeJsonAtomic: async (path, value) => {
      if (path === 'marker') { marker = value; return; }
      assert.ok(String(path).endsWith('grind-target.json'), path);
      await context.onTargetWrite?.(value);
      await null; disk = JSON.stringify(value); // rename
    },
    readCharacterControllerStatus: async () => controller(),
    getOwnershipStatus: async () => ({ controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT' }),
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 0, revision, hp: 100, runtimePhase: 'IDLE' }),
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map }),
    liveStatusViewOf: (_c, row) => ({ fresh: true, map, revision: row?.revision }),
    readAgentStateRow: async () => ({ revision }),
    awaitLiveRevision: async () => true,
    getOwnershipCommand: async (_a, _c, id) => {
      if (!db.rows.has(id)) throw new HttpError(404, 'command_not_found');
      return db.rows.get(id);
    },
    waitForResetCommand: async () => { throw new Error('not under test'); },
  };
  // The real SQL boundary: INSERT IGNORE + ROW_COUNT in one call; the admission view SELECT.
  const TAB = String.fromCharCode(9);
  const sql = async (statement) => {
    await null;
    if (/^\s*SELECT\b/i.test(statement)) {
      if (db.select === 'fail') throw new Error('Lost connection to MySQL server during query');
      throw new Error(`unexpected SELECT ${statement.slice(0, 60)}`);
    }
    assert.ok(statement.startsWith('INSERT IGNORE INTO persistent_agent_command'), statement);
    const id = statement.match(/VALUES \('([^']+)'/)[1];
    if (db.insert === 'queue-full') throw new Error('Queue limit reached.');
    const stored = db.rows.has(id);
    if (!stored) db.rows.set(id, { commandId: id, action: statement.match(/VALUES \('[^']+',\d+,'([^']+)'/)[1], status: 'QUEUED' });
    if (db.insert === 'commit-then-throw') throw new Error('Connection lost: The server closed the connection.');
    if (db.insert === 'resend') return '0'; // an earlier copy of this request already stored the row
    // main #296: the same call also returns LAST_INSERT_ID (the command seq) beside ROW_COUNT, tab-separated.
    return stored ? '0' : `1${TAB}${db.rows.size}`;
  };
  const push = createCommandResultPush({ sql, broker: {}, log() {},
    conflictError: () => new HttpError(409, 'idempotency_conflict', 0, 'idempotency_conflict') });
  const queue = runInNewContext([
    between('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand('),
    between('async function queueOwnershipCommand(', '\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions ('),
    'queueOwnershipCommand',
  ].join('\n'), {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, HttpError, createHash, randomUUID, activeRequestIntent,
    buildCommandView, commandWriteGrant, enqueueCommand, allocationPayload, SERVER_AGENT_OWNER, farmOperations, serviceEntryAdmission: {}, runtimeMode: 'production',
    ownershipActions: new Set(['world_map_teleport', 'prepare_farm_switch', 'start_farm', 'stop_farm']),
    rolloutGatedActions: new Set(), commandIdPattern, isKafraAction: () => false, isGachaAction: () => false,
    AUCTION_ACTIONS: {}, CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION, worldTree: { ownsAction: () => false },
    nativeSupplyPolicyCommandEnabled: false, escapeSql: text => String(text).replaceAll("'", "''"),
    stateSseBroker: { expectWake() {}, relay: { healthy: true, mirror: () => null } }, notifyPersistentAgentCommand() {},
    commandResultPush: { register: (...a) => push.register(...a), unregister: (...a) => push.unregister(...a),
      has: (...a) => push.has(...a), readAdmission: (...a) => (context.readAdmission ?? push.readAdmission)(...a) },
    ownershipCommandReadback: async (_a, _c, command) => command, recordRolloutEvent: async () => {},
    buildCanonicalFarmRules: async (_a, rules) => rules, loadNativeSupplyPolicy: async () => ({}),
    sql, databaseQueueFull, STATE_REVISION: Symbol('push-mirror.revision'),
    Number, String, Array, Object, JSON, Math, Set, Map, Promise,
  });
  context.queueOwnershipCommand = registeredQueue(queue); // the production command table grants the write
  const code = [
    optional('function normalizeGrindTarget('),
    optional('function grindTargetGeneration('),
    optional('async function commitGrindTarget('),
    optional('function commandMayBeStored('),
    topLevel('async function readGrindTarget('),
    topLevel('async function ensureDefaultGrindTarget('),
    topLevel('function refuseWhileSupplying('),
    topLevel('async function farmSelectionActivation('),
    topLevel('async function queueArrivedFarmActivation('),
    between('const teleportRequests = createTeleportRequestDedupe();', '\nasync function queuePlayerWorldMapTeleport('),
    topLevel('async function adoptWorldMapFarmTarget('),
    topLevel('async function queuePlayerWorldMapTeleport('),
    '({ readGrindTarget, ensureDefaultGrindTarget, adoptWorldMapFarmTarget, queueManualRainbowIntent, claimManualRefusal })',
  ].join('\n');
  const grindTargetCommitsDecl = source.includes('\nconst grindTargetCommits = ') ? 'const grindTargetCommits = new Map();\n' : '';
  const api = runInNewContext(grindTargetCommitsDecl + code, context);
  return { api, context, db, fs, marker: () => marker, cache: context.observationConfigCache,
    select: () => api.queueManualRainbowIntent(account, FARM, 'farm', randomUUID()) };
}
const outcome = promise => promise.then(value => ({ value }), error => ({ error }));

// ---- M1 ------------------------------------------------------------------------------------------------------
for (const before of ['missing', 'stale-default']) {
  test(`fix4 M1 ${before}：預設政策等 base-level SQL 時玩家選圖 B 已提交，舊政策不得蓋回 PLAYER_OVERRIDE`, async () => {
    const w = world({ target: before === 'missing' ? null : { mapId: 'prt_fild01', source: 'DEFAULT_POLICY', updatedAt: 1 } });
    const level = deferred(), asked = deferred();
    w.context.readCharacterBaseLevel = async () => { asked.resolve(); return level.promise; };
    // R: a controller read (includeFarmTarget:true) read the old value and waits on SQL
    const persisted = await w.api.readGrindTarget(account);
    const r = w.api.ensureDefaultGrindTarget(account, persisted);
    await asked.promise;
    // W: the player selects B, which is committed and queued
    const selected = await w.select();
    assert.equal(selected.reason, 'WORLD_MAP_TELEPORT_QUEUED');
    assert.equal(w.fs.current().source, 'PLAYER_OVERRIDE');
    level.resolve(10);
    const policy = await r;
    assert.deepEqual([w.fs.current().mapId, w.fs.current().source], [FARM, 'PLAYER_OVERRIDE'], '永久設定＝Native 要去的 B');
    assert.equal(policy?.mapId, FARM, '這次 controller 讀取也回已提交的玩家選擇');
    assert.equal((await w.api.readGrindTarget(account)).mapId, FARM, 'cache 不得被舊政策回填');
  });
}

test('fix4 M1 對照：沒有並行選圖時預設政策照常寫入', async () => {
  const w = world({ target: null });
  const policy = await w.api.ensureDefaultGrindTarget(account, await w.api.readGrindTarget(account));
  assert.deepEqual([policy.mapId, policy.source], [POLICY, 'DEFAULT_POLICY']);
  assert.deepEqual([w.fs.current().mapId, w.fs.current().source], [POLICY, 'DEFAULT_POLICY']);
  assert.equal((await w.api.readGrindTarget(account)).mapId, POLICY);
});

// ---- M2 ------------------------------------------------------------------------------------------------------
const branches = {
  ordinary: { map: HUB, action: 'world_map_teleport' },
  supply: { map: HUB, supply: true, preflight: { allowed: false, reason: 'SUPPLY_REQUIRED' }, action: 'prepare_farm_switch' },
  'same-map': { map: FARM, action: 'start_farm' },
};
for (const [name, branch] of Object.entries(branches)) {
  test(`fix4 M2 ${name}：INSERT 已提交後才 throw＝可能已寫入，保留玩家選擇 B`, async () => {
    const w = world(branch);
    w.db.insert = 'commit-then-throw';
    const result = await outcome(w.select());
    assert.match(String(result.error?.message), /Connection lost/, '保留原錯誤');
    assert.deepEqual([...w.db.rows.values()].map(row => row.action), [branch.action], 'Native 之後會撿到這筆已提交的指令');
    assert.deepEqual([w.fs.current().mapId, w.fs.current().source], [FARM, 'PLAYER_OVERRIDE'], '未知結果不得還原 A');
    assert.equal((await w.api.readGrindTarget(account)).mapId, FARM);
  });

  test(`fix4 M2 ${name}：重送 INSERT IGNORE=0 後 readAdmission 失敗＝可能已寫入，保留玩家選擇 B`, async () => {
    const w = world(branch);
    w.db.insert = 'resend'; w.db.select = 'fail';
    const result = await outcome(w.select());
    assert.match(String(result.error?.message), /Lost connection/, '真 readAdmission 的 SELECT 失敗原樣上拋');
    assert.equal(w.db.rows.size, 1);
    assert.deepEqual([w.fs.current().mapId, w.fs.current().source], [FARM, 'PLAYER_OVERRIDE']);
    assert.equal((await w.api.readGrindTarget(account)).mapId, FARM);
  });

  test(`fix4 M2 ${name} 對照：pool 佇列滿（確定未寫入）照樣還原 A`, async () => {
    const w = world(branch);
    w.db.insert = 'queue-full';
    const result = await outcome(w.select());
    assert.equal(result.error?.message, 'Queue limit reached.');
    assert.equal(w.db.rows.size, 0);
    assert.deepEqual(w.fs.current(), { mapId: OLD, source: 'PLAYER_OVERRIDE', updatedAt: 1 });
    assert.equal((await w.api.readGrindTarget(account)).mapId, OLD);
  });
}

test('fix4 M2 對照：同 UUID 是別人的列（409）＝本請求確定未寫入，還原 A', async () => {
  const w = world();
  w.db.insert = 'resend';
  w.context.readAdmission = async () => { throw new HttpError(409, 'idempotency_conflict', 0, 'idempotency_conflict'); };
  const result = await outcome(w.select());
  assert.equal(result.error?.message, 'idempotency_conflict');
  assert.equal(w.fs.current().mapId, OLD);
});

test('fix4 M2 對照：重送 IGNORE=0 但讀不到列（admission unknown）＝可能已寫入，保留 B', async () => {
  const w = world();
  w.db.insert = 'resend';
  w.context.readAdmission = async () => null;
  const result = await outcome(w.select());
  assert.equal(result.error?.message, 'COMMAND_ADMISSION_UNKNOWN');
  assert.equal(w.fs.current().mapId, FARM);
});

// ---- m1 ------------------------------------------------------------------------------------------------------
test('fix4 m1：提交期間開始讀到舊 A 的讀取，較晚完成時不得回填 cache', async () => {
  const w = world();
  let reader = null, gate = null;
  w.context.onTargetWrite = (value) => {
    if (value.mapId !== FARM || reader) return;
    gate = w.fs.holdNextRead();
    reader = w.api.readGrindTarget(account); // cache empty: opens the file before the rename
  };
  const restore = await w.api.adoptWorldMapFarmTarget(account, nativeController(), FARM, farmRow);
  assert.ok(reader, 'reader started during the commit');
  assert.equal(w.fs.current().mapId, FARM);
  gate.resolve();
  assert.equal((await reader).mapId, OLD, '並行的舊讀取本身回 A（提交前開檔）');
  await turns();
  assert.equal((await w.api.readGrindTarget(account)).mapId, FARM, 'cache 不得回填 A');
  assert.equal(typeof restore, 'function');
});

test('fix4 m1 rollback：還原期間開始讀到 B 的讀取，較晚完成時不得回填已撤銷的 B', async () => {
  const w = world();
  const restore = await w.api.adoptWorldMapFarmTarget(account, nativeController(), FARM, farmRow);
  w.cache.delete(KEY); // expired
  let reader = null, gate = null;
  w.context.onTargetWrite = (value) => {
    if (value.mapId !== OLD || reader) return;
    gate = w.fs.holdNextRead();
    reader = w.api.readGrindTarget(account);
  };
  await restore();
  assert.ok(reader);
  assert.equal(w.fs.current().mapId, OLD);
  gate.resolve();
  assert.equal((await reader).mapId, FARM);
  await turns();
  assert.equal((await w.api.readGrindTarget(account)).mapId, OLD, 'cache 不得回填已撤銷的 B');
});

test('fix4 m1 rollback 只撤自己那次：之後已提交的新選擇不被舊 rollback 蓋掉', async () => {
  const w = world();
  const restore = await w.api.adoptWorldMapFarmTarget(account, nativeController(), FARM, farmRow);
  await w.api.adoptWorldMapFarmTarget(account, nativeController(), 'pay_fild01', { ...farmRow, name: 'Other' });
  await restore();
  assert.equal(w.fs.current().mapId, 'pay_fild01');
  assert.equal((await w.api.readGrindTarget(account)).mapId, 'pay_fild01');
});

// ---- 提交區本身（補充）------------------------------------------------------------------------------------------
test('fix4 提交區按帳號序列化：先開始的提交還在讀檔時，後一個選擇等它寫完再決定，最後是後選的', async () => {
  const w = world();
  const gate = w.fs.holdNextRead();
  const first = w.api.adoptWorldMapFarmTarget(account, nativeController(), FARM, farmRow);
  await turns(3);
  const second = w.api.adoptWorldMapFarmTarget(account, nativeController(), 'pay_fild01', farmRow);
  await turns(3);
  gate.resolve();
  const [restoreFirst] = await Promise.all([first, second]);
  assert.equal(w.fs.current().mapId, 'pay_fild01');
  await restoreFirst();
  assert.equal(w.fs.current().mapId, 'pay_fild01', '先前那次的還原不得蓋掉後選的');
});

test('fix4 提交區有上限：同帳號等待中達 8 筆時新寫入在寫之前被拒，還原照樣進得去', async () => {
  const w = world();
  const gate = w.fs.holdNextRead();
  const waiting = Array.from({ length: 8 }, (_, i) =>
    w.api.adoptWorldMapFarmTarget(account, nativeController(), `pay_fild0${i}`, farmRow));
  const ninthRun = outcome(w.api.adoptWorldMapFarmTarget(account, nativeController(), 'pay_fild09', farmRow));
  gate.resolve();
  const restores = await Promise.all(waiting);
  const ninth = await ninthRun;
  assert.equal(ninth.error?.message, 'GRIND_TARGET_BUSY');
  assert.equal(ninth.error?.statusCode, 503);
  assert.equal(w.fs.current().mapId, 'pay_fild07', '被拒的第 9 筆沒有寫入');
  await restores.at(-1)();
  assert.equal(w.fs.current().mapId, 'pay_fild06');
});

// ---- fix5（review4-sol R4-M1、R4-m1）---------------------------------------------------------------------------
// R4-M1：同帳號已有 8 筆預設政策提交在等讀檔時，玩家選圖被提交區上限拒絕（GRIND_TARGET_BUSY）。這是確定未入列：
// 不得留下 relocation marker，且回應要能讓網頁結案（admission:'refused' 或 pressEnded），不能讓玩家永遠等。
for (const [name, branch] of Object.entries(branches)) {
  test(`fix5 R4-M1 ${name}：提交區滿時選圖被拒＝確定未入列，清掉 marker 並結案`, async () => {
    const w = world({ ...branch, target: null });
    const gate = w.fs.holdNextRead();
    const pending = Array.from({ length: 8 }, () => w.api.ensureDefaultGrindTarget(account, null));
    await turns(3);
    const selected = await outcome(w.select());
    gate.resolve();
    await Promise.all(pending);
    const error = selected.error;
    assert.equal(error?.message, 'GRIND_TARGET_BUSY');
    assert.equal(error?.statusCode, 503);
    assert.equal(w.db.rows.size, 0, '沒有任何指令列');
    assert.equal(w.marker(), null, '確定未入列不得留下 relocation marker');
    assert.equal(error?.manualTravelUnqueued, true, '未入列證據成立');
    assert.equal(error?.admission, 'refused', '沒有先前旅程、沒送 stop：明確拒絕，網頁照拒絕結案');
    assert.equal(w.fs.current()?.source, 'DEFAULT_POLICY', '被拒的選擇沒有寫入，等待中的預設政策照常寫');
  });
}

test('fix5 R4-M1：取消了先前旅程時，同一個 GRIND_TARGET_BUSY 不能說成拒絕，但要 pressEnded 結案（與 4xx 一致）', () => {
  const w = world();
  const busy = () => Object.assign(new HttpError(503, 'GRIND_TARGET_BUSY', 1), { refusedBeforeWrite: true, manualTravelUnqueued: true });
  const conflict = () => Object.assign(new HttpError(409, 'WORLD_MAP_BUSY'), { manualTravelUnqueued: true });
  const shape = error => ({ admission: error.admission, pressEnded: error.pressEnded === true });
  for (const hadPrevious of [false, true])
    assert.deepEqual(shape(w.api.claimManualRefusal(busy(), hadPrevious)), shape(w.api.claimManualRefusal(conflict(), hadPrevious)),
      `hadPrevious=${hadPrevious}`);
  assert.equal(w.api.claimManualRefusal(busy(), true).pressEnded, true);
  // 一般的 503（沒有「寫入前就被拒」的證據）照舊：不結案、不算拒絕
  const other = w.api.claimManualRefusal(Object.assign(new HttpError(503, 'SOMETHING_ELSE'), { manualTravelUnqueued: true }), true);
  assert.deepEqual(shape(other), { admission: undefined, pressEnded: false });
});

test('fix5 R4-M1：GRIND_TARGET_BUSY 的 503 回應帶 code，網頁有中文白話', () => {
  const codes = runInNewContext(between('const PLAYER_REFUSAL_CODES = new Set([', '\nfunction playerRefusalCode') + '\n' +
    topLevel('function playerRefusalCode(') + '\nplayerRefusalCode', { Set, String });
  assert.deepEqual({ ...codes(new HttpError(503, 'GRIND_TARGET_BUSY', 1), 503) }, { code: 'GRIND_TARGET_BUSY' });
  // main #296: one reason table (reason-text.json → generated block in state-delta.js); ask the page's real lookup.
  const page = { setTimeout, clearTimeout, AbortController, console };
  page.globalThis = page;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: page});
  const text = page.StateDelta.knownReasonText('GRIND_TARGET_BUSY');
  assert.match(String(text), /^[^A-Za-z]*[一-鿿][^A-Za-z]*$/, 'state-delta.js 要有中文句子');
  assert.equal(page.StateDelta.automationReasonText('GRIND_TARGET_BUSY', '伺服器操作失敗'), text, '畫面用這一句，不是伺服器的通用訊息');
});

// R4-m1：grind-target.json 損毀（JSON 解析失敗）時，提交區跟 readGrindTarget 一樣當作沒有設定，預設政策能寫回有效值。
test('fix5 R4-m1：損毀的 grind-target.json 由預設政策寫回有效的 DEFAULT_POLICY', async () => {
  const w = world({ target: null });
  w.fs.setRaw('{"mapId":');
  const existing = await w.api.readGrindTarget(account);
  assert.equal(existing, null);
  const policy = await w.api.ensureDefaultGrindTarget(account, existing);
  assert.deepEqual([policy?.mapId, policy?.source], [POLICY, 'DEFAULT_POLICY']);
  assert.deepEqual([w.fs.current().mapId, w.fs.current().source], [POLICY, 'DEFAULT_POLICY'], '檔案被寫回有效值');
  assert.equal((await w.api.readGrindTarget(account)).mapId, POLICY);
});

test('fix5 R4-m1：損毀檔上玩家選圖照常提交；其他讀檔錯誤（非 ENOENT、非解析失敗）照舊拋出、不寫入', async () => {
  const w = world({ target: null });
  w.fs.setRaw('not json');
  const first = await outcome(w.api.adoptWorldMapFarmTarget(account, nativeController(), FARM, farmRow));
  assert.equal(first.error?.message, undefined, '損毀檔不得讓玩家選圖失敗');
  assert.deepEqual([w.fs.current().mapId, w.fs.current().source], [FARM, 'PLAYER_OVERRIDE']);
  w.fs.failNextRead(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));
  const failed = await outcome(w.api.adoptWorldMapFarmTarget(account, nativeController(), 'pay_fild01', farmRow));
  assert.equal(failed.error?.code, 'EACCES');
  assert.equal(w.fs.current().mapId, FARM, 'I/O 錯誤時不寫入');
});

// fix5 順序護欄：選圖先提交目標、再寫 marker；marker 寫入失敗時一定沒有指令，目標要還原（不是紅測試：改前根本還沒提交目標）。
for (const [name, branch] of Object.entries(branches)) {
  test(`fix5 ${name}：marker 寫入失敗＝確定未入列，還原 A`, async () => {
    const w = world(branch);
    w.context.writePersistedRelocation = async () => { throw new Error('EIO: marker write failed'); };
    const result = await outcome(w.select());
    assert.match(String(result.error?.message), /EIO/);
    assert.equal(w.db.rows.size, 0);
    assert.deepEqual(w.fs.current(), { mapId: OLD, source: 'PLAYER_OVERRIDE', updatedAt: 1 });
  });
}
