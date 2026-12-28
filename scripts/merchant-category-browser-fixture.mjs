// Isolated HTTP/Browser fixture. Every transaction here is synthetic, never Native proof.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectMerchantCategory } from '../ops/ro-stack/merchant-category-projection.mjs';
import { categoryFixture } from './fixtures/merchant-category.mjs';

const dash = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const boot = `
import {MerchantController} from '/merchant-ui.mjs';
import {merchantSurface} from '/merchant-frozen-ui.mjs';
import {openSurface,closeSurface} from '/krm-frozen-shared.mjs';
let scene; const host=document.querySelector('#host');
const controller=new MerchantController({update:(state,snapshot,detail)=>scene?.render(state,snapshot,detail)});
async function open(){scene=merchantSurface(controller);openSurface(scene,host);await controller.resume();}
document.querySelector('#open').onclick=()=>open();
document.querySelector('#close').onclick=()=>{controller.detach();closeSurface();scene=null;};
document.querySelector('#refresh').onclick=()=>controller.refresh();
document.querySelector('#logout').onclick=()=>{controller.reset();closeSurface();scene=null;};
window.fixture={controller,open};await open();window.fixtureReady=true;
`;
const page = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>G8L90 isolated merchant fixture</title>${['styles', 'ro-ui-kit', 'ui-theme', 'krm-frozen', 'service-entry', 'world-tree-portal', 'liquid-glass'].map(name => `<link rel="stylesheet" href="/${name}.css">`).join('')}
<style>:root { --bottom-bar-h: 64px; --bottom-edge: 0px; }</style>
<body><main style="width:100%;max-width:1200px;margin:auto"><p>合成商人測試，非正式站與 Native 驗收</p>
<button id="open">重新開店</button><button id="close">關閉</button><button id="refresh">更新狀態</button><button id="logout">登出測試</button>
<div id="game"><section id="host" class="service-entry-host" data-service-kind="MERCHANT"></section></div></main><script type="module" src="/fixture.mjs"></script></body></html>`;

export function createMerchantFixture({ charId = 150105, worldTree = true } = {}) {
  let native = categoryFixture(); native.charId = charId;
  if (!worldTree) { native.map='prontera'; native.shops[0].targetMap='prontera'; native.shops[0].npcName='ToolDealer'; }
  let sessionScope='fixture-session-a', accountId=2000163, nextMode='CONFIRMED';
  const commands=new Map(), delays=new Map(), failures=new Set();
  const holds=new Map(), t0=Date.now();
  const metrics={postCount:0,intents:[],catalogRequests:[],raceLog:[]};
  // Test-only switches: BUY_EFFECT_OFF drops the BUY state change; DISABLE_STALE_GUARD serves a
  // copy of merchant-ui.mjs without the ticket check (negative control), product file is untouched.
  const buyEffectOff=process.env.MERCHANT_FIXTURE_BUY_EFFECT_OFF==='1', staleGuardOff=process.env.MERCHANT_FIXTURE_DISABLE_STALE_GUARD==='1';
  const server=createServer(async(req,res)=>{try {
    const url=new URL(req.url,'http://fixture'),p=url.pathname;
    if(p==='/') { res.writeHead(200,{'content-type':'text/html; charset=utf-8'}); return res.end(page); }
    if(p==='/fixture.mjs') {res.writeHead(200,{'content-type':'text/javascript'});return res.end(boot);}
    if(p==='/metrics') return json(res,200,{...metrics,revision:native.revision,generation:native.inventoryGeneration,zeny:native.zeny,amount:native.inventory[0]?.amount,secondAmount:0});
    if(p==='/fixture/config' && req.method==='POST') {
      let text='';for await(const chunk of req)text+=chunk;const data=JSON.parse(text||'{}');
      if(data.fail)failures.add(data.fail);
      if(data.delay)delays.set(data.delay.category,Math.max(0,Math.min(2000,data.delay.ms)));
      if(data.hold)holds.set(data.hold,{});
      if(data.release){const h=holds.get(data.release);if(h){holds.delete(data.release);h.release?.();}}
      if(data.version)native.shops[0].buy[0].unitPrice++;
      if(data.session)sessionScope=String(data.session);
      if(data.charId)native.charId=Number(data.charId);
      if(data.accountId)accountId=Number(data.accountId);
      if(data.npcName)native.shops[0].npcName=String(data.npcName);
      if(data.map){native.map=String(data.map);native.shops[0].targetMap=native.map;}
      return json(res,200,{ok:true});
    }
    if(p==='/test/next-stale'){nextMode='STALE';return json(res,200,{nextMode});}
    if(p==='/test/next-reject'){nextMode='REJECTED';return json(res,200,{nextMode});}
    if(p==='/api/merchant') {
      const category=url.searchParams.get('category')??(url.searchParams.get('view')==='state'?null:'popular');
      const metric={query:url.search,category,buyRows:0,status:200};metrics.catalogRequests.push(metric);
      if(failures.delete(category)){metric.status=503;return json(res,503,{error:'ISOLATED_CATEGORY_FAILURE'});}
      const result=projectMerchantCategory(structuredClone(native),{accountId,sessionScope,params:url.searchParams});
      metric.buyRows=result.shops.reduce((n,s)=>n+s.buy.length,0);metric.bytes=Buffer.byteLength(JSON.stringify(result));
      const start=Date.now()-t0;
      if(holds.has(category)){const h=holds.get(category);await new Promise(r=>{h.release=r;});}
      await wait(delays.get(category)||0);
      json(res,200,result);metrics.raceLog.push({category,start,end:Date.now()-t0});return;
    }
    const match=/^\/api\/ro\/agents\/(\d+)\/ownership\/commands(?:\/([0-9a-f-]+))?$/i.exec(p);
    if(match && Number(match[1])!==native.charId)return json(res,403,{error:'character_ownership_mismatch'});
    if(match?.[2]) {
      const command=commands.get(match[2]);if(!command)return json(res,404,{error:'command_not_found'});
      return json(res,200,{command:command.answer});
    }
    if(match && req.method==='POST') {
      let text='';for await(const chunk of req)text+=chunk;const payload=JSON.parse(text);
      if(commands.has(payload.commandId))return json(res,202,{command:commands.get(payload.commandId).answer});
      if(nextMode==='STALE'){nextMode='CONFIRMED';return json(res,409,{error:'MERCHANT_SELECTION_STALE'});}
      const operation=payload.action==='service_shop_buy'?'BUY':payload.action==='service_shop_sell'?'SELL':null;
      const shop=native.shops[0],row=operation&&shop[operation.toLowerCase()].find(r=>r.itemId===payload.itemId&&(operation==='BUY'||r.inventoryIndex===payload.inventoryIndex));
      if(!row||!Number.isSafeInteger(payload.quantity)||payload.quantity<1||payload.quantity>(operation==='BUY'?row.maxQuantityPerCommand:row.amount))return json(res,422,{error:'MERCHANT_INTENT_INVALID'});
      if(payload.expectedRevision!==native.revision||payload.npcName!==shop.npcName||payload.targetMap!==native.map||
        (operation==='SELL'&&payload.inventoryGeneration!==native.inventoryGeneration))return json(res,409,{error:'MERCHANT_SELECTION_STALE'});
      const receipt={commandId:payload.commandId,operation,status:'CONFIRMED',npcName:shop.npcName,targetMap:native.map,itemId:row.itemId,
        inventoryIndex:operation==='BUY'?-1:row.inventoryIndex,quantity:payload.quantity,unitPrice:row.unitPrice,totalAmount:row.unitPrice*payload.quantity,
        zenyBefore:native.zeny,inventoryGenerationBefore:native.inventoryGeneration};
      const mode=nextMode;nextMode='CONFIRMED';metrics.postCount++;metrics.intents.push(payload);
      if(mode==='CONFIRMED'&&!buyEffectOff||mode==='CONFIRMED'&&operation==='SELL') {
        native.revision++;native.inventoryGeneration++;native.zeny+=(operation==='BUY'?-1:1)*receipt.totalAmount;
        let item=native.inventory.find(r=>r.itemId===row.itemId);
        if(!item){item={inventoryIndex:8,itemId:row.itemId,amount:0};native.inventory.push(item);}
        item.amount+=(operation==='BUY'?1:-1)*payload.quantity;
        native.inventory=native.inventory.filter(r=>r.amount>0).map(r=>({...r,inventoryGeneration:native.inventoryGeneration}));
        // Synthetic offers only; this does not add to the product's SELL allowlist.
        native.shops[0].sell=native.inventory.filter(r=>r.itemId===501).map(r=>({...r,unitPrice:25}));
      }
      Object.assign(receipt,{zenyAfter:native.zeny,inventoryGenerationAfter:native.inventoryGeneration,resultingRevision:native.revision});
      // The answer is final at once: this fixture has no push, and the page never asks again on its own.
      const answer={commandId:payload.commandId,action:payload.action,charId:native.charId,...(mode==='REJECTED'?{status:'REJECTED',reasonCode:'INSUFFICIENT_ZENY'}:{status:'CONFIRMED',receipt})};
      commands.set(payload.commandId,{answer});return json(res,202,{command:answer});
    }
    if(staleGuardOff&&p==='/merchant-ui.mjs'){
      const body=(await readFile(resolve(dash,'merchant-ui.mjs'),'utf8')).replaceAll('ticket !== this.selection','false').replaceAll('ticket === this.selection','true');
      res.writeHead(200,{'content-type':'text/javascript'});return res.end(body);
    }
    if(/^\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+\.(mjs|js|css)$/i.test(p)) {
      const file=resolve(dash,`.${p}`);
      if(!file.startsWith(dash+sep))return json(res,403,{error:'ISOLATED_ASSET_OUTSIDE_ROOT'});
      const body=await readFile(file);res.writeHead(200,{'content-type':extname(p)==='.css'?'text/css':'text/javascript'});return res.end(body);
    }
    return json(res,404,{error:'ISOLATED_ASSET_NOT_ADMITTED'});
  }catch(error){return json(res,error.status||500,{error:error.message});}});
  return {server,metrics};
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {server}=createMerchantFixture({charId:Number(process.env.MERCHANT_FIXTURE_CHAR_ID||150105),worldTree:process.env.MERCHANT_FIXTURE_WORLD_TREE!=='0'});
  server.listen(Number(process.env.MERCHANT_FIXTURE_PORT||8917),'127.0.0.1',()=>console.log(`merchant_fixture=http://127.0.0.1:${server.address().port}/`));
}
