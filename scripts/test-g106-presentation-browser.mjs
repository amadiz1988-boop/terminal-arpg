// Real HTML/modules, isolated transports. No player account, SQL, Native or Production.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createFixture} from './world-tree-browser-fixture.mjs';
import {input as refineInput} from './fixtures/refine.mjs';
import {refineSnapshot} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {snapshot as kafraSnapshot} from './kafra-test-data.mjs';
import {getRoAssetPublicSnapshot} from '../ops/ro-stack/ro-asset-resolver.mjs';
const require=createRequire(import.meta.url), {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const repo=path.resolve(import.meta.dirname,'..'), dash=path.join(repo,'ops/ro-stack/dashboard');
const output=path.resolve(process.env.G106_EVIDENCE_ROOT||'');
const scope=process.env.G106_BROWSER_SCOPE||'all';
assert.ok(process.env.G106_EVIDENCE_ROOT && !/ghost-island-production/i.test(output));
const sources=JSON.parse(fs.readFileSync(process.env.G106_ASSET_SOURCE_MAP||path.join(output,'asset-source-map.json'))), assets=new Map(sources.map(e=>[e.url,e.source]));
const index=fs.readFileSync(path.join(dash,'index.html'),'utf8');
const fixture=createFixture({realPage:{index,registry:fs.readFileSync(path.join(dash,'world-tree/registry.generated.mjs'),'utf8')},
  publicRoot:process.env.RO_CLIENT_PUBLIC});
fixture.state.delayMs=100; fixture.state.job={classId:0,baseLevel:10,jobLevel:10,skillPoint:0};
const serve=fixture.server.listeners('request')[0];fixture.server.removeAllListeners('request');
const serverSource=fs.readFileSync(path.join(repo,'ops/ro-stack/dashboard.mjs'),'utf8');
const mediaCode=serverSource.slice(serverSource.indexOf('async function serveMediaRange('),serverSource.indexOf('async function serveVoice('));
const mediaContext=vm.createContext({readFile:fs.promises.readFile,mime:{'.mp4':'video/mp4'},securityHeaders:{}});
vm.runInContext(mediaCode+';this.serveMediaRange=serveMediaRange;',mediaContext);
const types={'.mp4':'video/mp4','.mp3':'audio/mpeg','.wav':'audio/wav','.jpg':'image/jpeg','.png':'image/png','.json':'application/json'};
const preferences={musicEnabled:true,soundEnabled:true,musicVolume:20,soundVolume:35,masterVolume:100};
const styles=[...index.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m=>`<link rel="stylesheet" href="${m[1]}">`).join('');
const merchant={charId:7,revision:20,inventoryGeneration:10,zeny:1000,map:'g8l_hub',available:true,consistent:true,
  inventory:Array.from({length:90},(_,i)=>({inventoryIndex:i,inventoryGeneration:10,itemId:[501,1201,4001,909][i%4],amount:1})),
  shops:[{npcName:'G8L_HubMerchant',targetMap:'g8l_hub',shopType:'NORMAL_ZENY',buy:[{itemId:501,unitPrice:50,maxQuantityPerCommand:30}],sell:[]}]};
const component=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}
<main id="game" class="desktop"><p>G106 isolated component presentation</p><div id="component" class="service-entry-host"></div></main><script type="module">
import {merchantSurface} from '/merchant-frozen-ui.mjs';import {refineSurface} from '/refine-frozen-ui.mjs';import {kafraSurface} from '/kafra-surface.mjs';
import {openSurface,closeSurface} from '/krm-frozen-shared.mjs';
const prefs={musicEnabled:true,soundEnabled:true,musicVolume:20,soundVolume:35,masterVolume:100,muted:false};
window.roAudio={get:()=>({...prefs}),set:p=>{Object.assign(prefs,p);window.dispatchEvent(new CustomEvent('ro-audio-change'));}};
window.audioGains=[];const originalGain=AudioContext.prototype.createGain;AudioContext.prototype.createGain=function(){const gain=originalGain.call(this);window.audioGains.push(gain);return gain;};
const ids={501:['紅色藥水','consumable','Healing'],1201:['短劍','equipment','Weapon'],4001:['波利卡片','card','Card'],909:['傑勒比結晶','etc','Etc']};
window.roAssetResolver={resolveItemAsset:r=>{const a=ids[r.itemId]||ids[909];return {itemId:r.itemId,name:a[0],category:a[1],type:a[2]};}};
window.openComponent=async kind=>{window.componentScene?.dispose?.();closeSurface();window.audioGains=[];document.querySelector('#component').dataset.serviceKind=kind.toUpperCase();
 const snapshot=await(await fetch('/fixture/snapshot/'+kind)).json();const controller={snapshot,state:'READY',busy:false,detail:null,pending:null,checking:false};
 const manifest=kind==='kafra'?await(await fetch('/kafra-themes-manifest.json')).json():null;
 const scene=kind==='merchant'?merchantSurface(controller):kind==='refine'?refineSurface(controller):kafraSurface(controller,manifest);
 window.componentScene=scene;openSurface(scene,document.querySelector('#component'));};
