// Authority and dispatch admission only. Mutation remains in the existing KRM engines.
import fs from 'node:fs';
import path from 'node:path';
import {sameHash,stagesFor,adoptsStage,transactionPath,assertRoot,verifyReference,predecessorEvidence,predecessorLease,effectivePredecessor,G108_HUB_CORRECTION} from './krm-executor-contract.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {validateReleaseData,canonical,dataHash,bytesHash,safePath,fixedExecutorIdentity,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from './krm-release-data.mjs';
import {verifyBundle} from './krm-release-bundle.mjs';
import {legacyIsolatedOnly} from './krm-entry-boundary.mjs';
import {validateRebootAuthorization} from './krm-post-reboot-reconciliation.mjs';
import {G108_PINS,G108_RECOVERY_REF,validateG108Authority} from './krm-successor16-recovery.mjs';
import {effectivePredecessorInventoryHash} from './krm-rollover-admission.mjs';

export const TOOLING_REF='refs/heads/codex/canonical-deployment-tooling-v2';
export const AUTHORITY_REF='refs/heads/codex/canonical-deployment-authority-v2';
export const AUTHORITY_PATH='docs/project-control/canonical-deployment-tooling-v2-authority.json';
export const REPOSITORY='https://github.com/amadiz1988-boop/terminal-arpg.git';
export const TOOL_ROOT=fileURLToPath(new URL('../../',import.meta.url));
const requireFact=(ok,code)=>{if(!ok)throw Error('V2_'+code);};
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(x);
const same=(a,b)=>canonical(a)===canonical(b);
export const G104_MONITOR_SCOPE=Object.freeze({
  schema_version:'krm-g104-monitor-product-scope-v1',workline_id:'G8L-104',
  capability:'DEPLOYMENT_ACCELERATOR_V1',purpose:'SELF_DOGFOOD_MONITOR',
  product_paths:Object.freeze(['ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/admin/server-ops.css',
    'ops/ro-stack/dashboard/admin/server-ops.js','ops/ro-stack/dashboard/deployment-status-read-model.mjs'])
});
export function validateCutover(d){
  validateReleaseData(d);
  const c=d.cutover;
  requireFact(d.sources.web.ref.startsWith('refs/heads/'),'WEB_BRANCH_REQUIRED');
  requireFact(c&&c.schema_version==='krm-canonical-cutover-v2'&&
    Object.keys(c).every(k=>['schema_version','product_version','executor_exact_sha','sql_identity','config_identity',
      'web_overlay_chain','mutation_scope','rollback','bundle_sha256'].includes(k)),'CUTOVER_CONTRACT_REQUIRED');
  requireFact(typeof c.product_version==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(c.product_version)&&
    hex(c.executor_exact_sha,40)&&hex(c.sql_identity,64)&&hex(c.config_identity,64),'RELEASE_IDENTITIES_REQUIRED');
  requireFact(Array.isArray(c.web_overlay_chain)&&
    c.web_overlay_chain.every(o=>typeof o.transaction_id==='string'&&hex(o.final_receipt_sha256,64))&&
    new Set(c.web_overlay_chain.map(o=>o.transaction_id)).size===c.web_overlay_chain.length,'OVERLAY_CONTRACT');
  requireFact(Array.isArray(c.mutation_scope)&&c.mutation_scope.length>0&&
    new Set(c.mutation_scope).size===c.mutation_scope.length&&
    c.mutation_scope.every(x=>['WEB','NATIVE','ASSETS','SQL','CONFIG'].includes(x)),'MUTATION_SCOPE');
  if(d.kind==='WEB_ONLY')requireFact(same(c.mutation_scope,['WEB'])&&c.bundle_sha256===null,'WEB_ONLY_SCOPE');
  else requireFact(hex(c.bundle_sha256,64),'ADMITTED_BUNDLE_REQUIRED');
  requireFact(c.rollback&&same(Object.keys(c.rollback).sort(),['automatic_destructive_sql','preimages_sha256','strategy'])&&
    c.rollback.strategy==='EXACT_OWNED_PREIMAGES_RETAIN_SQL'&&c.rollback.automatic_destructive_sql===false&&
    hex(c.rollback.preimages_sha256,64),'ROLLBACK_CONTRACT');
  return d;
}
// Read-only adoption of an immutable producer. All facts below are collected
// from Git by canonicalLiveAuthority at the public entry, never from CLI files.
export function validateRunnerPrecheckAdoption(d,authority,facts,action){
  const c=authority.release_admissions?.[d.release_id]?.runner_precheck_adoption;
  if(c===undefined)return null;
  requireFact(action==='precheck'&&d.kind==='NATIVE_SUCCESSOR'&&
    c.schema_version==='krm-runner-precheck-adoption-v1'&&c.status==='ACTIVE'&&
    same(c.actions,['precheck']),'RUNNER_PRECHECK_ACTION');
  requireFact(same(c.producer,{release_digest:d.digest,source_sha:d.cutover.executor_exact_sha,
    fingerprint:d.executor.sha256,bundle_sha256:d.cutover.bundle_sha256})&&
    c.executing?.source_sha===authority.tooling_sha&&c.executing.source_sha===facts.head&&
    facts.remote_tooling_sha===facts.head&&facts.clean===true&&facts.repository===REPOSITORY&&
    c.executing.fingerprint===facts.fingerprint&&hex(c.executing.source_sha,40)&&
    c.executing.source_sha!==c.producer.source_sha,'RUNNER_PRECHECK_IDENTITIES');
  requireFact(/^refs\/(heads|tags)\//.test(c.producer_ref||'')&&
    hex(facts.producer_ref_sha,40)&&facts.producer_published===true,'RUNNER_PRECHECK_PUBLISHED_PRODUCER');
  const graph=(bytes,fingerprint)=>{
    requireFact(Array.isArray(bytes)&&bytes.length>0&&bytes.every(r=>Buffer.isBuffer(r.bytes)),
      'RUNNER_PRECHECK_GRAPH_BYTES');
    const rows=bytes.map(r=>({path:safePath(r.path),sha256:bytesHash(r.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
    requireFact(new Set(rows.map(r=>r.path.toLowerCase())).size===rows.length&&dataHash(rows)===fingerprint,
      'RUNNER_PRECHECK_GRAPH_IDENTITY');return rows;
  };
  const before=graph(facts.producer_graph_bytes,c.producer.fingerprint),
    after=graph(facts.executing_graph_bytes,c.executing.fingerprint);
  requireFact(same(before,c.producer_graph)&&same(after,facts.executor_files)&&
    same(before.map(r=>r.path),after.map(r=>r.path)),'RUNNER_PRECHECK_GRAPH_SOURCE');
  const changed=before.flatMap((r,i)=>r.sha256===after[i].sha256?[]:
    [{path:r.path,before_sha256:r.sha256,after_sha256:after[i].sha256}]);
  requireFact(changed.length>0&&changed.every(r=>['ops/ro-stack/krm-session-runner.mjs',
    'ops/ro-stack/krm-session-runner.ps1'].includes(r.path))&&same(changed,c.changed_runner_rows),
    'RUNNER_PRECHECK_DIFF');
  requireFact(Buffer.isBuffer(facts.compatibility_bytes)&&
    bytesHash(facts.compatibility_bytes)===c.compatibility?.sha256,'RUNNER_PRECHECK_EVIDENCE');
  requireFact(same(JSON.parse(facts.compatibility_bytes.toString('utf8')),
    {schema_version:'krm-runner-precheck-compatibility-v1',result:'PASS',producer:c.producer,
      executing:c.executing,changed_runner_rows:changed,actions:['precheck']}),'RUNNER_PRECHECK_COMPATIBILITY');
  return {schema_version:c.schema_version,producer:c.producer,executing:c.executing,
    changed_runner_rows:changed,compatibility_sha256:c.compatibility.sha256,actions:['precheck']};
}
export function assertRunnerPrecheckBundle(adoption,b,bundleHash){
  requireFact(adoption?.schema_version==='krm-runner-precheck-adoption-v1'&&
    same(adoption.actions,['precheck'])&&sameHash(adoption.producer.bundle_sha256,bundleHash)&&
    b.tooling?.git_sha===adoption.producer.source_sha,'RUNNER_PRECHECK_BUNDLE');
  return adoption;
}
export function validateToolingAuthority(d,authority,facts,{action}={}){
  validateCutover(d);
  requireFact(authority?.schema_version==='canonical-deployment-authority-v2'&&authority.status==='ACTIVE'&&
    authority.repository===REPOSITORY&&authority.tooling_ref===TOOLING_REF&&
    authority.executor_schema===EXECUTOR_SCHEMA&&authority.release_manifest_schema===RELEASE_SCHEMA,'CANONICAL_AUTHORITY_REQUIRED');
  const g108=d.release_id===G108_PINS.transaction_id&&authority.g108_not_started_amendment!==undefined?
    validateG108Authority(d,authority,facts):null;
  const runnerPrecheck=validateRunnerPrecheckAdoption(d,authority,facts,action);
  requireFact(!runnerPrecheck||!g108,'RUNNER_PRECHECK_AUTHORITY_OVERLAP');
  if(!g108&&!runnerPrecheck){requireFact(authority.tooling_sha===d.cutover.executor_exact_sha&&facts.head===authority.tooling_sha&&
    facts.remote_tooling_sha===authority.tooling_sha&&facts.clean===true&&facts.repository===REPOSITORY,'EXECUTOR_EXACT_SHA_MISMATCH');
  requireFact(d.executor.sha256===facts.fingerprint,'EXECUTOR_CHANGED');}
  requireFact(facts.repository===REPOSITORY,'CANONICAL_REPOSITORY_CHANGED');
  const allowed=authority.release_admissions?.[d.release_id];
  requireFact(allowed?.status==='ACTIVE'&&allowed.owner_task_id===d.owner_task_id&&
    allowed.manifest_digest===d.digest&&allowed.product_version===d.cutover.product_version,'RELEASE_NOT_ADMITTED');
  // Exact admission lookup above remains mandatory. Historical G93/G95 entries
  // keep their original contract; this scope grants no wildcard release authority.
  if(d.release_id.startsWith('G104_')||allowed.workline_id==='G8L-104'||allowed.product_scope!==undefined){
    requireFact(d.release_id.startsWith('G104_MONITOR_')&&allowed.release_id===d.release_id&&
      allowed.workline_id==='G8L-104'&&same(allowed.product_scope,G104_MONITOR_SCOPE)&&
      same(allowed.sources,d.sources)&&d.kind==='WEB_ONLY','G104_MONITOR_ADMISSION');
    const exact=[...G104_MONITOR_SCOPE.product_paths].sort();
    requireFact(Array.isArray(allowed.changed_paths)&&same([...allowed.changed_paths].sort(),exact)&&
      same(d.changes.map(r=>r.path).sort(),exact)&&d.changes.every(r=>r.operation!=='DELETE')&&
      same(allowed.mutation_scope,['WEB']),'G104_MONITOR_PRODUCT_SCOPE');
  }
  return {executor_schema:EXECUTOR_SCHEMA,executor_sha:authority.tooling_sha,
    release_manifest_schema:RELEASE_SCHEMA,release_manifest_digest:d.digest,...(g108?{g108_amendment:g108}: {}),
    ...(runnerPrecheck?{runner_precheck_adoption:runnerPrecheck}:{})};
}
function gitBytes(...args){
  const r=spawnSync('git',args,{cwd:TOOL_ROOT,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:8*1024*1024});
  requireFact(r.status===0&&!r.error,'GIT_AUTHORITY_UNAVAILABLE');
  return r.stdout;
}
const git=(...args)=>gitBytes(...args).trim();
import {validateG95ToolingAdoption,G95_BRIDGE_AUTHORITY} from './krm-g95-tooling-adoption.mjs';
import {validateG95TerminalResume} from './krm-g95-terminal-resume.mjs';
export function validateContinuationAuthority(d,authority,facts,action){
  validateCutover(d);
  requireFact(authority?.schema_version==='canonical-deployment-authority-v2'&&authority.status==='ACTIVE'&&
    authority.repository===REPOSITORY&&authority.tooling_ref===TOOLING_REF&&facts.repository===REPOSITORY&&
    authority.executor_schema===EXECUTOR_SCHEMA&&authority.release_manifest_schema===RELEASE_SCHEMA,'CANONICAL_AUTHORITY_REQUIRED');
  const adoption=validateG95ToolingAdoption(d,authority,facts,action);
  // Historical producer facts are validated separately, never substituted for
  // the current executor identity checked by the independently pinned authority.
  const continuation=adoption?validateRebootAuthorization(d,adoption.historicalAuthority,{
    head:adoption.contract.producer.tooling_sha,remote_tooling_sha:adoption.contract.producer.tooling_sha,
    fingerprint:adoption.contract.producer.fingerprint,clean:true},action):validateRebootAuthorization(d,authority,facts,action);
  const resume=authority.g95_terminal_prefix_resume===undefined?null:
    validateG95TerminalResume(authority,facts,action,adoption?.contract);
  return {executor_schema:EXECUTOR_SCHEMA,executor_sha:authority.tooling_sha,
    historical_executor_sha:d.cutover.executor_exact_sha,release_manifest_schema:RELEASE_SCHEMA,
    release_manifest_digest:d.digest,continuation,...(adoption?{adoption:adoption.contract}:{}),...(resume?{terminal_resume:resume}:{})};
}
export function canonicalLiveAuthority(d,{continuationAction,action}={}){
  const repository=git('remote','get-url','origin');
  requireFact(repository===REPOSITORY,'CANONICAL_REPOSITORY_CHANGED');
  const remote=ref=>{
    const lines=git('ls-remote','--exit-code','origin',ref).split(/\r?\n/);
    requireFact(lines.length===1&&lines[0].split(/\s+/)[1]===ref,'CANONICAL_REF_AMBIGUOUS');
    return lines[0].split(/\s+/)[0];
  };
  const authoritySha=remote(AUTHORITY_REF);
  requireFact(hex(authoritySha,40),'AUTHORITY_COMMIT_INVALID');
  // No implicit fetch. The exact advertised authority commit must be present locally.
  const authority=JSON.parse(git('show',authoritySha+':'+AUTHORITY_PATH));
  const executor=fixedExecutorIdentity(TOOL_ROOT);
  const facts={repository,head:git('rev-parse','HEAD'),
    remote_tooling_sha:remote(TOOLING_REF),clean:git('status','--porcelain=v1','--untracked-files=all')==='',
    fingerprint:executor.sha256,executor_files:executor.files};
  const reuse=authority.release_admissions?.[d.release_id]?.runner_precheck_adoption;
  if(reuse!==undefined){
    requireFact(action==='precheck'&&!continuationAction,'RUNNER_PRECHECK_ACTION');
    requireFact(hex(reuse.producer?.source_sha,40)&&Array.isArray(reuse.producer_graph)&&
      reuse.producer_graph.length>0&&reuse.producer_graph.length<=256,'RUNNER_PRECHECK_GRAPH_SOURCE');
    facts.producer_ref_sha=remote(reuse.producer_ref);
    requireFact(hex(facts.producer_ref_sha,40),'RUNNER_PRECHECK_PUBLISHED_PRODUCER');
    const ancestor=spawnSync('git',['merge-base','--is-ancestor',reuse.producer.source_sha,facts.producer_ref_sha],
      {cwd:TOOL_ROOT,windowsHide:true,timeout:30000,maxBuffer:1024*1024});
    facts.producer_published=ancestor.status===0&&!ancestor.error;
    requireFact(facts.producer_published,'RUNNER_PRECHECK_PUBLISHED_PRODUCER');
    const blob=(sha,p)=>{
      const r=spawnSync('git',['show',sha+':'+safePath(p)],{cwd:TOOL_ROOT,windowsHide:true,timeout:30000,maxBuffer:8*1024*1024});
      requireFact(r.status===0&&!r.error,'GIT_AUTHORITY_UNAVAILABLE');return r.stdout;
    };
    facts.producer_graph_bytes=reuse.producer_graph.map(r=>({path:r.path,bytes:blob(reuse.producer.source_sha,r.path)}));
    facts.executing_graph_bytes=executor.files.map(r=>({path:r.path,bytes:blob(facts.head,r.path)}));
    facts.compatibility_bytes=blob(authoritySha,reuse.compatibility.path);
  }
  if(d.release_id===G108_PINS.transaction_id&&authority.g108_not_started_amendment!==undefined)
    facts.g108_ref_sha=remote(G108_RECOVERY_REF);
  if(authority.g108_hub_config_amendment!==undefined)
    facts.g108_previous_authority=JSON.parse(gitBytes('show',G108_HUB_CORRECTION.authority_parent+':'+AUTHORITY_PATH));
  if(authority.g95_tooling_adoption!==undefined)
    facts.historical_authority_bytes=gitBytes('show',G95_BRIDGE_AUTHORITY+':'+AUTHORITY_PATH);
  const identity=continuationAction?validateContinuationAuthority(d,authority,facts,continuationAction):validateToolingAuthority(d,authority,facts,{action});
  return {...identity,authority_sha:authoritySha,authority_ref:AUTHORITY_REF};
}
export const releaseReceiptIdentity=d=>({executor_schema:EXECUTOR_SCHEMA,executor_sha:d.cutover.executor_exact_sha,
  release_manifest_schema:RELEASE_SCHEMA,release_manifest_digest:d.digest,product_version:d.cutover.product_version,
  // PowerShell JSON rejects keys differing only in case. Governance names stay nested.
  receipt_identity:{
  EXECUTOR_SCHEMA,EXECUTOR_SHA:d.cutover.executor_exact_sha,MANIFEST_SCHEMA:RELEASE_SCHEMA,MANIFEST_DIGEST:d.digest,
  RELEASE_MANIFEST_SCHEMA:RELEASE_SCHEMA,RELEASE_MANIFEST_DIGEST:d.digest}});
// Mutation entry guard for retained recovery APIs. Historical readers do not call this.
export function assertV2TransactionAuthority({root,transactionId,owner,testMode=false}){
  root=assertRoot(root,testMode);
  const tx=transactionPath(root,transactionId),file=path.join(tx,'release-data.json');
  if(testMode&&!fs.existsSync(file))return; // Historical isolated fixtures have no V2 admission.
  if(testMode){
    const d=validateCutover(JSON.parse(fs.readFileSync(file,'utf8')));
    requireFact(d.release_id===transactionId&&d.owner_task_id===owner,'RELEASE_OWNER');
    const transport=JSON.parse(fs.readFileSync(path.join(tx,'isolated-authority-facts.json'),'utf8'));
    requireFact(transport.facts.fingerprint===fixedExecutorIdentity(TOOL_ROOT).sha256,'EXECUTOR_CHANGED');
    return validateToolingAuthority(d,transport.authority,transport.facts);
  }
  requireFact(fs.existsSync(file),'LEGACY_ENTRY_NOT_DEPLOYABLE');
  const d=validateCutover(JSON.parse(fs.readFileSync(file,'utf8')));
  requireFact(d.release_id===transactionId&&d.owner_task_id===owner,'RELEASE_OWNER');
  return canonicalLiveAuthority(d);
}
const runnerReuseToken=Symbol('isolated-runner-reuse');
export function assertBundleRelease(d,b,bundleHash,manifest,bundleRoot,binding,internalToken){
  validateCutover(d);
  if(binding){const core=v=>Object.fromEntries(Object.entries(v).filter(([k])=>!['digest','cutover'].includes(k)));
    const producer=core(binding.release),operation=core(d);
    if(internalToken===runnerReuseToken)producer.executor={...producer.executor,sha256:operation.executor.sha256};
    requireFact(same(producer,operation),'PRODUCER_RELEASE_CHANGED');}
  requireFact(d.kind==='NATIVE_SUCCESSOR'&&d.cutover.bundle_sha256===bundleHash,'BUNDLE_IDENTITY');
  requireFact(b.release?.web_sha===d.sources.web.sha&&b.release?.native_sha===d.sources.native.sha&&
    b.release?.asset_sha===d.sources.assets.sha,'BUNDLE_SOURCE_IDENTITIES');
  requireFact(dataHash(b.sql)===d.cutover.sql_identity&&dataHash(b.config||[])===d.cutover.config_identity,'SQL_CONFIG_IDENTITY');
  requireFact(b.owner_task_id===d.owner_task_id||b.owner===d.owner_task_id,'BUNDLE_OWNER');
  requireFact(manifest&&d.private_assets.manifest_sha256===manifest.asset_manifest_sha256&&
    d.private_assets.package_sha256===manifest.asset_package_sha256,'BUNDLE_ASSET_IDENTITY');
  const rows=[...(b.native||[]),...(b.files||[])];
  requireFact(new Set(rows.map(x=>x.path)).size===d.inventory.length&&d.inventory.every(x=>
    rows.some(y=>y.path===x.path&&sameHash(y.sha256,x.sha256))),'BUNDLE_COMPLETE_INVENTORY');
  const scope=[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort();
  requireFact(same([...d.cutover.mutation_scope].sort(),scope),'BUNDLE_MUTATION_SCOPE');
  requireFact(dataHash(b.rollback)===d.cutover.rollback.preimages_sha256,'BUNDLE_ROLLBACK_IDENTITY');

  requireFact(b.predecessor?.transaction_id===d.predecessor.product.deploy_id||
    b.predecessor?.web_overlays?.at(-1)?.transaction_id===d.predecessor.product.deploy_id,'PROTECTED_PREDECESSOR');
  requireFact(same(b.predecessor?.web_overlays?.map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}))||[],
    d.cutover.web_overlay_chain.map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt_sha256}))),'BUNDLE_OVERLAY_CHAIN');
  requireFact(typeof bundleRoot==='string'&&b.predecessor?.terminal,'FINALIZED_COMPOSITE_REQUIRED');
  const p=b.predecessor,old=predecessorEvidence(b,bundleRoot,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
  const lease=predecessorLease(p,bundleRoot),effective=effectivePredecessor(b,bundleRoot,old,lease,binding?.contract);
  const last=p.web_overlays?.at(-1),receiptRef=last?.final_receipt||p.terminal.final_receipt,receipt=verifyReference(bundleRoot,receiptRef);
  const state=verifyReference(bundleRoot,p.state),journal=verifyReference(bundleRoot,p.journal),product=d.predecessor.product,transaction=d.predecessor.transaction;
  requireFact(product.receipt_sha256===receiptRef.sha256&&product.fence===(receipt.fencing_generation??0)&&
    product.native_sha===old.release.native_sha&&product.asset_sha===old.release.asset_sha&&
    product.inventory_sha256===effectivePredecessorInventoryHash(effective.files),
    'BUNDLE_PRODUCT_PREDECESSOR_IDENTITY');
  const failed=state.last_failed_transaction_closure;
  requireFact(transaction.fence===state.fencing_generation&&
    transaction.transaction_id===(failed?.transaction_id||product.deploy_id)&&
    transaction.receipt_sha256===(failed?.terminal_receipt?.sha256||product.receipt_sha256)&&
    transaction.status===(failed?'FAILED_CLOSED':'FINALIZED')&&
    (last||failed||transaction.revision===journal.revision),'BUNDLE_TRANSACTION_PREDECESSOR_IDENTITY');
  return releaseReceiptIdentity(d);
}
// Diagnostic candidate only. No public Production entry passes the private token.
export function evaluateRunnerReuseCandidate({mode,release:d,producerReleaseBytes,authority,facts,bundleHash,
  beforeGraphBytes,afterGraphBytes,evidenceBytes,action}){
  requireFact(mode==='ISOLATED_CANDIDATE','RUNNER_REUSE_ISOLATED_ONLY');
  const identity=validateToolingAuthority(d,authority,facts);
  const c=authority.release_admissions[d.release_id].runner_reuse_candidate;
  requireFact(c?.schema_version==='krm-runner-reuse-candidate-v1','RUNNER_REUSE_BINDING_REQUIRED');
  requireFact(Buffer.isBuffer(producerReleaseBytes)&&Buffer.isBuffer(evidenceBytes),'RUNNER_REUSE_BYTES_REQUIRED');
  const p=validateCutover(JSON.parse(producerReleaseBytes.toString('utf8')));
  const producer={release_digest:p.digest,release_sha256:bytesHash(producerReleaseBytes),bundle_sha256:bundleHash,
    source_sha:p.cutover.executor_exact_sha,fingerprint:p.executor.sha256};
  const operation={source_sha:d.cutover.executor_exact_sha,fingerprint:d.executor.sha256};
  requireFact(same(c.producer,producer)&&same(c.operation,operation)&&
    producer.source_sha!==operation.source_sha&&producer.fingerprint!==operation.fingerprint,'RUNNER_REUSE_IDENTITIES');
  const omit=(v,keys)=>Object.fromEntries(Object.entries(v).filter(([k])=>!keys.includes(k)));
  requireFact(same(omit(p,['digest','cutover','executor']),omit(d,['digest','cutover','executor']))&&
    same(omit(p.executor,['sha256']),omit(d.executor,['sha256']))&&
    same(omit(p.cutover,['executor_exact_sha','bundle_sha256']),omit(d.cutover,['executor_exact_sha','bundle_sha256']))&&
    d.cutover.bundle_sha256===bundleHash,'RUNNER_REUSE_PRODUCT_CHANGED');
  const graph=(bytes,fingerprint)=>{
    requireFact(Array.isArray(bytes)&&bytes.length>0&&bytes.every(r=>Buffer.isBuffer(r.bytes)),'RUNNER_REUSE_GRAPH_BYTES');
    const rows=bytes.map(r=>({path:safePath(r.path),sha256:bytesHash(r.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
    requireFact(new Set(rows.map(r=>r.path.toLowerCase())).size===rows.length&&dataHash(rows)===fingerprint,
      'RUNNER_REUSE_GRAPH_FINGERPRINT');return rows;
  };
  const before=graph(beforeGraphBytes,producer.fingerprint),after=graph(afterGraphBytes,operation.fingerprint);
  requireFact(same(before.map(r=>r.path),after.map(r=>r.path)),'RUNNER_REUSE_GRAPH_PATHS');
  const changed=before.flatMap((r,i)=>r.sha256===after[i].sha256?[]:
    [{path:r.path,before_sha256:r.sha256,after_sha256:after[i].sha256}]);
  const runnerPaths=['ops/ro-stack/krm-session-runner.mjs','ops/ro-stack/krm-session-runner.ps1'];
  requireFact(changed.length>0&&changed.every(r=>runnerPaths.includes(r.path))&&same(c.changed_runner_rows,changed),
    'RUNNER_REUSE_DIFF');
  requireFact(Array.isArray(c.actions)&&c.actions.length===1&&c.actions[0]==='inspect'&&c.actions.includes(action),
    'RUNNER_REUSE_ACTION');
  requireFact(bytesHash(evidenceBytes)===c.compatibility_sha256,'RUNNER_REUSE_EVIDENCE_BYTES');
  const evidence=JSON.parse(evidenceBytes.toString('utf8'));
  requireFact(same(evidence,{schema_version:'krm-runner-direct-compatibility-v1',result:'PASS',
    producer_release_digest:p.digest,operation_release_digest:d.digest,bundle_sha256:bundleHash,
    before_fingerprint:producer.fingerprint,after_fingerprint:operation.fingerprint,
    changed_runner_rows:changed,actions:c.actions}),'RUNNER_REUSE_COMPATIBILITY');
  return {result:'ISOLATED_CANDIDATE_PASS',production_admission:false,production_touched:false,
    evidence_scope:'ISOLATED_PRODUCER_CONSUMER_INTAKE',identity,producer,operation,changed_runner_rows:changed};
}
export function consumeIsolatedRunnerReuseCandidate(input){
  requireFact(input.mode==='ISOLATED_CANDIDATE','RUNNER_REUSE_ISOLATED_ONLY');
  legacyIsolatedOnly(input.root);legacyIsolatedOnly(path.dirname(input.bundleFile));
  // Keep all existing bundle and payload verification before consumption.
  const verified=verifyBundle(input.bundleFile,input.bundleHash,input.root,true);
  requireFact(verified.bundle.test_mode===true,'RUNNER_REUSE_FIXTURE_ONLY');
  const result=evaluateRunnerReuseCandidate(input);
  const producer=JSON.parse(input.producerReleaseBytes.toString('utf8'));
  if(verified.binding)requireFact(same(verified.binding.release,producer),'RUNNER_REUSE_SEALED_PRODUCER');
  assertBundleRelease(input.release,verified.bundle,input.bundleHash,verified.manifest,verified.bundleRoot,
    {...verified.binding,release:producer},runnerReuseToken);
  return {...result,producer_binding:verified.binding?'SEALED':'AUTHORITY_BOUND_FIXTURE_BYTES',
    bundle_verified:true,mutation_performed:false};
}
export function loadRelease(file,expectedHash){
  requireFact(path.isAbsolute(file||'')&&hex(expectedHash,64),'HASH_BOUND_RELEASE_REQUIRED');
  const bytes=fs.readFileSync(file);
  requireFact(bytesHash(bytes)===expectedHash.toUpperCase(),'RELEASE_BYTES_CHANGED');
  return validateCutover(JSON.parse(bytes.toString('utf8')));
}
export function rejectLegacyProduction(testMode=false){
  requireFact(testMode===true,'LEGACY_ENTRY_NOT_DEPLOYABLE');
}

export {legacyIsolatedOnly} from './krm-entry-boundary.mjs';
