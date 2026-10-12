import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.concentrate-review',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),R=path.dirname(path.dirname(D));
const S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline',P='C:/Users/Administrator/ghost-island-production/ro-stack';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const put=(name,v)=>fs.writeFileSync(D+'/'+name,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const named=read(D+'/named-admission-review.json'),reader=read(D+'/seal-reader-receipt.json');
const proofFile=R+'/b5fb-081-native-abort-isolated-proof-20261011.json',proof=read(proofFile);
const changed=proof.files.filter(r=>ref(S+'/'+r.path).sha256!==r.sha256.toLowerCase()).map(r=>r.path);
assert.equal(changed.length,12);assert.equal(ref(proofFile).sha256,'eb4662c3ec522e6af2e91aedc5fda64b829263e2d6b924d29431ec31e0e9b021');
const state=read(P+'/.local/ro-stack/production-deployment-state.json');
assert.equal(state.current_deploy_id,'PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012');
assert.equal(state.deployment_lease,'RELEASED');assert.equal(state.pending_krm_transaction,null);
assert.equal(fs.existsSync(P+'/.local/ro-stack/krm-transactions/'+named.transaction),false);
const gap={schema:'hunt-current-release-recovery-proof-gap-v1',workline:'PC10_HUNT_RECOVERY_CR_SUPPLY_CYCLE_20261012',
 old_proof:ref(proofFile),old_workline:proof.workline,changed_proof_source_count:changed.length,changed_proof_sources:changed,
 formal_guard:{path:'ops/ro-stack/krm-abort.mjs',function:'verifyPublishedProof',requirements:'Same current contract workline; PASS; production_touched=false; nonempty exact current source file hashes; clean published currentV2 tooling and formal returned authority.'},
 existing_runner:{path:'ops/ro-stack/tests/test-krm-abort.mjs',workline_line:21,output_pin_lines:[93,94,95],
  old_proof_overwrite_allowed:false,current_proof_emission:'UNAVAILABLE_WITH_UNCHANGED_HARDPINS'},
 requested_minimal_action:'G124 emits real current-workline isolated rollback proof using accepted fixture/current56 source, preserves old proof and sealed936, no compiler/Production/runtime/actor operation. Avoid changing in-flight T; original proof/history remains immutable.',
 actual_abort_run:false,production_touched:false};
put('current-recovery-proof-gap.json',gap);
const common=['--production-root',P,'--owner','HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1','--transaction',named.transaction,
 '--release',reader.cutover.path,'--release-sha256',reader.cutover.sha256.toUpperCase(),
 '--bundle',reader.bundle.path,'--bundle-sha256',reader.bundle.sha256.toUpperCase()];
const packet={schema:'hunt-e783-web742-concentrated-admission-recovery-v1',recorded_at:new Date().toISOString(),
 transaction:named.transaction,workline:gap.workline,owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
 tool:named.source,authority_parent:named.authority_parent,proposed_authority:named.authority_child,fingerprint:named.fingerprint,
 result:'SEALED_READER_PASS_PENDING_NAMED_ADMISSION_AND_CURRENT_RECOVERY_PROOF',
 native:'e783ec59ec552f70e7fe1f99b7734810302aec56',web:'74290a56ce7015c9b951f713f326bd6625ef9e22',
 config_source:'fe8a0504ed65ef41474e1a030fdab405b63d389e',config_value:[5,516],
 bundle:reader.bundle,cutover:reader.cutover,release_digest:reader.release_digest,
 refs:['tool-source-authority-verification.json','bound-inputs-capped-v2.json',
  'finite-seal-capacity-plan-v2.json','finite-seal-capacity-result-v2.json','seal-execution-v2.json',
  'seal-reader-receipt.json','named-admission-review.json','current-recovery-proof-gap.json'].map(n=>ref(D+'/'+n)),
 original_map_build:ref(R+'/hunt-cycle-e783-map-build-20261012/map-build-receipt.json'),original_native_import:reader.native_import,
 archive:reader.archive_actual,scope:reader.mutation_scope,changes:'3 payload paths; effective approved config ADOPT, current[5,516] retained',
 capacity:{projected:17838553766,free:334738202624,remaining:316899648858,cap:521335454,
  warnings:['NEW_BYTES_LIMIT','SEAL_GROWTH_LIMIT'],warnings_basis:'Conservative old ceilings plus complete remaining release reserve; actual single new seal521308356. No cleanup credit; allocated peak not measured.'},
 input_retry:{first_error:ref(D+'/seal-error.json'),reason:'64MiB cap exceeded formal metadata reserve, rejected before output creation.',
  corrected:'New capped-v2 binding uses27197 numeric metadata reserve; real second seal and reader PASS; old attempts retained.'},
 commands:{executor:S+'/ops/ro-stack/krm-release-executor.mjs',admit:['--action','v2-admit',...common],
  apply:['--action','v2-apply',...common,'--execute','true'],health:['--action','v2-health',...common,'--execute','true'],
  recovery:'Only after real owned failure: read actual journal revision/leaseId/fence, exact abort-precheck and current-workline proof, then conditional v2-abort; no guessed tuple or blind retry.'},
 pc_actions:['Adopt exact named authorityac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc and authorize original publication flow.',
  'Coordinate G124 minimal current-workline recovery proof emission; preserve tool56/sealed936/original build/import and old proof.'],
 next:'Fresh published named authority, recovery source proof, refs/preimages/control/capacity; actual v2-admit; sole HUNT apply/health; CR1 normal ammo equip and CR1/CR2 own tool+Browser cycles/restore; acceptance/finalize.',
 production_control:{current_deploy:state.current_deploy_id,fence:state.fencing_generation,lease:state.deployment_lease,
  pending:state.pending_krm_transaction,new_transaction_created:false},
 new_compiler_runs:0,postbuild_resume_again:false,import_receipt_rewritten:false,
 formal_admit_run:false,lease_acquired:false,production_touched:false,actor_commands:0,browser_acceptance:'NOT_RUN',done:false};
put('concentrated-admission-and-recovery.json',packet);
const currentPath=R+'/hunt-cycle-continuation-current.json',current=read(currentPath);
Object.assign(current,{recorded_at:packet.recorded_at,CURRENT_PHASE:'SEALED_READER_PASS_WAIT_PC_NAMED_ADMISSION_AND_CURRENT_RECOVERY_PROOF',
 blockers:['Named release missing from published authority0ddd; exact proposed authorityac6 ready.',
  'Old recovery proof has different workline and12 changed source hashes; unchanged canonical runner pins old immutable output.'],
 current_blocker_evidence:D+'/concentrated-admission-and-recovery.json',formal_inflight:false,
 first_next_action:packet.next});
current.new_release={...current.new_release,bundle:reader.bundle,cutover:reader.cutover,release_digest:reader.release_digest,
 proposed_authority:named.authority_child,seal_reader:'PASS',archive:reader.archive_actual,capacity:ref(D+'/finite-seal-capacity-result-v2.json')};
fs.writeFileSync(currentPath,JSON.stringify(current,null,2)+'\n');
console.log(JSON.stringify({result:packet.result,packet:ref(D+'/concentrated-admission-and-recovery.json'),
 gap:ref(D+'/current-recovery-proof-gap.json'),proposedAuthority:named.authority_child,productionTouched:false}));

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
