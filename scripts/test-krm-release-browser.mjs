// Isolated combined rendering acceptance. Real product HTML/CSS/modules, synthetic
// service transports only. Never connects to Production, SQL or a game runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {getRoAssetPublicSnapshot} from '../ops/ro-stack/ro-asset-resolver.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'), output=path.join(root,'.local/krm-release/browser');
await fs.mkdir(output,{recursive:true});
const ports={merchant:18931,refine:18932,kafra:18933}, children=[], commandOwners=new Map(), evidence=[];
let browser,server;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(name){
 const child=spawn(process.execPath,[`scripts/${name}-browser-fixture.mjs`],{cwd:root,windowsHide:true,env:{...process.env,[`${name.toUpperCase()}_FIXTURE_PORT`]:String(ports[name])},stdio:['ignore','pipe','pipe']});children.push(child);
 let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);
 for(let i=0;i<60;i++){if(child.exitCode!==null)throw Error(log);if(log.includes('http://'))return;await wait(100);}throw Error('fixture start timeout');
}
const json=(res,data)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));};
try{
 for(const name of Object.keys(ports))await fixture(name);
 server=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://127.0.0.1:18930'),p=url.pathname;
  let service=p.startsWith('/api/merchant')?'merchant':p.startsWith('/api/refine')?'refine':p.startsWith('/api/kafra')?'kafra':null;
  let body; if(req.method==='POST'){let raw='';for await(const part of req)raw+=part;body=raw;
   if(p.endsWith('/ownership/commands')){const v=JSON.parse(raw);service=v.action==='service_refine_item'?'refine':v.action.startsWith('service_storage_')?'kafra':'merchant';commandOwners.set(v.commandId,service);}}
  if(p.includes('/ownership/commands/'))service=commandOwners.get(p.split('/').pop());
  if(p.startsWith('/assets/ui-themes/forge-brothers/')||p.includes('/town-service/')||/\/(Knife|Phracon)\./.test(p)||p.includes('/ui/refine/'))service='refine';
  if(service){const r=await fetch(`http://127.0.0.1:${ports[service]}${req.url}`,{method:req.method,body,headers:req.headers.range?{range:req.headers.range}:{}});res.writeHead(r.status,Object.fromEntries([...r.headers].filter(([k])=>!['transfer-encoding','connection','content-encoding'].includes(k))));res.end(Buffer.from(await r.arrayBuffer()));return;}
  if(p==='/api/ro-assets'){json(res,getRoAssetPublicSnapshot());return;}
  if(p==='/api/session'){json(res,{account:null});return;}if(p.startsWith('/api/')){json(res,{ok:true,online:true});return;}
  const relative=p==='/'?'ops/ro-stack/dashboard/index.html':p.startsWith('/ro/')?`public${p}`:`ops/ro-stack/dashboard${p}`;
  const file=path.resolve(root,relative);if(!file.startsWith(root+path.sep))throw Error('path escape');
  const b=await fs.readFile(file);const type={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.bmp':'image/bmp','.wav':'audio/wav','.mp3':'audio/mpeg'}[path.extname(file)]||'application/octet-stream';res.writeHead(200,{'content-type':type});res.end(b);
 }catch(e){res.writeHead(404,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(18930,'127.0.0.1',resolve);});
 browser=await chromium.launch({headless:true,channel:process.env.KRM_BROWSER_CHANNEL||'msedge'});
 for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  const context=await browser.newContext({viewport});const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const u=new URL(route.request().url());return ['127.0.0.1'].includes(u.hostname)||['data:','blob:'].includes(u.protocol)?route.continue():route.abort();});
  await page.goto('http://127.0.0.1:18930/');await page.waitForFunction(()=>typeof renderGameplayLogDelta==='function'&&document.querySelector('#loginSubmit')?.disabled===false);
  // Render-only fixture entrance; no authenticated player or gameplay claim.
  await page.evaluate(()=>{document.querySelector('#auth').classList.add('hidden');document.querySelector('#game').classList.remove('hidden');});
  const checkWidth=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('[data-tab=merchant]').click();await page.getByRole('button',{name:'購買 1 個',exact:true}).waitFor();
  let m=await(await fetch('http://127.0.0.1:18931/metrics')).json();
  await page.getByRole('button',{name:'購買 1 個',exact:true}).evaluate(b=>{b.click();b.click();});
  await page.waitForFunction(()=>document.querySelector('#merchantStatus').textContent.includes('伺服器已確認'));
  assert.equal((await(await fetch('http://127.0.0.1:18931/metrics')).json()).postCount,m.postCount+1);
  await page.getByRole('button',{name:'販售 1 個',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#merchantStatus').textContent.includes('伺服器已確認')&&!document.querySelector('#merchantRefresh').disabled&&document.querySelector('#merchantContent').textContent.includes('販售物品'));
  const sold=await(await fetch('http://127.0.0.1:18931/metrics')).json();assert.equal(sold.postCount,m.postCount+2);assert.equal(sold.zeny,m.zeny-25);
  await checkWidth();await page.screenshot({path:path.join(output,`${viewport.width}-merchant.png`)});evidence.push({viewport,service:'Merchant',buy:true,sell:true,doubleClickOnePost:true});
  await fetch('http://127.0.0.1:18932/fixture/SUCCESS',{method:'POST'});
  await page.locator('[data-tab=refine]').click();await page.locator('.forge-list-row').first().waitFor();
  await page.locator('.forge-list-row').first().click();await page.getByRole('button',{name:'精煉',exact:true}).last().click();
  await page.waitForFunction(()=>document.querySelector('#refine').dataset.state==='CONFIRMED');
  assert.equal((await(await fetch('http://127.0.0.1:18932/metrics')).json()).postCount,1);
  await checkWidth();await page.screenshot({path:path.join(output,`${viewport.width}-refine.png`)});evidence.push({viewport,service:'Refine',receiptAndReadback:true,postCount:1});
  await fetch('http://127.0.0.1:18933/test/reset');await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('#kafra').dataset.state==='READY');
  await page.getByRole('button',{name:'存入',exact:true}).first().click();await page.waitForFunction(()=>document.querySelector('#kafra').dataset.state==='CONFIRMED');
  await page.getByRole('button',{name:'領出',exact:true}).first().click();await page.waitForFunction(()=>document.querySelector('#kafra').dataset.state==='CONFIRMED');
  await checkWidth();await page.screenshot({path:path.join(output,`${viewport.width}-kafra.png`)});evidence.push({viewport,service:'Kafra',deposit:true,withdraw:true});
  await page.locator('[data-tab=skills]').click();await page.evaluate(async()=>{await loadCharacterSelectionAssets();await loadSkillTrees();lastSkillTreeSignature='';renderSkillTree({classId:0,skillPoint:1},{basicSkillLevel:0,skills:[],skillPoint:1});});
  assert.ok(await page.locator('#skillList .skill-tree-grid button').count());
  await page.waitForFunction(()=>[...document.querySelectorAll('#skillList .skill-tree-node img')].every(i=>i.complete&&i.naturalWidth>0));
  assert.equal((await page.locator('#skillList').innerText()).includes('缺圖'),false);await checkWidth();await page.screenshot({path:path.join(output,`${viewport.width}-skills.png`)});
  await page.locator('[data-tab=hunt]').click();
  await page.evaluate(async()=>{renderGameplayLogDelta({events:[{id:'krm-render-smoke',at:'2026-09-28 12:34:56',line:'掛機停止指令已確認'}]});await ensureMap('prontera');renderMinimap({map:'prontera',playerX:150,playerY:150,freshness:{ageMs:0,maxAgeMs:15000,authoritativeAt:Date.now()},available:true,monsters:[],players:[],portals:[],npcs:[],route:[]});});
  await page.waitForFunction(()=>document.querySelector('#minimap').dataset.backgroundMode==='RO_ORIGINAL');
  await page.locator('#minimap').screenshot({path:path.join(output,`${viewport.width}-minimap.png`)});
  assert.ok((await page.locator('#log').innerText()).includes('12:34:56'));await page.locator('#log').screenshot({path:path.join(output,`${viewport.width}-log.png`)});
  evidence.push({viewport,preserved:['gameplay-log','minimap-original-background-and-marker','skill-tree'],pageErrors:errors});assert.deepEqual(errors,[]);await context.close();
 }
 await fs.writeFile(path.join(output,'results.json'),JSON.stringify({pass:true,evidence,authority:'SYNTHETIC_PRESENTATION_ONLY'},null,2));console.log(JSON.stringify({pass:true,evidence}));
}catch(e){await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({error:e.stack,evidence},null,2));throw e;}
finally{await browser?.close();server?.closeAllConnections();await new Promise(r=>server?server.close(r):r());for(const child of children)child.kill();}
