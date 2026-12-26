// Isolated presentation fixture. No production API forwarding or gameplay runtime.
// node scripts/heimdall-browser-fixture.mjs --assets <private package or candidate folder>
// ?scenario=early|late|404|slow|reject  ?ending=stern|wave|salute forces the random draw.
import http from 'node:http';
import {readFile,access} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {HEIMDALL_ASSETS} from '../ops/ro-stack/dashboard/heimdall-media.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const root=resolve(import.meta.dirname,'..'), dashboard=join(root,'ops/ro-stack/dashboard');
const argv=process.argv.slice(2), option=(key,def)=>argv.includes(key)?argv[argv.indexOf(key)+1]:def;
const assetRoot=resolve(option('--assets','C:/Users/Administrator/Pictures/ROIMG/ELON'));
const manifestPath=join(assetRoot,'manifest/manifest.json');
const manifest=await access(manifestPath).then(()=>readFile(manifestPath,'utf8')).then(JSON.parse,()=>({assets:[]}));
const media=new Map(manifest.assets.map(a=>[a.deploy.browser_url,join(assetRoot,a.private_path)]));
const allAssets=[HEIMDALL_ASSETS.art,...Object.values(HEIMDALL_ASSETS.videos),...Object.values(HEIMDALL_ASSETS.wideVideos),
  HEIMDALL_ASSETS.backdrop,HEIMDALL_ASSETS.closeupBackdrop];
// Candidate files by content-hashed name until F admits them into the private package.
for(const a of allAssets) if(!media.has(a.url)) media.set(a.url,join(assetRoot,a.url.split('/').pop()));
const videoUrls=new Set([...Object.values(HEIMDALL_ASSETS.videos),...Object.values(HEIMDALL_ASSETS.wideVideos)].map(v=>v.url));
const app=await playerPageSource(), html=await readFile(join(dashboard,'index.html'),'utf8');
const chunk=(start,end)=>{const a=app.indexOf(start),b=app.indexOf(end,a);if(a<0||b<0)throw Error('fixture source boundary missing');return app.slice(a,b);};
const productionHandlers=chunk('function renderWorldMapNodes()', 'function syncMapInfoToLive(')+
 chunk('async function waitForWorldMapAuthority(', 'function syncDiscordUi(');
