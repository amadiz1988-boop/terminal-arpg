// Isolated presentation only: shipped HTML/CSS/JS, existing in-memory Web fixture,
// and event-driven Native-shaped frames. No Dashboard, DB, or rAthena process.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const dash = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
export const viewports = [{width:1440,height:900},{width:390,height:844}];
export async function visualSession(viewport, {anonymous = false, transformAsset} = {}) {
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const fixture = createFixture({realPage: {index:readFileSync(new URL('index.html',dash),'utf8'),
    registry:readFileSync(new URL('world-tree/registry.generated.mjs',dash),'utf8')},
    publicRoot:process.env.QA_G6B_PUBLIC_ROOT});
  const serve = fixture.server.listeners('request')[0];
  fixture.server.removeAllListeners('request');
  const viewers = new Set(), posts = [], requests = [];
  let seq = 0, phase = 'IDLE', revision = 40, admitted;
  const fields = () => ({rev:revision,map:'prt_fild08',x:170,y:375,owner:'SERVER_AGENT',resident:true,
    phase,mode:phase === 'AUTO_FARM'?'AUTO_FARM':'PERSISTENT_IDLE',job:0,lv:[10,10],hp:[100,100],sp:[50,50]});
  const controller = () => ({charId:9,revision,available:true,ownershipState:'SERVER_AGENT',
    actions:{startFarm:phase==='IDLE',stopFarm:phase==='AUTO_FARM'}});
  const push = () => {const row={cid:9,epoch:'qa-g6b',seq:++seq,f:fields()};
    for(const res of viewers) res.write(`event: delta\ndata: ${JSON.stringify(row)}\n\n`);};
  const json = (res, body, status=200) => {res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));};
  fixture.server.on('request', async(req,res) => {
    const p = new URL(req.url,'http://fixture').pathname; requests.push({path:p,method:req.method});
    if (p==='/api/session' && anonymous) return json(res,{error:'not_authenticated'},401);
    if (p==='/api/health') return json(res,{ok:true,passwordLoginEnabled:true,googleEnabled:true,discordEnabled:true});
    if (p==='/api/state-stream') {
      res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
      viewers.add(res);res.write(`event: full\ndata: ${JSON.stringify({cid:9,epoch:'qa-g6b',seq:++seq,f:fields()})}\n\n`);
      req.on('close',()=>viewers.delete(res));return;
    }
    if(p.endsWith('/controller'))return json(res,controller());
    if(p==='/api/automation' && req.method==='POST') {
      let body='';for await(const chunk of req)body+=chunk;
      const data=JSON.parse(body);posts.push(data);admitted=data;
      return json(res,{command:{commandId:data.commandId,charId:9,seq:1,action:data.action==='start'?'start_farm':'stop_farm',status:'QUEUED'}},202);
    }
    if(transformAsset && /\.(css|js|mjs)$/.test(p)) {
      try {const original=readFileSync(new URL('.'+p,dash),'utf8'),body=transformAsset(p,original);
        if(body!==original){res.writeHead(200,{'content-type':p.endsWith('.css')?'text/css':'text/javascript'});return res.end(body);}}
      catch {}
    }
    return serve(req,res);
  });
  await new Promise(resolve=>fixture.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${fixture.server.address().port}`;
  const browser=await chromium.launch({headless:true,channel:process.env.QA_G6B_BROWSER_CHANNEL||'msedge'});
  const context=await browser.newContext({viewport,deviceScaleFactor:1,hasTouch:viewport.width<500,serviceWorkers:'block'});
  const page=await context.newPage(), errors=[];
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.addInitScript(()=>{localStorage.setItem('ghost-island.game-background.v1','05');});
  const close=async()=>{await context.close();await browser.close();fixture.server.closeAllConnections();await new Promise(r=>fixture.server.close(r));};
  try {
    await page.goto(origin);
    if(anonymous)await page.locator('#username').waitFor({state:'visible'});
    else {await page.locator('#selectEnter').click();await page.waitForFunction(()=>document.querySelector('#game')?.dataset.hydrationState==='background-ready');
      // G8L-211 P1-C: login lands in the lobby; these checks are about the hunt page, so open it like a player would.
      await page.locator('#game .tabs > button[data-tab="hunt"]').click();
      await page.waitForFunction(()=>!document.querySelector('#start').disabled);}
    await page.evaluate(()=>document.fonts.ready);
  }catch(error){await close();throw error;}
  return {page,fixture,posts,requests,errors,close,
    confirm:()=>{assert.ok(admitted);phase=admitted.action==='start'?'AUTO_FARM':'IDLE';revision++;push();
      const data={characterId:9,command:{commandId:admitted.commandId,charId:9,seq:1,
        action:admitted.action==='start'?'start_farm':'stop_farm',status:'CONFIRMED',controller:controller()}};
      for(const res of viewers)res.write(`event: command\ndata: ${JSON.stringify(data)}\n\n`);},
    pushPhase:(value)=>{phase=value;revision++;push();}};
}
export async function geometry(page) {
  return page.evaluate(()=>{
    const rect=s=>{const e=document.querySelector(s),r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,documentY:r.y+scrollY};};
    const style=getComputedStyle(document.body);
    return {containers:Object.fromEntries(['#game','.hunt-toolbar','.combat-window','.hunt-stats-window','.map-window'].map(s=>[s,rect(s)])),
      scroll:{x:scrollX,y:scrollY},documentHeight:document.documentElement.scrollHeight,
      body:rect('body'),background:{image:style.backgroundImage,attachment:style.backgroundAttachment,size:style.backgroundSize},
      start:{disabled:document.querySelector('#start').disabled,opacity:getComputedStyle(document.querySelector('#start')).opacity},
      notice:document.querySelector('#automationNotice').textContent};
  });
}
export async function loginMetrics(page) {
  return page.evaluate(()=>{
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
    return {card:rect(document.querySelector('#loginForm')),stage:rect(document.querySelector('.ro-login-stage')),
      fields:['#username','#password','#passwordConfirm','#characterName','#loginSubmit'].map(s=>{
        const e=document.querySelector(s),c=getComputedStyle(e);return {selector:s,...rect(e),color:c.color,background:c.backgroundColor,
          backgroundImage:c.backgroundImage,fontSize:c.fontSize};}),
      text:[...document.querySelectorAll('#loginForm .sr-only, .ro-login-registration, .ro-login-oauth-hint')].filter(e=>e.getClientRects().length)
        .map(e=>({text:e.textContent,color:getComputedStyle(e).color,...rect(e)}))};
  });
}
