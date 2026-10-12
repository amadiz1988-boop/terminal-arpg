import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {KRM,loadKrmSealBinding} from '../krm-release-identity.mjs';
import {sealReleaseData,bytesHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {validateToolingAuthority,TOOLING_REF,REPOSITORY} from '../krm-v2-authority.mjs';
import {HP60_PINS as P} from '../krm-hp60-build.mjs';
import {hp60Contract} from './hp60-contract-fixture.mjs';
import {HP60_SUCCESSOR as S,MAIN_TOOLING_REF} from '../krm-hp60-successor.mjs';
import {verifyAppliedForwardPredecessor} from '../krm-rollover-admission.mjs';
import {stagesFor,verifiedPredecessorNextFence} from '../krm-executor-contract.mjs';
const h=x=>x.repeat(64),s=x=>x.repeat(40);
function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hp60-binding-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(p,o)=>{const file=path.join(root,p),b=JSON.stringify(o);fs.writeFileSync(file,b);return [file,bytesHash(Buffer.from(b))];};
  const c=hp60Contract(),build={native_git_sha:P.source,canonical_repository:P.repository,canonical_branch:P.ref.slice(11),
    native_build:c.native_build,artifacts:[{path:'map-server.exe',sha256:h('1'),size:10}],config_artifacts:[]};
  const manifest={promotion_mode:c.mode,web_git_sha:c.web.accepted_source_sha,candidate_commit:c.web.accepted_source_sha,
    candidate_native_commit:P.source,asset_git_sha:c.assets.git_sha,asset_release:c.assets.release_tag,
    asset_package_sha256:c.assets.package_sha256,asset_manifest_sha256:c.assets.manifest_sha256,
    files:[{path:'ops/ro-stack/dashboard/app.js',sha256:h('2'),size:10,source_class:'GIT_SOURCE'}]};
  const predecessor={product:{deploy_id:'PRODUCT',fence:39,receipt_sha256:h('3'),inventory_sha256:h('4'),native_sha:P.parent,asset_sha:c.assets.git_sha},
    transaction:{transaction_id:S.predecessor,fence:40,revision:12,status:'APPLIED',receipt_sha256:S.journal}};
  c.rollover={...c.rollover,evidence_closure:'CURRENT_BASELINE_V1',config:{mode:'ADOPT'},predecessor:{
    terminal:'APPLIED',owner_task_id:P.owner,lease_id:S.lease,transaction_id:S.predecessor,
    bundle_sha256:h('6'),journal_revision:12,journal_sha256:S.journal,release:{native_sha:P.parent}}};
  const body={schema_version:RELEASE_SCHEMA,release_id:S.transaction,owner_task_id:P.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:h('7'),adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:c.web.accepted_source_sha},
      native:{repository:P.repository,ref:P.ref,sha:P.source},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:c.assets.git_sha}},
    predecessor,inventory:[...manifest.files,{path:'.local/ro-stack/rathena/map-server.exe',sha256:h('1'),size:10,source_class:'NATIVE_BINARY'}],
    changes:[{path:'.local/ro-stack/rathena/map-server.exe',operation:'REPLACE',before_sha256:h('8'),after_sha256:h('1')}],
    private_assets:{manifest_sha256:c.assets.manifest_sha256,package_sha256:c.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('9'),schema_after:h('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:S.transaction,executor_exact_sha:s('a'),
      sql_identity:h('a'),config_identity:h('b'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:h('c'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:h('d'),automatic_destructive_sql:false}}};
  let release=sealReleaseData(body);
  const args=()=>{
    const [manifestPath,manifestSha256]=write('manifest.json',manifest),[buildReceipt,buildSha256]=write('build.json',build);
    c.binding={manifest_sha256:manifestSha256,native_build_sha256:buildSha256,predecessor:release.predecessor,release_manifest_digest:release.digest};
    const [contractFile,contractSha256]=write('contract.json',c),[releaseFile,releaseSha256]=write('release.json',release);
    return {contractFile,contractSha256,releaseFile,releaseSha256,manifestPath,manifestSha256,buildReceipt,buildSha256,owner:P.owner};
  };
  const facts={head:s('a'),remote_tooling_sha:s('a'),clean:true,repository:REPOSITORY,fingerprint:h('7')};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:MAIN_TOOLING_REF,
    executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:s('a'),executor_fingerprint:h('7'),
    release_admissions:{[S.transaction]:{status:'ACTIVE',owner_task_id:P.owner,manifest_digest:release.digest,product_version:S.transaction}}};
  return {c,build,manifest,release,args,authority,facts,reseal:()=>release=sealReleaseData(body),body};
}
test('HP60 APPLIED forward build tuple seals; canonical authority still requires exact digest',t=>{
  const f=fixture(t);assert.equal(loadKrmSealBinding(f.args()).release.sources.native.sha,P.source);
  assert.doesNotThrow(()=>validateToolingAuthority(f.release,f.authority,f.facts));
});
for(const [name,mutate] of [
  ['owner',f=>f.c.owner='other'],['lease',f=>f.c.rollover.predecessor.lease_id=''],
  ['journal revision',f=>f.c.rollover.predecessor.journal_revision++],
  ['journal hash',f=>f.c.rollover.predecessor.journal_sha256=h('0')],
  ['rollback',f=>f.c.rollback.automatic_destructive_sql=true],
  ['build SHA',f=>f.build.native_git_sha=P.parent],['build profile',f=>f.build.native_build={profile:'old'}],
  ['inventory hash',f=>f.build.artifacts[0].sha256=h('0')],
])test('HP60 seal rejects '+name,t=>{const f=fixture(t);mutate(f);assert.throws(()=>loadKrmSealBinding(f.args()));});
for(const [name,mutate] of [
  ['missing exact admission',f=>delete f.authority.release_admissions[S.transaction]],
  ['wildcard admission',f=>{f.authority.release_admissions['*']=f.authority.release_admissions[S.transaction];delete f.authority.release_admissions[S.transaction];}],
  ['digest',f=>f.authority.release_admissions[S.transaction].manifest_digest=h('0')],
  ['owner',f=>f.authority.release_admissions[S.transaction].owner_task_id='other'],
  ['legacy tooling ref',f=>f.authority.tooling_ref=TOOLING_REF],
  ['executor SHA',f=>f.authority.tooling_sha=s('b')],
  ['unpublished tooling',f=>f.facts.remote_tooling_sha=s('0')],['dirty tooling',f=>f.facts.clean=false],
  ['changed executor',f=>f.facts.fingerprint=h('0')],
  ['rollback removed',f=>{delete f.body.cutover.rollback;f.release=f.reseal();}],
  ['stale fence',f=>{f.body.predecessor.transaction.fence=39;f.release=f.reseal();}],
  ['resealed changed source',f=>{f.body.sources.native.sha=P.parent;f.release=f.reseal();}],
])test('HP60 authority rejects '+name,t=>{const f=fixture(t);mutate(f);assert.throws(()=>validateToolingAuthority(f.release,f.authority,f.facts));});
test('seal input hash remains mandatory even for the exact HP60 source',t=>{
  const f=fixture(t),args=f.args();fs.appendFileSync(args.buildReceipt,' ');
  assert.throws(()=>loadKrmSealBinding(args),/HASH/);
});

