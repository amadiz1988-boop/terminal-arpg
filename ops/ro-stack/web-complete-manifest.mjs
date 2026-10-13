import {assertDeployablePath,isLocalIngestPath} from './local-ingest-policy.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {boundedPath,digest,readJson} from './legacy-production-baseline.mjs';
import {runtimeClosure} from './manifest-runtime-closure.mjs';
import {inspectPrivatePackage,assetReleaseErrors} from './private-asset-release-gate.mjs';
import {GACHA_ASSET_RECORD_PATH,isGachaPrivateAssetPath,GACHA_PRIVATE_ASSET_ROWS,assertGachaPrivateAssetInventory} from './web-runtime-source-policy.mjs';
import {POST_DEBT} from './post-debt-successor-gate.mjs';
import {verifyReleasePin} from './krm-release-pin.mjs';
import {verifyPostDebtEolProof,reproduceEolLayout,sourceBlob} from './post-debt-eol-proof.mjs';
import {KRM,isKrm,krmAsset,assertKrmTuple,KRM_RETIRABLE_LOGIN_BACKGROUND} from './krm-release-identity.mjs';
import {readKrmPayloadAssetManifest,verifyKrmAssetSources} from './krm-private-asset-gate.mjs';
import {G95,assertG95WebOnlyScope,assertG95InheritedMp4,assertV2InheritedMp4,readV2InheritedAssetProof,assertV2InheritedAssetSet,assertV2InheritedAsset} from './krm-web-only-admission.mjs';

