// Isolated Kafra Jensen film presentation acceptance. Real Kafra modules/CSS,
// synthetic storage transport (kafra-browser-fixture). No Production, SQL or game runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),dash=path.join(root,'ops/ro-stack/dashboard'),output=path.join(root,'.local/kafra-jensen-film');
await fs.mkdir(output,{recursive:true});
const FIXTURE=18943,PORT=18940,wait=ms=>new Promise(r=>setTimeout(r,ms));
const {serveServiceEntryMedia}=await import('../ops/ro-stack/dashboard/service-entry-media-http.mjs');
const harness=await fs.readFile(path.join(root,'scripts/kafra-film-harness.html'));
const types={'.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.wav':'audio/wav','.mp4':'video/mp4'};
let fixture,server,browser;const evidence=[];
try{
 fixture=spawn(process.execPath,['scripts/kafra-browser-fixture.mjs'],{cwd:root,windowsHide:true,env:{...process.env,KAFRA_FIXTURE_PORT:String(FIXTURE)},stdio:['ignore','pipe','pipe']});
 let log='';fixture.stdout.on('data',d=>log+=d);fixture.stderr.on('data',d=>log+=d);
 for(let i=0;i<60&&!log.includes('http://');i++)await wait(100);if(!log.includes('http://'))throw Error('fixture: '+log);
 const base='http://127.0.0.1:'+FIXTURE;
 server=createServer(async(req,res)=>{try{
  const p=new URL(req.url,'http://x').pathname;
  if(p.startsWith('/api/')||p.startsWith('/test/')||p==='/metrics'){let body;if(req.method==='POST'){body='';for await(const c of req)body+=c;}
   const r=await fetch(base+req.url,{method:req.method,body,headers:body?{'content-type':'application/json'}:{}});res.writeHead(r.status,{'content-type':'application/json'});res.end(Buffer.from(await r.arrayBuffer()));return;}
  if(p==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(harness);return;}
  const file=p.startsWith('/ro/')?path.join(root,'public',p):path.join(dash,p);if(!file.startsWith(root+path.sep))throw Error('escape');
  const b=await fs.readFile(file);if(serveServiceEntryMedia(p,b,res,req,{}))return;
  res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream'});res.end(b);
 }catch(e){res.writeHead(404);res.end(String(e.message));}});
 await new Promise(r=>server.listen(PORT,'127.0.0.1',r));
 browser=await chromium.launch({headless:true,channel:process.env.KRM_BROWSER_CHANNEL||'msedge',args:['--autoplay-policy=no-user-gesture-required']});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,hasTouch:viewport.width===390});const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await fetch(base+'/test/reset');
  await page.goto('http://127.0.0.1:'+PORT+'/');await page.waitForFunction(()=>window.harnessReady);
  const costumes=[];
  await page.evaluate(()=>openKafra());await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='READY');
  costumes.push(await page.locator('.kafra-scene').getAttribute('data-kafra-image'));
  assert.ok(costumes[0].startsWith('JENSEN/'));
  // Sound: silent film element, gapless ambience loop and one shock hit on entry.
  await page.waitForFunction(()=>document.querySelector('.kafra-film')?.dataset.ambient==='playing',null,{timeout:15000});
  assert.equal(await page.evaluate(()=>document.querySelector('.kafra-film').muted),true);
  // Entry: the shock segment plays first, then the ambient loop.
  await page.waitForFunction(()=>{const v=document.querySelector('.kafra-film');return v.readyState>=2&&v.currentTime>=5.5&&v.currentTime<7;},null,{timeout:15000});
  await page.locator('.town-service-surface').screenshot({path:path.join(output,viewport.width+'-shock.png')});
  await page.waitForFunction(()=>{const v=document.querySelector('.kafra-film');return !v.paused&&v.currentTime>=2.4&&v.currentTime<3.2;},null,{timeout:15000});
  assert.equal(await page.evaluate(()=>document.querySelector('.kafra-film').dataset.shockAudio),'1');
  const toggle=page.locator('.kafra-scene .forge-sound');const before=await toggle.getAttribute('aria-label');
  await toggle.click();assert.notEqual(await toggle.getAttribute('aria-label'),before);await toggle.click();assert.equal(await toggle.getAttribute('aria-label'),before);
  await page.locator('.town-service-surface').screenshot({path:path.join(output,viewport.width+'-ambient.png')});
  const loop=await page.evaluate(async()=>{const v=document.querySelector('.kafra-film');let max=0;const t0=performance.now();while(performance.now()-t0<6500){max=Math.max(max,v.currentTime);await new Promise(r=>setTimeout(r,50));}return max;});
  assert.ok(loop<5.05,'ambient loop entered the shock segment: '+loop);
  const glass=await page.evaluate(()=>getComputedStyle(document.querySelector('.kafra-scene .town-service-storage-window')).backgroundColor);
  assert.match(glass,viewport.width===390?/rgba\(28, 16, 8, 0\.3\)/:/rgba\(28, 16, 8, 0\.38\)/);
  if(viewport.width===390)assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.kafra-film-backdrop')).display),'block');
  // Drawn category tabs: labelled, selectable, no bitmap, thumb-sized on phones.
  const tabs=page.locator('.kafra-scene [role=tab]');assert.equal(await tabs.count(),8);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.kafra-scene .town-service-storage-tabs')).backgroundImage),'none');
  const weapon=tabs.filter({hasText:'武器'});if(viewport.width===390)await weapon.tap();else await weapon.click();
  assert.equal(await weapon.getAttribute('aria-selected'),'true');
  if(viewport.width===390)assert.ok((await weapon.boundingBox()).height>=40);
  // Every tab of the phone strip starts inside the visible storage window width.
  if(viewport.width===390){const strip=await page.locator('.kafra-scene .town-service-storage-tabs').boundingBox();const visible=await tabs.evaluateAll((b,right)=>b.filter(x=>x.getBoundingClientRect().right<=right+1).length,strip.x+strip.width);assert.equal(visible,8,'phone tab strip shows every category: '+visible);}
  const first=tabs.first();if(viewport.width===390)await first.tap();else await first.click();
  const storageBox=await page.locator('.kafra-scene .town-service-storage-window').boundingBox(),bagBox=await page.locator('.kafra-scene .town-service-bag-window').boundingBox(),filmBox=await page.locator('.kafra-film').boundingBox();
  assert.ok(storageBox.height>200&&bagBox.height>=120&&filmBox.width>0);
  if(viewport.width===390)assert.ok(bagBox.y>=storageBox.y+storageBox.height&&storageBox.y>=filmBox.y+filmBox.height-8,'phone order: film, storage, bag');
  else assert.ok(bagBox.x>=storageBox.x+storageBox.width,'desktop L layout');
  // A confirmed deposit cues the shock again with exactly one POST.
  const item=page.locator('.kafra-scene [data-operation="DEPOSIT"]').first();if(viewport.width===390)await item.tap();else await item.click();
  await page.getByRole('dialog').getByRole('button',{name:'確定',exact:true}).evaluate(b=>{b.click();b.click();});
  await page.waitForFunction(()=>document.querySelector('.kafra-scene').dataset.state==='CONFIRMED');
  await page.waitForFunction(()=>{const v=document.querySelector('.kafra-film');return v.currentTime>=5&&v.currentTime<8;},null,{timeout:5000});
  await page.waitForFunction(()=>document.querySelector('.kafra-film').dataset.shockAudio==='2',null,{timeout:5000});
  await page.locator('.town-service-surface').screenshot({path:path.join(output,viewport.width+'-confirmed.png')});
  const metrics=await(await fetch(base+'/metrics')).json();assert.equal(metrics.posts,1);
  // Every reopen shows a different costume.
  for(let i=0;i<6;i++){await page.evaluate(()=>closeKafra());await page.evaluate(()=>openKafra());costumes.push(await page.locator('.kafra-scene').getAttribute('data-kafra-image'));}
  for(let i=1;i<costumes.length;i++)assert.notEqual(costumes[i],costumes[i-1]);
  await page.evaluate(()=>closeKafra());assert.equal(await page.locator('.kafra-film').count(),0);
  assert.deepEqual(errors,[]);
  evidence.push({viewport:viewport.width,shockOnEntry:true,ambientLoopMax:Number(loop.toFixed(2)),shockOnConfirmed:true,posts:metrics.posts,costumes,glass,storageBox,bagBox,filmBox});
  await context.close();
 }
 await fs.writeFile(path.join(output,'evidence.json'),JSON.stringify(evidence,null,2));
 console.log(JSON.stringify({result:'PASS',viewports:evidence.length,output}));
}finally{await browser?.close();server?.close();fixture?.kill();}
