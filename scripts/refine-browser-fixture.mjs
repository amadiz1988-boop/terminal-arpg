// Loopback rendering fixture. No DB, Native runtime, Production, or gameplay execution.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,extname} from 'node:path';
import {input,receipt,afterInput} from './fixtures/refine.mjs';
import {refineSnapshot,validateRefineIntent} from '../ops/ro-stack/dashboard/refine-contract.mjs';
const root=resolve(import.meta.dirname,'../ops/ro-stack/dashboard');
const assetRepo=process.env.REFINE_ASSET_REPO||'C:/Users/Administrator/source/ghost-island-assets';
const sha='54929c86afac7396bfd4bf182af20727f4301c01';
const manifest=JSON.parse(execFileSync('git',['-C',assetRepo,'show',`${sha}:refine/v1/manifest/package.json`],{encoding:'utf8'}));
let mode='SUCCESS',postCount=0,stale=false,hold=false,readback=false,current=input();const commands=new Map();
const json=(res,status,v)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v));};
const html=`<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>Refine isolated acceptance</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/refine-ui.css">
<style>body{display:block;margin:0;padding:12px;background:#15283a;color:#f4e8c9}main{max-width:1050px;margin:auto}.panel{display:block!important}.fixture-controls{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}#refine[hidden]{display:none!important}</style>
<main><p>隔離畫面驗收，無真實交易</p><div class="fixture-controls">
${['SUCCESS','FAILURE','DOWNGRADE','BREAK','PRESERVED'].map(m=>`<button data-mode="${m}">${m}</button>`).join('')}
<button id="stale">使選項過期</button><button id="identity">替換裝備格位</button><button id="hold">暫停確認</button><button id="release">允許確認</button><button id="readback">暫停讀回</button><button id="reconcile">恢復讀回</button></div>
<button data-tab="refine">精煉</button><button data-tab="inventory">背包</button><output id="metrics">POST 0</output><section id="refine" class="panel" hidden></section>
<script type="module" src="/refine-ui.mjs"></script><script type="module">
const action=async name=>{await fetch('/fixture/'+name,{method:'POST'});};
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=async()=>{await action(b.dataset.mode);localStorage.removeItem('refine-pending-7');location.reload();};
for(const id of ['stale','identity','hold','release','readback','reconcile'])document.getElementById(id).onclick=()=>action(id);
document.querySelector('[data-tab=refine]').addEventListener('click',()=>document.querySelector('#refine').hidden=false);
document.querySelector('[data-tab=inventory]').addEventListener('click',()=>document.querySelector('#refine').hidden=true);
setInterval(async()=>{const m=await(await fetch('/metrics')).json();document.querySelector('#metrics').textContent='POST '+m.postCount;},250);
</script></main></html>`;
const server=createServer(async(req,res)=>{try{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);return;}
 if(path==='/metrics'){json(res,200,{postCount,intents:[...commands.values()].map(c=>c.intent)});return;}
 if(path.startsWith('/fixture/')&&req.method==='POST'){
  const flag=path.split('/').pop();if(['SUCCESS','FAILURE','DOWNGRADE','BREAK','PRESERVED'].includes(flag)){mode=flag;current=input();commands.clear();postCount=0;stale=hold=readback=false;}
  if(flag==='stale')stale=true;if(flag==='identity')current.model.inventory[0].itemId=999;
  if(flag.startsWith('risk-'))for(const item of current.row.catalog.items)for(const option of item.options){
   option.risks=[false,true].map(useBlessing=>({useBlessing,riskKnown:flag!=='risk-unknown',
    mayBreak:flag==='risk-unknown'?null:!useBlessing&&['risk-break','risk-both'].includes(flag),
    mayDowngrade:flag==='risk-unknown'?null:!useBlessing&&['risk-downgrade','risk-both'].includes(flag),
    riskReason:flag==='risk-unknown'?'REFINE_RISK_UNKNOWN':''}));
  }
  if(flag==='hold')hold=true;if(flag==='release')hold=false;if(flag==='readback')readback=true;if(flag==='reconcile')readback=false;
  json(res,200,{mode});return;
 }
 if(path==='/api/refine'){const v=structuredClone(current);if(stale)v.row.ageMs=16000;json(res,200,refineSnapshot(v));return;}
 if(path==='/api/ro/agents/7/ownership/commands'&&req.method==='POST'){
  let raw='';for await(const chunk of req)raw+=chunk;const p=JSON.parse(raw);
  try{validateRefineIntent(refineSnapshot(current),p);}catch{json(res,409,{error:'REFINE_SELECTION_STALE'});return;}
  if(!commands.has(p.commandId)){
   postCount++;const r=receipt(mode,p.commandId,p.inventoryIndex);
   r.refineLevelBefore=p.inventoryIndex===0?4:7;r.refineLevelAfter=mode==='BREAK'?null:mode==='SUCCESS'?r.refineLevelBefore+1:mode==='DOWNGRADE'?2:r.refineLevelBefore;
   Object.assign(r,{materialItemId:p.materialItemId,costType:p.costType,useBlessing:p.useBlessing});
   const opt=current.row.catalog.items.find(i=>i.inventoryIndex===p.inventoryIndex).options.find(o=>o.costType===p.costType);
   r.zenyCost=opt.zeny;r.zenyAfter=r.zenyBefore-opt.zeny;r.blessingAmountAfter=p.useBlessing?2:4;
   commands.set(p.commandId,{commandId:p.commandId,action:p.action,status:'ACCEPTED',resultingRevision:23,receipt:r,polls:0,intent:p});
  }
  json(res,202,{command:{commandId:p.commandId,status:'QUEUED'}});return;
 }
 if(path.startsWith('/api/ro/agents/7/ownership/commands/')){
  const c=commands.get(path.split('/').pop());if(!c){json(res,404,{error:'command_not_found'});return;}
  if(!hold&&++c.polls>=4){c.status='CONFIRMED';if(!readback)current=afterInput(c.receipt);}
  json(res,200,{command:c});return;
 }
 const a=manifest.assets.find(a=>a.browser_url===path);
 if(a){const b=execFileSync('git',['-C',assetRepo,'show',`${sha}:refine/v1/${a.private_path}`],{maxBuffer:32*1024*1024});
  const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);let start=0,end=b.length-1;
  const headers={'Content-Type':a.mime,'Accept-Ranges':'bytes'};
  if(range){start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),end):end;headers['Content-Range']=`bytes ${start}-${end}/${b.length}`;}
  headers['Content-Length']=end-start+1;res.writeHead(range?206:200,headers);res.end(b.subarray(start,end+1));return;
 }
 const allowed=['refine-ui.mjs','refine-session.mjs','refine-contract.mjs','refine-assets.mjs','refine-ui.css','styles.css'];
 if(allowed.includes(path.slice(1))){const data=await readFile(resolve(root,path.slice(1)));res.writeHead(200,{'Content-Type':extname(path)==='.css'?'text/css':extname(path)==='.json'?'application/json':'text/javascript'});res.end(data);return;}
 json(res,404,{error:'not_found'});
 }catch(error){json(res,500,{error:error.message});}});
server.listen(Number(process.env.REFINE_FIXTURE_PORT||18924),'127.0.0.1',()=>console.log('refine_fixture=http://127.0.0.1:18924/'));
