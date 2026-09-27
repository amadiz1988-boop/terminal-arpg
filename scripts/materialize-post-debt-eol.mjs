#!/usr/bin/env node
// CI-824-TW: reproduce unchanged Web bytes from Git content and the accepted
// c514 deployment's line-ending layout. This is not a generic deploy path.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {POST_DEBT as p} from '../ops/ro-stack/post-debt-successor-gate.mjs';
import {admission,readManifest,receiptIdentity,verifyWebReceipt,validateHeader} from '../ops/ro-stack/web-complete-manifest.mjs';
import {boundedPath,digest,readJson} from '../ops/ro-stack/legacy-production-baseline.mjs';
import {reproduceEolLayout,sourceBlob,materializedStatusPaths} from '../ops/ro-stack/post-debt-eol-proof.mjs';

const fail=(condition,code)=>{if(!condition)throw Error(code);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
function git(root,...args){
  const result=spawnSync('git',args,{cwd:root,windowsHide:true,maxBuffer:32*1024*1024});
  fail(result.status===0 && !result.error,`GIT_FAILED:${args[0]}`);
  return result.stdout;
}
export function materialize({candidateRoot,productionRoot,beforeManifest,receiptPath,dryRun=false,resume=false}){
  const root=fs.realpathSync(candidateRoot),prod=fs.realpathSync(productionRoot);
  fail(prod.toLowerCase()==='c:\\users\\administrator\\ghost-island-production\\ro-stack',
    'PRODUCTION_ROOT_INVALID');
  fail(path.isAbsolute(receiptPath) && !path.resolve(receiptPath).toLowerCase().startsWith(root.toLowerCase()+path.sep) &&
    !path.resolve(receiptPath).toLowerCase().startsWith(prod.toLowerCase()+path.sep),
  'RECEIPT_MUST_BE_EXTERNAL');
  fail(dryRun || !fs.existsSync(receiptPath),'RECEIPT_ALREADY_EXISTS');
  const manifest=resume?readManifest(beforeManifest):admission(beforeManifest,prod).manifest;
  if(resume){
    validateHeader(manifest);
    fail(git(root,'rev-parse','HEAD').toString('utf8').trim()===manifest.web_git_sha,
      'RESUME_SOURCE_SHA_CHANGED');
  }
  fail(manifest.promotion_mode===p.mode && manifest.web_git_sha==='f9d200dfb51ae6a8c44d1341c8b94ffc6c2d219f' &&
    manifest.file_count===5747,'CANDIDATE_IDENTITY_INVALID');
  fail(manifest.files.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE').length===5107,
    'PRIVATE_ASSET_COUNT_INVALID');
  const state=readJson(boundedPath(prod,'.local/ro-stack/production-deployment-state.json'));
  fail(state.current_web_git_sha===p.webBefore && state.current_native_git_sha===p.nativeBefore &&
    state.deployment_disposition==='PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' && state.production_drift==='CLOSED',
  'PRODUCTION_BASELINE_STATE_INVALID');
  const debtPath=boundedPath(prod,state.last_deploy_receipt),debt=readJson(debtPath);
  const closed=readJson(boundedPath(prod,state.first_promotion_closed_journal));
  fail(digest(debtPath)===closed.receipt_sha256.toUpperCase() &&
    digest(boundedPath(prod,state.first_promotion_closed_journal))===state.first_promotion_closed_journal_sha256.toUpperCase(),
  'ACCEPTED_BASELINE_RECEIPT_INVALID');
  const baselinePath=boundedPath(prod,debt.web_build_manifest.path),baseline=readManifest(baselinePath);
  fail(digest(baselinePath)===debt.web_build_manifest.sha256.toUpperCase() &&
    baseline.web_git_sha===p.webBefore && baseline.file_count===5747,'ACCEPTED_BASELINE_MANIFEST_INVALID');
  verifyWebReceipt({...receiptIdentity(baseline),owner_task_id:debt.owner_task_id,lease_id:debt.lease_id,
    files:baseline.files,web_deployment_receipt:debt.web_deployment_receipt},prod);
  const old=new Map(baseline.files.map(x=>[x.path,x]));
  fail(old.size===5747 && baseline.files.every(x=>manifest.files.some(y=>y.path===x.path)),
    'BASELINE_FILESET_CHANGED');
  const different=manifest.files.filter(x=>x.sha256.toUpperCase()!==old.get(x.path)?.sha256.toUpperCase());
  const functional=different.filter(x=>p.webChangedPaths.includes(x.path));
  const eolOnly=different.filter(x=>!p.webChangedPaths.includes(x.path));
  fail(different.length===112 && functional.length===2 && eolOnly.length===110 &&
    eolOnly.every(x=>x.source_class==='GIT_SOURCE'),'EOL_SCOPE_CHANGED');
  const planned=[];
  for(const entry of eolOnly){
    const accepted=old.get(entry.path);
    const livePath=boundedPath(prod,entry.path),baselineBytes=fs.readFileSync(livePath);
    fail(sha(baselineBytes)===accepted.sha256.toUpperCase(),'PRODUCTION_BASELINE_DRIFT');
    const {oid,bytes}=sourceBlob(root,manifest.web_git_sha,entry.path);
    const sourceSha=sha(bytes);
    const reproduced=reproduceEolLayout(bytes,baselineBytes);
    const exactBlob=sourceSha===accepted.sha256.toUpperCase();
    const output=exactBlob?bytes:reproduced.output;
    fail(sha(output)===accepted.sha256.toUpperCase(),'EOL_REPRODUCTION_HASH_MISMATCH');
    planned.push({path:entry.path,target:boundedPath(root,entry.path),output,
      record:{PATH:entry.path,GIT_BLOB_OID:oid,GIT_SOURCE_SHA256:sourceSha,
        BASELINE_SHA256:accepted.sha256.toUpperCase(),EOL_LAYOUT_DIGEST:reproduced.layoutDigest,
        OUTPUT_SHA256:sha(output),NORMALIZED_CONTENT_EQUAL:'YES',mode:exactBlob?'EXACT_GIT_BLOB':'BASELINE_EOL_LAYOUT'}});
  }
  fail(planned.filter(x=>x.record.mode==='EXACT_GIT_BLOB').length===104 &&
    planned.filter(x=>x.record.mode==='BASELINE_EOL_LAYOUT').length===6,
  'EOL_CLASSIFICATION_CHANGED');
  if(dryRun)return {result:'DRY_RUN_PASS',semantic_source_sha:manifest.web_git_sha,
    normalized_equal_count:110,baseline_hash_verified_count:110,
    reproduced_baseline_hash_match_count:110,exact_blob_count:104,mixed_eol_count:6,
    production_touched:false,candidate_touched:false};
  if(!resume)for(const x of planned)fs.writeFileSync(x.target,x.output);
  for(const x of planned)fail(digest(x.target)===x.record.OUTPUT_SHA256,'MATERIALIZED_HASH_MISMATCH');
  fail(JSON.stringify(materializedStatusPaths(root))===JSON.stringify(planned.map(x=>x.path).sort()),
    'MATERIALIZED_CHECKOUT_DIRTY_SET');
  const receipt={schema_version:'ci824-eol-byte-reproduction-v1',decision_id:'CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:WEB_EOL_BYTE_REPRODUCTION',
    semantic_source_sha:manifest.web_git_sha,semantic_source_tree:git(root,'show','-s','--format=%T',manifest.web_git_sha).toString('utf8').trim(),
    baseline_sha:p.webBefore,baseline_manifest_sha256:digest(baselinePath),before_manifest_sha256:digest(beforeManifest),
    normalized_equal_count:110,baseline_hash_verified_count:110,reproduced_baseline_hash_match_count:110,
    exact_blob_count:104,mixed_eol_count:6,records:planned.map(x=>x.record)};
  fs.mkdirSync(path.dirname(receiptPath),{recursive:true});
  fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  return {receipt:receiptPath,receipt_sha256:digest(receiptPath),...Object.fromEntries([
    ['normalized_equal_count',receipt.normalized_equal_count],['baseline_hash_verified_count',receipt.baseline_hash_verified_count],
    ['reproduced_baseline_hash_match_count',receipt.reproduced_baseline_hash_match_count],
    ['exact_blob_count',receipt.exact_blob_count],['mixed_eol_count',receipt.mixed_eol_count]])};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const a=Object.fromEntries(process.argv.slice(2).flatMap((x,i,all)=>x.startsWith('--')?[[x.slice(2),all[i+1]]]:[]));
  try{console.log(JSON.stringify(materialize({candidateRoot:a['candidate-root'],productionRoot:a['production-root'],
    beforeManifest:a['before-manifest'],receiptPath:a.receipt,dryRun:a['dry-run']==='true',resume:a.resume==='true'})));}
  catch(error){console.log(JSON.stringify({result:'BLOCKED',error:error.message}));process.exitCode=1;}
}
