import test from 'node:test';
import assert from 'node:assert/strict';
import {G95,assertG95WebOnlyScope} from '../krm-web-only-admission.mjs';

const h=x=>x.repeat(64),owner='CI824_G95_WEB_ONLY',native='5b8c789e1192d24ccfa75b1fb390116493210735';
function fixture(){
  const protectedPath='ops/ro-stack/dashboard/styles.css';
  const baseline=[...G95.replaced.map(path=>({path,sha256:h('a'),source_class:'GIT_SOURCE'})),
    {path:protectedPath,sha256:h('c'),source_class:'GIT_SOURCE'},
    {path:'ops/ro-stack/dashboard/assets/login.webp',sha256:h('d'),source_class:'PRIVATE_ASSET_RELEASE'}];
  const files=[...baseline.map(r=>({...r,relative_path:r.path,candidate_sha256:r.sha256,
    production_preimage:'PRESENT',production_preimage_sha256:r.sha256,size:1})),
    ...G95.added.map(path=>({path,relative_path:path,sha256:h('b'),candidate_sha256:h('b'),
      production_preimage:'ABSENT',production_preimage_sha256:null,size:1,source_class:'GIT_SOURCE'}))];
  for(const r of files)if(G95.replaced.includes(r.path))r.sha256=r.candidate_sha256=h('b');
  const manifest={candidate_commit:G95.sha,web_git_sha:G95.sha,candidate_native_commit:native,
    canonical_branch:G95.ref.slice(11),files,file_count:files.length,
    web_only_governance:{schema_version:G95.schema,owner_task_id:owner,transaction_id:'CI824_G95_TEST',
      native_sha:native,asset_sha:'591f755faef9cc235c2d4d5f009ca072dbcbf7e9',
      product_predecessor:'S15',product_fence:12,current_fence:13,
      native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false}};
  const authority={owner,baseline,product:{transaction_id:'S15',fence:12},current_fence:13,
    native_sha:native,asset_sha:manifest.web_only_governance.asset_sha};
  return {manifest,authority,verify(){return assertG95WebOnlyScope(this.manifest,this.authority);}};
}
test('complete manifest binds exactly eight Web mutations and six ABSENT additions',()=>{
  const f=fixture(),r=f.verify();assert.deepEqual(r.changed_files,[...G95.paths].sort());
  assert.equal(r.added_files.length,6);assert.equal(r.next_fence,14);assert.equal(r.native_restart,false);
});
const rejects={
  'wrong owner':f=>f.manifest.web_only_governance.owner_task_id='other',
  'wrong candidate':f=>f.manifest.candidate_commit='f'.repeat(40),
  'wrong ref':f=>f.manifest.canonical_branch='main',
  'stale control fence':f=>f.manifest.web_only_governance.current_fence=12,
  'failed transaction masquerading as product':f=>f.manifest.web_only_governance.product_predecessor='S16',
  'Native replacement':f=>f.manifest.web_only_governance.native_changed=true,
  'Native restart':f=>f.manifest.web_only_governance.native_restart=true,
  'Native source drift':f=>f.manifest.candidate_native_commit='f'.repeat(40),
  'SQL mutation':f=>f.manifest.web_only_governance.sql_changed=true,
  'config mutation':f=>f.manifest.web_only_governance.config_changed=true,
  'asset mutation':f=>f.manifest.files.find(r=>r.source_class==='PRIVATE_ASSET_RELEASE').sha256=h('e'),
  'extra UI delta':f=>{const r=f.manifest.files.find(r=>r.path.endsWith('styles.css'));r.sha256=r.candidate_sha256=h('e');},
  'missing full-manifest row':f=>{f.manifest.files.pop();f.manifest.file_count--;},
  'missing G95 addition':f=>{f.manifest.files=f.manifest.files.filter(r=>r.path!==G95.added[0]);f.manifest.file_count--;},
  'duplicate path':f=>{f.manifest.files.push({...f.manifest.files[0]});f.manifest.file_count++;},
  'new file with claimed preimage':f=>{const r=f.manifest.files.find(r=>r.path===G95.added[0]);r.production_preimage='PRESENT';r.production_preimage_sha256=h('a');},
  'existing file with ABSENT preimage':f=>{const r=f.manifest.files[0];r.production_preimage='ABSENT';r.production_preimage_sha256=null;},
  'wrong preimage':f=>f.manifest.files[0].production_preimage_sha256=h('e'),
  'hash alias mismatch':f=>f.manifest.files[0].candidate_sha256=h('e'),
};
for(const [name,change] of Object.entries(rejects))test(name+' is rejected',()=>{
  const f=fixture();change(f);assert.throws(()=>f.verify());
});
