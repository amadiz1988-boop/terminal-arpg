import {assertDeployablePath} from './local-ingest-policy.mjs';
import {timedSync} from './krm-timing.mjs';
import {verifiedDigest} from './krm-verified-digest-cache.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {G108_HUB_CORRECTION,G108_JOB_WEB} from './krm-executor-contract.mjs';
const fail=(ok,code)=>{if(!ok)throw Error('KRM_FINITE_ARCHIVE_'+code);};
const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const json=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toUpperCase()===b.toUpperCase();
export const FINITE_ARCHIVE='krm-finite-archive-v1';
const numericHeadroom=v=>typeof v==='number'?Math.max(0,32-JSON.stringify(v).length):
  v&&typeof v==='object'?Object.values(v).reduce((n,x)=>n+numericHeadroom(x),0):0;
export function archiveLimits(limits){
  fail(limits&&Object.keys(limits).sort().join(',')==='objects,physical_bytes,references'&&
    Object.values(limits).every(n=>Number.isSafeInteger(n)&&n>0),'LIMITS_REQUIRED');return limits;
}
function assertArchiveCaps(plan,limits){
  archiveLimits(limits);for(const k of ['physical_bytes','objects','references'])fail(plan[k]<=limits[k],'CAP:'+k);
  // Approved maxima: plan accounting and source closure are verified independently.
}

// Derive only direct baseline consumers. No recursive predecessor traversal,
// complete prior install inventory or prior rollback backup is a dependency.
export function finiteBaselineRefs(...args){return timedSync('finiteBaselineRefs',()=>finiteBaselineRefsMeasured(...args));}
function finiteBaselineRefsMeasured(p,load){
  const prefix='.local/ro-stack/krm-transactions/'+p.transaction_id,base=prefix+'/bundle/',found=new Map();
  const available=new Map([...p.history,...['journal','lease','pending','state'].map(k=>p[k]),
    ...Object.values(p.terminal||{}),...(p.web_overlays||[]).flatMap(o=>Object.values(o).flat())]
    .filter(r=>r?.path&&r.sha256).map(r=>[r.original_path||r.path,r]));
  const add=(r,relative='')=>{if(!r)return;const logical=relative+(r.original_path||r.path),actual=available.get(logical);
    fail(actual&&sha(actual.sha256,r.sha256),'NECESSARY_REFERENCE:'+logical);
    const row={path:logical,sha256:r.sha256.toUpperCase()},old=found.get(logical);
    fail(!old||same(old,row),'REFERENCE_CONFLICT');found.set(logical,row);return actual;};
  const optional=logical=>{const r=available.get(logical);if(r)add(r);};
  const baseline=add({path:base+'bundle.json',sha256:p.bundle_sha256}),old=load(baseline),journal=load(add(p.journal));
  for(const k of ['lease','pending','state'])add(p[k]);for(const r of Object.values(p.terminal||{}))add(r);
  add(journal.rollback);
  for(const r of [old.preflight,old.manifest,old.baseline,old.native_build,
    ...Object.values(old.asset_component||{}),...Object.values(old.producer_binding||{})])add(r,base);
  if(old.hub_package){add(old.hub_package.manifest,base);for(const r of old.hub_package.files)add(r,base);}
  for(const ref of Object.values(journal.stages||{})){
    const stage=load(add(ref));if(stage.actual?.receipt){const receipt=load(add(stage.actual.receipt));add(receipt.job_independence);}
  }
  optional(prefix+'/acceptance.json');
  for(const name of ['attempt.json','result.json','generation.json'])optional(prefix+'/operational-recovery/'+name);
  for(const o of p.web_overlays||[]){
    for(const k of ['final_receipt','closed','lease_released','dashboard_receipt','complete_manifest'])add(o[k]);
    for(const r of o.consumed_failed_evidence||[])add(r);
    for(const name of ['acceptance.json','login-select-canonical.json'])optional('.local/ro-stack/krm-transactions/'+o.transaction_id+'/'+name);
  }
  // The two existing live amendments have exact direct proof filenames.
  if(p.transaction_id===G108_HUB_CORRECTION.transaction_id&&sha(p.bundle_sha256,G108_HUB_CORRECTION.bundle_sha256))
  for(const directory of [G108_HUB_CORRECTION.directory+'/',G108_JOB_WEB.directory+'/'])
    for(const name of ['manifest.json','intent.json','applied-journal.json','save-before.json','saved.json','stop-claim.json',
      'start-claim.json','file-0.json','file-1.json','native-start-ownership.json','generation.json','result.json',
      'reconciliation.json','failure.json','payload-claim.json','payload/web/deploy-intent.json',
      'payload/web/deploy-receipt.json','payload/web/dashboard-start-ownership.json','before/0','before/1','after/0','after/1'])
      optional(prefix+'/'+directory+name);
  const expected=[...found.values()].sort((a,b)=>a.path.localeCompare(b.path,'en'));
  const actual=[...available].map(([logical,r])=>({path:logical,sha256:r.sha256.toUpperCase()}))
    .sort((a,b)=>a.path.localeCompare(b.path,'en'));
  fail(same(actual,expected),'UNRELATED_HISTORY');return expected;
}

