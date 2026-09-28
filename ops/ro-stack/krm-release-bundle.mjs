import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { KRM, assertKrmTuple, krmDigest } from './krm-release-identity.mjs';
import { validateHeader,git } from './web-complete-manifest.mjs';
import { precheckKrmRelease } from './krm-release-precheck.mjs';
import { STATE,check,equal,sameHash,hash,read,at,now,writeNew,reference,verifyReference,identities,assertRoot } from './krm-executor-contract.mjs';

const toolingRoot=fileURLToPath(new URL('../../',import.meta.url));
const executorFiles=['krm-release-executor.mjs','krm-executor-contract.mjs','krm-release-bundle.mjs',
  'krm-authority-adapter.mjs','krm-dashboard-phase.ps1','deploy-dashboard-manifest.ps1','native-runtime-adapter.ps1',
  'deploy-native-candidate.mjs','krm-successor-contract.mjs','krm-release-identity.mjs',
  'legacy-production-baseline.mjs','governance-json.ps1','procdump-process-identity.ps1']
  .map(p=>'ops/ro-stack/'+p);

export function copyVerified(source,target,sha256) {
  check(sameHash(hash(source),sha256),'KRM_BUNDLE_SOURCE_CHANGED');
  fs.mkdirSync(path.dirname(target),{recursive:true});
  if(!fs.existsSync(target)) {
    const temporary=target+'.'+randomUUID()+'.partial';
    fs.copyFileSync(source,temporary,fs.constants.COPYFILE_EXCL);
    check(sameHash(hash(temporary),sha256),'KRM_BUNDLE_COPY_CHANGED');
    const fd=fs.openSync(temporary,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    fs.linkSync(temporary,target);fs.unlinkSync(temporary);
  }
  check(sameHash(hash(target),sha256),'KRM_BUNDLE_COPY_CHANGED');
  const fd=fs.openSync(target,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}

// Admission is the only source-discovery boundary. APPLY/RESUME consume the
// content-addressed output and never fetch Git or recalculate a release list.
export async function sealKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output}) {
  assertRoot(productionRoot,false);
  check(owner===KRM.owner && !fs.existsSync(output),'KRM_SEAL_ARGUMENTS_INVALID');
  check(!path.resolve(output).toLowerCase().startsWith(path.resolve(productionRoot).toLowerCase()+path.sep),'KRM_SEAL_OUTSIDE_PRODUCTION_REQUIRED');
  const proof=await precheckKrmRelease({manifestPath,nativeRoot,buildReceipt,productionRoot,owner});
  check(proof.eligible,'KRM_ADMISSION_FAILED:'+proof.errors.join(','));
  const manifest=read(manifestPath),build=read(buildReceipt),baseline=read(at(productionRoot,STATE));
  const beforeStateHash=hash(at(productionRoot,STATE));
  fs.mkdirSync(output,{recursive:false});
  copyVerified(manifestPath,at(output,'manifest.json'),proof.admission_manifest_sha256);
  copyVerified(buildReceipt,at(output,'native-build.json'),hash(buildReceipt));
  writeNew(at(output,'preflight.json'),proof);copyVerified(at(productionRoot,STATE),at(output,'baseline.json'),beforeStateHash);
  const native=[...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,
    source:'native/'+r.path,sha256:r.sha256,original:at(nativeRoot,r.path)})),
    ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,
      source:'native/'+r.source_path,sha256:r.sha256,original:at(nativeRoot,r.source_path)}))].map(r=>{
    copyVerified(r.original,at(output,r.source),r.sha256);
    const {original,...sealed}=r;return {...sealed,preimage_sha256:proof.rollback_plan.native_preimages.find(x=>x.path===r.path)?.sha256};
  });
  const sql=KRM.sql.map((r,i)=>{
    const result=spawnSync('git',['show',KRM.native.accepted_source_sha+':'+r.path],{cwd:nativeRoot,windowsHide:true,timeout:30000});
    check(result.status===0 && krmDigest(result.stdout)===r.git_blob_sha256,'KRM_SQL_SOURCE_CHANGED');
    const source='sql/'+i+'.sql';fs.mkdirSync(at(output,'sql'),{recursive:true});
    fs.writeFileSync(at(output,source),result.stdout,{flag:'wx'});
    return {path:r.path,source,sha256:r.git_blob_sha256};
  });
  const files=manifest.files.map(r=>{
    const source='payload/'+r.path;copyVerified(at(manifest.candidate_root,r.path),at(output,source),r.sha256);
    return {path:r.path,source,sha256:r.sha256,source_class:r.source_class,
      preimage_sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256};
  });
  check(hash(at(productionRoot,STATE))===beforeStateHash,'KRM_BASELINE_CHANGED_DURING_SEAL');
  const b={schema_version:'krm-admitted-bundle-v1',release:identities(),owner_task_id:owner,
    production_root:path.resolve(productionRoot),test_mode:false,sealed_at:now(),tooling:proof.tooling,
    preflight:reference(output,at(output,'preflight.json')),manifest:reference(output,at(output,'manifest.json')),
    native_build:reference(output,at(output,'native-build.json')),baseline:reference(output,at(output,'baseline.json')),
    baseline_sha256:beforeStateHash,rollback:proof.rollback_plan,native,sql,files,
    executor_tooling:executorFiles.map(p=>({path:p,sha256:hash(at(toolingRoot,p))}))};
  writeNew(at(output,'bundle.json'),b);
  return {bundle:at(output,'bundle.json'),sha256:hash(at(output,'bundle.json')),file_count:files.length,production_touched:false};
}

