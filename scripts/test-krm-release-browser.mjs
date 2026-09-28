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
const root=path.resolve(import.meta.dirname,'..'), output=path.join(root,'.local/krm-final-integration/integrated');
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
  if(service){const r=await fetch(`http://127.0.0.1:${ports[service]}${req.url}`,{method:req.method,body,headers:req.headers.range?{range:req.headers.range}:{}});
   res.writeHead(r.status,Object.fromEntries([...r.headers].filter(([k])=>!['transfer-encoding','connection','content-encoding'].includes(k))));res.end(Buffer.from(await r.arrayBuffer()));return;}
  if(p==='/api/ro-assets'){json(res,getRoAssetPublicSnapshot());return;}
  if(p==='/api/session'){json(res,{account:null});return;}if(p.startsWith('/api/')){json(res,{ok:true,online:true});return;}
  const relative=p==='/'?'ops/ro-stack/dashboard/index.html':p.startsWith('/ro/')?`public${p}`:`ops/ro-stack/dashboard${p}`;
  const file=path.resolve(root,relative);if(!file.startsWith(root+path.sep))throw Error('path escape');
  const b=await fs.readFile(file);const type={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.bmp':'image/bmp','.wav':'audio/wav','.mp3':'audio/mpeg','.mp4':'video/mp4'}[path.extname(file)]||'application/octet-stream';
  const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);if(range){const start=Number(range[1]),end=Math.min(Number(range[2]||b.length-1),b.length-1);res.writeHead(206,{'content-type':type,'content-range':`bytes ${start}-${end}/${b.length}`,'content-length':end-start+1,'accept-ranges':'bytes'});res.end(b.subarray(start,end+1));}else{res.writeHead(200,{'content-type':type,'content-length':b.length});res.end(b);}
 }catch(e){res.writeHead(404,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(18930,'127.0.0.1',resolve);});
 browser=await chromium.launch({headless:true,channel:process.env.KRM_BROWSER_CHANNEL||'msedge'});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,hasTouch:viewport.width===390});const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const u=new URL(route.request().url());return ['127.0.0.1'].includes(u.hostname)||['data:','blob:'].includes(u.protocol)?route.continue():route.abort();});
  await page.goto('http://127.0.0.1:18930/');await page.waitForFunction(()=>typeof renderGameplayLogDelta==='function'&&document.querySelector('#loginSubmit')?.disabled===false);
  // Render-only fixture entrance; no authenticated player or gameplay claim.
  await page.evaluate(async()=>{await loadCharacterSelectionAssets();document.querySelector('#auth').classList.add('hidden');document.querySelector('#game').classList.remove('hidden');});
  const checkWidth=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('[data-tab=merchant]').click();await page.locator('.shop-scene .town-service-trade-row input').first().waitFor();
  let m=await(await fetch('http://127.0.0.1:18931/metrics')).json();
  assert.equal(await page.locator('.shop-scene .town-service-trade-row input').count(),2);
  await page.locator('.shop-scene .town-service-trade-row input').first().fill('1');
  await page.locator('.shop-scene .town-service-trade-row input').nth(1).fill('2');
  assert.equal(await page.locator('.shop-scene .town-service-trade-row input').first().inputValue(),'0');
  await page.locator('.shop-scene .primary').evaluate(b=>{b.click();b.click();});
  await page.waitForFunction(()=>document.querySelector('#merchantStatus').textContent.includes('伺服器已確認'));
  assert.equal((await(await fetch('http://127.0.0.1:18931/metrics')).json()).postCount,m.postCount+1);
  await page.getByRole('tab',{name:'販賣',exact:true}).click();await page.locator('.shop-scene .town-service-trade-row input').first().fill('1');await page.locator('.shop-scene .town-service-trade-row input').nth(1).fill('2');assert.equal(await page.locator('.shop-scene .town-service-trade-row input').first().inputValue(),'0');await page.locator('.shop-scene .primary').click();
  await page.waitForFunction(()=>document.querySelector('.shop-scene').dataset.state==='CONFIRMED'&&!document.querySelector('.shop-scene .primary').disabled);
  const sold=await(await fetch('http://127.0.0.1:18931/metrics')).json();assert.equal(sold.postCount,m.postCount+2);assert.equal(sold.zeny,m.zeny-80);assert.equal(sold.secondAmount,m.secondAmount);
  const submitted=sold.intents.slice(-2);assert.deepEqual(submitted.map(v=>[v.itemId,v.quantity,v.inventoryIndex??null]),[[1201,2,null],[1201,2,8]]);assert.equal(new Set(submitted.map(v=>v.commandId)).size,2);assert.ok(submitted.every(v=>!('unitPrice' in v)&&!('totalAmount' in v)));
  await page.getByRole('tab',{name:'購買',exact:true}).click();
  if(viewport.width===390){const bag=await page.locator('.shop-scene .town-service-bag-window').boundingBox(),nav=await page.locator('#game > nav.tabs').boundingBox();assert.ok(bag.y+bag.height<=nav.y,'merchant bag hidden by navigation');}
  await checkWidth();await page.screenshot({path:path.join(output,`${viewport.width}-merchant.png`)});await page.locator('.town-service-surface').screenshot({path:path.join(output,`${viewport.width}-merchant-surface.png`)});
  await page.evaluate(()=>window.previousMerchant=document.querySelector('.merchant-film'));
  evidence.push({viewport,service:'Merchant',buy:true,sell:true,multiItemCatalog:true,singleSelectedRow:true,exactQuantityAndIdentity:true,noPriceInIntent:true,doubleClickOnePost:true});
  const refineFixture=flag=>fetch('http://127.0.0.1:18932/fixture/'+flag,{method:'POST'});
  const refineMetrics=async()=>await(await fetch('http://127.0.0.1:18932/metrics')).json();
  const openRefine=async mode=>{
    await refineFixture('SUCCESS');await refineFixture('risk-'+mode);
    await page.locator('[data-tab=refine]').click();await page.locator('.forge-list-row').first().waitFor();
    await page.locator('.forge-list-row').first().click();await page.getByRole('button',{name:'精煉',exact:true}).last().click();
    const dialog=page.getByRole('dialog',{name:'精煉方式'});assert.equal(await dialog.getByRole('radio').count(),2);
    await dialog.getByRole('radio').first().check();return dialog;
  };
  for(const mode of ['unknown','break','downgrade','both','safe','blessing']){
    let dialog=await openRefine(mode==='blessing'?'both':mode);
    assert.equal(await page.evaluate(()=>previousMerchant.paused&&previousMerchant.voice.paused),true);
    if(mode==='blessing')await dialog.getByRole('checkbox').check();
    const warning=await dialog.locator('.refine-option-warning').innerText();
    assert.equal(warning.includes('裝備可能損毀'),['break','both'].includes(mode));
    assert.equal(warning.includes('精煉等級可能降低'),['downgrade','both'].includes(mode));
    assert.equal(await dialog.locator('.refine-option-warning').count(),1);
    assert.equal(/[%％]/.test(warning),false);
    if(mode==='unknown'){
      assert.ok(warning.includes('無法由伺服器確認'));assert.equal(await dialog.getByRole('button',{name:'確定精煉',exact:true}).isDisabled(),true);
      await dialog.evaluate(form=>form.requestSubmit());assert.equal((await refineMetrics()).postCount,0);
      await page.screenshot({path:path.join(output,viewport.width+'-refine-unknown.png')});
      await dialog.getByRole('button',{name:'返回'}).click();continue;
    }
    const risky=['break','downgrade','both'].includes(mode),label=risky?'確認風險並精煉':'確定精煉';
    assert.equal(await dialog.getByRole('button',{name:label,exact:true}).isEnabled(),true);
    assert.equal((await refineMetrics()).postCount,0);
    if(mode==='both')await page.screenshot({path:path.join(output,viewport.width+'-refine-risk.png')});
    // Cancel once without a command; reopen and explicitly confirm once.
    await dialog.getByRole('button',{name:'返回'}).click();assert.equal((await refineMetrics()).postCount,0);
    await page.getByRole('button',{name:'精煉',exact:true}).last().click();dialog=page.getByRole('dialog',{name:'精煉方式'});
    if(mode==='blessing')await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button',{name:label,exact:true}).evaluate(b=>{b.click();b.click();});
    await page.waitForFunction(()=>document.querySelector('.refine-scene').dataset.state==='CONFIRMED'&&document.querySelector('.forge-stage').dataset.phase==='result-success');
    const metrics=await refineMetrics();assert.equal(metrics.postCount,1);assert.equal(metrics.intents[0].useBlessing,mode==='blessing');
    evidence.push({viewport,service:'Refine',mode,oneExplicitConfirmation:risky,noExtraRiskConfirmation:!risky,cancelZeroPost:true,doubleSubmitOnePost:true,receiptAndReadback:true});
    if(mode==='safe'){await page.locator('.forge-again').click();await page.getByRole('dialog',{name:'精煉方式'}).waitFor();assert.equal((await refineMetrics()).postCount,1);await page.getByRole('dialog').getByRole('button',{name:'返回'}).click();}
    else await page.locator('.forge-return').click();assert.equal((await refineMetrics()).postCount,1);
  }
  let dialog=await openRefine('safe');await dialog.getByRole('radio').nth(1).check();
  await page.screenshot({path:path.join(output,viewport.width+'-refine-options.png')});
  await dialog.getByRole('button',{name:'返回'}).click();
  await checkWidth();await page.screenshot({path:path.join(output,viewport.width+'-refine.png')});await page.locator('.town-service-surface').screenshot({path:path.join(output,viewport.width+'-refine-surface.png')});
  for(const change of ['stale','risk-break']){
    dialog=await openRefine('safe');await refineFixture(change);
    await dialog.getByRole('button',{name:'確定精煉',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.refine-scene').dataset.state==='REJECTED');assert.equal((await refineMetrics()).postCount,0);
  }
  evidence.push({viewport,service:'Refine',allOptionsShown:true,unknownRiskFailClosed:true,staleAgeAndChangedRiskRejected:true,againDialogNoAutomaticPost:true});
  await fetch('http://127.0.0.1:18933/test/reset');await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='READY');
  await page.waitForFunction(()=>document.querySelector('.kafra-film')?.readyState>=2);
  assert.ok((await page.locator('.kafra-scene').getAttribute('data-kafra-image')).startsWith('JENSEN/'),'Jensen film is the default Kafra theme');
  const artBefore=await page.locator('.kafra-scene').getAttribute('data-kafra-image');
  for(const [operation,index] of [['DEPOSIT',4],['WITHDRAW',3]]){
    const item=page.locator(`.kafra-scene [data-operation="${operation}"][data-index="${index}"]`);
    if(viewport.width===390)await item.tap();else await item.click();
    await page.getByRole('dialog').getByRole('spinbutton',{name:'數量',exact:true}).fill('2');
    await page.getByRole('dialog').getByRole('button',{name:'確定',exact:true}).evaluate(b=>{b.click();b.click();});
    await page.waitForFunction(()=>document.querySelector('.kafra-scene').dataset.state==='CONFIRMED');
    // A confirmed transfer cues the shock segment of the same costume film.
    await page.waitForFunction(()=>{const v=document.querySelector('.kafra-film');return v&&v.currentTime>=5&&v.currentTime<8;});
  }
  const km=await(await fetch('http://127.0.0.1:18933/metrics')).json();assert.equal(km.posts,2);
  assert.equal(km.intents[0].inventoryIndex,4);assert.equal(km.intents[1].storageIndex,3);
  assert.equal(km.intents[0].itemIdentity.refine,1);assert.equal(km.intents[1].itemIdentity.refine,1);
  assert.equal(await page.locator('.kafra-scene').getAttribute('data-kafra-image'),artBefore);
  const artBox=await page.locator('.kafra-film').boundingBox(),storageBox=await page.locator('.kafra-scene .town-service-storage-window').boundingBox(),bagBox=await page.locator('.kafra-scene .town-service-bag-window').boundingBox();
  assert.ok(artBox.width>0&&storageBox.height>200&&bagBox.height>=140);
  if(viewport.width===390){assert.ok(bagBox.y>=storageBox.y+storageBox.height);const b=await page.locator('.kafra-scene [data-operation="DEPOSIT"]').first().boundingBox();assert.ok(b.width>=44&&b.height>=44);const nav=await page.locator('#game > nav.tabs').boundingBox();assert.ok(bagBox.y+bagBox.height<=nav.y,'bag footer hidden by fixed navigation');}
  await checkWidth();await page.screenshot({path:path.join(output,`${viewport.width}-kafra.png`)});await page.locator('.town-service-surface').screenshot({path:path.join(output,`${viewport.width}-kafra-surface.png`)});
  // All artwork remains visible and immutable within a session. Changing theme
  // is presentation-only, and reopening advances once.
  assert.equal(await page.locator('.kafra-scene [aria-label="卡普拉造型"]').count(),0);
  for(const [name,id] of [['黃仁勳','JENSEN'],['漫畫','COMIC'],['童趣','KID'],['成熟','MLF'],['原版','ORIGINAL']]){
    await page.locator('[data-tab=system]').click();await page.locator('[data-subtabs=system] [data-subtab=interface]').click();const control=page.locator('#system').getByRole('radio',{name,exact:true});
    if(viewport.width===390)await control.tap();else await control.click();assert.equal(await control.getAttribute('aria-checked'),'true');
    assert.equal(await page.evaluate(()=>localStorage.getItem('ghost-island.kafra-theme.v2')),id);
    await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='READY'&&(document.querySelector('.kafra-art')?.naturalWidth>0||document.querySelector('.kafra-film')?.readyState>=2));
    assert.ok((await page.locator('.kafra-scene').getAttribute('data-kafra-image')).startsWith(`${id}/`));
  }
  const prior=await page.locator('.kafra-scene').getAttribute('data-kafra-image');await page.locator('.kafra-scene .town-service-close').first().click();assert.equal(await page.locator('.kafra-scene').count(),0);
  await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='READY');assert.notEqual(await page.locator('.kafra-scene').getAttribute('data-kafra-image'),prior);
  assert.equal((await(await fetch('http://127.0.0.1:18933/metrics')).json()).posts,2);
  await page.locator('[data-tab=system]').click();await page.locator('[data-subtabs=system] [data-subtab=interface]').click();await page.locator('#kafraThemeOptions').locator('..').locator('..').screenshot({path:path.join(output,`${viewport.width}-kafra-settings.png`)});await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='READY');
  await page.locator('[data-tab=system]').click();await page.locator('[data-subtabs=system] [data-subtab=interface]').click();await page.locator('#kafraThemeOptions').getByRole('radio',{name:'漫畫',exact:true}).click();
  await page.reload();await page.waitForFunction(()=>typeof loadCharacterSelectionAssets==='function'&&document.querySelector('#loginSubmit')?.disabled===false);
  await page.evaluate(async()=>{await loadCharacterSelectionAssets();document.querySelector('#auth').classList.add('hidden');document.querySelector('#game').classList.remove('hidden');});
  await page.locator('[data-tab=system]').click();await page.locator('[data-subtabs=system] [data-subtab=interface]').click();
  assert.equal(await page.locator('#kafraThemeOptions').getByRole('radio',{name:'漫畫',exact:true}).getAttribute('aria-checked'),'true');
  await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='READY');
  assert.ok((await page.locator('.kafra-scene').getAttribute('data-kafra-image')).startsWith('COMIC/'));
  evidence.push({viewport,service:'Kafra',preferenceSurvivesReload:true,deposit:true,withdraw:true,exactSameItemDifferentSlot:true,doubleSubmitOnePost:true,themeCount:5,jensenFilmDefault:true,shockOnConfirmedTransfer:true,settingsOnly:true,preferencePersisted:true,rotationOnlyOnOpen:true,artBox,storageBox,bagBox});
  for(const mode of ['INVENTORY_FULL','UNCERTAIN']){
    await fetch(`http://127.0.0.1:18933/test/reset?mode=${mode}`);await page.locator('.kafra-scene .town-service-foot button').click();
    await page.waitForFunction(()=>document.querySelector('.kafra-scene').dataset.state==='READY');
    await page.locator('.kafra-scene [data-operation="WITHDRAW"]').first().click();await page.getByRole('dialog').getByRole('button',{name:'確定',exact:true}).click();
    const state=mode==='UNCERTAIN'?'UNCERTAIN':'REJECTED';await page.waitForFunction(state=>document.querySelector('.kafra-scene').dataset.state===state,state);
    const result=await(await fetch('http://127.0.0.1:18933/metrics')).json();assert.equal(result.posts,1);assert.equal(result.view.storage[0].amount,4);
    if(mode==='UNCERTAIN'){
      const id=result.intents[0].commandId;await page.locator('.kafra-scene .town-service-close').first().click();await page.locator('[data-tab=kafra]').click();await page.waitForFunction(()=>document.querySelector('.kafra-scene')?.dataset.state==='UNCERTAIN');
      const reopened=await(await fetch('http://127.0.0.1:18933/metrics')).json();assert.equal(reopened.posts,1);assert.equal(reopened.intents[0].commandId,id);
    }
    evidence.push({viewport,service:'Kafra',mode,zeroLocalMutation:true,posts:1});
  }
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
