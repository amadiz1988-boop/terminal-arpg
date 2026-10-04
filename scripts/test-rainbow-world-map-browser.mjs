// Real app/index/modules; synthetic HTTP authority only. No live player mutations.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {HEIMDALL_ASSETS} from '../ops/ro-stack/dashboard/heimdall-media.mjs';
import {serveServiceEntryMedia} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';
import {createFixture} from './world-tree-browser-fixture.mjs';
const root=path.resolve(import.meta.dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const mapInfo=JSON.parse(read('public/ro/data/map-info.json'));
const canonicalPublic=process.env.RAINBOW_ASSET_ROOT;
const art=process.env.RAINBOW_ART;
const mediaOnly=process.argv.includes('--media-only');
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
const available=()=>({maps,towns,player:{currentMap:fixture.state.map,phase:travel.phase,savedTown:{map:'prontera',name:'普隆德拉'},savedTownSetupRequired:false},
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
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
   const context=await browser.newContext({viewport});const page=await context.newPage();
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin);await page.locator('#selectEnter').click();await page.locator('#game:not(.hidden)').waitFor();
   await page.waitForFunction(()=>window.getServiceEntryIdentity?.()===9);
   const open=async()=>{await page.locator('#openWorldMap').click();await page.locator('#worldMapNodes[data-ready=true]').waitFor();};
   await open();
   await page.screenshot({path:path.join(output,`desktop-mobile-${viewport.width}.png`)});
   const layout=await page.evaluate(()=>({cells:document.querySelectorAll('.rainbow-cell').length,overflow:document.documentElement.scrollWidth>innerWidth,
    labels:[...document.querySelectorAll('.rainbow-name')].filter(e=>e.scrollWidth>e.clientWidth+1).length}));
   assert.ok(layout.cells>0);assert.equal(layout.overflow,false);assert.equal(layout.labels,0);
   await page.getByRole('button',{name:/衛星都市|依斯魯得/}).first().click();
   await page.locator('#worldMapDetail:not(.hidden)').waitFor();
   await page.locator('#worldMapDetail .world-map-detail-heading button').filter({hasText:'關閉'}).click();
   await page.locator('#worldMapCategoryTabs [data-category=wild]').click();
   await page.locator('#worldMapRegionSearch').fill('普隆德拉原野');
   assert.ok(await page.locator('#worldMapRegionIndex button').count());
   assert.match(await page.locator('#worldMapRegionIndex button').first().innerText(),/（\d+～\d+）/);
   await page.locator('#closeWorldMap').click();await open();
   // The app's existing selection and authority waiter run unchanged in the Browser.
   for(const mode of (mediaOnly?['DIRECT']:['DIRECT','SUPPLY','BLOCKED','REJECTED'])){
    Object.assign(travel,{mode,allowArrival:false,command:null});fixture.state.map='prontera';travel.phase='PERSISTENT_IDLE';
    await page.locator('#worldMapCategoryTabs [data-category=wild]').click();
    await page.locator('#worldMapRegionSearch').fill('普隆德拉原野');
    await page.locator('#worldMapRegionIndex button').first().click();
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
  fs.writeFileSync(path.join(output,'browser-results.json'),JSON.stringify({scope:'REAL_APP_SYNTHETIC_HTTP',results,errors,production:'NOT_RUN'},null,2));
  await browser?.close();await new Promise(r=>fixture.server.close(r));
 }
}
