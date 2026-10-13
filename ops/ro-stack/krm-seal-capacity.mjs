// G8L-169: seal capacity plan builder and storage guard wrapper for the deploy run script.
// `plan` converts the archivePlanOnly output into a storage-plan-v1 seal plan. Exactly one of
// copy_plan (krm-copy-seal-plan-v1, CURRENT_BASELINE_V1) or archive_plan (finite archive,
// unchanged rule) must be present; every row keeps its real bytes and the plan's metadata
// reserve becomes extraBytes. No size-sum shortcut, no cap or guard change.
// `guard` runs the hash-pinned storage-budget-guard and writes raw stdout/stderr before any
// non-zero exit is reported; the PASS result gains plan_sha256 for v2-materialize.
//
// Run script usage (PowerShell; every path absolute, every --*-sha256 from Get-FileHash):
//   node ops/ro-stack/krm-seal-capacity.mjs plan --archive-plan $dir/archive-plan.json
//     --archive-plan-sha256 <sha> --archive-limits $limits --archive-limits-sha256 <sha>
//     --previous-bundle $prod/.local/ro-stack/krm-transactions/<predecessor>/bundle/bundle.json
//     --owner $owner --output-root $sealed --output $dir/seal-capacity-plan.json
//   node ops/ro-stack/krm-seal-capacity.mjs guard --guard $guard --guard-sha256 <sha>
//     --plan $dir/seal-capacity-plan.json --plan-sha256 <sha>
//     --result $dir/seal-capacity-result.json --raw $dir/seal-capacity-result.raw.json
//   Check $LASTEXITCODE after each call and throw only after the call returns.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {COPY_SEAL_PLAN,archiveLimits} from './krm-finite-archive.mjs';
const need=(ok,code)=>{if(!ok)throw Error('KRM_SEAL_CAPACITY_'+code);};
const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const json=v=>JSON.stringify(v,null,2)+'\n';
const safe=n=>Number.isSafeInteger(n)&&n>=0;
function pinned(file,sha256,code){
  need(typeof file==='string'&&path.isAbsolute(file)&&fs.existsSync(file)&&fs.statSync(file).isFile(),code+'_MISSING');
  const bytes=fs.readFileSync(file);need(typeof sha256==='string'&&digest(bytes)===sha256.toUpperCase(),code+'_HASH');return bytes;
}
const parse=(bytes,code)=>{try{return JSON.parse(bytes.toString('utf8').replace(/^﻿/,''));}catch{need(false,code+'_JSON');}};
function rows(files){
  need(Array.isArray(files)&&files.length>0,'FILES_REQUIRED');const seen=new Set();
  return files.map(r=>{need(typeof r?.path==='string'&&r.path&&/^[0-9a-f]{64}$/i.test(r.sha256||'')&&safe(r.bytes),'FILE_ROW');
    need(!seen.has(r.path.toLowerCase()),'DUPLICATE_PATH');seen.add(r.path.toLowerCase());
    return {path:r.path,sha256:r.sha256,bytes:r.bytes};});
}

// Returns {kind,files,extraBytes}; caps stay at the pinned archive limits for both kinds.
export function sealPlanSource(output,limits){
  need(output&&typeof output==='object'&&!Array.isArray(output),'PLAN_REQUIRED');
  const copy=output.copy_plan,archive=output.archive_plan;
  need((copy===undefined)!==(archive===undefined),copy===undefined?'PLAN_REQUIRED':'PLAN_AMBIGUOUS');
  need(output.production_touched===false&&output.output_created===false,'PLAN_ONLY_REQUIRED');
  archiveLimits(limits);
  if(archive){
    need(Array.isArray(archive.files)&&safe(archive.metadata_reserve_bytes),'ARCHIVE_PLAN_INVALID');
    for(const key of ['objects','references','physical_bytes'])need(!(archive[key]>limits[key]),'ARCHIVE_CAP_'+key);
    return {kind:'archive_plan',schema_version:archive.schema_version,files:archive.files,extraBytes:archive.metadata_reserve_bytes};
  }
  need(copy?.schema_version===COPY_SEAL_PLAN&&copy.evidence_closure==='CURRENT_BASELINE_V1','COPY_PLAN_SCHEMA');
  const files=rows(copy.files);
  need(['bundle.json','preflight.json'].every(p=>files.some(r=>r.path===p)),'COPY_PLAN_METADATA_ROWS');
  need(copy.objects===files.length&&copy.references===copy.objects&&copy.physical_bytes===files.reduce((n,r)=>n+r.bytes,0),'COPY_PLAN_TOTALS');
  need(safe(copy.metadata_reserve_bytes),'COPY_PLAN_RESERVE_REQUIRED');
  // Copy mode has no baseline references: every sealed object is one reference.
  for(const [key,value] of [['objects',copy.objects],['references',copy.objects],['physical_bytes',copy.physical_bytes]])
    need(value<=limits[key],'ARCHIVE_CAP_'+key);
  return {kind:'copy_plan',schema_version:COPY_SEAL_PLAN,files,extraBytes:copy.metadata_reserve_bytes};
}

