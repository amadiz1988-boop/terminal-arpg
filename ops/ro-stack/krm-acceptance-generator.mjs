// G8L-169: produce krm-acceptance-v1 for a Native KRM transaction from real observations.
// Production is read only (journal, bundle, lease). Every gate result is derived from
// hash-pinned raw TEST_PLAYER evidence; nothing is written unless the existing
// verifyAcceptanceGates accepts the result. user_visual stays NOTIFICATION_ONLY unless a
// real user observation record is supplied.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {verifyAcceptanceGates} from './krm-executor-contract.mjs';
import {KRM_LEASE} from './krm-successor-contract.mjs';
import {ignoredConsoleValid} from './krm-player-browser-evidence.mjs';
export const ACCEPTANCE_SCHEMA='krm-acceptance-v1';
export const FUNCTIONAL_OBSERVATION='krm-functional-observation-v1';
export const BROWSER_OBSERVATION='krm-browser-observation-v1';
export const USER_VISUAL_OBSERVATION='krm-user-visual-observation-v1';
export const VIEWPORTS=Object.freeze({desktop:{width:1440,height:1000},mobile:{width:390,height:844}});
const PERFORMANCE=['api_p50_ms','api_p95_ms','long_task_count','fps_min','memory_mb'];
const need=(ok,code)=>{if(!ok)throw Error('KRM_ACCEPTANCE_GENERATOR_'+code);};
const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const json=v=>JSON.stringify(v,null,2)+'\n';
const production=p=>path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production');
const parse=b=>JSON.parse(b.toString('utf8').replace(/^﻿/,''));
function pinned(file,sha256,code){
  need(typeof file==='string'&&path.isAbsolute(file)&&!production(file)&&fs.existsSync(file)&&fs.lstatSync(file).isFile()&&
    /^[a-f0-9]{64}$/i.test(sha256||''),code);
  const bytes=fs.readFileSync(file);need(sha(bytes)===sha256.toUpperCase(),code+'_CHANGED');return {file,bytes,value:parse(bytes)};
}
const checksPass=c=>Array.isArray(c)&&c.length>0&&new Set(c.map(x=>x?.id)).size===c.length&&
  c.every(x=>typeof x.id==='string'&&x.id&&x.pass===true&&x.observed!==undefined&&x.observed!==null);
const testPlayer=o=>o?.account?.role==='TEST_PLAYER'&&typeof o.account.id==='string'&&o.account.id.length>0&&o.account.gm!==true;
// Read-only binding to the live APPLIED transaction, its sealed bundle and the owned lease.
export function readTransaction(root,tx,leaseId,fence){
  need(path.isAbsolute(root||'')&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(tx||'')&&Number.isSafeInteger(fence),'TRANSACTION_ARGS');
  const dir=path.join(root,'.local/ro-stack/krm-transactions',tx),read=f=>{const b=fs.readFileSync(f);return {bytes:b,value:parse(b)};};
  const journal=read(path.join(dir,'journal.json')).value,bundle=read(path.join(dir,'bundle/bundle.json')),lease=read(path.join(root,KRM_LEASE)).value;
  need(journal.transaction_id===tx&&journal.status==='APPLIED'&&journal.lease_id===leaseId&&journal.fencing_generation===fence&&
    sha(bundle.bytes)===String(journal.bundle_sha256).toUpperCase(),'JOURNAL_BINDING');
  need(lease.lease_id===leaseId&&lease.transaction_id===tx&&lease.status==='ACTIVE'&&lease.fencing_generation===fence&&
    String(lease.bundle_sha256).toUpperCase()===sha(bundle.bytes),'LEASE_BINDING');
  const r=bundle.value.release;
  need([r?.web_sha,r?.native_sha,r?.asset_sha].every(x=>/^[a-f0-9]{40}$/.test(x||'')),'RELEASE_IDENTITY');
  return {transaction_id:tx,lease_id:leaseId,fence,bundle_sha256:sha(bundle.bytes),
    release:{web_sha:r.web_sha,native_sha:r.native_sha,asset_sha:r.asset_sha}};
}
const bound=(o,t)=>o?.transaction_id===t.transaction_id&&o.lease_id===t.lease_id&&
  JSON.stringify(o.release)===JSON.stringify(t.release);
