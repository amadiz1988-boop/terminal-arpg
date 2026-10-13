// Exact named admission publication. No lease/state/lifecycle mutation API.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {HP60_SUCCESSOR as S,MAIN_TOOLING_REF,assertHp60Release} from './krm-hp60-successor.mjs';
import {sealReleaseData,dataHash,bytesHash,same,fixedExecutorIdentity,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from './krm-release-data.mjs';
import {AUTHORITY_REF,AUTHORITY_PATH,REPOSITORY,TOOL_ROOT,validateToolingAuthority,assertBundleRelease} from './krm-v2-authority.mjs';
import {verifyBundle} from './krm-release-bundle.mjs';
import {STATE,assertRoot,hash,read,verifyReference,stagesFor,adoptsStage,sameHash} from './krm-executor-contract.mjs';
import {readKrmSealInput,loadKrmSealBinding} from './krm-release-identity.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {verifyAppliedForwardPredecessor} from './krm-rollover-admission.mjs';
import {produceHp60Inputs} from './krm-hp60-producer.mjs';
import {headPublished} from './krm-tooling-continuation.mjs';
const need=(ok,code)=>{if(!ok)throw Error('KRM_HP60_PUBLICATION_'+code);};
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(v);
const json=v=>JSON.stringify(v,null,2)+'\n';
const reference=file=>({path:file,sha256:hash(file)});
export function git(root,args,{env={},input}={}){
  const r=spawnSync('git',['-C',root,...args],{env:{...process.env,...env},input,windowsHide:true,timeout:30000,maxBuffer:16*2**20});
  need(r.status===0,'GIT_FAILED:'+args[0]+':'+(r.stderr||'').toString().slice(0,800));
  return r.stdout;
}
const gitText=(root,args,opts)=>git(root,args,opts).toString('utf8').trim();
export function remote(root,ref){
  const rows=gitText(root,['ls-remote','--exit-code','origin',ref]).split(/\r?\n/);
  need(rows.length===1&&rows[0].split(/\s+/)[1]===ref,'REF_AMBIGUOUS');
  const sha=rows[0].split(/\s+/)[0];need(hex(sha,40),'REF_SHA');return sha;
}
export function outputDirectory(dir){
  need(path.isAbsolute(dir||'')&&fs.existsSync(dir)&&fs.statSync(dir).isDirectory()&&
    fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase()&&
    !path.resolve(dir).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_OUTPUT');
  return path.resolve(dir);
}
export function put(dir,name,value){
  const file=path.join(dir,name);fs.writeFileSync(file,json(value),{flag:'wx'});return reference(file);
}
export function assertMainPublicationFacts(facts,sha){
  need(hex(sha,40)&&facts.repository===REPOSITORY&&facts.clean===true&&
    facts.head===sha&&(facts.remote_tooling_sha===sha||facts.head_published===true)&&hex(facts.fingerprint,64),'MAIN_EXACT_PIN');
}
export function liveInputs(args){
  // Reject ambient Git redirection; our private index is confined to one call.
  for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])
    need(!process.env[key],'GIT_ENV:'+key);
  const facts={repository:gitText(TOOL_ROOT,['remote','get-url','origin']),head:gitText(TOOL_ROOT,['rev-parse','HEAD']),
    remote_tooling_sha:remote(TOOL_ROOT,MAIN_TOOLING_REF),clean:gitText(TOOL_ROOT,['status','--porcelain=v1','--untracked-files=all'])==='',
    fingerprint:fixedExecutorIdentity(TOOL_ROOT).sha256};
  facts.head_published=headPublished(TOOL_ROOT,facts.head,facts.remote_tooling_sha);
  assertMainPublicationFacts(facts,args['tooling-sha']);
  need(hex(args['authority-parent'],40)&&remote(TOOL_ROOT,AUTHORITY_REF)===args['authority-parent'],'AUTHORITY_PARENT_CHANGED');
  const bytes=git(TOOL_ROOT,['show',args['authority-parent']+':'+AUTHORITY_PATH]),authority=JSON.parse(bytes);
  need(authority.schema_version==='canonical-deployment-authority-v2'&&authority.status==='ACTIVE'&&
    authority.repository===REPOSITORY&&authority.executor_schema===EXECUTOR_SCHEMA&&
    authority.release_manifest_schema===RELEASE_SCHEMA&&authority.release_admissions&&
    typeof authority.release_admissions==='object'&&!Array.isArray(authority.release_admissions),'AUTHORITY_SCHEMA');
  return {facts,authority,authorityHash:bytesHash(bytes)};
}
export function mainToolingPin(facts){
  assertMainPublicationFacts(facts,facts.head);
  return {schema_version:'krm-exact-tooling-pin-v1',tooling_ref:MAIN_TOOLING_REF,
    tooling_sha:facts.head,executor_fingerprint:facts.fingerprint};
}
export function rebindHp60Inputs(inputs,facts,output){
  const binding=loadKrmSealBinding(inputs),dir=outputDirectory(output);
  assertHp60Release(binding.release);assertMainPublicationFacts(facts,facts.head);
  const release=sealReleaseData({...binding.release,executor:{...binding.release.executor,sha256:facts.fingerprint},
    cutover:{...binding.release.cutover,executor_exact_sha:facts.head}});
  const contract=structuredClone(binding.contract);contract.binding.release_manifest_digest=release.digest;
  const releaseRef=put(dir,'bound-producer-release.json',release),contractRef=put(dir,'bound-producer-contract.json',contract);
  const next={...binding.inputs,releaseFile:releaseRef.path,releaseSha256:releaseRef.sha256,
    contractFile:contractRef.path,contractSha256:contractRef.sha256};
  loadKrmSealBinding(next); // Revalidate all unchanged build, inventory and predecessor gates.
  return {inputs:put(dir,'bound-inputs.json',next),release_manifest_digest:release.digest};
}
export function buildHp60AuthorityProposal(authority,release,facts){
  assertHp60Release(release);assertMainPublicationFacts(facts,release.cutover.executor_exact_sha);
  need(authority?.release_admissions&&authority.release_admissions[S.transaction]===undefined,'ALREADY_NAMED');
  const proposal=structuredClone(authority);
  proposal.release_admissions[S.transaction]={status:'ACTIVE',owner_task_id:S.owner,manifest_digest:release.digest,
    product_version:release.cutover.product_version,tooling_pin:mainToolingPin(facts)};
  if(release.database.old_code_compatible===false)Object.assign(proposal.release_admissions[S.transaction],{
    post_start_recovery_accepted:true,post_start_recovery:structuredClone(release.database.post_start_recovery)});
  // Run the consumer, including cutover, rollback and exact-digest checks.
  validateToolingAuthority(release,proposal,facts);
  const restored=structuredClone(proposal);delete restored.release_admissions[S.transaction];
  need(same(restored,authority),'LEGACY_AUTHORITY_CHANGED');
  return proposal;
}
export function deriveHp60Cutover(opened,bundleHash){
  need(hex(bundleHash,64),'BUNDLE_HASH');bundleHash=bundleHash.toUpperCase();
  const b=opened.bundle,producer=opened.binding?.release;
  need(producer&&opened.binding.contract.tooling_ref===MAIN_TOOLING_REF,'BOUND_PRODUCER_REQUIRED');
  assertHp60Release(producer);
  const release=sealReleaseData({...producer,cutover:{schema_version:'krm-canonical-cutover-v2',product_version:S.transaction,
    executor_exact_sha:b.tooling?.git_sha,sql_identity:dataHash(b.sql),config_identity:dataHash(b.config||[]),
    web_overlay_chain:(b.predecessor?.web_overlays||[]).map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256})),
    mutation_scope:[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),
    rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:dataHash(b.rollback),automatic_destructive_sql:false},
    bundle_sha256:bundleHash}});
  assertBundleRelease(release,b,bundleHash,opened.manifest,opened.bundleRoot,opened.binding);
  return release;
}
function sealedInputs(args){
  const root=assertRoot(args['production-root'],false),file=args.bundle,sha=args['bundle-sha256'];
  need(path.isAbsolute(file||'')&&hex(sha,64)&&!path.resolve(file).toLowerCase().split(path.sep).includes('ghost-island-production'),'SOURCE_BUNDLE_REQUIRED');
  const opened=verifyBundle(file,sha,root,false,undefined,{forceFull:true}),release=deriveHp60Cutover(opened,sha);
  const spec=opened.binding.contract.rollover.predecessor,tx=path.join(root,'.local/ro-stack/krm-transactions',S.predecessor);
  need(sameHash(hash(path.join(root,STATE)),opened.bundle.baseline_sha256)&&
    sameHash(hash(path.join(tx,'journal.json')),spec.journal_sha256)&&
    sameHash(hash(path.join(tx,'bundle/bundle.json')),spec.bundle_sha256),'LIVE_PREDECESSOR_CHANGED');
  verifyAppliedForwardPredecessor({release,spec,bundle:read(path.join(tx,'bundle/bundle.json')),
    journal:read(path.join(tx,'journal.json')),lease:read(path.join(root,KRM_LEASE)),pending:read(path.join(root,KRM_PENDING)),
    state:read(path.join(root,STATE)),load:ref=>verifyReference(root,ref)});
  return {release,bundle:reference(file),root};
}
// Same isolated-index commit-tree mechanism as the existing named publisher.
export function createAuthorityCommit({root,parent,proposal,output,messageText='G8L-166: 登記 HP60 successor 的 main exact pin 與真實 digest'}){
  need(hex(parent,40),'PARENT_SHA');const dir=outputDirectory(output),index=path.join(dir,'authority.index');
  need(!fs.existsSync(index),'INDEX_EXISTS');
  const env={GIT_INDEX_FILE:index},body=Buffer.from(json(proposal));
  git(root,['read-tree',parent],{env});
  const blob=gitText(root,['hash-object','-w','--stdin'],{input:body});
  git(root,['update-index','--add','--cacheinfo','100644',blob,AUTHORITY_PATH],{env});
  const tree=gitText(root,['write-tree'],{env}),message=path.join(dir,'authority-commit.txt');
  fs.writeFileSync(message,messageText+'\n',{flag:'wx'});
  const child=gitText(root,['-c','i18n.commitEncoding=utf-8','commit-tree',tree,'-p',parent,'-F',message]);
  assertAuthorityCommit({root,parent,child,proposal});return child;
}
export function assertAuthorityCommit({root,parent,child,proposal}){
  need(hex(parent,40)&&hex(child,40)&&gitText(root,['rev-parse',child+'^@'])===parent,'COMMIT_PARENT');
  need(gitText(root,['diff','--name-only',parent,child])===AUTHORITY_PATH,'COMMIT_SCOPE');
  need(bytesHash(git(root,['show',child+':'+AUTHORITY_PATH]))===bytesHash(Buffer.from(json(proposal))),'COMMIT_BYTES');
}
export const authorityPushArgs=child=>{need(hex(child,40),'CHILD_SHA');return ['push','--atomic','origin',child+':'+AUTHORITY_REF];};
export async function hp60AuthorityAction(args){
  need(['hp60-authority-produce','hp60-authority-pin','hp60-authority-bind','hp60-authority-prepare','hp60-authority-publish'].includes(args.action),'ACTION');
  need(args.owner===S.owner&&args.transaction===S.transaction&&args['test-mode']!=='true','EXACT_SCOPE');
  if(args.action==='hp60-authority-publish')need(args.execute==='true','EXPLICIT_PUBLICATION_REQUIRED');
  else need(args.execute!=='true','PREPARE_READ_ONLY');
  const live=liveInputs(args);
  if(args.action==='hp60-authority-produce')return produceHp60Inputs(args,live.facts);
  if(args.action==='hp60-authority-pin')return {result:'KRM_HP60_MAIN_PIN_READY',
    pin:put(outputDirectory(args.output),'tooling-pin.json',mainToolingPin(live.facts)),
    authority_parent:args['authority-parent'],production_touched:false,admission_published:false,lease_acquired:false};
  if(args.action==='hp60-authority-bind')return {result:'KRM_HP60_MAIN_BINDING_READY',
    ...rebindHp60Inputs(readKrmSealInput(args.inputs,args['inputs-sha256']),live.facts,args.output),
    production_touched:false,admission_published:false,lease_acquired:false};
  if(args.action==='hp60-authority-prepare'){
    const opened=sealedInputs(args),proposal=buildHp60AuthorityProposal(live.authority,opened.release,live.facts),dir=outputDirectory(args.output);
    const cutover=put(dir,'cutover-release.json',opened.release),proposed=put(dir,'authority-proposal.json',proposal);
    const child=createAuthorityCommit({root:TOOL_ROOT,parent:args['authority-parent'],proposal,output:dir});
    const plan={schema_version:'krm-hp60-authority-publication-v1',transaction:S.transaction,owner:S.owner,
      authority_parent:args['authority-parent'],authority_before_sha256:live.authorityHash,authority_child:child,
      tooling:mainToolingPin(live.facts),production_root:opened.root,bundle:opened.bundle,cutover,proposal:proposed,
      release_digest:opened.release.digest,publication_argv:authorityPushArgs(child)};
    return {result:'KRM_HP60_AUTHORITY_DRAFT_READY',plan:put(dir,'publication-plan.json',plan),
      release_digest:opened.release.digest,cutover,production_touched:false,admission_published:false,lease_acquired:false};
  }
  const plan=readKrmSealInput(args['publication-plan'],args['publication-plan-sha256']);
  need(plan.schema_version==='krm-hp60-authority-publication-v1'&&plan.transaction===S.transaction&&plan.owner===S.owner&&
    plan.authority_parent===args['authority-parent']&&plan.authority_before_sha256===live.authorityHash&&
    same(plan.tooling,mainToolingPin(live.facts))&&same(plan.publication_argv,authorityPushArgs(plan.authority_child)),'PLAN_CHANGED');
  const opened=sealedInputs({...args,'production-root':plan.production_root,bundle:plan.bundle.path,'bundle-sha256':plan.bundle.sha256});
  const cutover=readKrmSealInput(plan.cutover.path,plan.cutover.sha256),proposal=readKrmSealInput(plan.proposal.path,plan.proposal.sha256);
  need(same(cutover,opened.release)&&cutover.digest===plan.release_digest&&
    same(proposal,buildHp60AuthorityProposal(live.authority,opened.release,live.facts)),'PLAN_INPUTS_CHANGED');
  assertAuthorityCommit({root:TOOL_ROOT,parent:plan.authority_parent,child:plan.authority_child,proposal});
  // Recheck the two published refs immediately before a normal fast-forward push.
  need(remote(TOOL_ROOT,MAIN_TOOLING_REF)===plan.tooling.tooling_sha&&
    remote(TOOL_ROOT,AUTHORITY_REF)===plan.authority_parent,'PUBLICATION_BASE_CHANGED');
  git(TOOL_ROOT,authorityPushArgs(plan.authority_child));
  need(remote(TOOL_ROOT,AUTHORITY_REF)===plan.authority_child,'PUBLICATION_READBACK');
  return {result:'KRM_HP60_AUTHORITY_PUBLISHED',authority_sha:plan.authority_child,tooling_sha:plan.tooling.tooling_sha,
    release_digest:cutover.digest,cutover:plan.cutover,production_touched:false,lease_acquired:false};
}
