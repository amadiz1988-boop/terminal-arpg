// Isolated source/DOM fixture only: no Dashboard import, DB, gameplay or runtime.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectPlayerCombatEvent } from '../ops/ro-stack/player-gameplay-log.mjs';
import { nativeLifeEventLine } from '../ops/ro-stack/web-observation.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dashboard = resolve(root, 'ops/ro-stack/dashboard');
const baseline = 'c0d313b93d07a04ba8e8e984916a42bb1f385152';
const port = Number(process.env.COMBAT_LOG_FIXTURE_PORT || 8929);
if (!Number.isInteger(port) || port < 1024 || port === 8788) throw Error('ISOLATED_PORT_REQUIRED');
const html = await readFile(resolve(dashboard, 'index.html'), 'utf8');
const current = await playerPageSource();
const old = execFileSync('git', ['show', baseline + ':ops/ro-stack/dashboard/app.js'],
  { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 2*1024*1024 });
function extract(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start < 0) throw Error('MISSING_FUNCTION_' + name);
  const open = source.indexOf('{', start);
  let depth=0;
  for(let i=open;i<source.length;i++){
    if(source[i]==='{')depth++;
    if(source[i]==='}'&&--depth===0)return source.slice(start,i+1);
  }
  throw Error('UNCLOSED_FUNCTION_' + name);
}
const runtimeInstanceId='11111111-1111-4111-8111-111111111111';
const event=(sequence,eventType,facts)=>({cursor:String(9007199254740990n+BigInt(sequence)),
 eventId:`${runtimeInstanceId}:${sequence}`,runtimeInstanceId,producerSequence:String(sequence),executionEpoch:'9007199254740993',
 accountId:2000163,charId:150105,occurredAt:'2026-09-28T13:00:00.123Z',eventType,map:'prt_fild05',isTest:true,
 source:{COMBAT_HIT:'rathena.status.damage',MONSTER_KILL:'rathena.mob.dead',LOOT_ACQUIRED:'rathena.inventory.pickup'}[eventType]??'intent',facts});
const hitFacts={mobId:1002,entityId:999,sourceEntityId:150105,damage:42,hpBefore:100,hpAfter:58,skillId:0,
 attribution:'RATHENA_SOURCE_MASTER',evidenceKind:'STATUS_DAMAGE_APPLIED'};
const raw=[event(1,'MONSTER_TARGET',{mobId:1002,entityId:999}),event(2,'MONSTER_ATTACK',{mobId:1002,entityId:999}),
 event(11,'COMBAT_HIT',hitFacts),event(12,'COMBAT_HIT',hitFacts),
 event(13,'MONSTER_KILL',{mobId:1002,entityId:999,attribution:'RATHENA_FINAL_KILL_CREDIT',evidenceKind:'MOB_DEAD_FINAL'}),
 event(14,'LOOT_ACQUIRED',{itemId:909,amount:2,floorId:777,evidenceKind:'PA_PICKUP_INVENTORY_CONFIRMED'})];
const lineFor=e=>nativeLifeEventLine({...e,eventType:e.eventType==='COMBAT_HIT'?'MONSTER_HIT':e.eventType,mobName:'波利',itemName:'傑勒比結晶'});
const events=raw.map(e=>projectPlayerCombatEvent(e,lineFor)).filter(Boolean);
const extra=projectPlayerCombatEvent(event(15,'COMBAT_HIT',hitFacts),lineFor);
function script(isBaseline) {
  const source = isBaseline ? old : current;
  const functions=['eventClass','eventNode','damageEvent','shouldRenderPlayerLog','localize','renderEventDelta'];
  if(!isBaseline) functions.push('renderNativeCombatDelta');
  return `
const $ = s=>document.querySelector(s);
let nativeCombatEventId='0',nativeCombatEventIds=new Set(),eventLines=[],lastEventAt=0;
const damageAccumulation=new Map(),names={};
const passiveProcName=()=>'',monsterDisplayName=x=>x;
const playInterfaceEventSound=()=>{},presentCombatEvent=()=>{};
${functions.map(name=>extract(source,name)).join('\n')}
$('#auth').classList.add('hidden');
$('#game').classList.remove('hidden');
$('#logMapPosition').textContent='普隆德拉原野 (274, 243)';
document.querySelectorAll('form').forEach(f=>f.addEventListener('submit',e=>e.preventDefault()));
const events=${JSON.stringify(events)},extra=${JSON.stringify(extra)};
const legacy=${JSON.stringify(raw.map(lineFor))};
const initial=()=>{${isBaseline?'renderEventDelta(legacy,true)':'renderNativeCombatDelta(events,true)'};report();};
const report=()=>{$('#fixtureStatus').textContent='SOURCE FIXTURE ONLY | '+document.querySelectorAll('#log .event').length+' rows';};
$('#fixtureReplay').onclick=()=>{${isBaseline?'renderEventDelta(legacy,false)':'renderNativeCombatDelta(events,false)'};report();};
$('#fixtureHit').onclick=()=>{${isBaseline?'renderEventDelta([extra.line],false)':'renderNativeCombatDelta([extra],false)'};report();};
$('#fixtureReset').onclick=initial;
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
 document.querySelectorAll('[data-tab],.panel').forEach(e=>e.classList.remove('active'));
 b.classList.add('active');document.getElementById(b.dataset.tab)?.classList.add('active');
});
initial();
$('#hunt').scrollIntoView({block:'start'});
`;
}
const controls='<aside style="position:fixed;bottom:0;right:0;z-index:99999;background:white;color:black;font:12px sans-serif;padding:4px"><span id="fixtureStatus">SOURCE FIXTURE ONLY</span><button id="fixtureReplay">Replay same IDs</button><button id="fixtureHit">Distinct hit ID</button><button id="fixtureReset">Reset fixture</button></aside>';
const page=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
 .replace('</body>',controls+'<script src="/fixture.js"></script></body>');
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method!=='GET'){res.writeHead(405);res.end();return;}
  if(url.pathname==='/'){
   res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
   res.end(page.replace('/fixture.js','/fixture.js?baseline='+url.searchParams.get('baseline')));return;
  }
  if(url.pathname==='/fixture.js'){
   res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store'});
   res.end(script(url.searchParams.get('baseline')==='1'));return;
  }
  // Only frozen source styles and their local image/font dependencies.
  const relative=decodeURIComponent(url.pathname).slice(1);
  if(!/\.(css|png|jpe?g|webp|gif|svg|woff2?|ttf|bmp)$/i.test(relative)){res.writeHead(404);res.end();return;}
  const base=relative.startsWith('ro/')?resolve(root,'public'):dashboard;
  const target=resolve(base,relative);
  if(!target.startsWith(base+sep)){res.writeHead(403);res.end();return;}
  const body=await readFile(target);
  const ext=relative.split('.').at(-1);
  const type={css:'text/css',png:'image/png',svg:'image/svg+xml',webp:'image/webp',jpg:'image/jpeg',gif:'image/gif'};
  res.writeHead(200,{'content-type':type[ext]||'application/octet-stream'});res.end(body);
 }catch{res.writeHead(404);res.end();}
});
server.listen(port,'127.0.0.1',()=>console.log(JSON.stringify({fixture:'SOURCE_ONLY',pid:process.pid,url:'http://127.0.0.1:'+port})));
const stop=()=>server.close(()=>process.exit(0));
process.on('SIGINT',stop);process.on('SIGTERM',stop);
