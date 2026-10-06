import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {STATE,at,read,hash,verifyReference,stagesFor,adoptsStage} from '../krm-executor-contract.mjs';
import {sealReleaseData,dataHash,bytesHash,fixedExecutorIdentity,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from '../krm-release-data.mjs';
import {assertBundleRelease,evaluateRunnerReuseCandidate,consumeIsolatedRunnerReuseCandidate,TOOLING_REF,REPOSITORY}
  from '../krm-v2-authority.mjs';
import {profileValidation} from '../krm-accelerator-evidence.mjs';
import {executeIsolatedRunnerReuseCandidate} from '../krm-session-runner.mjs';
import {KRM} from '../krm-release-identity.mjs';
const sourceRoot=fileURLToPath(new URL('../../..',import.meta.url));
const oldSource='e'.repeat(40),newSource='f'.repeat(40);
const encode=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const graphRows=g=>g.map(r=>({path:r.path,sha256:bytesHash(r.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
function nativeRelease(f,fingerprint){
  const b=f.successorBundle,dir=f.successorRoot,p=b.predecessor,m=verifyReference(dir,b.manifest),old=read(at(f.oldTx,'bundle/bundle.json'));
  const inventory=[...b.native.map(x=>({...x,source_class:'NATIVE_BINARY'})),...b.files]
    .map(x=>({path:x.path,sha256:x.sha256,size:fs.statSync(at(dir,x.source)).size,source_class:x.source_class}));
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:f.opts.transactionId,owner_task_id:f.opts.owner,
    kind:'NATIVE_SUCCESSOR',executor:{schema_version:EXECUTOR_SCHEMA,sha256:fingerprint,adapter:'canonical-krm-native'},
    sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/example/'+k+'.git',
      ref:'refs/heads/accepted',sha:b.release[k==='assets'?'asset_sha':k+'_sha']}])),
    predecessor:{product:{deploy_id:p.transaction_id,fence:0,receipt_sha256:p.terminal.final_receipt.sha256,
      inventory_sha256:dataHash(old.files.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
      native_sha:old.release.native_sha,asset_sha:old.release.asset_sha},transaction:{transaction_id:p.transaction_id,
      fence:0,revision:f.oldJournal.revision,status:'FINALIZED',receipt_sha256:p.terminal.final_receipt.sha256}},inventory,changes:[],
    private_assets:{manifest_sha256:m.asset_manifest_sha256,package_sha256:m.asset_package_sha256,
      required_paths:inventory.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE').map(x=>x.path)},
    database:{policy:'EXPAND',schema_before:'a'.repeat(64),schema_after:'b'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'native-sql-config',executor_exact_sha:oldSource,
      sql_identity:dataHash(b.sql),config_identity:dataHash(b.config||[]),web_overlay_chain:[],
      mutation_scope:[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))],
      bundle_sha256:f.opts.bundleSha256,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
        preimages_sha256:dataHash(b.rollback)}}});
}
function candidate(f,{actualRunner=false}={}){
  // Complete real module graph bytes; only runner fixture comments differ.
  const beforeGraphBytes=fixedExecutorIdentity(sourceRoot).files.map(r=>({path:r.path,bytes:fs.readFileSync(at(sourceRoot,r.path))}));
  const afterGraphBytes=beforeGraphBytes.map(r=>({...r,bytes:actualRunner?
    (r.path.endsWith('/krm-session-runner.mjs')?Buffer.from(r.bytes.toString().replace(
      'inventory_paths:input.release.inventory.map(r=>r.path).sort(),',
      'inventory_paths:input.release.inventory.map(r=>r.path).sort().reverse(),')):r.bytes):
    r.path.endsWith('/krm-session-runner.ps1')||r.path.endsWith('/krm-session-runner.mjs')?
    Buffer.concat([r.bytes,Buffer.from(r.path.endsWith('.ps1')?'\n# isolated runner candidate\n':'\n// isolated runner candidate\n')]):r.bytes}));
  const draft=nativeRelease(f,dataHash(graphRows(beforeGraphBytes)));
  draft.cutover.bundle_sha256='0'.repeat(64); // Embedded producer cannot self-reference the final seal hash.
  const producer=sealReleaseData(draft),operation=structuredClone(producer);
  operation.executor.sha256=dataHash(graphRows(afterGraphBytes));operation.cutover.executor_exact_sha=newSource;
  operation.cutover.bundle_sha256=f.opts.bundleSha256;
  const release=sealReleaseData(operation),producerReleaseBytes=encode(producer),before=graphRows(beforeGraphBytes),after=graphRows(afterGraphBytes);
  const changed=before.flatMap((r,i)=>r.sha256===after[i].sha256?[]:[{path:r.path,before_sha256:r.sha256,after_sha256:after[i].sha256}]);
  // Fixture compatibility declaration is hash-bound; this is no runner execution receipt.
  const evidenceBytes=encode({schema_version:'krm-runner-direct-compatibility-v1',result:'PASS',producer_release_digest:producer.digest,
    operation_release_digest:release.digest,bundle_sha256:f.opts.bundleSha256,before_fingerprint:producer.executor.sha256,
    after_fingerprint:release.executor.sha256,changed_runner_rows:changed,actions:['inspect']});
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:TOOLING_REF,tooling_sha:newSource,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,
    release_admissions:{[release.release_id]:{status:'ACTIVE',manifest_digest:release.digest,owner_task_id:release.owner_task_id,
      product_version:release.cutover.product_version,runner_reuse_candidate:{schema_version:'krm-runner-reuse-candidate-v1',
        producer:{release_digest:producer.digest,release_sha256:bytesHash(producerReleaseBytes),bundle_sha256:f.opts.bundleSha256,
          source_sha:oldSource,fingerprint:producer.executor.sha256},operation:{source_sha:newSource,fingerprint:release.executor.sha256},
        changed_runner_rows:changed,actions:['inspect'],compatibility_sha256:bytesHash(evidenceBytes)}}}};
  return {mode:'ISOLATED_CANDIDATE',root:f.root,bundleFile:f.opts.bundleFile,bundleHash:f.opts.bundleSha256,release,producerReleaseBytes,
    authority,facts:{head:newSource,remote_tooling_sha:newSource,repository:REPOSITORY,clean:true,fingerprint:release.executor.sha256},
    beforeGraphBytes,afterGraphBytes,evidenceBytes,action:'inspect'};
}
function fork(input){
  return {...input,release:structuredClone(input.release),authority:structuredClone(input.authority),facts:{...input.facts},
    beforeGraphBytes:input.beforeGraphBytes.map(r=>({...r,bytes:Buffer.from(r.bytes)})),
    afterGraphBytes:input.afterGraphBytes.map(r=>({...r,bytes:Buffer.from(r.bytes)})),
    producerReleaseBytes:Buffer.from(input.producerReleaseBytes),evidenceBytes:Buffer.from(input.evidenceBytes)};
}
const admission=i=>i.authority.release_admissions[i.release.release_id];
function admitChangedOperation(i){
  i.release=sealReleaseData(i.release);admission(i).manifest_digest=i.release.digest;
  const e=JSON.parse(i.evidenceBytes);e.operation_release_digest=i.release.digest;i.evidenceBytes=encode(e);
  admission(i).runner_reuse_candidate.compatibility_sha256=bytesHash(i.evidenceBytes);
}
function withoutWrites(fn){
  const methods=['writeFileSync','appendFileSync','copyFileSync','renameSync','mkdirSync','unlinkSync','rmSync'];
  const originals=new Map(methods.map(k=>[k,fs[k]])),open=fs.openSync;let writes=0;
  for(const k of methods)fs[k]=()=>{writes++;throw Error('UNEXPECTED_CANDIDATE_WRITE:'+k);};
  fs.openSync=(file,flags,...rest)=>{
    if(typeof flags!=='string'||flags!=='r'){writes++;throw Error('UNEXPECTED_CANDIDATE_OPEN_WRITE');}
    return open.call(fs,file,flags,...rest);
  };
  try{return {value:fn(),writes};}finally{for(const [k,v] of originals)fs[k]=v;fs.openSync=open;}
}
function sealedSnapshot(dir){
  const rows=[];function visit(p){for(const e of fs.readdirSync(p,{withFileTypes:true})){
    const file=path.join(p,e.name);if(e.isDirectory())visit(file);else rows.push({path:path.relative(dir,file),sha256:hash(file)});
  }}visit(dir);return rows.sort((a,b)=>a.path.localeCompare(b.path));
}
test('isolated runner candidate consumes unchanged verified bundle without reseal or writes',async t=>{
  let f;
  try{
    f=await rolloverFixture({terminal:true,initialFence:0});
    let seals=0;const reseal=f.reseal;f.reseal=()=>{seals++;return reseal();};f.reseal();
    const initialSeals=seals,input=candidate(f),snapshot=sealedSnapshot(f.successorRoot),state=hash(at(f.root,STATE));
    const profile=profileValidation(),consume=i=>profile.measureSync('runner-candidate-consume',()=>consumeIsolatedRunnerReuseCandidate(i));
    await t.test('default producer check retains mismatch rejection',()=>{
      const p=JSON.parse(input.producerReleaseBytes),m=verifyReference(f.successorRoot,f.successorBundle.manifest);
      const originalConsumer=structuredClone(p);originalConsumer.cutover.bundle_sha256=input.bundleHash;
      assert.notEqual(p.cutover.bundle_sha256,input.bundleHash);
      assertBundleRelease(sealReleaseData(originalConsumer),f.successorBundle,input.bundleHash,m,f.successorRoot,{release:p});
      assert.throws(()=>assertBundleRelease(input.release,f.successorBundle,input.bundleHash,m,f.successorRoot,{release:p}),/PRODUCER_RELEASE_CHANGED/);
      assert.throws(()=>assertBundleRelease(input.release,f.successorBundle,input.bundleHash,m,f.successorRoot,{release:p},Symbol()),/PRODUCER_RELEASE_CHANGED/);
    });
    await t.test('two consumers verify the original bundle and perform zero output writes',()=>{
      const observed=withoutWrites(()=>[consume(input),consume(input)]);
      for(const r of observed.value){assert.equal(r.production_admission,false);assert.equal(r.bundle_verified,true);
        assert.equal(r.producer_binding,'AUTHORITY_BOUND_FIXTURE_BYTES');assert.equal(r.mutation_performed,false);
        assert.equal(r.changed_runner_rows.length,2);}
      assert.equal(observed.writes,0);assert.equal(seals-initialSeals,0);
      assert.equal(evaluateRunnerReuseCandidate(input).production_admission,false);
    });
    const negatives=[
      ['absent candidate binding',i=>delete admission(i).runner_reuse_candidate,/BINDING_REQUIRED/],
      ['original producer source changed',i=>admission(i).runner_reuse_candidate.producer.source_sha='0'.repeat(40),/IDENTITIES/],
      ['new operation source changed',i=>i.facts.head=oldSource,/EXECUTOR_EXACT_SHA_MISMATCH/],
      ['new fingerprint changed',i=>i.facts.fingerprint='0'.repeat(64),/EXECUTOR_CHANGED/],
      ['producer release bytes changed',i=>i.producerReleaseBytes=Buffer.concat([i.producerReleaseBytes,Buffer.from(' ')]),/IDENTITIES/],
      ['before graph bytes changed',i=>i.beforeGraphBytes[0].bytes=Buffer.from('changed'),/GRAPH_FINGERPRINT/],
      ['after graph bytes changed',i=>i.afterGraphBytes[0].bytes=Buffer.from('changed'),/GRAPH_FINGERPRINT/],
      ['missing graph row',i=>i.afterGraphBytes.pop(),/GRAPH_FINGERPRINT/],
      ['duplicate graph row',i=>i.afterGraphBytes.push(i.afterGraphBytes[0]),/GRAPH_FINGERPRINT/],
      ['changed-row binding differs',i=>admission(i).runner_reuse_candidate.changed_runner_rows.pop(),/DIFF/],
      ['compatibility bytes changed',i=>i.evidenceBytes=Buffer.concat([i.evidenceBytes,Buffer.from(' ')]),/EVIDENCE_BYTES/],
      ['compatibility result altered despite new hash',i=>{const e=JSON.parse(i.evidenceBytes);e.result='FAIL';i.evidenceBytes=encode(e);
        admission(i).runner_reuse_candidate.compatibility_sha256=bytesHash(i.evidenceBytes);},/COMPATIBILITY/],
      ['extra admitted action',i=>admission(i).runner_reuse_candidate.actions.push('apply'),/ACTION/],
      ['unadmitted action',i=>i.action='rollover',/ACTION/],
      ['product inventory change',i=>{i.release.inventory[0].size++;admitChangedOperation(i);},/PRODUCT_CHANGED/],
      ['operation final bundle hash changed',i=>{i.release.cutover.bundle_sha256='0'.repeat(64);admitChangedOperation(i);},/PRODUCT_CHANGED/],
      ['cutover product version change',i=>{i.release.cutover.product_version+='-other';admitChangedOperation(i);
        admission(i).product_version=i.release.cutover.product_version;},/PRODUCT_CHANGED/],
      ['default mode',i=>delete i.mode,/ISOLATED_ONLY/],
      ['Production mode',i=>i.mode='PRODUCTION',/ISOLATED_ONLY/],
      ['workspace root',i=>i.root=sourceRoot,/LEGACY_ENTRY_NOT_DEPLOYABLE/],
      ['workspace bundle path',i=>i.bundleFile=path.join(sourceRoot,'bundle.json'),/LEGACY_ENTRY_NOT_DEPLOYABLE/]
    ];
    for(const [name,mutate,error] of negatives)await t.test('reject '+name,()=>{
      const i=fork(input);mutate(i);withoutWrites(()=>assert.throws(()=>consume(i),error));
    });
    await t.test('reject extra changed graph file even with admitted matching graph hashes',()=>{
      const i=fork(input),r=i.afterGraphBytes.find(r=>r.path.endsWith('/krm-release-data.mjs'));
      r.bytes=Buffer.concat([r.bytes,Buffer.from('\n// unauthorized executor change\n')]);
      const before=graphRows(i.beforeGraphBytes),after=graphRows(i.afterGraphBytes),c=admission(i).runner_reuse_candidate;
      i.release.executor.sha256=dataHash(after);i.facts.fingerprint=i.release.executor.sha256;c.operation.fingerprint=i.release.executor.sha256;
      c.changed_runner_rows=before.flatMap((r,n)=>r.sha256===after[n].sha256?[]:[{path:r.path,before_sha256:r.sha256,after_sha256:after[n].sha256}]);
      admitChangedOperation(i);withoutWrites(()=>assert.throws(()=>consume(i),/RUNNER_REUSE_DIFF/));
    });
    await t.test('existing verifier rejects changed payload before candidate evaluation',()=>{
      const file=at(f.successorRoot,f.successorBundle.native[0].source),bytes=fs.readFileSync(file);
      try{fs.writeFileSync(file,'altered');withoutWrites(()=>assert.throws(()=>consume(input),/KRM_.*CHANGED/));}
      finally{fs.writeFileSync(file,bytes);}
    });
    assert.deepEqual(sealedSnapshot(f.successorRoot),snapshot);assert.equal(hash(at(f.root,STATE)),state);
    assert.equal(seals-initialSeals,0);
    const report=profile.report();assert.equal(report.summary[0].failed_calls,negatives.length+2);
    assert.equal(report.summary[0].calls,negatives.length+4);assert.equal(report.production_speedup,'NOT_MEASURED');
    console.log(JSON.stringify({schema_version:'krm-runner-reuse-candidate-test-v1',result:'PASS',
      evidence_scope:'ISOLATED_FIXTURE_INTAKE_ONLY',producer_binding:'AUTHORITY_BOUND_FIXTURE_BYTES',
      repeated_consumers:2,new_seal_calls:seals-initialSeals,candidate_output_writes:0,sealed_bytes_preserved:true,
      production_admission:false,operational_executor_integration:'NOT_IMPLEMENTED',profile:report}));
  }finally{
    if(f){f.restoreSpec();assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));fs.rmSync(f.base,{recursive:true,force:true});}
  }
});
test('actual changed runner executes isolated inspection of the same unchanged bundle',async t=>{
  let f;
  try{
    f=await rolloverFixture({terminal:true,initialFence:0});
    let reseals=0;const originalReseal=f.reseal;f.reseal=()=>{reseals++;originalReseal();};
    const originalBundleHash=f.opts.bundleSha256;
    const setupProfile=profileValidation();setupProfile.measureSync('fixture-metadata-reseal',()=>f.reseal());
    assert.equal(f.opts.bundleSha256,originalBundleHash);
    const initialReseals=reseals;
    const input=candidate(f,{actualRunner:true}),executionRoot=path.join(f.base,'tooling-source');
    const policyPath='docs/project-control/ci824-krm-release-contract.json',policyBytes=fs.readFileSync(at(sourceRoot,policyPath));
    const snapshot=sealedSnapshot(f.successorRoot),state=hash(at(f.root,STATE));
    setupProfile.measureSync('one-tooling-source-materialization',()=>{
      for(const row of input.afterGraphBytes){const file=at(executionRoot,row.path);
        fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,row.bytes,{flag:'wx'});}
      fs.mkdirSync(path.dirname(at(executionRoot,policyPath)),{recursive:true});
      fs.writeFileSync(at(executionRoot,policyPath),policyBytes,{flag:'wx'});
    });
    input.fixtureContract={rollover:structuredClone(KRM.rollover)};
    const expected={schema_version:'krm-runner-isolated-inspection-v1',bundle_sha256:input.bundleHash,
      release_digest:input.release.digest,bundle_verified:true,payload_count:f.successorBundle.native.length+f.successorBundle.files.length,
      inventory_paths:[...f.successorBundle.native,...f.successorBundle.files].map(r=>r.path).sort().reverse(),
      mutation_performed:false,production_admission:false,production_touched:false};
    const binding={schema_version:'krm-runner-offline-execution-v1',authority_kind:'OFFLINE_FIXTURE_ONLY',action:'inspect',
      node_path:process.execPath,node_sha256:hash(process.execPath),fixture_contract_sha256:dataHash(input.fixtureContract),
      policy_input:{path:policyPath,sha256:bytesHash(policyBytes)},
      expected_inspection:expected};
    admission(input).runner_reuse_candidate.execution_binding=binding;
    const profile=profileValidation(),execute=i=>profile.measureSync('actual-isolated-runner',()=>
      executeIsolatedRunnerReuseCandidate({input:i,sourceRoot:executionRoot}));
    const children=[],childIdentities=[];
    await t.test('two actual child processes inspect one bundle with changed sort behavior',()=>{
      for(let n=0;n<2;n++){const actual=execute(input);assert.deepEqual(actual.inspection,expected);
        assert.notEqual(actual.child_pid,process.pid);children.push(actual.child_pid);
        childIdentities.push({child_pid:actual.child_pid,node_sha256:actual.node_sha256,runner_sha256:actual.runner_sha256,
          source_sha:actual.source_sha,fingerprint:actual.fingerprint});
        assert.equal(actual.runner_sha256,bytesHash(input.afterGraphBytes.find(r=>r.path.endsWith('/krm-session-runner.mjs')).bytes));}
      assert.notEqual(children[0],children[1]);
      assert.notDeepEqual(expected.inventory_paths,input.release.inventory.map(r=>r.path).sort());
    });
    const negatives=[
      ['missing execution binding',i=>delete admission(i).runner_reuse_candidate.execution_binding,/EXECUTION_BINDING/],
      ['runtime bytes pin changed',i=>admission(i).runner_reuse_candidate.execution_binding.node_sha256='0'.repeat(64),/RUNTIME_CHANGED/],
      ['source SHA changed',i=>i.facts.head=oldSource,/EXECUTOR_EXACT_SHA_MISMATCH/],
      ['expected result changed',i=>admission(i).runner_reuse_candidate.execution_binding.expected_inspection.payload_count++,/ACTUAL_RESULT_CHANGED/],
      ['fixture contract changed',i=>i.fixtureContract.rollover={},/FIXTURE_CONTRACT_CHANGED/],
      ['unadmitted action',i=>i.action='apply',/EXECUTION_BINDING/],
      ['Production default',i=>delete i.mode,/ISOLATED_ONLY/],
      ['Production mode',i=>i.mode='PRODUCTION',/ISOLATED_ONLY/]
    ];
    for(const [name,mutate,error] of negatives)await t.test('reject '+name,()=>{
      const i=fork(input);i.fixtureContract=structuredClone(input.fixtureContract);mutate(i);
      assert.throws(()=>execute(i),error);
    });
    await t.test('reject modified executable source before dispatch',()=>{
      const file=at(executionRoot,'ops/ro-stack/krm-session-runner.mjs'),bytes=fs.readFileSync(file);
      try{fs.appendFileSync(file,'\nthrow Error("UNADMITTED_SOURCE_EXECUTED");\n');
        assert.throws(()=>execute(input),/SOURCE_CHANGED/);}finally{fs.writeFileSync(file,bytes);}
    });
    await t.test('existing child verifier rejects tampered original payload',()=>{
      const file=at(f.successorRoot,f.successorBundle.native[0].source),bytes=fs.readFileSync(file);
      try{fs.writeFileSync(file,'tampered');assert.throws(()=>execute(input),/KRM_.*CHANGED/);}
      finally{fs.writeFileSync(file,bytes);}
    });
    assert.deepEqual(sealedSnapshot(f.successorRoot),snapshot);assert.equal(hash(at(f.root,STATE)),state);assert.equal(reseals-initialReseals,0);
    const report=profile.report();assert.equal(report.summary[0].calls,negatives.length+4);
    assert.equal(report.summary[0].failed_calls,negatives.length+2);
    console.log(JSON.stringify({schema_version:'krm-runner-actual-isolated-execution-test-v1',result:'PASS',
      evidence_scope:'ACTUAL_CHILD_NODE_OFFLINE_FIXTURE_INSPECT',authority_kind:'OFFLINE_FIXTURE_ONLY',
      child_pids:children,behavior_change:'VERIFIED_INVENTORY_DESCENDING_ORDER',payload_count:expected.payload_count,
      source_sha_scope:'OFFLINE_AUTHORITY_TUPLE_NOT_PUBLISHED_GIT_PROOF',
      child_execution_identities:childIdentities,bundle_sha256:input.bundleHash,state_sha256:state,
      source_graph_files:input.afterGraphBytes.length,repeated_consumers:2,new_seal_calls:reseals-initialReseals,
      setup_cost_scope:'FIXTURE_BUNDLE_JSON_METADATA_REWRITE_AND_ONE_TOOLING_GRAPH_COPY_ONLY',setup_profile:setupProfile.report(),
      sealed_bytes_preserved:true,state_bytes_preserved:true,production_admission:false,production_touched:false,
      canonical_runner_integration:'NOT_IMPLEMENTED',profile:report}));
  }finally{
    if(f){f.restoreSpec();assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));fs.rmSync(f.base,{recursive:true,force:true});}
  }
});
