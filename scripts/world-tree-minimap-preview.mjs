// Local component fixture: actual Dashboard painter + manager, synthetic samples.
// This HTTP server serves only the routes below and never calls gameplay APIs.
import http from 'node:http';
import fs from 'node:fs';
const app=fs.readFileSync('ops/ro-stack/dashboard/app.js','utf8');
const painter=app.slice(app.indexOf('function syncMinimapCanvas('),app.indexOf("window.addEventListener('resize'",app.indexOf('function paintMinimap(')));
const script=`
const $=s=>document.querySelector(s), api=roOriginalMinimap;
let minimapFrame=null,minimapLastPaint=0,minimapTerrain=null,minimapTerrainKey='',damageFlashUntil=0;
let minimapCombatObserved=false,minimapPlayerStale=false,minimapTracks=new Map();
let mapFieldName='g8l_hub',mapField={width:40,height:32,cells:new Uint8Array(1280).fill(1)};
let minimapLive={map:'g8l_hub',playerX:19,playerY:16};
const manager=api.createManager({onChange:()=>requestAnimationFrame(paintMinimap)});
const originalMinimapApi=()=>api,ensureOriginalMinimapManager=()=>manager,minimapPresenceApi=()=>null;
const sampleMinimapTrack=()=>({x:minimapLive.playerX,y:minimapLive.playerY});
${painter}
window.addEventListener('resize',()=>requestAnimationFrame(paintMinimap));
async function select(map,x,y){mapFieldName=map;minimapLive={map,playerX:x,playerY:y};mapField=map==='g8l_hub'?{width:40,height:32,cells:new Uint8Array(1280).fill(1)}:{width:312,height:392,cells:new Uint8Array(312*392).fill(1)};await manager.load(map);requestAnimationFrame(paintMinimap);$('#status').textContent=map+' ('+x+', '+y+') | '+manager.state(map).mode+' | SYNTHETIC COMPONENT';}
$('#arrive').onclick=()=>select('g8l_hub',19,16);
$('#move').onclick=()=>select('g8l_hub',24,20);
$('#service').onclick=()=>select('g8l_hub',19,24);
$('#edge').onclick=()=>select('g8l_hub',1,1);
$('#leave').onclick=()=>select('prontera',100,100);
$('#reload').onclick=()=>location.reload();
$('#mobile').onclick=()=>{document.querySelector('main').style.maxWidth='354px';requestAnimationFrame(paintMinimap);};
$('#desktop').onclick=()=>{document.querySelector('main').style.maxWidth='744px';requestAnimationFrame(paintMinimap);};
select('g8l_hub',19,16);
`;
const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>G110 isolated minimap</title>
<style>body{background:#121720;color:#eef;font:14px system-ui;margin:12px}main{max-width:744px;margin:auto}nav{display:flex;gap:6px;flex-wrap:wrap}button{padding:8px}canvas{max-width:100%;display:block}p{line-height:1.5}</style>
<main><p>世界樹小地圖隔離驗證。使用合成座標樣本，未連接正式伺服器；底圖地形未校準。</p><nav><button id="arrive">抵達樣本</button><button id="move">移動樣本</button><button id="service">切換服務樣本</button><button id="edge">邊緣樣本</button><button id="leave">離開樣本</button><button id="reload">重新整理</button><button id="mobile">手機寬度</button><button id="desktop">桌機寬度</button></nav><p id="status"></p><div><canvas id="minimap" width="720" height="720"></canvas></div></main><script src="/original-minimap.js"></script><script src="/fixture.js"></script>`;
const ordinary='C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/public/ro/client/minimaps/prontera.png';
const routes=new Map([
  ['/',()=>['text/html; charset=utf-8',html]],['/fixture.js',()=>['text/javascript; charset=utf-8',script]],
  ['/original-minimap.js',()=>['text/javascript',fs.readFileSync('ops/ro-stack/dashboard/original-minimap.js')]],
  ['/ro/client/minimaps/manifest.json',()=>['application/json',fs.readFileSync('public/ro/client/minimaps/manifest.json')]],
  ['/ro/client/minimaps/g8l_hub.png',()=>['image/png',fs.readFileSync('public/ro/client/minimaps/g8l_hub.png')]],
  ['/ro/client/minimaps/prontera.png',()=>['image/png',fs.readFileSync(ordinary)]],
]);
const server=http.createServer((req,res)=>{try{const route=routes.get(new URL(req.url,'http://localhost').pathname);if(!route){res.writeHead(404);res.end();return;}const [type,body]=route();res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);}catch{res.writeHead(500);res.end('fixture unavailable');}});
server.listen(18791,'127.0.0.1',()=>console.log('ISOLATED_COMPONENT http://127.0.0.1:18791; no game runtime'));