// Embed one self-describing plan in bundle.json. bundle.json is hashed with the
// plan key omitted; its bytes include the final embedded plan (fixed point).
function embedPlan(seal,bundle,key,build){
  const stripped={...bundle};delete stripped[key];let size=0,plan,bytes;
  // JSON numeric rendering is bounded by 32 bytes per scalar. Reserve only
  // those variable timing/count scalars and the three limit fields (256 B).
  // Immutable payloads and previous metadata receive no size multiplier.
  const metadataReserve=numericHeadroom(stripped)+numericHeadroom(JSON.parse(seal.rows.get('preflight.json').buffer))+256;
  for(let n=0;n<12;n++){
    const rows=[...seal.rows.values()].map(({path,sha256,bytes})=>({path,sha256,bytes}));
    rows.push({path:'bundle.json',sha256:digest(json(stripped)),bytes:size});rows.sort((a,b)=>a.path.localeCompare(b.path,'en'));
    plan=build(rows,metadataReserve);
    bytes=json({...stripped,[key]:plan});if(bytes.length===size)break;size=bytes.length;
  }
  fail(bytes.length===plan.files.find(r=>r.path==='bundle.json').bytes,'PLAN_SIZE_UNSTABLE');
  return {plan,bytes};
}

// One seal's exact physical write set, including governance JSON. Source files
// stay as references in memory; no staging copy is made to calculate the plan.
export class FiniteArchiveSeal {
  constructor(){this.rows=new Map();}
  add(name,row){assertDeployablePath(name);fail(typeof name==='string'&&!path.isAbsolute(name)&&!name.split('/').some(s=>!s||s==='.'||s==='..'),'PATH');
    const previous=this.rows.get(name);fail(!previous||sha(previous.sha256,row.sha256)&&previous.bytes===row.bytes,'FILE_CONFLICT');
    this.rows.set(name,{path:name,...row});return {path:name,sha256:row.sha256};}
  source(name,file,expected){assertDeployablePath(file);fail(fs.lstatSync(file).isFile()&&sha(digest(fs.readFileSync(file)),expected),'SOURCE_CHANGED');
    return this.add(name,{file,bytes:fs.statSync(file).size,sha256:expected.toUpperCase()});}
  bytes(name,bytes){bytes=Buffer.from(bytes);return this.add(name,{buffer:bytes,bytes:bytes.length,sha256:digest(bytes)});}
  value(name,value){return this.bytes(name,json(value));}
  reference(name){const row=this.rows.get(name);fail(row,'REFERENCE');return {path:name,sha256:row.sha256};}
  finish(bundle,closure,limits,{planOnly=false}={}){
    const {plan,bytes}=embedPlan(this,bundle,'archive_plan',(rows,metadataReserve)=>({schema_version:FINITE_ARCHIVE,files:rows,baseline_references:closure,
      physical_bytes:rows.reduce((n,r)=>n+r.bytes,0),objects:rows.length,references:rows.length+closure.length,
      metadata_reserve_bytes:metadataReserve,
      bundle_hash_rule:'SHA256 of bundle JSON with archive_plan omitted; bytes include the final embedded plan'}));
    if(!planOnly)assertArchiveCaps(plan,limits);
    this.bytes('bundle.json',bytes);return {bundle:JSON.parse(bytes),plan};
  }
  write(output,copy,write){assertDeployablePath(output);fail(!fs.existsSync(output),'OUTPUT_EXISTS');
    // Recheck all input bytes before creating the first output directory.
    for(const row of this.rows.values())if(row.file)fail(sha(digest(fs.readFileSync(row.file)),row.sha256)&&fs.statSync(row.file).size===row.bytes,'SOURCE_CHANGED');
    fs.mkdirSync(output,{recursive:false});for(const row of this.rows.values()){
      const target=path.join(output,row.path);if(row.file)copy(row.file,target,row.sha256);
      else {fs.mkdirSync(path.dirname(target),{recursive:true});if(row.path==='bundle.json'||row.path==='preflight.json')write(target,JSON.parse(row.buffer));
        else fs.writeFileSync(target,row.buffer,{flag:'wx'});}
    }
  }
}

