// Continuation runner reusing the original browser, DB, accounting and PID sampler.
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs,loadCandidateAccounts,openDb,select,pct,avg,round,RUNTIME_DIR} from './lib-common.mjs';
import {launchBrowser,loginStorageState,readOnlyGuard,waitForGame,prepareMeasurementView,Accounting,attachAccounting} from './lib-viewer.mjs';
import {domProbe,calibrate,readChanges,matchChanges,fields} from './lib-latency.mjs';
import {gm,assertTest,sleep,runScenario} from './scenario.mjs';
import {writeMultiReport} from './report.mjs';
const here=dirname(fileURLToPath(import.meta.url)),a=parseArgs();
const base=(a.base??'http://127.0.0.1:8788').replace(/\/$/,''),pid=Number(a.pid??41480),out=resolve(a.out??join(here,'run-10v'));
const levels=(a.levels??'0,1,10,41').split(',').map(Number),widths=(a.widths??'1280,390').split(',').map(Number),duration=Number(a.duration??60);
if(out.toLowerCase().startsWith('c:\\users\\administrator\\ghost-island-production'))throw new Error('PRODUCTION_OUTPUT_FORBIDDEN');
await mkdir(out,{recursive:true});
const source=join(RUNTIME_DIR,'../../ops/ro-stack/dashboard.mjs'),app=join(RUNTIME_DIR,'../../ops/ro-stack/dashboard/app.js');
const hash=async path=>createHash('sha256').update(await readFile(path)).digest('hex');
const db=await openDb(),children=new Set();let browser=null,closing=false,retainedViewers=null,activeDom=null;
const log=(...x)=>console.log(new Date().toISOString().slice(11,19),...x);
const result={schema:2,status:'IN_PROGRESS',meta:{startedAt:new Date().toISOString(),pid,base,levels,widths,durationSec:duration,rosterPath:join(here,'roster.json')},rounds:{},scenario:{status:'NOT_RUN'},cleanup:{},source:{dashboardShaBefore:await hash(source),appShaBefore:await hash(app),userVersion:'origin/main 1ec2bd36',gitVerified:false},earlierNumbers:{390:{p50:141,p95:413},1280:{p50:114.5,p95:307.5},definition:'Snapshot authoritativeAt == DB updated_at -> DOM mutation of the matching snapshot. Delivery of an already-fetched snapshot, not end-to-end server field change latency.'}};
const checkpoint=async()=>{await writeFile(join(out,'RESULT.json'),JSON.stringify(result,null,2));await writeMultiReport(result,here,out);};
if(a.resume){
 const prior=JSON.parse(await readFile(join(out,'RESULT.json'),'utf8'));
 if(prior.meta.pid!==pid||prior.meta.base!==base||prior.source.dashboardShaBefore!==result.source.dashboardShaBefore||prior.source.appShaBefore!==result.source.appShaBefore||prior.meta.rosterSha256!==await hash(join(here,'roster.json')))throw new Error('RESUME_PROVENANCE_MISMATCH');
 Object.assign(result,prior);result.status='IN_PROGRESS';delete result.failure;
 result.meta.resumedAt=new Date().toISOString();result.meta.resumeReason='Serialize same-source UI login submission; isolate login-only contexts from SSE; handle pending promises; retain valid completed rounds. Measurement view/accounting unchanged.';
}
async function closeBrowser(){const b=browser;browser=null;if(b)await b.close();}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{if(closing)return;closing=true;for(const p of children)p.kill();await closeBrowser();await db.end();process.exit(130);});
async function poolMap(list,count,fn){const res=new Array(list.length);let i=0,failure;const states=await Promise.allSettled(Array.from({length:Math.min(count,list.length)},async()=>{while(i<list.length&&!failure){const k=i++;try{res[k]=await fn(list[k],k);}catch(e){failure=e;throw e;}}}));if(failure)throw failure;return res;}
const stateCache=new Map();
function sampler(file){return new Promise((res,rej)=>{
 const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(here,'sample-load.ps1'),'-ProcessId',String(pid),'-Seconds',String(duration),'-Out',file],{windowsHide:true,stdio:['ignore','ignore','pipe']});children.add(child);
 child.on('error',()=>rej(new Error('SAMPLER_START_FAILED')));child.on('exit',async code=>{children.delete(child);if(code!==0)return rej(new Error('SAMPLER_FAILED'));try{res((await readFile(file,'utf8')).replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(JSON.parse));}catch{rej(new Error('SAMPLER_RESULT_INVALID'));}});
});}
function loadStats(rows){const st=k=>{const v=rows.map(x=>x[k]);return {avg:round(avg(v)),p95:pct(v,95),max:Math.max(...v)};};return {samples:rows.length,cores:rows[0]?.cores,cpuNormPct:st('cpuNormPct'),cpuRawPct:st('cpuRawPct'),workingSetMB:st('workingSetMB'),privateMB:st('privateMB')};}
function aggregate(viewers,start,end){const seconds=(end-start)/1000,r={seconds,requests:0,bytes:0,sseMessages:0,sseBytes:0,wsFrames:0,wsBytes:0,failed:0,endpoints:{}};
 for(const {acct}of viewers){const p=acct.summary();r.requests+=p.requests;r.bytes+=p.totalBytes+p.ws.bytesIn+p.ws.bytesOut;r.failed+=p.failed;r.sseMessages+=p.sse.messages;r.sseBytes+=p.sse.bytes;r.wsFrames+=p.ws.framesIn+p.ws.framesOut;r.wsBytes+=p.ws.bytesIn+p.ws.bytesOut;
  for(const [path,e]of Object.entries(p.endpoints)){const t=r.endpoints[path]??={count:0,bytes:0,failed:0};t.count+=e.count;t.bytes+=e.bodyBytes+e.headerBytes;t.failed+=e.failed;}}
 for(const e of Object.values(r.endpoints))e.reqPerSec=round(e.count/seconds,3);
 return {...r,reqPerSec:round(r.requests/seconds,3),bytesPerSec:round(r.bytes/seconds)};
}
async function runRound(n,width,roster,accounts){
 const key=`${n}-${width}`,chosen=roster.slice(0,n),dom=[];let viewers=[];
 activeDom=dom;
 if(chosen.length!==n||new Set(chosen.map(x=>x.charId)).size!==n||new Set(chosen.map(x=>x.accountId)).size!==n)throw new Error('DISTINCT_ROSTER_REQUIRED');
 for(const v of chosen)await assertTest(db,v);
 log('round',key,'preparing',n,'distinct characters');
 if(n&&a['reuse-viewers']&&retainedViewers?.length===n){
  viewers=retainedViewers;
  for(const v of viewers){await v.page.setViewportSize({width,height:width===390?844:800});await prepareMeasurementView(v.page);}
  await sleep(10000);
 }else if(n){
  if(browser)await closeBrowser();
  browser=await launchBrowser();
  viewers=await poolMap(chosen,4,async(v,index)=>{
   const account=accounts.find(x=>x.label===v.label);if(!account)throw new Error('ROSTER_CREDENTIAL_MISSING');
   let state=stateCache.get(v.label);
   if(!state){state=await loginStorageState(browser,base,account);stateCache.set(v.label,state);}
   const ctx=await browser.newContext({storageState:state,viewport:{width,height:width===390?844:800},isMobile:width===390,hasTouch:width===390,deviceScaleFactor:1});
   const blocked=await readOnlyGuard(ctx),acct=new Accounting();acct.active=false;
   await ctx.exposeBinding('__g211visible',(_s,e)=>activeDom.push({...e,charId:v.charId}));await ctx.addInitScript(domProbe);
   const page=await ctx.newPage();await attachAccounting(page,acct);
   try{
    await page.goto(base,{waitUntil:'domcontentloaded',timeout:60000});await waitForGame(page,60000);await prepareMeasurementView(page);
    log('viewer ready',v.charId);
   }catch(e){
    const ui=await page.evaluate(()=>({login:!!document.querySelector('#password')?.offsetParent,create:!!document.querySelector('#characterName')?.offsetParent,select:!!document.querySelector('#selectEnter')?.offsetParent,game:!!document.querySelector('#game')?.offsetParent})).catch(()=>({unavailable:true}));
    (result.preparationFailures??=[]).push({charId:v.charId,label:v.label,ui,operation:e.name});
    log('viewer preparation failed',v.charId,JSON.stringify(ui));throw e;
   }
   return {index,...v,page,ctx,acct,blocked};
  });
  await sleep(10000);
 }
 const clock=await calibrate(db,viewers),changes=[],nativeChanges=[],previous=new Map();
 await readChanges(db,chosen,previous,changes,clock);dom.length=0;
 const start=Date.now();for(const v of viewers)v.acct.reset(start);
 log('round',key,'measuring',duration,'seconds');
 const load=sampler(join(out,`load-${key}.jsonl`));let done=false,scenarioDone=!n||!!a['observe-only'],scenarioResult=a['observe-only']?{status:'NOT_RUN_READ_ONLY_AFTER_FIXTURE_CLOSE'}:null;
 load.finally(()=>done=true).catch(()=>{});
 const scenario=n&&!a['observe-only']?runScenario(db,base,viewers,join(out,`scenario-${key}.jsonl`),e=>nativeChanges.push({...e,tServer:e.tDb-clock.db.offsetMs}),log).then(x=>scenarioResult=x).catch(()=>{scenarioResult={status:'SCENARIO_FAILED'};}).finally(()=>scenarioDone=true):Promise.resolve();
 let polls=0,maxPollGapMs=0,lastPoll=Date.now();
 let loadEnd=null;
 while(!done||!scenarioDone){const t=Date.now();if(done&&!loadEnd){loadEnd=t;for(const v of viewers)v.acct.stop(t);}maxPollGapMs=Math.max(maxPollGapMs,t-lastPoll);lastPoll=t;await readChanges(db,chosen,previous,changes,clock);polls++;await sleep(Math.max(0,100-(Date.now()-t)));}
 await scenario;
 const rows=await load,end=loadEnd??Date.now();for(const v of viewers)v.acct.stop(end);await Promise.all(viewers.flatMap(v=>[...v.acct.pending]));
 const client=aggregate(viewers,start,end);
 await sleep(n?5500:0);
 const states=[];
 for(const v of viewers){const s=await v.page.evaluate(()=>({inGame:!!document.querySelector('#game')?.offsetParent,taken:typeof stateStreamSession!=='undefined'?stateStreamSession.isTaken():null,visible:document.visibilityState,hp:document.querySelector('#hpText')?.textContent,sp:document.querySelector('#spText')?.textContent,phase:document.querySelector('#status')?.textContent}));states.push({charId:v.charId,accountId:v.accountId,...s});}
 const dbMatched=matchChanges(changes,dom,clock,start,Date.now());
 const matched=matchChanges([...nativeChanges,...changes.filter(c=>c.field==='phase')],dom,clock,start,Date.now());
 for(const f of ['hp','sp'])matched.fields[f].status=matched.fields[f].n?'NATIVE_EXECUTION_EVENT_TO_VISIBLE_DOM':'NOT_MEASURED';
 const screenshots=[];
 if(n){const v=viewers[0];if(!await v.page.locator('#game').isVisible()||await v.page.locator('#password').isVisible())throw new Error('SCREENSHOT_SAFETY');const file=join(out,`screenshot-${n}v-${width}.png`);await v.page.screenshot({path:file});screenshots.push(file);}
 const takenTrueCount=states.filter(x=>x.taken===true).length,unknownTakeoverCount=states.filter(x=>x.taken===null).length;
 result.rounds[key]={viewers:n,width,status:takenTrueCount||unknownTakeoverCount||states.some(x=>!x.inGame)?'FAILED_VIEWERS':'MEASURED_LOAD',windowStart:new Date(start).toISOString(),windowEnd:new Date(end).toISOString(),server:loadStats(rows),client,browserStateAtEnd:states,takenTrueCount,unknownTakeoverCount,screenshots,latency:n?matched.fields:Object.fromEntries(fields.map(f=>[f,{n:0,p50:null,p95:null,max:null,status:'NOT_APPLICABLE_NO_VIEWER'}])),latencyMethod:'First observed changed DB field (100ms SELECT, database committed updated_at) to uniquely matching visible DOM field transition in requestAnimationFrame. No snapshot authoritativeAt matching. Native mutation-to-projection is not measured.',clock,observer:{polls,maxPollGapMs,dbFieldChanges:changes.length,domFieldTransitions:dom.length,scope:'Read-only instrumentation adds DB SELECT load; all widths and N use the same cadence.'},scenarioStatus:result.scenario.status};
 result.rounds[key].scenario=scenarioResult;result.rounds[key].latencyObservationEnd=new Date().toISOString();result.rounds[key].dbProjectionLatency=dbMatched.fields;
 result.rounds[key].pidUsed=pid;result.rounds[key].observationOnly=!!a['observe-only'];result.rounds[key].reuseViewers=!!a['reuse-viewers'];
 result.rounds[key].latencyMethod='HP/SP: immutable Native fixture execution DB event timestamp to matching visible DOM value. Phase: actual changed DB runtime_phase committed timestamp to visible DOM phase, sampled at 100ms; Native-to-projection is not included for phase.';
 await writeFile(join(out,`latency-${key}-samples.json`),JSON.stringify({changes,nativeChanges,dom,samples:matched.samples,dbProjectionSamples:dbMatched.samples},null,2));
 await writeFile(join(out,`client-${key}.json`),JSON.stringify(viewers.map(v=>({charId:v.charId,label:v.label,blockedWrites:v.blocked,...v.acct.summary()})),null,2));
 if(a['reuse-viewers'])retainedViewers=viewers;else await closeBrowser();
 await checkpoint();
 log('round',key,'complete','CPU avg',result.rounds[key].server.cpuNormPct.avg,'req/s',client.reqPerSec,'taken',takenTrueCount,'latency samples',Object.fromEntries(fields.map(f=>[f,matched.fields[f].n])));
 if(takenTrueCount||unknownTakeoverCount)throw new Error('TAKEOVER_ASSERTION_FAILED');
 await sleep(3000);
}
try{
 const rosterFile=JSON.parse(await readFile(join(here,'roster.json'),'utf8')),roster=rosterFile.characters,accounts=await loadCandidateAccounts();
 result.meta.characters=roster;result.meta.rosterSha256=await hash(join(here,'roster.json'));result.meta.scenarioSha256=await hash(join(here,'scenario.mjs'));
 if(result.scenario.status==='NOT_RUN'){
  result.scenario={status:'SCRIPT_READY',required:'GM-driven identical state changes, combat and resupply',actual:'Self-scoped heal deltas, full heal, first-cycle jellopy supply trigger, and normal Native start_farm/stop_farm commands. Each target revalidated before every action.'};
 }
 await checkpoint();
 for(const n of levels)for(const width of widths){const prior=result.rounds[`${n}-${width}`];if(a.resume&&prior?.status==='MEASURED_LOAD'&&prior.server.samples===duration){log('retained completed round',`${n}-${width}`);continue;}await runRound(n,width,roster,accounts);}
 result.scenario.status=Object.values(result.rounds).filter(r=>r.viewers).every(r=>r.scenario?.status==='SCRIPT_EXECUTED')?'SCRIPT_EXECUTED':'PARTIAL_SCRIPT';
 result.status=Object.values(result.rounds).length===levels.length*widths.length&&Object.values(result.rounds).filter(r=>r.viewers).every(r=>Object.values(r.latency).every(l=>l.n>=20))?'COMPLETE':'PARTIAL_INSUFFICIENT_SAMPLES';
}catch(e){result.status='PARTIAL';result.failure={code:e.code??e.name,operation:/^([A-Za-z.]+):/.exec(e.message)?.[1]??null,timeoutMs:Number(/Timeout (\d+)ms/.exec(e.message)?.[1])||null,message:/^[A-Z_0-9]+$/.test(e.message)?e.message:'Measurement failed; credential details omitted'};log('measurement stopped',JSON.stringify(result.failure));process.exitCode=1;}
finally{
 for(const c of children)c.kill();await closeBrowser();await db.end();
 result.meta.finishedAt=new Date().toISOString();result.source.dashboardShaAfter=await hash(source);result.source.appShaAfter=await hash(app);
 result.cleanup={browserClosed:browser===null,samplerChildren:children.size};result.takenTrueCount=Object.values(result.rounds).reduce((s,r)=>s+r.takenTrueCount,0);
 await checkpoint();log('saved',join(out,'RESULT.json'));
}
