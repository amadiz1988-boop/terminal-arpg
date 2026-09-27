import assert from 'node:assert/strict';
import { verifyDebtDecision, verifyFinalEvidence, acceptedNativeArtifactProjection, scope } from '../m1-open-acceptance-debt.mjs';

const gates = ['source','artifact','security','rollback','runtime','teleport','arrival','autoFarm','target','normalStop','idleAfterStop','noRestart','notQuarantined','openkoreZero'];
const valid = () => ({
  lease: { lease_id: scope.leaseId, owner_task_id: scope.owner, status: 'ACTIVE', promotion_mode: 'FIRST_GITHUB_FIRST_PROMOTION',
    native_deploy_git_sha: scope.nativeSha, web_deploy_git_sha: scope.webSha },
  state: { schema_version: 2, baseline_mode: 'LEGACY_PRE_GITHUB_FIRST', historical_provenance: 'UNRESOLVED',
    current_deploy_id: 'LEGACY_BOOTSTRAP_0123456789abcdef', current_web_git_sha: 'UNRESOLVED_LEGACY',
    current_native_git_sha: 'UNRESOLVED_LEGACY', legacy_bootstrap_available: true,
    first_promotion_phase: 'FIRST_PROMOTION_NATIVE_STAGE_COMPLETE', production_drift: 'OPEN',
    drift_reason: 'FIRST_PROMOTION_PENDING_FINAL_RECEIPT' },
  pending: { lease_id: scope.leaseId, owner_task_id: scope.owner,
    native_git_sha: scope.nativeSha, web_git_sha: scope.webSha },
  native: { native_git_sha: scope.nativeSha, lease_id: scope.leaseId, owner_task_id: scope.owner,
    acceptance_status: 'NATIVE_CANDIDATE_ACTIVE', runtime_health: { pass: true },
    openkore_runtime_count: 0, old_runtime_retirement: { forced: false } },
  web: { mode: 'DEPLOY', result: 'CANDIDATE_ACTIVE', deployment_result: 'COMPLETE_CANDIDATE_ACTIVE',
    PRODUCTION_FILESET_MATCHES_MANIFEST: true, owner_task_id: scope.owner, lease_id: scope.leaseId,
    rollback_performed: false },
  runtime: { pass: true, counts: { login: 1, char: 1, map: 1 }, pids: { map: 3 },
    dashboard_pid: 4, database_pid: 5, openkore_runtime_count: 0,
    procdump_process_identity: { PROCESS_IDENTITY_MATCH: 'YES', target_pid: 3 } },
  health: { STATUS: 'OK', RESULT: { healthy: true, dashboardPid: 4,
    listeners: { database: true, login: true, char: true, map: true, dashboard: true } } },
  rollbackReady: true, productionHashesMatch: true, locksClear: true,
  provenance: { web: { commit: scope.webSha }, native: { commit: scope.nativeSha } },
  accepted: { baton: scope.baton, workline: 'M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1',
    m1LocalHuntingDone: false, liveAcceptancePass: false, openDebts: [...scope.debts],
    gates: Object.fromEntries(gates.map(k => [k, { pass: true, evidence: 'fixture evidence' }])) }
});
let count = 0;
const pass = (name, mutate) => { const v=valid(); mutate?.(v); assert.equal(verifyDebtDecision(v), true); console.log(`PASS ${++count} ${name}`); };
const deny = (name, mutate, code) => { const v=valid(); mutate(v); assert.throws(() => verifyDebtDecision(v), new RegExp(code)); console.log(`PASS ${++count} ${name}`); };
pass('exact healthy candidate with only two UI debts');
pass('live acceptance false and M1 done false are accepted');
const nativeProjection={artifacts:['login','char','map'].map((name,i)=>({
  path:`.local/ro-stack/rathena/${name}-server.exe`,sha256:String(i+1).repeat(64)})),
  new_binary_sha256:'3'.repeat(64)};
assert.deepEqual(acceptedNativeArtifactProjection(nativeProjection),{
  native_binaries:nativeProjection.artifacts,current_native_binary_sha256:'3'.repeat(64)});
