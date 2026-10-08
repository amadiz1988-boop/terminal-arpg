// G95 extends the existing complete-manifest and composite-predecessor gates.
// It does not authorize a reduced manifest or a Native deployment.
import {KRM,krmAsset} from './krm-release-identity.mjs';
import {assertRoot,at,reference,verifyReference,predecessorLease} from './krm-executor-contract.mjs';

// A manifest may select a predecessor, but only the existing terminal receipt
// verifier can authenticate it. No caller-supplied rows or proof JSON is trusted.
const inheritedProofs=new WeakMap();
export function readV2InheritedAssetProof(manifest){
  const d=manifest?.release_data,g=manifest?.web_only_governance,product=d?.predecessor?.product;
  requireFact(manifest?.promotion_mode==='KRM_DECLARATIVE_WEB_V2'&&d?.kind==='WEB_ONLY'&&g?.assets_changed===false&&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(product?.deploy_id||''),'V2_INHERITED_ASSET_AUTHORITY_INVALID');
  const root=assertRoot(manifest.production_root,false),tx='.local/ro-stack/krm-transactions/'+product.deploy_id;
  const journalRef=reference(root,at(root,tx+'/journal.json')),journal=verifyReference(root,journalRef);
  const p={transaction_id:product.deploy_id,bundle_sha256:journal.bundle_sha256,journal:journalRef,lease:null,pending:null,
    terminal:Object.fromEntries(Object.entries({final_receipt:'final-receipt.json',closed:'closed.json',lease_released:'lease-released.json'})
      .map(([k,f])=>[k,reference(root,at(root,tx+'/'+f))]))};
  const lease=predecessorLease(p,root),receipt=verifyReference(root,p.terminal.final_receipt);
  requireFact(receipt.bundle?.path===tx+'/bundle/bundle.json'&&sameHash(receipt.bundle.sha256,p.bundle_sha256),
    'V2_INHERITED_ASSET_BUNDLE_INVALID');
  const bundle=verifyReference(root,receipt.bundle);
  requireFact(bundle.manifest?.path==='manifest.json','V2_INHERITED_ASSET_MANIFEST_INVALID');
  const old=verifyReference(at(root,tx+'/bundle'),bundle.manifest),rows=new Map(),base=new Map();
  for(const row of bundle.files){requireFact(!base.has(row.path),'V2_INHERITED_ASSET_DUPLICATE');base.set(row.path,row);}
  for(const row of old.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE')){
    const prior=base.get(row.path);
    requireFact(!rows.has(row.path)&&row.path===row.relative_path&&prior?.source_class===row.source_class&&
      sameHash(prior.sha256,row.sha256)&&Number.isSafeInteger(row.size)&&row.size>=0,'V2_INHERITED_ASSET_ROW_INVALID');
    rows.set(row.path,{path:row.path,size:row.size,sha256:row.sha256});
  }
  requireFact(rows.size>0&&bundle.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').length===rows.size,
    'V2_INHERITED_ASSET_SET_INVALID');
  const proof=Object.freeze({transaction_id:p.transaction_id,fence:lease.fencing_generation,
    receipt_sha256:p.terminal.final_receipt.sha256,bundle_sha256:p.bundle_sha256,manifest_sha256:bundle.manifest.sha256});
  inheritedProofs.set(proof,{rows,root,proof,release:bundle.release,revision:journal.revision,
    identity:Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,old[k]]))});
  return proof;
}
function inheritedAuthority(m,proof){
  const a=inheritedProofs.get(proof),d=m?.release_data,g=m?.web_only_governance,p=d?.predecessor?.product,t=d?.predecessor?.transaction;
  requireFact(a&&m.promotion_mode==='KRM_DECLARATIVE_WEB_V2'&&d?.kind==='WEB_ONLY'&&g?.assets_changed===false&&
    m.production_root&&assertRoot(m.production_root,false)===a.root&&
    g.product_predecessor===a.proof.transaction_id&&g.product_fence===a.proof.fence&&
    p?.deploy_id===a.proof.transaction_id&&p.fence===a.proof.fence&&sameHash(p.receipt_sha256,a.proof.receipt_sha256)&&
    t?.transaction_id===a.proof.transaction_id&&t.fence===a.proof.fence&&t.revision===a.revision&&t.status==='FINALIZED'&&
    sameHash(t.receipt_sha256,a.proof.receipt_sha256)&&p.asset_sha===a.release.asset_sha&&
    d.sources.assets.sha===a.release.asset_sha&&g.asset_sha===a.release.asset_sha&&
    m.asset_release===a.identity.asset_release&&sameHash(m.asset_package_sha256,a.identity.asset_package_sha256)&&
    sameHash(m.asset_manifest_sha256,a.identity.asset_manifest_sha256)&&
    sameHash(d.private_assets.package_sha256,a.identity.asset_package_sha256)&&
    sameHash(d.private_assets.manifest_sha256,a.identity.asset_manifest_sha256),'V2_INHERITED_ASSET_AUTHORITY_INVALID');
  return a;
}
function inheritedRow(m,row,a){
  const pin=a.rows.get(row?.path);
  requireFact(pin&&row.relative_path===pin.path&&row.source_class==='PRIVATE_ASSET_RELEASE'&&row.size===pin.size&&
    sameHash(row.sha256,pin.sha256)&&sameHash(row.candidate_sha256,pin.sha256)&&row.production_preimage==='PRESENT'&&
    sameHash(row.production_preimage_sha256,pin.sha256)&&
    !m.release_data.changes.some(r=>r.path.toLowerCase()===pin.path.toLowerCase())&&
    !(m.removed_files||[]).some(r=>r.path.toLowerCase()===pin.path.toLowerCase()),'V2_INHERITED_ASSET_CHANGED');
}
export function assertV2InheritedAssetSet(m,proof){
  const a=inheritedAuthority(m,proof),rows=m.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
  requireFact(rows.length===a.rows.size&&new Set(rows.map(r=>r.path)).size===rows.length,'V2_INHERITED_ASSET_SET_INVALID');
  for(const row of rows)inheritedRow(m,row,a);
  return proof;
}
export function assertV2InheritedAsset(m,row,proof){inheritedRow(m,row,inheritedAuthority(m,proof));}

