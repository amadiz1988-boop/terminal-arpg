// Raw evidence rules shared by the live runner and its isolated tests.
import fs from 'node:fs';
import path from 'node:path';
import {bytesHash,same} from './krm-release-data.mjs';
export const PLAYER_VIEWPORTS={desktop:{width:1440,height:1000},mobile:{width:390,height:844}};
export const WEB_CHECKS=['a-gacha','b-refresh-restore','c-potions','d-window-bounds','e-manifest','f-hunt','g-health'];
export const need=(ok,code)=>{if(!ok)throw Error('KRM_PLAYER_BROWSER_'+code);};
export function readPinnedJson(file,digest){
  need(path.isAbsolute(file||'')&&/^[a-f0-9]{64}$/i.test(digest||''),'PIN_REQUIRED');
  const bytes=fs.readFileSync(file);need(bytesHash(bytes)===digest.toUpperCase(),'PIN_CHANGED');return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
}
export function assertPlayer(row,session){
  need(row?.isTest===true&&row.groupId===0&&row.accountState===0&&Number.isSafeInteger(row.accountId)&&
    Number.isSafeInteger(row.charId),'TEST_PLAYER_AUTHORITY');
  if(session)need(session.account?.accountId===row.accountId&&session.account.characterId===row.charId&&
    session.account.adminSurface===false&&!session.supportSession,'TEST_PLAYER_SESSION');
  return {role:'TEST_PLAYER',id:String(row.accountId),gm:false,char_id:row.charId};
}
export function assertScenario(s){
  need(s?.schema_version==='krm-test-player-scenario-v1'&&Array.isArray(s.checks)&&
    same(s.checks.map(c=>c.id),WEB_CHECKS),'A_G_SCENARIO_REQUIRED');
  for(const c of s.checks){
    need(typeof c.description==='string'&&c.description.length>0&&Array.isArray(c.steps)&&c.steps.length>0&&c.steps.length<=30,'SCENARIO_CHECK');
    need(!('pass' in c)&&c.steps.some(x=>x.action==='assert'),'OBSERVATION_REQUIRED');
    for(const x of c.steps){
      need(['click','fill','navigate','reload','capture','assert','wait'].includes(x.action)&&!('pass' in x),'STEP_ACTION');
      if(['click','fill'].includes(x.action))need(typeof x.selector==='string'&&x.selector.length>0,'SELECTOR');
      if(x.action==='fill')need(typeof x.value==='string','FILL_VALUE');
      if(x.action==='navigate')safePagePath(x.path);
      if(x.action==='wait')need(Number.isInteger(x.ms)&&x.ms>=0&&x.ms<=10000,'WAIT_BOUND');
      if(['assert','capture'].includes(x.action)){
        need(['visible','text','value','bounds','image','asset','disabled','api','manifest'].includes(x.observe),'OBSERVATION');
        if(x.action==='capture')need(typeof x.key==='string'&&/^[a-z0-9_-]+$/i.test(x.key),'CAPTURE_KEY');
        else need(['eq','match','gte','lte','eq_saved'].includes(x.operator)&&
          (x.operator==='eq_saved'?typeof x.key==='string':x.expected!==undefined),'ASSERTION');
        need(x.timeout_ms===undefined||Number.isInteger(x.timeout_ms)&&x.timeout_ms>=0&&x.timeout_ms<=30000,'ASSERT_TIMEOUT');
        if(x.observe==='manifest')need(x.field==='manifest_sha256','MANIFEST_FIELD');
        else if(x.observe==='asset')safePagePath(x.path);
        else if(x.observe==='api'){safePagePath(x.path);need(x.path.startsWith('/api/')&&typeof x.field==='string'&&x.field.length>0,'API_FIELD');}
        else need(typeof x.selector==='string'&&x.selector.length>0,'SELECTOR');
        if(x.operator==='match')need(typeof x.expected==='string'&&x.expected.length<=300,'REGEX');
      }
    }
  }
  return s;
}
export function safePagePath(p){need(typeof p==='string'&&p.startsWith('/')&&!p.startsWith('//')&&!/[\\\r\n]/.test(p),'SAME_ORIGIN_PATH');return p;}
export function compareObservation(observed,operator,expected){
  if(observed===undefined||observed===null)return false;
  if(operator==='eq')return same(observed,expected);
  if(operator==='match')return typeof observed==='string'&&new RegExp(expected,'u').test(observed);
  if(operator==='gte')return Number.isFinite(observed)&&Number.isFinite(expected)&&observed>=expected;
  if(operator==='lte')return Number.isFinite(observed)&&Number.isFinite(expected)&&observed<=expected;
  return false;
}
export function percentile(samples,q){
  const a=samples.filter(Number.isFinite).sort((x,y)=>x-y);return a.length?a[Math.max(0,Math.ceil(q*a.length)-1)]:null;
}
export function performanceEvidence(api,page,memoryBytes){
  return {api_p50_ms:percentile(api,.5),api_p95_ms:percentile(api,.95),long_task_count:page?.longTasks??null,
    fps_min:Array.isArray(page?.fps)&&page.fps.length?Math.min(...page.fps):null,
    memory_mb:Number.isFinite(memoryBytes)?memoryBytes/2**20:null,api_samples:api.length,
    fps_samples:page?.fps??[],long_tasks:page?.tasks??[]};
}
export function rawEvidence(identity,views,account,scenarioRef){
  const binding={transaction_id:identity.transaction_id,lease_id:identity.lease_id,release:identity.release,account};
  const functional={schema_version:'krm-functional-observation-v1',...binding,scenario:scenarioRef,
    checks:Object.entries(views).flatMap(([name,v])=>v.checks.map(c=>({...c,id:name+':'+c.id}))),
    performance:{api_p50_ms:null,api_p95_ms:null,long_task_count:null,fps_min:null,memory_mb:null}};
  for(const k of Object.keys(functional.performance)){
    const a=Object.values(views).map(v=>v.performance?.[k]);
    if(a.length===2&&a.every(Number.isFinite))functional.performance[k]=k==='fps_min'?Math.min(...a):Math.max(...a);
  }
  const browser={schema_version:'krm-browser-observation-v1',...binding,scenario:scenarioRef,...views};
  return {functional,browser};
}
