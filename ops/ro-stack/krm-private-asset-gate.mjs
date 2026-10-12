import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KRM, krmDigest, isPinnedKrmManifest, krmRetiredAssetPaths, KRM_RETIRABLE_LOGIN_BACKGROUND,restoreKrmSealBinding } from './krm-release-identity.mjs';
import { boundedPath, readJson } from './legacy-production-baseline.mjs';
import { validateManifest, validatePackage, inspectAssets } from '../../scripts/materialize-web-runtime-assets.mjs';
import {verifyReference,webOverlayReferences,verifyWebOverlayChain,predecessorEvidence,predecessorLease,effectivePredecessor,sameHash,equal,STATE} from './krm-executor-contract.mjs';
import {verifyKrmCompositeAssetExtension,verifyAppliedForwardPredecessor,readFinalizedWebProduct} from './krm-rollover-admission.mjs';
import {validateReleaseData} from './krm-release-data.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';

const historicalKrm=KRM;
const toolingRoot = fileURLToPath(new URL('../../', import.meta.url));
const check = (ok, code) => { if (!ok) throw Error(code); };
function git(root, ...args) {
  const r = spawnSync('git', args, {cwd:root, encoding:'utf8', windowsHide:true, timeout:60000,
    env:{...process.env, GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'Never'}, maxBuffer:16*1024*1024});
  check(r.status === 0, 'KRM_ASSET_GIT_FAILED:' + args[0]); return r.stdout.trim();
}
export function readKrmAssetManifest(privateRoot,krm=KRM) {
  const bytes = fs.readFileSync(boundedPath(privateRoot, krm.assets.manifest_path));
  check(krmDigest(bytes) === krm.assets.manifest_sha256, 'KRM_ASSET_MANIFEST_CHANGED');
  const manifest = JSON.parse(bytes);
  check(isPinnedKrmManifest(manifest,krm) && validateManifest(manifest,krm) === krm.assets.asset_tree_sha256,
    'KRM_ASSET_MANIFEST_INVALID');
  return manifest;
}
export function verifyKrmRetirementSources(m,productionRoot,krm=KRM) {
  const removed=m.removed_files||[];if(!removed.length)return [];
  const ref=krm.rollover?.assets?.previous,p=krm.rollover?.predecessor;
  check(m.release_data?.kind==='NATIVE_SUCCESSOR'&&m.release_data.owner_task_id===krm.owner&&m.release_data.digest===krm.binding?.release_manifest_digest&&
    path.isAbsolute(ref?.path||'')&&p?.transaction_id,'KRM_REMOVAL_SOURCE_UNBOUND');
  const file=boundedPath(productionRoot,'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json'),bytes=fs.readFileSync(file);
  check(krmDigest(bytes)===p.bundle_sha256?.toLowerCase(),'KRM_REMOVAL_SOURCE_UNBOUND');
  const bundle=JSON.parse(bytes),oldBytes=fs.readFileSync(boundedPath(path.dirname(file),bundle.manifest.path)),previousBytes=fs.readFileSync(ref.path);
  check(krmDigest(oldBytes)===bundle.manifest.sha256?.toLowerCase()&&krmDigest(previousBytes)===ref.sha256?.toLowerCase()&&
    JSON.parse(oldBytes).asset_manifest_sha256?.toLowerCase()===ref.sha256.toLowerCase(),'KRM_REMOVAL_SOURCE_UNBOUND');
  const previous=JSON.parse(previousBytes),seen=new Set();
  return removed.map(r=>{const rows=previous.assets.filter(x=>x.relative_path===r.path),old=bundle.files.filter(x=>x.path===r.path);
    check(KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.path)&&!seen.has(r.path.toLowerCase())&&!m.files.some(x=>x.path.toLowerCase()===r.path.toLowerCase())&&
      r.operation==='DELETE'&&r.after_sha256===null&&/^[a-f0-9]{64}$/i.test(r.before_sha256||'')&&rows.length===1&&old.length===1&&
      rows[0].sha256.toLowerCase()===r.before_sha256.toLowerCase()&&old[0].source_class==='PRIVATE_ASSET_RELEASE'&&old[0].sha256.toLowerCase()===r.before_sha256.toLowerCase(),
      'KRM_REMOVAL_SOURCE_UNBOUND');seen.add(r.path.toLowerCase());return rows[0];});
}
// Payload view of the pinned manifest: rows retired by the pinned composite
// predecessor's live amendment are no longer part of the Web payload.
export function verifyKrmInheritedRetirementSources(m,productionRoot,krm=KRM) {
  const spec=krm.rollover?.predecessor,declared=new Set((m?.removed_files||[]).map(r=>r.path));
  const removed=(spec?.web_overlays||[]).flatMap(o=>o.live_amendment?.removed||[]).filter(r=>!declared.has(r.path));
  if(!removed.length)return [];
  check(productionRoot && m && new Set(removed.map(r=>r.path)).size===removed.length &&
    removed.every(r=>KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.path)&&/^[a-f0-9]{64}$/i.test(r.predecessor_sha256||'')),
    'KRM_RETIRED_ASSET_UNKNOWN');
  const tx='.local/ro-stack/krm-transactions/'+spec.transaction_id,ref=krm.rollover.assets?.previous;
  const bundle=verifyReference(productionRoot,{path:tx+'/bundle/bundle.json',sha256:spec.bundle_sha256});
  const journal=verifyReference(productionRoot,{path:tx+'/journal.json',sha256:spec.journal_sha256});
  check(spec.terminal==='FINALIZED' && journal.status==='FINALIZED' && journal.revision===spec.journal_revision &&
    journal.lease?.lease_id===spec.lease_id,'KRM_INHERITED_RETIREMENT_PREDECESSOR');
  const oldManifest=verifyReference(path.join(productionRoot,tx,'bundle'),bundle.manifest);
  check(ref?.path && krmDigest(fs.readFileSync(ref.path))===ref.sha256.toLowerCase() &&
    oldManifest.asset_manifest_sha256.toLowerCase()===ref.sha256.toLowerCase(),'KRM_INHERITED_RETIREMENT_MANIFEST');
  const previous=readJson(ref.path),overlays=spec.web_overlays.map(o=>({...webOverlayReferences(productionRoot,o.transaction_id),
    ...(o.live_amendment?{live_amendment:o.live_amendment}:{})}));
  const chain=verifyWebOverlayChain({spec,overlays,load:r=>verifyReference(productionRoot,r),base:spec.transaction_id,
    baseRelease:spec.release,baseFence:journal.lease.fencing_generation,baseFiles:bundle.files});
  return removed.map(r=>{
    const row=previous.assets.find(x=>x.relative_path===r.path),baseRow=bundle.files.find(x=>x.path===r.path);
    check(row && baseRow?.source_class==='PRIVATE_ASSET_RELEASE' &&
      row.sha256.toLowerCase()===r.predecessor_sha256?.toLowerCase() && baseRow.sha256.toLowerCase()===row.sha256.toLowerCase() &&
      chain.removed.includes(r.path) && !chain.files.some(x=>x.path===r.path) &&
      !m.files.some(x=>x.path===r.path) && !fs.existsSync(boundedPath(productionRoot,r.path)),
      'KRM_INHERITED_RETIREMENT_CHANGED');
    return row;
  });
}
// A finalized Native successor already incorporated its sealed Web retirement.
// Reuse that exact sealed chain when adopting the same asset component.
export function acceptedBaselineRetirements({base,candidate,bundle,manifest,absent,authorized}) {
  const missing=base.assets.filter(r=>!candidate.assets.some(x=>x.relative_path===r.relative_path));
  return missing.map(r=>{
    check(KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.relative_path)&&authorized.some(x=>x.path===r.relative_path&&
      x.predecessor_sha256?.toLowerCase()===r.sha256?.toLowerCase())&&
      !bundle.files.some(x=>x.path===r.relative_path)&&!manifest.files.some(x=>x.path===r.relative_path)&&absent(r.relative_path),
      'KRM_ACCEPTED_RETIREMENT_CHANGED');return r;
  });
}
export function verifyKrmFinalizedRetirementSources(m,productionRoot,krm=KRM,depth=0,releaseData=m?.release_data) {
  return retirementSources(m,productionRoot,krm,depth,releaseData);
}
function retirementAssetManifest(m,krm,binding) {
  if(!binding?.assetManifest)return readKrmAssetManifest(m.private_asset_checkout_root,krm);
  check(binding.contract===krm&&sameHash(m.asset_manifest_sha256,krm.assets.manifest_sha256),
    'KRM_INHERITED_RETIREMENT_MANIFEST');
  // Carry only the previous component authenticated at the additive boundary;
  // its original checkout may now contain the successor's working manifest.
  const candidate=binding.assetManifest;
  check(isPinnedKrmManifest(candidate,krm)&&validateManifest(candidate,krm)===krm.assets.asset_tree_sha256,'KRM_ASSET_MANIFEST_INVALID');
  return candidate;
}
function finalizedWebRetirements(m,root,krm,releaseData,inheritedBinding) {
  const d=validateReleaseData(releaseData),spec=krm.rollover.predecessor,p=d.predecessor.product;
  check(d.kind==='NATIVE_SUCCESSOR'&&d.owner_task_id===krm.owner&&
    sameHash(d.digest,krm.binding?.release_manifest_digest)&&equal(d.predecessor,krm.binding?.predecessor),
    'KRM_FINALIZED_WEB_RETIREMENT_BINDING');
  const {b,fr,m:web,chain}=readFinalizedWebProduct(root,p);
  check(web.release_data.kind==='WEB_PRIVATE_ADD'&&fr.asset_git_sha===krm.assets.git_sha&&
    sameHash(web.asset_manifest_sha256,krm.assets.manifest_sha256)&&sameHash(m.asset_manifest_sha256,krm.assets.manifest_sha256)&&
    b.product.transaction_id===spec.transaction_id&&sameHash(b.product.final_receipt.sha256,spec.final_receipt_sha256)&&
    equal(b.release,spec.release)&&p.native_sha===spec.release.native_sha&&
    sameHash(spec.web_overlays[0].final_receipt_sha256,p.receipt_sha256),
    'KRM_FINALIZED_WEB_RETIREMENT_COMPONENT');
  const tx='.local/ro-stack/krm-transactions/'+spec.transaction_id,
    j=verifyReference(root,{path:tx+'/journal.json',sha256:spec.journal_sha256}),
    receipt=verifyReference(root,j.final_receipt);
  check(spec.terminal==='FINALIZED'&&j.status==='FINALIZED'&&j.revision===spec.journal_revision&&
    j.lease?.lease_id===spec.lease_id&&sameHash(j.final_receipt.sha256,spec.final_receipt_sha256)&&
    receipt.result==='PROMOTED'&&receipt.transaction_id===spec.transaction_id&&
    sameHash(receipt.bundle_sha256,spec.bundle_sha256)&&equal(receipt.release,spec.release),
    'KRM_FINALIZED_RETIREMENT_PREDECESSOR');
  const candidate=retirementAssetManifest(m,krm,inheritedBinding),byPath=new Map(candidate.assets.map(r=>[r.relative_path,r])),
    rows=web.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
  check(rows.length===candidate.assets.length&&rows.every(r=>sameHash(byPath.get(r.path)?.sha256,r.sha256)&&byPath.get(r.path)?.size===r.size)&&
    b.baseline.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').every(r=>sameHash(byPath.get(r.path)?.sha256,r.sha256)),
    'KRM_FINALIZED_WEB_RETIREMENT_CONTENT');
  const bytes=fs.readFileSync(boundedPath(m.private_asset_base_package_root,'manifest.json'));
  check(sameHash(krmDigest(bytes),krm.assets.components.existing_runtime_release.manifest_sha256),'KRM_ACCEPTED_RETIREMENT_BASE');
  const retired=acceptedBaselineRetirements({base:JSON.parse(bytes),candidate,bundle:{files:b.baseline},manifest:m,
    authorized:(historicalKrm.rollover?.predecessor?.web_overlays||[]).flatMap(o=>o.live_amendment?.removed||[]),
    absent:p=>!fs.existsSync(boundedPath(root,p))});
  check(retired.every(r=>!chain.files.some(x=>x.path.toLowerCase()===r.relative_path.toLowerCase())),
    'KRM_ACCEPTED_RETIREMENT_REINTRODUCED');
  return retired;
}
function retirementSources(m,productionRoot,krm,depth,releaseData,sealed=null,inheritedBinding=null) {
  const spec=krm.rollover?.predecessor;
  if(!['CURRENT_BASELINE_V1','ACCEPTED_BASELINE_V1'].includes(krm.rollover?.evidence_closure))return [];
  if(spec?.web_overlays?.length&&krm.rollover.evidence_closure!=='ACCEPTED_BASELINE_V1')return [];
  const authenticatedBinding=depth===0||inheritedBinding?.contract===krm&&inheritedBinding.release===releaseData&&
    sameHash(m.asset_manifest_sha256,krm.assets.manifest_sha256);
  if(!sealed&&authenticatedBinding&&spec?.terminal==='FINALIZED'&&krm.rollover.evidence_closure==='ACCEPTED_BASELINE_V1'&&
    spec.web_overlays?.length===1&&releaseData?.predecessor?.product?.deploy_id===spec.web_overlays[0].transaction_id&&
    krm.assets.git_sha!==spec.release.asset_sha)
    return finalizedWebRetirements(m,productionRoot,krm,releaseData,inheritedBinding);
  const tx='.local/ro-stack/krm-transactions/'+spec.transaction_id;
  const dir=boundedPath(productionRoot,tx+'/bundle');
  const load=r=>sealed?sealed.load(r):verifyReference(productionRoot,r);
  const readBundle=r=>sealed?load({...r,path:tx+'/bundle/'+r.path}):verifyReference(dir,r);
  const bundle=load({path:tx+'/bundle/bundle.json',sha256:spec.bundle_sha256});
  if(!bundle.producer_binding)return [];
  const journal=load({path:tx+'/journal.json',sha256:spec.journal_sha256});
  const applied=spec.terminal==='APPLIED';
  if(applied){
    // Authenticate the live forward predecessor independently of precheck order.
    // An APPLIED journal is not a finalized product or a retirement authority.
    const release=validateReleaseData(releaseData);
    check((depth===0||sealed)&&krm.rollover.evidence_closure==='CURRENT_BASELINE_V1'&&
      release.owner_task_id===krm.owner&&sameHash(release.digest,krm.binding?.release_manifest_digest)&&
      equal(release.predecessor,krm.binding?.predecessor),'KRM_APPLIED_RETIREMENT_BINDING');
    verifyAppliedForwardPredecessor({release,spec,bundle,journal,
      lease:sealed?sealed.read(sealed.predecessor.lease):readJson(boundedPath(productionRoot,KRM_LEASE)),
      pending:sealed?sealed.read(sealed.predecessor.pending):readJson(boundedPath(productionRoot,KRM_PENDING)),
      state:sealed?sealed.read(sealed.predecessor.state):readJson(boundedPath(productionRoot,STATE)),load});
  }else{
  check(spec.terminal==='FINALIZED'&&journal.status==='FINALIZED'&&journal.revision===spec.journal_revision&&
    journal.lease?.lease_id===spec.lease_id&&sameHash(journal.final_receipt?.sha256,spec.final_receipt_sha256),
    'KRM_FINALIZED_RETIREMENT_PREDECESSOR');
  const receipt=verifyReference(productionRoot,journal.final_receipt);
  check(receipt.result==='PROMOTED'&&receipt.transaction_id===spec.transaction_id&&
    sameHash(receipt.bundle_sha256,spec.bundle_sha256),'KRM_FINALIZED_RETIREMENT_RECEIPT');
  }
  const binding=restoreKrmSealBinding(bundle,dir,(_dir,r)=>readBundle(r)),prior=binding.contract.rollover?.predecessor;
  const component=bundle.asset_component?.candidate,assetHash=krm.assets?.manifest_sha256;
  if(applied)check(bundle.release?.asset_sha===binding.contract.assets?.git_sha&&
    krm.assets.git_sha===binding.contract.assets.git_sha&&sameHash(assetHash,binding.contract.assets.manifest_sha256)&&
    sameHash(m.asset_manifest_sha256,assetHash),'KRM_APPLIED_RETIREMENT_COMPONENT');
  let overlayChain=null;
  if(spec.web_overlays?.length){
    check(bundle.release?.asset_sha===binding.contract.assets?.git_sha&&krm.assets.git_sha===binding.contract.assets?.git_sha&&
      sameHash(assetHash,binding.contract.assets?.manifest_sha256),'KRM_ACCEPTED_RETIREMENT_COMPONENT');
    const overlays=spec.web_overlays.map(o=>({...webOverlayReferences(productionRoot,o.transaction_id),
      ...(o.live_amendment?{live_amendment:o.live_amendment}:{})}));
    overlayChain=verifyWebOverlayChain({spec,overlays,load:r=>verifyReference(productionRoot,r),base:spec.transaction_id,
      baseRelease:bundle.release,baseFence:journal.lease.fencing_generation,baseFiles:bundle.files});
  }
  const checkedRetirements=retired=>{
    if(applied)check(retired.every(r=>KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.relative_path)&&
      !bundle.files.some(x=>x.path.toLowerCase()===r.relative_path.toLowerCase())&&
      !m.files.some(x=>x.path.toLowerCase()===r.relative_path.toLowerCase())&&
      !fs.existsSync(boundedPath(productionRoot,r.relative_path))),'KRM_APPLIED_RETIREMENT_REINTRODUCED');
    check(!overlayChain||retired.every(r=>!overlayChain.files.some(x=>x.path.toLowerCase()===r.relative_path.toLowerCase())),
      'KRM_ACCEPTED_RETIREMENT_REINTRODUCED');return retired;
  };
  const adoptedComponent=!bundle.asset_component&&!bundle.asset_delta&&m.private_asset_checkout_root&&
    sameHash(assetHash,binding.contract.assets?.manifest_sha256)&&krm.assets.git_sha===binding.contract.assets?.git_sha;
  if(krm.rollover.evidence_closure==='ACCEPTED_BASELINE_V1'&&m.private_asset_base_package_root&&/^[a-f0-9]{64}$/i.test(assetHash||'')&&
    (component?.sha256?.toLowerCase()===assetHash.toLowerCase()||adoptedComponent)&&binding.contract.assets?.manifest_sha256?.toLowerCase()===assetHash.toLowerCase()) {
    const oldManifest=readBundle(bundle.manifest),candidate=component?readBundle(component):retirementAssetManifest(m,krm,inheritedBinding);
    check(bundle.release?.asset_sha===binding.contract.assets?.git_sha&&krm.assets.git_sha===binding.contract.assets?.git_sha&&
      oldManifest.asset_manifest_sha256?.toLowerCase()===assetHash.toLowerCase()&&m.asset_manifest_sha256?.toLowerCase()===assetHash.toLowerCase(),
      'KRM_ACCEPTED_RETIREMENT_COMPONENT');
    const baseBytes=fs.readFileSync(boundedPath(m.private_asset_base_package_root,'manifest.json'));
    const baseHash=krm.assets.components?.existing_runtime_release?.manifest_sha256;
    check(baseHash&&krmDigest(baseBytes)===baseHash.toLowerCase()&&
      binding.contract.assets.components?.existing_runtime_release?.manifest_sha256?.toLowerCase()===baseHash.toLowerCase(),
      'KRM_ACCEPTED_RETIREMENT_BASE');
    const retired=acceptedBaselineRetirements({base:JSON.parse(baseBytes),candidate,bundle,manifest:m,
      authorized:(historicalKrm.rollover?.predecessor?.web_overlays||[]).flatMap(o=>o.live_amendment?.removed||[]),
      absent:p=>!fs.existsSync(boundedPath(productionRoot,p))});
    return checkedRetirements(retired);
  }
  const removed=(prior?.web_overlays||[]).flatMap(o=>o.live_amendment?.removed||[]);
  if(!removed.length){
    // Carry sealed retirement through adoption or a verified additive component.
    // Each predecessor is checked against its own sealed contract.
    if(depth>=4||bundle.release?.asset_sha!==binding.contract.assets?.git_sha)return [];
    if(Boolean(bundle.asset_delta)!==Boolean(bundle.asset_component))return [];
    const changedComponent=!sameHash(assetHash,binding.contract.assets.manifest_sha256);
    let inheritedAssets=inheritedBinding?.assetManifest;
    if(changedComponent) {
      const release=validateReleaseData(releaseData);
      check(release.owner_task_id===krm.owner&&sameHash(release.digest,krm.binding?.release_manifest_digest)&&
        equal(release.predecessor,krm.binding?.predecessor)&&release.sources.assets.sha===krm.assets.git_sha,
        'KRM_FINALIZED_RETIREMENT_BINDING');
      const ref=krm.rollover.assets?.previous;
      check(sameHash(m.asset_manifest_sha256,assetHash)&&path.isAbsolute(ref?.path||'')&&sameHash(ref.sha256,binding.contract.assets.manifest_sha256),
        'KRM_FINALIZED_RETIREMENT_COMPONENT');
      const bytes=fs.readFileSync(ref.path);
      check(sameHash(krmDigest(bytes),ref.sha256),'KRM_FINALIZED_RETIREMENT_COMPONENT');
      inheritedAssets=JSON.parse(bytes);
    }
    const predecessorManifest=readBundle(bundle.manifest);
    const inherited=retirementSources(predecessorManifest,productionRoot,binding.contract,depth+1,binding.release,
      prior?.terminal==='APPLIED'?{predecessor:bundle.predecessor,read:readBundle,load:r=>{
        const matches=[bundle.predecessor.journal,...bundle.predecessor.history].filter(x=>x.original_path===r.path&&sameHash(x.sha256,r.sha256));
        check(matches.length>0&&matches.every(x=>x.path===matches[0].path),'KRM_PREDECESSOR_EVIDENCE_NOT_SEALED');
        return readBundle(matches[0]);
      }}:null,inheritedAssets?{...binding,assetManifest:inheritedAssets}:binding);
    if(bundle.asset_delta) {
      const component=bundle.asset_component,contract=binding.contract;
      check(component.candidate.sha256?.toLowerCase()===contract.assets.manifest_sha256?.toLowerCase()&&
        component.previous.sha256?.toLowerCase()===contract.rollover.assets?.previous?.sha256?.toLowerCase(),
        'KRM_FINALIZED_RETIREMENT_COMPONENT');
      const previous=readBundle(component.previous),candidate=readBundle(component.candidate);
      const retired=inherited.filter(r=>previous.assets.some(x=>x.relative_path===r.relative_path))
        .map(r=>({path:r.relative_path,before_sha256:r.sha256}));
      check(JSON.stringify(verifyKrmCompositeAssetExtension(previous,candidate,contract,retired))===JSON.stringify(bundle.asset_delta),
        'KRM_FINALIZED_RETIREMENT_DELTA');
      check(inherited.every(r=>!candidate.assets.some(x=>x.relative_path===r.relative_path)&&
        !bundle.files.some(x=>x.path===r.relative_path)),'KRM_FINALIZED_RETIREMENT_CHANGED');
    }
    if(changedComponent) {
      const previous=inheritedAssets,candidate=retirementAssetManifest(m,krm,inheritedBinding);
      const removed=inherited.filter(r=>previous.assets.some(x=>x.relative_path===r.relative_path))
        .map(r=>({path:r.relative_path,before_sha256:r.sha256}));
      verifyKrmCompositeAssetExtension(previous,candidate,krm,removed);
      check(inherited.every(r=>!candidate.assets.some(x=>x.relative_path.toLowerCase()===r.relative_path.toLowerCase())),
        'KRM_FINALIZED_RETIREMENT_CHANGED');
    }
    check(inherited.every(r=>!m.files.some(x=>x.path.toLowerCase()===r.relative_path.toLowerCase())&&
      !bundle.files.some(x=>x.path.toLowerCase()===r.relative_path.toLowerCase())&&
      !fs.existsSync(boundedPath(productionRoot,r.relative_path))), 'KRM_FINALIZED_RETIREMENT_CHANGED');
    return checkedRetirements(inherited);
  }
  check(bundle.release.asset_sha===binding.contract.assets?.git_sha&&
    bundle.asset_component?.candidate?.sha256?.toLowerCase()===binding.contract.assets?.manifest_sha256?.toLowerCase(),
    'KRM_FINALIZED_RETIREMENT_COMPONENT');
  const p=bundle.predecessor,old=predecessorEvidence(bundle,dir,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
  const effective=effectivePredecessor(bundle,dir,old,predecessorLease(p,dir),binding.contract),previous=readBundle(bundle.asset_component.previous);
  check(new Set(removed.map(r=>r.path)).size===removed.length,'KRM_FINALIZED_RETIREMENT_DUPLICATE');
  return checkedRetirements(removed.map(r=>{
    const row=previous.assets.find(x=>x.relative_path===r.path);
    check(KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.path)&&row&&row.sha256.toLowerCase()===r.predecessor_sha256?.toLowerCase()&&
      effective.chain?.removed.includes(r.path)&&!effective.files.some(x=>x.path===r.path)&&
      !bundle.files.some(x=>x.path===r.path)&&!m.files.some(x=>x.path===r.path)&&!fs.existsSync(boundedPath(productionRoot,r.path)),
      'KRM_FINALIZED_RETIREMENT_CHANGED');
    return row;
  }));
}
export function readKrmPayloadAssetManifest(privateRoot, krm = KRM, {releaseManifest,productionRoot} = {}) {
  const manifest = readKrmAssetManifest(privateRoot,krm), retired = krmRetiredAssetPaths(krm);
  const declared=releaseManifest?verifyKrmRetirementSources(releaseManifest,productionRoot,krm):[];
  const inherited=retired.some(p=>!manifest.assets.some(r=>r.relative_path===p)&&!declared.some(r=>r.relative_path===p))
    ?verifyKrmInheritedRetirementSources(releaseManifest,productionRoot,krm):[];
  check(retired.every(p => manifest.assets.some(row => row.relative_path === p)||[...declared,...inherited].some(row=>row.relative_path===p)), 'KRM_RETIRED_ASSET_UNKNOWN');
  return {...manifest, assets: manifest.assets.filter(row => !retired.includes(row.relative_path)), retired_assets: retired};
}
export function inspectKrmAssetStage(stageRoot,manifest,releaseManifest) {
  const shared=releaseManifest?.candidate_root && path.resolve(stageRoot)===path.resolve(releaseManifest.candidate_root);
  const tracked=shared?new Set(git(stageRoot,'ls-files','-z').split('\0').filter(Boolean)):new Set();
  const source=new Set((releaseManifest?.files||[]).filter(r=>r.source_class==='GIT_SOURCE'&&tracked.has(r.path)).map(r=>r.path));
  return inspectAssets(stageRoot,manifest,{tracked:source});
}

