// Isolated Web closure. Native cancellation remains a pinned-source blocker.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { scenario } from './test-player-farm-coordinator-classification.mjs';
import { mayRetryFarmSwitch } from '../ops/ro-stack/persistent-agent/farm-map-supply-preflight.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const recoverySource = source.slice(source.indexOf('async function reconcilePersistedRelocations('),
  source.indexOf('// The coordinator deadline is route-aware'));
const persistenceSource = source.slice(source.indexOf('async function writePersistedRelocation('),
  source.indexOf('async function clearPersistedRelocation('));
const deferredSource = source.slice(source.indexOf('async function reconcileDeferredFarmRestores('),
  source.indexOf('async function reconcileRelocations('));
const account = { accountId: 1, characterId: 2 };
function fixture() {
  const f = scenario();
  let disk = null;
  const native = { status: 'ACCEPTED', reasonCode: null, receipt: null };
  const writes = [];
  Object.assign(f.context, {
    isolatedTestMode: false, persistedRelocationRecoveryRunning: new Set(),
    deferredFarmResumeRunning: new Set(), mayRetryFarmSwitch,
    readFile: async () => disk,
    writeJsonAtomic: async (path, value) => {
      if (path === '/in-memory-only') disk = JSON.stringify(value);
      else writes.push(structuredClone(value));
    },
    unlink: async () => { disk = null; },
    nativeSupplyServicePlan: async () => ({ shopNpcName: 'synthetic-shop',
      shopServiceRoute: [{ map: 'prontera', x: 10, y: 10 }] }),
    farmSwitchReachedTarget: ({ currentMap, targetMap, mode }) => currentMap === targetMap && mode === 'AUTO_FARM',
    getOwnershipStatus: async () => ({ owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      agentEnabled: true, revision: f.observation.revision, agentMode: f.observation.mode,
      targetRules: native.receipt ? { _pendingFarmSwitch: native.receipt } : {} }),
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, resident: true,
      revision: f.observation.revision, map: f.observation.map }),
    getOwnershipCommand: async (_account, _id, commandId) => {
      const call = f.calls.find(c => c.commandId === commandId);
      return call?.action === 'world_map_teleport'
        ? { status: 'REJECTED', reasonCode: 'SUPPLY_REQUIRED' }
        : { ...native, commandId };
    },
  });
  const recovery = runInNewContext(`${persistenceSource}\n${recoverySource}\n${deferredSource}\n({
    persisted: reconcilePersistedRelocations, deferred: reconcileDeferredFarmRestores })`, f.context);
  return Object.assign(f, { native, writes, recovery,
    durable: () => disk ? JSON.parse(disk) : null,
    scans: async () => {
      await recovery.persisted('2\t1\tPERSISTENT_IDLE');
      await f.api.reconcile();
    } });
}
const count = (f, action) => f.calls.filter(c => c.action === action).length;
const f = fixture();
await f.select();
const activationId = f.durable().activation.commandId;
assert.equal(f.durable().stage, 'WAIT_WORLD_MAP_ARRIVAL');
await f.scans();
for (let i = 0; i < 4; i++) await f.scans();
assert.equal(count(f, 'world_map_teleport'), 1);
assert.equal(count(f, 'prepare_farm_switch'), 1);
assert.equal(f.durable().activation.commandId, activationId);
assert.equal(f.durable().maintenance.phase, 'WAITING');
assert.equal(f.durable().maintenance.payload.farmRules.targetMap, 'pay_fild04');
assert.equal(f.durable().maintenance.payload.shopNpcName, 'synthetic-shop');
assert.equal(mayRetryFarmSwitch({ attempts: 0, retryAfter: 0, attemptRevision: 7 }, 7), false);
assert.equal(mayRetryFarmSwitch({ attempts: 0, retryAfter: 0, attemptRevision: 7 }, 6), false);
assert.equal(mayRetryFarmSwitch({ attempts: 0, retryAfter: 0, attemptRevision: 7 }, 8), true);
assert.equal(mayRetryFarmSwitch(f.durable(), 999), false);

