import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {restoreKrmSealBinding} from '../krm-release-identity.mjs';
import {verifyReference} from '../krm-executor-contract.mjs';
import {HUNT_NATIVE_RECOVERY,HUNT_BOOT_RECOVERY,HUNT_POSTCOPY_RECOVERY,HUNT_RUNNING_RECOVERY} from '../krm-executor-contract.mjs';
import {verifyKrmHubConfigMode} from '../krm-release-bundle.mjs';
import {HUNT_REPAIR_CONTINUATION as p,HUNT_REPAIR_PATHS,HUNT_REPAIR_ACTIONS,REPOSITORY,TOOL_ROOT,
  validateHuntRepairAuthority,validateToolingAuthority,huntRepairReleaseFromSealed,
  assertHuntRepairRetainedTooling,verifyHuntRepairTooling,assertG111BClosureAction} from '../krm-v2-authority.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
function fixture(){
 const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,
  cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
 const a={schema_version:'hunt-repair-executor-continuation-v1',original:p,
  authorization_id:HUNT_RUNNING_RECOVERY.authorization_id,running_recovery:HUNT_RUNNING_RECOVERY,postcopy_recovery:HUNT_POSTCOPY_RECOVERY,boot_recovery:HUNT_BOOT_RECOVERY,native_recovery:HUNT_NATIVE_RECOVERY,actions:[...HUNT_REPAIR_ACTIONS],
  executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...HUNT_REPAIR_PATHS].sort(),diff_sha256:'C'.repeat(64)};
 const authority={tooling_sha:a.executor_sha,executor_fingerprint:a.fingerprint,release_admissions:{[p.transaction_id]:{executor_continuation:a}}};
 const facts={head:a.executor_sha,remote_tooling_sha:a.executor_sha,clean:true,repository:REPOSITORY,fingerprint:a.fingerprint,
  hunt_repair_changed_paths:a.changed_paths,hunt_repair_diff_sha256:a.diff_sha256};
 return {d,a,authority,facts};
}
test('HUNT repair exact continuation admits six forward actions and internal rollover only',()=>{
 const {d,a,authority,facts}=fixture();
 for(const action of HUNT_REPAIR_ACTIONS)assert.deepEqual(validateHuntRepairAuthority(d,authority,facts,action),a);
 for(const action of [...HUNT_REPAIR_ACTIONS,'rollover','mutation-entry'])assertG111BClosureAction({hunt_repair_continuation:a},action);
 for(const action of ['abort','abort-reconcile','seal','resume','close-failed','recover-runtime']){
  assert.throws(()=>validateHuntRepairAuthority(d,authority,facts,action),/HUNT_REPAIR_ACTION/);
  assert.throws(()=>assertG111BClosureAction({hunt_repair_continuation:a},action),/HUNT_REPAIR_ACTION/);
 }
});
test('HUNT repair rejects wrong original tuple consumer identity ref dirty diff and scope',()=>{
 const edits=[x=>x.d.release_id='OTHER',x=>x.d.owner_task_id='OTHER',x=>x.d.digest='0'.repeat(64),
  x=>x.d.cutover.bundle_sha256='0'.repeat(64),x=>x.d.cutover.executor_exact_sha='0'.repeat(40),x=>x.d.executor.sha256='0'.repeat(64),
  x=>x.a.original={...p,producer_release_sha256:'0'.repeat(64)},x=>x.a.authorization_id='OTHER',x=>x.a.actions.push('abort'),
  x=>x.authority.tooling_sha=p.producer,x=>x.authority.executor_fingerprint='0'.repeat(64),x=>x.a.executor_sha=p.producer,
  x=>x.facts.head=p.producer,x=>x.facts.remote_tooling_sha=p.producer,x=>x.facts.clean=false,x=>x.facts.repository='OTHER',
  x=>x.facts.fingerprint='0'.repeat(64),x=>x.facts.hunt_repair_changed_paths=[],x=>x.facts.hunt_repair_diff_sha256='0'.repeat(64),
  x=>x.a.changed_paths=['ops/ro-stack/krm-release-executor.mjs'],x=>x.a.diff_sha256='invalid'];
 for(const edit of edits){const x=fixture();edit(x);assert.throws(()=>validateHuntRepairAuthority(x.d,x.authority,x.facts,'precheck'));}
});
test('HUNT repair retains unchanged executor bytes abort files and dashboard helper',()=>{
 const h='A'.repeat(64),files=['ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-launch-ownership.mjs'];
 const bundle={executor_tooling:files.map(path=>({path,sha256:h})),abort_tooling:['krm-abort.mjs','krm-abort-lineage.mjs'].map(n=>({path:'ops/ro-stack/'+n,sha256:h})),
  dashboard_ownership:'krm-dashboard-caller-ownership-v2',dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:h}};
 assertHuntRepairRetainedTooling(bundle,files,n=>n===files[0]?'B'.repeat(64):h);
 for(const edit of [b=>b.executor_tooling.pop(),b=>b.executor_tooling.reverse(),b=>b.abort_tooling.pop(),
  b=>b.abort_tooling[0].path='other',b=>b.dashboard_ownership='other',b=>b.dashboard_caller_helper.path='other']){
  const b=structuredClone(bundle);edit(b);assert.throws(()=>assertHuntRepairRetainedTooling(b,files,()=>h));
 }
 for(const bad of [files[1],...bundle.abort_tooling.map(r=>r.path),bundle.dashboard_caller_helper.path])
  assert.throws(()=>assertHuntRepairRetainedTooling(bundle,files,n=>n===bad?'B'.repeat(64):h));
});

