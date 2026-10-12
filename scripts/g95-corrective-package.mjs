import {assertDeployablePath} from '../ops/ro-stack/local-ingest-policy.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash}from'node:crypto';import{execFileSync}from'node:child_process';import{pathToFileURL}from'node:url';
// Offline review package only. No release ID, lease, admission or live dispatch capability.
const [source,production,out,tooling]=process.argv.slice(2);
for(const root of [source,production,out,tooling])assertDeployablePath(root);assert.ok(source&&production&&out&&tooling,'EXPLICIT_ROOTS_REQUIRED');
for(const root of [source,production,tooling])assert.ok(!path.resolve(out).toLowerCase().startsWith(path.resolve(root).toLowerCase()+path.sep)&&path.resolve(out).toLowerCase()!==path.resolve(root).toLowerCase(),'EXTERNAL_OUTPUT_REQUIRED');
const hash=b=>createHash('sha256').update(b).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const mod=p=>import(pathToFileURL(path.join(tooling,'ops/ro-stack',p)));
const {STATE,assertFiles}=await mod('krm-executor-contract.mjs');
const {krmAsset}=await mod('krm-release-identity.mjs');
const {verifyFailedClosureTerminal}=await mod('krm-g95-failed-closure.mjs');
const tx=path.join(production,'.local/ro-stack/krm-transactions/G95_V2_GLASS_20260930T184009_a461f447');
const j=read(path.join(tx,'journal.json')),state=read(path.join(production,STATE));
assert.equal(j.status,'FAILED_CLOSED');assert.equal(j.revision,4);verifyFailedClosureTerminal(production,tx,j);
assert.equal(state.fencing_generation,15);assert.equal(state.production_drift,'CLOSED');assert.equal(state.deployment_lease,'RELEASED');assert.equal(state.pending_krm_transaction,null);
assert.equal(state.current_web_git_sha,'c8232daf7809d90a7147fd5ebaa2d4a8fd47f5c6');
const manifest=read(path.join(tx,'manifest.json')),admission=read(path.join(tx,'admission.json'));
assertFiles(production,[...admission.baseline.native,...admission.baseline.config,...admission.baseline.absent]);
const git=(...a)=>execFileSync('git',a,{cwd:source,windowsHide:true,encoding:'utf8',maxBuffer:8000000}).trim();
assert.equal(git('status','--porcelain'),'','CLEAN_EXACT_SOURCE_REQUIRED');
const allowed=git('diff','--name-only','86430f46d8ca3623af22688beeccb2277c2cf7f5','HEAD','--','ops/ro-stack/dashboard').split(/\r?\n/).filter(Boolean);
const inventory=[],changes=[],eolRetained=[];fs.mkdirSync(out,{recursive:true});
for(const old of manifest.files){assertDeployablePath(old.path);
 const file=path.join(production,old.path),exists=fs.existsSync(file),before=exists?fs.readFileSync(file):null;
 assert.equal(before?hash(before):null,old.production_preimage==='ABSENT'?null:old.production_preimage_sha256.toLowerCase(),'LIVE_PREIMAGE_DRIFT:'+old.path);
 let candidate=before;
 if(allowed.includes(old.path)) {assert.equal(old.source_class,'GIT_SOURCE');candidate=fs.readFileSync(path.join(source,old.path));}
 else if(old.source_class==='GIT_SOURCE'&&fs.existsSync(path.join(source,old.path))){
  const src=fs.readFileSync(path.join(source,old.path));
  assert.equal(src.toString().replaceAll('\r\n','\n'),before.toString().replaceAll('\r\n','\n'),'UNAUTHORIZED_SOURCE_DELTA:'+old.path);
  if(hash(src)!==hash(before))eolRetained.push(old.path);
 }
 assert.ok(candidate,'ABSENT_ROW_WITHOUT_CANDIDATE');
 const row={path:old.path,source_class:old.source_class,size:candidate.length,sha256:hash(candidate),production_preimage:exists?'PRESENT':'ABSENT',production_preimage_sha256:before?hash(before):null};
 if(old.path.endsWith('.mp4')){const pin=krmAsset(old.path);assert.ok(pin);assert.equal(old.source_class,'PRIVATE_ASSET_RELEASE');assert.equal(candidate.length,pin.size);assert.equal(hash(candidate),pin.sha256.toLowerCase());assert.deepEqual(candidate,before);row.role='INHERITED_BASELINE_ROWS';}
 if(!before || hash(candidate)!==hash(before)){
  assert.ok(allowed.includes(old.path));assert.ok(!old.path.endsWith('.mp4'));
  const change={...row,operation:before?'REPLACE':'ADD',candidate_file:'candidate/'+old.path,rollback_preimage:before?'rollback/'+old.path:'ABSENT'};changes.push(change);
  for(const [dir,bytes]of[['candidate',candidate],['rollback',before]])if(bytes){const dest=path.join(out,dir,old.path);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);}
 }
 inventory.push(row);
}
assert.equal(changes.length,allowed.length,'MUTATION_COVERAGE');assert.equal(inventory.length,manifest.files.length);
const result={schema:'g95-corrective-source-review-v1',deployable:false,reason:'SOURCE_ONLY_AWAIT_PC_EXACT_SHA_AND_FRESH_CANONICAL_RELEASE',checked_at:new Date().toISOString(),source_sha:git('rev-parse','HEAD'),source_tree:git('rev-parse','HEAD^{tree}'),accepted_product:state.current_deploy_id,accepted_web_sha:state.current_web_git_sha,consumed_fence:state.fencing_generation,expected_next_fence:state.fencing_generation+1,baseline_manifest_raw_sha256:hash(fs.readFileSync(path.join(tx,'manifest.json'))),terminal_receipt_raw_sha256:hash(fs.readFileSync(path.join(tx,'failed-closure/receipt.json'))),inventory,changes,eol_only_rows_retained_exact_live:eolRetained,assets_changed:false,native_changed:false,sql_changed:false,config_changed:false,manifest_file_count:inventory.length,web_changed_count:changes.length,inherited_mp4_count:inventory.filter(r=>r.role==='INHERITED_BASELINE_ROWS').length};
assert.equal(result.inherited_mp4_count,21);
result.next_fence_is_snapshot_only=true;result.deployment_requires_fresh_history=true;
fs.writeFileSync(path.join(out,'manifest-review.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({manifest_file_count:inventory.length,web_changed_count:changes.length,paths:changes.map(r=>r.path),inherited_mp4_count:21,assets_changed:false,eol_retained:eolRetained.length}));
