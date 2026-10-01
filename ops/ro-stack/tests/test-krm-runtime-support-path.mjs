import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {fixture} from './krm-release-data-fixture.mjs';
import {sealReleaseData,validateReleaseData,fixedExecutorIdentity,compositePredecessor,assertReleaseScope} from '../krm-release-data.mjs';
import {WEB_RUNTIME_SOURCE_CLASSES,webRuntimeSourceClass} from '../web-runtime-source-policy.mjs';
import {manifestDigest,validateHeader,validateFiles,mutationRows} from '../web-complete-manifest.mjs';
import {runtimeClosure} from '../manifest-runtime-closure.mjs';
import {executeG95} from '../krm-web-only-executor.mjs';
import {at,hash,read,STATE} from '../krm-executor-contract.mjs';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';

const root=fileURLToPath(new URL('../../..',import.meta.url));
const support='ops/ro-stack/dashboard-db.mjs';
const entry='ops/ro-stack/dashboard.mjs';
const policy=WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT;
const formatterSha='3b51746a1201ceb56673d7e452c56527fc7815a1';
const put=(f,s)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,windowsHide:true,maxBuffer:16*1024*1024});
  assert.equal(r.status,0,String(r.stderr));return r.stdout;};
const formatter=git('cat-file','--filters',formatterSha+':'+support);
const prefix=formatter.toString().split('export function isRetryableDatabaseError')[0]
  .replace("import mysql from 'mysql2/promise';",'').replace('export function formatMysqlResult','function formatMysqlResult');
const format=runInNewContext(prefix+';formatMysqlResult',{Buffer});
const header={fieldCount:0,affectedRows:1,insertId:0};
const inputs={
  accepted_1:{input:[header,[[1,3,2]]],expected:'1\t3\t2'},
  rejected:{input:[header,[[0,3,2]]],expected:'0\t3\t2'},
  normal_result:{input:[[1,'two',null]],expected:'1\ttwo\tNULL'},
  header_first_result:{input:[header,header,[[1]],header],expected:'1'},
  empty_result:{input:[],expected:''},
  malformed_result:{input:{unexpected:'not rows'},expected:''},
  unexpected_shape:{input:[header,null,'unexpected'],expected:''},
};
function sync(f){
  f.m.release_data=sealReleaseData(f.m.release_data);
  f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
  f.m.total_payload_bytes=f.m.files.reduce((n,r)=>n+r.size,0);
  f.m.file_count=f.m.files.length;f.m.manifest_digest=manifestDigest(f.m);
  f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
}
function evidence(f,phase){
  const d=f.m.release_data;
  const source_log={path:at(f.stage,'formatter-source.log')};
  put(source_log.path,JSON.stringify({scope:'ISOLATED_SOURCE',cases:inputs}));source_log.sha256=hash(source_log.path);
  const cases=Object.fromEntries(Object.entries(inputs).map(([k,v])=>{
    const actual=format(v.input);assert.equal(actual,v.expected);return [k,{pass:true,actual,expected:v.expected}];
  }));
  const e={schema_version:policy.evidence_schema,phase,release_id:d.release_id,owner_task_id:d.owner_task_id,
    web_sha:d.sources.web.sha,manifest_digest:d.digest,path:support,
    formatter_sha256:d.changes.find(x=>x.path===support).after_sha256,cases,source_log};
  if(phase==='live'){
    const api={schema_version:'dashboard-formatter-readback-v1',release_id:d.release_id,owner_task_id:d.owner_task_id,
      manifest_digest:d.digest,formatter_sha256:e.formatter_sha256,execution:'READ_ONLY',
      registration_retried:false,autofarm_identity_created:false,observed_at:new Date().toISOString(),
      accepted:{observed:true,accepted:true,request_id:'ISOLATED_ACCEPT',readback:'accepted=1'},
      rejected:{observed:true,accepted:false,request_id:'ISOLATED_REJECT',readback:'accepted=0'}};
    e.api_readback={path:f.write(f.stage,'formatter-api.json',api)};
    e.api_readback.sha256=hash(e.api_readback.path);
  }
  const file=f.write(f.stage,'formatter-'+phase+'.json',e);
  const reportFile=phase==='source'?f.args.testsFile:f.args.acceptanceFile;
  const r=read(reportFile);r.evidence=r.evidence.filter(x=>x.kind!==policy.evidence_schema);
  r.evidence.push({kind:policy.evidence_schema,path:file,sha256:hash(file)});
  f.write(f.stage,path.basename(reportFile),r);
  f.args[phase==='source'?'testsSha256':'acceptanceSha256']=hash(reportFile);
  return {file,e,r,reportFile};
}
async function ready(t){
  const f=await fixture(t);
  // Make the existing complete fixture real parser input, retaining all private bytes.
  for(const r of f.m.files.filter(x=>x.source_class==='GIT_SOURCE')){
    put(at(f.stage,r.path),r.path.endsWith('.html')?'<!doctype html><p>fixture</p>':
      r.path.endsWith('.css')?'body { color: blue; }':'export const fixture = true;');
    if(!f.profile.paths.includes(r.path))put(at(f.root,r.path),fs.readFileSync(at(f.stage,r.path)));
    r.sha256=hash(at(f.stage,r.path));r.candidate_sha256=r.sha256;r.size=fs.statSync(at(f.stage,r.path)).size;
    if(!f.profile.paths.includes(r.path)){
      r.production_preimage_sha256=r.sha256;f.b.baseline.find(x=>x.path===r.path).sha256=r.sha256;
    }
  }
  const addRow=(p,before,after,changed)=>{
    put(at(f.root,p),before);put(at(f.stage,p),after);
    const pre=hash(at(f.root,p)),post=hash(at(f.stage,p));
    f.b.baseline.push({path:p,sha256:pre,source_class:'GIT_SOURCE'});
    f.m.files.push({path:p,relative_path:p,sha256:post,candidate_sha256:post,size:Buffer.byteLength(after),
      source_class:'GIT_SOURCE',production_preimage:'PRESENT',production_preimage_sha256:pre});
    if(changed){f.profile.paths=[...f.profile.paths,p];f.profile.replaced=[...f.profile.replaced,p];}
  };
  addRow(support,'export function createDashboardDatabase(){}\n',formatter,true);
  const importLine="import { createDashboardDatabase } from './dashboard-db.mjs';\n";
  assert.ok(fs.readFileSync(at(root,entry),'utf8').includes(importLine.trim()));
  addRow(entry,importLine,importLine,false);
  f.configure('V2_FORMATTER',formatterSha);
  sync(f);evidence(f,'source');
  delete f.adapter.closure; // Run the real AST dependency graph in admission.
  return f;
}
const runPS=(f,...args)=>spawnSync('powershell.exe',['-NoProfile','-File',at(root,'ops/ro-stack/deploy-dashboard-manifest.ps1'),
  '-TestMode','-Manifest',f.args.manifestFile,'-ProductionRoot',f.root,'-OwnerTaskId',f.args.owner,...args],
  {encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:60000});