import {V2_MODE,validateReleaseData,releaseProfile,assertReleaseScope} from './krm-release-data.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
export const policy=readJson(path.resolve(here,'../../docs/project-control/web-manifest-safety-policy.json'));
export const schema='web-complete-v1';
export const legacyLauncherPath='ops/ro-stack/ro-stack.ps1';
export const legacyLauncherPreimageSha='58DDC2E101F64B47B586CE9C74E9C75D2E3221EEFEC439DA7621DF31262F3CAF';
export const fail=(ok,code)=>{if(!ok)throw Error(code);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
export function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value && typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export function manifestDigest(m){const {manifest_digest,...body}=m;return hash(canonical(body));}
// Coverage remains the full manifest. This is only the set of admitted writes;
// real predecessor authority is independently verified by the executor.
export function mutationRows(m){
  validateHeader(m);
  if(m.promotion_mode===V2_MODE){
    const p=releaseProfile(m.release_data),d=m.release_data,g=m.web_only_governance;
    const baseline=[...m.files.filter(r=>r.production_preimage!=='ABSENT').map(r=>({...r,sha256:r.production_preimage_sha256})),
      ...m.removed_files.map(r=>({path:r.path,sha256:r.before_sha256,source_class:'GIT_SOURCE'}))];
    assertReleaseScope(m,{owner:g.owner_task_id,product:{transaction_id:g.product_predecessor,fence:g.product_fence},
      current_fence:g.current_fence,native_sha:g.native_sha,asset_sha:g.asset_sha,baseline});
    return [...m.files.filter(r=>p.paths.includes(r.path)),...m.removed_files];
  }
  if(m.promotion_mode!==G95.mode)return m.files;
  const g=m.web_only_governance;
  const baseline=m.files.filter(r=>!G95.added.includes(r.path)).map(r=>({...r,sha256:r.production_preimage_sha256}));
  const result=assertG95WebOnlyScope(m,{owner:g?.owner_task_id,
    product:{transaction_id:g?.product_predecessor,fence:g?.product_fence},current_fence:g?.current_fence,
    native_sha:g?.native_sha,asset_sha:g?.asset_sha,baseline});
  return m.files.filter(r=>result.changed_files.includes(r.path));
}
export function safeRelative(p){
  assertDeployablePath(p);
  fail(typeof p==='string' && p.length>0 && !/[\\:\x00-\x1f<>"|?*]/.test(p) && !path.isAbsolute(p),'INVALID_MANIFEST_PATH');
  fail(p.split('/').every(s=>s && s!=='.' && s!=='..' && !/[. ]$/.test(s) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)),'INVALID_MANIFEST_PATH');
  return p;
}
// Later accepted private components are authenticated from their sealed terminal
// predecessor. The generic extension allowlist remains unchanged.
const currentInheritedAssets=m=>m?.promotion_mode===V2_MODE&&['WEB_ONLY','WEB_PRIVATE_ADD'].includes(m.release_data?.kind)&&
  (m.release_data.sources.assets.sha!==KRM.assets.git_sha||m.asset_manifest_sha256!==KRM.assets.manifest_sha256||
    m.asset_package_sha256!==KRM.assets.package_sha256);
export function webPath(p,m,contract=KRM,inheritedProof){
  safeRelative(p);
  if (['ops/ro-stack/dashboard/app-icon/apple-touch-icon.png',
    'ops/ro-stack/dashboard/app-icon/icon-192.png',
    'ops/ro-stack/dashboard/app-icon/icon-512.png'].includes(p)) return p;
  if (isKrm(m,contract) && krmAsset(p,contract)) { assertKrmTuple(m,contract); return p; }
  if(currentInheritedAssets(m)&&m.files?.find(row=>row.path===p)?.source_class==='PRIVATE_ASSET_RELEASE'){
    assertV2InheritedAsset(m,m.files.find(row=>row.path===p),inheritedProof??readV2InheritedAssetProof(m));return p;
  }
  if(m?.promotion_mode===V2_MODE&&krmAsset(p,contract)?.relative_path.endsWith('.mp4')){
    assertV2InheritedMp4(m,m.files?.find(row=>row.path===p));return p;
  }
  if (m?.promotion_mode===G95.mode && krmAsset(p,contract)?.relative_path.endsWith('.mp4')) {
    assertG95InheritedMp4(m,m.files?.find(row=>row.path===p));
    return p;
  }
  fail(p===GACHA_ASSET_RECORD_PATH||isGachaPrivateAssetPath(p)||/^(?:ops\/ro-stack\/(?:[A-Za-z0-9_-]+\.mjs|dashboard-service\.ps1|ro-stack\.ps1|dashboard\/assets\/.+\.(?:png|jpg|jpeg|gif|webp|svg|wav|mp3|ogg|bmp|bin|gz|woff2?)|(?:dashboard|persistent-agent|web-experience|quest-runtime)\/.+\.(?:mjs|js|json|css|html))|public\/ro\/.+\.(?:json|png|jpg|jpeg|gif|webp|svg|wav|mp3|ogg|bmp|bin|gz|woff2?)|docs\/ro-asset-index\/.+\.json|docs\/ro-floor-theme-asset-index\.json|docs\/project-control\/(?:canonical-test-fixtures|world-tree-auction-v1-private-assets)\.json)$/.test(p),'UNAUTHORIZED_WEB_PATH');
  return p;
}
export function validateAuthority(m,authority){
  fail(m.asset_release===authority.assets.release_tag,'ASSET_RELEASE_MISMATCH');
  fail(m.asset_package_sha256===authority.assets.package_sha256,'ASSET_PACKAGE_HASH_MISMATCH');
  fail(m.asset_manifest_sha256===authority.assets.manifest_sha256,'ASSET_MANIFEST_HASH_MISMATCH');
}
export function assertLeaseManifest(lease,rawHash,m){
  if(!lease)return;
  fail(lease.admission_manifest_sha256?.toUpperCase()===rawHash.toUpperCase(),'LEASE_MANIFEST_CHANGED');
  fail(lease.manifest_digest===m.manifest_digest,'LEASE_MANIFEST_DIGEST_CHANGED');
}
export function git(root,...args){const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});fail(r.status===0,`GIT_FAILED:${args[0]}`);return r.stdout.trim();}
export function readManifest(file){fail(fs.statSync(file).size<=policy.max_manifest_bytes,'MANIFEST_BYTES_EXCEED_POLICY');return readJson(file);}
export function validateHeader(m, limits=policy,contract=KRM,inheritedProof){
  fail(m?.schema_version===schema,'COMPLETE_MANIFEST_REQUIRED');
  if (isKrm(m,contract)) assertKrmTuple(m,contract);
  if(m.promotion_mode===V2_MODE)validateReleaseData(m.release_data);
  fail(Buffer.byteLength(JSON.stringify(m))<=limits.max_manifest_bytes,'MANIFEST_BYTES_EXCEED_POLICY');
  fail(Array.isArray(m.files) && m.files.length>0 && m.files.length<=limits.max_files,'MANIFEST_FILE_COUNT_EXCEEDS_POLICY');
  fail(m.file_count===m.files.length && /^[a-f0-9]{40}$/i.test(m.web_git_sha || '') && m.web_git_sha===m.candidate_commit &&
    /^[A-Za-z0-9_-]+$/.test(m.candidate_id||'') && m.canonical_repository==='https://github.com/amadiz1988-boop/terminal-arpg.git' &&
    m.canonical_branch===(m.promotion_mode===V2_MODE ? m.release_data.sources.web.ref.slice(11) : m.promotion_mode===G95.mode ? G95.ref.slice(11) : isKrm(m,contract) ? contract.web.release_ref.slice('refs/heads/'.length) : m.promotion_mode===POST_DEBT.mode ? POST_DEBT.webReleaseRef.slice('refs/heads/'.length) : 'main') && typeof m.generated_at==='string' && m.generated_at.length>0 &&
    typeof m.asset_release==='string' && m.asset_release.length>0 && /^[a-f0-9]{64}$/i.test(m.asset_package_sha256||'') && /^[a-f0-9]{64}$/i.test(m.asset_manifest_sha256||''),'COMPLETE_MANIFEST_HEADER_INVALID');
  fail(m.manifest_digest===manifestDigest(m),'MANIFEST_DIGEST_MISMATCH');
  if(currentInheritedAssets(m))inheritedProof=assertV2InheritedAssetSet(m,inheritedProof??readV2InheritedAssetProof(m));
  const seen=new Set(),folded=new Set();let total=0;
  for(const f of m.files){
    webPath(f.relative_path,m,contract,inheritedProof);
    const pinnedAsset = isKrm(m,contract) && krmAsset(f.relative_path,contract);
    if (pinnedAsset) fail(f.source_class==='PRIVATE_ASSET_RELEASE' && f.size===pinnedAsset.size &&
      typeof f.sha256==='string' && f.sha256.toLowerCase()===pinnedAsset.sha256,'KRM_FROZEN_ASSET_CHANGED');
    fail(!seen.has(f.relative_path),'DUPLICATE_MANIFEST_PATH');seen.add(f.relative_path);
    fail(!folded.has(f.relative_path.toLowerCase()),'WINDOWS_CASE_COLLISION');folded.add(f.relative_path.toLowerCase());
    fail(f.path===f.relative_path && /^[a-f0-9]{64}$/i.test(f.sha256||'') && f.sha256===f.candidate_sha256,'MANIFEST_FILE_HASH_INVALID');
    fail(Number.isSafeInteger(f.size) && f.size>=0 && f.size<=limits.max_single_file_bytes,'SINGLE_FILE_BYTES_EXCEED_POLICY');
    fail(['GIT_SOURCE','PRIVATE_ASSET_RELEASE'].includes(f.source_class),'UNAPPROVED_SOURCE_CLASS');
    if(isGachaPrivateAssetPath(f.path))fail(f.source_class==='PRIVATE_ASSET_RELEASE','GACHA_PRIVATE_SOURCE_CLASS');
    total+=f.size;fail(total<=limits.max_payload_bytes,'PAYLOAD_BYTES_EXCEED_POLICY');
    fail(f.production_preimage==='ABSENT' ? !f.production_preimage_sha256 : /^[a-f0-9]{64}$/i.test(f.production_preimage_sha256||''),'ROLLBACK_COVERAGE_MISSING');
    if(f.production_preimage_class!==undefined)fail(f.path===legacyLauncherPath &&
      f.production_preimage_class==='EXISTING_LEGACY_PRODUCTION_PREIMAGE' &&
      f.production_preimage!=='ABSENT' && f.production_preimage_sha256?.toUpperCase()===legacyLauncherPreimageSha,
      'UNAPPROVED_LEGACY_PREIMAGE_CLASS');
  }
  fail(m.required_assets===undefined || (Array.isArray(m.required_assets) && m.required_assets.every(p=>seen.has(p))),'UNMANIFESTED_REQUIRED_ASSET');
  fail(Number.isSafeInteger(m.total_payload_bytes) && m.total_payload_bytes===total,'PAYLOAD_SIZE_MISMATCH');
  const nativeRemoval=isKrm(m,contract)&&m.removed_files?.length>0;
  if(nativeRemoval){const d=validateReleaseData(m.release_data);
    fail(d.kind==='NATIVE_SUCCESSOR'&&d.owner_task_id===contract.owner&&d.digest===contract.binding?.release_manifest_digest,
      'KRM_REMOVAL_RELEASE_UNBOUND');
    for(const r of m.removed_files){safeRelative(r.path);fail(KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.path)&&!folded.has(r.path.toLowerCase()),'KRM_REMOVAL_PATH_INVALID');folded.add(r.path.toLowerCase());}
  }
  fail(Array.isArray(m.removed_files) && (m.promotion_mode===V2_MODE||nativeRemoval ? canonical(m.removed_files)===canonical(m.release_data.changes.filter(r=>r.operation==='DELETE')) : m.removed_files.length===0),'REMOVALS_REQUIRE_SEPARATE_REVIEW');
  return {file_count:m.files.length,total_payload_bytes:total,max_single_file_bytes:m.files.reduce((n,x)=>Math.max(n,x.size),0)};
}

