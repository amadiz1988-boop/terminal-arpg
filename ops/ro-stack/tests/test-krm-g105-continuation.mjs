import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {G105_UNSTARTED_CONTINUATION as p,G105_CONTINUATION_PATHS as paths,validateG105ContinuationAuthority,
 validateToolingAuthority,g105ReleaseFromSealed,assertG105RetainedTooling,assertG111BClosureAction,REPOSITORY} from '../krm-v2-authority.mjs';
import {bytesHash} from '../krm-release-data.mjs';
// Isolated authority facts only. These tests never publish or admit Production.
const fixture=()=>{
 const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,
  cutover:{bundle_sha256:p.bundle_sha256,executor_exact_sha:p.producer},executor:{sha256:p.producer_fingerprint}};
 const a={schema_version:'g105-unstarted-executor-continuation-v1',original:p,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...paths].sort(),diff_sha256:'C'.repeat(64)};
 const authority={tooling_sha:a.executor_sha,release_admissions:{[p.transaction_id]:{executor_continuation:a}}};
 const facts={head:a.executor_sha,remote_tooling_sha:a.executor_sha,clean:true,repository:REPOSITORY,fingerprint:a.fingerprint,g105_changed_paths:a.changed_paths,g105_diff_sha256:a.diff_sha256};
 return {d,a,authority,facts};
};
test('G105 isolated continuation binds original and exact new executor diff',()=>{
 const {d,a,authority,facts}=fixture();assert.deepEqual(validateG105ContinuationAuthority(d,authority,facts),a);
 for(const key of ['head','remote_tooling_sha','fingerprint','repository','clean','g105_changed_paths','g105_diff_sha256'])assert.throws(()=>validateG105ContinuationAuthority(d,authority,{...facts,[key]:false}));
 for(const edit of [x=>x.release_id='wrong',x=>x.owner_task_id='wrong',x=>x.digest='0'.repeat(64),x=>x.cutover.bundle_sha256='0'.repeat(64),x=>x.cutover.executor_exact_sha='0'.repeat(40),x=>x.executor.sha256='0'.repeat(64)]){
  const x=structuredClone(d);edit(x);assert.throws(()=>validateG105ContinuationAuthority(x,authority,facts));
 }
 for(const edit of [x=>x.schema_version='wrong',x=>x.original.producer='wrong',x=>x.executor_sha=p.producer,x=>x.changed_paths.pop(),x=>x.diff_sha256='0'.repeat(64)]){
  const x=structuredClone(authority);edit(x.release_admissions[p.transaction_id].executor_continuation);assert.throws(()=>validateG105ContinuationAuthority(d,x,facts));
 }
 assert.throws(()=>validateG105ContinuationAuthority(d,{...authority,release_admissions:{}},facts));
});
test('G105 retained tooling rejects nonallowed executor abort and helper drift',()=>{
 const sha='A'.repeat(64),files=['ops/ro-stack/krm-release-bundle.mjs','unchanged.mjs'];
 const b={executor_tooling:files.map(path=>({path,sha256:sha})),abort_tooling:['abort.mjs','lineage.mjs'].map(path=>({path,sha256:sha})),dashboard_caller_helper:{path:'helper.ps1',sha256:sha}};
 assert.equal(assertG105RetainedTooling(b,files,()=>sha),true);
 for(const bad of ['unchanged.mjs','abort.mjs','lineage.mjs','helper.ps1'])assert.throws(()=>assertG105RetainedTooling(b,files,path=>path===bad?'B'.repeat(64):sha));
 assert.throws(()=>assertG105RetainedTooling({...b,executor_tooling:[]},files,()=>sha));
});
test('G105 leaves all historical closure-only action restrictions intact',()=>{
 for(const key of ['g106_technical_closure','g112_technical_closure','g111b_technical_closure']){
  for(const action of ['health','acceptance','finalize'])assert.doesNotThrow(()=>assertG111BClosureAction({[key]:{}},action));
  for(const action of ['apply','precheck','mutation-entry','abort','resume'])assert.throws(()=>assertG111BClosureAction({[key]:{}},action));
 }
});
test('G105 actual immutable data with isolated authority preserves recovery and ACTIVE gates',{skip:!process.env.G105_TEST_SEALED_ROOT},()=>{
 const root=process.env.G105_TEST_SEALED_ROOT,b=JSON.parse(fs.readFileSync(root+'/bundle.json')),r=JSON.parse(fs.readFileSync(root+'/producer-release.json'));
 assert.equal(bytesHash(fs.readFileSync(root+'/bundle.json')),p.bundle_sha256);
 const d=g105ReleaseFromSealed(b,p.bundle_sha256,r),{a,facts}=fixture();
 assert.equal(d.executor.sha256,p.producer_fingerprint);
 const entry={status:'ACTIVE',owner_task_id:p.owner,manifest_digest:d.digest,product_version:d.cutover.product_version,post_start_recovery_accepted:true,post_start_recovery:d.database.post_start_recovery,executor_continuation:a};
 const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',tooling_sha:a.executor_sha,executor_schema:d.executor.schema_version,release_manifest_schema:d.schema_version,release_admissions:{[p.transaction_id]:entry}};
 assert.ok(validateToolingAuthority(d,authority,facts).g105_unstarted_continuation);
 for(const edit of [x=>x.status='INACTIVE',x=>x.release_admissions[p.transaction_id].status='INACTIVE',x=>delete x.release_admissions[p.transaction_id].executor_continuation,x=>x.release_admissions[p.transaction_id].post_start_recovery_accepted=false,x=>x.release_admissions[p.transaction_id].post_start_recovery.plan_sha256='0'.repeat(64)]){
  const x=structuredClone(authority);edit(x);assert.throws(()=>validateToolingAuthority(d,x,facts));
 }
 for(const edit of [x=>x.tooling.git_sha='0'.repeat(40),x=>x.owner_task_id='wrong',x=>x.producer_binding.release.sha256='0'.repeat(64),x=>x.sql[0].sha256='0'.repeat(64)]){
  const x=structuredClone(b);edit(x);assert.throws(()=>g105ReleaseFromSealed(x,p.bundle_sha256,r));
 }
 assert.throws(()=>g105ReleaseFromSealed(b,'0'.repeat(64),r));
 const changed=structuredClone(r);changed.executor.sha256='0'.repeat(64);assert.throws(()=>g105ReleaseFromSealed(b,p.bundle_sha256,changed));
});
