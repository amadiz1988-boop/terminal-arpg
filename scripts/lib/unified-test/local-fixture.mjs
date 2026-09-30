// Tool self-test only. No rAthena, gameplay authority, database, account or receipt.
import { createServer } from 'node:http';

export async function startLocalFixture({staleProjection=false}={}) {
  const requests=[];
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;requests.push({method:req.method,path});
    res.setHeader('cache-control','no-store');
    if(path==='/api/fixture-state'){res.setHeader('content-type','application/json');res.end(JSON.stringify({revision:7,label:'server-observed',source:'TOOL_FIXTURE'}));return;}
    if(path==='/api/echo'&&req.method==='POST'){res.setHeader('content-type','application/json');res.end('{"ok":true}');return;}
    if(path==='/favicon.ico'){res.writeHead(204);res.end();return;}
    if(!['/','/second'].includes(path)){res.writeHead(404);res.end('missing');return;}
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unified platform tool fixture</title><style>body{font:16px Arial;margin:16px}main{max-width:700px}button,input,a{padding:8px;margin:5px}#drag{width:50px;height:50px;background:#336699;touch-action:none}#dialog{padding:16px}#spacer{height:1000px}</style></head><body><main><h1>Tool fixture</h1><p>This page only verifies the test platform.</p><label>Input<input id="input" aria-label="Input"></label><button id="refresh">Read server value</button><output id="value">waiting</output><button id="open">Open dialog</button><dialog id="dialog"><p>Dialog ready</p><button id="close">Close</button></dialog><a id="next" href="/second">Second page</a><div id="location">${path}</div><div id="drag" role="button" tabindex="0">Drag</div><output id="dragged">no</output><div id="spacer"></div><p id="bottom">End</p></main><script>
    document.querySelector('#refresh').onclick=async()=>{const r=await fetch('/api/fixture-state');const s=await r.json();document.querySelector('#value').textContent=${staleProjection?'"stale"':'s.label'};};
    document.querySelector('#open').onclick=()=>document.querySelector('#dialog').showModal();document.querySelector('#close').onclick=()=>document.querySelector('#dialog').close();
    let moving=false;const d=document.querySelector('#drag');d.onpointerdown=e=>{moving=true;d.setPointerCapture(e.pointerId);};d.onpointermove=e=>{if(moving)document.querySelector('#dragged').textContent='yes';};d.onpointerup=()=>moving=false;
    </script></body></html>`);
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  return {origin:'http://127.0.0.1:'+server.address().port,requests,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