const head=html.slice(html.indexOf('<head>')+6,html.indexOf('</head>'))+(html.slice(html.indexOf('</head>')).match(/<script src="\/ui-theme\.js"><\/script>|<link rel="stylesheet"[^>]*>/g)??[]).join('');
const start=html.lastIndexOf('<section',html.indexOf('id="worldMapOverlay"'));
// The next cardArtPreview div is the exact end of the accepted world-map markup.
const card=html.indexOf('id="cardArtPreview"'), markupEnd=html.lastIndexOf('<div',card);
const markup=html.slice(start,markupEnd).replace('data-game-src=','src=');
const SAVED='payon';
let mode='late', current='prontera', target=null, arrivalAt=Infinity, events=[];
const summary=(id,name)=>({id,name,normalMonsterCount:1,levelRange:{min:1,max:10},primaryMonsters:[]});
function data(){
 if(Date.now()>=arrivalAt&&target)current=target;
 const towns=[{map:'prontera',name:'中央之城 普隆德拉'},{map:'geffen',name:'魔法之都 吉芬'},{map:'payon',name:'山岳之都 斐揚'}].map(t=>({...t,buttonState:t.map===current?'ALREADY_ON_TARGET_MAP':'AVAILABLE'}));
 return {player:{currentMap:current,phase:'AUTO_FARM',savedTown:{map:SAVED,name:SAVED},savedTownSetupRequired:false},towns,
 maps:['prt_fild08','pay_dun00'].map(map=>({map,buttonState:'AVAILABLE',farmSelectionAvailable:true,minLevel:1,cost:0,cooldownSeconds:60})),
 destinationList:{towns,wild:[{map:'prt_fild08',name:'普隆德拉原野'}],caves:[{map:'pay_dun00',name:'斐揚洞穴一樓'}]},
 worldMap:{regions:[],maps:{prt_fild08:summary('prt_fild08','普隆德拉原野'),pay_dun00:summary('pay_dun00','斐揚洞穴一樓')}}};
}
const harness=`
const $=s=>document.querySelector(s);
let worldMapTravelPresentation=null,worldMapTravelModulePromise=null,worldMapOpenGeneration=0;
let selectedWorldMapCategory='towns',selectedWorldMapId='',worldMapDetailTrigger=null,worldMapSavePending=false;
let farmMapAvailabilityData=null,farmMapAvailabilityPromise=null,worldMapNodeLayout=null;
let lastState={derived:{map:'prontera'}},audioPrefs={soundEnabled:true,muted:false,soundVolume:60};
const api=async(url,options)=>{const r=await fetch(url,options);if(!r.ok)throw Error('isolated rejection');return r.json();};
const refresh=async()=>{}; const setMusicContext=()=>{}; const syncGrindTargetSummary=()=>{};
const reportWebPresence=async()=>{};const restartCombatDelivery=()=>{};const restartStatePolling=()=>{};
const combatStreamAvailable=()=>false;const recoverCombatStream=()=>{};const activateDeferredGameImages=()=>{};
const farmTargetBlockedMessage=x=>x;const levelRangeText=()=> 'Lv.1–10';
const loadFarmMapAvailability=async()=>farmMapAvailabilityData=await api('/api/farm-map-availability');
const farmMapAvailabilityFor=id=>farmMapAvailabilityData.maps.find(m=>m.map===id);
const farmMapSelectionAvailable=id=>farmMapAvailabilityFor(id)?.farmSelectionAvailable;
${productionHandlers}
$('#openWorldMap').onclick=()=>openWorldMap();$('#closeWorldMap').onclick=()=>closeWorldMap();
const mode=new URLSearchParams(location.search).get('scenario')||'late';
const forced=new URLSearchParams(location.search).get('ending');
if(forced) Math.random=()=>({stern:0.1,wave:0.5,salute:0.9})[forced];
if(mode==='reject') $('#worldMapTravelVideo').play=()=>Promise.reject(new DOMException('isolated play rejection','NotAllowedError'));
ensureHeimdallMedia().then(m=>m.scheduleLogin(mode==='slow'?{saveData:true}:{},()=>true));
setInterval(async()=>{const evidence=await api('/__evidence');$('#fixtureEvidence').textContent=JSON.stringify(evidence);},250);
`;
http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://fixture');
 const send=(status,body,type='application/json')=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store'});res.end(body);};
 if(url.pathname==='/'){
  mode=url.searchParams.get('scenario')||'late';current='prontera';target=null;arrivalAt=Infinity;events=[];
  return send(200,`<!doctype html><html><head>${head}<style>#fixtureEvidence{display:block;max-width:100%;overflow-wrap:anywhere;font-size:10px}</style></head><body><main id="game"><p>隔離呈現測試，無真實玩家交易</p><button id="openWorldMap">彩虹橋</button><output id="fixtureEvidence"></output>${markup}<audio id="bgm"></audio></main><script src="/__harness.js"></script></body></html>`,'text/html; charset=utf-8');
 }
 if(url.pathname==='/__harness.js')return send(200,harness,'text/javascript; charset=utf-8');
 if(url.pathname==='/__evidence')return send(200,JSON.stringify({mode,current,events}));
 if(url.pathname==='/api/farm-map-availability')return send(200,JSON.stringify(data()));
 if(['/api/world-map-teleport','/api/grind-target'].includes(url.pathname)&&req.method==='POST'){
  let text='';for await(const c of req)text+=c;const {mapId}=JSON.parse(text);
  events.push({event:'REQUEST',path:url.pathname,mapId,time:Date.now()});
  await new Promise(r=>setTimeout(r,1400));target=mapId;arrivalAt=Date.now()+(mode==='early'?500:11500);
  events.push({event:'ACCEPT',mapId,time:Date.now()});return send(200,JSON.stringify({accepted:true,reason:'WORLD_MAP_TELEPORT_QUEUED'}));
 }
 if(url.pathname.startsWith('/api/'))return send(404,'{}');
 let file;
 if(media.has(url.pathname)){
   events.push({event:'MEDIA_REQUEST',url:url.pathname,range:req.headers.range??null,time:Date.now()});
   if(videoUrls.has(url.pathname)&&mode==='404')return send(404,'missing');
   if(videoUrls.has(url.pathname)&&mode==='slow')await new Promise(r=>setTimeout(r,15000));
   file=media.get(url.pathname);
 }else{
   const base=url.pathname.startsWith('/ro/')?join(root,'public'):dashboard;
   file=resolve(base,'.'+url.pathname);if(!file.startsWith(base+sep))return send(403,'{}');
 }
 const bytes=await readFile(file),ext=extname(file);
 const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.mp4':'video/mp4','.json':'application/json','.png':'image/png'}[ext]||'application/octet-stream';
 const headers={'content-type':mime,'content-length':bytes.length,'cache-control':media.has(url.pathname)?'public, max-age=31536000, immutable':'no-store'};
 if(ext==='.mp4'){
  headers['accept-ranges']='bytes';const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??'');
  if(range){const a=Number(range[1]),b=range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
    if(a>b||a>=bytes.length){res.writeHead(416,{'content-range':`bytes */${bytes.length}`});return res.end();}
    res.writeHead(206,{...headers,'content-length':b-a+1,'content-range':`bytes ${a}-${b}/${bytes.length}`});return res.end(bytes.subarray(a,b+1));}
 }
 res.writeHead(200,headers);res.end(bytes);
 }catch(e){res.writeHead(404);res.end(String(e.message));}
}).listen(Number(option('--port','8803')),'127.0.0.1',()=>console.log('HEIMDALL_ISOLATED_FIXTURE port='+option('--port','8803')));
