// All actions use the existing production Admin / Native command transport.
// No database mutations or production file writes.
import {randomUUID} from 'node:crypto';
import {readFile,appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openDb,select,parseArgs,DATA_DIR} from './lib-common.mjs';
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function assertTest(db,v){
 if(!Number.isSafeInteger(v.charId)||v.charId===150075)throw new Error('FORBIDDEN_TARGET');
 const rows=await select(db,'SELECT c.account_id,f.is_test FROM `char` c JOIN web_account_flags f ON f.account_id=c.account_id WHERE c.char_id=? AND f.is_test=1',[v.charId]);
 if(rows.length!==1||Number(rows[0].account_id)!==v.accountId||Number(rows[0].is_test)!==1)throw new Error('TEST_IDENTITY_REQUIRED');
}
export async function admin(base,path,body){
 if(!process.env.RO_LOCAL_ADMIN_TOKEN)throw new Error('LOCAL_ADMIN_TOKEN_REQUIRED');
 const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'x-ro-local-admin-token':process.env.RO_LOCAL_ADMIN_TOKEN,origin:base,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(110000)});
 const data=await r.json();return {http:r.status,...data};
}
export async function gm(db,base,v,command,args='',evidence){
 await assertTest(db,v);
 const requestId=randomUUID();
 const queued=await admin(base,'/api/admin/test-fixture/command',{accountId:v.accountId,characterId:v.charId,command,arguments:args,requestId});
 let final=queued;
 if(queued.http===202||queued.http===503)for(let i=0;i<50;i++){
  await sleep(300);final=await admin(base,`/api/admin/test-fixture/command/${requestId}?fixtureRole=TEST_ACCOUNT_${v.accountId}_${v.charId}`);
  if(final.state&&final.state!=='QUEUED')break;
 }
 const event={at:new Date().toISOString(),charId:v.charId,accountId:v.accountId,command,args,requestId,http:final.http,error:final.error,state:final.state,commandStatus:final.commandStatus,permission:final.permission,execution:final.execution,nativeResultAt:final.nativeResultAt,expectedRevision:final.expectedRevision,resultingRevision:final.resultingRevision};
 if(evidence)await appendFile(evidence,JSON.stringify(event)+'\n');
 return event;
}
export async function activate(db,base,v){await assertTest(db,v);return admin(base,`/api/admin/characters/${v.charId}/agent/autonomy`,{});}
// Authenticated normal agent command transport. Each action rechecks test identity.
export async function agent(db,base,v,ctx,action,extra={},evidence){
 await assertTest(db,v);
 const state=(await select(db,'SELECT revision FROM persistent_agent_state WHERE char_id=? AND account_id=?',[v.charId,v.accountId]))[0];
 const commandId=randomUUID();
 const response=await ctx.request.post(base+`/api/ro/agents/${v.charId}/ownership/commands`,{data:{action,commandId,expectedRevision:Number(state.revision),...extra},headers:{origin:base},timeout:45000});
 const data=await response.json();
 let row;
 if(response.status()===202)for(let i=0;i<60;i++){
  row=(await select(db,'SELECT command_status,reason_code,resulting_revision,ROUND(UNIX_TIMESTAMP(confirmed_at)*1000) AS event_ms FROM persistent_agent_command WHERE command_id=? AND char_id=?',[commandId,v.charId]))[0];
  if(row&&!['QUEUED','ACCEPTED'].includes(row.command_status))break;
  await sleep(200);
 }
 const event={at:new Date().toISOString(),charId:v.charId,accountId:v.accountId,action,commandId,http:response.status(),state:row?.command_status,error:data.error??row?.reason_code,resultingRevision:row?.resulting_revision,eventMs:row?.event_ms};
 if(evidence)await appendFile(evidence,JSON.stringify(event)+'\n');
 return event;
}
// Fixed replay plan. Load window remains 60s; latency observation continues to end of plan.
export async function runScenario(db,base,viewers,evidence,onNative,log=()=>{}){
 const targets=viewers.slice(0,10),cycles=viewers.length===1?10:2,events=[];
 const each=async fn=>{let i=0;await Promise.all(Array.from({length:Math.min(4,targets.length)},async()=>{while(i<targets.length){const v=targets[i++];events.push(await fn(v));}}));};
 const action=async(v,name)=>{
  const s=(await select(db,'SELECT agent_mode FROM persistent_agent_state WHERE char_id=?',[v.charId]))[0];
  if(name==='stop_farm'&&s?.agent_mode==='PERSISTENT_IDLE')return {charId:v.charId,action:name,state:'CONFIRMED',noop:'already idle'};
  return agent(db,base,v,v.ctx,name,name==='start_farm'?{targetMap:'prt_fild08',lootEnabled:true,survivalEnabled:true,deathRecoveryEnabled:true}:{},evidence);
 };
 const heal=async(v,args)=>{
  const before=(await select(db,'SELECT hp,sp,max_hp,max_sp FROM persistent_agent_live_status WHERE char_id=?',[v.charId]))[0];
  const e=await gm(db,base,v,'heal',args,evidence);
  if(e.state==='EXECUTED'){
   const r=(await select(db,"SELECT ROUND(UNIX_TIMESTAMP(created_at)*1000) event_ms FROM persistent_agent_rollout_event WHERE command_id=? AND event_type='TEST_FIXTURE_COMMAND' AND error_code LIKE '%e=EXECUTED' ORDER BY event_id DESC LIMIT 1",[e.requestId]))[0];
   if(r){const delta=args?args.split(' ').map(Number):null;for(const [i,field]of ['hp','sp'].entries()){const value=delta?Math.min(before['max_'+field],Math.max(0,before[field]+delta[i])):before['max_'+field];onNative({charId:v.charId,field,before:before[field],value,domValue:value,tDb:Number(r.event_ms),requestId:e.requestId,source:'Immutable Native TEST_FIXTURE_COMMAND EXECUTED DB event time',direction:value<before[field]?'decrease':'increase'});}}
  }
  return e;
 };
 for(let cycle=0;cycle<cycles;cycle++){
  log('scenario cycle',cycle+1,'of',cycles);
  await each(v=>action(v,'stop_farm'));
  // GM is self-scoped and revalidates test flag immediately before every invocation.
  await each(v=>heal(v,cycle%2===0?'-7 -3':'-9 -4'));
  await sleep(5500);
  await each(v=>heal(v,''));
  if(cycle===0)await each(v=>gm(db,base,v,'item','909 1200',evidence));
  await each(v=>action(v,'start_farm'));
  await sleep(6500);
 }
 await each(v=>action(v,'stop_farm'));
 const confirmed=events.filter(e=>e.state==='EXECUTED'||e.state==='CONFIRMED').length;
 return {status:confirmed===events.length?'SCRIPT_EXECUTED':'PARTIAL_SCRIPT',cycles,targets:targets.map(v=>v.charId),commands:events.length,confirmed,failed:events.filter(e=>!['EXECUTED','CONFIRMED'].includes(e.state))};
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/scenario.mjs')){
 const a=parseArgs(),db=await openDb();
 try{
  const charId=Number(a.char??150126);
  const r=(await select(db,'SELECT c.account_id,c.char_id FROM `char` c JOIN web_account_flags f ON f.account_id=c.account_id WHERE f.is_test=1 AND c.char_id=?',[charId]))[0];
  if(!r)throw new Error('TEST_TARGET_MISSING');
  const v={accountId:r.account_id,charId:r.char_id};
  const result=await gm(db,a.base??'http://127.0.0.1:8788',v,a.command??'heal',a.arguments??'',join(DATA_DIR,'gm-preflight.jsonl'));
  console.log(JSON.stringify(result));
 }catch(e){console.log(JSON.stringify({error:e.code??e.name,message:'scenario preflight failed; credentials omitted'}));process.exitCode=1;}finally{await db.end();}
}
