// Versioned, declarative data contract. No lease, process, network or mutation API.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {webRuntimeSourceClass} from './web-runtime-source-policy.mjs';
export const EXECUTOR_SCHEMA='krm-fixed-executor-v2';
export const RELEASE_SCHEMA='krm-release-data-v2';
export const STATE_SCHEMA='krm-product-transaction-state-v2';
export const V2_MODE='KRM_DECLARATIVE_WEB_V2';
export const PHASES=Object.freeze(['admission','seal','apply','health','acceptance','finalize']);
const fail=(ok,code)=>{if(!ok)throw Error('V2_'+code);};
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
const id=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(s);
const ownerId=s=>typeof s==='string'&&s.trim()===s&&/^[\p{L}\p{N} _|｜.-]{1,120}$/u.test(s)&&s.length>0;
export const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?
  '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
export const dataHash=v=>createHash('sha256').update(canonical(v)).digest('hex').toUpperCase();
export const bytesHash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
export const same=(a,b)=>canonical(a)===canonical(b);
const keys=(o,allowed)=>fail(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k)),'UNKNOWN_FIELD');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
export function safePath(p){
  fail(typeof p==='string'&&p.length>0&&!/[\\:\x00-\x1f<>"|?*]/.test(p)&&!path.isAbsolute(p)&&
    p.split('/').every(x=>x&&x!=='.'&&x!=='..'&&!/[. ]$/.test(x)&&! /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)),'PATH_INVALID');
  return p;
}
function unique(rows){fail(Array.isArray(rows)&&new Set(rows.map(r=>safePath(r.path).toLowerCase())).size===rows.length,'INVENTORY_COLLISION');}
function source(s){
  keys(s,['repository','ref','sha']);fail(typeof s.repository==='string'&&/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/.test(s.repository)&&
    /^refs\/(heads|tags)\/[A-Za-z0-9_./-]+$/.test(s.ref||'')&&hex(s.sha,40),'SOURCE_IDENTITY');
}

