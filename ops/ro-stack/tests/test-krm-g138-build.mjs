import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {G138_PROFILE,G138_PINS,G138_RUNTIME,G138_TEST_PATH,G138_CONFIG,G138_ARTIFACTS,G138_BASELINE,
  G138_F682,G138_F682_MAP,G138_FINAL,g138Profile,assertG138SourceDelta,assertG138ArtifactBindings,assertG138CompositeArtifacts,
  assertG138CompositeMap,assertG138ReuseInputs,assertG138CompositeBodies,g138ReuseSourcePaths,G138_TRACKED_REUSE} from '../krm-g138-build.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
import {isScopedProfile,scopedProfile,scopedCoverage,assertScopedBaseline} from '../krm-scoped-native-build.mjs';
import {krmNativeConfigPaths,loadKrmSealBinding} from '../krm-release-identity.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
test('Final test checkout preserves historical proof and verifies current bindings',()=>{
  const source=fs.readFileSync(new URL('../krm-g138-build.mjs',import.meta.url),'utf8');
  const guards=source.slice(source.indexOf('const need='),source.indexOf('const member='));
  const historical=source.match(/if\(!composite\|\|[^\n]*ref\(r\.checkoutBinding\);/);
  const current=source.match(/need\(mapAttempt\.sourceBindings\?\.length===72,[\s\S]*?mapAttempt\.sourceBindings\.forEach\(ref\);/);
  assert.ok(historical);assert.ok(current);
  // Execute the actual importer clauses and ref hash validator, with one tiny file.
  const check=new Function('fs','path','createHash','G138_FINAL','G138_PINS',guards+
    `return (F,r,mapAttempt)=>{const composite=F!==G138_PINS;${historical[0]}if(F===G138_FINAL){${current[0]}}};`)
    (fs,path,createHash,G138_FINAL,G138_PINS);
  const parent=fs.realpathSync.native(os.tmpdir()),temp=fs.mkdtempSync(path.join(parent,'g124-final-test-'));
  try{
    const file=path.join(temp,'test.py');fs.writeFileSync(file,'new');
    const actual={path:file,bytes:3,sha256:hash('new')},stale={...actual,sha256:hash('old')};
    const row={relativePath:G138_TEST_PATH,checkoutBinding:stale};
    const bindings=Array.from({length:72},()=>({...actual}));
    assert.doesNotThrow(()=>check(G138_FINAL,row,{sourceBindings:bindings}));
    assert.throws(()=>check(G138_FINAL,row,{sourceBindings:[stale,...bindings.slice(1)]}),/REFERENCE_CHANGED/);
    assert.throws(()=>check(G138_FINAL,row,{sourceBindings:bindings.slice(1)}),/MAP_SOURCE_BINDINGS/);
    assert.throws(()=>check(G138_F682,row,{}),/REFERENCE_CHANGED/);
    assert.throws(()=>check(G138_PINS,row,{}),/REFERENCE_CHANGED/);
    assert.throws(()=>check(G138_FINAL,{...row,relativePath:'src/map/unchanged.cpp'},
      {sourceBindings:bindings}),/REFERENCE_CHANGED/);
    console.log(JSON.stringify({FINAL_TEST_CHECKOUT_COMPONENT_CASES:6,fixtureFiles:1,fixtureBytes:3}));
  }finally{
    assert.equal(path.dirname(path.resolve(temp)).toLowerCase(),parent.toLowerCase());
    assert.match(path.basename(temp),/^g124-final-test-/);fs.rmSync(temp,{recursive:true});
    assert.equal(fs.existsSync(temp),false);console.log(JSON.stringify({FINAL_TEST_CHECKOUT_CLEANED:temp}));
  }
});
const contract=()=>({owner:'G124_G138_DIRECT_IMPORT_FIXTURE',native:{repository:G138_PINS.repository,
  accepted_source_sha:G138_PINS.source,release_ref:G138_PINS.ref},rollover:{native_mode:'APPLY',
    predecessor:{release:{native_sha:G138_PINS.baseline}}},native_build:{schema_version:1,profile:G138_PROFILE,
    source_sha:G138_PINS.source,source_tree:G138_PINS.tree,baseline_sha:G138_PINS.baseline,parent_sha:G138_PINS.baseline,
    release_ref:G138_PINS.ref,config_paths:[...G138_CONFIG],changed_runtime_paths:[...G138_RUNTIME],
    changed_test_paths:[G138_TEST_PATH],changed_config_paths:[],evidence:{...G138_PINS.evidence}}});
test('G138 exact profile uses existing scoped routing',()=>{
  const c=contract();assert.equal(isScopedProfile(G138_PROFILE),true);assert.equal(scopedProfile(c),c.native_build);
});
// Component fixtures exercise the same validators used by the existing importer.
// They do not import actual receipts, execute binaries or recreate Native builds.
const f682Contract=()=>{const c=contract(),F=G138_F682;
  Object.assign(c.native,{accepted_source_sha:F.source,release_ref:F.ref});
  Object.assign(c.native_build,{source_sha:F.source,source_tree:F.tree,parent_sha:F.parent,
    release_ref:F.ref,evidence:{...F.evidence}});return c;};
test('G138 final profile remains closed without accepted final bindings',()=>{
  const c=f682Contract(),source='a113a33fd11da12b5de1345a78fdb1cc19ca23c5';
  c.native.accepted_source_sha=c.native_build.source_sha=source;
  assert.throws(()=>scopedProfile(c),/KRM_G138_PROFILE/);
  if(!G138_FINAL.enabled){c.native.accepted_source_sha=c.native_build.source_sha=G138_FINAL.source;
    assert.throws(()=>scopedProfile(c),/KRM_G138_PROFILE/);}
});
test('G138 source delta preserves the two existing exact allowlists',()=>{
  const delta=[...G138_RUNTIME,G138_TEST_PATH].sort(),map=['src/map/persistent_agent.cpp'];
  assert.equal(assertG138SourceDelta(delta,null,G138_PINS),true);
  assert.equal(assertG138SourceDelta(delta,map),true);
  assert.throws(()=>assertG138SourceDelta([...delta,'src/map/unrelated.cpp'].sort(),map),/SOURCE_DELTA/);
  assert.throws(()=>assertG138SourceDelta(delta,[...map,'src/map/persistent_agent_state.cpp']),/COMPOSITE_SOURCE_DELTA/);
});
const finalContract=()=>{const c=f682Contract(),F=G138_FINAL;
  Object.assign(c.native,{accepted_source_sha:F.source,release_ref:F.ref});
  Object.assign(c.native_build,{source_sha:F.source,source_tree:F.tree,parent_sha:F.parent,release_ref:F.ref,
    changed_runtime_paths:[...F.runtime_paths],changed_test_paths:[...F.test_paths],evidence:{...F.evidence}});return c;};
test('Completed G138 ADOPT reuses exact receipt profile and current Native baseline',()=>{
  const c=finalContract(),h='d056a4f4fb94de49926ce18446a52dede909ff0c7a6fa629fbb1618f7a9d536e';
  Object.assign(c.rollover,{native_mode:'ADOPT',evidence_closure:'CURRENT_BASELINE_V1',config:{mode:'ADOPT'}});
  Object.assign(c.rollover.predecessor,{terminal:'APPLIED',transaction_id:'TX',journal_revision:12,
    journal_sha256:'a'.repeat(64),owner_task_id:c.owner,lease_id:'lease',release:{native_sha:G138_FINAL.source}});
  c.binding={native_build_sha256:h,predecessor:{transaction:{transaction_id:'TX',status:'APPLIED',revision:12,receipt_sha256:'a'.repeat(64)}}};
  const rows=[...['char-server.exe','login-server.exe','map-server.exe'],...G138_CONFIG].map(p=>({path:p,sha256:hash(p)}));
  const b={native_build:c.native_build,artifacts:rows.slice(0,3),config_artifacts:rows.slice(3).map(r=>({...r,source_path:r.path}))};
  const baseline={release:{native_sha:G138_FINAL.source},native:rows.map(r=>({...r,path:'.local/ro-stack/rathena/'+r.path}))};
  assert.deepEqual(krmNativeConfigPaths(c),G138_CONFIG);assert.equal(assertScopedBaseline(b,baseline,c),true);
  for(const edit of [x=>x.binding.native_build_sha256='0'.repeat(64),x=>x.rollover.predecessor.release.native_sha=G138_PINS.baseline,
    x=>x.rollover.config.mode='APPLY',x=>x.rollover.predecessor.terminal='FINALIZED',x=>x.binding.predecessor.transaction.revision++,
    x=>x.rollover.predecessor.owner_task_id='FOREIGN',x=>x.native_build.config_paths.pop()]){
    const bad=structuredClone(c);edit(bad);assert.throws(()=>krmNativeConfigPaths(bad),/KRM_G138_/);
  }
  for(const edit of [x=>x.release.native_sha=G138_PINS.baseline,x=>x.native[0].sha256='0'.repeat(64),x=>x.native.pop()]){
    const bad=structuredClone(baseline);edit(bad);assert.throws(()=>assertScopedBaseline(b,bad,c),/KRM_SCOPED_/);
  }
  const altered=structuredClone(b);altered.native_build.evidence.map_build='0'.repeat(64);
  assert.throws(()=>assertScopedBaseline(altered,baseline,c),/KRM_SCOPED_/);
  assert.equal(scopedProfile(finalContract()).source_sha,G138_FINAL.source,'original APPLY stays exact');
});
test('Completed G138 FINALIZED ADOPT binds the final receipt and accepted product',()=>{
  const c=finalContract();
  Object.assign(c.rollover,{native_mode:'ADOPT',evidence_closure:'ACCEPTED_BASELINE_V1',config:{mode:'ADOPT'}});
  Object.assign(c.rollover.predecessor,{terminal:'FINALIZED',transaction_id:'TX',journal_revision:13,
    journal_sha256:'a'.repeat(64),final_receipt_sha256:'b'.repeat(64),lease_id:'lease',
    release:{native_sha:G138_FINAL.source}});
  c.binding={native_build_sha256:G138_FINAL.completed_receipt,predecessor:{
    transaction:{transaction_id:'TX',status:'FINALIZED',revision:13,fence:38,receipt_sha256:'B'.repeat(64)},
    product:{deploy_id:'TX',native_sha:G138_FINAL.source,fence:38,receipt_sha256:'B'.repeat(64)}}};
  assert.deepEqual(krmNativeConfigPaths(c),G138_CONFIG);
  assert.equal(scopedProfile(c),c.native_build);
  const edits=[x=>x.rollover.evidence_closure='CURRENT_BASELINE_V1',
    x=>x.rollover.predecessor.terminal='APPLIED',x=>x.binding.predecessor.transaction.status='APPLIED',
    x=>x.binding.native_build_sha256='0'.repeat(64),x=>x.rollover.predecessor.final_receipt_sha256='a'.repeat(64),
    x=>x.binding.predecessor.transaction.receipt_sha256='a'.repeat(64),
    x=>x.binding.predecessor.product.receipt_sha256='a'.repeat(64),
    x=>x.rollover.predecessor.journal_sha256='invalid',x=>x.binding.predecessor.transaction.revision++,
    x=>x.binding.predecessor.transaction.transaction_id='FOREIGN',x=>x.binding.predecessor.product.deploy_id='FOREIGN',
    x=>x.binding.predecessor.transaction.fence++,x=>x.binding.predecessor.product.fence=0,
    x=>x.rollover.predecessor.owner_task_id='FOREIGN',x=>x.rollover.predecessor.lease_id='',
    x=>x.rollover.predecessor.release.native_sha=G138_PINS.source,
    x=>x.binding.predecessor.product.native_sha=G138_PINS.source,x=>x.native.accepted_source_sha=G138_PINS.source,
    x=>x.rollover.native_mode='APPLY',x=>x.rollover.config.mode='APPLY',x=>x.native_build.config_paths.pop()];
  for(const edit of edits){const bad=structuredClone(c);edit(bad);assert.throws(()=>krmNativeConfigPaths(bad),/KRM_G138_PROFILE/);}
  const rows=[...['char-server.exe','login-server.exe','map-server.exe'],...G138_CONFIG].map(p=>({path:p,sha256:hash(p)}));
  const build={native_build:c.native_build,artifacts:rows.slice(0,3),config_artifacts:rows.slice(3).map(r=>({...r,source_path:r.path}))};
  const baseline={release:{native_sha:G138_FINAL.source},native:rows.map(r=>({...r,path:'.local/ro-stack/rathena/'+r.path}))};
  assert.equal(assertScopedBaseline(build,baseline,c),true);
  const badConfig=structuredClone(build);badConfig.config_artifacts[0].sha256='0'.repeat(64);
  assert.throws(()=>assertScopedBaseline(badConfig,baseline,c),/KRM_SCOPED_/);
  const badPreimage=structuredClone(baseline);badPreimage.native[3].sha256='0'.repeat(64);
  assert.throws(()=>assertScopedBaseline(build,badPreimage,c),/KRM_SCOPED_/);
  console.log('COMPLETED_G138_FINALIZED_COMPONENT_PASS '+JSON.stringify({negativeCases:edits.length,
    configNegativeCases:2,completedReceipt:G138_FINAL.completed_receipt,journalReceiptDistinct:true}));
});

test('Completed G138 ADOPT exact named inputs preserve D056 and eight live preimages',
 {skip:!process.env.KRM_SUCCESSOR_PROFILE_INPUT},()=>{
  const packet=JSON.parse(fs.readFileSync(process.env.KRM_SUCCESSOR_PROFILE_INPUT)),i=packet.inputs;
  const binding=loadKrmSealBinding(i),c=binding.contract,b=JSON.parse(fs.readFileSync(i.buildReceipt));
  assert.equal(hash(fs.readFileSync(i.buildReceipt)),'d056a4f4fb94de49926ce18446a52dede909ff0c7a6fa629fbb1618f7a9d536e');
  const root=JSON.parse(fs.readFileSync(i.manifestPath)).production_root,tx=c.rollover.predecessor.transaction_id;
  const native=JSON.parse(fs.readFileSync(path.join(root,'.local/ro-stack/krm-transactions',tx,'bundle/bundle.json')));
  assert.deepEqual(krmNativeConfigPaths(c),b.native_build.config_paths);assert.equal(assertScopedBaseline(b,native,c),true);
  assert.equal(scopedCoverage(b),true);assert.equal(native.native.length,8);
  for(const row of native.native)assert.equal(hash(fs.readFileSync(path.join(root,row.path))),row.sha256.toLowerCase());
  assert.equal(hash(fs.readFileSync(i.buildReceipt)),i.buildSha256.toLowerCase());
  console.log('COMPLETED_G138_EXACT_INPUT_PASS '+JSON.stringify({configPaths:5,nativeRows:8,buildReused:true,productionTouched:false}));
});
test('Historical G138 complete Native admission reuses immutable D056 and rollover gate',
 {skip:!process.env.KRM_HISTORICAL_METADATA_INPUT},async()=>{
  const packetFile=process.env.KRM_HISTORICAL_METADATA_INPUT,packet=JSON.parse(fs.readFileSync(packetFile)),i=packet.inputs;
  assert.equal(hash(fs.readFileSync(packetFile)),'bfbd8835cba9ca716d7840c80677df84c53047bb7de1496c0ce8e0be94251886');
  const binding=loadKrmSealBinding(i),c=binding.contract,b=JSON.parse(fs.readFileSync(i.buildReceipt));
  assert.equal(hash(fs.readFileSync(i.buildReceipt)),G138_FINAL.completed_receipt);
  assert.equal(hash(fs.readFileSync(b.input_identity.path)),'87f0d72ee33c1bd3253fcd1516791d1e61dd6f135a268dbe5d15fae7a94168bb');
  const root=JSON.parse(fs.readFileSync(i.manifestPath)).production_root,tx=c.rollover.predecessor.transaction_id;
  const bundle=JSON.parse(fs.readFileSync(path.join(root,'.local/ro-stack/krm-transactions',tx,'bundle/bundle.json')));
  const controls=['production-deployment-state.json','production-deployment-lease/lease.json','krm-successor.pending.json',
    'krm-transactions/'+tx+'/journal.json'].map(p=>path.join(root,'.local/ro-stack',p));
  const before=controls.map(p=>hash(fs.readFileSync(p)));
  const {inspectKrmNativeBuild,verifyKrmSource}=await import('../krm-successor-contract.mjs');
  const {verifyKrmBuildTestCoverage}=await import('../krm-release-precheck.mjs');
  const {shutdownContract}=await import('../native-promotion-contract.mjs');
  const source=fs.readFileSync(new URL('../krm-release-precheck.mjs',import.meta.url),'utf8');
  const clause=source.match(/const build = await attempt\('NATIVE_BUILD',\(\)=>run\('build',\(\)=>\{[\s\S]*?\n  \}\)\);/);
  assert.ok(clause,'execute exact existing NATIVE_BUILD callback');
  const run=new (async()=>{}).constructor('inspectKrmNativeBuild','verifyKrmBuildTestCoverage','assertScopedBaseline',
    'verifyKrmSource','shutdownContract','buildReceipt','nativeRoot','KRM','baseline','attempt','run',
    source.match(/const check = [^\n]+/)[0]+clause[0]+';return build;');
  try{
    const result=await run(inspectKrmNativeBuild,verifyKrmBuildTestCoverage,assertScopedBaseline,verifyKrmSource,
      shutdownContract,i.buildReceipt,b.source_root,c,{bundle},async(_,fn)=>fn(),(_,fn)=>fn());
    assert.deepEqual(result,b);assert.equal(verifyKrmBuildTestCoverage(result),true);
    assert.equal(assertScopedBaseline(result,bundle,c),true);
    assert.equal(/nativeBuild:!!build/.test(source),true);assert.ok(result,'real rollover nativeBuild projection');
    for(const row of bundle.native)assert.equal(hash(fs.readFileSync(path.join(root,row.path))),row.sha256.toLowerCase());
    assert.equal(hash(fs.readFileSync(i.buildReceipt)),i.buildSha256);
    assert.equal(hash(fs.readFileSync(b.input_identity.path)),b.input_identity.sha256);
    console.log('HISTORICAL_G138_COMPLETE_NATIVE_PASS '+JSON.stringify({producer:b.metadata_producer,
      configPaths:result.config_artifacts.length,nativeRows:bundle.native.length,buildCoverage:true,scopedBaseline:true,
      shutdownContract:true,rolloverNativeBuild:true,inputSha256:b.input_identity.sha256,receiptSha256:i.buildSha256,
      productionTouched:false,oldCodeExecuted:false,buildReused:true}));
  }finally{assert.deepEqual(controls.map(p=>hash(fs.readFileSync(p))),before);}
});

test('Historical G138 producer and complete receipt reject identity and artifact mismatches',
 {skip:!process.env.KRM_HISTORICAL_METADATA_INPUT},async()=>{
  const i=JSON.parse(fs.readFileSync(process.env.KRM_HISTORICAL_METADATA_INPUT)).inputs;
  const c=loadKrmSealBinding(i).contract,b=JSON.parse(fs.readFileSync(i.buildReceipt)),m=b.metadata_producer;
  const {g138MetadataProducer}=await import('../krm-g138-build.mjs');
  const {inspectKrmNativeBuild}=await import('../krm-successor-contract.mjs');
  const {verifyKrmBuildTestCoverage}=await import('../krm-release-precheck.mjs');
  assert.deepEqual(g138MetadataProducer(m.root,m,b.input_identity.sha256,b.native_git_sha),m);
  for(const edit of [x=>x.git_sha='0'.repeat(40),x=>x.module_sha256='0'.repeat(64),x=>x.root+='/foreign',
    x=>x.created_at='2026-10-11T12:40:44.198Z',x=>x.extra='foreign']){
    const bad=structuredClone(m);edit(bad);
    assert.throws(()=>g138MetadataProducer(m.root,bad,b.input_identity.sha256,b.native_git_sha),/KRM_G138_/);
  }
  assert.throws(()=>g138MetadataProducer(m.root,m,'0'.repeat(64),b.native_git_sha),/KRM_G138_METADATA_CHANGED/);
  assert.throws(()=>g138MetadataProducer(m.root,m,b.input_identity.sha256,G138_PINS.source),/KRM_G138_METADATA_CHANGED/);
  for(const edit of [x=>x.artifacts[0].sha256='0'.repeat(64),x=>x.input_identity.sha256='0'.repeat(64),
    x=>x.metadata_producer.created_at='2026-10-11T12:40:44.198Z']){
    const bad=structuredClone(b);edit(bad);
    assert.throws(()=>inspectExistingNativeBuild(bad,b.source_root,c),/KRM_EXISTING_|KRM_G138_/);
  }
  const badSource=structuredClone(c);badSource.native.accepted_source_sha=G138_PINS.source;
  assert.throws(()=>inspectKrmNativeBuild(i.buildReceipt,b.source_root,badSource),/KRM_EXISTING_RECEIPT_IDENTITY/);
  const badCoverage=structuredClone(b);badCoverage.tests_run[0].checks=0;
  assert.throws(()=>verifyKrmBuildTestCoverage(badCoverage),/KRM_G138_/);
  console.log('HISTORICAL_G138_NEGATIVES_PASS '+JSON.stringify({metadata:7,completeReceipt:3,source:1,coverage:1,
    receiptUnchanged:hash(fs.readFileSync(i.buildReceipt))===i.buildSha256,oldCodeExecuted:false,productionTouched:false}));
});
test('Final Native exact source uses the existing scoped route after real bindings',()=>{
  assert.equal(G138_FINAL.enabled,true);const c=finalContract();assert.equal(scopedProfile(c),c.native_build);
  assert.equal(assertG138SourceDelta([...G138_FINAL.runtime_paths,...G138_FINAL.test_paths].sort(),
    [...G138_FINAL.delta_paths],G138_FINAL),true);
});
for(const [name,change] of [
  ['source',c=>c.native.accepted_source_sha=c.native_build.source_sha='0'.repeat(40)],
  ['tree',c=>c.native_build.source_tree=G138_F682.tree],
  ['parent',c=>c.native_build.parent_sha=G138_F682.source],
  ['ref',c=>c.native.release_ref=c.native_build.release_ref=G138_F682.ref],
  ['runtime path',c=>c.native_build.changed_runtime_paths.push('src/map/unrelated.cpp')],
  ['test path',c=>c.native_build.changed_test_paths.push('tools/unrelated.py')],
  ['config path',c=>c.native_build.changed_config_paths.push(G138_CONFIG[0])],
  ['old map receipt',c=>c.native_build.evidence.map_build=G138_F682.evidence.map_build],
])test('Final Native profile rejects '+name,()=>{const c=finalContract();change(c);
  assert.throws(()=>scopedProfile(c),/KRM_G138_PROFILE/);});
const splitRoots=()=>({native:path.resolve('f682-fixture/native'),build:path.resolve('f682-fixture/old'),
  map:path.resolve('f682-fixture/new-map'),metadata:path.resolve('f682-fixture/metadata')});
const splitArtifacts=r=>[...G138_ARTIFACTS.slice(0,5).map(([p,bytes,sha256])=>({path:path.join(r.build,p),bytes,sha256})),
  ...G138_F682_MAP.map(([p,bytes,sha256])=>({path:path.join(r.map,p),bytes,sha256}))];
const finalArtifacts=r=>[...G138_ARTIFACTS.slice(0,5).map(([p,bytes,sha256])=>({path:path.join(r.build,p),bytes,sha256})),
  ...G138_FINAL.map_artifacts.map(([p,bytes,sha256])=>({path:path.join(r.map,p),bytes,sha256}))];
test('Final Native artifacts use the new map and retain the old char and libraries',()=>{
  const roots=splitRoots();assert.equal(assertG138CompositeArtifacts(finalArtifacts(roots),roots,G138_FINAL),true);
});
for(const [name,change] of [
  ['old map',rows=>rows[5].sha256=G138_F682_MAP[0][2]],
  ['map bytes',rows=>rows[5].bytes++],
  ['map hash',rows=>rows[5].sha256='0'.repeat(64)],
  ['symbols bytes',rows=>rows[6].bytes++],
  ['symbols hash',rows=>rows[6].sha256='0'.repeat(64)],
  ['old char changed',rows=>rows[3].sha256='0'.repeat(64)],
  ['old library changed',rows=>rows[0].sha256='0'.repeat(64)],
  ['wrong map root',rows=>rows[5].path=path.resolve('wrong-root/map-server.exe')],
])test('Final Native artifacts reject '+name,()=>{const roots=splitRoots(),rows=finalArtifacts(roots);change(rows);
  assert.throws(()=>assertG138CompositeArtifacts(rows,roots,G138_FINAL),/KRM_G138_COMPOSITE_ARTIFACTS/);});
let finalPacket;
const finalMapFixture=()=>{if(!finalPacket){const root=G138_FINAL.map_root,
  handoff=JSON.parse(fs.readFileSync(path.join(root,'logs/final-handoff.json'))),
  attempt=JSON.parse(fs.readFileSync(handoff.attempt.path)),post=JSON.parse(fs.readFileSync(handoff.postcheck.path)),
  plan=JSON.parse(fs.readFileSync(attempt.plan.path));
  finalPacket={handoff,attempt,post,plan,roots:{native:handoff.sourceRoot,map:root,build:path.dirname(plan.readOnlyReuseRoot)}};}
  return structuredClone(finalPacket);};
const validateFinalMap=f=>assertG138CompositeMap(f.handoff,f.attempt,f.post,f.plan,f.roots,G138_FINAL);
test('Final Native real receipt shape preserves the immutable plan and exact output argv',()=>{
  const f=finalMapFixture();assert.deepEqual(validateFinalMap(f),[...f.plan.reusedLibrariesAndChar,f.handoff.exe,f.handoff.pdb]);
  assert.equal(f.plan.source.head,G138_F682.source);assert.equal(f.attempt.source.head,G138_FINAL.source);
});
for(const [name,change] of [
  ['source',f=>f.attempt.source.head=G138_F682.source],
  ['tree',f=>f.attempt.source.tree=G138_F682.tree],
  ['parent',f=>f.handoff.parent=G138_F682.source],
  ['dirty source',f=>f.attempt.source.clean=false],
  ['failed build',f=>f.attempt.exitCode=1],
  ['pending postcheck',f=>f.post.result='PENDING'],
  ['attempt hash',f=>f.handoff.attempt.sha256='0'.repeat(64)],
  ['attempt bytes',f=>f.handoff.attempt.bytes++],
  ['postcheck hash',f=>f.handoff.postcheck.sha256='0'.repeat(64)],
  ['postcheck bytes',f=>f.handoff.postcheck.bytes++],
  ['old map',f=>f.handoff.exe.sha256=G138_F682_MAP[0][2]],
  ['wrong root',f=>f.roots.map=path.resolve('wrong-map')],
  ['old output argv',f=>f.attempt.argv=[...f.plan.actualBuildCliDraft]],
  ['changed compiler flags',f=>f.attempt.argv.push('/p:Optimization=Disabled')],
  ['reuse root',f=>f.plan.readOnlyReuseRoot=f.roots.map],
  ['5 TU claim',f=>f.post.compileCommandRecords=5],
  ['58 object reuse',f=>f.attempt.objectReuse58Adopted=true],
])test('Final Native receipts reject '+name,()=>{const f=finalMapFixture();change(f);
  assert.throws(()=>validateFinalMap(f),/KRM_G138_/);});
const mapFixture=()=>{const roots=splitRoots(),F=G138_F682,rows=splitArtifacts(roots),
  source={root:roots.native,head:F.source,tree:F.tree,parent:F.parent,clean:true};
  return {roots,rows,handoff:{schema:'native-f682-final-build-cleanup-handoff-v1',
    state:'SINGLE_MAP_BUILD_AND_EXACT_SUCCESS_CLEANUP_PASS',sourceSha:F.source,sourceTree:F.tree,parent:F.parent,
    sourceRoot:roots.native,sourceClean:true,productionTouched:false,tests22or89Rerun:false,
    attempt:{sha256:F.attempt},postcheck:{sha256:F.postcheck},exe:rows[5],pdb:rows[6]},
    attempt:{schema:'native-f682-single-map-build-attempt-v1',state:'PASS_BUILD_EXIT',exitCode:0,
      source:{...source},productionTouched:false,plan:{sha256:F.plan}},
    post:{schema:'native-f682-map-build-postcheck-v1',state:'BUILD_AND_SOURCE_INPUT_OUTPUT_POSTCHECK_PASS',
      source:{...source},exitCode:0,onlySingleMapAttempt:true,sourceRootClean:true,charNotRebuilt:true,
      threeLibrariesReusedNotRebuilt:true,toolchainSdkInputsAndReuseUnchanged:true,oldProtectedAfterAllHashesMatch:true,
      productionTouched:false,plan:{sha256:F.plan},exe:rows[5],pdb:rows[6]},
    plan:{source:{...source},buildOutputRoot:roots.map,readOnlyReuseRoot:path.join(roots.build,'lib'),
      originalInputInventory:{sha256:F.input_inventory},reusedLibrariesAndChar:rows.slice(0,5)}};};
const validateMap=f=>assertG138CompositeMap(f.handoff,f.attempt,f.post,f.plan,f.roots);
test('F682 map plan accepts the real lib reuse root and unchanged artifact roots',()=>{
  const f=mapFixture();assert.equal(f.plan.readOnlyReuseRoot,path.join(f.roots.build,'lib'));
  assert.deepEqual(validateMap(f),f.rows);
  assert.equal(f.rows[0].path,path.join(f.roots.build,'lib/libconfig.lib'));
  assert.equal(f.rows[3].path,path.join(f.roots.build,'bin/char-server.exe'));
});
for(const [name,reuse] of [
  ['build root',f=>f.roots.build],
  ['wrong lib',f=>path.join(f.roots.map,'lib')],
])test('F682 map plan rejects '+name,()=>{const f=mapFixture();f.plan.readOnlyReuseRoot=reuse(f);
  assert.throws(()=>validateMap(f),/KRM_G138_MAP_PLAN/);});
test('F682 compatible profile retains the existing formal scoped route and dc91 rollback',()=>{
  const c=f682Contract();assert.equal(scopedProfile(c),c.native_build);
  assert.equal(scopedProfile(contract()).source_sha,G138_PINS.source);
  const baseline={release:{native_sha:G138_PINS.baseline},native:G138_BASELINE.map(([p,sha256])=>({path:'.local/ro-stack/rathena/'+p,sha256}))};
  const build={native_build:c.native_build,accepted_baseline_artifacts:G138_BASELINE.map(([path,sha256])=>({path,sha256}))};
  assert.equal(assertScopedBaseline(build,baseline),true);
  for(const row of baseline.native){const bad=structuredClone(baseline);bad.native.find(r=>r.path===row.path).sha256='0'.repeat(64);
    assert.throws(()=>assertScopedBaseline(build,bad),/KRM_SCOPED_BASELINE_ARTIFACT/);}
});
for(const [name,mutate] of [
  ['source',c=>c.native_build.source_sha='0'.repeat(40)],
  ['parent',c=>c.native_build.parent_sha=G138_PINS.baseline],
  ['tree',c=>c.native_build.source_tree=G138_PINS.tree],
  ['ref',c=>c.native_build.release_ref=G138_PINS.ref],
  ['missing new map receipt',c=>delete c.native_build.evidence.map_build],
  ['new map receipt pin',c=>c.native_build.evidence.map_build='0'.repeat(64)],
  ['candidate Copy config',c=>c.native_build.changed_config_paths.push(G138_CONFIG[0])],
])test('F682 profile rejects '+name,()=>{const c=f682Contract();mutate(c);assert.throws(()=>scopedProfile(c),/KRM_G138_/);});
test('F682 split-root map receipt pairs with the old char and libraries',()=>{
  const f=mapFixture();assert.equal(assertG138CompositeArtifacts(f.rows,f.roots),true);
  assert.deepEqual(validateMap(f),f.rows);
  assert.equal(f.rows[3].sha256,G138_ARTIFACTS[3][2]);assert.equal(f.rows[5].sha256,G138_F682_MAP[0][2]);
});
for(const [name,mutate] of [
  ['old map presented as new',f=>f.rows[5].sha256=G138_ARTIFACTS[5][2]],
  ['new map hash',f=>f.rows[5].sha256='0'.repeat(64)],
  ['new map symbol hash',f=>f.rows[6].sha256='0'.repeat(64)],
  ['char reuse hash',f=>f.rows[3].sha256='0'.repeat(64)],
  ['library reuse hash',f=>f.rows[0].sha256='0'.repeat(64)],
  ['single copied root',f=>f.roots.map=f.roots.build],
  ['copy config payload',f=>f.rows.push({path:path.join(f.roots.map,G138_CONFIG[0]),bytes:1,sha256:'0'.repeat(64)})],
])test('F682 split artifacts reject '+name,()=>{const f=mapFixture();mutate(f);assert.throws(()=>assertG138CompositeArtifacts(f.rows,f.roots),/KRM_G138_/);});
for(const [name,mutate] of [
  ['missing attempt',f=>delete f.handoff.attempt],
  ['attempt pin',f=>f.handoff.attempt.sha256='0'.repeat(64)],
  ['postcheck pin',f=>f.handoff.postcheck.sha256='0'.repeat(64)],
  ['source parent',f=>f.attempt.source.parent=G138_PINS.baseline],
  ['source tree',f=>f.post.source.tree=G138_PINS.tree],
  ['old map source',f=>f.post.source.head=G138_PINS.source],
  ['char falsely rebuilt',f=>f.post.charNotRebuilt=false],
  ['libs falsely rebuilt',f=>f.post.threeLibrariesReusedNotRebuilt=false],
  ['reuse inputs changed',f=>f.post.toolchainSdkInputsAndReuseUnchanged=false],
  ['old receipt relabeled CHAR_MAP',f=>f.attempt.state='CHAR_MAP_BUILD_PASS'],
  ['dirty source',f=>f.post.source.clean=false],
  ['map plan pin',f=>f.attempt.plan.sha256='0'.repeat(64)],
  ['original inputs pin',f=>f.plan.originalInputInventory.sha256='0'.repeat(64)],
  ['candidate config as retained library',f=>f.plan.reusedLibrariesAndChar[0]={path:path.join(f.roots.map,G138_CONFIG[0]),bytes:1,sha256:'0'.repeat(64)}],
])test('F682 map receipt rejects '+name,()=>{const f=mapFixture();mutate(f);assert.throws(()=>validateMap(f),/KRM_G138_/);});
const reuseFixture=()=>{const rows=Array.from({length:24},(_,i)=>({path:path.resolve('f682-fixture/input-'+i),bytes:1,
  sha256:hash(String(i)),matchesOriginalReceipt:true}));
  return {plan:{freshToolchainSdkAndDirectLinkInputBindings:rows},inventory:{toolchainAndDirectLinkInputs:rows.slice(0,20).map(r=>({...r})),
    projects:['3rdparty/libconfig/libconfig.vcxproj','3rdparty/rapidyaml/ryml.vcxproj','src/common/common.vcxproj','src/char/char-server.vcxproj']
      .map((project,i)=>({project,projectBlob:'1'.repeat(40),inputs:[{path:'src/common/reused-'+i+'.cpp',previewGitBlob:'1'.repeat(40)}]}))}};};
const trackedBindings=[
  [26956,'c07364508508b7e8ac7306caf8ff6d9d0a8b2127d7073e6a1cf0dce34fe81adb','e841718fe1914ea4d77275cb586e207178b1f724'],
  [5482496,'543b10adcc1b73cfd092042c8c5775b345ccb04dc3bdff4fc78020a981553c96','d2783859f6f550bc279527ee0dbf54345d03247e'],
  [7572,'b28d421f663c50aa457ccd994ff150bd5f1d1fdfa3a3ae0a20c44ba4758b7b8c','dd84b87efaa53f1dfd50d5238a4d18614035c33f'],
  [371200,'2b8e27c6426ca6e9ea70a574df7135349e4fc6b594f47b2a2c1555b2bb2427f3','bd2182c6a9221d8c5007bba3553db2cc258ee310'],
  [14782,'89834d733e1916f7d8bd82dfacf7e83b0d8589419b1f6a6f683221b05f19f79d','8920907e5fe7b80475ea77d93c1c1344585bc230'],
  [81408,'12d6974a65e801665b6d1c494f9ea18b498a01f50b3c4a587141a4db4b5e6fa4','21b6ebb24a38277b144aaa59b9833c9e3c0387e2']];
const relocatedFixture=()=>{const f=reuseFixture();f.roots={native:path.resolve('f682-fixture/native')};f.plan.source={root:f.roots.native};
  G138_TRACKED_REUSE.forEach((p,i)=>{const [bytes,sha256,previewGitBlob]=trackedBindings[i];
    f.inventory.toolchainAndDirectLinkInputs[i]={path:path.resolve('C:/Users/Administrator/source/ghost-island-rathena',p),
      bytes,sha256,previewGitBlob,trackedBytesExactPreview:true};
    f.plan.freshToolchainSdkAndDirectLinkInputBindings[i]={path:path.join(f.roots.native,p),bytes,sha256,matchesOriginalReceipt:true};});
  f.oid=(sha,p)=>trackedBindings[G138_TRACKED_REUSE.indexOf(p)]?.[2]||'1'.repeat(40);
  f.observe=r=>assert.equal(r.matchesOriginalReceipt,true);return f;};
test('F682 tracked relocation accepts pinned row shapes through the formal caller block',()=>{
  const f=relocatedFixture(),seen=[],source=fs.readFileSync(new URL('../krm-g138-build.mjs',import.meta.url),'utf8');
  const start=source.indexOf('    const paths=g138ReuseSourcePaths(inventory);'),end=source.indexOf('    const texts=new Map();',start);
  assert.ok(start>=0&&end>start);const git=(root,...a)=>{assert.equal(root,f.roots.native);
    assert.equal(a[0],'ls-tree');for(const p of G138_TRACKED_REUSE)assert.ok(a.slice(4).includes(p));
    return a.slice(4).map(p=>'100644 blob '+f.oid(a[2],p)+'\t'+p).join('\n');};
  new Function('g138ReuseSourcePaths','git','roots','O','requested','assertG138ReuseInputs','plan','inventory','ref',source.slice(start,end))
    (g138ReuseSourcePaths,git,f.roots,G138_PINS,G138_F682.source,assertG138ReuseInputs,f.plan,f.inventory,r=>seen.push(r.path));
  assert.equal(new Set(seen).size,24);assert.equal(f.inventory.toolchainAndDirectLinkInputs.filter(r=>!r.previewGitBlob).length,14);
  assert.deepEqual(seen,f.plan.freshToolchainSdkAndDirectLinkInputBindings.map(r=>r.path));
});
for(const [name,change] of [
  ['bytes changed',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].bytes++],
  ['hash changed',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].sha256='0'.repeat(64)],
  ['preview blob changed',f=>f.inventory.toolchainAndDirectLinkInputs[0].previewGitBlob='0'.repeat(40)],
  ['missing preview blob',f=>delete f.inventory.toolchainAndDirectLinkInputs[0].previewGitBlob],
  ['unconfirmed tracked bytes',f=>f.inventory.toolchainAndDirectLinkInputs[0].trackedBytesExactPreview=false],
  ['old Git blob changed',f=>{const oid=f.oid;f.oid=(sha,p)=>sha===G138_PINS.source&&G138_TRACKED_REUSE.includes(p)?'0'.repeat(40):oid(sha,p);}],
  ['new Git blob changed',f=>{const oid=f.oid;f.oid=(sha,p)=>sha===G138_F682.source&&G138_TRACKED_REUSE.includes(p)?'0'.repeat(40):oid(sha,p);}],
  ['missing validated roots',f=>f.roots=null],
  ['wrong relative path',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].path=path.join(f.roots.native,'3rdparty/mysql/lib/x64/wrong.lib')],
  ['unknown original root',f=>f.inventory.toolchainAndDirectLinkInputs[0].path=path.resolve('unknown-old',G138_TRACKED_REUSE[0])],
  ['unknown plan root',f=>f.plan.source.root=path.resolve('unknown-new')],
  ['unknown fresh root',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].path=path.resolve('unknown-new',G138_TRACKED_REUSE[0])],
  ['SDK relocation',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[6].path=path.resolve('moved-sdk/input-6')],
  ['fresh collision',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].path=f.plan.freshToolchainSdkAndDirectLinkInputBindings[1].path],
  ['old collision',f=>f.inventory.toolchainAndDirectLinkInputs[1]={...f.inventory.toolchainAndDirectLinkInputs[0]}],
  ['unconfirmed fresh row',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].matchesOriginalReceipt=false],
  ['changed fresh observation',f=>f.observe=()=>{throw Error('FRESH_REF_CHANGED');}],
])test('F682 tracked relocation rejects '+name,()=>{const f=relocatedFixture();change(f);
  assert.throws(()=>assertG138ReuseInputs(f.plan,f.inventory,f.observe,f.oid,f.roots),/KRM_G138_|FRESH_REF_CHANGED/);});
