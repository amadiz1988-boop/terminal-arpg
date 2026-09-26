// Diagnostic characterization: a reproduced defect is not feature acceptance.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { scenario } from './test-player-farm-coordinator-classification.mjs';
import { mayRetryFarmSwitch } from '../ops/ro-stack/persistent-agent/farm-map-supply-preflight.mjs';

const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const recoverySource = source.slice(source.indexOf('async function reconcilePersistedRelocations('),
  source.indexOf('// The coordinator deadline is route-aware'));
const f = scenario();
Object.assign(f.context, {
  isolatedTestMode: false, persistedRelocationRecoveryRunning: new Set(),
  mayRetryFarmSwitch,
  getOwnershipStatus: async () => ({ targetRules: {} }),
  getOwnershipCommand: async () => ({ status: 'REJECTED', reasonCode: 'SUPPLY_REQUIRED' }),
});
const recover = runInNewContext(`${recoverySource}\nreconcilePersistedRelocations`, f.context);
await f.select();
// Simulate the real persistence serializer's defaults, not a changed revision.
Object.assign(f.durable(), { attempts: 0, retryAfter: 0, attemptRevision: null });
for (let i = 0; i < 2; i++) {
  await f.api.reconcile();
  assert.equal(f.pendingRelocations.size, 0);
  assert.ok(f.durable(), 'SUPPLY_REQUIRED leaves durable intent');
  await recover('2\t1\tPERSISTENT_IDLE');
}
assert.equal(f.calls.filter(c => c.action === 'world_map_teleport').length, 3);
assert.equal(new Set(f.calls.map(c => c.expectedRevision)).size, 1);
assert.equal(f.calls.filter(c => c.action === 'prepare_farm_switch').length, 0);
assert.equal(mayRetryFarmSwitch({ attempts: 0, retryAfter: 0, attemptRevision: 7 }, 7), true);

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

console.log(JSON.stringify({ diagnostic: 'REPRODUCED', featureAcceptance: 'BLOCKED',
  authority: 'ISOLATED_WEB_VM_AND_PINNED_NATIVE_SOURCE_ONLY',
  playerSelections: 1, teleportSubmissions: 3, retrySubmissions: 2,
  revisionCount: 1, maintenanceEntries: 0,
  webRetryOwner: 'reconcilePersistedRelocations',
  nativeCheckpoint: sha, nativeStopDuringSwitch: 'SUPPLY_IN_PROGRESS',
  nativeOwnsPostSupplyReturn: true, liveAcceptance: 'NOT_RUN' }, null, 2));
