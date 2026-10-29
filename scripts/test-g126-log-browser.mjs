// G126-only extension of the accepted G121 real-app loopback fixture. No G114 fixture.
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE);
const repo=path.resolve(import.meta.dirname,'..'),source=process.argv.includes('--source')?process.argv[process.argv.indexOf('--source')+1]:'594d134b20b8e482221a738ab00f7766ae4317ef';
assert.ok(['594d134b20b8e482221a738ab00f7766ae4317ef','8d1bf388943d1a74f1850b8575a76c6c8ad6c562'].includes(source));
const output=path.resolve(process.argv[process.argv.indexOf('--output')+1]);
assert.ok(process.argv.includes('--output')&&!output.includes('ghost-island-production'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const git=(...a)=>cp.execFileSync('git',a,{cwd:repo,maxBuffer:24*1024*1024});
assert.equal(git('diff',source,'--','ops/ro-stack','scripts/world-tree-browser-fixture.mjs').toString(),'');
const cache=new Map(),served=[];
function blob(p){if(!cache.has(p))cache.set(p,git('show',source+':'+p));return cache.get(p)}
const privatePath='C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g121-let-it-out-20261009/release-prep/private-identity.json';
const privateBytes=fs.readFileSync(privatePath);assert.equal(hash(privateBytes),'511316da7b65591f65f28d7f977c1289b806321c2d4092bb19872e09c5914a38');
const fallbackPath=process.argv.includes('--fallback-asset')?path.resolve(process.argv[process.argv.indexOf('--fallback-asset')+1]):path.join(repo,'public/ro/client/paperdoll/novice-male.png'),fallbackBytes=fs.readFileSync(fallbackPath),fallbackHash='0fec70c7e024e7a4b9a5feebe3ba6ab28fc0678c5b7e4b9afe0495fbe44783ce';assert.equal(hash(fallbackBytes),fallbackHash);assert.ok(blob('public/ro/client/manifest.json').toString().includes(fallbackHash));
const privateIdentity=JSON.parse(privateBytes);assert.equal(privateIdentity.commit,'14df0b4fefc293f721fde01ddc582594357f2e7e');
fs.mkdirSync(output,{recursive:true});
const evidence={source,runnerCheckpoint:git('rev-parse','HEAD').toString().trim(),runnerHash:hash(fs.readFileSync(import.meta.filename)),fixtureHash:hash(fs.readFileSync(path.join(repo,'scripts/world-tree-browser-fixture.mjs'))),privateIdentity:{path:privatePath,sha256:hash(privateBytes),commit:privateIdentity.commit},privateAssetsUsed:false,fallbackAsset:{path:fallbackPath,sha256:fallbackHash,provenance:'594d public/ro/client/manifest.json original asset; not a14df addition'},layer:'REAL_APP_ISOLATED_SYNTHETIC_HTTP',results:[],screenshots:[],console:[],errors:[],blockedExternal:[],served,productionTouched:false,physicalAudio:'NOT_MEASURED',notRun:['Pending old-character response plus normal UI character switch: ordinary UI logs out with full reload, not in-place selection. Retain actual-source poll generation tests; no product function invocation.'],cleanup:{browser:false,listener:false}};
const fixture=createFixture({realPage:{index:blob('ops/ro-stack/dashboard/index.html').toString(),registry:blob('ops/ro-stack/dashboard/world-tree/registry.generated.mjs').toString()},services:[]});
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.html':'text/html'};
let browser;const watchdog=setTimeout(()=>{console.error('G126 bounded180s limit');void browser?.close();fixture.server.closeAllConnections();fixture.server.close();},180000);
try{
 await new Promise(r=>fixture.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+fixture.server.address().port;
 browser=await chromium.launch({headless:true,channel:'msedge'});
 for(const viewport of (process.argv.includes('--mobile-remaining')?[{width:390,height:844}]:[{width:1440,height:1000},{width:390,height:844}])){
  fixture.state.map='g8l_hub';let signedIn=false,mode='history',seq=98,eventsSeen=0;const requests=[];
  const context=await browser.newContext({viewport,serviceWorkers:'block'}),page=await context.newPage();page.setDefaultTimeout(12000);
  page.on('pageerror',e=>evidence.errors.push({width:viewport.width,message:e.message}));page.on('console',m=>{if(['error','warning'].includes(m.type()))evidence.console.push({width:viewport.width,type:m.type(),text:m.text()})});
  await page.addInitScript(()=>{window.logSoundObservations=[];document.addEventListener('ro-combat-sound',e=>window.logSoundObservations.push(e.detail));localStorage.setItem('ro-audio',JSON.stringify({muted:true,musicEnabled:false,musicVolume:0,soundEnabled:true,soundVolume:35}));});
  const event=(n,map,old=false)=>({cursor:String(n),eventId:'11111111-1111-4111-8111-111111111111:'+n,id:'combat:11111111-1111-4111-8111-111111111111:'+n,charId:9,map,executionEpoch:mode==='epoch'?'2':'1',at:new Date().toISOString(),occurredAt:old?'2026-10-09T16:01:02.123Z':new Date().toISOString(),line:'You attack Monster Poring (999) (Dmg: '+n+')'});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!==origin){evidence.blockedExternal.push(u.origin+u.pathname);return route.abort()}
   const p=u.pathname; if(p.startsWith('/api/')) evidence.apiRequests=(evidence.apiRequests??[]).concat({width:viewport.width,path:p,method:route.request().method(),signedIn});
   if(p==='/api/account'){if(!['POST','DELETE'].includes(route.request().method()))return route.fulfill({json:{error:'FIXTURE_METHOD'},status:405});signedIn=route.request().method()==='POST';return route.fulfill({json:{ok:true}})}
   if(p==='/api/session'&&!signedIn)return route.fulfill({json:{account:null}});
   if(p==='/api/events'){
    requests.push({interest:u.searchParams.get('interest'),cursor:u.searchParams.get('cursor'),mode});eventsSeen++;
    const combat=u.searchParams.get('interest')==='COMBAT_PAGE';const old=mode==='history'||mode==='map';const map=mode==='map'?'prt_fild05':fixture.state.map;
    return route.fulfill({json:{cursor:'combat:v1:'+seq,reset:mode==='history',combatEvents:combat&&mode!=='idle'?[event(seq,map,old)]:[],combatOutlet:{available:true},interest:u.searchParams.get('interest'),live:{map:fixture.state.map},gameplayLog:{events:[],cursor:null}}});
   }
   if(p.startsWith('/api/')){if(!['GET','HEAD'].includes(route.request().method())&&!['/api/web-presence','/api/web-experience/telemetry'].includes(p))return route.fulfill({json:{ok:true,fixtureOnly:true}});return route.continue()}
   if(p==='/ro/client/paperdoll/novice-male.png')return route.fulfill({body:fallbackBytes,contentType:'image/png'});
   if(p.startsWith('/ro/')||/\.(mp3|mp4|png|jpe?g|webp|wav|woff2?)$/i.test(p))return route.fulfill({status:204,body:''});
   if(p==='/skill-ui-assets.json')return route.fulfill({json:{skills:{},fixtureOnly:true}});
   const rel='ops/ro-stack/dashboard/'+(p==='/'?'index.html':decodeURIComponent(p.slice(1)));
   if(rel.split('/').includes('..'))return route.abort();
   try{const bytes=blob(rel);if(!served.some(x=>x.path===rel))served.push({path:rel,sha256:hash(bytes),bytes:bytes.length});return route.fulfill({body:bytes,contentType:mime[path.extname(rel)]||'application/octet-stream'})}catch{return route.fulfill({status:404,body:''})}
  });
  const step=(name,details={})=>evidence.results.push({width:viewport.width,height:viewport.height,name,result:'PASS',role:process.argv.includes('--mobile-remaining')&&['synthetic login and selection observed','normal UI entry and historical LOG snapshot','historical Taipei date/time rendering','fresh combat response visible','duplicate response no additional rows or observed sound events'].includes(name)?'PREREQUISITE_REPLAY':'OBSERVATION',...details});
  const shot=async name=>{const file=path.join(output,viewport.width+'-'+name+'.png');await page.screenshot({path:file});evidence.screenshots.push({path:file,sha256:hash(fs.readFileSync(file))})};
  const waitEvent=async n=>{await page.waitForFunction(n=>document.querySelector('#log')?.textContent.includes(String(n)),n)};
  try{
   const initialSession=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/session');await page.goto(origin);await initialSession;await page.waitForFunction(()=>typeof document.querySelector('#loginForm')?.onsubmit==='function'&&!document.querySelector('#loginSubmit')?.disabled);await page.locator('#loginForm').waitFor({state:'visible'});await shot('login');await page.locator('#username').fill('fixture');await page.locator('#password').fill('fixture-only');await page.locator('#loginSubmit').click();await page.locator('#selectEnter').waitFor({state:'visible'});await shot('select');step('synthetic login and selection observed');
   await page.locator('#selectEnter').click();await page.locator('#game').waitFor({state:'visible'});await waitEvent(98);step('normal UI entry and historical LOG snapshot');
   await page.waitForFunction(()=>document.querySelector('#log')?.textContent.includes('00:01:02'));step('historical Taipei date/time rendering');
   mode='fresh';seq=99;await waitEvent(99);const count=await page.locator('#log .event').count(),sounds=await page.evaluate(()=>window.logSoundObservations.length);step('fresh combat response visible');
   const n=eventsSeen;await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/events');await page.waitForFunction(()=>document.querySelector('#logLatency')?.textContent==='已同步');assert.equal(await page.locator('#log .event').count(),count);assert.equal(await page.evaluate(()=>window.logSoundObservations.length),sounds);step('duplicate response no additional rows or observed sound events',{observedRequests:eventsSeen-n});
   {const character=page.locator('#game > nav.tabs > button[data-tab="character"]');if(await character.isVisible())await character.click();else await character.evaluate(el=>el.click());}/* off-bar pages have no phone entrance until P1-C/D/F (P1-B retired the 更多 drawer) */await page.locator('#game > nav.tabs > button[data-tab="hunt"]').click();await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/events'&&new URL(r.url()).searchParams.get('interest')==='COMBAT_PAGE');assert.ok(requests.filter(x=>x.interest==='COMBAT_PAGE').at(-1).cursor?.includes('99'));assert.equal(await page.locator('#log .event').count(),count);step('normal tab leave/return preserves cursor and deduplicates');
   mode='map';seq=100;fixture.state.map='prontera';await waitEvent(100);await page.waitForFunction(()=>document.querySelector('#log')?.textContent.includes('歷史紀錄'));step('old-map delayed event remains history');
   mode='epoch';seq=101;await waitEvent(101);step('new epoch response visible');
   mode='idle';await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/events');await page.waitForFunction(()=>document.querySelector('#logLatency')?.textContent==='已同步');step('idle successful synchronization remains synchronized');
   await page.locator('#log').scrollIntoViewIfNeeded();const bounds=await page.locator('#log').evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth}});assert.ok(bounds.left>=0&&bounds.right<=viewport.width&&!bounds.overflow);await shot('log');step('LOG visible bounds',{bounds});
  }catch(e){evidence.errors.push({width:viewport.width,message:e.stack});await shot('failure');throw e}finally{await context.close()}
 }
 assert.equal(evidence.errors.length,0);assert.equal(evidence.blockedExternal.length,0);evidence.coveredControlsPass=true;
}finally{
 clearTimeout(watchdog);await browser?.close();evidence.cleanup.browser=true;fixture.server.closeAllConnections();await new Promise(r=>fixture.server.close(r));evidence.cleanup.listener=true;evidence.fixtureMetrics=fixture.metrics;fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(evidence,null,2)+'\n');
}
console.log(JSON.stringify({observations:evidence.results.length,coveredControlsPass:evidence.coveredControlsPass,notRun:evidence.notRun,cleanup:evidence.cleanup}));
