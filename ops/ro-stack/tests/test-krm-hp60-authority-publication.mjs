import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {hp60Contract} from './hp60-contract-fixture.mjs';
import {HP60_SUCCESSOR as S,MAIN_TOOLING_REF,LEGACY_TOOLING_REF,hp60ToolingAuthority} from '../krm-hp60-successor.mjs';
import {buildHp60AuthorityProposal,assertMainPublicationFacts,mainToolingPin,rebindHp60Inputs,deriveHp60Cutover,
  createAuthorityCommit,assertAuthorityCommit,authorityPushArgs,hp60AuthorityAction} from '../krm-hp60-authority-publication.mjs';
import {AUTHORITY_PATH,AUTHORITY_REF,REPOSITORY,validateToolingAuthority} from '../krm-v2-authority.mjs';
import {sealReleaseData,bytesHash,dataHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA,fixedExecutorIdentity} from '../krm-release-data.mjs';
import {loadKrmSealBinding} from '../krm-release-identity.mjs';
const h=s=>bytesHash(Buffer.from(s));
const sha=s=>h(s).slice(0,40);
function fixture(){
  const c=hp60Contract(),native=h('isolated new map binary bytes'),web=h('isolated retained web bytes');
  const body={schema_version:RELEASE_SCHEMA,release_id:S.transaction,owner_task_id:S.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:h('isolated executor bytes'),adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:c.web.accepted_source_sha},
      native:{repository:c.native.repository,ref:c.native.release_ref,sha:S.native},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:c.assets.git_sha}},
    predecessor:{product:{deploy_id:'PRODUCT',fence:39,receipt_sha256:h('final receipt'),inventory_sha256:h('inventory'),native_sha:S.parent,asset_sha:c.assets.git_sha},
      transaction:{transaction_id:S.predecessor,fence:S.fence,revision:S.revision,status:'APPLIED',receipt_sha256:S.journal}},
    inventory:[{path:'ops/ro-stack/dashboard/app.js',sha256:web,size:27,source_class:'GIT_SOURCE'},
      {path:'.local/ro-stack/rathena/map-server.exe',sha256:native,size:29,source_class:'NATIVE_BINARY'}],
    changes:[{path:'.local/ro-stack/rathena/map-server.exe',operation:'REPLACE',before_sha256:h('old binary bytes'),after_sha256:native}],
    private_assets:{manifest_sha256:c.assets.manifest_sha256,package_sha256:c.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('SQL'),schema_after:h('SQL'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:S.transaction,executor_exact_sha:sha('reviewed main'),
      sql_identity:h('SQL'),config_identity:h('CONFIG'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:h('actual isolated bundle bytes'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:h('rollback preimages'),automatic_destructive_sql:false}}};
  const facts={head:body.cutover.executor_exact_sha,remote_tooling_sha:body.cutover.executor_exact_sha,
    repository:REPOSITORY,clean:true,fingerprint:body.executor.sha256};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:LEGACY_TOOLING_REF,tooling_sha:sha('legacy tool'),executor_fingerprint:h('legacy executor'),
    executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,
    release_admissions:{OLD:{status:'ACTIVE',owner_task_id:'old owner',manifest_digest:h('old manifest'),product_version:'OLD'}},
    legacy_continuation:{policy:'preserved'}};
  return {body,release:sealReleaseData(body),authority,facts};
}
test('computed digest gets a named main pin while all historical authority fields stay unchanged',()=>{
  const f=fixture(),before=structuredClone(f.authority),p=buildHp60AuthorityProposal(f.authority,f.release,f.facts);
  const entry=p.release_admissions[S.transaction];
  assert.equal(entry.manifest_digest,dataHash(Object.fromEntries(Object.entries(f.release).filter(([k])=>k!=='digest'))));
  assert.deepEqual(entry.tooling_pin,mainToolingPin(f.facts));
  assert.equal(entry.tooling_pin.tooling_ref,MAIN_TOOLING_REF);
  assert.deepEqual(f.authority,before);
  delete p.release_admissions[S.transaction];assert.deepEqual(p,before);
});
test('actual authority consumer accepts the named main pin despite retained legacy globals',()=>{
  const f=fixture(),p=buildHp60AuthorityProposal(f.authority,f.release,f.facts);
  assert.equal(validateToolingAuthority(f.release,p,f.facts).executor_sha,f.facts.head);
  assert.equal(p.tooling_ref,LEGACY_TOOLING_REF);
  assert.equal(hp60ToolingAuthority({release_id:'OLD'},p),p);
});
for(const [name,change] of [
  ['inactive authority',f=>f.authority.status='INACTIVE'],
  ['unpublished main',f=>f.facts.remote_tooling_sha=sha('unpublished')],
  ['wrong repository',f=>f.facts.repository='https://github.com/other/repo.git'],
  ['dirty source',f=>f.facts.clean=false],
  ['wrong checkout',f=>f.facts.head=sha('wrong')],
  ['executor bytes',f=>f.facts.fingerprint=h('changed executor')],
  ['owner',f=>f.body.owner_task_id='other'],
  ['Native SHA',f=>f.body.sources.native.sha=S.parent],
  ['transaction',f=>f.body.release_id='OTHER'],
  ['fence',f=>f.body.predecessor.transaction.fence=41],
  ['journal revision',f=>f.body.predecessor.transaction.revision=13],
  ['journal digest',f=>f.body.predecessor.transaction.receipt_sha256=h('wrong journal')],
  ['predecessor',f=>f.body.predecessor.transaction.transaction_id='OTHER'],
  ['mutation scope',f=>f.body.cutover.mutation_scope.push('WEB')],
  ['rollback removed',f=>delete f.body.cutover.rollback],
  ['destructive rollback',f=>f.body.cutover.rollback.automatic_destructive_sql=true],
  ['duplicate named admission',f=>f.authority.release_admissions[S.transaction]={status:'ACTIVE'}],
])test('publication proposal rejects '+name,()=>{
  const f=fixture();change(f);f.release=sealReleaseData(f.body);
  assert.throws(()=>buildHp60AuthorityProposal(f.authority,f.release,f.facts));
});
test('an uncomputed manifest digest is rejected; no digest flag is trusted',()=>{
  const f=fixture();f.release.digest=h('handwritten digest');
  assert.throws(()=>buildHp60AuthorityProposal(f.authority,f.release,f.facts),/MANIFEST_DIGEST/);
});
for(const [name,change] of [
  ['named digest',p=>p.release_admissions[S.transaction].manifest_digest=h('wrong')],
  ['named owner',p=>p.release_admissions[S.transaction].owner_task_id='other'],
  ['pin SHA',p=>p.release_admissions[S.transaction].tooling_pin.tooling_sha=sha('wrong')],
  ['pin fingerprint',p=>p.release_admissions[S.transaction].tooling_pin.executor_fingerprint=h('wrong')],
  ['pin ref',p=>p.release_admissions[S.transaction].tooling_pin.tooling_ref=LEGACY_TOOLING_REF],
  ['pin unknown field',p=>p.release_admissions[S.transaction].tooling_pin.skip_hash=true],
  ['wildcard',p=>{p.release_admissions['*']=p.release_admissions[S.transaction];delete p.release_admissions[S.transaction];}],
])test('consumer rejects forged '+name,()=>{
  const f=fixture(),p=buildHp60AuthorityProposal(f.authority,f.release,f.facts);change(p);
  assert.throws(()=>validateToolingAuthority(f.release,p,f.facts));
});
test('retained incompatible SQL recovery is copied exactly and still admitted by the consumer',()=>{
  const f=fixture();f.body.database.old_code_compatible=false;
  f.body.database.post_start_recovery={policy:'RETAIN_HUB_STATE_STOP_ON_NATIVE_FAILURE_V1',plan_sha256:h('retained plan bytes')};
  f.release=sealReleaseData(f.body);
  const p=buildHp60AuthorityProposal(f.authority,f.release,f.facts),a=p.release_admissions[S.transaction];
  assert.equal(a.post_start_recovery_accepted,true);assert.deepEqual(a.post_start_recovery,f.body.database.post_start_recovery);
  delete a.post_start_recovery_accepted;
  assert.throws(()=>validateToolingAuthority(f.release,p,f.facts),/POST_START_RECOVERY_NOT_ADMITTED/);
});
test('cutover reader rejects unbound bundle and invalid hash before any admission',()=>{
  assert.throws(()=>deriveHp60Cutover({bundle:{}},h('bundle')),/BOUND_PRODUCER_REQUIRED/);
  assert.throws(()=>deriveHp60Cutover({bundle:{}},'placeholder'),/BUNDLE_HASH/);
});
test('exact fact assertion cannot infer or substitute a missing reviewed SHA',()=>{
  const f=fixture();assert.throws(()=>assertMainPublicationFacts(f.facts,undefined));
  assert.throws(()=>assertMainPublicationFacts(f.facts,sha('other')));
});
function bindingFixture(t){
  const f=fixture(),root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hp60-rebind-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(name,v)=>{const p=path.join(root,name);fs.writeFileSync(p,JSON.stringify(v));return {path:p,sha256:h(JSON.stringify(v))};};
  const c=hp60Contract(),r=f.release;
  c.rollover={...c.rollover,evidence_closure:'CURRENT_BASELINE_V1',config:{mode:'ADOPT'},predecessor:{
    terminal:'APPLIED',owner_task_id:S.owner,lease_id:S.lease,transaction_id:S.predecessor,bundle_sha256:h('old sealed bundle'),
    journal_revision:S.revision,journal_sha256:S.journal,release:{native_sha:S.parent}}};
  const manifest={promotion_mode:c.mode,web_git_sha:c.web.accepted_source_sha,candidate_commit:c.web.accepted_source_sha,
    candidate_native_commit:S.native,asset_git_sha:c.assets.git_sha,asset_release:c.assets.release_tag,
    asset_package_sha256:c.assets.package_sha256,asset_manifest_sha256:c.assets.manifest_sha256,
    files:[r.inventory[0]]};
  const build={native_git_sha:S.native,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:c.native_build,artifacts:[{path:'map-server.exe',sha256:r.inventory[1].sha256,size:r.inventory[1].size}],config_artifacts:[]};
  const m=write('manifest.json',manifest),b=write('build.json',build),release=write('producer-release.json',r);
  c.binding={manifest_sha256:m.sha256,native_build_sha256:b.sha256,predecessor:r.predecessor,release_manifest_digest:r.digest};
  const contract=write('producer-contract.json',c),output=path.join(root,'next');fs.mkdirSync(output);
  return {...f,root,output,inputs:{contractFile:contract.path,contractSha256:contract.sha256,releaseFile:release.path,releaseSha256:release.sha256,
    manifestPath:m.path,manifestSha256:m.sha256,buildReceipt:b.path,buildSha256:b.sha256,owner:S.owner}};
}
test('real binding reinspection changes only reviewed executor identity and preserves immutable original inputs',t=>{
  const f=bindingFixture(t),before=loadKrmSealBinding(f.inputs);
  const originalFiles=Object.values(f.inputs).filter(v=>typeof v==='string'&&path.isAbsolute(v)).map(p=>[p,fs.readFileSync(p)]);
  const nextFacts={...f.facts,head:sha('merged main'),remote_tooling_sha:sha('merged main'),fingerprint:h('merged executor bytes')};
  const result=rebindHp60Inputs(f.inputs,nextFacts,f.output),next=loadKrmSealBinding(JSON.parse(fs.readFileSync(result.inputs.path)));
  assert.equal(next.release.cutover.executor_exact_sha,nextFacts.head);assert.equal(next.release.executor.sha256,nextFacts.fingerprint);
  const restored=structuredClone(next.release);restored.executor=before.release.executor;restored.cutover=before.release.cutover;
  assert.deepEqual(sealReleaseData(restored),before.release);
  assert.equal(next.inputs.buildReceipt,before.inputs.buildReceipt);assert.equal(next.inputs.manifestPath,before.inputs.manifestPath);
  for(const [p,bytes] of originalFiles)assert.deepEqual(fs.readFileSync(p),bytes);
});
for(const [name,mutate] of [
  ['build bytes',f=>fs.appendFileSync(f.inputs.buildReceipt,' ')],
  ['lease',f=>{const c=JSON.parse(fs.readFileSync(f.inputs.contractFile));c.rollover.predecessor.lease_id='other';
    fs.writeFileSync(f.inputs.contractFile,JSON.stringify(c));f.inputs.contractSha256=h(JSON.stringify(c));}],
])test('rebind rejects changed '+name+' through the original binding validator',t=>{
  const f=bindingFixture(t);mutate(f);assert.throws(()=>rebindHp60Inputs(f.inputs,f.facts,f.output));
});
test('publisher and named pin consumer are in the real fixed executor fingerprint graph',()=>{
  const root=fileURLToPath(new URL('../../../',import.meta.url)),ids=fixedExecutorIdentity(root);
  for(const p of ['ops/ro-stack/krm-hp60-authority-publication.mjs','ops/ro-stack/krm-hp60-successor.mjs'])
    assert.equal(ids.files.find(x=>x.path===p)?.sha256,bytesHash(fs.readFileSync(path.join(root,p))));
});
test('CLI rejects test mode, wrong scope, and publication without explicit execute before Git/Production',async()=>{
  const base={action:'hp60-authority-publish',owner:S.owner,transaction:S.transaction};
  await assert.rejects(hp60AuthorityAction(base),/EXPLICIT_PUBLICATION_REQUIRED/);
  await assert.rejects(hp60AuthorityAction({...base,execute:'true','test-mode':'true'}),/EXACT_SCOPE/);
  await assert.rejects(hp60AuthorityAction({...base,execute:'true',owner:'other'}),/EXACT_SCOPE/);
  await assert.rejects(hp60AuthorityAction({...base,action:'hp60-authority-prepare',execute:'true'}),/PREPARE_READ_ONLY/);
});
function gitFixture(t){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hp60-authority-git-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root=path.join(base,'source'),remote=path.join(base,'remote.git');fs.mkdirSync(root);
  const run=(args,ok=true)=>{const r=spawnSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true});
    if(ok)assert.equal(r.status,0,r.stderr);return r;};
  run(['init','-b','main']);run(['config','user.name','Isolated KRM Test']);run(['config','user.email','fixture@example.invalid']);
  const {authority}=fixture();fs.mkdirSync(path.dirname(path.join(root,AUTHORITY_PATH)),{recursive:true});
  fs.writeFileSync(path.join(root,AUTHORITY_PATH),JSON.stringify(authority,null,2)+'\n');
  fs.writeFileSync(path.join(root,'source.txt'),'preserved source bytes');run(['add','--',AUTHORITY_PATH,'source.txt']);
  run(['-c','i18n.commitEncoding=utf-8','commit','-m','isolated baseline']);
  const parent=run(['rev-parse','HEAD']).stdout.trim();
  assert.equal(spawnSync('git',['init','--bare',remote],{windowsHide:true}).status,0);
  run(['remote','add','origin',remote]);run(['push','origin','HEAD:refs/heads/main','HEAD:'+AUTHORITY_REF]);
  const output=name=>{const dir=path.join(base,name);fs.mkdirSync(dir);return dir;};
  return {root,parent,run,output,authority};
}
test('real isolated Git publication preserves the source branch/index and uses a normal fast-forward push',t=>{
  const f=gitFixture(t),proposal={...f.authority,release_admissions:{...f.authority.release_admissions,HP60:{digest:h('bytes')}}};
  const child=createAuthorityCommit({root:f.root,parent:f.parent,proposal,output:f.output('draft')});
  assertAuthorityCommit({root:f.root,parent:f.parent,child,proposal});
  assert.equal(f.run(['rev-parse','HEAD']).stdout.trim(),f.parent);
  assert.equal(f.run(['status','--porcelain=v1']).stdout,'');
  assert.equal(f.run(['show',child+':source.txt']).stdout,'preserved source bytes');
  const argv=authorityPushArgs(child);assert.deepEqual(argv,['push','--atomic','origin',child+':'+AUTHORITY_REF]);
  f.run(argv);assert.ok(f.run(['ls-remote','origin',AUTHORITY_REF]).stdout.startsWith(child+'\t'));
  assert.ok(f.run(['ls-remote','origin','refs/heads/main']).stdout.startsWith(f.parent+'\t'));
});
test('real ordinary Git push rejects a competing authority update without overwriting it',t=>{
  const f=gitFixture(t),a={...f.authority,note:'first'},b={...f.authority,note:'competing'};
  const first=createAuthorityCommit({root:f.root,parent:f.parent,proposal:a,output:f.output('first')});
  const competing=createAuthorityCommit({root:f.root,parent:f.parent,proposal:b,output:f.output('competing')});
  f.run(authorityPushArgs(first));assert.notEqual(f.run(authorityPushArgs(competing),false).status,0);
  assert.ok(f.run(['ls-remote','origin',AUTHORITY_REF]).stdout.startsWith(first+'\t'));
});
test('commit readback rejects changed bytes, wrong parent, and extra source files',t=>{
  const f=gitFixture(t),proposal={...f.authority,note:'exact'};
  const child=createAuthorityCommit({root:f.root,parent:f.parent,proposal,output:f.output('draft')});
  assert.throws(()=>assertAuthorityCommit({root:f.root,parent:f.parent,child,proposal:{...proposal,note:'changed'}}),/COMMIT_BYTES/);
  assert.throws(()=>assertAuthorityCommit({root:f.root,parent:sha('other'),child,proposal}),/COMMIT_PARENT/);
  const tree=f.run(['rev-parse',child+'^{tree}']).stdout.trim();
  const merged=f.run(['commit-tree',tree,'-p',f.parent,'-p',child,'-m','isolated ambiguous parents']).stdout.trim();
  assert.throws(()=>assertAuthorityCommit({root:f.root,parent:f.parent,child:merged,proposal}),/COMMIT_PARENT/);
  fs.writeFileSync(path.join(f.root,'source.txt'),'unauthorized change');f.run(['add','--','source.txt']);
  f.run(['commit','-m','isolated extra source']);const bad=f.run(['rev-parse','HEAD']).stdout.trim();
  assert.throws(()=>assertAuthorityCommit({root:f.root,parent:f.parent,child:bad,proposal}),/COMMIT_SCOPE/);
});