export function functionalProof(raw,t,required){
  const o=raw.value,ids=new Set((o.checks||[]).map(x=>x?.id));
  need(o.schema_version===FUNCTIONAL_OBSERVATION&&bound(o,t)&&testPlayer(o),'FUNCTIONAL_IDENTITY');
  need(Array.isArray(required)&&required.length>0&&required.every(id=>ids.has(id)),'FUNCTIONAL_REQUIRED_CHECKS');
  need(PERFORMANCE.every(k=>Number.isFinite(o.performance?.[k])),'PERFORMANCE_NOT_MEASURED');
  const pass=checksPass(o.checks);
  return {pass,release:t.release,transaction_id:t.transaction_id,account:{role:'TEST_PLAYER',id:o.account.id},
    required_checks:[...required],checks:o.checks,performance:Object.fromEntries(PERFORMANCE.map(k=>[k,o.performance[k]])),
    source:{path:raw.file,sha256:sha(raw.bytes)}};
}
export function browserProof(raw,t,output){
  const o=raw.value,base=path.dirname(raw.file),proof={pass:true,release:t.release,transaction_id:t.transaction_id,
    mode:'TEST_PLAYER_REAL_APP',account:{role:'TEST_PLAYER',id:o.account?.id},horizontal_overflow:false,
    source:{path:raw.file,sha256:sha(raw.bytes)}};
  need(o.schema_version===BROWSER_OBSERVATION&&bound(o,t)&&testPlayer(o),'BROWSER_IDENTITY');
  for(const [name,size] of Object.entries(VIEWPORTS)){
    const v=o[name];
    need(v?.width===size.width&&v.height===size.height&&typeof v.screenshot==='string'&&/^[A-Za-z0-9_.-]+\.png$/.test(v.screenshot),
      'BROWSER_VIEWPORT:'+name);
    const shot=path.join(base,v.screenshot),bytes=fs.readFileSync(shot);
    need(bytes.length>8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'SCREENSHOT_NOT_PNG:'+name);
    const pass=checksPass(v.checks)&&v.console_errors===0&&ignoredConsoleValid(v.ignored_console_errors)&&v.horizontal_overflow===false&&
      Number.isSafeInteger(v.scroll_width)&&Number.isSafeInteger(v.client_width)&&v.scroll_width<=v.client_width;
    const target=name+'.png';fs.writeFileSync(path.join(output,target),bytes,{flag:'wx'});
    proof[name]={pass,width:v.width,height:v.height,console_errors:v.console_errors,ignored_console_errors:v.ignored_console_errors??[],checks:v.checks,
      screenshot:{path:target,sha256:sha(bytes)}};
    proof.pass&&=pass;proof.horizontal_overflow||=v.horizontal_overflow!==false;
  }
  return proof;
}
export function userVisualProof(raw,t){
  if(!raw)return {pass:false,release:t.release,transaction_id:t.transaction_id,observed:false,
    status:'NOT_OBSERVED',disposition:'NOTIFICATION_ONLY'};
  const o=raw.value;
  need(o.schema_version===USER_VISUAL_OBSERVATION&&bound(o,t)&&o.observer==='USER'&&o.observed===true&&
    typeof o.statement==='string'&&o.statement.length>0,'USER_VISUAL_IDENTITY');
  return {pass:o.pass===true,release:t.release,transaction_id:t.transaction_id,observed:true,
    status:o.pass===true?'OBSERVED_PASS':'OBSERVED_FAIL',statement:o.statement,source:{path:raw.file,sha256:sha(raw.bytes)}};
}
export function generateAcceptance({transaction,health,functional,browser,userVisual=null,requiredChecks,output}){
  need(typeof output==='string'&&path.isAbsolute(output)&&!production(output)&&fs.existsSync(output)&&
    fs.statSync(output).isDirectory()&&fs.readdirSync(output).length===0,'FRESH_OUTPUT');
  need(health.value?.result==='HEALTH_PASS','HEALTH_NOT_PASS');
  const proofs={functional:functionalProof(functional,transaction,requiredChecks)};
  need(proofs.functional.pass,'FUNCTIONAL_NOT_PASS');
  proofs.browser=browserProof(browser,transaction,output);need(proofs.browser.pass,'BROWSER_NOT_PASS');
  proofs.user_visual=userVisualProof(userVisual,transaction);
  need(proofs.user_visual.observed===false||proofs.user_visual.pass,'USER_VISUAL_FAILED');
  const a={schema_version:ACCEPTANCE_SCHEMA,transaction_id:transaction.transaction_id,lease_id:transaction.lease_id,
    bundle_sha256:transaction.bundle_sha256,release:transaction.release,
    health:{result:health.value.result,source:{path:health.file,sha256:sha(health.bytes)}},gates:{}};
  for(const [key,proof] of Object.entries(proofs)){
    const bytes=Buffer.from(json(proof));fs.writeFileSync(path.join(output,key+'.json'),bytes,{flag:'wx'});
    a.gates[key]={pass:proof.pass,evidence:{path:key+'.json',sha256:sha(bytes)}};
  }
  // The executor's own gate verifier is the acceptance authority.
  verifyAcceptanceGates(a,output,{web:{accepted_source_sha:a.release.web_sha},native:{accepted_source_sha:a.release.native_sha},
    assets:{git_sha:a.release.asset_sha}});
  const file=path.join(output,'acceptance.json'),bytes=Buffer.from(json(a));fs.writeFileSync(file,bytes,{flag:'wx'});
  return {result:'KRM_ACCEPTANCE_GENERATED',acceptance:{path:file,sha256:sha(bytes)},
    gates:Object.fromEntries(Object.entries(a.gates).map(([k,g])=>[k,g.pass])),production_touched:false};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args={};for(let i=2;i<process.argv.length;i+=2){need(process.argv[i]?.startsWith('--'),'ARGS');args[process.argv[i].slice(2)]=process.argv[i+1];}
    const transaction=readTransaction(args['production-root'],args.transaction,args['lease-id'],Number(args.fence));
    const result=generateAcceptance({transaction,output:args.output,requiredChecks:String(args['required-checks']||'').split(',').filter(Boolean),
      health:pinned(args.health,args['health-sha256'],'HEALTH'),functional:pinned(args.functional,args['functional-sha256'],'FUNCTIONAL'),
      browser:pinned(args.browser,args['browser-sha256'],'BROWSER'),
      userVisual:args['user-visual']?pinned(args['user-visual'],args['user-visual-sha256'],'USER_VISUAL'):null});
    console.log(JSON.stringify(result));
  }catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