// A separate exact additive private batch. WEB_ONLY still forbids asset changes.
export const WEB_PRIVATE_ADD='WEB_PRIVATE_ADD';
export const isWebRelease=d=>d?.kind==='WEB_ONLY'||d?.kind===WEB_PRIVATE_ADD;
export const isPrivateAddition=d=>d?.kind===WEB_PRIVATE_ADD;
export const G121_PRIVATE=Object.freeze({"read_contract":"10B63CF91A9D885653688822BCB70251A084829DC66767B158D8B0929089BAC7","sha":"14df0b4fefc293f721fde01ddc582594357f2e7e","parent":"1c69bd18783f377eba0f5d215179d08c823cf96c","repository":"https://github.com/amadiz1988-boop/ghost-island-assets.git","ref":"refs/heads/codex/g121-world-tree-assets-20261009","manifest":"2362BEE58A5744E5B39B6813CF5B58AB4E5177034DEEAA28F9E8BD1C31135B87","package":"7AF15417602D4B089E58743C5D146CC0B7A8DF7252AB7C5E3B6FDC9A38C49B65","tag":"g121-world-tree-five-tracks-20261009","tree":"141f537bd081bafa11ad0fe596defa48c69ecbbe4ad61a7d69ac23e2fb00a312","count":6796,"rows":[{"path":"public/ro/client/bgm/g121-ai-wo-komete-hanataba-wo.mp3","sha256":"7B5DF014E1DD9273456AEA6F63C4AAFABD440A55CD49947EF060CD515B7060E2","size":12007725},{"path":"public/ro/client/bgm/g121-beautiful.mp3","sha256":"C523F02F897952981287BD792DC786549C1382425B96593DD366D27D3F859C74","size":12195885},{"path":"public/ro/client/bgm/g121-hioriyitai.mp3","sha256":"5A69B0841D5A91FD767A24888C397526D17F21E13C88277125CAAFC485B14AA4","size":13845165},{"path":"public/ro/client/bgm/g121-homura.mp3","sha256":"3F7E1D896C9D382E3BFF2156AC8699BD54FC3945374C850F67FC948466B3F73E","size":17741805},{"path":"public/ro/client/bgm/g121-let-it-out.mp3","sha256":"168C6C4BDDA6E8E5A1367E0FFAF12082F200178CF135AE08C485406C5B14580E","size":10429485}]});
export function privateAdditionRow(d,p){return isPrivateAddition(d)?G121_PRIVATE.rows.find(r=>r.path===p):undefined;}
export function validatePrivateAddition(d){
 const a=G121_PRIVATE,p=d.predecessor.product;
 fail(d.sources.assets.repository===a.repository&&d.sources.assets.ref===a.ref&&d.sources.assets.sha===a.sha&&p.asset_sha===a.parent&&
   d.private_assets.manifest_sha256.toUpperCase()===a.manifest&&d.private_assets.package_sha256.toUpperCase()===a.package,'PRIVATE_ADD_IDENTITY');
 fail(d.changes.length===6&&d.changes.filter(r=>r.path==='ops/ro-stack/dashboard/app.js'&&r.operation==='REPLACE').length===1,'PRIVATE_ADD_SCOPE');
 for(const pin of a.rows){const r=d.changes.find(r=>r.path===pin.path),i=d.inventory.find(r=>r.path===pin.path);
   fail(r?.operation==='ADD'&&r.before_sha256===null&&r.after_sha256===pin.sha256&&i?.source_class==='PRIVATE_ASSET_RELEASE'&&
     i.size===pin.size&&i.sha256===pin.sha256,'PRIVATE_ADD_ROW');}
 return a;
}
export function validatePrivateAdditionPackage(d,manifestBytes,packageBytes){
 const a=validatePrivateAddition(d);
 fail(bytesHash(manifestBytes)===a.manifest&&bytesHash(packageBytes)===a.package,'PRIVATE_ADD_PACKAGE_BYTES');
 const m=JSON.parse(manifestBytes),p=JSON.parse(packageBytes);
 fail(m.asset_count===a.count&&m.assets.length===a.count&&m.expected_package_tree_sha256===a.tree&&
   p.asset_count===a.count&&p.manifest_sha256.toUpperCase()===a.manifest&&p.asset_tree_sha256===a.tree,'PRIVATE_ADD_PACKAGE');
 for(const pin of a.rows){const r=m.assets.find(r=>r.relative_path===pin.path);
   fail(r&&r.sha256.toUpperCase()===pin.sha256&&r.size===pin.size&&r.source_class==='PRIVATE_PACKAGE_REQUIRED'&&
     r.source_provenance?.kind==='USER_PROVIDED_AUDIO','PRIVATE_ADD_PROVENANCE');}
 return m;
}

