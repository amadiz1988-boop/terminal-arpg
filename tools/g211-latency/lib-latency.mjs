import {select,pct,round} from './lib-common.mjs';
export const fields=['hp','sp','phase'];
export function summary(values){return {n:values.length,p50:pct(values,50),p95:pct(values,95),max:values.length?Math.max(...values):null};}
export const domProbe=()=>{
 const ids={hp:'hpText',sp:'spText',phase:'status'},previous={};let queued=false;
 const capture=()=>{queued=false;const game=document.querySelector('#game');if(!game||!game.offsetParent)return;
  for(const [field,id]of Object.entries(ids)){
   const el=document.getElementById(id);if(!el)continue;const r=el.getBoundingClientRect(),s=getComputedStyle(el);
   const visible=r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;
   if(!visible)continue;const text=el.textContent?.trim()??'',value=field==='phase'?text:Number(text.split('/')[0].trim());
   if(value===previous[field]||field!=='phase'&&!Number.isFinite(value))continue;
   const before=previous[field];previous[field]=value;
   try{window.__g211visible({field,value,before,text,t:Date.now(),visibility:document.visibilityState});}catch{}
  }
 };
 const start=()=>{new MutationObserver(ms=>{
  if(!ms.some(m=>Object.values(ids).includes(m.target.id||m.target.parentElement?.id)))return;
  if(!queued){queued=true;requestAnimationFrame(capture);}
 }).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style']});requestAnimationFrame(capture);};
 if(document.documentElement)start();else addEventListener('DOMContentLoaded',start);
};
export async function calibrate(db,pages){
 const dbSamples=[];
 for(let i=0;i<8;i++){const lo=Date.now();const r=(await select(db,'SELECT ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000) AS now_ms'))[0],hi=Date.now();dbSamples.push({offsetMs:Number(r.now_ms)-(lo+hi)/2,rttMs:hi-lo});}
 const browser=[];
 for(const {page,charId}of pages){const a=[];for(let i=0;i<3;i++){const lo=Date.now(),v=await page.evaluate(()=>Date.now()),hi=Date.now();a.push({offsetMs:v-(lo+hi)/2,rttMs:hi-lo});}browser.push({charId,...a.sort((a,b)=>a.rttMs-b.rttMs)[0]});}
 return {db:dbSamples.sort((a,b)=>a.rttMs-b.rttMs)[0],dbSamples,browser};
}
export function phaseLabel(p){
 if(p==='OFFLINE')return '離線';
 if(p==='AUTO_FARM')return '掛機中';
 if(['SUPPLY','INVENTORY_MAINTENANCE','RETURN_TO_FARM'].includes(p))return '補給中';
 if(p==='IDLE'||p==='PERSISTENT_IDLE')return '待機中';
 return null;
}
export async function readChanges(db,roster,previous,changes,clock){
 if(!roster.length)return;
 const ids=roster.map(v=>v.charId),t0=Date.now();
 const rows=await select(db,'SELECT s.char_id,s.account_id,s.hp,s.sp,s.runtime_phase,ROUND(UNIX_TIMESTAMP(s.updated_at)*1000) AS epoch_ms FROM persistent_agent_live_status s JOIN web_account_flags f ON f.account_id=s.account_id WHERE f.is_test=1 AND s.char_id IN ('+ids.map(()=>'?').join(',')+')',ids);
 const detected=Date.now();
 for(const row of rows){
  const prior=previous.get(row.char_id),v=roster.find(v=>v.charId===row.char_id);
  if(row.char_id===150075||row.account_id!==v?.accountId)throw new Error('OBSERVER_IDENTITY_MISMATCH');
  if(prior)for(const field of fields){const key=field==='phase'?'runtime_phase':field;
   if(row[key]!==prior[key])changes.push({charId:row.char_id,field,before:prior[key],value:row[key],runtimePhase:row.runtime_phase,direction:field==='phase'?'transition':row[key]<prior[key]?'decrease':'increase',domValue:field==='phase'?phaseLabel(row[key]):row[key],tDb:Number(row.epoch_ms),tServer:Number(row.epoch_ms)-clock.db.offsetMs,tDetected:detected,queryMs:detected-t0,source:'persistent_agent_live_status changed field committed DB timestamp',timestampUncertainty:'Latest row timestamp observed at 100ms sampling; overwritten updates can shift timestamp. Native mutation time not measured.'});
  }
  previous.set(row.char_id,row);
 }
}
export function matchChanges(changes,dom,clock,start,end){
 const samples=[],used=new Set();
 for(const e of dom.filter(e=>e.t>=start&&e.t<=end).sort((a,b)=>a.t-b.t)){
  if(e.before===undefined)continue;
  const offset=clock.browser.find(x=>x.charId===e.charId)?.offsetMs??0,t=e.t-offset;
  const candidates=changes.filter((c,i)=>c.charId===e.charId&&c.field===e.field&&c.domValue===e.value&&c.tServer<=t&&t-c.tServer<=15000&&!used.has(i));
  if(candidates.length!==1)continue;
  const c=candidates[0],index=changes.indexOf(c);used.add(index);
  samples.push({...c,tDom:t,domText:e.text,domBefore:e.before,latencyMs:round(t-c.tServer,1),match:'Unique changed DB field value to visible DOM field transition within 15s'});
 }
 return {samples,fields:Object.fromEntries(fields.map(f=>[f,{...summary(samples.filter(s=>s.field===f).map(s=>s.latencyMs)),serverFieldChanges:changes.filter(c=>c.field===f).length,unmatched:changes.filter(c=>c.field===f).length-samples.filter(c=>c.field===f).length,status:samples.some(s=>s.field===f)?'DB_FIELD_CHANGE_TO_VISIBLE_DOM':'NOT_MEASURED'}]))};
}
