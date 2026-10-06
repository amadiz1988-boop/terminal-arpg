import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bytesHash,dataHash,fixedExecutorIdentity,sealReleaseData,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {validateToolingAuthority,assertRunnerPrecheckBundle,releaseReceiptIdentity,REPOSITORY,TOOLING_REF} from '../krm-v2-authority.mjs';
import {verifySealedExecutorTooling} from '../krm-release-bundle.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url)),old='a'.repeat(40),current='b'.repeat(40),h='C'.repeat(64);
const rows=g=>g.map(r=>({path:r.path,sha256:bytesHash(r.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
// Synthetic fact inputs to the real authority and sealed-tooling consumer gates.
// This test neither publishes a source nor substitutes facts in the public CLI.
function inputs(){
  const before=fixedExecutorIdentity(root).files.map(r=>({path:r.path,bytes:fs.readFileSync(root+'/'+r.path)}));
  const after=before.map(r=>({...r,bytes:r.path==='ops/ro-stack/krm-session-runner.mjs'?
    Buffer.concat([r.bytes,Buffer.from('\n// runner-only component candidate\n')]):r.bytes}));
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'READONLY_RUNNER_CANDIDATE',owner_task_id:'component-owner',
    kind:'NATIVE_SUCCESSOR',executor:{schema_version:EXECUTOR_SCHEMA,sha256:dataHash(rows(before)),adapter:'canonical-krm-native'},
    sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:REPOSITORY,ref:'refs/heads/accepted',sha:old}])),
    predecessor:{product:{deploy_id:'accepted',fence:0,receipt_sha256:h,inventory_sha256:h,native_sha:old,asset_sha:old},
      transaction:{transaction_id:'accepted',fence:0,revision:0,status:'FINALIZED',receipt_sha256:h}},
    inventory:[{path:'ops/ro-stack/dashboard.mjs',sha256:h,size:1,source_class:'GIT_SOURCE'}],changes:[],
    private_assets:{manifest_sha256:h,package_sha256:h,required_paths:[]},
    database:{policy:'RETAIN',schema_before:h,schema_after:h,old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'retained-product',executor_exact_sha:old,
      sql_identity:h,config_identity:h,web_overlay_chain:[],mutation_scope:['WEB'],bundle_sha256:h,
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:h}}});
  const c={schema_version:'krm-runner-precheck-adoption-v1',status:'ACTIVE',actions:['precheck'],
    producer:{release_digest:release.digest,source_sha:old,fingerprint:release.executor.sha256,bundle_sha256:h},
    executing:{source_sha:current,fingerprint:dataHash(rows(after))},producer_ref:'refs/heads/retained-producer',
    producer_graph:rows(before),changed_runner_rows:rows(before).flatMap((r,i)=>r.sha256===rows(after)[i].sha256?[]:
      [{path:r.path,before_sha256:r.sha256,after_sha256:rows(after)[i].sha256}])};
  const evidence=()=>Buffer.from(JSON.stringify({schema_version:'krm-runner-precheck-compatibility-v1',result:'PASS',
    producer:c.producer,executing:c.executing,changed_runner_rows:c.changed_runner_rows,actions:c.actions}));
  const facts={repository:REPOSITORY,head:current,remote_tooling_sha:current,clean:true,fingerprint:c.executing.fingerprint,
    executor_files:rows(after),producer_ref_sha:current,producer_published:true,
    producer_graph_bytes:before,executing_graph_bytes:after,compatibility_bytes:evidence()};
  c.compatibility={path:'docs/project-control/runner-precheck-compatibility.json',sha256:bytesHash(facts.compatibility_bytes)};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
    tooling_sha:current,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,
    release_admissions:{[release.release_id]:{status:'ACTIVE',owner_task_id:release.owner_task_id,
      manifest_digest:release.digest,product_version:release.cutover.product_version,runner_precheck_adoption:c}}};
  const text=fs.readFileSync(root+'/ops/ro-stack/krm-release-bundle.mjs','utf8');
  const paths=[...text.match(/const executorFiles=\[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(m=>'ops/ro-stack/'+m[1]);
  const hashFile=p=>bytesHash(fs.readFileSync(root+'/'+p));
  const bundle={tooling:{git_sha:old},executor_tooling:paths.map(path=>({path,sha256:hashFile(path)})),
    abort_tooling:['krm-abort.mjs','krm-abort-lineage.mjs'].map(p=>({path:'ops/ro-stack/'+p,sha256:hashFile('ops/ro-stack/'+p)})),
    dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hashFile('ops/ro-stack/dashboard-caller-job.ps1')}};
  return {release,c,facts,authority,bundle,hashFile,evidence};
}
const validate=i=>validateToolingAuthority(i.release,i.authority,i.facts,{action:'precheck'});
test('formal precheck gates retain immutable producer and strict sealed tooling',async t=>{
  const i=inputs(),original=JSON.stringify(i.release),receipt=releaseReceiptIdentity(i.release);
  const identity=validate(i),adoption=assertRunnerPrecheckBundle(identity.runner_precheck_adoption,i.bundle,h);
  verifySealedExecutorTooling(i.bundle,{head:current,clean:true,hashFile:i.hashFile,adoption});
  assert.equal(identity.executor_sha,current);assert.equal(receipt.executor_sha,old);
  assert.equal(JSON.stringify(i.release),original);assert.deepEqual(releaseReceiptIdentity(i.release),receipt);
  await t.test('default changed executor remains rejected',()=>{
    const x=inputs();delete x.authority.release_admissions[x.release.release_id].runner_precheck_adoption;
    assert.throws(()=>validate(x),/EXECUTOR_EXACT_SHA_MISMATCH/);
    assert.throws(()=>verifySealedExecutorTooling(x.bundle,{head:current,clean:true,hashFile:x.hashFile}),/CHECKPOINT_CHANGED/);
    verifySealedExecutorTooling(x.bundle,{head:old,clean:true,hashFile:x.hashFile});
  });
  const cases=[
    ['inactive adoption',x=>x.c.status='INACTIVE',/ACTION/],
    ['extra action',x=>x.c.actions.push('apply'),/ACTION/],
    ['changed producer digest',x=>x.c.producer.release_digest='0'.repeat(64),/IDENTITIES/],
    ['unpublished producer',x=>x.facts.producer_published=false,/PUBLISHED_PRODUCER/],
    ['invalid published ref tip',x=>x.facts.producer_ref_sha='wrong',/PUBLISHED_PRODUCER/],
    ['unpublished consumer',x=>x.facts.remote_tooling_sha=old,/IDENTITIES/],
    ['dirty source',x=>x.facts.clean=false,/IDENTITIES/],
    ['changed consumer fingerprint',x=>x.facts.fingerprint=h,/IDENTITIES/],
    ['changed Git producer bytes',x=>x.facts.producer_graph_bytes[0].bytes=Buffer.from('altered'),/GRAPH_IDENTITY/],
    ['changed Git executing bytes',x=>x.facts.executing_graph_bytes[0].bytes=Buffer.from('altered'),/GRAPH_IDENTITY/],
    ['Git differs from worktree',x=>x.facts.executor_files[0].sha256=h,/GRAPH_SOURCE/],
    ['changed-row omission',x=>x.c.changed_runner_rows=[],/DIFF/],
    ['compatibility bytes changed',x=>x.facts.compatibility_bytes=Buffer.from('altered'),/EVIDENCE/],
    ['wrong release owner',x=>x.authority.release_admissions[x.release.release_id].owner_task_id='other',/RELEASE_NOT_ADMITTED/]
  ];
  for(const [name,mutate,error] of cases)await t.test('reject '+name,()=>{const x=inputs();mutate(x);assert.throws(()=>validate(x),error);});
  for(const action of [undefined,'inspect','admit','seal','apply','resume','health','finalize'])await t.test('reject action '+action,()=>{
    assert.throws(()=>validateToolingAuthority(i.release,i.authority,i.facts,{action}),/RUNNER_PRECHECK_ACTION/);
  });
  await t.test('reject non-runner delta even with updated admission and compatibility',()=>{
    const x=inputs(),r=x.facts.executing_graph_bytes.find(r=>r.path.endsWith('/krm-release-data.mjs'));
    r.bytes=Buffer.concat([r.bytes,Buffer.from('\n// changed engine\n')]);
    x.facts.executor_files=rows(x.facts.executing_graph_bytes);
    x.c.executing.fingerprint=x.facts.fingerprint=dataHash(x.facts.executor_files);
    x.c.changed_runner_rows=rows(x.facts.producer_graph_bytes).flatMap((r,i)=>r.sha256===x.facts.executor_files[i].sha256?[]:
      [{path:r.path,before_sha256:r.sha256,after_sha256:x.facts.executor_files[i].sha256}]);
    x.facts.compatibility_bytes=x.evidence();x.c.compatibility.sha256=bytesHash(x.facts.compatibility_bytes);
    assert.throws(()=>validate(x),/RUNNER_PRECHECK_DIFF/);
  });
  await t.test('reject bundle identity and producer checkpoint changes',()=>{
    assert.throws(()=>assertRunnerPrecheckBundle(adoption,i.bundle,'0'.repeat(64)),/PRECHECK_BUNDLE/);
    assert.throws(()=>assertRunnerPrecheckBundle(adoption,{...i.bundle,tooling:{git_sha:current}},h),/PRECHECK_BUNDLE/);
  });
  for(const r of [...i.bundle.executor_tooling,...i.bundle.abort_tooling,i.bundle.dashboard_caller_helper])
    await t.test('reject changed sealed '+r.path,()=>assert.throws(()=>verifySealedExecutorTooling(i.bundle,
      {head:current,clean:true,adoption,hashFile:p=>p===r.path?'0'.repeat(64):i.hashFile(p)}),/TOOLING_CHANGED|HELPER_CHANGED/));
  await t.test('reject dirty adopted checkpoint',()=>assert.throws(()=>verifySealedExecutorTooling(i.bundle,
    {head:current,clean:false,hashFile:i.hashFile,adoption}),/CHECKPOINT_CHANGED/));
  console.log(JSON.stringify({schema_version:'krm-runner-precheck-adoption-component-test-v1',result:'PASS',
    evidence_scope:'DIRECT_AUTHORITY_AND_FORMAL_BUNDLE_TOOLING_GATES',producer_release_unchanged:true,
    public_cli_executed:false,published_source_verified:false,production_admission:false,production_touched:false}));
});
