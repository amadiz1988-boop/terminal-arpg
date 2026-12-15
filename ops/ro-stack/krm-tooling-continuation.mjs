// Generic tooling-only executor continuation. A release stays bound to its
// sealed executor_exact_sha; a newer published main may continue it only when
// every commit since then changes tooling, never release content.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {bytesHash,dataHash,same} from './krm-release-data.mjs';
const REPO_ROOT=fileURLToPath(new URL('../../',import.meta.url));

export const TOOLING_CONTINUATION_SCHEMA='krm-tooling-only-continuation-v2';
// Each schema version keeps its own frozen allowlist, so readback of a durable
// record uses the list it was admitted with. Narrowing or reinterpreting a list
// needs a new schema; an added path class keeps every admitted record valid.
// ops/ro-stack/plans/ holds operator plans (capacity, browser scenarios) read by
// tooling, never deployed bytes. scripts/storage-budget-guard.mjs and its test
// are the read-only capacity guard (the seal path pins its hash separately in
// krm-seal-capacity.mjs); the rest of scripts/ builds or admits releases.
// .gitignore and .gitattributes are not tooling: one decides which untracked
// files the clean-source check can see, the other changes checkout bytes.
const TOOLING_PATHS_V1=Object.freeze([
  /^ops\/ro-stack\/krm-[a-z0-9-]+\.mjs$/,/^ops\/ro-stack\/tests\//,/^ops\/ro-stack\/server-manager\//,
  /^ops\/ro-stack\/deployment-wrappers\//,/^ops\/ro-stack\/dashboard\/deployment-status-read-model\.mjs$/,
  /^ops\/ro-stack\/(deploy-dashboard-manifest|krm-dashboard-phase|governance-json|job-breakaway-launch|dashboard-caller-job|krm-session-runner|native-runtime-adapter|procdump-process-identity|runtime-procdump-sidecar\.lib|runtime-incident\.lib)\.ps1$/,
  /^ops\/ro-stack\/plans\//,/^scripts\/(test-)?storage-budget-guard\.mjs$/,/^scripts\/(?:check-debug-tool-evidence|test-check-debug-tool-evidence)\.mjs$/,/^docs\//,/^\.agents\//,/^\.githooks\//,/^\.github\/workflows\//,/^AGENTS\.md$/]);
const TOOLING_PATHS_V2=Object.freeze([...TOOLING_PATHS_V1,/^ops\/ro-stack\/krm-dashboard-web-only\.ps1$/]);
export const TOOLING_PATHS_BY_SCHEMA=Object.freeze({'krm-tooling-only-continuation-v1':TOOLING_PATHS_V1,[TOOLING_CONTINUATION_SCHEMA]:TOOLING_PATHS_V2});
// Release identity, admission policy and dependency pins are release content.
export const RELEASE_CONTENT_PATHS=Object.freeze(['ops/ro-stack/krm-release-identity.mjs','package-lock.json','package.json',
  'docs/project-control/canonical-deployment-tooling-v2-authority.json','docs/project-control/production-release-authority.json',
  'docs/project-control/web-manifest-safety-policy.json']);
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
const reject=(code,details)=>{const e=Error('V2_EXECUTOR_EXACT_SHA_MISMATCH');e.details={reason:code,...details};throw e;};

export function classifyToolingDiff(changedPaths,d,schema=TOOLING_CONTINUATION_SCHEMA){
  if(!Object.hasOwn(TOOLING_PATHS_BY_SCHEMA,schema))throw Error('V2_TOOLING_CONTINUATION_RECORD');
  const TOOLING_PATHS=TOOLING_PATHS_BY_SCHEMA[schema];
  const release=new Set([...(d?.changes??[]).map(r=>r.path),...RELEASE_CONTENT_PATHS].map(p=>p.toLowerCase())),rejected=[];
  for(const p of changedPaths){
    if(release.has(p.toLowerCase()))rejected.push({path:p,reason:'RELEASE_CONTENT'});
    else if(!TOOLING_PATHS.some(r=>r.test(p)))rejected.push({path:p,reason:'NOT_TOOLING'});
  }
  return {tooling_only:rejected.length===0,rejected};
}
// shortcut: the pin..HEAD binary diff is buffered (163 MB on 2026-12-16, over 64 MB since #673); stream-hash it if it nears 1 GB.
function gitRun(root,args,encoding='utf8'){
  const r=spawnSync('git',args,{cwd:root,encoding,windowsHide:true,timeout:30000,maxBuffer:1024*1024*1024});
  if(r.error)throw Error('V2_GIT_AUTHORITY_UNAVAILABLE');return r;
}
// A head is published when the remote ref equals it or already contains it.
export function headPublished(root,head,remote){
  if(!hex(head,40)||!hex(remote,40))return false;
  return head===remote||gitRun(root,['merge-base','--is-ancestor',head,remote]).status===0;
}
// Facts are read from Git only; the working copy contributes the fingerprint.
export function toolingContinuationFacts(root,pinned,head){
  if(!hex(pinned,40)||!hex(head,40)||pinned===head)return null;
  // 0 ancestor, 1 not ancestor; anything else (128: pin object absent locally) proves nothing.
  const status=gitRun(root,['merge-base','--is-ancestor',pinned,head]).status;
  if(status!==0&&status!==1)return null;
  const ancestor=status===0;
  if(!ancestor)return {pinned_sha:pinned,head_sha:head,ancestor:false,changed_paths:[],diff_sha256:null};
  const names=gitRun(root,['diff','--no-renames','--name-only',pinned,head]),diff=gitRun(root,['diff','--binary','--no-ext-diff','--no-renames',pinned,head],'buffer');
  if(names.status!==0||diff.status!==0)throw Error('V2_GIT_AUTHORITY_UNAVAILABLE');
  return {pinned_sha:pinned,head_sha:head,ancestor:true,changed_paths:names.stdout.split(/\r?\n/).filter(Boolean).sort(),diff_sha256:bytesHash(diff.stdout)};
}
// Returns null for an exact executor, a bound record for an admitted tooling-only
// continuation, and throws V2_EXECUTOR_EXACT_SHA_MISMATCH (with details) otherwise.
export function validateToolingContinuation(d,authority,facts,repository){
  const pinned=d.cutover.executor_exact_sha,exact=authority.tooling_sha===pinned&&facts.head===pinned&&
    (facts.remote_tooling_sha===pinned||facts.head_published===true)&&facts.clean===true&&facts.repository===repository;
  if(exact){if(d.executor.sha256!==facts.fingerprint)throw Error('V2_EXECUTOR_CHANGED');return null;}
  const t=facts.tooling_continuation;
  if(authority.tooling_sha!==pinned)reject('AUTHORITY_TOOLING_SHA_NOT_RELEASE_PIN',{authority_tooling_sha:authority.tooling_sha,pinned_sha:pinned});
  if(facts.clean!==true)reject('SOURCE_NOT_CLEAN',{});
  if(facts.repository!==repository)reject('REPOSITORY_CHANGED',{repository:facts.repository});
  if(facts.head!==facts.remote_tooling_sha&&facts.head_published!==true)reject('HEAD_NOT_PUBLISHED_TOOLING_REF',{head:facts.head,remote:facts.remote_tooling_sha});
  if(!t||t.pinned_sha!==pinned||t.head_sha!==facts.head)reject('CONTINUATION_FACTS_MISSING',{head:facts.head,pinned_sha:pinned});
  if(!t.ancestor)reject('PIN_NOT_ANCESTOR_OF_HEAD',{head:facts.head,pinned_sha:pinned});
  const c=classifyToolingDiff(t.changed_paths,d);
  if(!t.changed_paths.length||!c.tooling_only)reject('RELEASE_CONTENT_CHANGED',{rejected:c.rejected});
  if(!hex(facts.fingerprint,64)||!hex(t.diff_sha256,64))reject('FINGERPRINT_OR_DIFF_UNBOUND',{});
  const record={schema_version:TOOLING_CONTINUATION_SCHEMA,release_id:d.release_id,pinned_sha:pinned,
    pinned_fingerprint:d.executor.sha256,head_sha:facts.head,fingerprint:facts.fingerprint,
    changed_paths:t.changed_paths,diff_sha256:t.diff_sha256};
  return {...record,record_sha256:dataHash(record)};
}
// Readback: the record is recomputed from Git, so a receipt cannot carry an
// unprovable or widened continuation.
export function verifyToolingContinuationRecord(x,d,root=REPO_ROOT){
  if(!d)throw Error('V2_TOOLING_CONTINUATION_RECORD');
  const {record_sha256,...record}=x??{};
  if(!Object.hasOwn(TOOLING_PATHS_BY_SCHEMA,record.schema_version??'')||record_sha256!==dataHash(record)||record.release_id!==d.release_id||
    record.pinned_sha!==d.cutover.executor_exact_sha||record.pinned_fingerprint!==d.executor.sha256||!hex(record.fingerprint,64))
    throw Error('V2_TOOLING_CONTINUATION_RECORD');
  const t=toolingContinuationFacts(root,record.pinned_sha,record.head_sha);
  if(!t?.ancestor||!same(t.changed_paths,record.changed_paths)||t.diff_sha256!==record.diff_sha256||
    !classifyToolingDiff(t.changed_paths,d,record.schema_version).tooling_only)throw Error('V2_TOOLING_CONTINUATION_RECORD');
  return true;
}
// Sealed executor rows may differ only at paths the continuation changed.
export function assertContinuationRetainedTooling(bundle,executorFiles,hashFile,changedPaths){
  const changed=new Set(changedPaths),same=r=>changed.has(r.path)||hashFile(r.path)?.toUpperCase()===r.sha256?.toUpperCase();
  const sealed=new Set((bundle.executor_tooling??[]).map(r=>r.path));
  if(!bundle.executor_tooling?.length||!bundle.executor_tooling.every(same)||!executorFiles.every(p=>sealed.has(p)||changed.has(p))||
    bundle.abort_tooling?.length!==2||!bundle.abort_tooling.every(same)||!bundle.dashboard_caller_helper||!same(bundle.dashboard_caller_helper))
    throw Error('V2_TOOLING_CONTINUATION_RETAINED_TOOLING');
  return true;
}