export function verifyKrmAssetSources({privateRoot, basePackageRoot, stageRoot, verifyRemote = true,contract=KRM,releaseManifest,productionRoot,releaseData}) {
  const KRM=contract;
  const a = KRM.assets, retired=releaseManifest?[...verifyKrmRetirementSources(releaseManifest,productionRoot,KRM),
    ...verifyKrmInheritedRetirementSources(releaseManifest,productionRoot,KRM),
    ...verifyKrmFinalizedRetirementSources(releaseManifest,productionRoot,KRM,0,releaseData)]:[];
  check(privateRoot && basePackageRoot && stageRoot, 'KRM_ASSET_ROOTS_REQUIRED');
  for(const root of [privateRoot,basePackageRoot,stageRoot])
    check(!path.resolve(root).split(path.sep).some(x=>x.toLowerCase()==='ghost-island-production'),
      'KRM_PRODUCTION_ASSET_INPUT_FORBIDDEN');
  const remote = 'https://github.com/' + a.repository + '.git';
  check(git(privateRoot,'remote','get-url','origin') === remote &&
    git(privateRoot,'rev-parse','HEAD') === a.git_sha &&
    !git(privateRoot,'status','--porcelain=v1','--untracked-files=all'), 'KRM_PRIVATE_SOURCE_NOT_EXACT_CLEAN');
  if (verifyRemote) {
    check(git(privateRoot,'ls-remote','--exit-code','origin',a.release_ref).split(/\s/)[0] === a.git_sha,
      'KRM_ASSET_RELEASE_REF_CHANGED');
    // Reuse the existing authenticated, no-redirect immutable release verifier.
    const result = spawnSync('python', ['-B', path.join(toolingRoot,'scripts/fetch-web-runtime-private-release.py'),
      '--checkout',toolingRoot,'--release-config','web-runtime-private-release-v1.2.0.json',
      '--lock','web-runtime-asset-package-lock-v1.2.0.json','--manifest','web-runtime-assets-manifest-v1.2.0.json',
      '--verify-release-only'], {encoding:'utf8',windowsHide:true,timeout:90000});
    check(result.status === 0, 'KRM_BASE_REMOTE_VERIFICATION_FAILED');
    const verified = JSON.parse(result.stdout);
    check(verified.private === true && verified.immutable === true &&
      verified.release_id === a.components.existing_runtime_release.release_id &&
      verified.manifest_sha256 === a.components.existing_runtime_release.manifest_sha256 &&
      verified.archive_sha256 === a.components.existing_runtime_release.archive_sha256,
      'KRM_BASE_REMOTE_IDENTITY_CHANGED');
  }
  const manifest = readKrmAssetManifest(privateRoot,KRM);
  const metadataBytes = fs.readFileSync(boundedPath(privateRoot, a.package_metadata_path));
  check(krmDigest(metadataBytes) === a.package_sha256, 'KRM_PACKAGE_METADATA_CHANGED');
  const meta = JSON.parse(metadataBytes);
  check(meta.manifest_sha256 === a.manifest_sha256 && meta.asset_tree_sha256 === a.asset_tree_sha256 &&
    meta.asset_count === a.asset_count && meta.package_version === a.package_version &&
    JSON.stringify(meta.components) === JSON.stringify(a.components), 'KRM_COMPONENT_IDENTITY_CHANGED');
  const baseBytes = fs.readFileSync(boundedPath(basePackageRoot,'manifest.json'));
  check(krmDigest(baseBytes) === a.components.existing_runtime_release.manifest_sha256, 'KRM_BASE_MANIFEST_CHANGED');
  const base = JSON.parse(baseBytes);
  const lock = readJson(path.join(toolingRoot,'docs/project-control/web-runtime-asset-package-lock-v1.2.0.json'));
  check(lock.package_sha256 === a.components.existing_runtime_release.package_sha256 &&
    validatePackage(basePackageRoot, base, validateManifest(base), lock).ok, 'KRM_BASE_PACKAGE_CHANGED');
  const rows = new Map(manifest.assets.map(row => [row.relative_path,row]));
  check(retired.every(row=>!rows.has(row.relative_path)), 'KRM_REMOVAL_REINTRODUCED');
  for (const row of base.assets) check(retired.some(r=>r.relative_path===row.relative_path)||JSON.stringify(rows.get(row.relative_path)) === JSON.stringify(row),
    'KRM_BASE_ASSET_NOT_PRESERVED');
  for (const row of manifest.assets.filter(row => row.source_provenance.kind === 'REFINE_PRIVATE_GIT_PACKAGE' ||
    row.source_provenance.kind === 'APPROVED_KRM_EXACT_BYTES' || row.source_provenance.kind === 'APPROVED_HEIMDALL_PRIVATE_GIT')) {
    const original = fs.readFileSync(boundedPath(privateRoot, row.source_provenance.private_path));
    check(original.length === row.size && krmDigest(original) === row.sha256, 'KRM_OVERLAY_BYTES_CHANGED');
  }
  for(const row of manifest.assets) boundedPath(stageRoot,row.relative_path);
  const staged = inspectKrmAssetStage(stageRoot, manifest,releaseManifest);
  check(staged.ok && staged.required_asset_count === a.asset_count, 'KRM_STAGE_ASSET_MISMATCH');
  return {available:true, valid:true, private:verifyRemote, remote_verified:verifyRemote,
    remote_model:a.remote_model, repository:a.repository, git_sha:a.git_sha,
    release_ref:a.release_ref, release_tag:a.release_tag, package_id:a.package_id,
    package_version:a.package_version, asset_count:a.asset_count,
    package_sha256:a.package_sha256, manifest_sha256:a.manifest_sha256,
    asset_tree_sha256:a.asset_tree_sha256, manifest};
}
