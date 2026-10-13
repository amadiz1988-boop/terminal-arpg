// TEST-MODE ONLY live-authority seam. An isolated rehearsal supplies a temp
// tooling repository whose commits stand in for the canonical checkout and
// authority ref. Facts are read from that Git repository and judged by the
// same validateToolingAuthority as canonicalLiveAuthority; nothing here reads
// the canonical TOOL_ROOT, a remote or a Production root.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {bytesHash} from './krm-release-data.mjs';
import {validateToolingAuthority,validateCutover,canonicalLiveAuthority,assertBundleRelease,assertBundleReleaseIdentity,
  AUTHORITY_PATH,AUTHORITY_REF,REPOSITORY} from './krm-v2-authority.mjs';
import {toolingContinuationFacts,headPublished} from './krm-tooling-continuation.mjs';
import {check,read,at} from './krm-executor-contract.mjs';

export const ISOLATED_AUTHORITY_SCHEMA='krm-isolated-live-authority-v1';
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
// Ambient GIT_DIR/GIT_WORK_TREE would redirect a temp-repo command to a real repository.
export const cleanGitEnv=(env=process.env)=>Object.fromEntries(Object.entries(env).filter(([k])=>!/^GIT_/i.test(k)));
function git(root,args,encoding='utf8'){
  const r=spawnSync('git',args,{cwd:root,encoding,env:cleanGitEnv(),windowsHide:true,timeout:30000,maxBuffer:16*1024*1024});
  check(!r.error&&r.status===0,'V2_GIT_AUTHORITY_UNAVAILABLE');return r.stdout;
}
export function isolatedToolingRoot(root){
  check(typeof root==='string'&&path.isAbsolute(root)&&fs.existsSync(root),'KRM_ISOLATED_AUTHORITY_ROOT');
  const real=fs.realpathSync.native(root),tmp=fs.realpathSync.native(os.tmpdir());
  check(real.toLowerCase().startsWith(tmp.toLowerCase()+path.sep)&&!real.toLowerCase().includes('ghost-island-production'),
    'KRM_ISOLATED_AUTHORITY_ROOT');
  return real;
}
// t = {schema_version, tooling_root, authority_sha, remote_tooling_sha, fingerprint}
export function isolatedLiveAuthority(d,t){
  check(t?.schema_version===ISOLATED_AUTHORITY_SCHEMA&&hex(t.authority_sha,40)&&hex(t.remote_tooling_sha,40)&&hex(t.fingerprint,64),
    'KRM_ISOLATED_AUTHORITY_INPUT');
  const root=isolatedToolingRoot(t.tooling_root),bytes=git(root,['show',t.authority_sha+':'+AUTHORITY_PATH],'buffer');
  const facts={repository:REPOSITORY,head:git(root,['rev-parse','HEAD']).trim(),remote_tooling_sha:t.remote_tooling_sha,
    clean:git(root,['status','--porcelain=v1','--untracked-files=all']).trim()==='',fingerprint:t.fingerprint};
  facts.tooling_continuation=toolingContinuationFacts(root,d.cutover?.executor_exact_sha,facts.head);
  facts.head_published=headPublished(root,facts.head,facts.remote_tooling_sha);
  return {...validateToolingAuthority(d,JSON.parse(bytes.toString('utf8')),facts),authority_sha:t.authority_sha,authority_ref:AUTHORITY_REF,
    executor_fingerprint:facts.fingerprint,authority_file_sha256:bytesHash(bytes)};
}
// Executor authority for one entry: canonical live authority in Production; in
// test mode only the isolated seam (or none, for historical fixtures).
export const executorAuthority=(d,testMode,isolated)=>!testMode?canonicalLiveAuthority(d):isolated?isolatedLiveAuthority(d,isolated):null;
// The isolated seam binds sealed release identity; producer-binding predecessor
// lineage is proven by the canonical path only (reported as not covered).
export function assertExecutorBundleRelease(isolated,d,opened,bundleHash){
  if(isolated)assertBundleReleaseIdentity(validateCutover(d),opened.bundle,bundleHash,opened.manifest);
  else assertBundleRelease(d,opened.bundle,bundleHash,opened.manifest,opened.bundleRoot,opened.binding);
}
// Binds a transaction's sealed release data into the executor context.
export function bindTransactionRelease(ctx,j,opened,isolated){
  const {txRoot,transactionId,testMode}=ctx;
  if(testMode&&!fs.existsSync(at(txRoot,'release-data.json')))return;
  check(!isolated||testMode,'KRM_INJECTION_TEST_ONLY');
  const d=validateCutover(read(at(txRoot,'release-data.json'))),authority=executorAuthority(d,testMode,isolated);
  if(authority)ctx.executionAuthority=authority;
  assertExecutorBundleRelease(isolated,d,opened,j.bundle_sha256);
  check(d.release_id===transactionId&&d.owner_task_id===j.owner_task_id&&
    j.lease.release_manifest_digest===d.digest&&j.lease.executor_sha===d.cutover.executor_exact_sha,'V2_SEALED_IDENTITY_CHANGED');
  ctx.v2ReleaseData=d;
}
