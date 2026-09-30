#!/usr/bin/env node
// CI-824-TW: reconcile the already deployed 6b87 artifact tuple. No restart,
// binary copy, lease creation, or historical receipt rewrite is performed.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {boundedPath,digest,readJson} from './legacy-production-baseline.mjs';
import {nativeReceiptValid} from './native-promotion-contract.mjs';
import {runtimeAdapter} from './deploy-native-candidate.mjs';

const self=fileURLToPath(import.meta.url);
const production='C:\\Users\\Administrator\\ghost-island-production\\ro-stack';
const nativeRoot='C:\\Users\\Administrator\\source\\ghost-island-rathena-m1-ammo-safe-block-release-v1';
const manifestPath='C:\\Users\\Administrator\\AppData\\Local\\Temp\\m1-6b87-ci824-20260927-v2\\candidate-manifest.json';
const nativeSha='6b87b345f18049d4cbba6d68cc1fee0447f6081e';
const webSha='c514feca8042157393060c054631ab7f1c440221';
const owner='F｜M1 最終整合';
const leaseId='869f1725-dbd0-452d-b9dd-37ee79cc3f9a';
const receiptRel='.local/ro-stack/native-baseline-metadata-reconciliation-ci824.json';
const stateRel='.local/ro-stack/production-deployment-state.json';
const nativeReceiptRel='.local/ro-stack/native-promotion-receipt-6b87b345f180.json';
const amendmentRel='.local/ro-stack/native-candidate-amendment-869f1725-dbd0-452d-b9dd-37ee79cc3f9a-6b87b345f180.json';
const names=['login-server.exe','char-server.exe','map-server.exe'];
const expectedOld=['05900C070CEAD04A0310457BAF76B90CFD11E2288E134313E2D0C755B6E7B620',
  'C9907E89DF27ECB6C19340A2A8EC7C02C0E460BE3137EE194099F6D85DD8CA9D',
  '294482A656BCE8DC3374514ADFCCC4D074ADD3D4CD90FD0C070D447D02D89B0B'];