// Simulated Web restart rehydrates a waiting record, without submitting again.
f.pendingRelocations.clear();
await f.scans();
assert.equal(count(f, 'prepare_farm_switch'), 1);
f.native.reasonCode = 'SUPPLY_IN_PROGRESS';
for (let i = 0; i < 3; i++) await f.scans();
assert.equal(f.calls.length, 2);
f.native.reasonCode = null;
f.native.status = 'CONFIRMED';
await f.scans();
assert.ok(f.durable(), 'command confirmation alone is not arrival');
Object.assign(f.observation, { map: 'pay_fild04', mode: 'AUTO_FARM', revision: 8 });
await f.scans();
await f.scans();
assert.equal(f.durable(), null);
assert.equal(f.pendingRelocations.size, 0);
assert.equal(f.writes.length, 1, 'one authoritative completion projection');
assert.equal(f.writes[0].source, 'PLAYER_OVERRIDE');
assert.equal(f.calls.length, 2, 'Native completion must not cause another Web teleport/start');

const blocked = fixture();
await blocked.select(); await blocked.scans();
blocked.native.receipt = { targetMap: 'pay_fild04', stage: 'BLOCKED', reason: 'SUPPLY_RETURN_FUNDS_BLOCKED' };
for (let i = 0; i < 3; i++) await blocked.scans();
blocked.pendingRelocations.clear();
await blocked.scans();
await blocked.recovery.deferred('2\t1\t7\tpay_fild04\t{"targetMap":"pay_fild04"}');
assert.equal(blocked.calls.length, 2);
assert.equal(blocked.durable().blockedReason, 'SUPPLY_RETURN_FUNDS_BLOCKED');

const missing = fixture();
await missing.select();
missing.context.nativeSupplyServicePlan = async () => { throw new Error('SUPPLY_HOME_REQUIRED'); };
for (let i = 0; i < 3; i++) await missing.scans();
assert.equal(missing.calls.length, 1);
assert.equal(missing.durable().blockedReason, 'SUPPLY_HOME_REQUIRED');

const noLanding = fixture();
await noLanding.select();
delete noLanding.context.playerWorldMapProjection.farmRows.get('pay_fild04').landing;
await noLanding.scans(); await noLanding.scans();
assert.equal(noLanding.calls.length, 1);
assert.equal(noLanding.durable().blockedReason, 'WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE');

const before = fixture();
await before.select();
let release, entered;
const waiting = new Promise(r => { entered = r; });
before.context.nativeSupplyServicePlan = async () => {
  entered(); await new Promise(r => { release = r; }); return {};
};
const scan = before.scans();
await waiting;
const stopping = before.api.stop(account, {}, { action: 'stop' });
release(); await Promise.all([scan, stopping]);
await before.scans();
assert.equal(before.calls.length, 1, 'Stop during context await fences maintenance submission');
assert.equal(before.durable().cancelled, true);

const stopped = fixture();
await stopped.select(); await stopped.scans();
await stopped.api.stop(account, {}, { action: 'stop' });
const afterStop = stopped.calls.length;
stopped.native.status = 'CONFIRMED';
Object.assign(stopped.observation, { map: 'pay_fild04', mode: 'AUTO_FARM', revision: 8 });
await stopped.scans();
assert.equal(stopped.calls.length, afterStop, 'no Web continuation, Native cancellation NOT asserted');
assert.equal(stopped.durable().cancelled, true);
stopped.context.farmOperations = createFarmOperationLifecycle();
await stopped.scans();
await stopped.recovery.deferred('2\t1\t8\tpay_fild04\t{"targetMap":"pay_fild04"}');
assert.equal(stopped.calls.length, afterStop, 'cancelled durable intent survives Web context reset');

// Busy replacement preserves existing admission. After explicit cancellation,
// a new legal intent may replace A; its observer cannot consume old A arrival.
const replace = fixture();
await replace.select(); await replace.scans();
replace.context.playerWorldMapProjection.farmRows.set('ver_tunn', { kind: 'farm', farmSelectionAvailable: true });
replace.context.playerWorldMapAvailability = async () => ({ maps: [{ map: 'ver_tunn', buttonState: 'AVAILABLE' }] });
const controller = { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 7 };
await assert.rejects(replace.api.select(account, controller, 'ver_tunn'), /farm_relocation_in_progress/);
await replace.api.stop(account, {}, { action: 'stop' });
await replace.api.select(account, controller, 'ver_tunn');
replace.context.getOwnershipCommand = async () => ({ status: 'CONFIRMED' });
Object.assign(replace.observation, { map: 'pay_fild04', revision: 8 });
await replace.scans();
assert.equal(count(replace, 'start_farm'), 0);
assert.equal(replace.pendingRelocations.get(2).targetMap, 'ver_tunn');