test('F682 reuse binds the original direct inputs and unchanged char/library Git inputs',()=>{
  const f=reuseFixture(),seen=[],available=new Set(g138ReuseSourcePaths(f.inventory));
  assert.equal(assertG138ReuseInputs(f.plan,f.inventory,r=>seen.push(r),(sha,p)=>available.has(p)?'1'.repeat(40):undefined),true);
  assert.equal(seen.length,24);
});
for(const [name,mutate] of [
  ['direct hash changed',f=>f.inventory.toolchainAndDirectLinkInputs[0].sha256='0'.repeat(64)],
  ['direct size changed',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].bytes++],
  ['missing input',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings.pop()],
  ['duplicate input',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[1]=f.plan.freshToolchainSdkAndDirectLinkInputBindings[0]],
  ['unconfirmed input',f=>f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].matchesOriginalReceipt=false],
  ['char compiling changed PA',f=>f.inventory.projects[3].inputs[0].path='src/map/persistent_agent.cpp'],
  ['missing project identity',f=>delete f.inventory.projects[3].projectBlob],
  ['missing input identity',f=>delete f.inventory.projects[3].inputs[0].previewGitBlob],
])test('F682 reuse rejects '+name,()=>{const f=reuseFixture();mutate(f);assert.throws(()=>assertG138ReuseInputs(f.plan,f.inventory,()=>{},()=> '1'.repeat(40)),/KRM_G138_/);});
test('F682 reuse rejects a changed char Git input',()=>{const f=reuseFixture();
  assert.throws(()=>assertG138ReuseInputs(f.plan,f.inventory,()=>{},(sha,p)=>sha===G138_F682.source&&p.endsWith('.cpp')?'0'.repeat(40):'1'.repeat(40)),/REUSE_SOURCE_CHANGED/);});