export const G95=Object.freeze({
  sha:'10374a3ad4812ff4372c0df60bfe19fdb1c45c33',
  ref:'refs/heads/codex/g8l95-game-ui-glass-v1',
  mode:'KRM_WEB_ONLY_G95',schema:'krm-web-only-g95-v1',
  replaced:Object.freeze(['app.js','index.html'].map(p=>'ops/ro-stack/dashboard/'+p)),
  added:Object.freeze(['compact-bar.css','game-background.css','game-background.js','game-glass.css','mobile-nav.css','mobile-nav.js'].map(p=>'ops/ro-stack/dashboard/'+p)),
  get paths(){return [...this.replaced,...this.added];}
});
const requireFact=(ok,code)=>{if(!ok)throw Error(code);};
const sameHash=(a,b)=>typeof a==='string' && typeof b==='string' && /^[a-f0-9]{64}$/i.test(a) && a.toUpperCase()===b.toUpperCase();
const noMutation=['native_changed','native_restart','assets_changed','sql_changed','config_changed'];
// These rows retain already accepted private bytes. This is not permission to
// add video paths or include media in the eight-file G95 mutation plan.
export function assertG95InheritedMp4(manifest,row){
  const g=manifest?.web_only_governance,pin=krmAsset(row?.path);
  requireFact(manifest?.promotion_mode===G95.mode && manifest.candidate_commit===G95.sha &&
    manifest.web_git_sha===G95.sha && g?.assets_changed===false && g.asset_sha===KRM.assets.git_sha &&
    manifest.asset_release===KRM.assets.release_tag && manifest.asset_package_sha256===KRM.assets.package_sha256 &&
    manifest.asset_manifest_sha256===KRM.assets.manifest_sha256,'G95_INHERITED_MP4_AUTHORITY_INVALID');
  requireFact(pin?.relative_path.endsWith('.mp4') && row.path===pin.relative_path && row.relative_path===pin.relative_path &&
    row.source_class==='PRIVATE_ASSET_RELEASE' && row.size===pin.size &&
    sameHash(row.sha256,pin.sha256) && sameHash(row.candidate_sha256,pin.sha256) &&
    row.production_preimage==='PRESENT' && sameHash(row.production_preimage_sha256,pin.sha256),
    'G95_INHERITED_MP4_CHANGED');
}
// V2 inherits only the same frozen private pins. No generic media exception.
export function assertV2InheritedMp4(manifest,row,proof){
  if(proof!==undefined){
    requireFact(typeof row?.path==='string'&&row.path.endsWith('.mp4'),'V2_INHERITED_MP4_CHANGED');
    inheritedRow(manifest,row,inheritedAuthority(manifest,proof));return;
  }
  const d=manifest?.release_data,g=manifest?.web_only_governance,pin=krmAsset(row?.path);
  requireFact(manifest?.promotion_mode==='KRM_DECLARATIVE_WEB_V2'&&d?.kind==='WEB_ONLY'&&
    g?.assets_changed===false&&d.sources.assets.sha===KRM.assets.git_sha&&g.asset_sha===KRM.assets.git_sha&&
    manifest.asset_release===KRM.assets.release_tag&&manifest.asset_package_sha256===KRM.assets.package_sha256&&
    manifest.asset_manifest_sha256===KRM.assets.manifest_sha256&&d.private_assets.package_sha256===KRM.assets.package_sha256&&
    d.private_assets.manifest_sha256===KRM.assets.manifest_sha256,'V2_INHERITED_MP4_AUTHORITY_INVALID');
  requireFact(pin?.relative_path.endsWith('.mp4')&&row.path===pin.relative_path&&row.relative_path===pin.relative_path&&
    row.source_class==='PRIVATE_ASSET_RELEASE'&&row.size===pin.size&&sameHash(row.sha256,pin.sha256)&&
    sameHash(row.candidate_sha256,pin.sha256)&&row.production_preimage==='PRESENT'&&
    sameHash(row.production_preimage_sha256,pin.sha256)&&!d.changes.some(x=>x.path===row.path),'V2_INHERITED_MP4_CHANGED');
}
export function assertG95WebOnlyScope(manifest,authority){
  const g=manifest?.web_only_governance,a=authority,rows=manifest?.files;
  requireFact(g?.schema_version===G95.schema && manifest.candidate_commit===G95.sha &&
    manifest.web_git_sha===G95.sha && manifest.canonical_branch===G95.ref.slice(11) &&
    typeof a?.owner==='string' && a.owner.length>0 && g.owner_task_id===a.owner &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(g.transaction_id||''),'G95_CANDIDATE_OWNER_INVALID');
  requireFact(g.product_predecessor===a.product?.transaction_id && g.product_fence===a.product.fence &&
    Number.isSafeInteger(a.current_fence) && a.current_fence>=a.product.fence &&
    g.current_fence===a.current_fence,'G95_PREDECESSOR_FENCE_INVALID');
  requireFact(noMutation.every(k=>g[k]===false) && g.native_sha===a.native_sha &&
    g.asset_sha===a.asset_sha && manifest.candidate_native_commit===a.native_sha,'G95_NON_WEB_MUTATION_FORBIDDEN');
  requireFact(Array.isArray(a.baseline) && a.baseline.length>0 && Array.isArray(rows) &&
    manifest.file_count===rows.length && rows.length===a.baseline.length+G95.added.length &&
    new Set(rows.map(r=>String(r.path).toLowerCase())).size===rows.length &&
    new Set(a.baseline.map(r=>String(r.path).toLowerCase())).size===a.baseline.length,'G95_COMPLETE_MANIFEST_REQUIRED');
  const baseline=new Map(a.baseline.map(r=>[r.path,r])),changed=[],added=[];
  for(const row of rows){
    if(/\.mp4$/i.test(String(row.path)))assertG95InheritedMp4(manifest,row);
    requireFact(row.path===row.relative_path && sameHash(row.sha256,row.candidate_sha256) &&
      Number.isSafeInteger(row.size) && row.size>=0,'G95_PAYLOAD_IDENTITY_INVALID');
    const old=baseline.get(row.path);
    if(!old){
      requireFact(G95.added.includes(row.path) && row.source_class==='GIT_SOURCE' &&
        row.production_preimage==='ABSENT' && row.production_preimage_sha256==null,'G95_ADDITION_NOT_ADMITTED');
      changed.push(row.path);added.push(row.path);continue;
    }
    requireFact(row.source_class===old.source_class && row.production_preimage!=='ABSENT' &&
      sameHash(row.production_preimage_sha256,old.sha256),'G95_PREIMAGE_IDENTITY_CHANGED');
    if(!sameHash(row.sha256,old.sha256)){
      requireFact(G95.replaced.includes(row.path) && row.source_class==='GIT_SOURCE','G95_EXTRA_PAYLOAD_DELTA');
      changed.push(row.path);
    }
  }
  requireFact(changed.length===G95.paths.length && G95.paths.every(p=>changed.includes(p)) &&
    a.baseline.every(r=>rows.some(x=>x.path===r.path)),'G95_EXACT_EIGHT_FILE_DELTA_REQUIRED');
  return {changed_files:changed.sort(),added_files:added.sort(),next_fence:a.current_fence+1,
    native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false};
}