const success=r=>{assert.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout);};
const metadata=p=>{
  const command="$f=Get-Item -LiteralPath '"+p.replaceAll("'","''")+"'; [ordered]@{sddl=(Get-Acl -LiteralPath $f.FullName).Sddl;modified=$f.LastWriteTimeUtc.Ticks;created=$f.CreationTimeUtc.Ticks;attributes=[int]$f.Attributes}|ConvertTo-Json";
  const r=spawnSync('powershell.exe',['-NoProfile','-Command',command],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:15000});
  return success(r);
};

test('A exact runtime support path is accepted as GIT_SOURCE by fixed policy',async t=>{
  const f=await ready(t);assert.equal(webRuntimeSourceClass(support),'DASHBOARD_WEB_RUNTIME_SUPPORT');
  assert.equal(validateReleaseData(f.m.release_data).kind,'WEB_ONLY');
  assert.deepEqual(policy.paths,[support]);assert.ok(fixedExecutorIdentity(root).files.some(r=>r.path==='ops/ro-stack/web-runtime-source-policy.mjs'));
  assert.notEqual(fixedExecutorIdentity(root).sha256,'76B6FF6D3E079BA3603DA70C63D0CF2A58379C519625292BE39F12E2EF2E3063');
  const diagnostic=spawnSync(process.execPath,[at(root,'ops/ro-stack/diagnose-web-runtime-support-path.mjs')],{encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(diagnostic.status,0,diagnostic.stderr);assert.equal(JSON.parse(diagnostic.stdout).result,'PASS');
});
test('B arbitrary siblings traversal absolute case collision duplicate inventory reject',async t=>{
  const f=await ready(t);
  for(const p of ['ops/ro-stack/random.mjs','ops/ro-stack/foo.js','ops/ro-stack/secrets.json',
    'ops/ro-stack/deploy-dashboard-manifest.ps1','ops/ro-stack/krm-release-data.mjs',
    'ops/ro-stack/Dashboard-db.mjs','../escape','C:/escape','/absolute']){
    const d=structuredClone(f.m.release_data);d.changes.find(r=>r.path===support).path=p;
    d.inventory.find(r=>r.path===support).path=p;
    assert.throws(()=>validateReleaseData(sealReleaseData(d)),/BOUNDARY|PATH_INVALID/);
  }
  for(const p of [support,support.toUpperCase()]){
    const d=structuredClone(f.m.release_data);d.inventory.push({...d.inventory.find(r=>r.path===support),path:p});
    assert.throws(()=>validateReleaseData(sealReleaseData(d)),/INVENTORY_COLLISION/);
  }
});
test('C existing dashboard paths and unchanged acceptance profile remain valid',async t=>{
  const f=await fixture(t);assert.doesNotThrow(()=>validateReleaseData(f.m.release_data));
  assert.deepEqual(f.m.release_data.acceptance,{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']});
});
test('D complete inventory preimage tombstones and source class fail closed',async t=>{
  const f=await ready(t);assert.doesNotThrow(()=>validateHeader(f.m));assert.ok(mutationRows(f.m).some(x=>x.path===support));
  const saved=structuredClone(f.m.release_data);
  for(const c of ['PRIVATE_ASSET_RELEASE','NATIVE_BINARY']){
    const d=structuredClone(saved);d.inventory.find(r=>r.path===support).source_class=c;
    assert.throws(()=>validateReleaseData(sealReleaseData(d)),/BOUNDARY/);
  }
  f.m.release_data.inventory.pop();sync(f);
  assert.throws(()=>assertReleaseScope(f.m,{...f.b,owner:f.args.owner,native_sha:f.b.release.native_sha,asset_sha:f.b.release.asset_sha}),/COMPLETE|PAYLOAD/);
});
test('E exact Git materialization and full preimage checks',async t=>{
  const f=await ready(t);
  assert.deepEqual(fs.readFileSync(at(f.stage,support)),formatter);
  const expected={paths:f.m.files.map(r=>r.path),tracked:new Set(f.m.files.filter(r=>r.source_class==='GIT_SOURCE').map(r=>r.path)),
    assets:new Map(f.m.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>[r.path,r]))};
  assert.equal(validateFiles(f.m,{candidateRoot:f.stage,productionRoot:f.root,expected}).PRESTAGE_COMPLETE,true);
  fs.appendFileSync(at(f.stage,support),' ');assert.throws(()=>validateFiles(f.m,{candidateRoot:f.stage,productionRoot:f.root,expected}),/HASH_MISMATCH/);
});
test('F actual runtime import closure includes support and rejects missing dependency',async t=>{
  const f=await ready(t),r=runtimeClosure(f.m,f.stage,f.root,true);
  assert.equal(r.runtime_delivery_closure,true,JSON.stringify(r.errors));
  assert.ok(r.dependencies.some(x=>x.target_path===support&&x.source_path===entry&&x.kind==='module'));
  fs.unlinkSync(at(f.stage,support));assert.equal(runtimeClosure(f.m,f.stage,f.root,true).runtime_delivery_closure,false);
});
test('G H isolated PowerShell deploy and rollback restore exact support preimage and metadata',async t=>{
  const f=await ready(t),before=fs.readFileSync(at(f.root,support)),meta=metadata(at(f.root,support));
  const output=success(runPS(f,'-Deploy')),r=read(output.receipt);
  assert.deepEqual(fs.readFileSync(at(f.root,support)),formatter);
  assert.notEqual(r.dashboard_pid_before,r.dashboard_pid_after);
  assert.deepEqual(r.native_pids_before,r.native_pids_after);
  const rollback=read(success(runPS(f,'-Rollback','-ReceiptPath',output.receipt)).receipt);
  assert.equal(rollback.result,'PREIMAGE_RESTORED');assert.deepEqual(fs.readFileSync(at(f.root,support)),before);
  assert.deepEqual(metadata(at(f.root,support)),meta);
});
test('I hash drift and reparse path rejected by real PowerShell gate',async t=>{
  const f=await ready(t);fs.appendFileSync(at(f.stage,support),'bad');
  const bad=runPS(f,'-Precheck');assert.notEqual(bad.status,0);assert.match(bad.stdout,/HASH/);
  put(at(f.stage,support),formatter);
  const original=at(f.stage,'ops/ro-stack/dashboard'),link=at(f.stage,'ops/ro-stack/real-dashboard');
  fs.renameSync(original,link);fs.symlinkSync(link,original,'junction');
  const reparse=runPS(f,'-Precheck');assert.notEqual(reparse.status,0);assert.match(reparse.stdout,/REPARSE/);
});
test('J PowerShell rollback rejects metadata drift and preserves recovery evidence',async t=>{
  const f=await ready(t),r=success(runPS(f,'-Deploy'));
  const file=path.join(path.dirname(r.receipt),'backup',support+'.metadata.json');fs.appendFileSync(file,' ');
  const bad=runPS(f,'-Rollback','-ReceiptPath',r.receipt);
  assert.notEqual(bad.status,0);assert.match(bad.stdout,/METADATA|TIME|DRIFT/);
});
for(const [letter,field] of [['K','native_changed'],['L','sql_changed'],['M','config_changed'],['N','assets_changed']])
test(letter+' '+field+' rejected before claim',async t=>{
  const f=await ready(t);f.m.web_only_governance[field]=true;sync(f);evidence(f,'source');
  await assert.rejects(f.admit,/NON_WEB_MUTATION/);
  assert.equal(read(at(f.root,STATE)).fencing_generation,13);
});
test('O old V2 acceptance remains readable and executable with original evidence',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();await f.finish();
  assert.equal(read(at(f.root,STATE)).current_deploy_id,'V2_ONE');
});
test('P consumed failed transaction fence 15 derives 16 without promoting failed product',async t=>{
  const f=await ready(t),p=structuredClone(f.m.release_data.predecessor);
  p.transaction.fence=15;p.transaction.status='FAILED_CLOSED';
  const next=compositePredecessor(p);assert.equal(next.next_fence,16);
  assert.equal(next.product.deploy_id,p.product.deploy_id);assert.equal(next.product.fence,12);
});
test('Q formatter evidence additive source/live contract rejects omissions drift and weakened Browser gates',async t=>{
  const f=await ready(t);
  const source=evidence(f,'source');source.r.evidence=source.r.evidence.filter(x=>!x.kind);
  f.write(f.stage,'tests.json',source.r);f.args.testsSha256=hash(f.args.testsFile);
  await assert.rejects(f.admit,/FORMATTER_CONTRACT_REQUIRED/);evidence(f,'source');
  await f.admit();await f.apply();f.accept();
  await assert.rejects(f.finish,/FORMATTER_CONTRACT_REQUIRED/);
  const live=evidence(f,'live');delete live.e.cases.rejected;
  f.write(f.stage,path.basename(live.file),live.e);live.r.evidence.find(x=>x.kind).sha256=hash(live.file);
  f.write(f.stage,'acceptance.json',live.r);f.args.acceptanceSha256=hash(f.args.acceptanceFile);
  await assert.rejects(f.finish,/FORMATTER_CASES/);
  const good=evidence(f,'live');good.r.mobile.pass=false;f.write(f.stage,'acceptance.json',good.r);
  f.args.acceptanceSha256=hash(f.args.acceptanceFile);await assert.rejects(f.finish,/LIVE_ACCEPTANCE/);
  f.accept();const api=evidence(f,'live');fs.appendFileSync(api.e.api_readback.path,' ');
  await assert.rejects(f.finish,/FORMATTER_EVIDENCE_CHANGED/);
  evidence(f,'live');await f.finish();assert.equal(read(at(f.root,STATE)).current_deploy_id,'V2_FORMATTER');
});
test('support preflight remains deterministic and DB Native Asset identities remain immutable',async t=>{
  const f=await ready(t),before=hash(at(f.root,STATE));
  assert.deepEqual(f.preflight(),f.preflight());assert.equal(hash(at(f.root,STATE)),before);
  for(const mutate of [d=>d.database.policy='EXPAND',d=>d.database.schema_after='0'.repeat(64),
    d=>d.sources.native.sha='0'.repeat(40),d=>d.sources.assets.sha='0'.repeat(40)]){
    const d=structuredClone(f.m.release_data);mutate(d);assert.throws(()=>validateReleaseData(sealReleaseData(d)),/WEB_ONLY_BOUNDARY/);
  }
});
test('PowerShell rejects sibling and traversal manifests before mutation',async t=>{
  const f=await ready(t),saved=structuredClone(f.m),before=hash(at(f.root,STATE));
  for(const p of ['ops/ro-stack/random.mjs','../escape','C:/escape','/absolute']){
    f.m=structuredClone(saved);
    for(const rows of [f.m.files,f.m.release_data.inventory,f.m.release_data.changes]){
      const row=rows.find(r=>r.path===support);row.path=p;if('relative_path' in row)row.relative_path=p;
    }
    sync(f);const r=runPS(f,'-Precheck');assert.notEqual(r.status,0);assert.match(r.stdout,/BOUNDARY|PATH_INVALID/);
  }
  assert.equal(hash(at(f.root,STATE)),before);
});
test('support ADD and DELETE tombstones round trip through the same PowerShell engine',async t=>{
  for(const operation of ['ADD','DELETE'])await t.test(operation,async t=>{
    const f=await ready(t),row=f.m.files.find(r=>r.path===support),before=fs.readFileSync(at(f.root,support));
    // A deletion is legal only if the retained runtime graph no longer imports it.
    const entryRow=f.m.files.find(r=>r.path===entry);
    put(at(f.root,entry),'export const isolated = true;');put(at(f.stage,entry),'export const isolated = true;');
    entryRow.sha256=hash(at(f.stage,entry));entryRow.candidate_sha256=entryRow.sha256;
    entryRow.production_preimage_sha256=entryRow.sha256;entryRow.size=fs.statSync(at(f.stage,entry)).size;
    f.b.baseline.find(r=>r.path===entry).sha256=entryRow.sha256;
    if(operation==='ADD'){
      fs.unlinkSync(at(f.root,support));row.production_preimage='ABSENT';row.production_preimage_sha256=null;
      f.b.baseline=f.b.baseline.filter(r=>r.path!==support);
    }else{
      f.m.files=f.m.files.filter(r=>r.path!==support);fs.unlinkSync(at(f.stage,support));
    }
    f.configure('V2_FILES_'+operation,formatterSha);
    if(operation==='DELETE'){
      const tombstone={path:support,operation:'DELETE',before_sha256:row.production_preimage_sha256,after_sha256:null};
      f.m.release_data.changes.push(tombstone);f.m.removed_files=[tombstone];
    }
    sync(f);
    const r=success(runPS(f,'-Deploy'));
    assert.equal(fs.existsSync(at(f.root,support)),operation==='ADD');
    success(runPS(f,'-Rollback','-ReceiptPath',r.receipt));
    assert.equal(fs.existsSync(at(f.root,support)),operation==='DELETE');
    if(operation==='DELETE')assert.deepEqual(fs.readFileSync(at(f.root,support)),before);
  });
});
test('formatter contract rejects wrong identity cases source proof and live readback assertions',async t=>{
  const f=await ready(t);
  for(const mutate of [e=>e.release_id='old',e=>e.manifest_digest='0'.repeat(64),e=>e.formatter_sha256='0'.repeat(64),
    e=>e.cases.rejected.pass=false,e=>e.cases.accepted_1.actual='wrong',e=>delete e.source_log]){
    const item=evidence(f,'source');mutate(item.e);f.write(f.stage,path.basename(item.file),item.e);
    item.r.evidence.find(x=>x.kind).sha256=hash(item.file);f.write(f.stage,'tests.json',item.r);
    f.args.testsSha256=hash(f.args.testsFile);await assert.rejects(f.admit,/FORMATTER/);
  }
  evidence(f,'source');await f.admit();await f.apply();f.accept();
  for(const mutate of [a=>a.execution='MUTATION',a=>a.registration_retried=true,a=>a.autofarm_identity_created=true,
    a=>a.rejected.accepted=true,a=>a.accepted.observed=false,a=>a.release_id='old']){
    const item=evidence(f,'live'),api=read(item.e.api_readback.path);mutate(api);
    f.write(f.stage,'formatter-api.json',api);item.e.api_readback.sha256=hash(item.e.api_readback.path);
    f.write(f.stage,path.basename(item.file),item.e);item.r.evidence.find(x=>x.kind).sha256=hash(item.file);
    f.write(f.stage,'acceptance.json',item.r);f.args.acceptanceSha256=hash(f.args.acceptanceFile);
    await assert.rejects(f.finish,/FORMATTER_API_READBACK/);
  }
});