function appliedFixture(t){
  const f=fixture(t),root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g8l166-forward-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,o)=>{const file=path.join(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});
    const b=Buffer.from(JSON.stringify(o));fs.writeFileSync(file,b);return {path:p,sha256:bytesHash(b)};};
  const load=ref=>{const b=fs.readFileSync(path.join(root,ref.path));assert.equal(bytesHash(b),ref.sha256);return JSON.parse(b);};
  const body=structuredClone(f.body),p=body.predecessor.product,tx='.local/ro-stack/krm-transactions/'+S.predecessor;
  const final=put('.local/ro-stack/krm-transactions/PRODUCT/final-receipt.json',{result:'PROMOTED',transaction_id:'PRODUCT',fencing_generation:39});
  p.receipt_sha256=final.sha256;
  const prior=structuredClone(body);prior.release_id=S.predecessor;prior.sources.native.sha=S.parent;
  prior.cutover.product_version=S.predecessor;
  prior.predecessor.transaction={transaction_id:p.deploy_id,fence:39,revision:13,status:'FINALIZED',receipt_sha256:p.receipt_sha256};
  const release=sealReleaseData(body),priorRef=put(tx+'/bundle/producer-release.json',sealReleaseData(prior));
  const spec={...f.c.rollover.predecessor,release:{web_sha:prior.sources.web.sha,native_sha:S.parent,asset_sha:prior.sources.assets.sha}};
  const bundle={owner_task_id:S.owner,release:spec.release,config_identity_sha256:h('4'),sql:[],native:[],files:[],
    producer_binding:{release:{path:'producer-release.json',sha256:priorRef.sha256}}};
  const lease={owner_task_id:S.owner,lease_id:S.lease,status:'ACTIVE',transaction_id:S.predecessor,fencing_generation:40,bundle_sha256:spec.bundle_sha256};
  const journal={status:'APPLIED',revision:12,transaction_id:S.predecessor,owner_task_id:S.owner,lease,bundle_sha256:spec.bundle_sha256,stages:{}};
  for(const stage of stagesFor(bundle))journal.stages[stage]=put(tx+'/stages/'+stage+'.json',{
    result:'COMPLETE',stage,transaction_id:S.predecessor,owner_task_id:S.owner,lease_id:S.lease,
    fencing_generation:40,bundle_sha256:spec.bundle_sha256,config_identity_sha256:bundle.config_identity_sha256});
  const pending={...lease,release:spec.release};
  const state={production_drift:'OPEN',deployment_lease:'ACTIVE',drift_reason:'KRM_SUCCESSOR_PENDING',
    pending_krm_transaction:S.predecessor,fencing_generation:40,current_deploy_id:p.deploy_id,
    last_deploy_receipt_sha256:p.receipt_sha256,last_deploy_receipt:final.path,current_native_git_sha:p.native_sha,current_asset_git_sha:p.asset_sha};
  const args={release,spec,bundle,journal,lease,pending,state,load};
  const next={...bundle,predecessor:{transaction_id:S.predecessor,state:put('state.json',state)}};
  return {args,put,next,root,nextFence:()=>verifiedPredecessorNextFence(next,root,lease,f.c)};
}
test('real APPLIED forward verifier keeps the existing lease and derives fence41',t=>{
  const f=appliedFixture(t);assert.doesNotThrow(()=>verifyAppliedForwardPredecessor(f.args));
  assert.equal(f.nextFence(),S.nextFence);assert.equal(f.args.lease.lease_id,S.lease);
});
for(const [name,mutate] of [
  ['owner',f=>f.args.lease.owner_task_id='other'],
  ['lease',f=>f.args.lease.lease_id='other'],
  ['fence',f=>f.args.lease.fencing_generation=41],
  ['pending fence',f=>f.args.pending.fencing_generation=39],
  ['journal revision',f=>f.args.journal.revision=13],
  ['bundle hash',f=>f.args.journal.bundle_sha256=h('0')],
  ['stage hash',f=>f.put(f.args.journal.stages.native.path,{result:'COMPLETE'})],
  ['state owner transaction',f=>f.args.state.pending_krm_transaction='other'],
])test('real APPLIED forward verifier rejects '+name,t=>{
  const f=appliedFixture(t);mutate(f);assert.throws(()=>verifyAppliedForwardPredecessor(f.args));
});
