// Static/isolated Browser comparisons only. No Production or Native transport.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),output=path.join(root,'.local/krm-final-integration/fidelity');
const reference=process.env.KRM_FROZEN_REFERENCE_ROOT;
if(!reference)throw Error('KRM_FROZEN_REFERENCE_ROOT required');
const old=path.join(reference,'ops/ro-stack/dashboard'),dash=path.join(root,'ops/ro-stack/dashboard');
await fs.mkdir(output,{recursive:true});
const source=await fs.readFile(path.join(old,'town-service-ui.js'),'utf8');
assert.equal(createHash('sha256').update(await fs.readFile(path.join(old,'town-service-ui.js'))).digest('hex'),'d10c4d067fe5a532d753aef01d6fb660967e9f576628d1cfd0b741113c0cfa92');
assert.equal(createHash('sha256').update(await fs.readFile(path.join(old,'town-service.css'))).digest('hex'),'b9662cf1c3977cb92d3f06bc93a7a66057e77c95481031231dd919a42bfd9e11');
const {refineAssets}=await import('../ops/ro-stack/dashboard/refine-assets.mjs');
let browser;const evidence=[];
const server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://127.0.0.1:18940'),p=u.pathname;
 const send=(body,type='text/javascript')=>{res.writeHead(200,{'content-type':type});res.end(body);};
 if(p==='/reference'||p==='/restored'){
  const ref=p==='/reference';
  return send(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${ref?'/__ref':''}/styles.css"><link rel="stylesheet" href="${ref?'/__ref':''}/ro-ui-kit.css"><link rel="stylesheet" href="${ref?'/__ref':''}/ui-theme.css"><link rel="stylesheet" href="${ref?'/__ref/town-service.css':'/krm-frozen.css'}"></head><body><div class="window map-window"><div class="titlebar">即時小地圖</div><div class="minimap-wrap town-service-open"><div class="town-service-surface"></div></div></div><script type="module" src="/comparison-entry.mjs?ref=${ref}"></script></body></html>`,'text/html; charset=utf-8');
 }
 if(p==='/__ref/town-service-ui.js')return send(source.replaceAll("from '/","from '/__ref/")+`\nexport {shopSurface,refineSurface};`);
 if(p==='/comparison-entry.mjs')return send(`
  import {TOWN_SERVICE_PREVIEW as data} from '/__ref/town-service-fixtures.mjs';
  window.audioPrefs={soundEnabled:true,muted:false,soundVolume:50};
  const ref=${u.searchParams.get('ref')==='true'};
  const {merchantSurface}=ref?{}:await import('/merchant-frozen-ui.mjs');
  const {refineSurface}=ref?await import('/__ref/town-service-ui.js'):await import('/refine-frozen-ui.mjs');
  const {shopSurface}=ref?await import('/__ref/town-service-ui.js'):{};
  window.renderService=async(type)=>{
   window.scene?.dispose?.();document.querySelectorAll('video,audio').forEach(m=>{m.merchantCleanup?.();m.pause();});
   document.querySelector('.town-service-surface').replaceChildren();
   let scene;
   if(ref)scene=type==='merchant'?shopSurface({npcName:'道具商人'}):refineSurface({npcName:'辛德里與布羅克'});
   else {
    const catalog={consistent:true,available:true,charId:7,zeny:data.zeny,inventory:data.bag.map((i,index)=>({...i,inventoryIndex:index})),shops:[{npcName:'道具商人',buy:data.shop.map(i=>({...i,unitPrice:i.price,maxQuantityPerCommand:99})),sell:data.sellable.map((i,index)=>({...i,unitPrice:i.price,inventoryIndex:index}))}]};
    const refine={consistent:true,available:true,services:[{npcName:'Hollgrehenn',targetMap:'prt_in'}],items:data.refine.map((i,index)=>({...i,currentRefine:i.refine,inventoryIndex:index,options:[{costType:0,materialItemId:i.material.itemId,materialAmount:1,zeny:i.cost,eligible:true,blessingAllowed:true,blessingEligible:true,blessingItemId:6635,blessingAmount:2,risks:[false,true].map(useBlessing=>({useBlessing,riskKnown:true,mayBreak:false,mayDowngrade:false,riskReason:''}))}]}))};
    window.roAssetResolver={resolveItemAsset:item=>{const i=[...data.bag,...data.shop,...data.refine,...data.refine.map(i=>i.material)].find(i=>i.itemId===item.itemId);return{displayName:i?.name,asset:{webPath:i?.icon}};}};
    const c={state:'IDLE',snapshot:type==='merchant'?catalog:refine,pending:null,busy:false,checking:false,selection:null,select(item,option,blessing,service){this.selection={item,option,blessing,service};this.state='READY';scene?.render('READY',this.snapshot);},async submit(){
      if(this.pending)return false;window.submissions=(window.submissions||0)+1;
      const item=this.selection.item,id='visual-receipt-'+window.submissions;this.pending={commandId:id};this.busy=true;this.state='SUBMITTING';scene.render(this.state,this.snapshot);
      setTimeout(()=>{item.currentRefine++;this.pending=null;this.busy=false;this.selection=null;this.state='CONFIRMED';this.detail={commandId:id,outcome:'SUCCESS',itemId:item.itemId,refineLevelAfter:item.currentRefine};scene.render(this.state,this.snapshot,this.detail);},1500);return true;
    },checkResult(){}};
    scene=type==='merchant'?merchantSurface(c):refineSurface(c);window.controller=c;
   }
   document.querySelector('.town-service-surface').append(scene);window.scene=scene;
  };window.comparisonReady=true;
 `);
 let file;
 if(p.startsWith('/__ref/'))file=path.join(old,p.slice(7));
 else if(p.startsWith('/ro/'))file=path.join(root,'public',p);
 else file=path.join(dash,p);
 // Both comparisons consume identical accepted asset bytes. Old URLs resolve to
 // the existing content-hashed package without changing reference CSS geometry.
 if(refineAssets[p])file=path.join(root,p.startsWith('/ro/')?'public':'ops/ro-stack/dashboard',refineAssets[p]);
 if(![root,reference].some(r=>path.resolve(file).startsWith(path.resolve(r)+path.sep)))throw Error('path escape');
 let data;try{data=await fs.readFile(file);}catch{if(p.startsWith('/ro/'))data=await fs.readFile(path.join(reference,'public',p));else throw Error(p);}
 const type={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.mp3':'audio/mpeg','.wav':'audio/wav','.bmp':'image/bmp'}[path.extname(file)]||'application/octet-stream';
 const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
 if(range){const start=Number(range[1]),end=Math.min(Number(range[2]||data.length-1),data.length-1);res.writeHead(206,{'content-type':type,'content-range':`bytes ${start}-${end}/${data.length}`,'content-length':end-start+1,'accept-ranges':'bytes'});res.end(data.subarray(start,end+1));}
 else {res.writeHead(200,{'content-type':type,'content-length':data.length,'accept-ranges':'bytes'});res.end(data);}
 }catch(e){res.writeHead(404);res.end(e.message);}});
