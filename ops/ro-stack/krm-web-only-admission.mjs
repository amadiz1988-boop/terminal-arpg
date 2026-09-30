// G95 extends the existing complete-manifest and composite-predecessor gates.
// It does not authorize a reduced manifest or a Native deployment.
import {KRM,krmAsset} from './krm-release-identity.mjs';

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
export function assertV2InheritedMp4(manifest,row){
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
