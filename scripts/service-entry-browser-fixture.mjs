// Isolated presentation/transport fixture. No SQL, Native, or Production connection.
// Only synthetic read models below prove UI wiring; they never prove gameplay.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {getRoAssetPublicSnapshot} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {HEIMDALL_ASSETS} from '../ops/ro-stack/dashboard/service-entry-heimdall.mjs';
import {serveServiceEntryMedia} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';
import {serviceEntryPayload} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
const root=path.resolve(import.meta.dirname,'..'),dash=path.join(root,'ops/ro-stack/dashboard');
const port=Number(process.env.SERVICE_ENTRY_FIXTURE_PORT||18935);
const assetRoot=process.env.HEIMDALL_FIXTURE_ROOT||'C:/Users/Administrator/.codex/artifacts/ci824-krm-service-assets-20260928/heimdall/v1';
const ports={merchant:port+1,refine:port+2,kafra:port+3},children=[],entries=new Map(),owners=new Map();
const worldTree=process.env.WORLD_TREE_FIXTURE==='1';
let hubPosition='alberta';
const hubNames={merchant:['G8L_HubMerchant','Donald J. Trump'],refine:['G8L_HubRefine','Sindri and Brok'],kafra:['#G8L_HubStorage','倉庫']};
let selected='merchant',delay=1500,mode='TELEPORT',mediaFailure=false;
const metrics={entryPosts:[],transactionPosts:[],entryGets:0};
const json=(res,data,status=200)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data));};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function hubSnapshot(kind,s){
  if(!worldTree)return s;
  s.map='g8l_hub';
  for(const row of s.shops??s.services??[]){row.npcName=hubNames[kind][0];row.displayName=hubNames[kind][1];row.targetMap='g8l_hub';}
  if(s.service)s.service={map:'g8l_hub',npc:hubNames.kafra[0],storageMenuIndex:1};
  return s;
}
const snapshot=async kind=>{const r=await fetch(`http://127.0.0.1:${ports[kind]}/api/${kind}${kind==='merchant'?'?view=state':''}`);return hubSnapshot(kind,await r.json());};
const identity=(kind,s)=>kind==='merchant'?s.shops[0]:kind==='refine'?s.services[0]:{npcName:s.service.npc,targetMap:s.service.map};
async function startFixture(kind){
  const child=spawn(process.execPath,[`scripts/${kind}-browser-fixture.mjs`],{cwd:root,windowsHide:true,
    env:{...process.env,[`${kind.toUpperCase()}_FIXTURE_PORT`]:String(ports[kind]),...(kind==='merchant'?{MERCHANT_FIXTURE_CHAR_ID:'7',MERCHANT_FIXTURE_WORLD_TREE:worldTree?'1':'0'}:{})},stdio:['ignore','pipe','pipe']});children.push(child);
  let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);
  for(let i=0;i<60;i++){if(child.exitCode!==null)throw Error(log);if(log.includes('http://'))return;await wait(100);}throw Error(`${kind} fixture start timeout`);
}
const boot=`
await new Promise(r=>document.readyState==='complete'?r():window.addEventListener('load',r,{once:true}));
await loadCharacterSelectionAssets();
document.querySelector('#auth').classList.add('hidden');document.querySelector('#game').classList.remove('hidden');
window.getServiceEntryIdentity=()=>7;
window.ServiceEntryContext?.restore(7);
window.serviceEntryFixtureReady=true;
`;
let server;
try{
  for(const kind of Object.keys(ports))await startFixture(kind);
  server=createServer(async(req,res)=>{try{
    const url=new URL(req.url,`http://127.0.0.1:${port}`),p=url.pathname;
    if(p==='/fixture/metrics')return json(res,metrics);
    if(p==='/fixture/config'){
      if(worldTree&&['alberta','g8l_hub'].includes(url.searchParams.get('position'))){
        hubPosition=url.searchParams.get('position');entries.clear();
      }
      if(url.searchParams.has('delay'))delay=Math.max(0,Math.min(120000,Number(url.searchParams.get('delay'))||0));
      if(['TELEPORT','WALK_FALLBACK','ALREADY_NEAR','REJECTED','ACCEPTED','WRONG_POSITION','NORMALIZED_POSITION','UNREADY','STALE'].includes(url.searchParams.get('mode')))mode=url.searchParams.get('mode');
      if(url.searchParams.has('mediaFailure'))mediaFailure=url.searchParams.get('mediaFailure')==='1';
      return json(res,{delay,mode,mediaFailure,...(worldTree?{hubPosition}:{})});
    }
    if(p==='/fixture/boot.mjs'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(boot);}
    let raw='';if(req.method==='POST')for await(const part of req)raw+=part;
    if(p==='/api/ro/agents/7/ownership'){
      const s=await snapshot(selected);
      // Entry's synthetic revision precedes the fixture's seeded arrived projection.
      return json(res,{ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:s.revision-1}});
    }
    if(p==='/api/ro/agents/7/controller'){
      const s=await snapshot(selected),entry=[...entries.values()].at(-1);
      if(worldTree&&entry&&Date.now()-entry.at>=entry.delay&&!['REJECTED','ACCEPTED'].includes(entry.mode))hubPosition='g8l_hub';
      return json(res,{charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:s.revision,
        liveStatus:{fresh:entry?.mode!=='STALE',resident:true,revision:s.revision,map:worldTree?hubPosition:s.map,x:entry?.mode==='WRONG_POSITION'?999:126,y:entry?.mode==='NORMALIZED_POSITION'?77:76}});
    }
    if(p.endsWith('/ownership/commands') && req.method==='POST'){
      const body=JSON.parse(raw);
      if(body.action==='service_enter'){
        try{serviceEntryPayload(body);}catch{return json(res,{error:'SERVICE_ENTRY_INTENT_INVALID'},422);}
        metrics.entryPosts.push(body);selected=body.serviceKind.toLowerCase();
        if(!entries.has(body.commandId))entries.set(body.commandId,{body,kind:selected,at:Date.now(),delay,mode,originMap:hubPosition});
        else if(JSON.stringify(entries.get(body.commandId).body)!==JSON.stringify(body))return json(res,{error:'idempotency_conflict'},409);
        return json(res,{command:{charId:7,commandId:body.commandId,action:'service_enter',status:'QUEUED'}},202);
      }
      const kind=body.action==='service_refine_item'?'refine':body.action.startsWith('service_storage_')?'kafra':'merchant';
      owners.set(body.commandId,kind);metrics.transactionPosts.push(body);
    }
    const id=p.includes('/ownership/commands/')?p.split('/').pop():null;
    if(id && entries.has(id)){
      metrics.entryGets++;const e=entries.get(id),s=await snapshot(e.kind),npc=identity(e.kind,s);
      const status=Date.now()-e.at<e.delay||e.mode==='ACCEPTED'?'ACCEPTED':e.mode==='REJECTED'?'REJECTED':'CONFIRMED';
      const receipt=status==='CONFIRMED'?{operation:'SERVICE_ENTER',status,commandId:id,serviceKind:e.body.serviceKind,npcName:npc.npcName,targetMap:npc.targetMap,x:126,y:76,
        travelMode:['TELEPORT','WALK_FALLBACK','ALREADY_NEAR'].includes(e.mode)?e.mode:'TELEPORT',ready:e.mode!=='UNREADY',resultingRevision:s.revision}:null;
      if(worldTree&&receipt){receipt.originMap=e.originMap;receipt.entryMode=e.originMap==='g8l_hub'?'SAME_MAP':'CROSS_MAP';if(receipt.entryMode==='SAME_MAP')receipt.travelMode='WALK_FALLBACK';}
      return json(res,{command:{charId:7,commandId:id,action:'service_enter',status,resultingRevision:s.revision,receipt,reasonCode:status==='REJECTED'?'SERVICE_ENTRY_RESTART_INTERRUPTED':null}});
    }
    let kind=Object.keys(ports).find(k=>p===`/api/${k}`);
    if(id)kind=owners.get(id);
    if(p.endsWith('/ownership/commands')&&raw){const b=JSON.parse(raw);kind=owners.get(b.commandId);}
    if(p.startsWith('/assets/ui-themes/forge-brothers/')||p.includes('/town-service/')||/\/(Knife|Phracon)\./.test(p)||p.includes('/ui/refine/'))kind='refine';
    if(kind){const r=await fetch(`http://127.0.0.1:${ports[kind]}${req.url}`,{method:req.method,body:raw||undefined,headers:req.headers.range?{range:req.headers.range}:{}});
      if(worldTree&&p===`/api/${kind}`)return json(res,hubSnapshot(kind,await r.json()),r.status);
      res.writeHead(r.status,Object.fromEntries([...r.headers].filter(([k])=>!['transfer-encoding','connection','content-encoding'].includes(k))));res.end(Buffer.from(await r.arrayBuffer()));return;}
    if(p==='/api/ro-assets')return json(res,getRoAssetPublicSnapshot());
    if(p==='/api/session')return json(res,{account:null});
    if(p.startsWith('/api/'))return json(res,{ok:true,online:true});
    if(Object.values(HEIMDALL_ASSETS).some(a=>a.url===p)){
      if(mediaFailure)return json(res,{error:'ISOLATED_MEDIA_FAILURE'},404);
      const file=path.join(assetRoot,p===HEIMDALL_ASSETS.art.url?'art':'video',path.basename(p));
      return serveServiceEntryMedia(p,await readFile(file),res,req);
    }
    const file=p==='/'?path.join(dash,'index.html'):p.startsWith('/ro/')?path.join(root,'public',p):path.join(dash,p);
    if(!path.resolve(file).startsWith(root+path.sep))throw Error('path escape');
    let content=await readFile(file);
    if(p==='/')content=Buffer.from(content.toString().replace('</body>','<script type="module" src="/fixture/boot.mjs"></script></body>'));
    const type={'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.mp4':'video/mp4','.png':'image/png','.jpg':'image/jpeg','.wav':'audio/wav','.mp3':'audio/mpeg','.bmp':'image/bmp'}[path.extname(file)]||'application/octet-stream';
    res.writeHead(200,{'content-type':type,'content-length':content.length,'cache-control':'no-store'});res.end(content);
  }catch(error){json(res,{error:error.message},404);}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  console.log(`SERVICE_ENTRY_ISOLATED_FIXTURE http://127.0.0.1:${port}`);
}catch(error){children.forEach(c=>c.kill());throw error;}
function stop(){server?.close();children.forEach(c=>c.kill());}
process.on('SIGINT',()=>{stop();process.exit(0);});process.on('SIGTERM',()=>{stop();process.exit(0);});
