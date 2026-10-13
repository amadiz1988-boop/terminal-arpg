// HP60 executor continuation (G8L-169 D1). The sealed pin 81eb82f7 stays bound; one
// published, hash-bound record admits the current main executor for acceptance,
// finalize and abort only. Without the record every original error code is unchanged.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {canonical,dataHash,bytesHash,fixedExecutorIdentity} from './krm-release-data.mjs';
import {isHp60Successor} from './krm-hp60-successor.mjs';
import {canonicalLiveAuthority,acceptanceReleaseFromSealed,AUTHORITY_PATH,REPOSITORY,TOOL_ROOT} from './krm-v2-authority.mjs';
import {transactionPath} from './krm-executor-contract.mjs';

export const HP60_CONTINUATION_SCHEMA='krm-hp60-executor-continuation-v1';
export const HP60_CONTINUATION_RECEIPT_SCHEMA='krm-hp60-continuation-receipt-v1';
export const HP60_CONTINUATION=Object.freeze({
  transaction_id:'PC10_G8L162_HP60_NATIVE_FORWARD_20261012',owner_task_id:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  pinned_sha:'81eb82f796553b09fc5328ac85eccdc4a7991f50',
  // Git-blob (LF) identity of the pinned executor graph.
  pinned_fingerprint:'4AF5EE5531DC2E9DA69AD1B4EE4644BFCF06807C4E4F17327A2B292FB9024946',
  // Working-copy identity sealed into the release and the authority tooling_pin.
  sealed_fingerprint:'FF2AF820E3C28D56117A0188B7444B21DB482CB462B71026AF78DF30BDFB4203'});
export const HP60_CONTINUATION_ACTIONS=Object.freeze(['acceptance','finalize','abort']);
export const HP60_CONTINUATION_PATHS=Object.freeze([
  // Gate files of G8L-169 D1.
  'ops/ro-stack/krm-abort.mjs','ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-hp60-continuation-publication.mjs',
  'ops/ro-stack/krm-hp60-executor-continuation.mjs','ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-release-data.mjs',
  'ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/tests/test-krm-hp60-executor-continuation.mjs',
  // PR #38 / #39.
  'ops/ro-stack/krm-acceptance-generator.mjs','ops/ro-stack/krm-player-browser-evidence.mjs','ops/ro-stack/krm-test-player-browser.mjs',
  'ops/ro-stack/krm-web-live-acceptance.mjs','ops/ro-stack/krm-web-only-inputs.mjs','ops/ro-stack/tests/test-krm-acceptance-generator.mjs',
  'ops/ro-stack/tests/test-krm-player-browser.mjs','ops/ro-stack/tests/test-krm-player-live-acceptance.mjs','ops/ro-stack/tests/test-krm-web-only-inputs.mjs']);
const RECORD_KEYS=Object.freeze(['allowed_actions','authority_parent','changed_paths','diff_sha256','new_fingerprint','new_sha',
  'owner_task_id','pinned_fingerprint','pinned_sha','reason','record_sha256','schema_version','sealed_fingerprint','transaction_id']);
const fail=(ok,code)=>{if(!ok)throw Error('V2_HP60_CONTINUATION_'+code);};
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(v);
const same=(a,b)=>canonical(a)===canonical(b);
const hashEq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toUpperCase()===b.toUpperCase();
function run(root,args,allowed=[0],input){
  const r=spawnSync('git',['-C',root,...args],{input,windowsHide:true,timeout:180000,maxBuffer:512*2**20});
  fail(!r.error&&allowed.includes(r.status),'GIT_'+args.find(a=>!a.startsWith('-')&&!a.includes('=')));
  return r;
}
const out=(root,args)=>run(root,args).stdout;
const DIFF=['-c','core.quotepath=true','diff','--no-ext-diff','--no-renames','--no-color'];