export function buildSealCapacityPlan(a){
  const planBytes=pinned(a['archive-plan'],a['archive-plan-sha256'],'ARCHIVE_PLAN');
  const limits=parse(pinned(a['archive-limits'],a['archive-limits-sha256'],'ARCHIVE_LIMITS'),'ARCHIVE_LIMITS');
  const source=sealPlanSource(parse(planBytes,'ARCHIVE_PLAN'),limits);
  need(typeof a['previous-bundle']==='string'&&path.isAbsolute(a['previous-bundle'])&&fs.existsSync(a['previous-bundle']),'PREVIOUS_BUNDLE_MISSING');
  // A copy-mode predecessor (CURRENT_BASELINE_V1) records its write set as copy_plan.
  const previousBundle=fs.readFileSync(a['previous-bundle']),previous=parse(previousBundle,'PREVIOUS_BUNDLE');
  need(!(previous.archive_plan&&previous.copy_plan),'PREVIOUS_PLAN_AMBIGUOUS');
  const previousBytes=(previous.archive_plan||previous.copy_plan)?.physical_bytes;
  need(Number.isSafeInteger(previousBytes)&&previousBytes>0,'PREVIOUS_BYTES_UNKNOWN');
  need(typeof a.owner==='string'&&a.owner.trim(),'OWNER_REQUIRED');
  need(typeof a['output-root']==='string'&&path.isAbsolute(a['output-root'])&&!fs.existsSync(a['output-root']),'OUTPUT_ROOT_NOT_FRESH');
  return {schema:'storage-plan-v1',operation:'seal',owner:a.owner,scope:'NON_PRODUCTION',outputRoot:path.resolve(a['output-root']),
    files:source.files.map(({path,sha256,bytes})=>({path,sha256,bytes})),extraBytes:source.extraBytes,previousBytes,
    evidenceContract:'REFERENCE_ONLY_V1',referenceVerification:'PASS',
    source:{kind:source.kind,schema_version:source.schema_version,archive_plan_sha256:digest(planBytes),
      archive_limits_sha256:a['archive-limits-sha256'].toUpperCase(),previous_bundle_sha256:digest(previousBundle)}};
}

// Raw evidence is written before the exit code is judged; both outputs are create-only.
export function runCapacityGuard(a,spawn=spawnSync){
  pinned(a.guard,a['guard-sha256'],'GUARD');const planBytes=pinned(a.plan,a['plan-sha256'],'PLAN');
  for(const k of ['result','raw'])need(typeof a[k]==='string'&&path.isAbsolute(a[k])&&!fs.existsSync(a[k]),k.toUpperCase()+'_NOT_FRESH');
  const r=spawn(process.execPath,[a.guard,'--plan',a.plan],{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:64*2**20});
  const tryJson=t=>{try{return JSON.parse(t);}catch{return null;}};
  const raw={schema_version:'krm-capacity-guard-raw-v1',guard:{path:a.guard,sha256:a['guard-sha256'].toUpperCase()},
    plan:{path:a.plan,sha256:digest(planBytes)},exit:r.error?null:r.status,signal:r.signal??null,spawn_error:r.error?.message??null,
    stdout:r.stdout??'',stderr:r.stderr??'',stdout_json:tryJson(r.stdout??''),stderr_json:tryJson(r.stderr??'')};
  fs.writeFileSync(a.raw,json(raw),{flag:'wx'});
  if(raw.exit!==0||raw.stdout_json?.result!=='PASS')return {exit:raw.exit===0?2:(raw.exit??2),raw:a.raw,result:null};
  fs.writeFileSync(a.result,json({...raw.stdout_json,plan_sha256:a['plan-sha256'].toUpperCase()}),{flag:'wx'});
  return {exit:0,raw:a.raw,result:a.result};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [command,...rest]=process.argv.slice(2),a={};
    for(let i=0;i<rest.length;i+=2){need(rest[i]?.startsWith('--')&&rest[i+1]!==undefined,'ARGS');a[rest[i].slice(2)]=rest[i+1];}
    if(command==='plan'){
      need(typeof a.output==='string'&&path.isAbsolute(a.output),'OUTPUT_REQUIRED');const plan=buildSealCapacityPlan(a);
      fs.writeFileSync(a.output,json(plan),{flag:'wx'});
      console.log(JSON.stringify({result:'PLAN_WRITTEN',plan:a.output,sha256:digest(fs.readFileSync(a.output)),kind:plan.source.kind,
        files:plan.files.length,extraBytes:plan.extraBytes,previousBytes:plan.previousBytes}));
    }else if(command==='guard'){
      const r=runCapacityGuard(a);console.log(JSON.stringify(r));process.exitCode=r.exit;
    }else need(false,'COMMAND');
  }catch(e){console.error(JSON.stringify({result:'BLOCKED',errors:[e.message]}));process.exitCode=2;}
}