test('F682 tiny direct-input file check rejects changed bytes and cleans its own fixture',t=>{
  const parent=fs.realpathSync.native(os.tmpdir()),temp=fs.mkdtempSync(path.join(parent,'g124-f682-tiny-'));
  t.after(()=>{assert.equal(path.dirname(path.resolve(temp)).toLowerCase(),parent.toLowerCase());
    assert.match(path.basename(temp),/^g124-f682-tiny-/);fs.rmSync(temp,{recursive:true});assert.equal(fs.existsSync(temp),false);
    console.log('F682_FIXTURE_CLEANED '+temp);});
  const f=reuseFixture();f.plan.freshToolchainSdkAndDirectLinkInputBindings.forEach((r,i)=>{
    r.path=path.join(temp,'input-'+i);const body=Buffer.from(String(i));fs.writeFileSync(r.path,body);r.bytes=body.length;r.sha256=hash(body);});
  f.inventory.toolchainAndDirectLinkInputs=f.plan.freshToolchainSdkAndDirectLinkInputBindings.slice(0,20).map(r=>({...r}));
  const observe=r=>{const body=fs.readFileSync(r.path);assert.equal(body.length,r.bytes);assert.equal(hash(body),r.sha256);};
  assert.equal(assertG138ReuseInputs(f.plan,f.inventory,observe,()=> '1'.repeat(40)),true);
  fs.writeFileSync(f.plan.freshToolchainSdkAndDirectLinkInputBindings[0].path,'x');
  assert.throws(()=>assertG138ReuseInputs(f.plan,f.inventory,observe,()=> '1'.repeat(40)),/Expected values/);
  console.log(JSON.stringify({F682_FIXTURE:temp,files:fs.readdirSync(temp).length,bytes:38}));
});
const bodiesFixture=()=>({tpFunctionBodies:Array.from({length:13},(_,i)=>({path:'src/map/persistent_agent.cpp',symbol:'void retained_'+i+'('}))});
const bodiesText=()=>Array.from({length:13},(_,i)=>'void retained_'+i+'() { keep(); }').join('\n');
test('F682 thirteen TP bodies remain byte equal to the retained 6e source',()=>{
  assert.equal(assertG138CompositeBodies(bodiesFixture(),()=>bodiesText()),true);
  assert.throws(()=>assertG138CompositeBodies(bodiesFixture(),sha=>sha===G138_F682.source?bodiesText().replace('keep();','changed();'):bodiesText()),/COMPOSITE_BODY_CHANGED/);
  const bad=bodiesFixture();bad.tpFunctionBodies[12]=bad.tpFunctionBodies[0];
  assert.throws(()=>assertG138CompositeBodies(bad,()=>bodiesText()),/COMPOSITE_BODY_SET/);
});
test('F682 coverage preserves 22/89 source identities and never claims char rebuilt or SQL proof',()=>{
  const b={native_build:f682Contract().native_build,native_git_sha:G138_F682.source,tests_result:'PASS',
    evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_run:[
      {test_suite:'ATOMIC_TP_DISABLED_SOURCE_STUBS',checks:22,result:'PASS',source_sha:G138_PINS.source},
      {test_suite:'ATOMIC_TP_FINAL_SAVE_STUBS',checks:89,result:'PASS',source_sha:G138_PINS.testSource}],
    test_applicability:[{}, {disposition:'REUSE_EXACT_TWELVE_FUNCTIONS_WITH_SQL_TRANSPORT_STUBS',source_body_equivalence:true,db_verified:false,runtime_verified:false},
      {disposition:'REUSE_EXACT_THIRTEEN_TP_BODIES',product_source_sha:G138_F682.source,test_source_sha:G138_PINS.source,
        source_body_equivalence:true,db_verified:false,runtime_verified:false}],
    artifact_source_identities:{map:G138_F682.source,char:G138_PINS.source,libraries:G138_PINS.source,login:G138_PINS.baseline,config:G138_PINS.baseline},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  assert.equal(scopedCoverage(b),true);
  const old=structuredClone(b);old.native_build=contract().native_build;old.native_git_sha=G138_PINS.source;
  delete old.artifact_source_identities;old.test_applicability.pop();assert.equal(scopedCoverage(old),true);
  for(const mutate of [x=>x.tests_run[0].source_sha=G138_F682.source,x=>x.tests_run[1].source_sha=G138_F682.source,
    x=>x.artifact_source_identities.char=G138_F682.source,x=>x.test_applicability[2].db_verified=true,
    x=>x.native_build.source_sha=G138_PINS.source,x=>x.native_git_sha=G138_PINS.source,
    x=>x.native_build.parent_sha=G138_PINS.baseline,x=>x.native_build.source_tree=G138_PINS.tree,
    x=>x.native_build.release_ref=G138_PINS.ref]){
    const bad=structuredClone(b);mutate(bad);assert.throws(()=>scopedCoverage(bad),/KRM_G138_/);}
});
test('G138 evidence pins are complete SHA256 values',()=>{for(const h of Object.values(G138_PINS.evidence))assert.match(h,/^[a-f0-9]{64}$/);});
for(const [name,change] of [
  ['Native source',c=>c.native.accepted_source_sha='0'.repeat(40)],
  ['source pin',c=>c.native_build.source_sha='0'.repeat(40)],
  ['source tree',c=>c.native_build.source_tree='0'.repeat(40)],
  ['release ref',c=>c.native_build.release_ref='refs/heads/main'],
  ['repository',c=>c.native.repository='https://example.invalid/native.git'],
  ['baseline',c=>c.native_build.baseline_sha='0'.repeat(40)],
  ['parent',c=>c.native_build.parent_sha='0'.repeat(40)],
  ['predecessor',c=>c.rollover.predecessor.release.native_sha='0'.repeat(40)],
  ['adopt mode',c=>c.rollover.native_mode='ADOPT'],
  ['runtime path',c=>c.native_build.changed_runtime_paths.pop()],
  ['extra runtime',c=>c.native_build.changed_runtime_paths.push('src/login/login.cpp')],
  ['candidate config',c=>c.native_build.changed_config_paths.push(G138_CONFIG[0])],
  ['missing receipt',c=>delete c.native_build.evidence.tail],
  ['wrong receipt',c=>c.native_build.evidence.build='0'.repeat(64)],
  ['extra receipt',c=>c.native_build.evidence.db='0'.repeat(64)],
  ['extra profile field',c=>c.native_build.enabled=true],
])test('G138 profile rejects '+name,()=>{const c=contract();change(c);assert.throws(()=>g138Profile(c),/KRM_G138_/);});
const artifactRows=root=>G138_ARTIFACTS.map(([rel,bytes,sha256])=>({path:path.resolve(root,rel),bytes,sha256}));
test('G138 requires same-build char/map binaries and their symbols',()=>{
  assert.equal(assertG138ArtifactBindings(artifactRows(path.resolve('g138-fixture')),path.resolve('g138-fixture')),true);
});
for(const [name,change] of [
  ['char pair hash',r=>r[3].sha256='0'.repeat(64)],['map pair hash',r=>r[5].sha256='0'.repeat(64)],
  ['char symbols',r=>r[4].sha256='0'.repeat(64)],['map symbols',r=>r[6].sha256='0'.repeat(64)],
  ['wrong size',r=>r[5].bytes++],['different build root',r=>r[3].path=path.resolve('other-build/char-server.exe')],
  ['missing map',r=>r.splice(5,1)],['extra config output',r=>r.push({path:'conf/persistent_agent_commands.json',bytes:1,sha256:'0'.repeat(64)})],
  ['duplicate char',r=>r[5]=r[3]],['new login output',r=>r[5].path=path.resolve('g138-fixture/bin/login-server.exe')],
])test('G138 artifact gate rejects '+name,()=>{
  const root=path.resolve('g138-fixture'),rows=artifactRows(root);change(rows);
  assert.throws(()=>assertG138ArtifactBindings(rows,root),/KRM_G138_ARTIFACT_/);
});
const E=process.env.G138_EVIDENCE_ROOT,N=process.env.G138_NATIVE_ROOT,B=process.env.G138_BASELINE_RECEIPT;
const actualAvailable=!!(E&&N&&B);
test('G138 actual importer coverage baseline and restored receipt retain all accepted data',
  {skip:actualAvailable?false:'Requires existing G138 private receipt/source roots; no synthetic PASS'},t=>{
  const parent=fs.realpathSync.native(os.tmpdir()),temp=fs.mkdtempSync(path.join(parent,'g124-g138-import-'));
  console.log(JSON.stringify({G138_FIXTURE_CREATED:temp}));
  t.after(()=>{assert.equal(path.dirname(path.resolve(temp)).toLowerCase(),parent.toLowerCase());
    assert.match(path.basename(temp),/^g124-g138-import-/);fs.rmSync(temp,{recursive:true});assert.equal(fs.existsSync(temp),false);console.log(JSON.stringify({G138_FIXTURE_CLEANED:temp}));});
  const reference=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:hash(b)};};
  const metadataRoot=path.resolve(import.meta.dirname,'../../..'),buildRoot=path.join(E,'g138-option-a-final-preparation/release-x64-build-pending');
  const input={schema_version:'krm-scoped-native-build-input-v1',owner_task_id:contract().owner,contract:contract(),
    roots:{native:N,build:buildRoot,metadata:metadataRoot},evidence:{baseline:reference(B),
      build:reference(path.join(buildRoot,'logs/release-build-binding-delta.json')),
      publication:reference(path.join(buildRoot,'logs/source-publication-receipt.json')),
      disabled:reference(path.join(E,'g138-option-a-final-preparation/disabled-path-correction/package-index.json')),
      tail:reference(path.join(E,'g138-tp-final-save/package-final-index.json'))}};
  const put=(v,name='input.json')=>{const p=path.join(temp,name),b=Buffer.from(JSON.stringify(v));fs.writeFileSync(p,b);return [p,hash(b)];};
  const [file,digest]=put(input),options={owner:input.owner_task_id,sha:G138_PINS.source};
  const result=importExistingNativeBuild(file,digest,options);assert.equal(scopedCoverage(result),true);
  const baseline={release:{native_sha:G138_PINS.baseline},native:G138_BASELINE.map(([p,sha256])=>({path:'.local/ro-stack/rathena/'+p,sha256}))};
  assert.equal(assertScopedBaseline(result,baseline),true);assert.equal(inspectExistingNativeBuild(result,N,input.contract),result);
  assert.deepEqual(result.artifacts.map(r=>r.path),['char-server.exe','login-server.exe','map-server.exe']);
  assert.equal(result.artifacts[1].sha256,G138_BASELINE[1][1]);assert.deepEqual(result.config_artifacts.map(r=>[r.source_path,r.sha256]),G138_BASELINE.slice(3));
  assert.deepEqual(result.tests_run.map(r=>[r.checks,r.source_sha]),[[22,G138_PINS.source],[89,G138_PINS.testSource]]);
  assert.equal(result.test_applicability[1].db_verified,false);assert.equal(result.test_applicability[1].runtime_verified,false);
  for(const field of ['native_rebuilt','binaries_copied','tests_executed_by_importer','production_touched'])assert.equal(result[field],false);
  const wrongSource=structuredClone(baseline);wrongSource.release.native_sha='0'.repeat(40);
  assert.throws(()=>assertScopedBaseline(result,wrongSource),/KRM_SCOPED_BASELINE_SOURCE/);
  for(const row of baseline.native){const changed=structuredClone(baseline);changed.native.find(r=>r.path===row.path).sha256='0'.repeat(64);
    assert.throws(()=>assertScopedBaseline(result,changed),/KRM_SCOPED_BASELINE_ARTIFACT/);}
  const login=structuredClone(result);login.artifacts[1].sha256='0'.repeat(64);
  assert.throws(()=>inspectExistingNativeBuild(login,N,input.contract),/KRM_EXISTING_RECEIPT_CHANGED/);
  const bogusTest=structuredClone(result);bogusTest.tests_run[1].source_sha=G138_PINS.source;
  assert.throws(()=>scopedCoverage(bogusTest),/KRM_G138_COVERAGE/);
  for(const change of [i=>delete i.evidence.tail,i=>i.evidence.build.sha256='0'.repeat(64),
    i=>i.roots.build=temp,i=>i.candidate_config_outputs=[],i=>i.contract.native_build.source_tree='0'.repeat(40)]){
    const bad=structuredClone(input);change(bad);const [p,h]=put(bad,'bad.json');assert.throws(()=>importExistingNativeBuild(p,h,options),/KRM_G138_/);}
  const corrupted=path.join(temp,'bad-receipt.json');fs.writeFileSync(corrupted,'{}');
  const bad=structuredClone(input);bad.evidence.build.path=corrupted;const [badFile,badHash]=put(bad,'changed-receipt.json');
  assert.throws(()=>importExistingNativeBuild(badFile,badHash,options),/KRM_G138_REFERENCE_CHANGED/);
  console.log(JSON.stringify({G138_ACTUAL_IMPORT:'PASS',source:G138_PINS.source,retained:result.accepted_baseline_artifacts,
    fixtures:{root:temp,files:fs.readdirSync(temp).length,logicalBytes:fs.readdirSync(temp).reduce((n,p)=>n+fs.statSync(path.join(temp,p)).size,0)},
    runtime:'NOT_RUN',DB:'NOT_RUN',original22and89:'REUSED_NOT_RERUN'}));
});
