import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('readback',false);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const P='C:/Users/Administrator/ghost-island-production/ro-stack';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const put=(name,v)=>fs.writeFileSync(D+'/'+name,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const pkg=read('C:/Users/Administrator/.codex/visualizations/2026/10/11/01a12b50-2405-72a3-898d-9d41ab2aeb5b/e783-skill516-config-20261012/concentrated-package.json');
for(const[k,v]of Object.entries(pkg.environment)){assert.ok(['NODE_PATH','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OPTIONAL_LOCKS','GIT_NO_LAZY_FETCH'].includes(k));process.env[k]=v;}
delete process.env.GIT_INDEX_FILE;
const {loadKrmSealBinding}=await import('file:///'+S+'/ops/ro-stack/krm-release-identity.mjs');
const {verifyBundle}=await import('file:///'+S+'/ops/ro-stack/krm-release-bundle.mjs');
const {sealReleaseData,dataHash}=await import('file:///'+S+'/ops/ro-stack/krm-release-data.mjs');
const {stagesFor,adoptsStage}=await import('file:///'+S+'/ops/ro-stack/krm-executor-contract.mjs');
const {assertBundleRelease}=await import('file:///'+S+'/ops/ro-stack/krm-v2-authority.mjs');
const started=new Date().toISOString();
try{
 const seal=read(D+'/seal-execution-v2.json'),{inputs}=read(D+'/bound-inputs-capped-v2.json'),binding=loadKrmSealBinding(inputs);
 assert.equal(ref(seal.bundle).sha256,seal.sha256.toLowerCase());
 const opened=verifyBundle(seal.bundle,seal.sha256,P,false,binding),b=opened.bundle,sha=seal.sha256.toUpperCase();
 assert.equal(b.tooling.git_sha,pkg.source);
 assert.equal(b.archive_plan.objects,7615);assert.equal(b.archive_plan.references,7655);
 assert.ok(b.archive_plan.physical_bytes<=binding.contract.rollover.archive_limits.physical_bytes);
 const producer=read(inputs.releaseFile),cutover=sealReleaseData({...producer,cutover:{
  schema_version:'krm-canonical-cutover-v2',product_version:producer.release_id,executor_exact_sha:pkg.source,
  sql_identity:dataHash(b.sql),config_identity:dataHash(b.config||[]),
  web_overlay_chain:(b.predecessor.web_overlays||[]).map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256})),
  mutation_scope:[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),
  rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:dataHash(b.rollback),automatic_destructive_sql:false},
  bundle_sha256:sha}});
 assertBundleRelease(cutover,b,sha,opened.manifest,opened.bundleRoot,binding);
 put('cutover-release.json',cutover);
 const receipt={result:'SEALED_READER_AND_CUTOVER_BINDING_PASS',started,finished:new Date().toISOString(),
  bundle:ref(seal.bundle),cutover:ref(D+'/cutover-release.json'),release_digest:cutover.digest,
  producer_release:ref(inputs.releaseFile),contract:ref(inputs.contractFile),native_import:ref(inputs.buildReceipt),
  executor:pkg.source,authority_at_seal:pkg.authority,fingerprint:pkg.fingerprint,
  archive_limits:binding.contract.rollover.archive_limits,
  archive_actual:{objects:b.archive_plan.objects,references:b.archive_plan.references,physical_bytes:b.archive_plan.physical_bytes},
  web_count:b.files.length,native_count:b.native.length,config_count:b.config.length,
  source_config_amendment:b.predecessor.source_config_amendment,
  mutation_scope:cutover.cutover.mutation_scope,admission:'NOT_RUN_NAMED_AUTHORITY_REQUIRED',production_touched:false};
 put('seal-reader-receipt.json',receipt);
 console.log(JSON.stringify({result:receipt.result,bundle:receipt.bundle,cutover:receipt.cutover,
  release_digest:receipt.release_digest,archive_actual:receipt.archive_actual,mutation_scope:receipt.mutation_scope}));
}catch(e){put('seal-reader-error.json',{started,finished:new Date().toISOString(),error:e.message,stack:e.stack,production_touched:false});console.error(e.stack);process.exitCode=1;}

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
