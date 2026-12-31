import assert from 'node:assert/strict';
import test from 'node:test';
import {createDashboardFixture} from './lib/dashboard-browser-fixture.mjs';
import {openPage,PHONE,DESKTOP} from './lib/top-bar-browser-checks.mjs';
for(const viewport of [DESKTOP,PHONE])for(const switched of [false,true])test('cold entry SSE before index '+viewport.width+' switch='+switched,async t=>{
 const fx=await createDashboardFixture();t.after(()=>fx.close());
 const page=await openPage({newPage:opts=>fx.browser.newPage({...opts,serviceWorkers:'block'})},fx.server,viewport);
 page.setDefaultTimeout(3500);
 await page.route('**/ro/client/rbl/item/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"></svg>'}));
 await page.evaluate(async()=>{
  const real=window.fetch;
  const entry={account:{accountId:1},character:{charId:7,name:'Fixture',classId:0},derived:{map:'prt_fild08'}};
  const names=new Promise(r=>window.showNames=r);
  const delayed=new Promise(r=>window.finishSnapshot=r);
  const gate=new Promise(r=>window.release=r);
  window.fetch=async (input,options)=>{
   const url=new URL(input.url??input,location.href);
   if(url.pathname==='/api/session'&&url.searchParams.get('view')==='equipment'){window.snapshotRequested=true;await delayed;return Response.json({account:{characterId:7},equipment:[{itemId:19502}]})}
   if(url.pathname==='/api/ro-assets'){
    await gate;
    return Response.json({version:'cold',itemIconIds:[1704,19501,2302,19502],indexes:{items:[],equipment:[]}});
   }
   if(url.pathname==='/api/ro-item-names'){await names;return Response.json({names:{1704:'坎普茲弓',19501:'服飾測試帽',19502:'新角色帽',2302:'測試衣'}});}
   if(url.pathname==='/api/state-stream')return new Response(new ReadableStream({start(c){window.sse=c}}),{headers:{'Content-Type':'text/event-stream'}});
   if(url.pathname==='/api/state'&&url.searchParams.get('view')==='entry')return Response.json(entry);
   if(url.pathname==='/api/web-presence')return Response.json({});
   return real(input,options);
  };
  closeStateStream();authenticated=true;gameEntryBootstrap=entry;
  await enterGameUnguarded();
 });
 await page.click('[data-tab="equipment"]');
 await page.waitForFunction(()=>!!window.sse);
 await page.evaluate(()=>{
  window.snapshot=hydrateCharacterSelectionEquipment(7);
  const data={v:1,t:'full',cid:7,epoch:'cold',seq:1,f:{name:'Fixture',job:0,inv:{gen:1,d:[{i:1,id:1704,n:1,eq:2},{i:2,id:2302,n:1,eq:16}]},cw:{all:true,w:[[1,19501]]}}};
  sse.enqueue(new TextEncoder().encode('event: full\ndata: '+JSON.stringify(data)+'\n\n'));
 });
 const slots=()=>page.evaluate(()=>[...document.querySelectorAll('.equip-slot.equipped')].map(e=>[e.dataset.slot,e.querySelector('b').textContent,e.querySelector('img')?.getAttribute('src'),e.dataset.assetStatus]));
 await page.waitForFunction(()=>document.querySelectorAll('.equip-slot.equipped').length===3);
 await page.waitForFunction(()=>window.snapshotRequested);
 const kept=await page.evaluate(async()=>{finishSnapshot();await snapshot;return characterShowcase.equipment.map(i=>i.itemId)});
 assert.deepEqual(kept,[1704,2302]);
 if(switched){
  await page.evaluate(()=>{
   closeStateStream();
   gameEntryBootstrap={character:{charId:8,name:'Other',classId:0}};
   applyStateBody({character:gameEntryBootstrap.character,inventory:[],equipment:[]});
   openStateStream();
   const emit=(cid,t,seq,f)=>sse.enqueue(new TextEncoder().encode('event: '+t+'\ndata: '+JSON.stringify({v:1,t,cid,epoch:'switch',seq,f})+'\n\n'));
   emit(8,'full',1,{name:'Other',job:0,inv:{gen:2,d:[]},cw:{all:true,w:[[1,19502]]}});
   emit(7,'delta',2,{cw:{all:true,w:[[1,19501]]}});
  });
  await page.waitForFunction(()=>roWardrobeGear(8)?.[0]===19502);
  await page.evaluate(()=>{release();showNames()});
  await page.waitForFunction(()=>document.querySelector('[data-slot="costumeHeadTop"] b').textContent==='新角色帽' && document.querySelector('.equip-slot[data-asset-status="ready"] img'));
  const shown=await slots();
  assert.deepEqual(shown,[['costumeHeadTop','新角色帽','/ro/client/rbl/item/19502.png','ready']]);
  assert.deepEqual(page.errors,[]);
  return;
 }
 await page.evaluate(()=>release());
 await page.waitForFunction(()=>roAssetResolver.version()==='cold');
 await page.waitForFunction(()=>document.querySelectorAll('.equip-slot.equipped[data-asset-status="ready"] img').length===3).catch(async e=>{console.log(await slots(),await page.evaluate(()=>roAssetResolver.resolveItemIcon(1704)));throw e});
 await page.click('.equip-slot[data-slot="rightHand"]');
 const title=page.locator('#itemDetailName');
 await title.waitFor({state:'visible'});
 await page.evaluate(()=>showNames());
 await page.waitForFunction(()=>document.querySelector('[data-slot="rightHand"] b').textContent==='坎普茲弓');
 assert.equal(await title.innerText(),'坎普茲弓');
 await page.evaluate(()=>closeCardArtPreview());
 for(const [slot,id,name] of [['rightHand',1704,'坎普茲弓'],['armor',2302,'測試衣'],['costumeHeadTop',19501,'服飾測試帽']]){
  const row=(await slots()).find(x=>x[0]===slot);
  assert.equal(row[2],'/ro/client/rbl/item/'+id+'.png');assert.equal(row[1],name);
 }
 await page.click('[data-gear-tab="costume"]');
 await page.click('.equip-slot[data-slot="costumeHeadTop"]');
 await title.waitFor({state:'visible'});
 assert.equal(await title.innerText(),'服飾測試帽');
 assert.deepEqual(page.errors,[]);
});
