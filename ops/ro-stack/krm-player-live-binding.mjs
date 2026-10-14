// Read-only APPLIED transaction binding for both Native and WEB_ONLY evidence.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bytesHash,same,isWebRelease} from './krm-release-data.mjs';
import {validateCutover} from './krm-v2-authority.mjs';
import {STATE,assertRoot,hash,at,verifyReference} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {manifestDigest} from './web-complete-manifest.mjs';
const need=(ok,code)=>{if(!ok)throw Error('KRM_PLAYER_BINDING_'+code);};
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
export function readAppliedPlayerIdentity(root,tx,leaseId,fence,{testMode=false}={}){
  root=assertRoot(root,testMode);need(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(tx||'')&&typeof leaseId==='string'&&Number.isSafeInteger(fence),'ARGS');
  const dir=path.join(root,'.local/ro-stack/krm-transactions',tx),journal=read(path.join(dir,'journal.json')),
    lease=read(at(root,KRM_LEASE)),pending=read(at(root,KRM_PENDING)),state=read(at(root,STATE));
  need(journal.status==='APPLIED'&&journal.transaction_id===tx&&lease.status==='ACTIVE'&&lease.transaction_id===tx&&
    lease.lease_id===leaseId&&lease.fencing_generation===fence&&lease.owner_task_id===journal.owner_task_id&&
    pending.transaction_id===tx&&pending.lease_id===leaseId&&pending.fencing_generation===fence&&
    pending.owner_task_id===lease.owner_task_id&&state.pending_krm_transaction===tx&&state.fencing_generation===fence&&
    state.production_drift==='OPEN'&&state.deployment_lease==='ACTIVE','OWNER_LEASE_FENCE');
  let release,manifest_sha256=null,bundle_sha256=null;
  if(fs.existsSync(path.join(dir,'web-only-plan.json'))){
    const plan=read(path.join(dir,'web-only-plan.json')),admission=verifyReference(root,{path:path.relative(root,plan.admission.path).replaceAll('\\','/'),sha256:plan.admission.sha256}),
      m=verifyReference(root,{path:path.relative(root,plan.manifest.path).replaceAll('\\','/'),sha256:plan.manifest.sha256});
    need(plan.transaction_id===tx&&plan.owner_task_id===lease.owner_task_id&&same(plan.lease,lease)&&same(journal.lease,lease)&&
      plan.manifest.path===path.join(dir,'manifest.json')&&plan.admission.path===path.join(dir,'admission.json')&&
      admission.eligible===true&&admission.test_mode===false&&admission.transaction_id===tx&&admission.owner_task_id===lease.owner_task_id&&
      plan.manifest.sha256===admission.manifest.sha256&&journal.manifest?.sha256===plan.manifest.sha256&&
      admission.manifest_digest===m.manifest_digest&&lease.manifest_digest===m.manifest_digest&&m.manifest_digest===manifestDigest(m)&&
      m.web_only_governance?.transaction_id===tx&&m.web_only_governance.owner_task_id===lease.owner_task_id,'WEB_PLAN');
    const d=validateCutover(m.release_data);need(isWebRelease(d)&&d.release_id===tx&&d.owner_task_id===lease.owner_task_id&&
      m.web_git_sha===d.sources.web.sha&&m.candidate_native_commit===d.sources.native.sha&&m.asset_git_sha===d.sources.assets.sha,'WEB_RELEASE');
    for(const row of m.files)need(hash(at(root,row.path))===row.sha256.toUpperCase(),'PAYLOAD_CHANGED:'+row.path);
    for(const row of m.removed_files||[])need(!fs.existsSync(at(root,row.path)),'REMOVED_PATH_PRESENT:'+row.path);
    manifest_sha256=plan.manifest.sha256;release={web_sha:d.sources.web.sha,native_sha:d.sources.native.sha,asset_sha:d.sources.assets.sha};
  }else{
    const file=path.join(dir,'bundle/bundle.json'),bundle=read(file);bundle_sha256=hash(file);
    need(journal.lease_id===leaseId&&journal.fencing_generation===fence&&journal.bundle_sha256?.toUpperCase()===bundle_sha256&&
      lease.bundle_sha256?.toUpperCase()===bundle_sha256,'NATIVE_BUNDLE');
    if(bundle.manifest){verifyReference(path.join(dir,'bundle'),bundle.manifest);manifest_sha256=bundle.manifest.sha256;}
    release={web_sha:bundle.release?.web_sha,native_sha:bundle.release?.native_sha,asset_sha:bundle.release?.asset_sha};
  }
  need(Object.values(release).every(x=>/^[a-f0-9]{40}$/.test(x||'')),'RELEASE_IDENTITY');
  return {transaction_id:tx,owner_task_id:lease.owner_task_id,lease_id:leaseId,fence,release,manifest_sha256,bundle_sha256,
    journal_sha256:hash(path.join(dir,'journal.json')),lease_sha256:hash(at(root,KRM_LEASE))};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const a={};for(let i=2;i<process.argv.length;i+=2){need(process.argv[i]?.startsWith('--')&&process.argv[i+1]!==undefined,'ARGS');a[process.argv[i].slice(2)]=process.argv[i+1];}
    const identity=readAppliedPlayerIdentity(a['production-root'],a.transaction,a['lease-id'],Number(a.fence));
    need(path.isAbsolute(a.output||'')&&!path.resolve(a.output).toLowerCase().split(path.sep).includes('ghost-island-production'),'OUTPUT');
    const bytes=Buffer.from(JSON.stringify(identity,null,2)+'\n');fs.writeFileSync(a.output,bytes,{flag:'wx'});
    console.log(JSON.stringify({result:'KRM_PLAYER_IDENTITY_READY',identity:{path:a.output,sha256:bytesHash(bytes)},production_touched:false}));
  }catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