export function sealReleaseData(body){const d=structuredClone(body);delete d.digest;return {...d,digest:dataHash(d)};}
export function validateReleaseData(d){
  keys(d,['schema_version','release_id','owner_task_id','kind','executor','sources','predecessor','inventory','changes','private_assets','database','acceptance','cutover','digest']);
  const {digest,...body}=d;fail(d.schema_version===RELEASE_SCHEMA&&hex(digest,64)&&digest===dataHash(body),'MANIFEST_DIGEST');
  fail(id(d.release_id)&&ownerId(d.owner_task_id)&&['WEB_ONLY',WEB_PRIVATE_ADD,'NATIVE_SUCCESSOR'].includes(d.kind),'RELEASE_IDENTITY');
  keys(d.executor,['schema_version','sha256','adapter']);
  fail(d.executor.schema_version===EXECUTOR_SCHEMA&&hex(d.executor.sha256,64)&&
    d.executor.adapter===(isWebRelease(d)?'canonical-dashboard':'canonical-krm-native'),'EXECUTOR_IDENTITY');
  keys(d.sources,['web','native','assets']);for(const k of ['web','native','assets'])source(d.sources[k]);
  keys(d.predecessor,['product','transaction']);const p=d.predecessor.product,t=d.predecessor.transaction;
  keys(p,['deploy_id','fence','receipt_sha256','inventory_sha256','native_sha','asset_sha']);
  keys(t,['transaction_id','fence','revision','status','receipt_sha256']);
  fail(id(p.deploy_id)&&integer(p.fence)&&hex(p.receipt_sha256,64)&&hex(p.inventory_sha256,64)&&
    hex(p.native_sha,40)&&hex(p.asset_sha,40)&&id(t.transaction_id)&&integer(t.fence)&&integer(t.revision)&&
    t.fence>=p.fence&&Number.isSafeInteger(t.fence+1)&&['FINALIZED','FAILED_CLOSED','ABORTED','APPLIED'].includes(t.status)&&hex(t.receipt_sha256,64),'PREDECESSOR_INVALID');
  // APPLIED receipt_sha256 names the immutable journal snapshot, never a final receipt.
  if(t.status==='APPLIED')fail(d.kind==='NATIVE_SUCCESSOR'&&t.transaction_id!==p.deploy_id&&t.fence>p.fence,'APPLIED_PREDECESSOR_INVALID');
  unique(d.inventory);fail(d.inventory.length>0,'COMPLETE_INVENTORY_REQUIRED');
  for(const r of d.inventory){keys(r,['path','sha256','size','source_class']);fail(hex(r.sha256,64)&&integer(r.size)&&
    ['GIT_SOURCE','PRIVATE_ASSET_RELEASE','NATIVE_BINARY'].includes(r.source_class),'FILE_IDENTITY');}
  unique(d.changes);
  for(const r of d.changes){
    keys(r,['path','operation','before_sha256','after_sha256']);fail(['ADD','REPLACE','DELETE'].includes(r.operation),'OPERATION');
    fail(r.operation==='ADD'?r.before_sha256===null:hex(r.before_sha256,64),'PREIMAGE_REQUIRED');
    fail(r.operation==='DELETE'?r.after_sha256===null:hex(r.after_sha256,64),'POSTIMAGE_REQUIRED');
    const row=d.inventory.find(x=>x.path===r.path);
    fail(r.operation==='DELETE'?!row:row&&row.sha256===r.after_sha256,'INVENTORY_DELTA_MISMATCH');
    if(isWebRelease(d))fail((webRuntimeSourceClass(r.path)&&(!row||row.source_class==='GIT_SOURCE'))||
      (isPrivateAddition(d)&&privateAdditionRow(d,r.path)&&r.operation==='ADD'&&row?.source_class==='PRIVATE_ASSET_RELEASE'),'WEB_ONLY_BOUNDARY');
  }
  keys(d.private_assets,['manifest_sha256','package_sha256','required_paths']);
  fail(hex(d.private_assets.manifest_sha256,64)&&hex(d.private_assets.package_sha256,64)&&Array.isArray(d.private_assets.required_paths)&&
    new Set(d.private_assets.required_paths).size===d.private_assets.required_paths.length&&
    d.private_assets.required_paths.length===d.inventory.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').length&&
    d.private_assets.required_paths.every(p=>d.inventory.some(r=>r.path===p&&r.source_class==='PRIVATE_ASSET_RELEASE')),'PRIVATE_ASSET_INCOMPLETE');
  keys(d.database,['policy','schema_before','schema_after','old_code_compatible','automatic_destructive_rollback','post_start_recovery']);
  const retainedHub=d.kind==='NATIVE_SUCCESSOR' &&
    d.database.old_code_compatible===false && d.database.post_start_recovery?.policy==='RETAIN_HUB_STATE_STOP_ON_NATIVE_FAILURE_V1' &&
    hex(d.database.post_start_recovery.plan_sha256,64);
  if(d.database.post_start_recovery!==undefined){
    keys(d.database.post_start_recovery,['policy','plan_sha256']);fail(retainedHub,'DB_RECOVERY_POLICY');
  }
  fail(['RETAIN','EXPAND'].includes(d.database.policy)&&hex(d.database.schema_before,64)&&hex(d.database.schema_after,64)&&
    (d.database.old_code_compatible===true||retainedHub)&&d.database.automatic_destructive_rollback===false,'DB_POLICY');
  if(isPrivateAddition(d))validatePrivateAddition(d);
  if(isWebRelease(d))fail(d.sources.native.sha===p.native_sha&&(!isPrivateAddition(d)?d.sources.assets.sha===p.asset_sha:true)&&d.database.policy==='RETAIN'&&
    d.database.schema_before===d.database.schema_after,'WEB_ONLY_BOUNDARY');
  keys(d.acceptance,['profile','required_gates']);
  fail(d.acceptance.profile==='player-web-controls-v1'&&same(d.acceptance.required_gates,['health','desktop','mobile']),'ACCEPTANCE_PROFILE');
  return structuredClone(d);
}
export function releaseProfile(d){
  validateReleaseData(d);fail(isWebRelease(d),'WEB_PROFILE_REQUIRED');
  return Object.freeze({sha:d.sources.web.sha,ref:d.sources.web.ref,mode:V2_MODE,schema:RELEASE_SCHEMA,
    replaced:d.changes.filter(x=>x.operation==='REPLACE').map(x=>x.path),added:d.changes.filter(x=>x.operation==='ADD').map(x=>x.path),
    deleted:d.changes.filter(x=>x.operation==='DELETE').map(x=>x.path),paths:d.changes.map(x=>x.path)});
}
export function assertReleaseScope(m,a){
  const d=validateReleaseData(m.release_data),p=releaseProfile(d),g=m.web_only_governance;
  fail(m.candidate_commit===p.sha&&m.web_git_sha===p.sha&&m.canonical_branch===p.ref.slice(11)&&
    g.owner_task_id===a.owner&&d.owner_task_id===a.owner&&g.transaction_id===d.release_id,'CANDIDATE_OWNER');
  fail(g.product_predecessor===a.product.transaction_id&&g.product_fence===a.product.fence&&g.current_fence===a.current_fence&&
    d.predecessor.product.deploy_id===a.product.transaction_id&&d.predecessor.product.fence===a.product.fence&&
    d.predecessor.transaction.fence===a.current_fence,'PREDECESSOR_FENCE');
  fail(['native_changed','native_restart','sql_changed','config_changed'].every(k=>g[k]===false)&&
    g.assets_changed===isPrivateAddition(d)&&g.native_sha===a.native_sha&&g.asset_sha===a.asset_sha&&
    d.sources.native.sha===a.native_sha&&d.predecessor.product.asset_sha===a.asset_sha&&
    (isPrivateAddition(d)||d.sources.assets.sha===a.asset_sha),'NON_WEB_MUTATION');
  const baseline=a.baseline.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path));
  fail(dataHash(baseline)===d.predecessor.product.inventory_sha256,'BASE_INVENTORY');
  fail(d.inventory.every(r=>!a.baseline.some(b=>b.path===r.path&&b.source_class!==r.source_class)),'SOURCE_CLASS_CHANGED');
  fail(d.changes.every(r=>!a.baseline.some(b=>b.path===r.path&&b.source_class!=='GIT_SOURCE')),'WEB_ONLY_SOURCE_CLASS');
  const expected=new Map(a.baseline.map(r=>[r.path,r.sha256]));
  for(const r of d.changes){fail((expected.get(r.path)??null)===r.before_sha256,'PREIMAGE_CHANGED');if(r.operation==='DELETE')expected.delete(r.path);else expected.set(r.path,r.after_sha256);}
  fail(expected.size===d.inventory.length&&d.inventory.every(r=>expected.get(r.path)===r.sha256),'COMPLETE_MANIFEST_REQUIRED');
  fail(m.files.length===d.inventory.length&&d.inventory.every(r=>m.files.some(x=>x.path===r.path&&x.sha256===r.sha256&&x.size===r.size&&x.source_class===r.source_class)),'PAYLOAD_IDENTITY');
  fail(same(m.removed_files,d.changes.filter(x=>x.operation==='DELETE')),'DELETE_TOMBSTONES');
  return {changed_files:[...p.paths].sort(),added_files:[...p.added].sort(),deleted_files:[...p.deleted].sort(),next_fence:a.current_fence+1,
    native_changed:false,native_restart:false,assets_changed:isPrivateAddition(d),sql_changed:false,config_changed:false};
}
// Separate read models of the SAME canonical ledger, never a second authority.
export function stateModel({state,product,transaction}){
  fail(state.current_deploy_id===product.deploy_id&&state.fencing_generation===transaction.fence&&transaction.fence>=product.fence,'STATE_PROJECTION_DRIFT');
  fail(['FINALIZED','FAILED_CLOSED','ABORTED','READY','APPLIED','RECOVERY_REQUIRED'].includes(transaction.status),'TRANSACTION_STATE');
  fail(transaction.status!=='FINALIZED'||transaction.transaction_id===product.deploy_id,'FINALIZED_PRODUCT_MISMATCH');
  return {schema_version:STATE_SCHEMA,last_successful_product_version:structuredClone(product),latest_deployment_transaction_state:structuredClone(transaction)};
}
export function compositePredecessor({product,transaction,overlays=[],nativeSuccessor}){
  let last=product;
  for(const o of overlays){fail(o.result==='PROMOTED'&&o.predecessor===last.deploy_id&&o.fence>last.fence&&
    hex(o.receipt_sha256,64)&&o.native_sha===last.native_sha,'COMPOSITE_OVERLAY');last=o;}
  fail(transaction.fence>=last.fence&&Number.isSafeInteger(transaction.fence+1)&&
    (transaction.status!=='FINALIZED'||transaction.transaction_id===last.deploy_id)&&['FINALIZED','FAILED_CLOSED','ABORTED'].includes(transaction.status)&&hex(transaction.receipt_sha256,64),'COMPOSITE_TRANSACTION');
  if(nativeSuccessor)fail(nativeSuccessor.product.deploy_id===last.deploy_id&&
    nativeSuccessor.product.receipt_sha256===last.receipt_sha256&&nativeSuccessor.transaction.fence===transaction.fence,'PROTECTED_WEB_PREDECESSOR');
  return {product:structuredClone(last),transaction:structuredClone(transaction),next_fence:transaction.fence+1};
}
export function recoveryDecision({phase,intent=false,receipt=false,observed='UNKNOWN',backup=true,journal=true,disk=true,dbCompatible=true}){
  fail(PHASES.includes(phase),'PHASE');
  if(!journal||!disk||!backup||!dbCompatible)return 'RECOVERY_REQUIRED';
  if(receipt)return phase==='finalize'?'RECONCILE_TERMINAL_PREFIX':'VERIFY_RECEIPT_NO_REPLAY';
  if(intent)return observed==='BEFORE'?'UNAPPLIED_EXPLICIT_RECOVERY':observed==='AFTER'?'APPLIED_RECONCILE_NO_REPLAY':'RECOVERY_REQUIRED';
  return 'NO_MUTATION_CONFIRMED';
}
export function staleRecovery({ownerMatches,fenceMatches,processStatus,hasIntent,hasLease}){
  if(!ownerMatches||!fenceMatches||processStatus!=='DEAD')return 'REJECT';
  return hasIntent?'RETAIN_LEASE_RECONCILE_OR_RECOVER':hasLease?'CANONICAL_CANCEL_HANDOFF_ONLY':'ARCHIVE_ABANDONED_PREFLIGHT';
}
export function durabilityEvidence({processKill=false,hostRestart=false,powerLoss=false}={}){
  return {process_kill:processKill?'PASS':'NOT_VERIFIED',host_restart:hostRestart?'PASS':'NOT_VERIFIED',power_loss:powerLoss?'PASS':'NOT_VERIFIED'};
}
function fileBytes(root,p){
  const base=fs.realpathSync.native(root),f=path.resolve(base,safePath(p));fail(f.startsWith(base+path.sep),'PATH_ESCAPE');
  for(let cur=f;cur!==base;cur=path.dirname(cur))if(fs.existsSync(cur))fail(!fs.lstatSync(cur).isSymbolicLink(),'REPARSE_FORBIDDEN');
  return fs.readFileSync(f);
}
export function preflightRelease({release,authority,snapshot,candidateRoot,executorSha256}){
  const d=validateReleaseData(release);
  fail(authority&&same(authority.sources,d.sources)&&authority.owner_task_id===d.owner_task_id&&
    authority.release_id===d.release_id&&authority.manifest_digest===d.digest&&authority.task_status==='ACTIVE','SOURCE_AUTHORITY');
  fail(authority.clean===true&&authority.tracked===true&&authority.published===true,'SOURCE_NOT_CLEAN_TRACKED_PUBLISHED');
  fail(d.executor.sha256===executorSha256&&authority.executor_sha256===executorSha256,'EXECUTOR_CHANGED');
  fail(snapshot.lease===null&&snapshot.pending===null,'ACTIVE_LEASE');
  fail(same(snapshot.product,d.predecessor.product)&&same(snapshot.transaction,d.predecessor.transaction),'STALE_PREDECESSOR');
  stateModel(snapshot);
  fail(snapshot.private_manifest_sha256===d.private_assets.manifest_sha256&&snapshot.private_package_sha256===d.private_assets.package_sha256,'PRIVATE_IDENTITY');
  fail(snapshot.database_schema===d.database.schema_before,'SQL_STATE_CHANGED');
  for(const r of d.inventory){const bytes=fileBytes(candidateRoot,r.path);fail(bytesHash(bytes)===r.sha256&&bytes.length===r.size,'PAYLOAD_BYTES_CHANGED');}
  fail(snapshot.native_identity&&snapshot.expected_native_identity&&['login','char','map'].every(k=>{
    const n=snapshot.native_identity[k];return n&&Number.isSafeInteger(n.pid)&&n.pid>0&&hex(n.sha256,64)&&
      typeof n.started_at==='string'&&Number.isFinite(Date.parse(n.started_at))&&path.isAbsolute(n.executable_path||'');
  })&&same(snapshot.native_identity,snapshot.expected_native_identity),'NATIVE_IDENTITY_CHANGED');
  return {schema_version:'krm-read-only-preflight-v2',eligible:true,manifest_digest:d.digest,executor_sha256:executorSha256,
    predecessor:compositePredecessor(d.predecessor),phases:PHASES,mutation_adapter:d.executor.adapter,
    production_touched:false,lease_acquired:false,network_used:false,production_admission:false,
    evidence_scope:'OFFLINE_HASH_BOUND_SNAPSHOT'};
}