window.componentReady=true;</script>`;
const switchPage=component.replace('<div id="component" class="service-entry-host"></div>',
 `<nav>${['merchant','kafra','refine','card_synthesis','job_change'].map(k=>`<button data-tab="${k}">${k}</button>`).join('')}</nav><section id="hunt" class="panel active"></section>${['merchant','kafra','refine','card_synthesis','job_change'].map(k=>`<section id="${k}" class="panel"></section>`).join('')}`)
 .replace('window.componentReady=true;',`window.getServiceEntryIdentity=()=>9;
 for(const button of document.querySelectorAll('[data-tab]'))button.addEventListener('click',()=>{if(window.ServiceEntryContext.navigate(button.dataset.tab)===false)return;document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));document.getElementById(button.dataset.tab).classList.add('active');});
 (await import('/merchant-frozen-ui.mjs')).mountMerchant();(await import('/refine-frozen-ui.mjs')).mountRefine();(await import('/kafra-surface.mjs')).mountKafra();
 await import('/card-synthesis-ui.mjs');await import('/job-change-ui.mjs');window.componentReady=true;`);
let releaseEntry=null;
fixture.server.on('request',async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost'),p=url.pathname;
  if(p==='/component'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'});return res.end(component);}
  if(scope==='switch'&&p==='/switch'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'});return res.end(switchPage);}
  if(scope==='switch'&&p.startsWith('/api/ro/agents/9/ownership/commands/')&&releaseEntry)await releaseEntry.promise;
  if(scope==='switch'&&['/api/merchant','/api/refine','/api/kafra'].includes(p)){
    const kind=p.slice(5),s=kind==='merchant'?structuredClone(merchant):kind==='refine'?refineSnapshot(refineInput()):kafraSnapshot();
    Object.assign(s,{charId:9,revision:fixture.state.rev,map:'g8l_hub',consistent:true,available:true});
    if(kind==='refine')s.services=[{...s.services?.[0],npcName:'G8L_HubRefine',targetMap:'g8l_hub'}];
    if(kind==='kafra'){s.service={...s.service,npc:'#G8L_HubStorage',map:'g8l_hub'};
      s.inventory=Array.from({length:30},(_,i)=>({...s.inventory[i%s.inventory.length],inventoryIndex:i}));}
    res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify(s));
  }
  if(p.startsWith('/fixture/snapshot/')){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify(p.endsWith('merchant')?merchant:p.endsWith('refine')?refineSnapshot(refineInput()):kafraSnapshot()));}
  if(p==='/api/preferences'){if(req.method==='POST'){let b='';for await(const c of req)b+=c;Object.assign(preferences,JSON.parse(b));}res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({preferences}));}
  if(p==='/api/ro-assets'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify(getRoAssetPublicSnapshot()));}
  let file=assets.get(p);
  if(!file&&p.startsWith('/assets/')&&process.env.G106_EXISTING_DASHBOARD_ASSETS_ROOT){const candidate=path.resolve(process.env.G106_EXISTING_DASHBOARD_ASSETS_ROOT,'.'+p.slice('/assets'.length));if(candidate.startsWith(path.resolve(process.env.G106_EXISTING_DASHBOARD_ASSETS_ROOT)+path.sep)&&fs.existsSync(candidate))file=candidate;}
  if(file){if(p.endsWith('.mp4'))return await mediaContext.serveMediaRange(file,res,req);const b=fs.readFileSync(file);res.writeHead(200,{'content-type':types[path.extname(file).toLowerCase()]||'application/octet-stream','content-length':b.length});return res.end(b);}
  return serve(req,res);
}catch(e){res.writeHead(500);res.end(e.message);}});
const checks=[],errors=[],http=[];let browser,card,currentPage;
const step=(name,detail={})=>checks.push({name,result:'PASS',...detail});
try{
 await new Promise(r=>fixture.server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${fixture.server.address().port}`;
 for(const e of sources.filter(e=>e.url.startsWith('/assets/')||e.url.includes('bbonline'))){const r=await fetch(origin+e.url,{headers:e.url.endsWith('.mp4')?{range:'bytes=10-39'}:{}});assert.equal(r.status,e.url.endsWith('.mp4')?206:200);assert.equal(r.headers.get('content-type'),types[path.extname(e.url).toLowerCase()]);if(e.url.endsWith('.mp4'))assert.equal((await r.arrayBuffer()).byteLength,30);else await r.arrayBuffer();http.push({url:e.url,status:r.status,type:r.headers.get('content-type')});}
 step('20 service/effect assets MIME; six films use actual Dashboard serveMediaRange and return 206');
 browser=await chromium.launch({headless:true,channel:process.env.G106_BROWSER_CHANNEL||'msedge'});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,hasTouch:viewport.width===390});const page=await context.newPage();currentPage=page;page.setDefaultTimeout(15000);
  await page.addInitScript(()=>{window.valkyrieVisits=[];const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='valkyrie-film-last')window.valkyrieVisits.push({before:this.getItem(k),after:v});return original.call(this,k,v);};});
  page.on('pageerror',e=>errors.push({width:viewport.width,message:e.message}));
  await page.route('**/*',route=>{const u=new URL(route.request().url());return u.hostname==='127.0.0.1'||['data:','blob:'].includes(u.protocol)?route.continue():route.abort();});
  fixture.state.job={classId:0,baseLevel:10,jobLevel:10,skillPoint:0};
  if(scope==='switch'){
    await page.goto(origin+'/switch');await page.waitForFunction(()=>window.componentReady);
    for(const kind of ['merchant','kafra','refine','card_synthesis','job_change','merchant']){
      let release;releaseEntry={promise:new Promise(r=>{release=r;}),release:()=>release()};
      await page.evaluate(kind=>{
        const panel=document.getElementById(kind);window.switchTiming=null;
        document.querySelector(`[data-tab="${kind}"]`).addEventListener('click',()=>{
          const started=performance.now(),observer=new MutationObserver(()=>{
            if(panel.querySelector('.town-service-scene')){window.switchTiming=performance.now()-started;observer.disconnect();}
          });observer.observe(panel,{childList:true,subtree:true});
        },{capture:true,once:true});
      },kind);
      await page.locator(`[data-tab="${kind}"]`).click();
      const host=page.locator(`#${kind} .service-entry-host`);await host.locator('.town-service-scene').waitFor();
      const visibleMs=await page.evaluate(()=>window.switchTiming);
      assert.equal(await host.evaluate(e=>e.inert),true);assert.equal(await page.locator(`#${kind} .service-entry-transition`).evaluate(e=>e.hidden),true);
      assert.notEqual(await page.locator('#'+kind).getAttribute('data-service-state'),'READY');
      releaseEntry=null;release();await page.waitForFunction(k=>document.querySelector('#'+k)?.dataset.serviceState==='READY'&&!document.querySelector('#'+k+' .service-entry-host').inert,kind);
      step('same-Hub '+kind+' visible before withheld server confirmation, inert until verified',{width:viewport.width,visibleMs,scope:'ISOLATED_TRANSPORT_NOT_LIVE_LATENCY'});
      if(kind==='kafra'){
        const storage=host.locator('.town-service-storage-list'),rows=storage.locator('.town-service-storage-row');
        if(viewport.width===390){
          assert.equal(await storage.evaluate(e=>getComputedStyle(e).display),'grid');
          const first=await rows.nth(0).boundingBox(),second=await rows.nth(1).boundingBox();
          assert.equal(first.width,44);assert.equal(first.height,44);assert.equal(first.y,second.y);assert.ok(second.x>first.x);
          await rows.first().click();await host.locator('.town-service-quantity').waitFor();
          await host.locator('.town-service-quantity').getByRole('button',{name:'取消',exact:true}).click();
          step('phone storage uses icon/quantity grid and opens withdrawal quantity dialog',{width:viewport.width});
        }else assert.notEqual(await storage.evaluate(e=>getComputedStyle(e).display),'grid');
        const bag=host.locator('.town-service-bag-window'),grip=bag.getByRole('separator');await grip.scrollIntoViewIfNeeded();
        const grid=bag.locator('.town-service-bag-grid'),size=await grid.evaluate(e=>({height:e.clientHeight,row:44,gap:parseFloat(getComputedStyle(e).rowGap),padding:parseFloat(getComputedStyle(e).paddingTop)+parseFloat(getComputedStyle(e).paddingBottom)}));
        assert.equal(Math.floor((size.height-size.padding+size.gap)/(44+size.gap)),3);
        const before=await bag.boundingBox(),handle=await grip.boundingBox(),x=handle.x+40,y=handle.y+5;
        if(viewport.width===390){const cdp=await context.newCDPSession(page);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-100}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();}
        else{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,y-100,{steps:5});await page.mouse.up();}
        const after=await bag.boundingBox();assert.ok(after.height>=before.height+95);assert.ok(Math.abs(before.y+before.height-after.y-after.height)<2);
        await page.screenshot({path:path.join(output,`${viewport.width}-kafra-raised.png`)});
        await grip.focus();await grip.press('Home');assert.ok(Math.abs((await bag.boundingBox()).height-before.height)<2);
        await grip.press('ArrowDown');assert.ok(Math.abs((await bag.boundingBox()).height-before.height)<2);
        await grip.press('End');const max=await bag.boundingBox(),scene=await host.locator('.kafra-scene').boundingBox();assert.ok(max.y>=scene.y+7);
        await grip.press('Home');await page.screenshot({path:path.join(output,`${viewport.width}-kafra-three-rows.png`)});
        step('Kafra default three rows, '+(viewport.width===390?'touch':'mouse')+' upward-only resize, fixed bottom, min/max and keyboard',{width:viewport.width,before,after,size});
      }
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  if(scope==='all'||scope==='job'){
  await page.goto(origin);await page.locator('#selectEnter').click();await page.waitForFunction(()=>window.getServiceEntryIdentity?.()===9);
  await page.locator('#game > nav.tabs > [data-tab="quests"]').click();await page.locator('.world-tree-portal [data-tab="job_change"]').click();
  await page.locator('.valkyrie-film').waitFor();await page.waitForFunction(()=>document.querySelector('.valkyrie-film').videoWidth===1280);
  const first=await page.locator('.valkyrie-film').getAttribute('data-film');
  await page.locator('.service-audio-button').click();const slider=page.getByRole('slider',{name:'遊戲音量'});await slider.fill('40');
  await page.waitForFunction(()=>Math.abs(document.querySelector('.valkyrie-bgm').volume-.056)<.003);
  assert.equal(await page.locator('#bgm').evaluate(e=>e.muted),true);
  await page.locator('.service-audio-button').click();await page.waitForFunction(()=>document.querySelector('.valkyrie-bgm').muted);
  await page.locator('.service-audio-button').click();await page.waitForFunction(()=>!document.querySelector('.valkyrie-bgm').muted);
  const win=page.locator('.job-change-service-window');await win.getByRole('button',{name:'縮小',exact:true}).click();assert.match(await win.getAttribute('class'),/town-service-minimized/);await win.getByRole('button',{name:'展開',exact:true}).click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(output,`${viewport.width}-job.png`)});
  await page.locator('.job-change-choice').first().click();await page.locator('.job-change-confirm').click();await page.getByRole('button',{name:'確認轉職',exact:true}).click();await page.locator('.job-change-success').waitFor();
  step('Job real app entry, film decode, theme, audio 40%, mute, minimize, synthetic confirmed readback',{width:viewport.width});
  await page.locator('.job-change-service-window .town-service-close').click();assert.equal(await page.locator('#bgm').evaluate(e=>e.muted),false);
  await page.reload();await page.locator('#selectEnter').click();await page.waitForFunction(()=>window.roAudio?.get().masterVolume===40);
  fixture.state.job={classId:0,baseLevel:10,jobLevel:10,skillPoint:0};await page.locator('#game > nav.tabs > [data-tab="quests"]').click();
  await page.waitForFunction(()=>document.querySelector('.valkyrie-film')||[...document.querySelectorAll('.world-tree-portal [data-tab="job_change"]')].some(e=>!e.disabled&&e.getClientRects().length));
  if(!await page.locator('.valkyrie-film').count())await page.locator('.world-tree-portal [data-tab="job_change"]').click();await page.locator('.valkyrie-film').waitFor();
  const visits=await page.evaluate(()=>window.valkyrieVisits);assert.ok(visits.length);for(const visit of visits)assert.notEqual(visit.before,visit.after);
  step('account preference reload and non-adjacent Valkyrie rotation',{width:viewport.width,visits});
  }
  if(scope==='all'||scope==='shared'){
  await page.goto(origin+'/component');await page.waitForFunction(()=>window.componentReady);
  for(const kind of ['merchant','kafra','refine']){
    await page.evaluate(k=>window.openComponent(k),kind);const scene=page.locator('.town-service-scene');await scene.locator('.service-audio-button').click();await page.getByRole('slider',{name:'遊戲音量'}).fill('30');
    assert.equal(await page.evaluate(()=>window.roAudio.get().masterVolume),30);
    if(kind!=='kafra'){
      await page.evaluate(()=>window.roAudio.set({soundEnabled:false}));
      assert.equal(await scene.locator('video').first().evaluate(v=>v.muted),true,'soundEnabled=false mutes service media');
      await page.evaluate(()=>window.roAudio.set({soundEnabled:true}));
    }else{
      await page.getByRole('slider',{name:'遊戲音量'}).fill('60');
      await page.waitForFunction(()=>Math.abs(window.audioGains[0]?.gain.value-.21)<.01);
      await page.getByRole('slider',{name:'遊戲音量'}).fill('30');
      await page.waitForFunction(()=>Math.abs(window.audioGains[0]?.gain.value-.105)<.01);
    }
    const frame=scene.locator('.town-service-window').first();await frame.getByRole('button',{name:'縮小',exact:true}).click();assert.match(await frame.getAttribute('class'),/town-service-minimized/);await frame.getByRole('button',{name:'展開',exact:true}).click();
    if(kind==='merchant'){
      const bag=scene.locator('.town-service-bag-window'),tabs=bag.getByRole('tab');assert.equal(await tabs.count(),5);
      const counts=[];for(const label of ['全部','消耗品','裝備','卡片','其他']){await bag.getByRole('tab',{name:label,exact:true}).click();counts.push(await bag.locator('.town-service-slot').count());}
      assert.deepEqual(counts,[90,23,23,22,22]);await bag.getByRole('tab',{name:'全部',exact:true}).click();
      const size=await bag.locator('.town-service-bag-grid').evaluate(e=>({height:e.clientHeight,row:parseFloat(getComputedStyle(e.firstElementChild).height),gap:parseFloat(getComputedStyle(e).rowGap),padding:parseFloat(getComputedStyle(e).paddingTop)+parseFloat(getComputedStyle(e).paddingBottom)}));
      assert.equal(Math.floor((size.height-size.padding+size.gap)/(size.row+size.gap)),viewport.width===390?3:5);
      step('merchant bag five categories and visible row preservation',{width:viewport.width,counts,size});
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(output,`${viewport.width}-${kind}.png`)});
    step('shared speaker and minimize on '+kind,{width:viewport.width});
  }
  }
  await context.close();
 }
 // Reuse the existing registered card fixture, including delayed readback and exact private art.
 if(scope==='all'||scope==='card'){
 card=spawn(process.execPath,['scripts/card-synthesis-browser-fixture.mjs'],{cwd:repo,windowsHide:true,env:{...process.env,CARD_SYNTHESIS_FIXTURE_PORT:'18976',CARD_SYNTHESIS_FEEDBACK_AUDIT_MS:'200'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{card.stdout.on('data',b=>{if(String(b).includes('card_synthesis_fixture='))resolve();});card.once('exit',c=>reject(Error('card fixture exit '+c)));});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,hasTouch:viewport.width===390});const page=await context.newPage();currentPage=page;page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push({width:viewport.width,message:e.message}));
  await page.goto('http://127.0.0.1:18976/');await page.locator('.card-alchemist-film').waitFor();await page.waitForFunction(()=>document.querySelector('.card-alchemist-film').videoWidth===1280);
  await page.getByRole('button',{name:'以可用卡片與 Zeny 設定最多次數並放入',exact:true}).click();await page.locator('.card-synthesis-submit').click();await page.locator('.town-service-quantity button[type=submit]').click();
  await page.waitForFunction(()=>document.querySelector('.csr-stage')?.dataset.phase==='LOADING');assert.equal(await page.locator('.csr-lane').count(),0);
  await page.waitForFunction(()=>document.querySelectorAll('.csr-lane').length===8);
  await page.screenshot({path:path.join(output,`${viewport.width}-card-reels.png`)});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.ok(await page.locator('.card-alchemist-bgm').evaluate(a=>a.volume<.06));
  if(viewport.width===390)await page.locator('.csr-title').click();await page.locator('.csr-showing').waitFor();
  step('card maximum batch, immediate loading, eight reels, ducking and confirmed-result skip',{width:viewport.width});
  await context.close();
 }
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){errors.push({message:error.stack});await currentPage?.screenshot({path:path.join(output,'browser-failure.png')}).catch(()=>{});process.exitCode=1;console.error(error.stack);}
finally{releaseEntry?.release();if(card)card.kill();await browser?.close();await new Promise(r=>fixture.server.close(r));fs.writeFileSync(path.join(output,`browser-${scope}-results.json`),JSON.stringify({result:errors.length?'FAIL':'PASS',scope:'ISOLATED_ONLY',checks,http,errors},null,2)+'\n');}