// CURRENT_BASELINE_V1 copy-mode plan. Rows come from FiniteArchiveSeal, so each
// source was read and hashed in full. The plan is embedded as bundle.copy_plan
// (same fixed-point rule as archive_plan) and checked against the pinned caps.
export const COPY_SEAL_PLAN='krm-copy-seal-plan-v1';
export const COPY_CLOSURE='CURRENT_BASELINE_V1';
export function copySealPlan(seal,bundle,evidenceClosure,limits,{planOnly=false}={}){
  fail(evidenceClosure===COPY_CLOSURE,'COPY_CLOSURE');fail(seal.rows.get('preflight.json')?.buffer,'PREFLIGHT_REQUIRED');
  const {plan,bytes}=embedPlan(seal,bundle,'copy_plan',(files,metadataReserve)=>({schema_version:COPY_SEAL_PLAN,evidence_closure:evidenceClosure,files,
    physical_bytes:files.reduce((n,r)=>n+r.bytes,0),objects:files.length,references:files.length,
    metadata_reserve_bytes:metadataReserve,
    hash_rule:'SHA256 of every sealed byte; bundle.json is hashed with copy_plan omitted and its bytes include the final embedded plan'}));
  if(!planOnly)assertArchiveCaps(plan,limits);
  seal.bytes('bundle.json',bytes);return {bundle:JSON.parse(bytes),plan};
}

export function verifyFiniteArchive(...args){return timedSync('verifyFiniteArchive',()=>verifyFiniteArchiveMeasured(...args));}
function verifyFiniteArchiveMeasured(bundle,root,contract,load){
  assertDeployablePath(root);
  const key=bundle.archive_plan?'archive_plan':bundle.copy_plan?'copy_plan':null;
  fail(!(bundle.archive_plan&&bundle.copy_plan),'PLAN_AMBIGUOUS');
  if(!key){fail(!contract.rollover?.archive_limits,'PLAN_REQUIRED');return;} // Immutable old seals retain their reader.
  const plan=bundle[key];let closure=[];
  const changed=new Set([...(bundle.native||[]),...(bundle.sql||[]),...(bundle.files||[]),...(bundle.config||[])].map(r=>r.source));
  if(key==='archive_plan'){
    fail(plan.schema_version===FINITE_ARCHIVE,'SCHEMA');archiveLimits(contract.rollover?.archive_limits);
    closure=finiteBaselineRefs(bundle.predecessor,load);fail(same(closure,plan.baseline_references),'PLAN_BASELINE');
  }else{
    // Copy mode seals the full current history; it has no baseline references.
    fail(plan.schema_version===COPY_SEAL_PLAN&&plan.evidence_closure===COPY_CLOSURE&&plan.baseline_references===undefined&&
      bundle.predecessor?.evidence_closure===COPY_CLOSURE&&contract.rollover?.evidence_closure===COPY_CLOSURE,'COPY_SCHEMA');
    archiveLimits(contract.rollover?.archive_limits);
  }
  const expected=new Set(['bundle.json']);
  for(const ref of [bundle.preflight,bundle.manifest,bundle.native_build,bundle.baseline,
    ...Object.values(bundle.producer_binding||{}),...Object.values(bundle.asset_component||{}),
    ...(bundle.hub_package?[bundle.hub_package.manifest,...bundle.hub_package.files]:[])])if(ref)expected.add(ref.path);
  for(const row of [...bundle.native,...bundle.sql,...bundle.files,...bundle.config])expected.add(row.source);
  for(const row of bundle.predecessor_evidence.objects)expected.add(row.path);
  fail(same([...expected].sort(),plan.files.map(r=>r.path).sort())&&new Set(plan.files.map(r=>r.path)).size===plan.files.length,'FILE_CLOSURE');
  const stripped={...bundle};delete stripped[key];let total=0;
  fail(plan.metadata_reserve_bytes===numericHeadroom(stripped)+numericHeadroom(JSON.parse(fs.readFileSync(path.join(root,bundle.preflight.path))))+256,'METADATA_RESERVE');
  for(const row of plan.files){assertDeployablePath(row.path);fail(Number.isSafeInteger(row.bytes)&&row.bytes>=0,'FILE_SIZE');
    const file=path.resolve(root,row.path);fail(file.startsWith(path.resolve(root)+path.sep)&&fs.lstatSync(file).isFile(),'FILE_PATH');
    // bundle.json is hashed with its plan omitted; every other sealed file by its exact bytes.
    const r=row.path==='bundle.json'?{sha256:digest(json(stripped)),size:fs.statSync(file).size}:verifiedDigest(file,{changed:changed.has(row.path)});
    fail(r.size===row.bytes&&sha(r.sha256,row.sha256),'FILE_CHANGED');total+=r.size;}
  const physical=[];const visit=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);
    if(entry.isDirectory())visit(file);else {fail(entry.isFile()&&!entry.isSymbolicLink(),'FILE_TYPE');physical.push(path.relative(root,file).replaceAll('\\','/'));}}};visit(root);
  fail(same(physical.sort(),[...expected].sort()),'EXTRA_PHYSICAL_FILE');
  fail(total===plan.physical_bytes&&plan.objects===expected.size&&plan.references===expected.size+closure.length,'TOTALS');
  assertArchiveCaps(plan,contract.rollover.archive_limits);
  return {physical_bytes:total,objects:expected.size,references:expected.size+closure.length};
}