const fail=(ok,code)=>{if(!ok)throw Error(code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const target=relative=>boundedPath(production,relative);
function git(...args){const r=spawnSync('git',args,{cwd:nativeRoot,encoding:'utf8',windowsHide:true,timeout:30000});
  fail(r.status===0 && !r.error,`GIT_PROVENANCE_FAILED:${args[0]}`);return r.stdout.trim();}
function safePackage(relative){const full=path.resolve(path.dirname(manifestPath),relative);
  fail(full.startsWith(path.dirname(manifestPath)+path.sep),'PACKAGE_PATH_INVALID');return full;}

export function reconciledState(state,artifacts,receiptHash){
  const next=structuredClone(state);
  next.native_binaries=artifacts.map(x=>({path:x.path,sha256:x.sha256}));
  next.current_native_binary_sha256=artifacts.find(x=>x.path.endsWith('/map-server.exe')).sha256;
  next.native_baseline_metadata_reconciliation=receiptRel;
  next.native_baseline_metadata_reconciliation_sha256=receiptHash;
  return next;
}

export async function precheck(){
  fail(fs.realpathSync.native(production).toLowerCase()===production.toLowerCase(),'PRODUCTION_ROOT_INVALID');
  const statePath=target(stateRel),state=readJson(statePath),stateHash=digest(statePath);
  fail(state.current_native_git_sha===nativeSha && state.current_web_git_sha===webSha &&
    state.deployment_disposition==='PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' &&
    state.production_drift==='CLOSED' && state.deployment_lease==='FREE' &&
    !state.native_baseline_metadata_reconciliation,
  'BASELINE_STATE_CHANGED');
  fail(!fs.existsSync(target('.local/ro-stack/production-deployment-lease/lease.json')) &&
    !fs.existsSync(target('.local/ro-stack/post-debt-successor.pending.json')) &&
    !fs.existsSync(target(receiptRel)),'ACTIVE_TRANSACTION_OR_RECONCILIATION');
  const old=state.native_binaries;
  fail(old?.length===3 && same(old.map(x=>x.sha256),expectedOld) &&
    same(old.map(x=>x.path),names.map(x=>`.local/ro-stack/rathena/${x}`)) &&
    state.current_native_binary_sha256===expectedOld[2],'STALE_FIELDS_NOT_EXACT_EXPECTED');
  const debtPath=target(state.last_deploy_receipt),debt=readJson(debtPath);
  const closedPath=target(state.first_promotion_closed_journal),closed=readJson(closedPath);
  fail(digest(debtPath)===closed.receipt_sha256.toUpperCase() &&
    digest(closedPath)===state.first_promotion_closed_journal_sha256.toUpperCase() &&
    debt.schema_version==='ci824-open-ui-debt-v1' && debt.native_git_sha===nativeSha &&
    debt.web_git_sha===webSha && debt.native_deployment_receipt?.path===nativeReceiptRel,
  'ACCEPTED_DEPLOYMENT_CHAIN_INVALID');
  const receiptPath=target(nativeReceiptRel),native=readJson(receiptPath),receiptHash=digest(receiptPath);
  fail(receiptHash===debt.native_deployment_receipt.sha256.toUpperCase() &&
    nativeReceiptValid(native,{nativeSha,leaseId,manifestHash:native.candidate_manifest_sha256}) &&
    native.owner_task_id===owner && native.promotion_to_sha===nativeSha &&
    native.promotion_mode==='EXACT_APPROVED_RELEASE_SUCCESSOR' &&
    native.production_source_ref==='refs/heads/codex/m1-world-map-teleport-contract-v1',
  'NATIVE_DEPLOYMENT_EVENT_INVALID');
  const amendmentPath=target(amendmentRel),amendment=readJson(amendmentPath);
  fail(amendment.lease_id===leaseId && amendment.lease_owner===owner &&
    amendment.new_native_git_sha===nativeSha &&
    amendment.new_candidate_manifest?.path===manifestPath &&
    amendment.new_candidate_manifest.sha256===native.candidate_manifest_sha256 &&
    digest(manifestPath)===native.candidate_manifest_sha256,
  'NATIVE_AMENDMENT_CHAIN_INVALID');
  const manifest=readJson(manifestPath),buildPath=safePackage(manifest.build_receipt.path),build=readJson(buildPath);
  fail(manifest.native_git_sha===nativeSha && manifest.binary_sha256===native.new_binary_sha256 &&
    digest(buildPath)===native.build_receipt_sha256 &&
    build.native_git_sha===nativeSha && build.source_tree===native.production_source_tree &&
    build.tests_result==='PASS' && build.artifacts?.length===3,
  'NATIVE_BUILD_PROVENANCE_INVALID');
  fail(git('remote','get-url','origin')===manifest.canonical_repository &&
    git('show','-s','--format=%T',nativeSha)===native.production_source_tree &&
    git('ls-remote','--exit-code','origin',native.production_source_ref).split(/\s/)[0]
      ==='ac00001cb53bb013e52712329bbfae4539739380' &&
    git('merge-base','--is-ancestor',nativeSha,'ac00001cb53bb013e52712329bbfae4539739380')===''
  ,'NATIVE_GITHUB_PROVENANCE_INVALID');
  const artifacts=[];
  for(let i=0;i<names.length;i++){
    const expected=native.artifacts.find(x=>x.path===`.local/ro-stack/rathena/${names[i]}`);
    const built=build.artifacts.find(x=>x.path===names[i]);
    const packaged=safePackage(`source/${names[i]}`),live=target(expected.path);
    fail(expected && built && expected.sha256===built.sha256 &&
      digest(packaged)===expected.sha256 && digest(live)===expected.sha256,
    'NATIVE_ARTIFACT_PROVENANCE_MISMATCH');
    artifacts.push({path:expected.path,sha256:expected.sha256});
  }
  const runtime=await runtimeAdapter(production,owner,'FORENSIC_READ_ONLY')('snapshot');
  fail(runtime.pass===true && runtime.counts?.login===1 && runtime.counts?.char===1 &&
    runtime.counts?.map===1 && runtime.dashboard_pid>0 && runtime.database_pid>0 &&
    runtime.openkore_runtime_count===0 &&
    runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES',
  'CURRENT_RUNTIME_HEALTH_FAILED');
  return {state,statePath,stateHash,artifacts,runtime,
    evidence:{debt_receipt:state.last_deploy_receipt,debt_receipt_sha256:digest(debtPath),
      closed_journal:state.first_promotion_closed_journal,closed_journal_sha256:digest(closedPath),
      native_receipt:nativeReceiptRel,native_receipt_sha256:receiptHash,
      amendment:amendmentRel,amendment_sha256:digest(amendmentPath),
      candidate_manifest:manifestPath,candidate_manifest_sha256:digest(manifestPath),
      build_receipt:buildPath,build_receipt_sha256:digest(buildPath),
      native_source_sha:nativeSha,native_source_tree:native.production_source_tree,
      native_source_ref:native.production_source_ref}};
}
export async function execute(){
  throw Error('V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
  const plan=await precheck();
  const receipt={schema_version:'ci824-native-baseline-metadata-reconciliation-v1',
    decision_id:'CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:NATIVE_BASELINE_DRIFT',
    classification:'STATE_METADATA_STALE_KNOWN_AUTHORIZED_DEPLOYMENT',
    owner_task_id:owner,no_new_deployment_claim:true,runtime_restarted:false,
    source_sha:nativeSha,previous_state_sha256:plan.stateHash,
    old_native_binaries:plan.state.native_binaries,new_native_binaries:plan.artifacts,
    old_current_native_binary_sha256:plan.state.current_native_binary_sha256,
    new_current_native_binary_sha256:plan.artifacts[2].sha256,
    evidence:plan.evidence,runtime:plan.runtime,reconciled_at:new Date().toISOString()};
  const receiptPath=target(receiptRel);
  fail(digest(plan.statePath)===plan.stateHash &&
    plan.artifacts.every(x=>digest(target(x.path))===x.sha256) &&
    !fs.existsSync(receiptPath),'PREWRITE_EVIDENCE_CHANGED');
  fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  const next=reconciledState(plan.state,plan.artifacts,digest(receiptPath));
  const temporary=plan.statePath+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temporary,JSON.stringify(next,null,2)+'\n',{flag:'wx'});
  fail(digest(plan.statePath)===plan.stateHash,'PRECOMMIT_STATE_CHANGED');
  fs.renameSync(temporary,plan.statePath);
  fail(same(readJson(plan.statePath),next),'STATE_RECONCILIATION_WRITE_FAILED');
  return {result:'STATE_METADATA_RECONCILED',state_sha256:digest(plan.statePath),
    receipt:receiptRel,receipt_sha256:digest(receiptPath),native_sha:nativeSha,
    artifact_hashes:plan.artifacts.map(x=>x.sha256),runtime_restarted:false};
}
if(process.argv[1] && path.resolve(process.argv[1])===self){
  try{
    const mode=process.argv[2];
    if(mode==='--precheck'){
      const plan=await precheck();
      console.log(JSON.stringify({result:'PRECHECK_PASS',classification:'STATE_METADATA_STALE_KNOWN_AUTHORIZED_DEPLOYMENT',
        old_hashes:plan.state.native_binaries.map(x=>x.sha256),new_hashes:plan.artifacts.map(x=>x.sha256),
        receipt:plan.evidence.native_receipt,receipt_sha256:plan.evidence.native_receipt_sha256,
        state_sha256:plan.stateHash,runtime:plan.runtime.pids,production_touched:false}));
    }else if(mode==='--execute')console.log(JSON.stringify(await execute()));
    else throw Error('ARGUMENTS_REQUIRED');
  }catch(error){console.log(JSON.stringify({result:'BLOCKED',error:error.message}));process.exitCode=1;}
}
