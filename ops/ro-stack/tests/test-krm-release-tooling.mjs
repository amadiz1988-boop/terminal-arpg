import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { KRM, krmDigest,krmAdditiveSqlRetention } from '../krm-release-identity.mjs';
import { webPath, validateHeader, manifestDigest } from '../web-complete-manifest.mjs';
import { assetReleaseErrors } from '../private-asset-release-gate.mjs';
import { evaluateKrmSuccessor, verifyKrmRollbackBackups } from '../krm-successor-contract.mjs';
import { validateManifest } from '../../../scripts/materialize-web-runtime-assets.mjs';

function manifest() {
  const a=KRM.assets.additional_paths.find(x=>x.relative_path.endsWith('.mp4'));
  const m={schema_version:'web-complete-v1',promotion_mode:KRM.mode,
    candidate_id:'krm-test',web_git_sha:KRM.web.accepted_source_sha,candidate_commit:KRM.web.accepted_source_sha,
    candidate_native_commit:KRM.native.accepted_source_sha,asset_git_sha:KRM.assets.git_sha,
    canonical_repository:KRM.web.repository,canonical_branch:KRM.web.release_ref.slice(11),
    asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,
    asset_manifest_sha256:KRM.assets.manifest_sha256,generated_at:'test',file_count:1,total_payload_bytes:a.size,
    removed_files:[],files:[{path:a.relative_path,relative_path:a.relative_path,sha256:a.sha256,
      candidate_sha256:a.sha256,size:a.size,source_class:'PRIVATE_ASSET_RELEASE',production_preimage:'ABSENT'}]};
  m.manifest_digest=manifestDigest(m); return m;
}
const seal=m=>{m.manifest_digest=manifestDigest(m);return m;};
for(const row of KRM.assets.additional_paths.filter(x=>x.relative_path.endsWith('.mp4'))) {
  test('video admitted only for exact KRM tuple: '+row.relative_path,()=>{
    assert.throws(()=>webPath(row.relative_path),/UNAUTHORIZED_WEB_PATH/);
    assert.equal(webPath(row.relative_path,manifest()),row.relative_path);
    assert.throws(()=>webPath(row.relative_path,{...manifest(),candidate_native_commit:'a'.repeat(40)}),/TUPLE_CHANGED/);
  });
}
test('no arbitrary video or traversal admission',()=>{
  for(const p of ['ops/ro-stack/dashboard/assets/ui-themes/merchant-trump/other.mp4',
    'ops/ro-stack/dashboard/assets/ui-themes/merchant-trump/../merchant-loop.53c10ee702ce0778.mp4',
    'ops/ro-stack/dashboard/assets/ui-themes/merchant-trump/CON.mp4',
    'ops/ro-stack/dashboard/assets/ui-themes/merchant-trump/merchant-loop.53c10ee702ce0778.mp4:stream'])
    assert.throws(()=>webPath(p,manifest()),/UNAUTHORIZED_WEB_PATH|INVALID_MANIFEST_PATH/);
});
test('frozen manifest schema succeeds',()=>assert.equal(validateHeader(manifest()).file_count,1));
for(const [name,alter] of [
  ['bytes',m=>{m.files[0].sha256=m.files[0].candidate_sha256='b'.repeat(64);}],
  ['size',m=>{m.files[0].size++;m.total_payload_bytes++;}],
  ['source class',m=>{m.files[0].source_class='GIT_SOURCE';}],
  ['asset commit',m=>{m.asset_git_sha='a'.repeat(40);}],
  ['asset manifest',m=>{m.asset_manifest_sha256='a'.repeat(64);}],
  ['asset package',m=>{m.asset_package_sha256='a'.repeat(64);}],
  ['player Web',m=>{m.web_git_sha=m.candidate_commit='a'.repeat(40);}],
  ['native',m=>{m.candidate_native_commit='a'.repeat(40);}],
  ['branch',m=>{m.canonical_branch='main';}]
]) test('reject changed frozen '+name,()=>{const m=manifest();alter(m);assert.throws(()=>validateHeader(seal(m)));});
test('duplicate and case collisions rejected',()=>{
  for(const change of [false,true]){
    const m=manifest(),row=structuredClone(m.files[0]);
    if(change)row.path=row.relative_path=row.path.replace('merchant','Merchant');
    m.files.push(row);m.file_count++;m.total_payload_bytes+=row.size;
    assert.throws(()=>validateHeader(seal(m)));
  }
});
test('legacy manifest validation remains strict',()=>{
  const m=JSON.parse(fs.readFileSync(new URL('../../../docs/project-control/web-runtime-assets-manifest-v1.2.0.json',import.meta.url)));
  assert.equal(validateManifest(m),m.expected_package_tree_sha256);
  m.assets[0].relative_path='ops/ro-stack/dashboard/assets/foreign.mp4';
  assert.throws(()=>validateManifest(m));
});
test('accepted Heimdall provenance requires an exact pinned composite manifest and admitted path',()=>{
  const saved=structuredClone(KRM.assets);
  try {
    const row={relative_path:'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4',
      size:7,sha256:krmDigest('fixture'),extension:'.mp4',required_for_web_runtime:true,source_class:'PRIVATE_PACKAGE_REQUIRED',
      source_provenance:{kind:'APPROVED_HEIMDALL_PRIVATE_GIT',private_path:'heimdall/v1/video/fixture.mp4'}};
    const tree=krmDigest(`${row.relative_path}\0${row.size}\0${row.sha256}\n`);
    const m={schema_version:1,asset_count:1,package_required_asset_count:1,
      source_class_counts:{AUTHORIZED_CLIENT_SOURCE:0,PRIVATE_PACKAGE_REQUIRED:1},expected_package_tree_sha256:tree,assets:[row]};
    KRM.assets.additional_paths=KRM.assets.additional_paths.filter(x=>x.relative_path!==row.relative_path);
    KRM.assets.additional_paths.push({relative_path:row.relative_path,sha256:row.sha256,size:row.size});
    KRM.assets.manifest_sha256=krmDigest(JSON.stringify(m,null,2)+'\n');assert.equal(validateManifest(m),tree);
    KRM.assets.manifest_sha256='0'.repeat(64);assert.throws(()=>validateManifest(m),/invalid_manifest/);
    KRM.assets.manifest_sha256=krmDigest(JSON.stringify(m,null,2)+'\n');KRM.assets.additional_paths.pop();
    assert.throws(()=>validateManifest(m),/invalid_manifest_path/);
  } finally {KRM.assets=saved;}
});
const privateProof=()=>({...KRM.assets,available:true,valid:true,private:true,remote_verified:true});
test('composite identity admitted',()=>assert.deepEqual(assetReleaseErrors(KRM.assets,privateProof()),[]));
for(const key of ['private','remote_verified','valid','git_sha','release_ref','package_sha256','manifest_sha256','asset_count','asset_tree_sha256'])
  test('composite rejects '+key,()=>{
    const p=privateProof();p[key]=typeof p[key]==='boolean'?false:'changed';
    assert.notEqual(assetReleaseErrors(KRM.assets,p).length,0);
  });
