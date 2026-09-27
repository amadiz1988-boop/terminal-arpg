import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {POST_DEBT as p} from './post-debt-successor-gate.mjs';
import {boundedPath,digest,readJson} from './legacy-production-baseline.mjs';

const fail=(ok,code)=>{if(!ok)throw Error(code);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
function git(root,...args){
  const r=spawnSync('git',args,{cwd:root,windowsHide:true,maxBuffer:32*1024*1024});
  fail(r.status===0 && !r.error,`GIT_FAILED:${args[0]}`);
  return r.stdout;
}
function linesAndEnds(bytes){
  const lines=[],ends=[];let start=0;
  for(let i=0;i<bytes.length;i++){
    if(bytes[i]!==10 && bytes[i]!==13)continue;
    lines.push(bytes.subarray(start,i));
    const size=bytes[i]===13 && bytes[i+1]===10 ? 2 : 1;
    ends.push(bytes.subarray(i,i+size));i+=size-1;start=i+1;
  }
  lines.push(bytes.subarray(start));return {lines,ends};
}
export function reproduceEolLayout(gitBytes,baselineBytes){
  const source=linesAndEnds(gitBytes),baseline=linesAndEnds(baselineBytes);
  fail(source.lines.length===baseline.lines.length && source.ends.length===baseline.ends.length,
    'SEMANTIC_CONTENT_MISMATCH');
  for(let i=0;i<source.lines.length;i++)
    fail(source.lines[i].equals(baseline.lines[i]),'SEMANTIC_CONTENT_MISMATCH');
  const layout=Buffer.concat(baseline.ends.map(x=>Buffer.concat([Buffer.from([x.length]),x])));
  return {output:Buffer.concat(source.lines.flatMap((line,i)=>i<baseline.ends.length
    ? [line,baseline.ends[i]]:[line])),layoutDigest:sha(layout),normalizedEqual:true};
}
export function sourceBlob(root,commit,relative){
  const oid=git(root,'rev-parse',`${commit}:${relative}`).toString('utf8').trim();
  fail(/^[a-f0-9]{40}$/.test(oid),'GIT_BLOB_OID_INVALID');
  return {oid,bytes:git(root,'cat-file','blob',oid)};
}
export function materializedStatusPaths(root){
  const rows=git(root,'status','--porcelain=v1','--untracked-files=all').toString('utf8').trimEnd().split(/\r?\n/).filter(Boolean);
  fail(rows.every(x=>/^ M /.test(x)),'MATERIALIZED_CHECKOUT_UNEXPECTED_DIRTY');
  return rows.map(x=>x.slice(3)).sort();
}
export function baselineStateAllowsEolProof(state,pending,lease){
  const before=state?.current_native_git_sha===p.nativeBefore &&
    state.current_web_git_sha===p.webBefore && state.production_drift==='CLOSED' &&
    state.deployment_disposition==='PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' &&
    state.deployment_lease==='FREE' && !pending && !lease;
  const staged=state?.current_native_git_sha===p.nativeAfter &&
    state.current_web_git_sha===p.webBefore && state.production_drift==='OPEN' &&
    state.drift_reason==='POST_DEBT_SUCCESSOR_PENDING' &&
    state.deployment_disposition==='PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' &&
    state.deployment_lease==='ACTIVE' &&
    pending?.previous_native_sha===p.nativeBefore && pending.previous_web_sha===p.webBefore &&
    pending.target_native_sha===p.nativeAfter && pending.native_stage==='COMPLETE' &&
    pending.web_stage==='PENDING' && pending.project_control_decision_id===p.decision &&
    lease?.lease_id===pending.lease_id && lease.owner_task_id===p.owner &&
    lease.generation==='POST_DEBT_SUCCESSOR' && lease.status==='ACTIVE' &&
    lease.native_deploy_git_sha===p.nativeAfter;
  return before || staged;
}
export function acceptedBaseline(production){
  const state=readJson(boundedPath(production,'.local/ro-stack/production-deployment-state.json'));
  const pendingPath=boundedPath(production,'.local/ro-stack/post-debt-successor.pending.json');
  const leasePath=boundedPath(production,'.local/ro-stack/production-deployment-lease/lease.json');
  const pending=fs.existsSync(pendingPath)?readJson(pendingPath):null;
  const lease=fs.existsSync(leasePath)?readJson(leasePath):null;
  fail(baselineStateAllowsEolProof(state,pending,lease),
  'PRODUCTION_BASELINE_STATE_INVALID');
  const debtPath=boundedPath(production,state.last_deploy_receipt),debt=readJson(debtPath);
  const closedPath=boundedPath(production,state.first_promotion_closed_journal),closed=readJson(closedPath);
  fail(digest(debtPath)===closed.receipt_sha256.toUpperCase() &&
    digest(closedPath)===state.first_promotion_closed_journal_sha256.toUpperCase(),
  'ACCEPTED_BASELINE_RECEIPT_INVALID');
  if(pending)fail(pending.previous_debt_receipt===state.last_deploy_receipt &&
    pending.previous_debt_receipt_sha256===digest(debtPath) &&
    pending.old_journal_sha256===digest(closedPath),
  'POST_DEBT_BASELINE_LINK_CHANGED');
  const manifestPath=boundedPath(production,debt.web_build_manifest.path),manifest=readJson(manifestPath);
  fail(digest(manifestPath)===debt.web_build_manifest.sha256.toUpperCase() &&
    manifest.web_git_sha===p.webBefore && manifest.file_count===5747 && manifest.files.length===5747,
  'ACCEPTED_BASELINE_MANIFEST_INVALID');
  return {state,debt,manifest,manifestPath,byPath:new Map(manifest.files.map(x=>[x.path,x]))};
}
export function verifyPostDebtEolProof({root,production,manifest}){
  const proof=manifest.eol_materialization;
  fail(proof?.schema_version==='ci824-eol-byte-reproduction-v1' &&
    proof.decision_id==='CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:WEB_EOL_BYTE_REPRODUCTION' &&
    proof.semantic_source_sha===manifest.web_git_sha && proof.baseline_sha===p.webBefore &&
    proof.normalized_equal_count===110 && proof.baseline_hash_verified_count===110 &&
    proof.reproduced_baseline_hash_match_count===110 && proof.exact_blob_count===104 &&
    proof.mixed_eol_count===6 && proof.records?.length===110,
  'EOL_PROOF_HEADER_INVALID');
  fail(sha(Buffer.from(JSON.stringify(proof,null,2)+'\n'))===manifest.eol_materialization_receipt_sha256,
    'EOL_PROOF_RECEIPT_HASH_MISMATCH');
  const baseline=acceptedBaseline(production);
  fail(proof.baseline_manifest_sha256===digest(baseline.manifestPath),'EOL_PROOF_BASELINE_CHANGED');
  const expected=manifest.files.filter(x=>!p.webChangedPaths.includes(x.path) &&
    x.sha256.toUpperCase()===baseline.byPath.get(x.path)?.sha256.toUpperCase());
  fail(expected.length===manifest.file_count-2,'EOL_PROOF_MANIFEST_SCOPE_INVALID');
  const expectedChanged=new Set(proof.records.map(x=>x.PATH));
  fail(expectedChanged.size===110 &&
    JSON.stringify(materializedStatusPaths(root))===JSON.stringify([...expectedChanged].sort()),
  'EOL_PROOF_DIRTY_SET_INVALID');
  let exact=0,mixed=0;
  for(const row of proof.records){
    const entry=manifest.files.find(x=>x.path===row.PATH),old=baseline.byPath.get(row.PATH);
    fail(entry && old && !p.webChangedPaths.includes(row.PATH) &&
      entry.sha256.toUpperCase()===old.sha256.toUpperCase() &&
      row.BASELINE_SHA256===old.sha256.toUpperCase() && row.OUTPUT_SHA256===row.BASELINE_SHA256 &&
      row.NORMALIZED_CONTENT_EQUAL==='YES','EOL_PROOF_ROW_INVALID');
    const live=fs.readFileSync(boundedPath(production,row.PATH));
    fail(sha(live)===row.BASELINE_SHA256,'PRODUCTION_BASELINE_DRIFT');
    const {oid,bytes}=sourceBlob(root,manifest.web_git_sha,row.PATH);
    const reproduced=reproduceEolLayout(bytes,live);
    fail(oid===row.GIT_BLOB_OID && sha(bytes)===row.GIT_SOURCE_SHA256 &&
      reproduced.layoutDigest===row.EOL_LAYOUT_DIGEST &&
      sha(reproduced.output)===row.OUTPUT_SHA256 &&
      digest(boundedPath(root,row.PATH))===row.OUTPUT_SHA256,
    'EOL_PROOF_REPRODUCTION_MISMATCH');
    if(row.mode==='EXACT_GIT_BLOB' && row.GIT_SOURCE_SHA256===row.BASELINE_SHA256)exact++;
    else if(row.mode==='BASELINE_EOL_LAYOUT' && row.GIT_SOURCE_SHA256!==row.BASELINE_SHA256)mixed++;
    else fail(false,'EOL_PROOF_MODE_INVALID');
  }
  fail(exact===104 && mixed===6,'EOL_PROOF_CLASSIFICATION_INVALID');
  return {proof_file_count:110,exact_blob_count:exact,mixed_eol_count:mixed};
}