// Include the static module graph, PowerShell payload helpers and policy inputs.
// Release data is not part of this graph. No generated time or Git worktree path.
export function fixedExecutorIdentity(root){
  const pending=['ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-web-only-executor.mjs',
    'ops/ro-stack/krm-release-data.mjs','ops/ro-stack/deploy-dashboard-manifest.ps1',
    'ops/ro-stack/krm-dashboard-phase.ps1','ops/ro-stack/governance-json.ps1',
    'ops/ro-stack/job-breakaway-launch.ps1','ops/ro-stack/dashboard-service.ps1',
    'ops/ro-stack/native-runtime-adapter.ps1','ops/ro-stack/krm-session-runner.ps1',
    'ops/ro-stack/runtime-procdump-sidecar.lib.ps1','ops/ro-stack/runtime-incident.lib.ps1','ops/ro-stack/procdump-process-identity.ps1',
    'docs/project-control/web-manifest-safety-policy.json','package-lock.json'];
  const rows=new Map();
  while(pending.length){
    const p=pending.pop();if(rows.has(p))continue;
    const bytes=fileBytes(root,p);rows.set(p,{path:p,sha256:bytesHash(bytes)});
    if(p.endsWith('.mjs'))for(const match of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){
      const next=path.posix.normalize(path.posix.join(path.posix.dirname(p),match[1]));safePath(next);pending.push(next);
    }
  }
  const files=[...rows.values()].sort((a,b)=>a.path.localeCompare(b.path));
  return {schema_version:EXECUTOR_SCHEMA,sha256:dataHash(files),files};
}