test('unknown composite authority rejected',()=>{
  assert.deepEqual(assetReleaseErrors({...KRM.assets,git_sha:'a'.repeat(40)},privateProof()),
    ['PRIVATE_ASSET_AUTHORITY_UNDEFINED']);
});
function good() {
  return {state:{baseline_mode:'GITHUB_FIRST',deployment_disposition:'PROMOTED',production_drift:'CLOSED',
    current_web_git_sha:KRM.baseline.web_sha,current_native_git_sha:KRM.baseline.native_sha,
    first_promotion_phase:'CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT'},manifest:manifest(),
    activeLease:null,pending:null,evidence:{otherTransactionAbsent:true,productionHashesMatch:true,
      rollbackReady:true,webAdmission:true,toolingProvenance:true,nativeProvenance:true,nativeBuild:true,
      capabilitySuperset:true,sqlAdmission:true,runtimeHealthy:true,openkoreCount:0}};
}
test('closed first promotion permits a new successor precheck',()=>assert.equal(evaluateKrmSuccessor(good()).eligible,true));
for(const key of Object.keys(good().evidence))test('reject missing evidence '+key,()=>{
  const x=good();delete x.evidence[key];assert.equal(evaluateKrmSuccessor(x).eligible,false);
});
for(const [name,change] of [
  ['active lease',x=>{x.activeLease={};}],['pending transaction',x=>{x.pending={};}],
  ['wrong Web baseline',x=>{x.state.current_web_git_sha='b'.repeat(40);}],
  ['wrong Native baseline',x=>{x.state.current_native_git_sha='b'.repeat(40);}],
  ['drift',x=>{x.state.production_drift='OPEN';}],['legacy baseline',x=>{x.state.baseline_mode='LEGACY_PRE_GITHUB_FIRST';}],
  ['OpenKore',x=>{x.evidence.openkoreCount=1;}]
])test('successor rejects '+name,()=>{const x=good();change(x);assert.equal(evaluateKrmSuccessor(x).eligible,false);});
test('rollback requires all verified backups and retains additive SQL',()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'krm-rollback-test-'));
  try{
    fs.writeFileSync(path.join(temp,'backup'),'before');const hash=krmDigest('before');
    const m=manifest();
    const rollback={schema_version:'krm-rollback-contract-v1',previous_web_sha:KRM.baseline.web_sha,
      previous_native_sha:KRM.baseline.native_sha,previous_receipt:{path:KRM.baseline.receipt,sha256:KRM.baseline.receipt_sha256},
      sql:KRM.rollback.sql,automatic_destructive_sql:false,additive_sql_retention:krmAdditiveSqlRetention(),
      native_preimages:['char-server.exe','login-server.exe','map-server.exe','conf/persistent_agent_commands.json']
        .map(x=>({path:'.local/ro-stack/rathena/'+x,sha256:hash,backup_path:'backup'})),
      web_preimages:[{path:m.files[0].path,action:'REMOVE_CREATED_PATH',sha256:null}]};
    assert.equal(verifyKrmRollbackBackups(temp,rollback,m),true);
    for(const change of [
      x=>{x.native_preimages=[];},x=>{x.native_preimages[0].backup_path='../escape';},
      x=>{x.web_preimages=[];},x=>{x.web_preimages[0].action='RESTORE_PREIMAGE';},
      x=>{x.automatic_destructive_sql=true;},x=>{x.previous_native_sha='a'.repeat(40);},
      x=>{delete x.additive_sql_retention;}
    ]){const bad=structuredClone(rollback);change(bad);assert.throws(()=>verifyKrmRollbackBackups(temp,bad,m));}
    fs.writeFileSync(path.join(temp,'backup'),'tampered');
    assert.throws(()=>verifyKrmRollbackBackups(temp,rollback,m),/BACKUP_UNVERIFIED/);
  } finally {
    const absolute=path.resolve(temp);
    assert.ok(absolute.startsWith(path.resolve(os.tmpdir())+path.sep) && path.basename(absolute).startsWith('krm-rollback-test-'));
    fs.rmSync(absolute,{recursive:true});
  }
});
