// Candidate payload sources only. Baseline rows and release pins are authenticated
// by the caller's predecessor gates; Production supplies no payload bytes.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {at,check,sameHash} from './krm-executor-contract.mjs';
import {privateAdditionRow} from './krm-release-data.mjs';
import {packageDigest} from '../../scripts/materialize-web-runtime-assets.mjs';
import {eolVariants} from './krm-web-candidate-stage.mjs';
import {GACHA_ASSET_RECORD_PATH,assertGachaPrivateAssetInventory} from './web-runtime-source-policy.mjs';

const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const missing=p=>{throw Error('G95_CANDIDATE_SOURCE_REQUIRED:'+p);};
export function assertWebCandidateSourceRoot(root,production){
  check(path.isAbsolute(root||''),'G95_CANDIDATE_SOURCE_ROOT_REQUIRED');
  const resolved=path.resolve(root),p=path.resolve(production).toLowerCase(),r=resolved.toLowerCase();
  check(r!==p&&!r.startsWith(p+path.sep),'G95_CANDIDATE_SOURCE_IN_PRODUCTION');
  for(let cur=resolved;;cur=path.dirname(cur)){
    if(fs.existsSync(cur))check(!fs.lstatSync(cur).isSymbolicLink(),'G95_CANDIDATE_SOURCE_REPARSE');
    if(path.dirname(cur)===cur)break;
  }
  return resolved;
}
function blob(root,commit,p,{filters=false,env={}}={}){
  check(/^[a-f0-9]{40}$/i.test(commit||''),'G95_CANDIDATE_SOURCE_PIN_REQUIRED');
  const r=spawnSync('git',['cat-file',filters?'--filters':'blob',commit+':'+p],
    {cwd:root,windowsHide:true,maxBuffer:256*2**20,
      env:{...process.env,...env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'}});
  check(!r.error||r.error.code!=='ENOBUFS','G95_CANDIDATE_SOURCE_TOO_LARGE:'+p);
  return !r.error&&r.status===0?r.stdout:null;
}
function privatePackage(c,b,privateAssets){
  if(!c.privateRoot)return null;
  const root=assertWebCandidateSourceRoot(c.privateRoot,c.root),identity=privateAssets?{
    asset_manifest_sha256:privateAssets.proof.manifest_sha256,
    asset_package_sha256:privateAssets.proof.package_sha256}:b.asset_identity;
  let manifestBytes,packageBytes,readAsset;
  if(fs.existsSync(at(root,'manifest.json'))){
    manifestBytes=fs.readFileSync(at(root,'manifest.json'));
    check(fs.existsSync(at(root,'asset-package.json')),'G95_PRIVATE_PACKAGE_REQUIRED');
    packageBytes=fs.readFileSync(at(root,'asset-package.json'));
    readAsset=row=>{const p=at(root,'assets/'+row.relative_path);return fs.existsSync(p)?fs.readFileSync(p):null;};
  }else{
    const commit=privateAssets?.proof.sha??b.release.asset_sha,env={};
    if(privateAssets?.proof.read_contract){
      const pin=privateAssets.proof.read_contract,bytes=fs.readFileSync(pin.path);
      check(sameHash(digest(bytes),pin.sha256),'V2_PRIVATE_READ_CONTRACT_HASH');
      Object.assign(env,JSON.parse(bytes).processEnvironment);
    }
    manifestBytes=blob(root,commit,'krm/v1/manifest/manifest.json',{env});
    packageBytes=blob(root,commit,'krm/v1/asset-package.json',{env});
    if(!manifestBytes&&!packageBytes)return null;
    check(manifestBytes&&packageBytes,'G95_PRIVATE_PACKAGE_REQUIRED');
    readAsset=row=>blob(root,commit,'krm/v1/assets/'+row.relative_path,{env})??
      (row.source_provenance?.private_path?(at(root,row.source_provenance.private_path),blob(root,commit,row.source_provenance.private_path,{env})):null);
  }
  check(sameHash(digest(manifestBytes),identity?.asset_manifest_sha256),'G95_PRIVATE_MANIFEST_HASH_MISMATCH');
  const manifest=JSON.parse(manifestBytes),pkg=JSON.parse(packageBytes);
  // Base immutable packages use the existing metadata+tree digest. Later pinned
  // private Git packages bind asset-package.json directly by its SHA-256.
  let packageHash=digest(packageBytes);
  if(!sameHash(packageHash,identity?.asset_package_sha256)&&fs.existsSync(at(root,'manifest.json'))&&
    fs.existsSync(at(root,'provenance.json')))packageHash=packageDigest(root,manifest.expected_package_tree_sha256);
  check(sameHash(packageHash,identity?.asset_package_sha256),'G95_PRIVATE_PACKAGE_HASH_MISMATCH');
  check(Array.isArray(manifest.assets)&&new Set(manifest.assets.map(r=>r.relative_path)).size===manifest.assets.length&&
    (!pkg.manifest_sha256||sameHash(pkg.manifest_sha256,identity.asset_manifest_sha256)),'G95_PRIVATE_PACKAGE_IDENTITY');
  // The pinned Git package can contain incremental assets only. Its authenticated
  // component pin identifies the immutable release supplying retained assets.
  const basePin=pkg.components?.existing_runtime_release,baseRoot=c.privateBaseRoot??b.private_base_root;
  let base;
  const readPinned=readAsset;
  readAsset=row=>{
    const bytes=readPinned(row);if(bytes||!basePin||!baseRoot)return bytes;
    base??=privatePackage({...c,privateRoot:baseRoot,privateBaseRoot:null},{release:{},asset_identity:{
      asset_manifest_sha256:basePin.manifest_sha256,asset_package_sha256:basePin.package_sha256}},null);
    const pin=base?.rows.get(row.relative_path);
    if(!pin)return null;
    check(sameHash(pin.sha256,row.sha256)&&pin.size===row.size,'G95_INHERITED_SOURCE_HASH_MISMATCH:'+row.relative_path);
    return base.readAsset(pin);
  };
  return {rows:new Map(manifest.assets.map(r=>[r.relative_path,r])),readAsset};
}

export function prepareWebCandidateFiles(c,b,privateAssets=null){
  const stage=assertWebCandidateSourceRoot(c.candidateRoot,c.root),source=assertWebCandidateSourceRoot(c.sourceRoot,c.root);
  if(c.privateRoot)assertWebCandidateSourceRoot(c.privateRoot,c.root);
  const files=[],predecessor=b.product.live_canonical_sha??b.product.web_sha??b.release.web_sha;
  const layers=(b.source_layers??[{...b.product,web_sha:predecessor,asset_sha:b.release.asset_sha,
    asset_identity:b.asset_identity,private_base_root:b.private_base_root,files:b.baseline}])
    .map(layer=>({...layer,rows:new Map(layer.files.map(r=>[r.path,r]))})).reverse();
  const packages=new Map();
  const rows=[...b.baseline.filter(r=>!c.profile.deleted?.includes(r.path)),
    ...c.profile.added.map(p=>({path:p,source_class:privateAdditionRow(c.releaseData,p)?'PRIVATE_ASSET_RELEASE':'GIT_SOURCE'}))];
  if(rows.some(r=>r.path===GACHA_ASSET_RECORD_PATH)){
    const changed=c.profile.paths.includes(GACHA_ASSET_RECORD_PATH),layer=layers.find(l=>l.rows.has(GACHA_ASSET_RECORD_PATH));
    const bytes=blob(source,changed?c.profile.sha:layer?.web_sha,GACHA_ASSET_RECORD_PATH,{filters:changed});
    check(bytes,'GACHA_ASSET_RECORD_REQUIRED');
    assertGachaPrivateAssetInventory(rows.map(r=>r.path),()=>bytes,c.releaseData.inventory);
  }
  for(const old of rows){
    const file=at(stage,old.path),changed=c.profile.paths.includes(old.path);
    const layer=changed?null:layers.find(l=>l.rows.has(old.path));
    if(!changed){
      if(!layer)missing(old.path);
      const pin=layer.rows.get(old.path);
      check((pin.source_class??old.source_class)===old.source_class&&sameHash(pin.sha256,old.sha256),'G95_INHERITED_SOURCE_HASH_MISMATCH:'+old.path);
    }
    let bytes;
    if(privateAssets?.payload.has(old.path))bytes=privateAssets.payload.get(old.path);
    else if(old.source_class==='GIT_SOURCE'){
      bytes=blob(source,changed?c.profile.sha:layer.web_sha,old.path,{filters:changed});
      if(bytes&&!changed&&!sameHash(digest(bytes),old.sha256))bytes=eolVariants(bytes).find(v=>sameHash(digest(v),old.sha256))??bytes;
    }else if(old.source_class==='PRIVATE_ASSET_RELEASE'){
      const owner=layer??b;
      if(!packages.has(owner))packages.set(owner,privatePackage(c,layer?{release:{asset_sha:layer.asset_sha},
        asset_identity:layer.asset_identity??b.asset_identity,private_base_root:layer.private_base_root}:b,changed?privateAssets:null));
      const assets=packages.get(owner);
      const pin=assets?.rows.get(old.path);
      if(pin){
        check(sameHash(pin.sha256,old.sha256),'G95_INHERITED_SOURCE_HASH_MISMATCH:'+old.path);
        bytes=assets.readAsset(pin);
        if(bytes)check(bytes.length===pin.size,'G95_PRIVATE_SOURCE_SIZE_MISMATCH:'+old.path);
      }
    }
    if(!bytes)missing(old.path);
    const expected=changed?c.releaseData?.inventory?.find(r=>r.path===old.path)?.sha256:old.sha256;
    if(expected)check(sameHash(digest(bytes),expected),'G95_INHERITED_SOURCE_HASH_MISMATCH:'+old.path);
    c.onResolvedSource?.({path:old.path,layer:changed?'candidate':layer.transaction_id,
      web_sha:changed?c.profile.sha:layer.web_sha,asset_sha:layer?.asset_sha,sha256:digest(bytes)});
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{flag:'wx'});
    files.push({path:old.path,relative_path:old.path,source_class:old.source_class,size:bytes.length,
      sha256:digest(bytes),candidate_sha256:digest(bytes),production_preimage:old.sha256?'PRESENT':'ABSENT',
      production_preimage_sha256:old.sha256??null});
  }
  return files;
}
