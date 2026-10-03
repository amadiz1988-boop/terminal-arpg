// Isolated Browser transport/read-model fixture. Replays compiled Native probes;
// Card Synthesis is a Web-only source seam. This never connects to a game runtime.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {serviceEntryPayload} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {CARD_SYNTHESIS_SERVICE} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
const dash=path.resolve(import.meta.dirname,'../ops/ro-stack/dashboard');
const kinds={MERCHANT:'商店',REFINE:'精煉',KAFRA:'倉庫',CARD_SYNTHESIS:'卡片合成'};
export async function createFixture({probeFile,version,baselineSession,cooldownMs}){
  const evidence=JSON.parse(readFileSync(probeFile,'utf8'));
  if(evidence.result!=='PASS'||evidence.probe?.layer!=='EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES')throw Error('PROBE_REQUIRED');
  const cases=new Map(evidence.probe.cases.map(row=>[row.kind,row]));
  const entries=new Map(),metrics={version,posts:[],gets:0,activations:0,rejections:0,walks:0,position:[10,10],cooldownMs};
  let revision=10,selected='MERCHANT',lastAccepted=-Infinity;
  const json=(res,data,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
  function snapshot(kind){
    const npc=cases.get(kind)?.receipt.npcName ?? CARD_SYNTHESIS_SERVICE.npcName;
    const entryReceipt=[...entries.values()].findLast(e=>e.status==='CONFIRMED'&&e.body.serviceKind===kind)?.receipt;
    return {charId:7,revision,consistent:true,available:true,map:'g8l_hub',entryReceipt,
      shops:[{npcName:npc,targetMap:'g8l_hub'}],services:[{npcName:npc,targetMap:'g8l_hub'}],service:{npc,map:'g8l_hub'}};
  }
  function settle(entry){
    if(entry.status!=='ACCEPTED'||performance.now()-entry.at<entry.row.readyMs)return;
    entry.status='CONFIRMED';metrics.walks+=entry.row.walks;metrics.position=entry.row.positionAfter;revision++;
    entry.receipt={...entry.row.receipt,commandId:entry.body.commandId,resultingRevision:revision};
    metrics.activations++;selected=entry.body.serviceKind;
  }
  const html=`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>世界樹服務切換隔離驗收</title><link rel="stylesheet" href="/service-entry.css">
  <style>body{font:16px system-ui;background:#eef1f5;color:#182535;margin:16px}nav{display:flex;flex-wrap:wrap;gap:8px}button{font:inherit;padding:12px}section{margin-top:16px;padding:12px;background:white}.service-entry-host{min-height:120px;background:white;color:#182535}[hidden]{display:none!important}#metrics{white-space:pre-wrap;overflow-wrap:anywhere}</style>
  <h1>世界樹服務切換</h1><p>隔離 fixture／${version}／角色位於 g8l_hub。卡片合成僅驗證 Web source seam。</p>
  <nav>${Object.entries(kinds).map(([kind,label])=>`<button data-tab="${kind.toLowerCase()}">${label}</button>`).join('')}</nav>
  <section id="hunt">角色目前位置：10, 10</section>${Object.keys(kinds).map(kind=>`<section id="${kind.toLowerCase()}" hidden></section>`).join('')}
  <output id="metrics"></output><script type="module">
  import {registerServiceEntry} from '/service-entry.mjs';
  const kinds=${JSON.stringify(kinds)};window.getServiceEntryIdentity=()=>7;
  window.fixtureResults=[];const started=new Map();
  for(const [kind,label]of Object.entries(kinds)){
    const button=document.querySelector('[data-tab="'+kind.toLowerCase()+'"]');
    button.addEventListener('click',()=>{started.set(kind,performance.now());for(const k of Object.keys(kinds)){const panel=document.getElementById(k.toLowerCase());panel.hidden=k!==kind;panel.classList.toggle('active',k===kind);}});
    registerServiceEntry(kind,{mount:({host,snapshot})=>{const receipt=snapshot.entryReceipt;
      const ms=performance.now()-started.get(kind);host.innerHTML='<h2>'+label+'已就緒</h2><p>角色位置：'+receipt.x+', '+receipt.y+'</p>';
      host.dataset.ready='true';window.fixtureResults.push({kind,ms,receipt,revision:snapshot.revision});
      document.querySelector('#metrics').textContent=JSON.stringify(window.fixtureResults.at(-1),null,2);
    }});
  }
  window.fixtureReady=true;
  </script></html>`;
  const server=createServer(async(req,res)=>{try{
    const url=new URL(req.url,'http://localhost'),p=url.pathname;
    for(const entry of entries.values())settle(entry);
    if(p==='/') {res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(html);}
    if(p==='/fixture/metrics')return json(res,metrics);
    if(p.endsWith('/ownership'))return json(res,{ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision}});
    if(p.endsWith('/controller'))return json(res,{charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision,
      liveStatus:{revision,map:'g8l_hub',fresh:true,resident:true,x:metrics.position[0],y:metrics.position[1]}});
    if(p.endsWith('/ownership/commands')&&req.method==='POST'){
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('BODY_LIMIT');}
      const body=JSON.parse(raw);serviceEntryPayload(body);metrics.posts.push(body);
      const old=entries.get(body.commandId);
      if(old){if(JSON.stringify(old.body)!==JSON.stringify(body))return json(res,{error:'idempotency_conflict'},409);return json(res,{command:{...old.body,charId:7,status:old.status}},202);}
      const at=performance.now(),pending=[...entries.values()].some(e=>e.status==='ACCEPTED');
      if(pending||at-lastAccepted<cooldownMs){metrics.rejections++;return json(res,{error:pending?'SERVICE_ENTRY_BUSY':'SERVICE_ENTRY_COOLDOWN'},429);}
      if(body.expectedRevision!==revision)return json(res,{error:'stale_revision'},409);
      let row=cases.get(body.serviceKind);
      if(!row && body.serviceKind==='CARD_SYNTHESIS')row={readyMs:0,walks:0,positionAfter:[...metrics.position],receipt:{
        ...cases.get('KAFRA').receipt,serviceKind:'CARD_SYNTHESIS',npcName:CARD_SYNTHESIS_SERVICE.npcName,
        x:metrics.position[0],y:metrics.position[1],travelMode:version==='after'?'HUB_DIRECT':'ALREADY_NEAR'}};
      if(!row)return json(res,{error:'SERVICE_ENTRY_NPC_UNAVAILABLE'},422);
      entries.set(body.commandId,{body,row,at,status:'ACCEPTED'});lastAccepted=at;
      return json(res,{command:{...body,charId:7,status:'QUEUED'}},202);
    }
    if(p.includes('/ownership/commands/')){
      metrics.gets++;const e=entries.get(p.split('/').pop());if(!e)return json(res,{error:'not_found'},404);
      settle(e);return json(res,{command:{...e.body,charId:7,status:e.status,receipt:e.receipt,resultingRevision:e.receipt?.resultingRevision}});
    }
    if(Object.keys(kinds).some(kind=>p===`/api/${kind.toLowerCase()}`))return json(res,snapshot(p.split('/').pop().toUpperCase()));
    if(p==='/service-entry-session.mjs'&&version==='before'&&baselineSession){res.writeHead(200,{'content-type':'text/javascript'});return res.end(readFileSync(baselineSession));}
    const file=path.resolve(dash,'.'+p);if(!file.startsWith(dash+path.sep))return json(res,{error:'not_found'},404);
    const content=await readFile(file);res.writeHead(200,{'content-type':p.endsWith('.css')?'text/css':'text/javascript'});res.end(content);
  }catch(error){json(res,{error:error.message},422);}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {url:`http://127.0.0.1:${server.address().port}`,metrics,close:()=>new Promise(resolve=>server.close(resolve))};
}