export const hp60RecordHash=x=>dataHash(Object.fromEntries(Object.entries(x).filter(([k])=>k!=='record_sha256')));
// Committed blobs at one commit; two Git processes regardless of graph size.
function commitBlobs(root,sha){
  const rows=out(root,['ls-tree','-r','-z',sha,'--','ops/ro-stack','docs/project-control','scripts','package-lock.json']).toString('utf8')
    .split('\0').filter(Boolean).map(l=>{const t=l.indexOf('\t'),[,type,oid]=l.slice(0,t).split(' ');return {type,oid,path:l.slice(t+1)};})
    .filter(r=>r.type==='blob'&&/\.(mjs|js|json|ps1|psm1|psd1)$/.test(r.path));
  const bytes=run(root,['cat-file','--batch'],[0],rows.map(r=>r.oid).join('\n')+'\n').stdout,blobs=new Map();
  let at=0;
  for(const r of rows){
    const nl=bytes.indexOf(10,at),[oid,type,size]=bytes.subarray(at,nl).toString('utf8').split(' ');
    fail(oid===r.oid&&type==='blob'&&/^\d+$/.test(size),'BLOB_BATCH');
    blobs.set(r.path,bytes.subarray(nl+1,nl+1+Number(size)));at=nl+2+Number(size);
  }
  return blobs;
}
// Identity of the executor graph at one commit, read from Git objects of one repository.
export function blobExecutorFingerprint(root,sha){
  fail(hex(sha,40),'SHA');const blobs=commitBlobs(root,sha);
  return fixedExecutorIdentity(root,p=>{fail(blobs.has(p),'BLOB_MISSING');return blobs.get(p);}).sha256;
}
export const hp60IsAncestor=(root,ancestor,head)=>hex(ancestor,40)&&hex(head,40)&&
  run(root,['merge-base','--is-ancestor',ancestor,head],[0,1]).status===0;
export function hp60SourceFacts(root,pinned,next){
  return {changed_paths:out(root,[...DIFF,'--name-only',pinned,next]).toString('utf8').split(/\r?\n/).filter(Boolean).sort(),
    diff_sha256:bytesHash(out(root,[...DIFF,'--binary',pinned,next])),
    pinned_fingerprint:blobExecutorFingerprint(root,pinned),new_fingerprint:blobExecutorFingerprint(root,next)};
}
const recordOf=(d,authority)=>{
  const x=isHp60Successor(d)?authority?.release_admissions?.[HP60_CONTINUATION.transaction_id]?.executor_continuation:undefined;
  return x?.schema_version===HP60_CONTINUATION_SCHEMA?x:null;
};
// Facts for canonicalLiveAuthority; empty unless the published authority carries the record.
export function hp60ContinuationFacts(d,authority,authoritySha,facts,root=TOOL_ROOT){
  if(!recordOf(d,authority))return {};
  const parents=out(root,['rev-parse',authoritySha+'^@']).toString('utf8').split(/\r?\n/).filter(Boolean);
  return {hp60_authority_bytes:out(root,['show',authoritySha+':'+AUTHORITY_PATH]).toString('utf8'),hp60_authority_parents:parents,
    hp60_parent_authority_bytes:parents.length===1?out(root,['show',parents[0]+':'+AUTHORITY_PATH]).toString('utf8'):null,
    hp60_pinned_is_ancestor:hp60IsAncestor(root,HP60_CONTINUATION.pinned_sha,facts.remote_tooling_sha),
    hp60_source:hp60SourceFacts(root,HP60_CONTINUATION.pinned_sha,facts.head)};
}
// Facts the consumer would observe for an unpublished child commit with this exact proposal.
export const hp60ProposalFacts=({facts,proposal,parentAuthority,authorityParent,source,ancestor})=>({...facts,
  hp60_authority_bytes:JSON.stringify(proposal),hp60_authority_parents:[authorityParent],
  hp60_parent_authority_bytes:JSON.stringify(parentAuthority),hp60_pinned_is_ancestor:ancestor,hp60_source:source});

