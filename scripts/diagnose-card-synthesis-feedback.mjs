// Deterministic controller diagnostic; injected durations are not live timings.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
const fixture=JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./test-card-synthesis-web.mjs', import.meta.url)), '--diagnostic-fixture'], {encoding: 'utf8'}));
const f=fixture.cases.find(x=>x.name==='NORMAL-1');
if(!f) throw Error('fixture missing');
let t=0; const events=[];let reads=0,posts=0;
const c=new CardSynthesisController({storage:{setItem(){},removeItem(){}},newId:()=>f.body.commandId,update:s=>events.push({s,t}),request:async(p,o)=>{if(o?.method==='POST'){posts++;t+=100;return {};}if(p==='/api/card_synthesis'){reads++;t+=800;return f.snapshot;}t+=100;return {command:{commandId:f.body.commandId,action:f.body.action,status:'REJECTED',reasonCode:'INVENTORY_FULL'}};}});
c.snapshot=f.snapshot;c.select(f.body.pool,f.body.inputs,f.snapshot.services[0],1);events.length=0;await c.submit();
const result={layer:'DETERMINISTIC_CONTROLLER_FIXTURE',freshReadMs:800,requestMs:100,firstFeedbackMs:events[0]?.t,events,reads,posts,authority:'synthetic rejection only',browser:'NOT_RUN'};console.log(JSON.stringify(result,null,2));
