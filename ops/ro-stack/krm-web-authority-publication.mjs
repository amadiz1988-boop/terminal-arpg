// G8L-171. Uses PR #24's exact pin and isolated-index authority publication.
// No Production writes, lease acquisition, restart, or caller-supplied digest.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertMainWebForward,isMainWebForward} from './krm-web-main-pin.mjs';
import {validateCutover,validateToolingAuthority,TOOL_ROOT,REPOSITORY,AUTHORITY_REF} from './krm-v2-authority.mjs';
import {assertMainPublicationFacts,mainToolingPin,liveInputs,outputDirectory,put,git,remote,
  createAuthorityCommit,assertAuthorityCommit,authorityPushArgs} from './krm-hp60-authority-publication.mjs';
import {readKrmSealInput} from './krm-release-identity.mjs';
import {same,dataHash,bytesHash,isGachaPrivateAddition,privateAdditionProfile} from './krm-release-data.mjs';
import {readWebPrivateAddition} from './krm-web-only-executor.mjs';
import {assertRoot,hash,verifyReference,sameHash} from './krm-executor-contract.mjs';
import {precheckCompositePredecessor} from './krm-rollover-admission.mjs';
import {webRuntimeDeletionClass,webRuntimeReleasePaths,cachedReader,assertGachaPrivateAssetInventory} from './web-runtime-source-policy.mjs';
const need=(ok,code)=>{if(!ok)throw Error('KRM_WEB_PUBLICATION_'+code);};
const reference=file=>({path:file,sha256:hash(file)});
export function buildWebAuthorityProposal(authority,release,facts){
  need(isMainWebForward(release),'EXACT_SCOPE');assertMainWebForward(release);validateCutover(release);
  assertMainPublicationFacts(facts,release.cutover.executor_exact_sha);
  need(release.executor.sha256===facts.fingerprint,'EXECUTOR_CHANGED');
  need(authority?.release_admissions&&authority.release_admissions[release.release_id]===undefined,'ALREADY_NAMED');
  const proposal=structuredClone(authority);
  proposal.release_admissions[release.release_id]={status:'ACTIVE',owner_task_id:release.owner_task_id,
    manifest_digest:release.digest,product_version:release.cutover.product_version,tooling_pin:mainToolingPin(facts)};
  validateToolingAuthority(release,proposal,facts);
  const restored=structuredClone(proposal);delete restored.release_admissions[release.release_id];
  need(same(restored,authority),'LEGACY_AUTHORITY_CHANGED');return proposal;
}
// Complete derivation from the authenticated predecessor and Git materialized bytes.
export function assertWebPublicationBytes(d,baseline,source,privateAssets=null){
  validateCutover(d);assertMainWebForward(d);
  const old=new Map(baseline.map(r=>[r.path,r])),next=new Map(old),changes=[];
  const read=cachedReader(source.read);
  const shipped=new Set(webRuntimeReleasePaths(source.paths,read));
  if(isGachaPrivateAddition(d)){
    need(privateAssets?.proof?.remote_verified===true,'PRIVATE_REMOTE_REQUIRED');
    for(const pin of privateAdditionProfile(d).rows){
      const bytes=privateAssets.payload.get(pin.path);
      need(!old.has(pin.path)&&bytes&&bytes.length===pin.size&&bytesHash(bytes)===pin.sha256,'PRIVATE_ASSET_BYTES');
      changes.push({path:pin.path,operation:'ADD',before_sha256:null,after_sha256:pin.sha256});next.set(pin.path,{...pin});
    }
  }
  assertGachaPrivateAssetInventory([...shipped],read,[...next.values()]);
  for(const p of shipped){
    const bytes=read(p),h=bytesHash(bytes),before=old.get(p);
    if(before&&before.sha256.toUpperCase()===h){need(before.size===bytes.length,'SIZE');continue;}
    need(!before||before.source_class==='GIT_SOURCE','PRIVATE_ASSET_CHANGED');
    changes.push({path:p,operation:before?'REPLACE':'ADD',before_sha256:before?.sha256.toUpperCase()??null,after_sha256:h});
    next.set(p,{path:p,sha256:h,size:bytes.length,source_class:'GIT_SOURCE'});
  }
  for(const r of baseline)if(r.source_class==='GIT_SOURCE'&&webRuntimeDeletionClass(r.path)&&!shipped.has(r.path)){
    changes.push({path:r.path,operation:'DELETE',before_sha256:r.sha256.toUpperCase(),after_sha256:null});next.delete(r.path);
  }
  need(same([...changes].sort((a,b)=>a.path.localeCompare(b.path)),d.changes),'SOURCE_CHANGES');
  need(same([...next.values()].map(r=>({path:r.path,sha256:r.sha256.toUpperCase(),size:r.size,source_class:r.source_class}))
    .sort((a,b)=>a.path.localeCompare(b.path)),[...d.inventory].sort((a,b)=>a.path.localeCompare(b.path))),'COMPLETE_INVENTORY');
  need(dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))===d.cutover.rollback.preimages_sha256,'ROLLBACK_PREIMAGES');
}
function sourceTree(root,d){
  need(path.isAbsolute(root||''),'SOURCE_ROOT');
  const text=a=>git(root,a).toString('utf8').trim(),s=d.sources.web;
  need(text(['remote','get-url','origin'])===REPOSITORY&&text(['rev-parse','HEAD'])===s.sha&&
    text(['status','--porcelain=v1','--untracked-files=all'])===''&&remote(root,s.ref)===s.sha,'SOURCE_EXACT_PIN');
  const paths=text(['ls-tree','-r','--name-only',s.sha]).split(/\r?\n/);
  return {paths,read:p=>git(root,['cat-file','--filters',s.sha+':'+p])};
}
// The composite verifier authenticates Product and Control separately. Never
// infer admission from a FINALIZED product fence or a caller's claimed next fence.
export function assertWebPublicationPredecessor(d,proof){
  assertMainWebForward(d);
  const p=d.predecessor.product,t=d.predecessor.transaction;
  need(proof.pass===true&&proof.krm_base===p.deploy_id&&proof.product_fence===p.fence&&
    proof.current_fence===t.fence&&proof.next_fence===t.fence+1&&
    typeof proof.lease_id==='string'&&proof.lease_id===proof.authority?.base_spec?.lease_id,'PREDECESSOR_LEASE_FENCE');
  need(t.status==='FAILED_CLOSED'?
    proof.failed_closure?.transaction_id===t.transaction_id&&sameHash(proof.failed_closure.terminal_receipt?.sha256,t.receipt_sha256):
    !proof.failed_closure,'PREDECESSOR_CONTROL');
  return proof.next_fence;
}
function releaseInputs(args){
  const d=readKrmSealInput(args.release,args['release-sha256']);
  need(isMainWebForward(d)&&args.owner===d.owner_task_id&&args.transaction===d.release_id,'EXACT_SCOPE');
  validateCutover(d);assertMainWebForward(d);
  const root=assertRoot(args['production-root'],false),proof=precheckCompositePredecessor(root,[],{details:true,releaseData:d});
  assertWebPublicationPredecessor(d,proof);
  const oldManifest=verifyReference(path.dirname(path.join(root,proof.authority.base_bundle_ref.path)),proof.authority.base_bundle.manifest);
  let privateAssets=null;
  if(isGachaPrivateAddition(d))privateAssets=readWebPrivateAddition({privateReadContract:args['private-read-contract']},
    {release_data:d,private_asset_source_root:args['private-root']});
  else need(d.private_assets.manifest_sha256===oldManifest.asset_manifest_sha256&&
    d.private_assets.package_sha256===oldManifest.asset_package_sha256,'PRIVATE_IDENTITY_CHANGED');
  const baseline=proof.authority.chain.files.map(r=>({path:r.path,sha256:r.sha256,size:fs.statSync(path.join(root,r.path)).size,source_class:r.source_class}));
  assertWebPublicationBytes(d,baseline,sourceTree(args['source-root'],d),privateAssets);
  return {release:d,root,releaseRef:reference(args.release),baseline_sha256:dataHash(proof.authority)};
}
export function parseWebPublicationArgs(argv){
  const [action,...rest]=argv,args={action};
  need(['pin','prepare','publish'].includes(action),'ACTION');
  const allowed=['owner','transaction','tooling-sha','authority-parent','output','production-root','source-root',
    'release','release-sha256','publication-plan','publication-plan-sha256','private-root','private-read-contract','execute'];
  for(let i=0;i<rest.length;i+=2){const k=rest[i]?.slice(2);
    need(rest[i]?.startsWith('--')&&allowed.includes(k)&&typeof rest[i+1]==='string'&&!(k in args),'ARGUMENT');args[k]=rest[i+1];}
  need(action==='publish'?args.execute==='true':args.execute===undefined,'EXPLICIT_PUBLICATION');return args;
}
export function webAuthorityAction(args){
  const live=liveInputs(args);
  if(args.action==='pin')return {result:'KRM_WEB_MAIN_PIN_READY',pin:put(outputDirectory(args.output),'tooling-pin.json',mainToolingPin(live.facts)),
    authority_parent:args['authority-parent'],production_touched:false,admission_published:false};
  if(args.action==='prepare'){
    const opened=releaseInputs(args),proposal=buildWebAuthorityProposal(live.authority,opened.release,live.facts),dir=outputDirectory(args.output);
    const proposed=put(dir,'authority-proposal.json',proposal),child=createAuthorityCommit({root:TOOL_ROOT,parent:args['authority-parent'],proposal,output:dir,
      messageText:'G8L-171: 登記 WEB_ONLY main exact pin 與真實 digest'});
    const plan={schema_version:'krm-web-authority-publication-v1',transaction:args.transaction,owner:args.owner,
      authority_parent:args['authority-parent'],authority_before_sha256:live.authorityHash,authority_child:child,tooling:mainToolingPin(live.facts),
      production_root:opened.root,source_root:args['source-root'],release:opened.releaseRef,baseline_sha256:opened.baseline_sha256,
      ...(isGachaPrivateAddition(opened.release)?{private_root:args['private-root'],private_read_contract:args['private-read-contract']}:{}),
      proposal:proposed,release_digest:opened.release.digest,publication_argv:authorityPushArgs(child)};
    return {result:'KRM_WEB_AUTHORITY_DRAFT_READY',plan:put(dir,'publication-plan.json',plan),release_digest:plan.release_digest,
      production_touched:false,admission_published:false};
  }
  need(args.action==='publish'&&args.execute==='true','EXPLICIT_PUBLICATION');
  const plan=readKrmSealInput(args['publication-plan'],args['publication-plan-sha256']);
  need(plan.schema_version==='krm-web-authority-publication-v1'&&plan.transaction===args.transaction&&plan.owner===args.owner&&
    plan.authority_parent===args['authority-parent']&&plan.authority_before_sha256===live.authorityHash&&
    same(plan.tooling,mainToolingPin(live.facts))&&same(plan.publication_argv,authorityPushArgs(plan.authority_child)),'PLAN_CHANGED');
  const opened=releaseInputs({...args,'production-root':plan.production_root,'source-root':plan.source_root,
    release:plan.release.path,'release-sha256':plan.release.sha256,'private-root':plan.private_root,'private-read-contract':plan.private_read_contract});
  const proposal=readKrmSealInput(plan.proposal.path,plan.proposal.sha256);
  need(opened.release.digest===plan.release_digest&&opened.baseline_sha256===plan.baseline_sha256&&
    same(proposal,buildWebAuthorityProposal(live.authority,opened.release,live.facts)),'PLAN_INPUTS_CHANGED');
  assertAuthorityCommit({root:TOOL_ROOT,parent:plan.authority_parent,child:plan.authority_child,proposal});
  need(remote(TOOL_ROOT,'refs/heads/main')===plan.tooling.tooling_sha&&remote(TOOL_ROOT,AUTHORITY_REF)===plan.authority_parent,'PUBLICATION_BASE_CHANGED');
  git(TOOL_ROOT,authorityPushArgs(plan.authority_child));need(remote(TOOL_ROOT,AUTHORITY_REF)===plan.authority_child,'PUBLICATION_READBACK');
  return {result:'KRM_WEB_AUTHORITY_PUBLISHED',authority_sha:plan.authority_child,tooling_sha:plan.tooling.tooling_sha,
    release_digest:plan.release_digest,production_touched:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(JSON.stringify(webAuthorityAction(parseWebPublicationArgs(process.argv.slice(2)))));}
  catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