// An independently derived allowlist, never the candidate's own claimed count.
// Static/dynamic-index trees are seeded in full; backend imports are followed.
export function expectedPayload(candidateRoot,sha,assetManifest,{audit=false}={}){
  const tracked=new Set(git(candidateRoot,'ls-tree','-r','--name-only',sha,'--','ops/ro-stack','public/ro','docs').split('\n').filter(Boolean).filter(p=>!isLocalIngestPath(p)));
  const assets=new Map(assetManifest.assets.map(x=>[x.relative_path,x]));
  const wanted=new Set([...tracked].filter(p=>!/(?:^|\/)(?:tests?|poc)(?:[-./]|$)/i.test(p)).filter(p=>/^(ops\/ro-stack\/(dashboard\/)|public\/ro\/|docs\/ro-asset-index\/)/.test(p) ||
    ['ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard-service.ps1','ops/ro-stack/ro-stack.ps1','ops/ro-stack/developer-admin-action.mjs','docs/ro-floor-theme-asset-index.json','docs/project-control/canonical-test-fixtures.json'].includes(p)));
  for(const p of assets.keys()){assertDeployablePath(p);wanted.add(p);}
  // Closure discovery reads only the canonical candidate, never Production.
  const closure=runtimeClosure({files:[...wanted].map(path=>({path}))},candidateRoot,candidateRoot,true);
  for(const item of closure.dependencies){
    assertDeployablePath(item.target_path);
    if(item.kind==='directory')continue;
    if(!audit)fail(tracked.has(item.target_path)||assets.has(item.target_path),`UNAPPROVED_REQUIRED_FILE:${item.target_path}`);
    wanted.add(item.target_path);
  }
  if(wanted.has('ops/ro-stack/gacha-media.mjs')){
    fail(tracked.has(GACHA_ASSET_RECORD_PATH),'GACHA_ASSET_RECORD_REQUIRED');
    wanted.add(GACHA_ASSET_RECORD_PATH);
    for(const r of GACHA_PRIVATE_ASSET_ROWS)wanted.add(r.path);
    try{assertGachaPrivateAssetInventory([...wanted],p=>fs.readFileSync(boundedPath(candidateRoot,p)),assetManifest.assets);}
    catch(e){if(!audit)throw e;closure.errors.push(e.message);}
  }
  if(!audit)fail(closure.errors.length===0,`CANDIDATE_RUNTIME_CLOSURE_FAILED:${closure.errors[0]||''}`);
  return {paths:[...wanted].sort(),tracked,assets,closure};
}

