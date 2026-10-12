import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.prepare-apply-capacity',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),R=path.dirname(path.dirname(D));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const receipt=read(D+'/seal-reader-receipt.json'),bundle=read(receipt.bundle.path),release=read(receipt.cutover.path);
const carryFile=R+'/hunt-cycle-e783-postbuild-capacity-plan-20261012.json',carry=read(carryFile);
assert.equal(bundle.archive_plan.physical_bytes,521308356);assert.equal(ref(receipt.bundle.path).sha256,receipt.bundle.sha256);
const files=bundle.archive_plan.files.map(r=>({path:'bundle/'+r.path,bytes:r.bytes,
 sha256:r.path==='bundle.json'?receipt.bundle.sha256:r.sha256}));
const copyBytes=files.reduce((n,r)=>n+r.bytes,0);assert.equal(copyBytes,bundle.archive_plan.physical_bytes);
const plan={schema:'storage-plan-v1',operation:'seal',owner:release.owner_task_id,
 outputRoot:'C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/krm-transactions/'+release.release_id,
 scope:'PRODUCTION',freeBytes:0,files,extraBytes:carry.extraBytes-bundle.archive_plan.physical_bytes-copyBytes,
 evidenceContract:'REFERENCE_ONLY_V1',referenceVerification:'PASS',previousBytes:728403724,
 notes:'Copy exactly verified finite new seal via formal apply. Existing external seal is reflected in fresh free space, its real521308356 bytes deducted from new release future ceiling. Other unmeasured/unknown ceilings retained; no cleanup credit. This capacity plan grants no Production operation.',
 accounting:{carry_plan:ref(carryFile),verified_reader:ref(D+'/seal-reader-receipt.json'),
  real_existing_external_seal:bundle.archive_plan.physical_bytes,formal_transaction_bundle_copy:copyBytes,
  projected_remaining:carry.extraBytes-bundle.archive_plan.physical_bytes,
  conservative_prior_carry:carry.accounting.priorConservativeCarry,
  remaining_full_release_ceiling:carry.accounting.newReleaseSealApplyRecoveryBrowserReserve-bundle.archive_plan.physical_bytes,
  shared_metadata:carry.accounting.sharedToolWebMetadataReserve,cleanupCredit:0,allocatedPeak:'NOT_MEASURED'}};
fs.writeFileSync(D+'/apply-complete-chain-capacity-plan.json',JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({result:'APPLY_FUTURE_CAPACITY_PLAN_READY',plan:ref(D+'/apply-complete-chain-capacity-plan.json'),
 projected:plan.accounting.projected_remaining,formalBundleCopy:copyBytes,productionTouched:false}));

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