export function verifyBundle(file,sha256,root,testMode=false) {
  check(sameHash(hash(file),sha256),'KRM_BUNDLE_IDENTITY_CHANGED');
  const b=read(file),dir=path.dirname(file);
  check(b.schema_version==='krm-admitted-bundle-v1' && equal(b.release,identities()) &&
    b.owner_task_id===KRM.owner && b.test_mode===testMode &&
    path.resolve(b.production_root).toLowerCase()===path.resolve(root).toLowerCase(),'KRM_BUNDLE_CONTRACT_INVALID');
  const proof=verifyReference(dir,b.preflight),m=verifyReference(dir,b.manifest),state=verifyReference(dir,b.baseline);
  assertKrmTuple(m);validateHeader(m);
  check(proof.eligible===true && proof.web_sha===b.release.web_sha && proof.native_sha===b.release.native_sha &&
    proof.asset_sha===b.release.asset_sha && sameHash(proof.admission_manifest_sha256,b.manifest.sha256) &&
    sameHash(b.baseline.sha256,b.baseline_sha256) && equal(proof.rollback_plan,b.rollback) &&
    state.production_drift==='CLOSED' && state.current_web_git_sha===KRM.baseline.web_sha &&
    state.current_native_git_sha===KRM.baseline.native_sha,'KRM_ADMISSION_BINDING_INVALID');
  if(!testMode) {
    check(git(toolingRoot,'rev-parse','HEAD')===b.tooling?.git_sha &&
      !git(toolingRoot,'status','--porcelain=v1','--untracked-files=all'),'KRM_EXECUTOR_CHECKPOINT_CHANGED');
    check(b.executor_tooling?.length===executorFiles.length && b.executor_tooling.every((r,i)=>r.path===executorFiles[i] &&
      sameHash(hash(at(toolingRoot,r.path)),r.sha256)),'KRM_EXECUTOR_TOOLING_CHANGED');
    check(proof.native_build_verified===true && proof.baseline_verified===true && proof.web_admission===true &&
      proof.native_source_verified===true && proof.sql_admission?.pass===true && proof.capabilities?.pass===true &&
      proof.tooling?.ref===KRM.tooling_ref && equal(proof.tooling,b.tooling),'KRM_PREFLIGHT_INCOMPLETE');
    const build=verifyReference(dir,b.native_build);
    check(build.tests_result==='PASS' && build.native_git_sha===b.release.native_sha,'KRM_BUILD_NOT_ADMITTED');
    const admitted=[...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,sha256:r.sha256})),
      ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,sha256:r.sha256}))];
    check(admitted.length===b.native.length && b.native.every(r=>admitted.some(x=>x.path===r.path && sameHash(x.sha256,r.sha256))),
      'KRM_NATIVE_BUILD_BINDING_INVALID');
  }
  const expectedNative=['char-server.exe','login-server.exe','map-server.exe','conf/persistent_agent_commands.json']
    .map(x=>'.local/ro-stack/rathena/'+x).sort();
  check(equal(b.native.map(r=>r.path).sort(),expectedNative),'KRM_NATIVE_FILESET_INVALID');
  check(b.sql.length===KRM.sql.length && b.sql.every((r,i)=>r.path===KRM.sql[i].path &&
    (testMode || sameHash(r.sha256,KRM.sql[i].git_blob_sha256))),'KRM_SQL_TUPLE_CHANGED');
  const paths=new Set(),byPath=new Map(m.files.map(r=>[r.path,r]));
  check(b.files.length===m.files.length && b.files.length>0,'KRM_PAYLOAD_COVERAGE_INVALID');
  for(const r of b.files) {
    const expected=byPath.get(r.path);
    check(expected && sameHash(r.sha256,expected.sha256) && r.source_class===expected.source_class &&
      (expected.production_preimage==='ABSENT'?r.preimage_sha256===null:sameHash(r.preimage_sha256,expected.production_preimage_sha256)),
      'KRM_PAYLOAD_BINDING_INVALID');
  }
  for(const r of [...b.native,...b.files]) {
    at(root,r.path);check(!paths.has(r.path.toLowerCase()),'KRM_DUPLICATE_PAYLOAD');paths.add(r.path.toLowerCase());
    const rollback=[...b.rollback.native_preimages,...b.rollback.web_preimages].find(x=>x.path===r.path);
    check(rollback && (r.preimage_sha256===null?rollback.sha256===null:sameHash(rollback.sha256,r.preimage_sha256)),
      'KRM_PREIMAGE_BINDING_INVALID');
  }
  for(const r of [...b.native,...b.sql,...b.files])check(sameHash(hash(at(dir,r.source)),r.sha256),'KRM_STAGED_BYTES_CHANGED');
  return {bundle:b,bundleRoot:dir,manifest:m,baseline:state};
}
