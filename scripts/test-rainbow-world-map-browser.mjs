// Real app/index/modules; synthetic HTTP authority only. No live player mutations.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {loadWorldMapTestCatalog} from './lib/world-map-test-catalog.mjs';
import {buildPlayerWorldMapProjection} from '../ops/ro-stack/persistent-agent/player-world-map-projection.mjs';
import {worldMapTeleportDecision} from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import {HEIMDALL_ASSETS} from '../ops/ro-stack/dashboard/heimdall-media.mjs';
import {serveServiceEntryMedia} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';
import {createFixture} from './world-tree-browser-fixture.mjs';
const root=path.resolve(import.meta.dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const mapInfo=JSON.parse(read('public/ro/data/map-info.json'));
const canonicalPublic=process.env.RAINBOW_ASSET_ROOT;
const art=process.env.RAINBOW_ART;
const mediaOnly=process.argv.includes('--media-only');
const layoutOnly=process.argv.includes('--layout-only');
const observeLayout=process.argv.includes('--observe-layout');
const projectionOnly=process.argv.includes('--projection-only');
let projection=null, projectionEvidence=null;
if(projectionOnly||layoutOnly){
 const native=process.env.RO_RATHENA_ROOT||'C:/Users/Administrator/source/ghost-island-rathena';
 const git=(...args)=>execFileSync('git',['-C',native,...args],{encoding:'utf8'}).trim();
 assert.equal(git('status','--porcelain'),'','Native test inputs must be clean');
 const nativeSha=git('rev-parse','HEAD');
 const complete=await loadWorldMapTestCatalog(root,native);
 const savedPointSources=['npc/kafras/kafras.txt','npc/re/kafras/kafras.txt'].map(p=>({path:p,text:fs.readFileSync(path.join(native,p),'utf8')}));
 projection=buildPlayerWorldMapProjection({...complete,savedPointSources});
 assert.equal(git('rev-parse','HEAD'),nativeSha);
 projectionEvidence={nativeSha,nativeClean:true,loader:'loadWorldMapTestCatalog',builder:'buildPlayerWorldMapProjection',farmRows:projection.farmRows.size,townRows:projection.townRows.size,
  pruned:Object.keys(mapInfo.maps).filter(id=>!projection.worldMap.maps[id]),dualRole:[...projection.townRows.keys()].filter(id=>projection.farmRows.has(id))};
}
const mediaRoot=process.env.RAINBOW_MEDIA_ROOT;
const mediaAssets=[HEIMDALL_ASSETS.art,...Object.values(HEIMDALL_ASSETS.videos),...Object.values(HEIMDALL_ASSETS.wideVideos),HEIMDALL_ASSETS.backdrop,HEIMDALL_ASSETS.closeupBackdrop];
assert.ok(canonicalPublic&&art,'Explicit local private asset paths required');
assert.ok(!/ghost-island-production/i.test(canonicalPublic+' '+art));
const fixture=createFixture({realPage:{index:read('ops/ro-stack/dashboard/index.html'),registry:read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')},services:[],publicRoot:canonicalPublic});
const original=fixture.server.listeners('request')[0];fixture.server.removeAllListeners('request');
const travel={mode:'DIRECT',phase:'PERSISTENT_IDLE',command:null,posts:[],trace:[],allowArrival:false};
const townIds=new Set(mapInfo.worldMap.regions.filter(r=>r.labelKind==='town').flatMap(r=>r.mapIds));
townIds.add('izlude');townIds.add('prontera');townIds.add('geffen');
const summaries=Object.fromEntries([...new Set(mapInfo.worldMap.regions.flatMap(r=>r.mapIds))].map(id=>[id,mapInfo.maps[id]]));
const towns=[...townIds].filter(id=>summaries[id]).map(map=>({map,name:summaries[map].name,kind:'town',buttonState:'AVAILABLE',townTeleportAvailable:true}));
const maps=Object.values(summaries).filter(m=>!townIds.has(m.id)&&m.normalMonsterCount>0).map(m=>({map:m.id,name:m.name,farmSelectionAvailable:true,buttonState:'AVAILABLE',minLevel:1,cost:0,cooldownSeconds:0}));
const rowKind=id=>summaries[id]?.dungeon||/_dun|地下|洞穴|迷宮/.test(id+' '+summaries[id]?.name)?'caves':'wild';
const projectedRows=rows=>[...rows.values()].map(row=>{
 const decision=worldMapTeleportDecision({kind:row.kind,currentMap:fixture.state.map,targetMap:row.map,baseLevel:200,minLevel:row.minLevel,zeny:1000000,currentIsTown:true,availableAt:0,nowSeconds:1});
 return {...row,buttonState:decision.reason,cost:decision.cost,cooldownSeconds:decision.cooldownSeconds??0};
});
// Optional serve-mode cooldown: rows report the server snapshot until it expires.
const cooldownUntil=Number(process.env.RAINBOW_FIXTURE_COOLDOWN_SECONDS||0)>0?Date.now()+Number(process.env.RAINBOW_FIXTURE_COOLDOWN_SECONDS)*1000:0;
const cooled=rows=>rows.map(r=>{const left=Math.ceil((cooldownUntil-Date.now())/1000);return left>0?{...r,buttonState:'WORLD_MAP_TELEPORT_COOLDOWN',cooldownRemaining:left,cooldownSeconds:0}:r;});
const available=()=>projection?{maps:projectedRows(projection.farmRows),towns:projectedRows(projection.townRows),
player:{currentMap:fixture.state.map,phase:travel.phase,savedTown:{map:'prontera',name:'普隆德拉'},savedTownSetupRequired:false},
 worldMap:projection.worldMap,destinationList:projection.destinationList}:({maps:cooled(maps),towns:cooled(towns),cooldownSeconds:60,player:{currentMap:fixture.state.map,phase:travel.phase,savedTown:{map:'prontera',name:'普隆德拉'},savedTownSetupRequired:false},
 worldMap:{...mapInfo.worldMap,maps:summaries},destinationList:{towns,wild:maps.filter(r=>rowKind(r.map)==='wild'),caves:maps.filter(r=>rowKind(r.map)==='caves')}});
const json=(res,body,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
fixture.server.on('request',async(req,res)=>{
 const url=new URL(req.url,'http://fixture');
 if(mediaRoot&&mediaAssets.some(a=>a.url===url.pathname)){
  const bytes=fs.readFileSync(path.join(mediaRoot,path.basename(url.pathname)));
  if(serveServiceEntryMedia(url.pathname,bytes,res,req))return;
 }
 if(url.pathname==='/ro/client/world-map/rainbow-world-map.png'){res.writeHead(200,{'content-type':'image/png'});res.end(fs.readFileSync(art));return;}
 if(url.pathname==='/api/farm-map-availability'){
  if(travel.command&&travel.allowArrival&&travel.mode!=='BLOCKED'){
   fixture.state.map=travel.command.targetMap;travel.phase=travel.command.kind==='town'?'PERSISTENT_IDLE':'AUTO_FARM';
   travel.command.status='CONFIRMED';
  }
  return json(res,available());
 }
 if(req.method==='POST'&&['/api/grind-target','/api/world-map-teleport'].includes(url.pathname)){
  let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
  travel.posts.push({url:url.pathname,body});travel.trace.push('REQUEST');
  if(process.argv.includes('--serve')){travel.allowArrival=false;setTimeout(()=>{travel.allowArrival=true;},2000);}
  if(travel.mode==='REJECTED')return json(res,{error:'WORLD_MAP_BUSY'},409);
  const supply=['SUPPLY','BLOCKED'].includes(travel.mode);
  travel.command={commandId:'11111111-1111-4111-8111-111111111111',charId:9,status:'QUEUED',targetMap:body.mapId,kind:url.pathname==='/api/grind-target'?'farm':'town'};
  if(supply){fixture.state.map='g8l_hub';travel.phase='SUPPLY';travel.trace.push('HUB');}
  return json(res,{reason:supply?'WORLD_MAP_SUPPLY_QUEUED':'WORLD_MAP_TELEPORT_QUEUED',targetMap:body.mapId,command:travel.command},202);
 }
 if(url.pathname.endsWith('/ownership/commands/11111111-1111-4111-8111-111111111111'))return json(res,{command:{...travel.command,...(travel.mode==='BLOCKED'?{status:'REJECTED',reasonCode:'SUPPLY_SERVICE_UNAVAILABLE'}:{})}});
 if(url.pathname==='/ro/data/map-info.json')return json(res,mapInfo);
 return original(req,res);
});
await new Promise(r=>fixture.server.listen(process.argv.includes('--serve')?18748:0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${fixture.server.address().port}`;
if(process.argv.includes('--serve'))console.log(`ISOLATED_SYNTHETIC_PREVIEW ${origin}`);
else {
 const output=process.argv[process.argv.indexOf('--output')+1];assert.ok(process.argv.includes('--output'));
 fs.mkdirSync(output,{recursive:true});
 const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
 let browser;const results=[],errors=[];
 try {
  browser=await chromium.launch({headless:true,channel:'msedge'});
  for(const viewport of [{width:1440,height:1000},{width:390,height:844},...(layoutOnly?[{width:360,height:740}]:[])]){
   const context=await browser.newContext({viewport});const page=await context.newPage();
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin);await page.locator('#selectEnter').click();await page.locator('#game:not(.hidden)').waitFor();
   await page.waitForFunction(()=>window.getServiceEntryIdentity?.()===9);
   const open=async()=>{await page.locator('#openWorldMap').click();await page.locator('#worldMapNodes[data-ready=true]').waitFor();};
   await open();
   if(layoutOnly){
    const geometry=await page.evaluate(()=>{
     const box=s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,display:c.display,rows:c.gridTemplateRows,align:c.alignItems,container:c.containerType};};
     const image=document.querySelector('#worldMapImage');
     return {header:box('.world-map-header'),stage:box('.world-map-stage'),canvas:box('#worldMapCanvas'),image:box('#worldMapImage'),list:box('.world-map-destinations'),layout:box('.world-map-layout'),naturalRatio:image.naturalWidth/image.naturalHeight,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    await page.screenshot({path:path.join(output,`layout-${viewport.width}.png`)});
    const list=page.locator('#worldMapRegionIndex');
    await page.locator('#worldMapCategoryTabs [data-category=wild]').click();
    const scrolled=await list.evaluate(e=>{e.scrollTop=e.scrollHeight;return {top:e.scrollTop,max:e.scrollHeight-e.clientHeight};});
    assert.ok(scrolled.top>0,'destination list scroll remains usable');
    await list.evaluate(e=>{e.scrollTop=0;});
    await page.locator('.rainbow-cell').filter({has:page.getByText('依斯魯得地區',{exact:true})}).click();
    assert.equal(await page.locator('#worldMapDetail').isVisible(),true);
    const detail=await page.locator('#worldMapDetail').boundingBox();
    await page.screenshot({path:path.join(output,`detail-${viewport.width}.png`)});
    await page.locator('#worldMapDetail .world-map-detail-heading button').filter({hasText:'關閉'}).click();
    assert.equal(await page.locator('#worldMapDetail').isVisible(),false);
    const metrics={headerGap:geometry.image.y-geometry.header.bottom,listGap:geometry.list.y-geometry.image.bottom,stageSlack:geometry.stage.height-geometry.image.height};
    results.push({viewport,geometry,metrics,detail,scrolled,cellDetailClose:true,observeOnly:observeLayout});
    if(!observeLayout){
     assert.equal(geometry.overflow,false);
     assert.ok(Math.abs(geometry.image.width/geometry.image.height-geometry.naturalRatio)<0.003,'preserve art ratio');
     if(viewport.width<=600){
      assert.ok(metrics.headerGap>=0&&metrics.headerGap<=8,'map directly below header');
      assert.ok(metrics.listGap>=0&&metrics.listGap<=8,'list directly below map');
      assert.ok(Math.abs(metrics.stageSlack)<=2,'no unused stage height');
     }else{
      assert.ok(detail.x>=geometry.stage.x+geometry.stage.width,'desktop detail stays right');
      assert.ok(detail.width>0&&detail.height>0);
     }
    }
    assert.equal(travel.posts.length,0,'layout check must not submit gameplay');
    await context.close();continue;
   }
   if(projectionOnly){
    const paths=await page.evaluate(view=>{
     const model=RainbowWorldMap.grid(view,RainbowWorldMapConfig);
     function find(g,id){
      if(g.mapIds.includes(id))return [...(g.extensions.length?['主區域 · '+g.name]:[]),...(g.mapIds.length>1?[view.maps[id].name]:[])];
      for(const child of g.extensions){const p=find(child,id);if(p)return [child.name,...p];}
      return null;
     }
     return ['izlude','iz_dun05'].map(id=>{
      for(const c of model.cells)for(const g of c.groups){const p=find(g,id);if(p)return {id,cell:c.label,choices:[g.name,...p]};}
      throw Error('Projected grid path missing: '+id);
     });
    },projection.worldMap);
    for(const route of paths){
     Object.assign(travel,{mode:'DIRECT',allowArrival:false,command:null,phase:'PERSISTENT_IDLE'});fixture.state.map='prontera';
     const denied=await page.locator('.rainbow-cell').evaluateAll((cells,allowed)=>cells.flatMap(c=>c.dataset.mapIds.split(' ')).filter(id=>!allowed.includes(id)),Object.keys(projection.worldMap.maps));
     assert.deepEqual(denied,[],'pruned destinations must not reappear');
     await page.locator('.rainbow-cell').filter({has:page.getByText(route.cell,{exact:true})}).click();
     for(const label of route.choices)await page.locator('#worldMapDetail .rainbow-choice').filter({has:page.getByText(label,{exact:true})}).click();
     const town=projection.worldMap.maps[route.id].category==='TOWN';
     if(!town)await page.locator('#worldMapDetail button.primary').click();
     assert.match(await page.locator('#worldMapConfirmSubmit').innerText(),town?/前往城鎮/:/掛機/);
     const before=travel.posts.length;await page.locator('#worldMapConfirmSubmit').click();
     await page.waitForFunction(()=>document.querySelector('#worldMapConfirmSubmit').disabled);
     for(let i=0;i<30&&travel.posts.length===before;i++)await page.waitForTimeout(100);
     assert.deepEqual(travel.posts.at(-1),{url:town?'/api/world-map-teleport':'/api/grind-target',body:{mapId:route.id}});
     assert.equal(travel.posts.length,before+1);assert.equal(travel.command.status,'QUEUED');
     assert.equal(fixture.state.map,'prontera');assert.equal(await page.locator('#worldMapOverlay').isVisible(),true);
     travel.allowArrival=true;
     await page.waitForFunction(()=>document.querySelector('#worldMapOverlay').classList.contains('hidden'),{},{timeout:20000});
     assert.equal(travel.command.status,'CONFIRMED');assert.equal(fixture.state.map,route.id);assert.equal(travel.phase,town?'PERSISTENT_IDLE':'AUTO_FARM');
     results.push({viewport,route,endpoint:travel.posts.at(-1).url,queuedNotArrival:true,readback:{map:fixture.state.map,phase:travel.phase,status:travel.command.status},overlayClosed:true,prunedResurrected:denied});
     await open();
    }
    await page.screenshot({path:path.join(output,`projected-${viewport.width}.png`)});
    await context.close();continue;
   }
   await page.screenshot({path:path.join(output,`desktop-mobile-${viewport.width}.png`)});
   const layout=await page.evaluate(()=>({cells:document.querySelectorAll('.rainbow-cell').length,overflow:document.documentElement.scrollWidth>innerWidth,
    labels:[...document.querySelectorAll('.rainbow-name')].filter(e=>e.scrollWidth>e.clientWidth+1).length}));
   assert.ok(layout.cells>0);assert.equal(layout.overflow,false);assert.equal(layout.labels,0);
   await page.getByRole('button',{name:/衛星都市|依斯魯得/}).first().click();
   await page.locator('#worldMapDetail:not(.hidden)').waitFor();
   await page.locator('#worldMapDetail .world-map-detail-heading button').filter({hasText:'關閉'}).click();
   await page.locator('#worldMapCategoryTabs [data-category=wild]').click();
   assert.match(await page.locator('#worldMapRegionIndex button').first().innerText(),/（\d+～\d+）/);
   // G8L-236: the search box finds items by Chinese, English or ID; cards always show 5.00%.
   for(const query of ['波利卡片','poring card','4001']){
    await page.locator('#worldMapRegionSearch').fill(query);
    await page.locator('#worldMapRegionIndex .rainbow-item-result[data-item-id="4001"]').first().waitFor();
    const items=await page.evaluate(()=>({rates:[...document.querySelectorAll('#worldMapRegionIndex .rainbow-item-rate')].map(e=>e.textContent),
     rows:document.querySelectorAll('#worldMapRegionIndex .rainbow-item-drop').length,mapRows:document.querySelectorAll('#worldMapRegionIndex .world-map-destination').length,
     overflow:document.documentElement.scrollWidth>innerWidth,listOverflow:(l=>l.scrollWidth>l.clientWidth+1)(document.querySelector('#worldMapRegionIndex')),
     clipped:[...document.querySelectorAll('.rainbow-item-drop')].filter(b=>b.getBoundingClientRect().right>innerWidth+0.5).length}));
    assert.ok(items.rows>0,query);assert.equal(items.mapRows,0,'map name search is gone');
    assert.ok(items.rates.every(rate=>rate==='5.00%'),query);
    assert.equal(items.overflow,false);assert.equal(items.listOverflow,false);assert.equal(items.clipped,0);
    results.push({viewport,itemQuery:query,...items});
   }
   await page.screenshot({path:path.join(output,`item-search-${viewport.width}.png`)});
   await page.locator('#worldMapRegionSearch').fill('');
   await page.locator('#closeWorldMap').click();await open();
   // The app's existing selection and authority waiter run unchanged in the Browser.
   for(const mode of (mediaOnly?['DIRECT']:['DIRECT','SUPPLY','BLOCKED','REJECTED'])){
    Object.assign(travel,{mode,allowArrival:false,command:null});fixture.state.map='prontera';travel.phase='PERSISTENT_IDLE';
    await page.locator('#worldMapCategoryTabs [data-category=wild]').click();
    await page.locator('#worldMapRegionSearch').fill('波利卡片');
    const drop=page.locator('#worldMapRegionIndex .rainbow-item-drop').first();
    const dropMap=await drop.getAttribute('data-map-id');
    await drop.click();
    assert.match(await page.locator('#worldMapDetailTitle').innerText(),new RegExp(dropMap));
    await page.locator('#worldMapDetail button.primary').click();
    const before=travel.posts.length;await page.locator('#worldMapConfirmSubmit').click();
    for(let i=0;i<30&&travel.posts.length===before;i++)await page.waitForTimeout(100);
    assert.equal(travel.posts.length,before+1);assert.deepEqual(Object.keys(travel.posts.at(-1).body),['mapId']);
    if(['DIRECT','SUPPLY'].includes(mode)){
     assert.equal(await page.locator('#worldMapOverlay').evaluate(e=>e.classList.contains('hidden')),false,'queued is not arrival');
     if(mode==='SUPPLY')assert.equal(fixture.state.map,'g8l_hub');
     if(mediaOnly){
      await page.waitForFunction(()=>{const v=document.querySelector('#worldMapTravelVideo');return !v.paused&&v.currentTime>0;});
      await page.locator('#worldMapConfirmSubmit').dispatchEvent('click');
      assert.equal(travel.posts.length,before+1,'duplicate queued request suppressed');
      results.push({viewport,mediaPlaying:true,duplicateSuppressed:true,video:await page.locator('#worldMapTravelVideo').evaluate(v=>({src:v.currentSrc,time:v.currentTime,muted:v.muted,decodedAudioBytes:v.webkitAudioDecodedByteCount??null}))});
     }
     travel.allowArrival=true;
     await page.waitForFunction(()=>document.querySelector('#worldMapOverlay').classList.contains('hidden'),{},{timeout:20000});
     assert.equal(travel.phase,'AUTO_FARM');
    } else {
     await page.waitForFunction(()=>!document.querySelector('#worldMapConfirmSubmit').disabled);
     assert.equal(travel.phase,mode==='BLOCKED'?'SUPPLY':'PERSISTENT_IDLE');
     await page.locator('#worldMapDetail .world-map-detail-heading button').filter({hasText:'關閉'}).click();
     await page.locator('#closeWorldMap').click();
    }
    results.push({viewport,mode,posts:travel.posts.length-before,phase:travel.phase});await open();
   }
   if(mediaOnly){await context.close();continue;}
   Object.assign(travel,{mode:'DIRECT',allowArrival:false,command:null});
   await page.locator('#worldMapCategoryTabs [data-category=towns]').click();
   await page.locator('#worldMapRegionSearch').fill('');
   await page.locator('#worldMapRegionIndex button').first().click();await page.locator('#worldMapConfirmSubmit').click();
   travel.allowArrival=true;
   await page.waitForFunction(()=>document.querySelector('#worldMapOverlay').classList.contains('hidden'),{},{timeout:20000});
   assert.equal(travel.phase,'PERSISTENT_IDLE');results.push({viewport,mode:'TOWN',phase:travel.phase,layout});
   await page.reload();await page.locator('#selectEnter').click();await page.waitForFunction(()=>window.getServiceEntryIdentity?.()===9);
   await open();await context.close();
  }
  assert.deepEqual(errors,[]);console.log('RAINBOW_APP_BROWSER_PASS');
 } finally {
  fs.writeFileSync(path.join(output,'browser-results.json'),JSON.stringify({scope:'REAL_APP_SYNTHETIC_HTTP',projectionEvidence,results,errors,production:'NOT_RUN'},null,2));
  await browser?.close();await new Promise(r=>fixture.server.close(r));
 }
}