export function validateFiles(m,{candidateRoot,productionRoot,expected,checkPreimages=true,contract=KRM}){
  const counts=validateHeader(m,policy,contract),actual=new Set(m.files.map(x=>x.path));
  fail(actual.size===expected.paths.length && expected.paths.every(p=>actual.has(p)),'COMPLETE_PAYLOAD_SET_MISMATCH');
  for(const f of m.files){
    const source=boundedPath(candidateRoot,safeRelative(f.path));
    fail(fs.existsSync(source) && fs.statSync(source).isFile(),`PRESTAGE_MISSING:${f.path}`);
    fail(fs.statSync(source).size===f.size && digest(source)===f.sha256.toUpperCase(),`PRESTAGE_HASH_MISMATCH:${f.path}`);
    const asset=expected.assets.get(f.path);
    if(asset)fail(f.source_class==='PRIVATE_ASSET_RELEASE' && f.size===asset.size && f.sha256.toLowerCase()===asset.sha256.toLowerCase(),`ASSET_PROVENANCE_MISMATCH:${f.path}`);
    else fail(f.source_class==='GIT_SOURCE' && expected.tracked.has(f.path),`GIT_PROVENANCE_MISMATCH:${f.path}`);
    if(checkPreimages){
      const target=boundedPath(productionRoot,f.path);
      fail(f.production_preimage==='ABSENT' ? !fs.existsSync(target) : fs.existsSync(target) && digest(target)===f.production_preimage_sha256.toUpperCase(),`ROLLBACK_PREIMAGE_MISMATCH:${f.path}`);
    }
  }
  if(checkPreimages)for(const r of m.removed_files){const p=boundedPath(productionRoot,r.path);fail(fs.existsSync(p)&&digest(p)===r.before_sha256.toUpperCase(),'REMOVAL_PREIMAGE_CHANGED');}
  return {...counts,PRESTAGE_COMPLETE:true,PRESTAGE_FILE_COUNT:m.file_count,PRESTAGE_MISSING:0,PRESTAGE_HASH_MISMATCH:0,PRESTAGE_UNMANIFESTED_REQUIRED:0,ROLLBACK_COVERAGE_FILE_COUNT:m.file_count,ROLLBACK_UNCOVERED_PATH_COUNT:0};
}

