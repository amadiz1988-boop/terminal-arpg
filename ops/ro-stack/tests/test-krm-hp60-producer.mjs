import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deriveHp60Producer,hp60ProducerFiles,hp60MetadataSummary,assertHp60MetadataBudget} from '../krm-hp60-producer.mjs';
import {hp60AuthorityAction,rebindHp60Inputs} from '../krm-hp60-authority-publication.mjs';
import {HP60_SUCCESSOR as S} from '../krm-hp60-successor.mjs';
import {HP60_PINS as P} from '../krm-hp60-build.mjs';
import {hp60Contract} from './hp60-contract-fixture.mjs';
import {loadKrmSealBinding} from '../krm-release-identity.mjs';
import {sealReleaseData,bytesHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {stagesFor} from '../krm-executor-contract.mjs';
import {SKILL516,liveSkill516,skill516Rows} from '../krm-skill516-config.mjs';
import {WEB_CANDIDATE_SCHEMA,OVERLAY_SCHEMA,OVERLAY_PATHS,filesDigest} from '../krm-web-candidate-stage.mjs';
const h=x=>bytesHash(Buffer.from(x)),sha=x=>h(x).slice(0,40);
function fixture(t,config=[]){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hp60-producer-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,v)=>{
    const f=path.join(root,p),b=Buffer.from(JSON.stringify(v));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);
    return {path:p,sha256:bytesHash(b)};
  };
  const load=r=>{const b=fs.readFileSync(path.join(root,r.path));assert.equal(bytesHash(b),r.sha256);return JSON.parse(b);};
  const contract=hp60Contract(),profile=contract.native_build;
  contract.native.accepted_source_sha=S.parent;contract.native.release_ref='refs/heads/parent';
  const build={native_git_sha:S.native,canonical_repository:P.repository,canonical_branch:P.ref.slice(11),native_build:profile,
    artifacts:['char-server.exe','login-server.exe','map-server.exe'].map(n=>({path:n,sha256:h(n),size:12})),
    config_artifacts:profile.config_paths.map(n=>({source_path:n,sha256:h(n),size:12}))};
  const manifest={promotion_mode:contract.mode,web_git_sha:contract.web.accepted_source_sha,candidate_commit:contract.web.accepted_source_sha,
    candidate_native_commit:S.parent,asset_git_sha:contract.assets.git_sha,asset_release:contract.assets.release_tag,
    asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256,
    removed_files:[{path:'retired-old-history'}],
    files:[{path:'ops/ro-stack/dashboard/app.js',sha256:h('web'),size:12,source_class:'GIT_SOURCE',production_preimage:'ABSENT'}]};
  const product={deploy_id:'PRODUCT',fence:39,receipt_sha256:put('.local/ro-stack/krm-transactions/PRODUCT/final-receipt.json',
    {result:'PROMOTED',transaction_id:'PRODUCT',fencing_generation:39}).sha256,inventory_sha256:h('product inventory'),native_sha:sha('product native'),
    asset_sha:contract.assets.git_sha};
  const prior=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:S.predecessor,owner_task_id:S.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:h('old executor'),adapter:'canonical-krm-native'},
    sources:{web:{repository:contract.web.repository,ref:contract.web.release_ref,sha:contract.web.accepted_source_sha},
      native:{repository:P.repository,ref:'refs/heads/parent',sha:S.parent},assets:{repository:'https://github.com/'+contract.assets.repository+'.git',
        ref:contract.assets.release_ref,sha:contract.assets.git_sha}},
    predecessor:{product,transaction:{transaction_id:'PRODUCT',fence:39,revision:13,status:'FINALIZED',receipt_sha256:product.receipt_sha256}},
    inventory:manifest.files.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),changes:[],
    private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('schema'),schema_after:h('schema'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},cutover:{product_version:S.predecessor}});
  const tx='.local/ro-stack/krm-transactions/'+S.predecessor;
  const priorRef=put(tx+'/bundle/producer-release.json',prior);
  const bundle={...(config.length?{predecessor:{}}:{}),owner_task_id:S.owner,
    release:{web_sha:prior.sources.web.sha,native_sha:S.parent,asset_sha:prior.sources.assets.sha},
    config_identity_sha256:h('config'),files:manifest.files.map(({path,sha256,source_class})=>({path,sha256,source_class})),sql:[],config:structuredClone(config),
    native:[...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,sha256:r.path==='map-server.exe'?h('old map'):r.sha256})),
      ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,sha256:r.sha256}))],
    producer_binding:{release:{path:'producer-release.json',sha256:priorRef.sha256}}};
  const bundleHash=h('bound current bundle'),lease={owner_task_id:S.owner,lease_id:S.lease,status:'ACTIVE',transaction_id:S.predecessor,
    fencing_generation:S.fence,bundle_sha256:bundleHash};
  const journal={transaction_id:S.predecessor,owner_task_id:S.owner,status:'APPLIED',revision:12,bundle_sha256:bundleHash,lease,stages:{}};
  for(const stage of stagesFor(bundle))journal.stages[stage]=put(tx+'/stages/'+stage+'.json',{
    stage,result:'COMPLETE',transaction_id:S.predecessor,owner_task_id:S.owner,lease_id:S.lease,fencing_generation:40,
    bundle_sha256:bundleHash,config_identity_sha256:bundle.config_identity_sha256});
  const pending={...lease,release:bundle.release},state={production_drift:'OPEN',deployment_lease:'ACTIVE',drift_reason:'KRM_SUCCESSOR_PENDING',
    pending_krm_transaction:S.predecessor,fencing_generation:40,current_deploy_id:'PRODUCT',last_deploy_receipt_sha256:product.receipt_sha256,
    last_deploy_receipt:'.local/ro-stack/krm-transactions/PRODUCT/final-receipt.json',current_native_git_sha:product.native_sha,current_asset_git_sha:product.asset_sha};
  const current=new Map([...bundle.files,...bundle.native,...bundle.config].map(r=>[r.path,{sha256:r.sha256,size:12}]));
  contract.rollover.archive_limits={objects:999,references:999,physical_bytes:999999};
  const facts={head:sha('main'),remote_tooling_sha:sha('main'),clean:true,repository:prior.sources.web.repository,fingerprint:h('new executor')};
  return {root,contract,prior,manifest,build,current,facts,limits:{objects:100,references:120,physical_bytes:1048576},
    snapshot:{bundle,journal,lease,pending,state,bundleHash,journalHash:S.journal,load}};
}
test('producer derives Native-only inputs from APPLIED evidence and the real binding consumer accepts them',t=>{
  const f=fixture(t),before=structuredClone({contract:f.contract,prior:f.prior,manifest:f.manifest,build:f.build});
  const draft=deriveHp60Producer(f),output=path.join(f.root,'output');fs.mkdirSync(output);
  const plan=hp60ProducerFiles(draft,f.build,output);
  for(const [name,bytes] of plan.files)fs.writeFileSync(path.join(output,name),bytes);
  const binding=loadKrmSealBinding(plan.inputs);
  assert.equal(binding.release.release_id,S.transaction);assert.equal(binding.release.sources.native.sha,S.native);
  assert.deepEqual(binding.release.changes.map(r=>r.path),['.local/ro-stack/rathena/map-server.exe']);
  assert.deepEqual(binding.release.cutover.mutation_scope,['NATIVE']);
  assert.equal(binding.release.cutover.bundle_sha256,undefined);
  assert.deepEqual(binding.contract.rollover.archive_limits,f.limits);
  assert.notDeepEqual(binding.contract.rollover.archive_limits,f.contract.rollover.archive_limits);
  assert.equal(binding.contract.rollover.predecessor.lease_id,S.lease);
  assert.equal(binding.contract.rollover.predecessor.journal_revision,12);
  assert.equal(binding.release.predecessor.transaction.fence,40);
  assert.deepEqual(draft.manifest.removed_files,[]);
  assert.equal(draft.manifest.files[0].production_preimage,undefined);
  assert.equal(draft.manifest.files[0].production_preimage_sha256,f.manifest.files[0].sha256);
  assert.deepEqual({contract:f.contract,prior:f.prior,manifest:f.manifest,build:f.build},before);
  const boundOut=path.join(f.root,'bound');fs.mkdirSync(boundOut);
  const bound=rebindHp60Inputs(plan.inputs,f.facts,boundOut);
  assert.equal(loadKrmSealBinding(JSON.parse(fs.readFileSync(bound.inputs.path))).release.digest,binding.release.digest);
  fs.appendFileSync(plan.inputs.buildReceipt,' ');assert.throws(()=>loadKrmSealBinding(plan.inputs),/HASH/);
});
test('producer binds overlay source paths and comparison hashes into the consumed manifest',t=>{
  const f=fixture(t),source=path.join(f.root,'g106'),journal=path.join(f.root,'sealed',S.predecessor,'journal.json');
  for(const p of OVERLAY_PATHS){
    const row={path:p,sha256:h(p),size:12,source_class:'GIT_SOURCE'};
    f.manifest.files.push(row);f.snapshot.bundle.files.push(row);f.current.set(p,{sha256:row.sha256,size:12});
  }
  const manifestHash=h('source manifest'),proof={schema_version:OVERLAY_SCHEMA,authorization:'G8L-169 gb-f16b',
    source_root:source,web_git_sha:S.web,files:OVERLAY_PATHS.map(p=>({path:p,source_path:path.join(source,p),sha256:h(p),size:12,
      comparison:{sealed_payload_path:path.join(path.dirname(journal),'bundle/payload',p),sealed_payload_sha256:h(p),
        manifest_file_sha256:h(p),source_manifest_path:path.join(f.root,'source-manifest.json'),source_manifest_sha256:manifestHash,
        predecessor_transaction:S.predecessor,predecessor_journal_path:journal,predecessor_journal_sha256:S.journal,
        predecessor_bundle_sha256:f.snapshot.bundleHash}}))};
  const overlays={proof_sha256:h('pinned proof file'),proof_digest:h(JSON.stringify(proof)),proof};
  const receipt={schema_version:WEB_CANDIDATE_SCHEMA,web_git_sha:S.web,asset_git_sha:f.manifest.asset_git_sha,
    production_used:false,file_count:f.manifest.files.length,files_digest:filesDigest(f.manifest.files),source_manifest_sha256:manifestHash,
    candidate_root:path.join(f.root,'candidate'),private_asset_checkout_root:path.join(f.root,'private'),
    private_asset_base_package_root:path.join(f.root,'base'),hash_pinned_overlays:overlays};
  const draft=deriveHp60Producer({...f,webCandidate:receipt}),output=path.join(f.root,'output');fs.mkdirSync(output);
  const plan=hp60ProducerFiles(draft,f.build,output);
  for(const [name,bytes] of plan.files)fs.writeFileSync(path.join(output,name),bytes);
  const binding=loadKrmSealBinding(plan.inputs);
  assert.equal(binding.release.release_id,S.transaction);
  assert.deepEqual(JSON.parse(fs.readFileSync(plan.inputs.manifestPath,'utf8')).hash_pinned_overlays,overlays);
  assert.equal(draft.manifest.candidate_root,receipt.candidate_root);
  receipt.hash_pinned_overlays.proof.files[0].comparison.predecessor_journal_sha256=h('other');
  receipt.hash_pinned_overlays.proof_digest=h(JSON.stringify(receipt.hash_pinned_overlays.proof));
  assert.throws(()=>deriveHp60Producer({...f,webCandidate:receipt}),/OVERLAY_BINDING/);
});
for(const [name,change] of [
  ['wrong predecessor source',f=>f.prior.sources.native.sha=S.native],
  ['FINALIZED predecessor',f=>f.snapshot.journal.status='FINALIZED'],
  ['revision',f=>f.snapshot.journal.revision++],['journal hash',f=>f.snapshot.journalHash=h('changed')],
  ['lease identity',f=>f.snapshot.lease.lease_id='other'],['lease owner',f=>f.snapshot.lease.owner_task_id='other'],
  ['lease status',f=>f.snapshot.lease.status='RELEASED'],['fence',f=>f.snapshot.lease.fencing_generation=41],
  ['pending',f=>f.snapshot.pending.transaction_id='other'],['state',f=>f.snapshot.state.production_drift='CLOSED'],
  ['build source',f=>f.build.native_git_sha=S.parent],['Native config change',f=>f.build.config_artifacts[0].sha256=h('new config')],
  ['missing archive limits',f=>delete f.limits],['zero archive limit',f=>f.limits.objects=0],
  ['dirty main',f=>f.facts.clean=false],['unpublished main',f=>f.facts.remote_tooling_sha=sha('other')],
  ['Web drift',f=>f.current.get(f.manifest.files[0].path).sha256=h('drift')],
  ['Native drift',f=>f.current.get('.local/ro-stack/rathena/map-server.exe').sha256=h('drift')],
  ['Native removal',f=>f.build.artifacts.pop()],['Web removal',f=>f.manifest.files.pop()],
  ['SQL policy change',f=>f.prior.database.schema_after=h('different')],
  ['stage bytes',f=>fs.appendFileSync(path.join(f.root,Object.values(f.snapshot.journal.stages)[0].path),' ')],
  ['missing stage',f=>delete f.snapshot.journal.stages.web],
  ['prior receipt bytes',f=>fs.appendFileSync(path.join(f.root,'.local/ro-stack/krm-transactions/PRODUCT/final-receipt.json'),' ')],
])test('producer rejects '+name+' before producing seal inputs',t=>{
  const f=fixture(t);change(f);assert.throws(()=>deriveHp60Producer(f));
  assert.equal(fs.existsSync(path.join(f.root,'output')),false);
});
test('production CLI rejects test-mode and execute before any live input or write',async()=>{
  for(const extra of [{'test-mode':'true'},{execute:'true'}])await assert.rejects(hp60AuthorityAction({
    action:'hp60-authority-produce',owner:S.owner,transaction:S.transaction,...extra}),/EXACT_SCOPE|PREPARE_READ_ONLY/);
});
function appliedSkill516Fixture(t){
  const row={path:SKILL516.source.path,source:'config/stack.config.psd1',sha256:SKILL516.sha256,
    preimage_sha256:SKILL516.sha256};
  const f=fixture(t,[row]);
  f.contract.rollover.predecessor.transaction_id='PRODUCT';
  f.contract.rollover.predecessor.terminal='FINALIZED';
  f.contract.rollover.source_config_amendment=structuredClone(SKILL516);
  f.contract.rollover.config={...f.contract.rollover.config,path:SKILL516.source.path,mode:'ADOPT'};
  f.snapshot.bundle.predecessor={source_config_amendment:{...structuredClone(SKILL516),before:{
    path:'.local/ro-stack/krm-transactions/PRODUCT/bundle/config/stack.config.psd1',
    sha256:SKILL516.before_sha256}}};
  return f;
}
test('producer retains applied skill516 config without replaying the prior amendment',t=>{
  const f=appliedSkill516Fixture(t),before=structuredClone({contract:f.contract,bundle:f.snapshot.bundle});
  const stale=structuredClone(f.contract);stale.rollover.predecessor.terminal='APPLIED';
  assert.throws(()=>skill516Rows(stale,{test_mode:true},Buffer.alloc(0),Buffer.alloc(0)),/KRM_SKILL516_CONTRACT/);
  const draft=deriveHp60Producer(f);
  assert.equal(draft.contract.rollover.source_config_amendment,undefined);
  assert.equal(liveSkill516(f.root,f.snapshot.bundle,draft.contract),null);
  assert.equal(draft.contract.rollover.config.mode,'ADOPT');
  assert.equal(draft.contract.rollover.config.sha256,SKILL516.sha256);
  assert.equal(draft.contract.rollover.config.preimage_sha256,SKILL516.sha256);
  assert.deepEqual(draft.release.changes.map(r=>r.path),['.local/ro-stack/rathena/map-server.exe']);
  assert.deepEqual({contract:f.contract,bundle:f.snapshot.bundle},before);
});
for(const [name,change] of [
  ['unapproved amendment',f=>f.contract.rollover.source_config_amendment.authorization='other'],
  ['sealed amendment',f=>f.snapshot.bundle.predecessor.source_config_amendment.sha256=h('other')],
  ['before reference',f=>f.snapshot.bundle.predecessor.source_config_amendment.before.path='other'],
  ['retained config',f=>f.snapshot.bundle.config[0].sha256=SKILL516.before_sha256],
])test('producer rejects invalid retained skill516 '+name,t=>{
  const f=appliedSkill516Fixture(t);change(f);
  assert.throws(()=>deriveHp60Producer(f),/KRM_HP60_PRODUCER_RETAINED_CONFIG_AMENDMENT/);
});

test('metadata budget counts UTF-8 bytes and reports required bytes before output',()=>{
  const files=new Map([['one.json',Buffer.from('{"字":"值"}\n')],['two.json',Buffer.from('{}\n')]]);
  const before=[...files].map(([name,bytes])=>[name,Buffer.from(bytes)]),summary=hp60MetadataSummary(files);
  assert.equal(summary.metadata_bytes,17);
  assert.deepEqual(summary.metadata_files.map(r=>r.bytes),[14,3]);
  assert.equal(summary.metadata_files[0].sha256,bytesHash(files.get('one.json')));
  assert.throws(()=>assertHp60MetadataBudget(summary,16),/KRM_HP60_PRODUCER_METADATA_BUDGET required_bytes=17 budget_bytes=16/);
  assert.doesNotThrow(()=>assertHp60MetadataBudget(summary,17));
  assert.deepEqual([...files],before);
});