test('HUNT repair actual sealed bundle route preserves final release through real authority validation',
 {skip:!process.env.G124_HUNT_REPAIR_BUNDLE},()=>{
 const root=process.env.G124_HUNT_REPAIR_BUNDLE,releaseFile=process.env.G124_HUNT_REPAIR_RELEASE;
 const bytes=fs.readFileSync(path.join(root,'bundle.json'));assert.equal(digest(bytes),p.bundle_sha256);
 const bundle=JSON.parse(bytes),producerBytes=fs.readFileSync(path.join(root,'producer-release.json'));
 assert.equal(digest(producerBytes),p.producer_release_sha256);
 const releaseBytes=fs.readFileSync(releaseFile);assert.equal(digest(releaseBytes),p.release_sha256);
 const producer=JSON.parse(producerBytes),d=huntRepairReleaseFromSealed(bundle,p.bundle_sha256,producer);
 assert.deepEqual(d,JSON.parse(releaseBytes));
 const {a,authority,facts}=fixture();Object.assign(authority,{schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
  tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',executor_schema:d.executor.schema_version,release_manifest_schema:d.schema_version});
 Object.assign(authority.release_admissions[p.transaction_id],{status:'ACTIVE',owner_task_id:p.owner,manifest_digest:d.digest,product_version:d.cutover.product_version});
 const live=()=>validateToolingAuthority(d,authority,facts,'precheck');assert.deepEqual(live().hunt_repair_continuation,a);
 // Replace only remote Git transport; execute the unchanged exported bundle reader and real validators.
 const route=vm.runInNewContext('('+verifyHuntRepairTooling.toString()+')',{path,TOOL_ROOT,huntRepairReleaseFromSealed,
  assertHuntRepairRetainedTooling,canonicalLiveAuthority:live,requireFact:(ok,code)=>{if(!ok)throw Error('V2_'+code);}});
 const input={bundle,bundleHash:p.bundle_sha256,producerRelease:producer,toolingRoot:TOOL_ROOT,
  executorFiles:bundle.executor_tooling.map(r=>r.path),hashFile:n=>digest(fs.readFileSync(path.join(TOOL_ROOT,n)))};
 assert.deepEqual(route(input).hunt_repair_continuation,a);
 for(const edit of [x=>x.bundleHash='0'.repeat(64),x=>x.bundle.owner_task_id='OTHER',x=>x.bundle.tooling.git_sha='0'.repeat(40),
  x=>x.bundle.producer_binding.release.sha256='0'.repeat(64),x=>x.producerRelease.owner_task_id='OTHER',x=>x.toolingRoot=path.dirname(TOOL_ROOT)]){
  const x={...input,bundle:structuredClone(bundle),producerRelease:structuredClone(producer)};edit(x);assert.throws(()=>route(x));
 }
 facts.clean=false;assert.throws(()=>route(input),/HUNT_REPAIR_EXECUTOR/);
});

test('HUNT repair actual Hub ADOPT preserves ten current rows and rejects contract or identity drift',
 {skip:!process.env.G124_HUNT_REPAIR_BUNDLE},()=>{
 const root=process.env.G124_HUNT_REPAIR_BUNDLE,b=JSON.parse(fs.readFileSync(path.join(root,'bundle.json')));
 assert.equal(digest(fs.readFileSync(path.join(root,'bundle.json'))),p.bundle_sha256);
 const K=restoreKrmSealBinding(b,root,verifyReference).contract,prior=b.predecessor;
 const oldRef=prior.history.find(r=>r.original_path==='.local/ro-stack/krm-transactions/'+prior.transaction_id+'/bundle/bundle.json'&&r.sha256.toUpperCase()===prior.bundle_sha256.toUpperCase());
 const old=verifyReference(root,oldRef);assert.equal(verifyKrmHubConfigMode(b,old,K),true);
 const edits=[x=>x.b.config_mode='APPLY',x=>x.K.rollover.config.mode='APPLY',x=>x.K.rollover.config.value=false,
  x=>x.b.owner_task_id='OTHER',x=>x.b.tooling.git_sha='0'.repeat(40),x=>x.b.producer_binding.release.sha256='0'.repeat(64),
  x=>x.b.config_launcher_update={},x=>x.b.config.pop(),x=>x.old.config.pop(),x=>x.b.config_identity_sha256='0'.repeat(64),
  x=>x.old.config_identity_sha256='0'.repeat(64),x=>x.K.rollover.config.sha256='0'.repeat(64),
  x=>x.K.rollover.config.preimage_sha256='0'.repeat(64),x=>x.K.rollover.config.launcher_sha256='0'.repeat(64),
  x=>x.K.rollover.hub_package.targets[0].sha256='0'.repeat(64),x=>x.K.rollover.hub_package.targets[0].preimage_sha256='0'.repeat(64),
  x=>x.K.rollover.hub_package.targets[0].path='OTHER',x=>x.K.rollover.hub_package.targets.pop(),
  x=>{x.b.config[2].sha256='0'.repeat(64);x.b.config_identity_sha256=digest(JSON.stringify(x.b.config));}];
 for(const edit of edits){const x=structuredClone({b,old,K});edit(x);assert.throws(()=>verifyKrmHubConfigMode(x.b,x.old,x.K));}
 // Original APPLY contract still checks the exact transition from previous rows.
 const apply=structuredClone(b),contract=structuredClone(K),previous=structuredClone(old);
 apply.config_mode='APPLY';contract.rollover.config.mode='APPLY';
 previous.config=apply.config.map(r=>({...r,sha256:r.preimage_sha256}));
 previous.config_identity_sha256=digest(JSON.stringify(previous.config));
 contract.rollover.config.preimage_sha256=previous.config[0].sha256;
 assert.equal(verifyKrmHubConfigMode(apply,previous,contract),true);
 apply.config_mode='ADOPT';assert.throws(()=>verifyKrmHubConfigMode(apply,previous,contract),/HUNT_HUB_CONFIG_MODE/);
 apply.config_mode='APPLY';apply.config[1].sha256='0'.repeat(64);
 assert.throws(()=>verifyKrmHubConfigMode(apply,previous,contract),/HUNT_HUB_UNRELATED_CHANGE/);
});

test('HUNT successor Hub ADOPT uses authenticated own producer binding',
 {skip:!process.env.G124_HUNT_SUCCESSOR_BUNDLE},()=>{
 const root=process.env.G124_HUNT_SUCCESSOR_BUNDLE,b=JSON.parse(fs.readFileSync(path.join(root,'bundle.json')));
 const binding=restoreKrmSealBinding(b,root,verifyReference),K=binding.contract,prior=b.predecessor;
 const old=verifyReference(root,prior.history.find(r=>r.original_path==='.local/ro-stack/krm-transactions/'+prior.transaction_id+'/bundle/bundle.json'&&r.sha256.toUpperCase()===prior.bundle_sha256.toUpperCase()));
 assert.equal(verifyKrmHubConfigMode(b,old,K,binding),true);
 assert.throws(()=>verifyKrmHubConfigMode(b,old,K),/HUNT_HUB_ADOPTION_CHANGED/);
 assert.throws(()=>verifyKrmHubConfigMode(b,old,K,{...binding}),/CONTEXT_REQUIRED/);
 assert.throws(()=>verifyKrmHubConfigMode(b,old,structuredClone(K),binding),/HUNT_HUB_ADOPTION_CHANGED/);
 for(const edit of [x=>x.tooling.git_sha='0'.repeat(40),x=>x.producer_binding.release.sha256='0'.repeat(64),
   x=>x.owner_task_id='FOREIGN',x=>x.config_mode='APPLY',x=>x.config_launcher_update={},
   x=>x.config.pop(),x=>x.config_identity_sha256='0'.repeat(64),
   x=>x.config[2].sha256='0'.repeat(64)]){
   const altered=structuredClone(b);edit(altered);assert.throws(()=>verifyKrmHubConfigMode(altered,old,K,binding),/HUNT_HUB_ADOPTION_CHANGED/);
 }
 const previous=structuredClone(old);previous.config[2].sha256='0'.repeat(64);
 assert.throws(()=>verifyKrmHubConfigMode(b,previous,K,binding),/HUNT_HUB_ADOPTION_CHANGED/);
});