// Called only after independent private-package/manifest admission. The release
// manifest alone cannot authorize untracked files or semantic source changes.
export function verifyKrmMaterializedSource(root,m,assetManifest){
  const result=spawnSync('git',['status','--porcelain=v1','-z','--untracked-files=all'],
    {cwd:root,windowsHide:true,maxBuffer:32*1024*1024});
  fail(result.status===0 && !result.error,'KRM_MATERIALIZED_STATUS_FAILED');
  const payload=new Map(m.files.map(r=>[r.path,r])),assets=new Map(assetManifest.assets.map(r=>[r.relative_path,r]));
  const proof={eol_files:[],private_files:[]};
  for(const status of result.stdout.toString('utf8').split('\0').filter(Boolean)){
    const kind=status.slice(0,2),relative=status.slice(3);
    fail(kind===' M'||kind==='??','KRM_MATERIALIZED_UNEXPECTED_STATUS');
    const file=boundedPath(root,relative),row=payload.get(relative);
    fail(row && fs.lstatSync(file).isFile(),'KRM_MATERIALIZED_UNBOUND_FILE');
    const bytes=fs.readFileSync(file);
    fail(bytes.length===row.size && hash(bytes)===row.sha256.toUpperCase(),'KRM_MATERIALIZED_PAYLOAD_CHANGED');
    if(kind==='??'){
      const asset=assets.get(relative);
      fail(row.source_class==='PRIVATE_ASSET_RELEASE' && asset && asset.size===bytes.length &&
        asset.sha256.toUpperCase()===hash(bytes),'KRM_MATERIALIZED_PRIVATE_PROVENANCE');
      proof.private_files.push({path:relative,sha256:hash(bytes),size:bytes.length});
    }else{
      fail(row.source_class==='GIT_SOURCE','KRM_MATERIALIZED_TRACKED_CLASS');
      fail(/^100(?:644|755) blob /.test(git(root,'ls-tree',m.web_git_sha,'--',relative)),
        'KRM_MATERIALIZED_SOURCE_NOT_REGULAR');
      const mode=git(root,'diff','--raw','--no-renames','--',relative).match(/^:(\d+) (\d+) /);
      fail(!mode || mode[1]===mode[2],'KRM_MATERIALIZED_MODE_CHANGED');
      const blob=sourceBlob(root,m.web_git_sha,relative),reproduced=reproduceEolLayout(blob.bytes,bytes);
      fail(reproduced.output.equals(bytes),'KRM_MATERIALIZED_NOT_EOL_ONLY');
      proof.eol_files.push({path:relative,git_blob_oid:blob.oid,sha256:hash(bytes),layout_sha256:reproduced.layoutDigest});
    }
  }
  return proof;
}