console.log(`PASS ${++count} accepted Native artifacts replace stale legacy state hashes`);
assert.throws(()=>acceptedNativeArtifactProjection({...nativeProjection,new_binary_sha256:'4'.repeat(64)}),
  /NATIVE_ARTIFACT_PROJECTION_INVALID/);
console.log(`PASS ${++count} mismatched map hash cannot enter accepted state`);
deny('unhealthy runtime', x => { x.runtime.pass=false; }, 'RUNTIME_UNHEALTHY');
deny('wrong Native SHA', x => { x.lease.native_deploy_git_sha='a'.repeat(40); }, 'DEPLOYED_SHA_MISMATCH');
deny('wrong Web SHA', x => { x.lease.web_deploy_git_sha='a'.repeat(40); }, 'DEPLOYED_SHA_MISMATCH');
deny('wrong owner', x => { x.lease.owner_task_id='other'; }, 'LEASE_IDENTITY_INVALID');
deny('rollback not ready', x => { x.rollbackReady=false; }, 'ROLLBACK_NOT_READY');
deny('additional required failure', x => { x.accepted.gates.security.pass=false; }, 'ACCEPTANCE_GATE_INVALID');
deny('unlisted debt', x => { x.accepted.openDebts.push('COMBAT'); }, 'ACCEPTANCE_GATE_INVALID');
deny('failed Native promotion', x => { x.native.acceptance_status='FAILED'; }, 'FAILED_NATIVE_PROMOTION');
deny('failed Web promotion', x => { x.web.result='FAILED'; }, 'FAILED_WEB_PROMOTION');
deny('hash drift', x => { x.productionHashesMatch=false; }, 'DEPLOYED_HASH_MISMATCH');
deny('source provenance drift', x => { x.provenance.native.commit='a'.repeat(40); }, 'SOURCE_PROVENANCE_FAILED');
deny('active deployment stage', x => { x.locksClear=false; }, 'ACTIVE_OR_FAILED_DEPLOYMENT_STAGE');
deny('attempt to mark acceptance pass', x => { x.accepted.liveAcceptancePass=true; }, 'ACCEPTANCE_GATE_INVALID');
deny('attempt to mark M1 done', x => { x.accepted.m1LocalHuntingDone=true; }, 'ACCEPTANCE_GATE_INVALID');
const final = () => ({ baton: scope.baton, workline: 'M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1',
  marker: { pass: true, frames: [
    { at: '2026-09-27T00:00:00Z', map: 'prt_fild01', x: 10, y: 20, marker: { x: 50, y: 60 }, screenshot: { path: 'a.png', sha256: 'a'.repeat(64) } },
    { at: '2026-09-27T00:00:01Z', map: 'prt_fild01', x: 11, y: 21, marker: { x: 51, y: 61 }, screenshot: { path: 'b.png', sha256: 'b'.repeat(64) } }] },
  playerLog: { pass: true, facts: Object.fromEntries(['FARM_ACCEPTED','ARRIVED','AUTO_FARM_STARTED','TARGET_ACQUIRED'].map(k =>
    [k, { browserText: k, authority: 'fixture command/state' }])) },
  inheritedGates: { pass: true, evidence: 'fixture' }, liveAcceptance: { pass: true, evidence: 'fixture' } });
assert.equal(verifyFinalEvidence(final()), true); console.log(`PASS ${++count} final evidence exact marker/log shape`);
const badMarker = final(); badMarker.marker.frames[1].marker.x=50; badMarker.marker.frames[1].marker.y=60;
assert.throws(() => verifyFinalEvidence(badMarker), /FINAL_UI_EVIDENCE_INCOMPLETE/); console.log(`PASS ${++count} unchanged visual marker denied`);
const badLog = final(); delete badLog.playerLog.facts.TARGET_ACQUIRED;
assert.throws(() => verifyFinalEvidence(badLog), /FINAL_UI_EVIDENCE_INCOMPLETE/); console.log(`PASS ${++count} missing factual Player LOG denied`);
console.log(`M1_OPEN_ACCEPTANCE_DEBT_TESTS_PASS=${count}`);