try{
 await new Promise(r=>server.listen(18940,'127.0.0.1',r));browser=await chromium.launch({headless:true,channel:'msedge'});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,reducedMotion:'reduce'});
  const pages=[],errors=[];
  for(const mode of ['reference','restored']){const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:18940/${mode}`);await page.waitForFunction(()=>window.comparisonReady);pages.push(page);}
  for(const service of ['merchant','refine']){
   const metrics=[];
   for(let i=0;i<pages.length;i++){
    const page=pages[i];await page.evaluate(type=>window.renderService(type),service);
    await page.waitForFunction(()=>[...document.querySelectorAll('.town-service-surface video')].every(v=>v.readyState>=2));
    await page.evaluate(()=>{document.querySelectorAll('video').forEach(v=>{v.pause();v.currentTime=0;});});
    await page.waitForTimeout(150);
    await page.waitForFunction(()=>[...document.querySelectorAll('.town-service-surface img')].filter(i=>!i.hidden&&i.src).every(i=>i.complete));
    const geometry=await page.evaluate(()=>{
      const surface=document.querySelector('.town-service-surface'),origin=surface.getBoundingClientRect();
      const selectors=['.town-service-scene','.town-service-window','.titlebar','.town-service-trade-row','.town-service-bag-window','.town-service-slot','.forge-stage','.forge-slot','.forge-actions','.refine-button','.forge-list','.forge-list-toggle','.forge-list-row','.merchant-film','.town-service-tabs','.town-service-price','.town-service-trade-name','.town-service-total','.town-service-item-icon','.forge-film','.forge-plate','.forge-result-button','.forge-sound'];
      return Object.fromEntries(selectors.map(selector=>[selector,[...surface.querySelectorAll(selector)].map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {rect:[r.x-origin.x,r.y-origin.y,r.width,r.height].map(n=>Math.round(n*100)/100),font:s.font,padding:s.padding,gap:s.gap,color:s.color,background:s.backgroundColor};})]));
    });metrics.push(geometry);
    await page.locator('.town-service-surface').screenshot({path:path.join(output,`${viewport.width}-${service}-${i?'restored':'reference'}.png`)});
   }
   const differences=[];for(const key of Object.keys(metrics[0]))if(JSON.stringify(metrics[0][key])!==JSON.stringify(metrics[1][key]))differences.push(key);
   const restored=pages[1];
   if(service==='merchant'){
    await restored.getByRole('tab',{name:'販賣',exact:true}).click();assert.ok(await restored.locator('.town-service-trade-row input').count());
    await restored.getByRole('tab',{name:'購買',exact:true}).click();
    const media=await restored.evaluate(()=>{const v=document.querySelector('.merchant-film'),a=v.voice;return {video:v.currentSrc,voice:a.currentSrc||a.src,loop:v.loop,voiceLoop:a.loop};});assert.equal(media.loop,true);assert.equal(media.voiceLoop,false);
    // Seek the accepted 4.9 / 6.7 second camera boundaries. Voice time is independent.
    await restored.evaluate(()=>{const v=document.querySelector('.merchant-film');v.pause();v.currentTime=5.1;});
    await restored.waitForTimeout(100);
    assert.equal(await restored.locator('.merchant-film').evaluate(v=>v.classList.contains('merchant-zoom')),viewport.width===390);
    await restored.evaluate(()=>{const v=document.querySelector('.merchant-film');v.currentTime=6.9;});await restored.waitForTimeout(100);
    assert.equal(await restored.locator('.merchant-film').evaluate(v=>v.classList.contains('merchant-zoom')),false);
    await restored.locator('.forge-sound').click();await restored.locator('.forge-sound').click();
    const muted=await restored.locator('.merchant-film').evaluate(v=>v.muted);
    if(!muted)await restored.locator('.forge-sound').click();
    await restored.waitForFunction(()=>document.querySelector('.merchant-film').voice.paused);
    await restored.locator('.forge-sound').click();await restored.waitForFunction(()=>!document.querySelector('.merchant-film').voice.paused);
    await restored.evaluate(()=>{const v=document.querySelector('.merchant-film');window.savedVoice=v.voice;v.merchantCleanup();});
    assert.equal(await restored.evaluate(()=>savedVoice.paused&&!savedVoice.getAttribute('src')),true);
   }else{
    await restored.locator('.forge-list-toggle').click();assert.equal(await restored.locator('.forge-list').evaluate(e=>e.classList.contains('collapsed')),true);
    await restored.locator('.forge-list-toggle').click();await restored.locator('.forge-list-row').first().click();assert.equal(await restored.locator('.refine-button').isEnabled(),true);
    await pages[0].locator('.forge-list-row').first().click();
    for(const page of pages)assert.equal(await page.locator('.forge-stage').getAttribute('data-phase'),'ready');
    const controls=async page=>page.evaluate(()=>Object.fromEntries(['.forge-slot-item','.forge-slot-material','.forge-plate','.refine-button','.forge-list','.forge-again','.forge-return'].map(s=>{
      const el=document.querySelector(s),r=el.getBoundingClientRect(),origin=document.querySelector('.forge-window').getBoundingClientRect();return [s,{rect:[r.x-origin.x,r.y-origin.y,r.width,r.height].map(v=>Math.round(v*100)/100),font:getComputedStyle(el).font}];
    })));
    assert.deepEqual(await controls(pages[0]),await controls(restored),'selected controls differ');
    for(let i=0;i<pages.length;i++)await pages[i].locator('.town-service-surface').screenshot({path:path.join(output,`${viewport.width}-refine-selected-${i?'restored':'reference'}.png`)});
    // Animation geometry is driven directly by a synthetic receipt controller.
    // This never proves risk confirmation or product submission is available.
    await pages[0].locator('.refine-button').click();
    const visualSubmit=()=>{const c=window.controller;c.select(c.snapshot.items[0],c.snapshot.items[0].options[0],false,c.snapshot.services[0]);return c.submit();};
    await restored.evaluate(visualSubmit);
    for(const page of pages)assert.equal(await page.locator('.forge-stage').getAttribute('data-phase'),'process');
    for(const page of pages)await page.waitForFunction(()=>document.querySelector('.forge-stage').dataset.phase==='result-success');
    await restored.waitForTimeout(700);
    assert.deepEqual(await controls(pages[0]),await controls(restored),'result controls differ');
    for(let i=0;i<pages.length;i++)await pages[i].locator('.town-service-surface').screenshot({path:path.join(output,`${viewport.width}-refine-success-${i?'restored':'reference'}.png`)});
    const submitted=await restored.evaluate(()=>window.submissions);await restored.locator('.forge-return').click();assert.equal(await restored.evaluate(()=>window.submissions),submitted);
    await restored.evaluate(visualSubmit);await restored.waitForFunction(()=>document.querySelector('.forge-stage').dataset.phase==='result-success');
    await restored.locator('.forge-again').click();await restored.getByRole('dialog',{name:'精煉方式'}).waitFor();
    assert.equal(await restored.evaluate(()=>window.submissions),submitted+1);
    assert.equal(await restored.getByRole('button',{name:'確定精煉',exact:true}).isEnabled(),true);
    await restored.getByRole('dialog').getByRole('button',{name:'返回'}).click();
    await restored.evaluate(()=>{window.controller.snapshot.items[0].options.push({...window.controller.snapshot.items[0].options[0],costType:1});});
    await restored.locator('.forge-list-row').first().click();await restored.locator('.refine-button').click();
    assert.equal(await restored.getByRole('dialog').getByRole('radio').count(),2);
    await restored.getByRole('dialog').getByRole('radio').nth(1).check();
    assert.equal(await restored.getByRole('button',{name:'確定精煉',exact:true}).isEnabled(),true);
    await restored.getByRole('button',{name:'確定精煉',exact:true}).click();await restored.waitForFunction(()=>document.querySelector('.forge-stage').dataset.phase==='result-success');
    assert.equal(await restored.evaluate(()=>window.submissions),submitted+2);

   }
   evidence.push({viewport,service,geometryEqual:differences.length===0,differences,controls:service==='refine'?['selected','process','success','back-no-submit','again-dialog-before-submit','multi-option-dialog','synthetic-result-animation-only']:['buy-sell','camera-boundaries','sound-toggle','voice-cleanup'],reference:metrics[0],restored:metrics[1]});
  }
  assert.deepEqual(errors,[]);
  await context.close();
 }
 await fs.writeFile(path.join(output,'comparison.json'),JSON.stringify({evidence,scope:'ISOLATED_VISUAL_REFERENCE_COMPARISON'},null,2));
 console.log(JSON.stringify(evidence.map(({viewport,service,geometryEqual,differences})=>({viewport,service,geometryEqual,differences}))));
 assert.ok(evidence.every(e=>e.geometryEqual),'frozen geometry differs');
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