export function admission(file,productionRoot,{verifyRemote=true,checkPreimages=true,contract=KRM,releaseData}={}){
  const m=readManifest(file);validateHeader(m,policy,contract);
  const root=path.resolve(m.candidate_root),authority=isKrm(m,contract)?contract:readJson(path.resolve(here,'../../docs/project-control/production-release-authority.json'));
  fail(path.resolve(m.production_root).toLowerCase()===path.resolve(productionRoot).toLowerCase(),'MANIFEST_PRODUCTION_ROOT_MISMATCH');
  fail(git(root,'rev-parse','HEAD')===m.web_git_sha,'CANDIDATE_NOT_EXACT_SHA');
  const eolProof=m.promotion_mode===POST_DEBT.mode && m.eol_materialization
    ? verifyPostDebtEolProof({root,production:productionRoot,manifest:m}) : null;
  if(!eolProof && !isKrm(m,contract))fail(!git(root,'status','--porcelain=v1','--untracked-files=all'),'CANDIDATE_NOT_CLEAN_EXACT_SHA');
  fail(git(root,'remote','get-url','origin')===authority.web.repository,'CANONICAL_REMOTE_MISMATCH');
  const postDebt=m.promotion_mode===POST_DEBT.mode;
  if(postDebt){
    fail(git(root,'show','-s','--format=%P',m.web_git_sha)===POST_DEBT.webBefore,'POST_DEBT_WEB_PARENT_INVALID');
    const changed=git(root,'diff','--name-only',POST_DEBT.webBefore,m.web_git_sha).split(/\r?\n/).filter(Boolean).sort();
    fail(JSON.stringify(changed)===JSON.stringify([...POST_DEBT.webChangedPaths].sort()),'POST_DEBT_WEB_SOURCE_SCOPE_CHANGED');
  }
  const webPin=!postDebt && isKrm(m,contract) && authority.web.release_commit!==undefined;
  if(verifyRemote && webPin){
    // G8L-169: the exact candidate commit is the pin; its release ref must still contain it.
    fail(authority.web.release_commit===m.web_git_sha && authority.web.accepted_source_sha===m.web_git_sha,'KRM_WEB_RELEASE_PIN_NOT_CANDIDATE');
    verifyReleasePin(root,{...authority.web,exact:true});
  }else if(verifyRemote){
    const ref=postDebt ? POST_DEBT.webReleaseRef : authority.web.release_ref;
    const tip=git(root,'ls-remote','--exit-code','origin',ref).split(/\s/)[0];
    git(root,'fetch','--no-tags','--no-write-fetch-head','origin',ref);
    if(postDebt || isKrm(m,contract))fail(tip===m.web_git_sha,postDebt?'POST_DEBT_WEB_RELEASE_TIP_CHANGED':'KRM_WEB_RELEASE_TIP_CHANGED');
    else git(root,'merge-base','--is-ancestor',m.web_git_sha,tip);
  }
  validateAuthority(m,authority);
  const pkg=isKrm(m,contract)
    ? verifyKrmAssetSources({privateRoot:m.private_asset_checkout_root,basePackageRoot:m.private_asset_base_package_root,stageRoot:m.private_asset_package_root,contract,releaseManifest:m,productionRoot,releaseData})
    : inspectPrivatePackage(root,m.private_asset_package_root,authority.assets,
      {privateRoot:m.private_asset_checkout_root,basePackageRoot:m.private_asset_base_package_root,contract});
  fail(assetReleaseErrors(authority.assets,pkg,contract).length===0,'PRIVATE_ASSET_RELEASE_INVALID');
  const assetManifest=isKrm(m,contract)?readKrmPayloadAssetManifest(m.private_asset_checkout_root,contract,{releaseManifest:m,productionRoot}):
    readJson(path.join(root,'docs/project-control/web-runtime-assets-manifest-v1.json'));
  const materializedSourceProof=isKrm(m,contract)?verifyKrmMaterializedSource(root,m,assetManifest):null;
  const expected=expectedPayload(root,m.web_git_sha,assetManifest);
  if(isKrm(m,contract)&&m.removed_files.length){const retired=new Set(m.removed_files.map(r=>r.path));
    expected.paths=expected.paths.filter(p=>!retired.has(p));}

  return {...validateFiles(m,{candidateRoot:root,productionRoot,expected,checkPreimages,contract}),assetPackage:pkg,manifest:m,eolProof,materializedSourceProof};
}
export function verifyDeployed(m,root){
  validateHeader(m);
  for(const r of m.removed_files||[])fail(!fs.existsSync(boundedPath(root,r.path)),'V2_DELETE_NOT_APPLIED');
  for(const f of m.files){const p=boundedPath(root,f.path);fail(fs.existsSync(p) && fs.statSync(p).size===f.size && digest(p)===f.sha256.toUpperCase(),`DEPLOYED_FILESET_MISMATCH:${f.path}`);}
  return true;
}
export function receiptIdentity(m){return {web_git_sha:m.web_git_sha,candidate_id:m.candidate_id,manifest_digest:m.manifest_digest,
  manifest_file_count:m.file_count,manifest_total_payload_bytes:m.total_payload_bytes,asset_release:m.asset_release,asset_package_sha256:m.asset_package_sha256,asset_manifest_sha256:m.asset_manifest_sha256};}

