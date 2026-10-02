import test from 'node:test';
import assert from 'node:assert/strict';
import {webRuntimeSourceClass} from '../web-runtime-source-policy.mjs';
import {sealReleaseData,dataHash,validateReleaseData,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from '../krm-release-data.mjs';
import {G104_MONITOR_SCOPE,validateToolingAuthority,TOOLING_REF,REPOSITORY} from '../krm-v2-authority.mjs';
import {G95} from '../krm-web-only-admission.mjs';

const toolSha='e'.repeat(40),fingerprint='a'.repeat(64),owner='G104_OFFLINE_OWNER';
function fixture(paths=G104_MONITOR_SCOPE.product_paths,releaseId='G104_MONITOR_FIXTURE'){
  const before='b'.repeat(64),after='c'.repeat(64),receipt='d'.repeat(64);
  const changes=paths.map((path,i)=>({path,operation:i===paths.length-1?'ADD':'REPLACE',
    before_sha256:i===paths.length-1?null:before,after_sha256:after}));
  const sources=Object.fromEntries(['web','native','assets'].map((k,i)=>[k,{
    repository:REPOSITORY,ref:'refs/heads/accepted',sha:i===0?'f4659c266266bb3d6055fc41446e8615510d8fac':String(i).repeat(40)}]));
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:releaseId,owner_task_id:owner,kind:'WEB_ONLY',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:fingerprint,adapter:'canonical-dashboard'},sources,
    predecessor:{product:{deploy_id:'G95_FINALIZED',fence:17,receipt_sha256:receipt,inventory_sha256:before,
      native_sha:sources.native.sha,asset_sha:sources.assets.sha},
    transaction:{transaction_id:'G95_FINALIZED',fence:17,revision:3,status:'FINALIZED',receipt_sha256:receipt}},
    inventory:paths.map(path=>({path,sha256:after,size:1,source_class:'GIT_SOURCE'})),changes,
    private_assets:{manifest_sha256:before,package_sha256:before,required_paths:[]},
    database:{policy:'RETAIN',schema_before:before,schema_after:before,old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:releaseId,executor_exact_sha:toolSha,
      sql_identity:before,config_identity:before,web_overlay_chain:[],mutation_scope:['WEB'],bundle_sha256:null,
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
        preimages_sha256:dataHash(changes.map(({path,before_sha256})=>({path,before_sha256})))}}});
  const entry={status:'ACTIVE',release_id:releaseId,owner_task_id:owner,manifest_digest:release.digest,
    product_version:releaseId,workline_id:'G8L-104',product_scope:structuredClone(G104_MONITOR_SCOPE),
    sources:structuredClone(sources),changed_paths:[...paths],mutation_scope:['WEB']};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:TOOLING_REF,tooling_sha:toolSha,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,
    release_admissions:{[releaseId]:entry}};
  return {release,authority,entry,facts:{head:toolSha,remote_tooling_sha:toolSha,clean:true,repository:REPOSITORY,fingerprint}};
}
const verify=f=>validateToolingAuthority(f.release,f.authority,f.facts);
function rebind(f){f.release=sealReleaseData(f.release);f.entry.manifest_digest=f.release.digest;}

test('G104 A exact canonical Dashboard entry is Web source',()=>{
  assert.equal(webRuntimeSourceClass('ops/ro-stack/dashboard.mjs'),'DASHBOARD_WEB_SOURCE');
  assert.equal(validateReleaseData(fixture().release).changes.length,4);
});
for(const p of ['ops/ro-stack/unrelated.mjs','ops/ro-stack/dashboard-db-extra.mjs','ops/ro-stack/dashboard-service.ps1',
  'ops/ro-stack/dashboard.mjs/extra','ops/ro-stack/Dashboard.mjs'])