const preflight = fixture();
preflight.context.readFarmMapSupplyPreflight = async () => ({ allowed: false, reason: 'SUPPLY_REQUIRED' });
await preflight.select();
await preflight.scans(); await preflight.scans();
assert.equal(count(preflight, 'world_map_teleport'), 0);
assert.equal(count(preflight, 'prepare_farm_switch'), 1);

const uncertain = fixture();
await uncertain.select();
const enqueue = uncertain.context.queueOwnershipCommand;
uncertain.context.queueOwnershipCommand = async (...args) => {
  const result = await enqueue(...args);
  if (args[2].action === 'prepare_farm_switch') throw new Error('synthetic_lost_reply');
  return result;
};
await uncertain.scans();
const maintenanceId = uncertain.durable().maintenance.commandId;
uncertain.pendingRelocations.clear();
for (let i = 0; i < 3; i++) await uncertain.scans();
assert.equal(count(uncertain, 'prepare_farm_switch'), 1, 'lost enqueue response observes saved ID without resubmission');
assert.equal(uncertain.durable().maintenance.commandId, maintenanceId);

const rejected = fixture();
await rejected.select(); await rejected.scans();
rejected.native.status = 'REJECTED';
rejected.native.reasonCode = 'SUPPLY_CAPACITY_OR_ITEMS_UNRESOLVED';
for (let i = 0; i < 3; i++) await rejected.scans();
assert.equal(rejected.calls.length, 2);
assert.equal(rejected.durable().blockedReason, rejected.native.reasonCode);

const inProgress = fixture();
await inProgress.select();
inProgress.context.getOwnershipCommand = async (_account, _id, commandId) =>
  commandId === 'activation-99' ? { status: 'ACCEPTED' }
    : { status: 'REJECTED', reasonCode: 'SUPPLY_IN_PROGRESS' };
inProgress.native.receipt = { commandId: 'activation-99', targetMap: 'pay_fild04', stage: 'SELLING_AND_BUYING' };
for (let i = 0; i < 4; i++) await inProgress.scans();
assert.equal(inProgress.calls.length, 1, 'Native in-progress receipt is observed without another entry');
assert.equal(inProgress.durable().maintenance.observedCommandId, 'activation-99');

// Evidence from the explicitly dispatched immutable D candidate, not live Native.
const sha = 'dd62c0d274c695e599e0757db55d817b96126e6c';
const nativeRoot = process.env.RO_RATHENA_ROOT ?? 'C:/Users/Administrator/source/ghost-island-rathena';
const native = execFileSync('git', ['show', `${sha}:src/map/persistent_agent.cpp`],
  { cwd: nativeRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
function body(start, end) {
  const a = native.indexOf(start), b = native.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return native.slice(a, b);
}
const stop = body('void process_stop_farm(', 'void process_');
assert.match(stop, /m1_switch_active\)\s*\{\s*reject_command_reason\(command, "SUPPLY_IN_PROGRESS"/);
const prepare = body('void process_prepare_farm_switch(', 'void process_resume_paid_farm_switch(');
assert.match(prepare, /anchor_x <= 0 \|\| anchor_y <= 0/);
assert.match(prepare, /runtime->m1_switch_active = true/);
assert.match(prepare, /payload\.contains\("farmRules"\)/);
const finish = body('void m1_switch_finish_services(', 'void m1_switch_arrival(');
assert.match(finish, /runtime\.target_map = runtime\.m1_switch_target_map/);
assert.match(finish, /runtime\.supply_return_pending = true/);
const returning = body('bool process_supply_return_pending(', 'static TIMER_FUNC(persistent_agent_farm_tick)');
assert.match(returning, /pc_setpos\(sd, destination->index/);
assert.match(returning, /activate_farm_runtime\(runtime, farm_rules, true\)/);

console.log(JSON.stringify({ webRetryClosure: 'PASS', fullSupplyAcceptance: 'BLOCKED_PENDING_D',
  authority: 'ISOLATED_WEB_VM_AND_PINNED_NATIVE_SOURCE_ONLY',
  playerSelections: 1, originalTeleportSubmissions: 1, retrySubmissions: 0,
  maintenanceEntries: 1, postMaintenanceCompletionProjections: 1,
  webRetryOwner: 'reconcilePersistedRelocations',
  nativeCheckpoint: sha, nativeStopDuringSwitch: 'SUPPLY_IN_PROGRESS',
  nativeOwnsPostSupplyReturn: true, liveAcceptance: 'NOT_RUN' }, null, 2));