// currentBytes=false verifies a superseded receipt (hash, identity, fileset,
// rollback) without requiring its files to still be the live Production bytes.
export function verifyWebReceipt(receipt,root,lease=null,{currentBytes=true}={}){
  const ref=receipt.web_deployment_receipt;
  fail(ref && /^[a-f0-9]{64}$/i.test(ref.sha256||''),'WEB_DEPLOY_RECEIPT_REQUIRED');
  const file=boundedPath(root,safeRelative(ref.path));
  fail(digest(file)===ref.sha256.toUpperCase(),'WEB_DEPLOY_RECEIPT_HASH_MISMATCH');
  const deployed=readJson(file),manifestFile=path.join(path.dirname(file),'manifest.json'),m=readManifest(manifestFile);
  validateHeader(m);if(currentBytes)verifyDeployed(m,root);
  fail(deployed.mode==='DEPLOY' && deployed.result==='CANDIDATE_ACTIVE' && deployed.deployment_result==='COMPLETE_CANDIDATE_ACTIVE' &&
    deployed.PRODUCTION_FILESET_MATCHES_MANIFEST===true && !deployed.rollback_performed && deployed.predeploy_baseline && deployed.rollback_reference,'WEB_DEPLOY_RECEIPT_INCOMPLETE');
  fail(deployed.manifest_sha256===digest(manifestFile) && deployed.owner_task_id===receipt.owner_task_id && deployed.lease_id===receipt.lease_id,'WEB_DEPLOY_RECEIPT_IDENTITY_MISMATCH');
  for(const [key,value] of Object.entries(receiptIdentity(m)))fail(deployed[key]===value && receipt[key]===value,`WEB_RECEIPT_IDENTITY_MISMATCH:${key}`);
  const compare=rows=>{if(!Array.isArray(rows)||rows.length!==m.files.length)return false;const map=new Map(rows.map(x=>[x.path,(x.sha256||x.candidate_sha256)?.toUpperCase()]));return map.size===m.files.length && m.files.every(f=>map.get(f.path)===f.sha256.toUpperCase());};
  fail(compare(receipt.files) && compare(deployed.files),'WEB_RECEIPT_FILESET_MISMATCH');
  const rollback=boundedPath(root,safeRelative(deployed.rollback_reference));
  fail(path.resolve(rollback)===path.dirname(file),'WEB_ROLLBACK_REFERENCE_MISMATCH');
  for(const f of m.files)if(f.production_preimage!=='ABSENT')fail(digest(boundedPath(path.join(rollback,'backup'),f.path))===f.production_preimage_sha256.toUpperCase(),'WEB_ROLLBACK_HASH_MISMATCH');
  if(lease)assertLeaseManifest(lease,digest(manifestFile),m);
  return {manifest:m,deployed};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [mode,file,root]=process.argv.slice(2),m=readManifest(file);
    if(mode==='schema')console.log(JSON.stringify({pass:true,...validateHeader(m),mutation_paths:mutationRows(m).map(r=>r.path)}));
    else if(mode==='postdeploy'){verifyDeployed(m,root);console.log(JSON.stringify({pass:true,PRODUCTION_FILESET_MATCHES_MANIFEST:true,...receiptIdentity(m)}));}
    else if(mode==='admission'){const r=admission(file,root);console.log(JSON.stringify({pass:true,...r,manifest:undefined,assetPackage:undefined}));}
    else throw Error('INVALID_FULL_MANIFEST_MODE');
  }catch(e){console.log(JSON.stringify({pass:false,error:e.message}));process.exitCode=1;}
}