test('G104 B unrelated root remains rejected '+p,()=>{
  assert.equal(webRuntimeSourceClass(p),null);
  assert.throws(()=>validateReleaseData(fixture([p]).release),/WEB_ONLY_BOUNDARY/);
});
test('G104 C exact self-dogfood admission is accepted',()=>{
  const f=fixture();assert.equal(verify(f).release_manifest_digest,f.release.digest);
  assert.deepEqual(f.release.changes.map(r=>r.path),G104_MONITOR_SCOPE.product_paths);
});
test('G104 D missing exact admission and wildcard entry cannot authorize a release',()=>{
  const f=fixture(),entry=f.entry;f.authority.release_admissions={'G8L-*':entry};
  assert.throws(()=>verify(f),/RELEASE_NOT_ADMITTED/);
  f.authority.release_admissions={'G104_*':entry};assert.throws(()=>verify(f),/RELEASE_NOT_ADMITTED/);
});
for(const [label,mutate] of [['workline',f=>f.entry.workline_id='G8L-105'],
  ['purpose',f=>f.entry.product_scope.purpose='OTHER'],['missing scope',f=>delete f.entry.product_scope],
  ['source SHA',f=>f.entry.sources.web.sha='0'.repeat(40)],['wrong owner',f=>f.entry.owner_task_id='OTHER'],
  ['expired status',f=>f.entry.status='CLOSED'],['scope extension',f=>f.entry.product_scope.product_paths.push('fifth.mjs')]])
test('G104 D rejects '+label,()=>{const f=fixture();mutate(f);assert.throws(()=>verify(f));});
test('G104 D non-admitted workline remains rejected',()=>{
  const f=fixture();f.release.release_id='G105_OTHER';f.release.cutover.product_version='G105_OTHER';
  f.release=sealReleaseData(f.release);assert.throws(()=>verify(f),/RELEASE_NOT_ADMITTED/);
});
for(const [id,paths] of [['G93_V2_FORMATTER_20261001T030840Z_371d7b58',['ops/ro-stack/dashboard-db.mjs']],
  ['G95_V2_GLASS_20261001T080312Z_e1f91d02',G95.paths]])
test('G104 E historical '+id+' admission semantics are retained',()=>{
  const f=fixture(paths,id);for(const k of ['workline_id','product_scope','sources','changed_paths','mutation_scope'])delete f.entry[k];
  const bytes=JSON.stringify(f.authority);assert.equal(verify(f).release_manifest_digest,f.release.digest);
  assert.equal(JSON.stringify(f.authority),bytes);f.entry.owner_task_id='foreign';assert.throws(()=>verify(f),/RELEASE_NOT_ADMITTED/);
});
for(const p of ['ops/ro-stack/dashboard/fifth.js','ops/ro-stack/dashboard-db.mjs'])
test('G104 F fifth Product path rejects even with freshly bound digest '+p,()=>{
  const f=fixture([...G104_MONITOR_SCOPE.product_paths,p]);
  assert.equal(validateReleaseData(f.release).changes.length,5);assert.throws(()=>verify(f),/G104_MONITOR_PRODUCT_SCOPE/);
});
test('G104 F missing or deleted Product path remains rejected',()=>{
  const f=fixture(G104_MONITOR_SCOPE.product_paths.slice(0,3));assert.throws(()=>verify(f),/G104_MONITOR_PRODUCT_SCOPE/);
  const g=fixture(),p=g.release.changes[0];p.operation='DELETE';p.after_sha256=null;
  g.release.inventory=g.release.inventory.filter(r=>r.path!==p.path);rebind(g);assert.throws(()=>verify(g),/G104_MONITOR_PRODUCT_SCOPE/);
});
for(const p of ['../ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/../evil.js','ops/ro-stack/dashboard/./evil.js',
  'ops/ro-stack/dashboard//evil.js','ops\\ro-stack\\dashboard.mjs','C:/ops/ro-stack/dashboard.mjs',
  '/ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/CON.js','ops/ro-stack/dashboard/evil .js ',
  'ops/ro-stack/dashboard/evil.js\0'])
test('G104 G malformed or traversal path rejects '+JSON.stringify(p),()=>{
  assert.equal(webRuntimeSourceClass(p),null);
  assert.throws(()=>validateReleaseData(fixture([p]).release),/PATH_INVALID/);
});
test('G104 G duplicate or case-colliding Product rows remain rejected',()=>{
  for(const duplicate of [G104_MONITOR_SCOPE.product_paths[0],G104_MONITOR_SCOPE.product_paths[0].toUpperCase()])
    assert.throws(()=>validateReleaseData(fixture([...G104_MONITOR_SCOPE.product_paths,duplicate]).release),/INVENTORY_COLLISION/);
});
