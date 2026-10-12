import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const D=path.dirname(fileURLToPath(import.meta.url)),R=path.dirname(path.dirname(D));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const put=(name,v)=>fs.writeFileSync(D+'/'+name,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const planFile=D+'/archive-plan-only-result.json',plan=read(planFile);
assert.equal(plan.production_touched,false);assert.equal(plan.output_created,false);
const p=plan.archive_plan,carryFile=R+'/hunt-cycle-e783-postbuild-capacity-plan-20261012.json',carry=read(carryFile);
assert.equal(p.files.reduce((s,r)=>s+r.bytes,0),p.physical_bytes);
assert.equal(p.objects,7615);assert.equal(p.references,7655);assert.equal(p.physical_bytes,521308257);
const cap={objects:p.objects,references:p.references,physical_bytes:p.physical_bytes+p.metadata_reserve_bytes};
const old=read(D+'/bound-inputs.json'),contract=read(old.inputs.contractFile);
assert.equal(contract.rollover.archive_limits,undefined);
contract.rollover.archive_limits=cap;
put('successor-seal-contract-capped-v2.json',contract);
const inputs={...old.inputs,contractFile:D+'/successor-seal-contract-capped-v2.json',
  contractSha256:ref(D+'/successor-seal-contract-capped-v2.json').sha256};
const {loadKrmSealBinding}=await import('file:///C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline/ops/ro-stack/krm-release-identity.mjs');
loadKrmSealBinding(inputs);
put('bound-inputs-capped-v2.json',{...old,inputs,archive_limits:cap,archive_plan:ref(planFile)});
const budget=carry.accounting.newReleaseSealApplyRecoveryBrowserReserve;
assert.equal(budget,4940890112);assert.ok(cap.physical_bytes<budget);
put('finite-seal-capacity-plan-v2.json',{schema:'storage-plan-v1',operation:'seal',owner:inputs.owner,
 outputRoot:D+'/sealed',scope:'NON_PRODUCTION',freeBytes:0,
 files:p.files,extraBytes:carry.extraBytes-p.physical_bytes,
 evidenceContract:'REFERENCE_ONLY_V1',referenceVerification:'PASS',previousBytes:728403724,
 notes:'Real formal plan-only verified the finite accepted-baseline closure. Exact objects/references; Formal plan numeric metadata headroom within existing full-chain ceiling. Prior capacity comparison reference retained; not a new measurement of the old physical seal. No history tree or runtime clone.',
 accounting:{carry_plan:ref(carryFile),finite_plan:ref(planFile),single_new_seal_forecast:p.physical_bytes,
  single_new_seal_cap:cap.physical_bytes,seal_metadata_headroom:p.metadata_reserve_bytes,
  later_apply_recovery_browser_reserve:budget-cap.physical_bytes,
  shared_metadata:carry.accounting.sharedToolWebMetadataReserve,
  conservative_prior_carry:carry.accounting.priorConservativeCarry,
  aggregate_projected_bytes:carry.extraBytes,cleanupCredit:0,allocatedPeak:'NOT_MEASURED'}});
console.log(JSON.stringify({result:'FINITE_LIMITS_BOUND',limits:cap,inputs:ref(D+'/bound-inputs-capped-v2.json'),
 capacityPlan:ref(D+'/finite-seal-capacity-plan-v2.json'),productionTouched:false}));
