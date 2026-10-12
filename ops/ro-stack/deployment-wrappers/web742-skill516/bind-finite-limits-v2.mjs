import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.bind-finite-limits-v2',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),R=path.dirname(path.dirname(D));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const put=(name,v)=>fs.writeFileSync(D+'/'+name,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
// Capacity limits are supplied by the approved release input, not a second seal pass.
const limitsIndex=process.argv.indexOf('--limits');
assert.ok(limitsIndex<0 || process.argv[limitsIndex+1]&&!process.argv[limitsIndex+1].startsWith('--'),'APPROVED_ARCHIVE_LIMITS_FILE_REQUIRED');
const limitsFile=limitsIndex<0?path.join(D,'archive-limits.json'):path.resolve(process.argv[limitsIndex+1]),cap=read(limitsFile);
assert.deepEqual(Object.keys(cap).sort(),['objects','physical_bytes','references']);
assert.ok(Object.values(cap).every(n=>Number.isSafeInteger(n)&&n>0),'INVALID_ARCHIVE_LIMITS');
const carryFile=R+'/hunt-cycle-e783-postbuild-capacity-plan-20261012.json',carry=read(carryFile);
const budget=carry.accounting.newReleaseSealApplyRecoveryBrowserReserve;
assert.ok(cap.physical_bytes<budget,'ARCHIVE_LIMIT_EXCEEDS_CARRY_BUDGET');
const old=read(D+'/bound-inputs.json'),contract=read(old.inputs.contractFile);
assert.equal(contract.rollover.archive_limits,undefined);
contract.rollover.archive_limits=cap;
put('successor-seal-contract-capped-v2.json',contract);
const inputs={...old.inputs,contractFile:D+'/successor-seal-contract-capped-v2.json',
  contractSha256:ref(D+'/successor-seal-contract-capped-v2.json').sha256};
const {loadKrmSealBinding}=await import('file:///C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline/ops/ro-stack/krm-release-identity.mjs');
loadKrmSealBinding(inputs);
put('bound-inputs-capped-v2.json',{...old,inputs,archive_limits:cap,approved_archive_limits:ref(limitsFile)});
put('finite-seal-capacity-plan-v2.json',{schema:'storage-plan-v1',operation:'seal',owner:inputs.owner,
 outputRoot:D+'/sealed',scope:'NON_PRODUCTION',freeBytes:0,
 files:[],extraBytes:carry.extraBytes,
 evidenceContract:'REFERENCE_ONLY_V1',referenceVerification:'PASS',previousBytes:728403724,
 notes:'Conservative full-chain carry budget retained. Formal seal checks actual archive usage against approved maxima before writing; no preliminary seal is run.',
 accounting:{carry_plan:ref(carryFile),approved_archive_limits:ref(limitsFile),
  single_new_seal_cap:cap.physical_bytes,
  later_apply_recovery_browser_reserve:budget-cap.physical_bytes,
  shared_metadata:carry.accounting.sharedToolWebMetadataReserve,
  conservative_prior_carry:carry.accounting.priorConservativeCarry,
  aggregate_projected_bytes:carry.extraBytes,cleanupCredit:0,allocatedPeak:'NOT_MEASURED'}});
console.log(JSON.stringify({result:'FINITE_LIMITS_BOUND',limits:cap,inputs:ref(D+'/bound-inputs-capped-v2.json'),
 capacityPlan:ref(D+'/finite-seal-capacity-plan-v2.json'),productionTouched:false}));

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