// authority is the HP60 tooling_pin view from hp60ToolingAuthority.
export function validateHp60Continuation(d,authority,facts,action){
  const x=recordOf(d,authority),p=HP60_CONTINUATION;
  if(!x||action!==undefined&&!HP60_CONTINUATION_ACTIONS.includes(action))return null;
  fail(same(Object.keys(x).sort(),RECORD_KEYS)&&hex(x.record_sha256,64)&&hashEq(x.record_sha256,hp60RecordHash(x)),'RECORD_HASH');
  fail(x.transaction_id===p.transaction_id&&d.release_id===p.transaction_id&&x.owner_task_id===p.owner_task_id&&
    d.owner_task_id===p.owner_task_id&&x.pinned_sha===p.pinned_sha&&d.cutover.executor_exact_sha===p.pinned_sha&&
    authority.tooling_sha===p.pinned_sha&&hashEq(x.pinned_fingerprint,p.pinned_fingerprint)&&
    hashEq(x.sealed_fingerprint,p.sealed_fingerprint)&&hashEq(d.executor.sha256,p.sealed_fingerprint)&&
    hashEq(authority.executor_fingerprint,p.sealed_fingerprint)&&same(x.allowed_actions,HP60_CONTINUATION_ACTIONS),'ORIGINAL');
  fail(facts.hp60_pinned_is_ancestor===true,'NOT_ANCESTOR');
  fail(hex(x.new_sha,40)&&x.new_sha!==p.pinned_sha&&x.new_sha===facts.head&&x.new_sha===facts.remote_tooling_sha&&
    facts.clean===true&&facts.repository===REPOSITORY,'EXECUTOR');
  const s=facts.hp60_source;
  fail(hex(x.new_fingerprint,64)&&hashEq(x.new_fingerprint,s?.new_fingerprint)&&hashEq(x.pinned_fingerprint,s?.pinned_fingerprint),'FINGERPRINT');
  fail(Array.isArray(x.changed_paths)&&x.changed_paths.length>0&&same(x.changed_paths,[...new Set(x.changed_paths)].sort())&&
    x.changed_paths.every(v=>HP60_CONTINUATION_PATHS.includes(v))&&same(s.changed_paths,x.changed_paths),'SOURCE_SCOPE');
  fail(hex(x.diff_sha256,64)&&hashEq(x.diff_sha256,s.diff_sha256),'DIFF_HASH');
  fail(typeof x.reason==='string'&&x.reason.trim().length>0&&x.reason.length<=1000,'REASON');
  fail(hex(x.authority_parent,40)&&same(facts.hp60_authority_parents,[x.authority_parent]),'AUTHORITY_PARENT');
  // A later record may replace an earlier one; nothing else may differ from the parent.
  const now=JSON.parse(facts.hp60_authority_bytes),parent=JSON.parse(facts.hp60_parent_authority_bytes);
  const strip=a=>{const c=structuredClone(a);delete c?.release_admissions?.[p.transaction_id]?.executor_continuation;return c;};
  fail(same(now.release_admissions,authority.release_admissions)&&same(now.release_admissions?.[p.transaction_id]?.executor_continuation,x)&&
    parent?.release_admissions?.[p.transaction_id]&&same(strip(now),strip(parent)),'AUTHORITY_DELTA');
  return x;
}
export function assertHp60ContinuationAction(action){fail(HP60_CONTINUATION_ACTIONS.includes(action),'ACTION');}

// Bundle-open counterpart: only record paths may differ from the sealed executor tooling.
export function verifyHp60ContinuationTooling({bundle,bundleHash,producerRelease,root,toolingRoot,executorFiles,hashFile}){
  fail(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT),'ROOT');
  const releaseData=JSON.parse(fs.readFileSync(path.join(transactionPath(root,producerRelease.release_id),'release-data.json'),'utf8'));
  const d=acceptanceReleaseFromSealed(bundle,bundleHash,producerRelease,releaseData),identity=canonicalLiveAuthority(d);
  const x=identity.hp60_executor_continuation;
  fail(x&&bundle.tooling?.git_sha===x.pinned_sha&&bundle.owner_task_id===x.owner_task_id,'BUNDLE');
  assertHp60RetainedTooling(bundle,executorFiles,hashFile,x.changed_paths);return identity;
}
export function assertHp60RetainedTooling(bundle,executorFiles,hashFile,changed){
  const kept=r=>!!r&&(changed.includes(r.path)||hashEq(hashFile(r.path),r.sha256));
  fail(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>r.path===executorFiles[i]&&kept(r))&&
    bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(kept)&&kept(bundle.dashboard_caller_helper),'RETAINED_TOOLING');
  return true;
}

export function hp60ContinuationReceipt(identity){
  const x=identity?.hp60_executor_continuation;if(!x)return {};
  return {hp60_executor_continuation:{schema_version:HP60_CONTINUATION_RECEIPT_SCHEMA,record:x,record_sha256:x.record_sha256,
    authority_sha:identity.authority_sha,authority_ref:identity.authority_ref}};
}
export function verifyHp60ContinuationReceipt(receipt,d,readAuthority=sha=>out(TOOL_ROOT,['show',sha+':'+AUTHORITY_PATH]).toString('utf8')){
  const b=receipt?.hp60_executor_continuation;if(b===undefined)return true;
  const x=b?.record;
  fail(b?.schema_version===HP60_CONTINUATION_RECEIPT_SCHEMA&&x?.schema_version===HP60_CONTINUATION_SCHEMA&&
    hashEq(b.record_sha256,x.record_sha256)&&hashEq(x.record_sha256,hp60RecordHash(x))&&receipt.transaction_id===x.transaction_id&&
    d.release_id===x.transaction_id&&d.cutover?.executor_exact_sha===x.pinned_sha&&hex(b.authority_sha,40),'RECEIPT');
  fail(same(JSON.parse(readAuthority(b.authority_sha)).release_admissions?.[x.transaction_id]?.executor_continuation,x),'RECEIPT_AUTHORITY');
  return true;
}
